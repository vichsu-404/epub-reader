import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getBookMeta, getBookRow, setBookHidden, setLastBookId, getLastBookId, listVisibleBooks } from '../../db/queries.ts';
import { ensureBookIngested } from './books.ts';

const MAX_PUBLIC_EPUB_BYTES = 40 * 1024 * 1024;
const TMP_TTL_MS = 60 * 60 * 1000;

interface PendingUpload {
  tmpPath: string;
  fileName: string;
  receivedChunks: number;
  createdAt: number;
}

const pendingUploads = new Map<string, PendingUpload>();

function sanitizeUploadId(uploadId: string): string {
  return String(uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || crypto.randomUUID();
}

function sanitizeBookSlug(fileName: string): string {
  const base = path.basename(String(fileName || 'book.epub'), path.extname(String(fileName || 'book.epub')));
  const slug = base
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return slug || 'book';
}

function uniqueLibraryPath(libraryDir: string, slug: string): string {
  const candidate = path.join(libraryDir, `${slug}.epub`);
  if (!fs.existsSync(candidate)) return candidate;
  const suffix = crypto.randomBytes(3).toString('hex');
  return path.join(libraryDir, `${slug}-${suffix}.epub`);
}

export function sweepStaleUploads(libraryDir: string): void {
  if (!fs.existsSync(libraryDir)) return;
  const now = Date.now();
  for (const name of fs.readdirSync(libraryDir)) {
    if (!name.startsWith('.tmp-')) continue;
    const full = path.join(libraryDir, name);
    try {
      const stat = fs.statSync(full);
      if (now - stat.mtimeMs > TMP_TTL_MS) fs.unlinkSync(full);
    } catch {
      // ignore
    }
  }
}

export function importBookChunk(
  libraryDir: string,
  params: { uploadId: string; fileName: string; chunkIndex: number; base64Data: string },
) {
  fs.mkdirSync(libraryDir, { recursive: true });
  const ext = path.extname(String(params.fileName || '')).toLowerCase();
  if (ext && ext !== '.epub') {
    throw new Error('Only .epub files are supported');
  }

  const safeId = sanitizeUploadId(params.uploadId);
  const tmpPath = path.join(libraryDir, `.tmp-${safeId}.epub`);
  const idx = Number(params.chunkIndex) || 0;
  const buf = Buffer.from(String(params.base64Data || ''), 'base64');

  if (idx === 0) {
    sweepStaleUploads(libraryDir);
    fs.writeFileSync(tmpPath, buf);
    pendingUploads.set(safeId, {
      tmpPath,
      fileName: String(params.fileName || 'book.epub'),
      receivedChunks: 1,
      createdAt: Date.now(),
    });
  } else {
    if (!fs.existsSync(tmpPath)) {
      throw new Error('Upload session not initialized (missing chunk 0)');
    }
    fs.appendFileSync(tmpPath, buf);
    const info = pendingUploads.get(safeId) ?? {
      tmpPath,
      fileName: String(params.fileName || 'book.epub'),
      receivedChunks: idx,
      createdAt: Date.now(),
    };
    info.receivedChunks = idx + 1;
    pendingUploads.set(safeId, info);
  }

  return { ok: true, uploadId: safeId, chunkIndex: idx };
}

export async function importBookCommit(
  db: DatabaseSync,
  libraryDir: string,
  params: { uploadId: string; fileName?: string },
) {
  fs.mkdirSync(libraryDir, { recursive: true });
  const safeId = sanitizeUploadId(params.uploadId);
  const info = pendingUploads.get(safeId);
  const tmpPath = info?.tmpPath ?? path.join(libraryDir, `.tmp-${safeId}.epub`);
  pendingUploads.delete(safeId);

  if (!fs.existsSync(tmpPath)) {
    throw new Error('Uploaded EPUB temporary file not found');
  }

  const slug = sanitizeBookSlug(params.fileName || info?.fileName || 'book.epub');
  const targetPath = uniqueLibraryPath(libraryDir, slug);

  try {
    fs.renameSync(tmpPath, targetPath);
    const bookId = await ensureBookIngested(db, targetPath);
    const book = getBookMeta(db, bookId, true);
    return { ok: true, bookId, filePath: targetPath, book };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    } catch {
      // ignore cleanup error
    }
    throw new Error(`Invalid EPUB file: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function removeBookFromLibrary(
  db: DatabaseSync,
  libraryDir: string,
  bookId: string,
) {
  const row = getBookRow(db, bookId);
  if (!row) return { ok: true, deletedFile: false };

  setBookHidden(db, bookId, true);
  if (getLastBookId(db) === bookId) {
    const next = listVisibleBooks(db)[0]?.book_id ?? null;
    setLastBookId(db, next);
  }

  const absTarget = path.resolve(row.file_path);
  const absLib = path.resolve(libraryDir);
  let deletedFile = false;
  if (absTarget.startsWith(absLib + path.sep) && fs.existsSync(absTarget)) {
    fs.unlinkSync(absTarget);
    deletedFile = true;
  }
  return { ok: true, bookId, removedPath: absTarget, deletedFile };
}

export async function searchPublicBooks(query: string) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(q)}&languages=en`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Gutendex search failed (${res.status})`);
  const data = (await res.json()) as { results?: any[] };
  const list = Array.isArray(data?.results) ? data.results : [];
  const results = [];
  for (const item of list) {
    const formats = (item.formats || {}) as Record<string, string>;
    const epubUrl =
      formats['application/epub+zip'] ||
      Object.entries(formats).find(([k]) => k.startsWith('application/epub+zip'))?.[1];
    if (!epubUrl) continue;
    const author =
      ((item.authors || []) as Array<{ name?: string }>)
        .map((a) => a.name)
        .filter(Boolean)
        .join(', ') || 'Unknown';
    results.push({
      id: item.id,
      title: item.title || `Book #${item.id}`,
      author,
      downloadCount: item.download_count || 0,
      epubUrl,
    });
    if (results.length >= 12) break;
  }
  return results;
}

export async function downloadPublicBook(
  db: DatabaseSync,
  libraryDir: string,
  params: { id?: number | string; title?: string; epubUrl: string },
) {
  fs.mkdirSync(libraryDir, { recursive: true });
  if (!params.epubUrl || !/^https?:\/\//i.test(params.epubUrl)) {
    throw new Error('Invalid EPUB download URL');
  }
  const res = await fetch(params.epubUrl, {
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Failed to download EPUB (${res.status})`);
  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_PUBLIC_EPUB_BYTES) {
    throw new Error('Downloaded EPUB is empty or exceeds 40 MB limit');
  }

  const slug = sanitizeBookSlug(params.title || `book-${params.id ?? 'pg'}`);
  const outPath = path.join(libraryDir, `${slug}-pg${params.id ?? 'dl'}.epub`);
  fs.writeFileSync(outPath, Buffer.from(arrBuf));

  try {
    const bookId = await ensureBookIngested(db, outPath);
    const book = getBookMeta(db, bookId, true);
    return { ok: true, bookId, filePath: outPath, book };
  } catch (err) {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // ignore
    }
    throw new Error(`Downloaded file is not a valid EPUB: ${err instanceof Error ? err.message : String(err)}`);
  }
}
