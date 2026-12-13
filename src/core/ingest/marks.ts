import { normalizeText } from '../identity/normalize.ts';

export interface RawMark {
  readonly rawOffset: number;
  readonly label: string;
  readonly target: string;
}

export interface PlacedMark {
  readonly offset: number;
  readonly label: string;
  readonly target: string;
}

export interface NormalizedWithMarks {
  readonly text: string;
  readonly marks: PlacedMark[];
}

const ZERO_WIDTH = /[\u200B-\u200D\uFEFF\u00AD]/;
const WHITESPACE = /\s/;

export function normalizeWithMarks(
  raw: string,
  marks: readonly RawMark[],
): NormalizedWithMarks {
  const composed = raw.normalize('NFC');
  if (composed !== raw) {
    throw new Error('normalizeWithMarks expects NFC-composed text');
  }

  let out = '';
  const at = new Map<number, number>();
  let pendingSpace = false;

  for (let i = 0; i < composed.length; i += 1) {
    at.set(i, out.length);
    const char = composed[i]!;
    if (ZERO_WIDTH.test(char)) continue;

    if (WHITESPACE.test(char)) {
      pendingSpace = out.length > 0;
      continue;
    }

    if (pendingSpace) {
      out += ' ';
      pendingSpace = false;
    }
    out += char;
  }
  at.set(composed.length, out.length);

  const text = out;
  if (text !== normalizeText(raw)) {
    throw new Error('mark offset replay diverged from normalizeText');
  }

  const placed = marks
    .map((mark) => ({
      offset: Math.min(at.get(mark.rawOffset) ?? text.length, text.length),
      label: mark.label,
      target: mark.target,
    }))
    .sort((a, b) => a.offset - b.offset);

  return { text, marks: placed };
}
