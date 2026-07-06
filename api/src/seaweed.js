import fs from 'fs';
import axios from 'axios';
import FormData from 'form-data';

const SEAWEED_FILER_URL = process.env.SEAWEED_FILER_URL || 'http://seaweedfs:8888';

export function encodePathForUrl(storagePath) {
  return storagePath
    .split('/')
    .map((segment, index) => (index === 0 ? '' : encodeURIComponent(segment)))
    .join('/');
}

export async function uploadLocalFileToSeaweed({ localPath, storagePath, filename, mimeType }) {
  const form = new FormData();
  form.append('file', fs.createReadStream(localPath), {
    filename,
    contentType: mimeType || 'application/octet-stream'
  });

  const targetUrl = `${SEAWEED_FILER_URL}${encodePathForUrl(storagePath)}`;

  const response = await axios.post(targetUrl, form, {
    headers: form.getHeaders(),
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    validateStatus: (status) => status >= 200 && status < 300
  });

  return response.data;
}

export async function downloadFromSeaweed(storagePath) {
  const targetUrl = `${SEAWEED_FILER_URL}${encodePathForUrl(storagePath)}`;
  return axios.get(targetUrl, {
    responseType: 'stream',
    validateStatus: (status) => status >= 200 && status < 300
  });
}

export async function deleteFromSeaweed(storagePath) {
  const targetUrl = `${SEAWEED_FILER_URL}${encodePathForUrl(storagePath)}`;
  return axios.delete(targetUrl, {
    validateStatus: (status) => (status >= 200 && status < 300) || status === 404
  });
}
