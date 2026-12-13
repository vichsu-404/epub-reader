/**
 * Part of the unit_id hash preimage (ported from Thoth).
 * BUMP THIS whenever normalizeText's output could change for any input.
 */
export const NORMALIZE_VERSION = 'nv1';

// Zero-width space/non-joiner/joiner, BOM, soft hyphen.
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF\u00AD]/g;
const WHITESPACE = /\s+/g;

/**
 * Canonical text for a unit: NFC, no zero-width marks, whitespace collapsed.
 */
export function normalizeText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(ZERO_WIDTH, '')
    .replace(WHITESPACE, ' ')
    .trim();
}
