import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as tus from 'tus-js-client';
import './styles.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const TUS_ENDPOINT_VALUE = import.meta.env.VITE_TUS_ENDPOINT || '/files/';
const TUS_ENDPOINT = new URL(TUS_ENDPOINT_VALUE, window.location.origin).toString();

function App() {
  const [selectedFile, setSelectedFile] = useState(null);
  const [folderId, setFolderId] = useState('root');
  const [status, setStatus] = useState('Ready');
  const [progress, setProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [files, setFiles] = useState([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const uploadRef = useRef(null);

  const demoUser = useMemo(() => ({ userId: 'user_demo', organizationId: 'org_demo' }), []);

  async function refreshFiles() {
    try {
      const response = await fetch(`${API_URL}/api/files`);
      if (!response.ok) throw new Error(`API returned ${response.status}`);
      const data = await response.json();
      setFiles(Array.isArray(data) ? data : []);
    } catch (error) {
      setStatus(`Cannot refresh files: ${error.message}`);
    }
  }

  useEffect(() => {
    refreshFiles();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(refreshFiles, 2000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  function onSelectFile(event) {
    const file = event.target.files?.[0] || null;
    setSelectedFile(file);
    setProgress(0);
    setStatus(file ? `Selected: ${file.name}` : 'Ready');
  }

  async function startUpload() {
    if (!selectedFile) {
      setStatus('Select a file first.');
      return;
    }

    const fileId = crypto.randomUUID();

    const upload = new tus.Upload(selectedFile, {
      endpoint: TUS_ENDPOINT,
      chunkSize: 5 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      removeFingerprintOnSuccess: true,
      metadata: {
        file_id: fileId,
        filename: selectedFile.name,
        filetype: selectedFile.type || 'application/octet-stream',
        folder_id: folderId || 'root',
        user_id: demoUser.userId,
        organization_id: demoUser.organizationId
      },
      headers: {
        'X-User-Id': demoUser.userId,
        'X-Organization-Id': demoUser.organizationId
      },
      onError(error) {
        console.error(error);
        setIsUploading(false);
        setStatus(`Upload paused/failed: ${error.message}. Select the same file and press Resume/Upload.`);
      },
      onProgress(bytesUploaded, bytesTotal) {
        const percentage = bytesTotal === 0 ? 0 : Math.round((bytesUploaded / bytesTotal) * 100);
        setProgress(percentage);
        setStatus(`Uploading... ${formatBytes(bytesUploaded)} / ${formatBytes(bytesTotal)}`);
      },
      async onSuccess() {
        setIsUploading(false);
        setProgress(100);
        setStatus('Upload finished by tusd. Waiting for SeaweedFS processing...');
        await waitForUploadedFile(fileId);
      }
    });

    const previousUploads = await upload.findPreviousUploads();
    if (previousUploads.length > 0) {
      upload.resumeFromPreviousUpload(previousUploads[0]);
      setStatus('Resuming previous upload...');
    } else {
      setStatus('Starting new resumable upload...');
    }

    uploadRef.current = upload;
    setIsUploading(true);
    upload.start();
  }

  function pauseUpload() {
    if (!uploadRef.current) return;
    uploadRef.current.abort();
    setIsUploading(false);
    setStatus('Upload paused. Press Resume/Upload to continue.');
  }

  async function waitForUploadedFile(fileId) {
    for (let index = 0; index < 15; index += 1) {
      await delay(1000);
      await refreshFiles();
      try {
        const response = await fetch(`${API_URL}/api/files/${fileId}`);
        if (response.ok) {
          const file = await response.json();
          if (file.status === 'uploaded') {
            setStatus('Done: file is stored in SeaweedFS.');
            return;
          }
          if (file.status === 'failed') {
            setStatus(`SeaweedFS processing failed: ${file.error_message}`);
            return;
          }
          setStatus(`Upload complete. Backend status: ${file.status}`);
        }
      } catch {
        // Keep polling.
      }
    }
    setStatus('Upload complete. Refresh the list to check backend processing status.');
  }

  async function deleteFile(fileId) {
    const confirmed = window.confirm('Delete this file from metadata and SeaweedFS?');
    if (!confirmed) return;

    const response = await fetch(`${API_URL}/api/files/${fileId}`, { method: 'DELETE' });
    if (!response.ok) {
      const text = await response.text();
      setStatus(`Delete failed: ${text}`);
      return;
    }
    setStatus('Deleted.');
    await refreshFiles();
  }

  return (
    <main className="page">
      <section className="hero">
        <p className="eyebrow">End-to-End POC</p>
        <h1>Resumable Upload + Download to SeaweedFS</h1>
        <p>
          The browser uses tus-js-client to upload to tusd. tusd resumes interrupted uploads.
          After completion, the API stores the file in SeaweedFS and serves downloads.
        </p>
      </section>

      <section className="grid">
        <div className="card upload-card">
          <div className="section-title">
            <h2>Upload</h2>
            <span className="status">{status}</span>
          </div>

          <label className="field">
            Folder ID
            <input value={folderId} onChange={(event) => setFolderId(event.target.value || 'root')} />
          </label>

          <label className="dropzone">
            <input type="file" onChange={onSelectFile} />
            <strong>{selectedFile ? selectedFile.name : 'Choose a file'}</strong>
            <span>{selectedFile ? `${formatBytes(selectedFile.size)} · ${selectedFile.type || 'unknown type'}` : 'Manual file selection from local PC'}</span>
          </label>

          <div className="progress-wrap">
            <div className="progress-bar" style={{ width: `${progress}%` }} />
          </div>
          <p className="progress-label">{progress}%</p>

          <div className="actions-row">
            <button onClick={startUpload} disabled={!selectedFile || isUploading}>
              {progress > 0 && progress < 100 ? 'Resume / Upload' : 'Start Upload'}
            </button>
            <button className="secondary" onClick={pauseUpload} disabled={!isUploading}>Pause</button>
            <button className="secondary" onClick={refreshFiles}>Refresh</button>
          </div>

          <label className="checkbox-row">
            <input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
            Auto-refresh file list
          </label>
        </div>

        <div className="card info-card">
          <h2>Service Flow</h2>
          <pre>{`Browser / tus-js-client
  ↓ resumable chunks
Tusd Upload Server
  ↓ post-finish hook
File Management API
  ↓ permanent write
SeaweedFS Filer
  ↓
Download API`}</pre>
          <p>
            To test resume: start uploading a large file, press Pause, then press Resume/Upload.
            You can also refresh the browser and choose the same file again.
          </p>
        </div>
      </section>

      <section className="card">
        <div className="section-title">
          <h2>Uploaded Files</h2>
          <button onClick={refreshFiles}>Refresh</button>
        </div>

        {files.length === 0 ? (
          <p className="empty">No files uploaded yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Size</th>
                  <th>Folder</th>
                  <th>SeaweedFS Path</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id}>
                    <td>{file.original_name}</td>
                    <td><span className={`pill ${file.status}`}>{file.status}</span></td>
                    <td>{formatBytes(file.size_bytes)}</td>
                    <td>{file.folder_id}</td>
                    <td className="path">{file.storage_path}</td>
                    <td className="actions">
                      <a href={`${API_URL}/api/files/${file.id}/download`}>Download</a>
                      <button onClick={() => deleteFile(file.id)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

createRoot(document.getElementById('root')).render(<App />);
