export interface WordSpan {
  readonly word: string;
  readonly start: number;
  readonly end: number;
}

export interface ScreenBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export type TooltipPosition =
  | { readonly left: number; readonly top: number }
  | { readonly left: number; readonly bottom: number };

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;
const INNER = new Set(["'", '’', '-']);

export const WORD_SLACK_PX = 3;
export const LEAVE_GRACE_MS = 150;
export const WORD_RATE = 0.8;

function belongsAt(text: string, index: number): boolean {
  const char = text[index];
  if (char === undefined) return false;
  if (WORD_CHARACTER.test(char)) return true;
  if (!INNER.has(char)) return false;
  const before = text[index - 1];
  const after = text[index + 1];
  return (
    before !== undefined &&
    after !== undefined &&
    WORD_CHARACTER.test(before) &&
    WORD_CHARACTER.test(after)
  );
}

/**
 * The word containing `offset`, or null when the pointer is on whitespace or punctuation.
 */
export function wordAt(text: string, offset: number): WordSpan | null {
  if (offset < 0 || offset > text.length) return null;
  const belongs = (index: number) => belongsAt(text, index);

  let cursor = offset;
  if (!belongs(cursor) && cursor > 0 && belongs(cursor - 1)) cursor -= 1;
  if (!belongs(cursor)) return null;

  let start = cursor;
  while (start > 0 && belongs(start - 1)) start -= 1;

  let end = cursor + 1;
  while (end < text.length && belongs(end)) end += 1;

  return { word: text.slice(start, end), start, end };
}

/**
 * Every word in `text`, in order, using the exact same boundaries as `wordAt`.
 */
export function wordsIn(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  let index = 0;
  while (index < text.length) {
    if (!belongsAt(text, index)) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < text.length && belongsAt(text, index)) index += 1;
    spans.push({ word: text.slice(start, index), start, end: index });
  }
  return spans;
}

export function pointerOverWord(
  x: number,
  y: number,
  boxes: readonly ScreenBox[],
  slack = WORD_SLACK_PX,
): boolean {
  return boxes.some(
    (box) =>
      x >= box.left - slack &&
      x <= box.right + slack &&
      y >= box.top - slack &&
      y <= box.bottom + slack,
  );
}

/**
 * Validates that a returned dictionary headword actually corresponds to the queried word
 * (either identical or a regular inflection stem).
 */
export function answersWord(queried: string, returnedHeadword: string): boolean {
  const target = queried.toLowerCase().replace(/’/g, "'").trim();
  const head = returnedHeadword.toLowerCase().replace(/’/g, "'").trim();
  if (!target || !head) return false;
  if (target === head) return true;
  const stem = head.length >= 4 ? head.replace(/[ey]$/, '') : head;
  if (target.startsWith(stem) && target.length - stem.length <= 4) return true;
  const targetStem = target.length >= 4 ? target.replace(/[ey]$/, '') : target;
  if (head.startsWith(targetStem) && head.length - targetStem.length <= 4) return true;
  return false;
}

export function speakableWord(word: string): string {
  return word.trim().replace(/’/g, "'");
}

const TOOLTIP_OFFSET = 14;
const TOOLTIP_WIDTH = 320;
const OPEN_UPWARDS_BELOW = 0.6;

export function tooltipPosition(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
): TooltipPosition {
  const left = Math.max(8, Math.min(x + TOOLTIP_OFFSET, viewportWidth - TOOLTIP_WIDTH - 8));
  return y > viewportHeight * OPEN_UPWARDS_BELOW
    ? { left, bottom: Math.max(8, viewportHeight - y + TOOLTIP_OFFSET) }
    : { left, top: Math.max(8, y + TOOLTIP_OFFSET) };
}
