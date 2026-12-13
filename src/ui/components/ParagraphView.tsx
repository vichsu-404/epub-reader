import { useMemo, useState } from 'preact/hooks';
import { segmentText, withMarks } from '../../core/text/highlight.ts';
import type { HighlightRange } from '../../core/text/highlight.ts';
import { rankToCefrLabel } from '../../core/vocab/word-levels.ts';
import { wordAt } from '../../core/vocab/words.ts';
import type {
  BilingualLayout,
  ChapterUnitDTO,
  HighlightDTO,
  ParaNoteDTO,
} from '../../shared/types.ts';
import type { ActiveWordLevelSpan } from '../hooks/useWordLevels.ts';
import { caretOffsetFromPoint } from '../hooks/text-offset.ts';
import {
  activeParaNotes,
  editingHighlight,
  penMode,
  preferences,
  ttsOpen,
  ttsParaIndex,
  ttsPlaying,
} from '../state.ts';

export interface ParagraphViewProps {
  unit: ChapterUnitDTO;
  highlights: HighlightDTO[];
  wordLevels: ActiveWordLevelSpan[];
  notes: ParaNoteDTO[];
  bilingualMode: boolean;
  bilingualLayout: BilingualLayout;
  onWordClick: (info: {
    word: string;
    lemma: string;
    levelLabel: string;
    contextSentence: string;
    unitId: string;
    paraIndex: number;
    x: number;
    y: number;
  }) => void;
  onFootnoteClick: (footnoteUnitId: string) => void;
  onDoubleClickSpeak: (paraIndex: number) => void;
}

export function ParagraphView({
  unit,
  highlights,
  wordLevels,
  notes,
  bilingualMode,
  bilingualLayout,
  onWordClick,
  onFootnoteClick,
  onDoubleClickSpeak,
}: ParagraphViewProps) {
  const [peekRevealed, setPeekRevealed] = useState(false);

  const renderNodes = useMemo(() => {
    const ranges: HighlightRange[] = highlights.map((h) => ({
      id: h.id,
      start: h.startOffset,
      end: h.endOffset,
      color: h.color,
    }));
    const raw = withMarks(segmentText(unit.text, ranges), unit.marks);
    let cursor = 0;
    return raw.map((item) => {
      if (item.node === 'mark') return item;
      const start = cursor;
      cursor += item.segment.text.length;
      return { ...item, start };
    });
  }, [unit.text, unit.marks, highlights]);

  const renderSegmentRuns = (segText: string, segStart: number) => {
    if (wordLevels.length === 0) return segText;
    const segEnd = segStart + segText.length;
    const parts: Array<string | preact.JSX.Element> = [];
    let cursor = segStart;
    for (const span of wordLevels) {
      if (span.end <= segStart) continue;
      if (span.start >= segEnd) break;
      const from = Math.max(span.start, cursor);
      const to = Math.min(span.end, segEnd);
      if (from > cursor) {
        parts.push(segText.slice(cursor - segStart, from - segStart));
      }
      if (to > from) {
        parts.push(
          <span key={`w-${from}`} class={span.level === 'learning' ? 'wl-learning' : 'wl-new'}>
            {segText.slice(from - segStart, to - segStart)}
          </span>,
        );
        cursor = to;
      }
    }
    if (parts.length === 0) return segText;
    if (cursor < segEnd) {
      parts.push(segText.slice(cursor - segStart));
    }
    return parts;
  };

  const highlightById = useMemo(
    () => new Map(highlights.map((h) => [h.id, h])),
    [highlights],
  );

  const isSpeaking = ttsOpen.value && ttsPlaying.value && ttsParaIndex.value === unit.paraIndex;
  const showZh = bilingualMode && Boolean(unit.translation);
  const isSplit = bilingualMode && bilingualLayout === 'split';

  const textClasses = [
    'unit-text',
    `kind-${unit.kind}`,
    unit.presentation.textAlign === 'center' ? 'align-center' : '',
    unit.presentation.textAlign === 'right' ? 'align-right' : '',
    unit.presentation.textIndent === 'first-line' ? 'indent-first-line' : '',
    unit.presentation.fontStyle === 'italic' ? 'style-italic' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleUnitClick = (e: MouseEvent) => {
    if (penMode.value) return;
    if (!preferences.value.clickWordLookup) return;
    // Ignore if user dragged a text selection
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest('mark.epub-hl') || target?.closest('sup.fn-mark') || target?.closest('.para-note-badge')) {
      return;
    }

    const rootEl = e.currentTarget as HTMLElement;
    const offset = caretOffsetFromPoint(rootEl, e.clientX, e.clientY);
    if (offset === null) return;
    const hit = wordAt(unit.text, offset);
    if (!hit || !/^[A-Za-z][A-Za-z'’-]{1,}$/.test(hit.word)) return;

    const spanMeta = unit.wordSpans.find((s) => s.start <= offset && s.end >= offset);
    onWordClick({
      word: hit.word,
      lemma: spanMeta?.lemma ?? hit.word.toLowerCase(),
      levelLabel: spanMeta ? rankToCefrLabel(spanMeta.rank) : '',
      contextSentence: unit.text.slice(Math.max(0, hit.start - 90), Math.min(unit.text.length, hit.end + 110)),
      unitId: unit.unitId,
      paraIndex: unit.paraIndex,
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <div
      class={`unit-block ${isSplit ? 'layout-split' : ''} ${isSpeaking ? 'speaking' : ''}`}
      data-para-idx={unit.paraIndex}
      data-unit-id={unit.unitId}
      onDblClick={() => {
        if (ttsOpen.value) onDoubleClickSpeak(unit.paraIndex);
      }}
    >
      <div
        class={textClasses}
        data-unit-id={unit.unitId}
        data-para-idx={unit.paraIndex}
        onClick={handleUnitClick}
      >
        {renderNodes.map((node, i) => {
          if (node.node === 'mark') {
            return (
              <sup
                key={`m-${i}`}
                class="fn-mark"
                title="檢視註腳"
                onClick={(e) => {
                  e.stopPropagation();
                  if (node.mark.footnoteUnitId) onFootnoteClick(node.mark.footnoteUnitId);
                }}
              >
                [{node.mark.label || '*'}]
              </sup>
            );
          }

          const seg = node.segment;
          const content = renderSegmentRuns(seg.text, node.start);
          if (seg.highlightId && seg.color) {
            const hl = highlightById.get(seg.highlightId);
            return (
              <mark
                key={`h-${i}`}
                class={`epub-hl ${seg.color}`}
                title={hl?.note ? `筆記：${hl.note}` : '點擊編輯劃線筆記'}
                onClick={(e) => {
                  if (penMode.value) return;
                  e.stopPropagation();
                  if (hl) editingHighlight.value = hl;
                }}
              >
                {content}
              </mark>
            );
          }

          return content;
        })}

        {notes.length > 0 && (
          <button
            class="para-note-badge"
            title="檢視段落註解"
            onClick={(e) => {
              e.stopPropagation();
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              activeParaNotes.value = {
                unitId: unit.unitId,
                paraIndex: unit.paraIndex,
                x: rect.left,
                y: rect.bottom + 6,
              };
            }}
          >
            註 {notes.length}
          </button>
        )}
      </div>

      {/* Sibling OUTSIDE .unit-text so highlight/word-level offsets stay 100% invariant */}
      {showZh && (
        <div
          class={`bilingual-zh ${bilingualLayout === 'peek' ? 'peek' : ''} ${peekRevealed ? 'revealed' : ''}`}
          onClick={() => {
            if (bilingualLayout === 'peek') setPeekRevealed(!peekRevealed);
          }}
        >
          {unit.translation}
        </div>
      )}
    </div>
  );
}
