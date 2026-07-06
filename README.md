# SeaweedFS Resumable Upload POC

End-to-end POC for manual file upload from a browser to SeaweedFS using a resumable upload service.

## What this POC proves

```text
Browser file picker
  ↓
tus-js-client
  ↓
tusd Upload Server
  ↓ hook
File Management API
  ↓
SeaweedFS Filer
  ↓
SeaweedFS storage
```

Features:

- Manual file selection from local PC.
- Resumable uploads using tus-js-client + tusd.
- Pause/resume from the UI.
- Backend hook after upload completion.
- Metadata tracking.
- Permanent storage in SeaweedFS.
- Download from SeaweedFS through the API.
- Delete from metadata + SeaweedFS.

## Services

| Service | Port | Purpose |
|---|---:|---|
| UI | 5173 | React/Vite browser UI |
| API | 4000 | File Management API, metadata, download/delete, tusd hooks |
| tusd | 1080 | Resumable upload service |
| SeaweedFS Filer | 8888 | File/object browsing and HTTP access |
| SeaweedFS Master | 9333 | SeaweedFS master dashboard |
| SeaweedFS Volume | 8080 | SeaweedFS volume server |
| SeaweedFS S3 Gateway | 8333 | Optional S3-compatible endpoint |

## Run

```bash
cd seaweedfs-tusd-upload-poc
docker compose up --build
```

Open:

```text
http://127.0.0.1:5173
```

If Windows browser does not see WSL localhost, get the WSL IP:

```bash
hostname -I
```

Then open:

```text
http://<WSL_IP>:5173
```

## Test upload

1. Open `http://127.0.0.1:5173`.
2. Choose a file.
3. Click **Start Upload**.
4. Wait until status becomes `Done: file is stored in SeaweedFS`.
5. Click **Download** in the file table.

## Test resume

1. Choose a large file.
2. Click **Start Upload**.
3. Click **Pause** while upload is running.
4. Click **Resume / Upload**.

You can also refresh the browser, choose the same file again, and press upload. The client attempts to resume from the previous upload.

## SeaweedFS browser

Open SeaweedFS Filer:

```text
http://127.0.0.1:8888/erp-files
```

Uploaded files are stored under:

```text
/erp-files/organizations/org_demo/users/user_demo/folders/<folder_id>/<file_id>_<filename>
```

## API endpoints

```http
GET    /health
GET    /api/files
GET    /api/files/:id
GET    /api/files/:id/download
DELETE /api/files/:id
POST   /internal/tusd/hooks
```

## Important notes

- This is a POC, not production-ready security.
- Demo user/org are hardcoded as `user_demo` and `org_demo`.
- Metadata is stored in `files.json`; replace it with Postgres in production.
- The API uploads completed tusd files to SeaweedFS using the Filer HTTP endpoint.
- For very large production files, make the SeaweedFS transfer streaming/background-job based instead of simple hook processing.

## Production next steps

- Replace hardcoded headers with real JWT/session auth.
- Add organization/folder permission checks.
- Replace `files.json` with Postgres.
- Add upload quotas, file type policies, and rate limits.
- Move post-finish processing to a queue/worker for better retry semantics.
- Add audit events: `file.upload_started`, `file.upload_finished`, `file.upload_failed`, `file.downloaded`.
- Add virus scan / DLP if required.
- Add preview generation for PDF/images/docs.
