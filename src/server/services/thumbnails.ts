import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Compresses an embedded EPUB cover into a lightweight Retina thumbnail (~15-35 KB)
 * while stripping bloated publisher ICC/EXIF/Photoshop metadata blocks.
 * Falls back cleanly to the original cover on non-macOS or if `sips` fails.
 */
export function generateCoverThumbnail(
  mediaType: string,
  base64Data: string,
): { mediaType: string; base64: string } {
  // Already tiny (< 48 KB base64) — keep as-is
  if (base64Data.length < 48 * 1024) {
    return { mediaType, base64: base64Data };
  }
  if (process.platform !== 'darwin') {
    return { mediaType, base64: base64Data };
  }

  const token = crypto.randomBytes(6).toString('hex');
  const tmpDir = os.tmpdir();
  const ext = mediaType.includes('png') ? 'png' : mediaType.includes('webp') ? 'webp' : 'jpg';
  const inPath = path.join(tmpDir, `epub-cov-in-${token}.${ext}`);
  const bmpPath = path.join(tmpDir, `epub-cov-mid-${token}.bmp`);
  const outPath = path.join(tmpDir, `epub-cov-out-${token}.jpg`);

  try {
    fs.writeFileSync(inPath, Buffer.from(base64Data, 'base64'));
    // Converting via BMP strips huge Adobe/ICC/Photoshop APP metadata blocks cleanly
    execFileSync('sips', ['-Z', '320', '-s', 'format', 'bmp', inPath, '--out', bmpPath], {
      stdio: 'ignore',
      timeout: 4000,
    });
    execFileSync(
      'sips',
      ['-s', 'format', 'jpeg', '-s', 'formatOptions', '72', bmpPath, '--out', outPath],
      { stdio: 'ignore', timeout: 4000 },
    );
    const outB64 = fs.readFileSync(outPath).toString('base64');
    if (outB64.length > 0 && outB64.length < base64Data.length) {
      return { mediaType: 'image/jpeg', base64: outB64 };
    }
    return { mediaType, base64: base64Data };
  } catch {
    return { mediaType, base64: base64Data };
  } finally {
    for (const p of [inPath, bmpPath, outPath]) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        // ignore cleanup error
      }
    }
  }
}
