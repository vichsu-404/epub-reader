import type { WordLevel, WordMark, WordSpanInfo } from '../../shared/types.ts';
import { wordsIn } from './words.ts';
import type { WordSpan } from './words.ts';

export const WORD_LEVEL_LIMITS = { min: 1000, max: 30000, step: 500 } as const;
export const NEW_BAND_FACTOR = 2.5;
const MIN_BASE = 3;

export type WordRanks = ReadonlyMap<string, number>;

export function parseRanks(raw: string): WordRanks {
  const ranks = new Map<string, number>();
  for (const line of raw.split('\n')) {
    const word = line.trim();
    if (word.length === 0 || word.startsWith('#')) continue;
    if (!ranks.has(word)) ranks.set(word, ranks.size);
  }
  return ranks;
}

/**
 * Inflections only, never derivations (ported from Thoth).
 */
export function baseCandidates(word: string): string[] {
  const out: string[] = [];
  const add = (base: string) => {
    if (base.length >= MIN_BASE && base !== word) out.push(base);
  };
  const undouble = (stem: string) => {
    const last = stem.at(-1);
    if (last !== undefined && stem.at(-2) === last && !'aeiouls'.includes(last)) {
      add(stem.slice(0, -1));
    }
  };

  if (word.endsWith("'s")) add(word.slice(0, -2));

  if (word.endsWith('ies') || word.endsWith('ied')) {
    add(`${word.slice(0, -3)}y`);
  } else if (word.endsWith('es')) {
    add(word.slice(0, -2));
    add(word.slice(0, -1));
  } else if (
    word.endsWith('s') &&
    !word.endsWith('ss') &&
    !word.endsWith('us') &&
    !word.endsWith('is')
  ) {
    add(word.slice(0, -1));
  }

  if (word.endsWith('ed') && !word.endsWith('ied')) {
    const stem = word.slice(0, -2);
    add(stem);
    add(`${stem}e`);
    undouble(stem);
  }

  if (word.endsWith('ing')) {
    const stem = word.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    undouble(stem);
  }

  if (word.endsWith('ier') || word.endsWith('iest')) {
    add(`${word.slice(0, word.endsWith('ier') ? -3 : -4)}y`);
  }

  // British -> American spelling normalization for 19th-century books (e.g. Darwin)
  if (word.endsWith('our') && word.length > 4) add(`${word.slice(0, -3)}or`);
  if (word.endsWith('ours') && word.length > 5) add(`${word.slice(0, -4)}or`);
  if (word.endsWith('ise') && word.length > 4) add(`${word.slice(0, -3)}ize`);
  if (word.endsWith('ised') && word.length > 5) add(`${word.slice(0, -4)}ize`);

  return out;
}

export function rankOf(word: string, ranks: WordRanks): number | null {
  const lower = word.toLowerCase().replace(/’/g, "'");
  let best = ranks.get(lower) ?? null;
  for (const base of baseCandidates(lower)) {
    const rank = ranks.get(base);
    if (rank !== undefined && (best === null || rank < best)) best = rank;
  }
  return best;
}

export function lemmaOf(word: string, ranks: WordRanks): string {
  const lower = word.toLowerCase().replace(/’/g, "'");
  let best = lower;
  let bestRank = ranks.get(lower) ?? null;
  for (const base of baseCandidates(lower)) {
    const rank = ranks.get(base);
    if (rank !== undefined && (bestRank === null || rank < bestRank)) {
      best = base;
      bestRank = rank;
    }
  }
  return best;
}

const ENGLISH = /^[A-Za-z]+(?:['’][A-Za-z]+)*$/;
const SENTENCE_END = /[.!?:;"“”‘’'([—–-]\s*$/;

function looksLikeName(text: string, span: WordSpan): boolean {
  const first = span.word[0];
  if (first === undefined || first === first.toLowerCase()) return false;
  if (span.word.length > 1 && span.word === span.word.toUpperCase()) return true;
  const before = text.slice(0, span.start);
  return before.trim().length > 0 && !SENTENCE_END.test(before);
}

export function englishWords(text: string): WordSpan[] {
  const found: WordSpan[] = [];
  for (const whole of wordsIn(text)) {
    let offset = 0;
    for (const part of whole.word.split('-')) {
      const span: WordSpan = {
        word: part,
        start: whole.start + offset,
        end: whole.start + offset + part.length,
      };
      offset += part.length + 1;
      if (part.length < 2 || !ENGLISH.test(part)) continue;
      if (looksLikeName(text, span)) continue;
      found.push(span);
    }
  }
  return found;
}

/**
 * Server-side precomputation: returns only candidate words above `minRank`
 * (default 1000 — the slider floor) so `app.html` stays <256KB while letting the
 * user slide the vocabulary threshold anywhere from 1,000 to 30,000 instantaneously!
 */
export function extractCandidateWordSpans(
  text: string,
  ranks: WordRanks,
  minRank = WORD_LEVEL_LIMITS.min,
): WordSpanInfo[] {
  const out: WordSpanInfo[] = [];
  for (const span of englishWords(text)) {
    const rank = rankOf(span.word, ranks);
    if (rank !== null && rank < minRank) continue;
    out.push({
      word: span.word,
      lemma: lemmaOf(span.word, ranks),
      start: span.start,
      end: span.end,
      rank,
    });
  }
  return out;
}

export function isNewRank(rank: number, size: number): boolean {
  return rank >= size && rank < size * NEW_BAND_FACTOR;
}

export function levelOf(
  rank: number | null,
  size: number | null,
  mark: WordMark | undefined,
): WordLevel | null {
  if (mark === 'learning') return 'learning';
  if (mark === 'known' || rank === null || size === null) return null;
  return isNewRank(rank, size) ? 'new' : null;
}

export function rankToCefrLabel(rank: number | null): string {
  if (rank === null) return 'C2+';
  if (rank < 1000) return 'A1';
  if (rank < 2500) return 'A2';
  if (rank < 5000) return 'B1';
  if (rank < 10000) return 'B2';
  if (rank < 20000) return 'C1';
  return 'C2';
}

export interface TextPosition {
  readonly index: number;
  readonly offset: number;
}

export function locateOffset(
  lengths: readonly number[],
  offset: number,
  edge: 'start' | 'end',
): TextPosition | null {
  let base = 0;
  for (const [index, length] of lengths.entries()) {
    const inside =
      edge === 'start'
        ? offset >= base && offset < base + length
        : offset > base && offset <= base + length;
    if (inside) return { index, offset: offset - base };
    base += length;
  }
  return null;
}
