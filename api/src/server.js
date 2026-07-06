import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import fs from 'fs/promises';
import { readFiles, upsertFile, findFile, removeFile } from './storage.js';
import { uploadLocalFileToSeaweed, downloadFromSeaweed, deleteFromSeaweed } from './seaweed.js';
import { buildSeaweedPath, ensureFileId, getHeader, safeFileName, safePathSegment } from './utils.js';

const PORT = Number(process.env.PORT || 4000);
const TUSD_DATA_DIR = process.env.TUSD_DATA_DIR || '/tusd-data';

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));
app.use(morgan('dev'));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'file-management-api-poc' });
});

app.get('/api/files', async (_req, res, next) => {
  try {
    const files = await readFiles();
    files.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    res.json(files);
  } catch (error) {
    next(error);
  }
});

app.get('/api/files/:id', async (req, res, next) => {
  try {
    const file = await findFile(req.params.id);
    if (!file) return res.status(404).json({ message: 'File not found' });
    res.json(file);
  } catch (error) {
    next(error);
  }
});

app.get('/api/files/:id/download', async (req, res, next) => {
  try {
    const file = await findFile(req.params.id);
    if (!file) return res.status(404).json({ message: 'File not found' });
    if (file.status !== 'uploaded') {
      return res.status(409).json({ message: `File is not ready yet. Current status: ${file.status}` });
    }

    const seaweedResponse = await downloadFromSeaweed(file.storage_path);
    res.setHeader('Content-Type', file.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName(file.original_name)}"`);
    seaweedResponse.data.pipe(res);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/files/:id', async (req, res, next) => {
  try {
    const file = await findFile(req.params.id);
    if (!file) return res.status(404).json({ message: 'File not found' });

    if (file.storage_path) {
      await deleteFromSeaweed(file.storage_path);
    }

    // Also clean the temporary tusd local files if they still exist.
    await safeUnlink(`${TUSD_DATA_DIR}/${file.id}`);
    await safeUnlink(`${TUSD_DATA_DIR}/${file.id}.info`);

    await removeFile(file.id);
    res.json({ ok: true, deleted: file.id });
  } catch (error) {
    next(error);
  }
});

app.post('/internal/tusd/hooks', async (req, res, next) => {
  try {
    const hookType = req.body?.Type;
    const upload = req.body?.Event?.Upload || {};
    const metadata = upload.MetaData || {};

    console.log(`[tusd-hook] ${hookType}`, {
      uploadId: upload.ID,
      size: upload.Size,
      offset: upload.Offset,
      metadata
    });

    if (hookType === 'pre-create') {
      const response = await handlePreCreate({ req, upload, metadata });
      return res.json(response);
    }

    if (hookType === 'post-create') {
      await handlePostCreate({ upload, metadata });
      return res.json({});
    }

    if (hookType === 'post-finish') {
      await handlePostFinish({ upload, metadata });
      return res.json({});
    }

    if (hookType === 'post-terminate') {
      await handlePostTerminate({ upload, metadata });
      return res.json({});
    }

    res.json({});
  } catch (error) {
    next(error);
  }
});

async function handlePreCreate({ req, upload, metadata }) {
  const originalName = metadata.filename || metadata.name || 'upload.bin';
  const mimeType = metadata.filetype || metadata.mime_type || 'application/octet-stream';
  const fileId = ensureFileId(metadata.file_id);
  const userId = safePathSegment(metadata.user_id || getHeader(req, 'x-user-id', 'user_demo'), 'user_demo');
  const organizationId = safePathSegment(
    metadata.organization_id || getHeader(req, 'x-organization-id', 'org_demo'),
    'org_demo'
  );
  const folderId = safePathSegment(metadata.folder_id || 'root', 'root');
  const sizeBytes = Number(upload.Size || 0);

  if (sizeBytes > 1024 * 1024 * 1024) {
    return {
      RejectUpload: true,
      HTTPResponse: {
        StatusCode: 413,
        Header: { 'Content-Type': 'application/json' },
        Body: JSON.stringify({ message: 'Max upload size is 1GB in this POC.' })
      }
    };
  }

  const storagePath = buildSeaweedPath({
    organizationId,
    userId,
    folderId,
    fileId,
    originalName
  });

  await upsertFile({
    id: fileId,
    tus_upload_id: fileId,
    organization_id: organizationId,
    owner_user_id: userId,
    folder_id: folderId,
    original_name: originalName,
    safe_name: safeFileName(originalName),
    mime_type: mimeType,
    size_bytes: sizeBytes,
    storage_provider: 'seaweedfs',
    storage_path: storagePath,
    tus_temp_path: `${TUSD_DATA_DIR}/${fileId}`,
    status: 'uploading',
    error_message: null
  });

  return {
    ChangeFileInfo: {
      ID: fileId,
      MetaData: {
        ...metadata,
        file_id: fileId,
        user_id: userId,
        organization_id: organizationId,
        folder_id: folderId
      }
    }
  };
}

async function handlePostCreate({ upload, metadata }) {
  const id = upload.ID || metadata.file_id;
  if (!id) return;

  await upsertFile({
    id,
    tus_upload_id: id,
    status: 'uploading',
    tus_temp_path: upload.Storage?.Path || `${TUSD_DATA_DIR}/${id}`
  });
}

async function handlePostFinish({ upload, metadata }) {
  const id = upload.ID || metadata.file_id;
  if (!id) throw new Error('Missing upload ID in post-finish hook');

  const existing = await findFile(id);
  if (!existing) throw new Error(`Metadata record not found for upload ${id}`);

  const localPath = upload.Storage?.Path || existing.tus_temp_path || `${TUSD_DATA_DIR}/${id}`;

  await upsertFile({
    id,
    status: 'processing',
    tus_temp_path: localPath,
    error_message: null
  });

  try {
    await uploadLocalFileToSeaweed({
      localPath,
      storagePath: existing.storage_path,
      filename: existing.safe_name || safeFileName(existing.original_name),
      mimeType: existing.mime_type
    });

    await upsertFile({
      id,
      status: 'uploaded',
      uploaded_at: new Date().toISOString(),
      error_message: null
    });
  } catch (error) {
    await upsertFile({
      id,
      status: 'failed',
      error_message: error.message
    });
    throw error;
  }
}

async function handlePostTerminate({ upload, metadata }) {
  const id = upload.ID || metadata.file_id;
  if (!id) return;
  await upsertFile({ id, status: 'cancelled' });
}

async function safeUnlink(filePath) {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({
    message: error.message || 'Internal server error'
  });
});

app.listen(PORT, () => {
  console.log(`File Management API listening on http://0.0.0.0:${PORT}`);
});
