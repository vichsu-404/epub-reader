/**
 * Anti-spoiler reading context assembly (adapted from Thoth's coach/context.ts).
 * Ensures summaries strictly come from chapters < currentChapterIndex and respects token budget.
 */

export interface ChapterRecap {
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly summary: string;
}

export interface ContextWindowInput {
  readonly bookTitle: string;
  readonly author: string;
  readonly chapterIndex: number;
  readonly totalChapters: number;
  readonly chapterTitle: string;
  readonly visibleUnits: ReadonlyArray<{ paraIndex: number; unitId: string; text: string }>;
  readonly priorSummaries: readonly ChapterRecap[];
  readonly maxStoryChars?: number;
}

export function buildAntiSpoilerStorySoFar(
  currentChapterIndex: number,
  summaries: readonly ChapterRecap[],
  maxChars = 1400,
): string | null {
  const eligible = summaries
    .filter((s) => s.chapterIndex < currentChapterIndex && s.summary.trim().length > 0)
    .sort((a, b) => a.chapterIndex - b.chapterIndex);

  if (eligible.length === 0) return null;

  const lines = eligible.map(
    (s) => `- Ch ${s.chapterIndex + 1} (${s.chapterTitle}): ${s.summary.trim()}`,
  );
  const full = lines.join('\n');
  if (full.length <= maxChars) return full;

  // Keep the most recent prior chapters when trimming
  const kept: string[] = [];
  let len = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (len + line.length + 1 > maxChars && kept.length > 0) break;
    kept.unshift(line);
    len += line.length + 1;
  }
  return `…(earlier chapters omitted)\n${kept.join('\n')}`;
}

export function formatReadingContext(input: ContextWindowInput): {
  storySoFar: string | null;
  contextText: string;
} {
  const storySoFar = buildAntiSpoilerStorySoFar(
    input.chapterIndex,
    input.priorSummaries,
    input.maxStoryChars ?? 1400,
  );

  const header = [
    `Book: ${input.bookTitle}${input.author ? ` — ${input.author}` : ''}`,
    `Current Chapter: ${input.chapterIndex + 1}/${input.totalChapters} — ${input.chapterTitle}`,
  ];

  if (storySoFar) {
    header.push('', 'Story / Arguments So Far (strictly prior chapters, spoiler-free):', storySoFar);
  }

  const body = input.visibleUnits.map((u) => `[${u.paraIndex}] ${u.text}`).join('\n\n');
  header.push('', 'Currently Visible Paragraphs:', body || '(no visible paragraphs)');

  return {
    storySoFar,
    contextText: header.join('\n'),
  };
}
