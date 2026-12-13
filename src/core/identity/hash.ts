import { NORMALIZE_VERSION, normalizeText } from './normalize.ts';

const UNIT_ID_LENGTH = 16;
const BOOK_ID_LENGTH = 16;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Content-derived book_id from normalized metadata (title + author), so moving
 * or re-importing the same book never detaches notes, highlights, or translations.
 */
export async function computeBookId(
  title: string,
  author: string | null,
): Promise<string> {
  const preimage = `bv1\u0000${normalizeText(title).toLowerCase()}\u0000${normalizeText(
    author ?? '',
  ).toLowerCase()}`;
  const digest = await sha256Hex(preimage);
  return digest.slice(0, BOOK_ID_LENGTH);
}

/**
 * Stable content-addressed unit anchor. `normalizedText` must already have been
 * through normalizeText().
 */
export async function computeUnitId(
  bookId: string,
  chapterIndex: number,
  normalizedText: string,
): Promise<string> {
  const preimage = `${NORMALIZE_VERSION}\u0000${bookId}\u0000${chapterIndex}\u0000${normalizedText}`;
  const digest = await sha256Hex(preimage);
  return digest.slice(0, UNIT_ID_LENGTH);
}
