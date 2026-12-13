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

export interface QuoteContextItem {
  readonly id: string;
  readonly bookId: string;
  readonly bookTitle: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly paraIndex: number;
  readonly text: string;
  readonly comment: string;
  readonly selected: boolean;
}

export interface ModelContextTextBlock {
  type: 'text';
  text: string;
  _meta?: {
    'com.google.antigravity/ui'?: {
      label: string;
    };
  };
}

export function buildQuotePillLabel(item: QuoteContextItem): string {
  const prefix = item.comment.trim() ? 'Comment' : 'Quote';
  const compact = item.text.replace(/\s+/g, ' ').trim();
  const snippet = compact.length > 22 ? `${compact.slice(0, 21)}…` : compact;
  return `${prefix} · Ch.${item.chapterIndex + 1} [${item.paraIndex}] "${snippet}"`;
}

export function formatSingleQuoteBlock(item: QuoteContextItem): string {
  const lines = [
    `《${item.bookTitle}》第 ${item.chapterIndex + 1} 章「${item.chapterTitle}」第 [${item.paraIndex}] 段：`,
    `> ${item.text}`,
  ];
  const note = item.comment.trim();
  if (note) {
    lines.push(`備註／問題：${note}`);
  }
  return lines.join('\n');
}

export function formatQuoteContextBlocks(items: readonly QuoteContextItem[]): ModelContextTextBlock[] {
  return items
    .filter((i) => i.selected)
    .map((item) => ({
      type: 'text' as const,
      text: formatSingleQuoteBlock(item),
      _meta: {
        'com.google.antigravity/ui': {
          label: buildQuotePillLabel(item),
        },
      },
    }));
}

export function buildBatchQuotePrompt(
  items: readonly QuoteContextItem[],
  overallQuestion = '',
): string {
  const selected = items.filter((i) => i.selected);
  if (selected.length === 0) return '';

  const q = overallQuestion.trim();
  if (selected.length === 1) {
    const item = selected[0]!;
    const note = item.comment.trim();
    const lines = [formatSingleQuoteBlock(item)];
    if (q) {
      lines.push('', q);
    } else if (note) {
      lines.push('', `請針對這段引用與我的備註回覆（若適合，也可用 save_paragraph_note 把重點釘在第 ${item.paraIndex} 段上）。`);
    } else {
      lines.push('', `請在語境下解釋這段文字（若適合，也可用 save_paragraph_note 把重點釘在第 ${item.paraIndex} 段上）。`);
    }
    return lines.join('\n');
  }

  const sections = selected.map((item, idx) => `${idx + 1}. ${formatSingleQuoteBlock(item)}`);
  const footer =
    q ||
    '請針對以上這幾段引用與備註逐一回應並整理彼此的脈絡（若適合，也可用 save_paragraph_note 把重點釘在對應段落上）。';

  return `我在閱讀時整理了以下 ${selected.length} 則引用／備註，想一次請教你：\n\n${sections.join('\n\n')}\n\n${footer}`;
}
