import fs from 'fs/promises';
import path from 'path';

const METADATA_FILE = process.env.METADATA_FILE || '/app/data/files.json';

async function ensureStore() {
  await fs.mkdir(path.dirname(METADATA_FILE), { recursive: true });
  try {
    await fs.access(METADATA_FILE);
  } catch {
    await fs.writeFile(METADATA_FILE, '[]', 'utf8');
  }
}

export async function readFiles() {
  await ensureStore();
  const raw = await fs.readFile(METADATA_FILE, 'utf8');
  try {
    const data = JSON.parse(raw || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function writeFiles(files) {
  await ensureStore();
  const temp = `${METADATA_FILE}.tmp`;
  await fs.writeFile(temp, JSON.stringify(files, null, 2), 'utf8');
  await fs.rename(temp, METADATA_FILE);
}

export async function upsertFile(file) {
  const files = await readFiles();
  const index = files.findIndex((item) => item.id === file.id);
  const now = new Date().toISOString();

  if (index >= 0) {
    files[index] = {
      ...files[index],
      ...file,
      updated_at: now
    };
  } else {
    files.push({
      ...file,
      created_at: file.created_at || now,
      updated_at: file.updated_at || now
    });
  }

  await writeFiles(files);
  return index >= 0 ? files[index] : files[files.length - 1];
}

export async function findFile(id) {
  const files = await readFiles();
  return files.find((file) => file.id === id) || null;
}

export async function removeFile(id) {
  const files = await readFiles();
  const next = files.filter((file) => file.id !== id);
  await writeFiles(next);
  return files.length !== next.length;
}
