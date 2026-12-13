import type { HighlightColor } from '../../shared/types.ts';

export interface HighlightRange {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly color: HighlightColor;
}

export interface TextSegment {
  readonly text: string;
  readonly highlightId: string | null;
  readonly color: HighlightColor | null;
}

export interface TextMark {
  readonly offset: number;
  readonly label: string;
  readonly footnoteUnitId: string | null;
}

export type RenderNode =
  | { readonly node: 'text'; readonly segment: TextSegment }
  | { readonly node: 'mark'; readonly mark: TextMark };

export type HighlightIntent = 'add' | 'remove' | 'recolour';

function usable(ranges: readonly HighlightRange[], length: number): HighlightRange[] {
  return ranges
    .map((range) => ({
      ...range,
      start: Math.max(0, Math.min(range.start, length)),
      end: Math.max(0, Math.min(range.end, length)),
    }))
    .filter((range) => range.end > range.start);
}

export function overlappingHighlights(
  ranges: readonly HighlightRange[],
  start: number,
  end: number,
): HighlightRange[] {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  if (to <= from) return [];
  return ranges.filter((range) => range.start < to && range.end > from);
}

export function highlightIntent(
  ranges: readonly HighlightRange[],
  start: number,
  end: number,
  color: HighlightColor,
): HighlightIntent {
  const touched = overlappingHighlights(ranges, start, end);
  if (touched.length === 0) return 'add';
  return touched.every((range) => range.color === color) ? 'remove' : 'recolour';
}

export function highlightPreview(
  unitText: string,
  start: number,
  end: number,
  max = 160,
): string {
  const from = Math.max(0, Math.min(start, unitText.length));
  const to = Math.max(from, Math.min(end, unitText.length));
  const slice = unitText.slice(from, to).trim();
  return slice.length > max ? `${slice.slice(0, max)}…` : slice;
}

export function segmentText(
  text: string,
  ranges: readonly HighlightRange[],
): TextSegment[] {
  const valid = usable(ranges, text.length);
  if (valid.length === 0) {
    return text.length > 0 ? [{ text, highlightId: null, color: null }] : [];
  }

  const boundaries = [
    ...new Set([0, text.length, ...valid.flatMap((r) => [r.start, r.end])]),
  ].sort((a, b) => a - b);

  const segments: TextSegment[] = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const from = boundaries[i]!;
    const to = boundaries[i + 1]!;
    if (to <= from) continue;

    let covering: HighlightRange | null = null;
    for (const range of valid) {
      if (range.start <= from && range.end >= to) covering = range;
    }

    const slice = text.slice(from, to);
    const previous = segments.at(-1);
    if (previous && previous.highlightId === (covering?.id ?? null)) {
      segments[segments.length - 1] = { ...previous, text: previous.text + slice };
      continue;
    }

    segments.push({
      text: slice,
      highlightId: covering?.id ?? null,
      color: covering?.color ?? null,
    });
  }

  return segments;
}

export function withMarks(
  segments: readonly TextSegment[],
  marks: readonly TextMark[],
): RenderNode[] {
  const ordered = [...marks]
    .filter((mark) => mark.offset >= 0)
    .sort((a, b) => a.offset - b.offset);
  if (ordered.length === 0) {
    return segments.map((segment) => ({ node: 'text' as const, segment }));
  }

  const out: RenderNode[] = [];
  let cursor = 0;
  let next = 0;

  for (const segment of segments) {
    const start = cursor;
    const end = cursor + segment.text.length;
    let taken = 0;

    while (next < ordered.length && ordered[next]!.offset <= end) {
      const mark = ordered[next]!;
      const cut = Math.max(0, mark.offset - start);
      if (cut > taken) {
        out.push({
          node: 'text',
          segment: { ...segment, text: segment.text.slice(taken, cut) },
        });
        taken = cut;
      }
      out.push({ node: 'mark', mark });
      next += 1;
    }

    if (taken < segment.text.length) {
      out.push({
        node: 'text',
        segment: { ...segment, text: segment.text.slice(taken) },
      });
    }
    cursor = end;
  }

  for (; next < ordered.length; next += 1) {
    out.push({ node: 'mark', mark: ordered[next]! });
  }

  return out;
}
