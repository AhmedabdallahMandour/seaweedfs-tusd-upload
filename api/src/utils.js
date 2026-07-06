import path from 'path';
import { v4 as uuidv4 } from 'uuid';

const SEAWEED_BASE_PATH = process.env.SEAWEED_BASE_PATH || '/erp-files';

export function safeFileName(input) {
  const base = path.basename(input || 'file.bin');
  return base
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 180) || 'file.bin';
}

export function safePathSegment(input, fallback) {
  return String(input || fallback)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80) || fallback;
}

export function ensureFileId(input) {
  const value = String(input || '').trim();
  if (/^[a-zA-Z0-9._~-]{8,128}$/.test(value)) return value;
  return uuidv4();
}

export function buildSeaweedPath({ organizationId, userId, folderId, fileId, originalName }) {
  const safeOrg = safePathSegment(organizationId, 'org_unknown');
  const safeUser = safePathSegment(userId, 'user_unknown');
  const safeFolder = safePathSegment(folderId, 'root');
  const safeName = safeFileName(originalName);

  return `${SEAWEED_BASE_PATH}/organizations/${safeOrg}/users/${safeUser}/folders/${safeFolder}/${fileId}_${safeName}`;
}

export function getHeader(req, name, fallback = '') {
  return req.headers[name.toLowerCase()] || fallback;
}
