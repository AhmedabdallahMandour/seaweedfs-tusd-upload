# SeaweedFS + tusd Resumable Upload POC

End-to-end proof of concept for **manual file upload from a browser UI to SeaweedFS** using a ready-made resumable upload service.

The main goal is to prove this architecture:

```text
User selects file manually from local PC
        ↓
Browser / Frontend UI
        ↓
tus-js-client
        ↓
tusd Resumable Upload Server
        ↓
File Management API hooks
        ↓
SeaweedFS Filer / Storage
```

This POC supports:

- Manual file selection from the user’s local PC.
- Resumable upload using `tus-js-client` + `tusd`.
- Pause and resume upload from the UI.
- Metadata tracking for uploaded files.
- Final file storage in SeaweedFS.
- File listing from the UI.
- File download from SeaweedFS through the API.
- File deletion through the API.

---

## 1. Why this POC exists

In a normal upload flow, the browser sends the whole file to a backend endpoint using `multipart/form-data`.

That works, but if the network drops, the browser closes, or the upload fails midway, the upload usually starts from zero again.

This POC adds a dedicated upload layer:

```text
Browser
  ↓
tusd Upload Server
```

`tusd` receives upload chunks and keeps track of upload progress. If something fails, the client can continue from the last uploaded offset instead of starting again.

In this design:

```text
tusd = upload/resume engine
File Management API = business logic / metadata / download / delete
SeaweedFS = final storage backend
```

---

## 2. High-level architecture

```mermaid
flowchart TD
    User["User"]
    UI["Frontend UI\nReact + Vite"]
    TusClient["tus-js-client\nBrowser upload client"]
    Tusd["tusd Upload Server\nResumable upload service"]
    API["File Management API\nMetadata + hooks + download"]
    Metadata[("Metadata Store\nfiles.json in POC")]
    Seaweed["SeaweedFS\nFiler + Master + Volume"]

    User -->|Select file manually| UI
    UI --> TusClient
    TusClient -->|POST create upload\nPATCH chunks\nHEAD offset| Tusd

    Tusd -->|pre-create / post-create / post-finish hooks| API
    API -->|Create/update file metadata| Metadata
    API -->|Move/store completed file| Seaweed

    UI -->|GET /api/files| API
    UI -->|GET /api/files/:id/download| API
    API -->|Read file| Seaweed
```

---

## 3. Upload sequence

```mermaid
sequenceDiagram
    participant User as User
    participant UI as Browser UI
    participant TusClient as tus-js-client
    participant Tusd as tusd Upload Server
    participant API as File Management API
    participant DB as Metadata Store
    participant SW as SeaweedFS

    User->>UI: Select file manually
    UI->>TusClient: Start upload(file)

    TusClient->>Tusd: POST /files/ create upload session
    Tusd->>API: Hook: pre-create
    API->>API: Validate metadata/user/folder
    Tusd->>API: Hook: post-create
    API->>DB: Insert metadata status=uploading

    TusClient->>Tusd: PATCH chunk 1
    TusClient->>Tusd: PATCH chunk 2

    Note over TusClient,Tusd: If upload is interrupted,\nclient asks for offset and continues.

    TusClient->>Tusd: HEAD /files/:upload_id
    Tusd-->>TusClient: Upload-Offset: N
    TusClient->>Tusd: PATCH remaining chunks

    Tusd->>API: Hook: post-finish
    API->>SW: Store final file in SeaweedFS
    API->>DB: Update status=uploaded

    Tusd-->>TusClient: Upload success
    TusClient-->>UI: Show success
    UI->>API: Refresh file list
    API-->>UI: Uploaded file metadata
```

---

## 4. Download sequence

```mermaid
sequenceDiagram
    participant User as User
    participant UI as Browser UI
    participant API as File Management API
    participant DB as Metadata Store
    participant SW as SeaweedFS

    User->>UI: Click Download
    UI->>API: GET /api/files/:id/download
    API->>DB: Load file metadata
    API->>API: Check file status and path
    API->>SW: Read file from SeaweedFS path
    SW-->>API: File stream/content
    API-->>UI: Download response
    UI-->>User: Browser downloads file
```

---

## 5. Containers and responsibilities

The POC runs 4 containers.

| Container | Role | Main responsibility | Public port |
|---|---|---|---:|
| `resumable-upload-ui-poc` | Frontend Web App | User selects file, starts upload, pauses/resumes, lists files, downloads files | `5173` |
| `tusd-upload-service-poc` | Resumable Upload Service | Receives upload chunks, stores temporary upload data, supports resume, sends hooks | `1080` |
| `file-management-api-poc` | File Management API | Handles metadata, tusd hooks, SeaweedFS storage, list/download/delete APIs | `4000` |
| `seaweedfs-resumable-poc` | Storage Backend | Stores final uploaded files in SeaweedFS | `8888`, `9333`, `8080`, `8333` |

### 5.1 `resumable-upload-ui-poc`

This is the browser-facing UI.

Responsibilities:

```text
- Open upload page on http://127.0.0.1:5173
- Let user select a local file manually
- Use tus-js-client to create/resume upload sessions
- Show upload progress
- Pause/resume upload
- Call the File Management API to list uploaded files
- Call the File Management API to download/delete files
```

It does **not** store files by itself.

---

### 5.2 `tusd-upload-service-poc`

This is the ready-made upload layer.

Responsibilities:

```text
- Receive resumable upload requests
- Create upload sessions
- Receive PATCH chunks
- Track upload offset
- Allow resume after network/browser interruption
- Store temporary files in /tusd-data
- Trigger hooks to the File Management API
```

Important hook events:

```text
pre-create   -> before creating upload
post-create  -> after upload session is created
post-finish  -> after upload is fully completed
post-terminate -> when upload is terminated/deleted
```

This service solves the “continue upload if something goes wrong” requirement.

---

### 5.3 `file-management-api-poc`

This is the business/backend layer.

Responsibilities:

```text
- Receive tusd hooks
- Create metadata records
- Update file status
- Move/store completed files into SeaweedFS
- Provide file list API
- Provide download API
- Provide delete API
```

In the POC, metadata is stored in a JSON file. In production, replace this with Postgres.

Example metadata:

```json
{
  "id": "file_id",
  "tus_upload_id": "file_id",
  "organization_id": "org_demo",
  "owner_user_id": "user_demo",
  "folder_id": "root",
  "original_name": "invoice.pdf",
  "storage_provider": "seaweedfs",
  "storage_path": "/erp-files/organizations/org_demo/users/user_demo/folders/root/file_id_invoice.pdf",
  "status": "uploaded"
}
```

---

### 5.4 `seaweedfs-resumable-poc`

This is the storage backend.

Responsibilities:

```text
- Store final files
- Expose SeaweedFS Filer UI
- Provide HTTP access to stored files
- Act as the storage engine for the File Management API
```

SeaweedFS Filer UI:

```text
http://127.0.0.1:8888/erp-files
```

Files are stored under:

```text
/erp-files/organizations/{organization_id}/users/{user_id}/folders/{folder_id}/{file_id}_{filename}
```

Example:

```text
/erp-files/organizations/org_demo/users/user_demo/folders/root/abc123_invoice.pdf
```

---

## 6. Full runtime flow

### Upload flow

```text
1. User opens UI.
2. User selects a file manually.
3. UI creates a tus upload using tus-js-client.
4. tus-js-client sends POST /files/ to tusd.
5. tusd creates upload session.
6. tusd calls File Management API hook.
7. File Management API creates metadata with status=uploading.
8. tus-js-client sends file chunks to tusd.
9. If upload stops, tus-js-client resumes using upload offset.
10. When upload completes, tusd calls post-finish hook.
11. File Management API stores the completed file in SeaweedFS.
12. File Management API updates metadata status=uploaded.
13. UI refreshes file list.
```

### Download flow

```text
1. User clicks Download in UI.
2. UI calls GET /api/files/:id/download.
3. File Management API reads metadata.
4. API reads the file from SeaweedFS.
5. API streams/returns the file to the browser.
```

---

## 7. How to run

### Prerequisites

You need:

```text
- Docker
- Docker Compose
- WSL2 if running on Windows
```

### Start the POC

```bash
cd seaweedfs-tusd-upload-poc
docker compose up --build
```

Open the UI:

```text
http://127.0.0.1:5173
```

If Windows browser cannot reach WSL localhost, get the WSL IP:

```bash
hostname -I
```

Then open:

```text
http://<WSL_IP>:5173
```

Example:

```text
http://172.26.25.116:5173
```

---

## 8. Useful URLs

| Component | URL |
|---|---|
| UI | `http://127.0.0.1:5173` |
| API health | `http://127.0.0.1:4000/health` |
| API files | `http://127.0.0.1:4000/api/files` |
| tusd upload endpoint | `http://127.0.0.1:5173/files/` through Vite proxy |
| tusd direct endpoint | `http://127.0.0.1:1080/files/` |
| SeaweedFS Filer | `http://127.0.0.1:8888/erp-files` |
| SeaweedFS Master | `http://127.0.0.1:9333` |
| SeaweedFS S3 Gateway | `http://127.0.0.1:8333` |

---

## 9. API endpoints

### Public API

```http
GET    /health
GET    /api/files
GET    /api/files/:id
GET    /api/files/:id/download
DELETE /api/files/:id
```

### Internal API

```http
POST /internal/tusd/hooks
```

This endpoint is called by `tusd`, not by the browser directly.

---

## 10. Test upload from UI

1. Open:

```text
http://127.0.0.1:5173
```

2. Select a file.
3. Click **Start / Resume Upload**.
4. Watch the progress bar.
5. Wait until the file appears in the uploaded files table.
6. Open SeaweedFS Filer:

```text
http://127.0.0.1:8888/erp-files
```

7. Confirm the file exists under:

```text
/erp-files/organizations/org_demo/users/user_demo/folders/root/
```

---

## 11. Test pause/resume

1. Choose a large file.
2. Start upload.
3. Click **Pause** while upload is running.
4. Click **Start / Resume Upload** again.
5. The upload should continue instead of starting from zero.

For browser-level resume:

1. Start upload.
2. Refresh the browser during upload.
3. Select the same file again.
4. Click **Start / Resume Upload**.
5. The client should try to resume from previous upload data.

---

## 12. Test tusd endpoint manually

Create an empty tus upload through the Vite proxy:

```bash
curl -i -X POST http://localhost:5173/files/ \
  -H "Tus-Resumable: 1.0.0" \
  -H "Upload-Length: 0" \
  -H "Upload-Metadata: filename dGVzdC50eHQ=,file_id dGVzdF9maWxlXzAwMg==,folder_id cm9vdA==,user_id dXNlcl9kZW1v,organization_id b3JnX2RlbW8="
```

Expected response:

```text
HTTP/1.1 201 Created
Location: http://localhost:5173/files/test_file_002
```

The important part is that `Location` should be reachable by the browser.

Good:

```text
Location: http://localhost:5173/files/...
```

Bad:

```text
Location: http://tusd:1080/files/...
```

If you see the bad location, check `-behind-proxy` and the Vite proxy headers.

---

## 13. Important docker-compose notes

The `tusd` service should run with access to `/tusd-data`.

For this POC, running `tusd` as root is acceptable to avoid WSL/Docker volume permission issues:

```yaml
tusd:
  image: tusproject/tusd:latest
  container_name: tusd-upload-service-poc
  user: "0:0"
```

The `tusd` command should include:

```yaml
command:
  - -host=0.0.0.0
  - -port=1080
  - -base-path=/files/
  - -upload-dir=/tusd-data
  - -behind-proxy
  - -hooks-http=http://api:4000/internal/tusd/hooks
  - -hooks-http-forward-headers=Authorization,X-User-Id,X-Organization-Id
  - -hooks-enabled-events=pre-create,post-create,post-finish,post-terminate
  - -verbose
```

The UI should proxy `/files/` to `tusd` to avoid CORS/browser localhost issues:

```js
proxy: {
  '/files/': {
    target: 'http://tusd:1080',
    changeOrigin: false,
    secure: false,
    configure: (proxy) => {
      proxy.on('proxyReq', (proxyReq, req) => {
        proxyReq.setHeader('X-Forwarded-Host', req.headers.host || 'localhost:5173');
        proxyReq.setHeader('X-Forwarded-Proto', 'http');
      });
    }
  }
}
```

The UI Dockerfile must copy `vite.config.js`:

```dockerfile
COPY vite.config.js ./
```

---

## 14. Logs and debugging

Show running containers:

```bash
docker compose ps
```

API logs:

```bash
docker logs file-management-api-poc --tail=100
```

`tusd` logs:

```bash
docker logs tusd-upload-service-poc --tail=100
```

UI logs:

```bash
docker logs resumable-upload-ui-poc --tail=100
```

SeaweedFS logs:

```bash
docker logs seaweedfs-resumable-poc --tail=100
```

---

## 15. Common issues

### Issue 1: Upload failed with ProgressEvent

Example:

```text
tus: failed to create upload, caused by [object ProgressEvent]
```

Likely causes:

```text
- Browser cannot reach tusd.
- CORS issue.
- UI is using http://localhost:1080/files/ directly.
- Vite proxy is missing or not copied into the container.
```

Fix:

```text
- Use /files/ through Vite proxy.
- Ensure ui/vite.config.js exists inside the UI container.
- Ensure ui/Dockerfile has COPY vite.config.js ./
```

Check:

```bash
docker exec -it resumable-upload-ui-poc sh -lc "cat /app/vite.config.js"
```

---

### Issue 2: permission denied on `/tusd-data`

Example:

```text
ERR_INTERNAL_SERVER_ERROR: open /tusd-data/test_file_002: permission denied
```

Fix for POC:

```yaml
tusd:
  user: "0:0"
```

Then rebuild clean:

```bash
docker compose down -v
docker compose up --build
```

Alternative:

```bash
sudo mkdir -p tusd-data
sudo chmod -R 777 tusd-data
```

---

### Issue 3: File stuck in `uploading`

This means metadata was created, but `post-finish` did not complete.

Possible causes:

```text
- Upload did not finish.
- Browser received bad tus Location header.
- post-finish hook failed.
- API failed to move file into SeaweedFS.
```

Check API logs:

```bash
docker logs file-management-api-poc --tail=100
```

Expected hook flow:

```text
pre-create
post-create
post-finish
```

Check tus Location manually:

```bash
curl -i -X POST http://localhost:5173/files/ \
  -H "Tus-Resumable: 1.0.0" \
  -H "Upload-Length: 0" \
  -H "Upload-Metadata: filename dGVzdC50eHQ=,file_id dGVzdF9maWxlXzAwMg=="
```

The `Location` header should point to `localhost:5173` or a reachable host.

---

### Issue 4: UI opens blank page

Check browser DevTools Console.

Then check UI logs:

```bash
docker logs resumable-upload-ui-poc --tail=100
```

Also check if Vite responds:

```bash
curl -I http://localhost:5173
```

Expected:

```text
HTTP/1.1 200 OK
```

---

## 16. Cleanup

Stop containers:

```bash
docker compose down
```

Stop and remove volumes/data:

```bash
docker compose down -v
```

Rebuild UI only:

```bash
docker compose build --no-cache ui
docker compose up
```

Rebuild all:

```bash
docker compose up --build
```

---

## 17. POC limitations

This POC is not production-ready security.

Current simplifications:

```text
- user_demo and org_demo are hardcoded.
- Metadata is stored in JSON, not Postgres.
- No real JWT/session validation.
- No real folder permission checks.
- No virus scanning.
- No quota/rate limiting.
- No background worker for post-finish processing.
- No retry queue for failed SeaweedFS transfer.
```

---

## 18. Production recommendations

For production, keep the same architecture but harden each layer.

### Frontend

```text
- Keep tus-js-client for resumable upload.
- Use your own UI or React Dropzone/FilePond if needed.
- Show progress, pause, resume, retry, and clear error states.
```

### Upload service

```text
- Keep tusd as the resumable upload engine.
- Run behind Nginx/API gateway.
- Use HTTPS.
- Configure max upload size.
- Configure auth hooks.
- Store temp files on reliable disk or object storage.
```

### File Management API

```text
- Replace JSON metadata with Postgres.
- Add JWT/session auth.
- Add organization/folder permission checks.
- Add file type/size validation.
- Add status lifecycle: uploading, processing, uploaded, failed, deleted.
- Add audit events.
- Add retry logic for post-finish processing.
```

### Storage

```text
- Keep SeaweedFS as final storage.
- Use structured paths by organization/user/folder/file_id.
- Decide whether deletion is soft-delete or physical delete.
- Add backup/replication policy.
```

### Events

Recommended events:

```text
file.upload_started
file.upload_progressed
file.upload_finished
file.stored
file.upload_failed
file.downloaded
file.deleted
```

### Security

```text
- Do not trust client-provided organization_id/user_id.
- Extract user/org from JWT/session.
- Validate folder ownership on the server.
- Sanitize filenames.
- Add MIME/type validation server-side.
- Add malware scan if files come from untrusted users.
```

---

## 19. Recommended final architecture name

Use these names in your system design:

```text
Files / Folders Manager
├── Resumable Upload Service (tusd)
├── File Management Service
│   ├── Metadata
│   ├── Permissions
│   ├── Download/Delete APIs
│   ├── Status Lifecycle
│   └── File Events
└── SeaweedFS Storage Cluster
```

Short version:

```text
Frontend UI
  ↓
Resumable Upload Service
  ↓
File Management Service
  ↓
SeaweedFS
```

---

## 20. Success criteria

The POC is successful when:

```text
1. User can select a local file from the browser.
2. Upload starts through tus-js-client.
3. tusd receives the upload.
4. Upload can pause/resume.
5. File Management API receives tusd hooks.
6. Metadata is created and updated.
7. Completed file is stored in SeaweedFS.
8. UI lists the uploaded file.
9. User can download the file from UI.
10. File exists in SeaweedFS Filer.
```

