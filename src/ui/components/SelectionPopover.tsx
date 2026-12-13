import { highlightIntent, overlappingHighlights } from '../../core/text/highlight.ts';
import type { HighlightRange } from '../../core/text/highlight.ts';
import { HIGHLIGHT_COLORS } from '../../shared/types.ts';
import type { HighlightColor } from '../../shared/types.ts';
import { callTool, sendChatMessage } from '../api.ts';
import {
  activeSelection,
  allHighlights,
  book,
  chapter,
  showToast,
} from '../state.ts';

export interface SelectionPopoverProps {
  onLookupWord: (word: string, contextSentence: string, unitId: string, paraIndex: number, x: number, y: number) => void;
}

export function SelectionPopover({ onLookupWord }: SelectionPopoverProps) {
  const sel = activeSelection.value;
  const activeBook = book.value;
  const ch = chapter.value;
  if (!sel || !activeBook || !ch) return null;

  const unitHls = ch.highlights.filter((h) => h.unitId === sel.unitId);
  const ranges: HighlightRange[] = unitHls.map((h) => ({
    id: h.id,
    start: h.startOffset,
    end: h.endOffset,
    color: h.color,
  }));

  const applyColor = async (color: HighlightColor) => {
    const intent = highlightIntent(ranges, sel.startOffset, sel.endOffset, color);
    const touched = overlappingHighlights(ranges, sel.startOffset, sel.endOffset);
    try {
      let latestList = allHighlights.value;
      if (intent === 'remove') {
        for (const h of touched) {
          const sc = await callTool('reader_annotations', {
            action: 'delete_highlight',
            bookId: activeBook.bookId,
            id: h.id,
          });
          latestList = sc.highlights ?? latestList;
        }
        showToast('已移除劃線');
      } else if (intent === 'recolour') {
        for (const h of touched) {
          const sc = await callTool('reader_annotations', {
            action: 'update_highlight',
            bookId: activeBook.bookId,
            id: h.id,
            color,
          });
          latestList = sc.highlights ?? latestList;
        }
        showToast('已更新劃線顏色');
      } else {
        const sc = await callTool('reader_annotations', {
          action: 'add_highlight',
          bookId: activeBook.bookId,
          unitId: sel.unitId,
          chapterIndex: ch.chapterIndex,
          chapterTitle: ch.title,
          paraIndex: sel.paraIndex,
          startOffset: sel.startOffset,
          endOffset: sel.endOffset,
          text: sel.text,
          color,
        });
        latestList = sc.highlights ?? latestList;
        showToast('已加入劃線');
      }
      allHighlights.value = latestList;
      chapter.value = {
        ...ch,
        highlights: latestList.filter((h) => h.chapterIndex === ch.chapterIndex),
      };
    } catch (err: any) {
      showToast(`劃線失敗：${err?.message || err}`);
    } finally {
      activeSelection.value = null;
      window.getSelection()?.removeAllRanges();
    }
  };

  const askAi = async () => {
    const prompt = `我在讀《${activeBook.title}》第 ${ch.chapterIndex + 1} 章「${ch.title}」第 [${sel.paraIndex}] 段，想請你解釋這段文字：\n> ${sel.text}\n\n（如果適合的話，也幫我用 save_paragraph_note 把重點釘在第 ${sel.paraIndex} 段上！）`;
    activeSelection.value = null;
    window.getSelection()?.removeAllRanges();
    await sendChatMessage(prompt);
  };

  const left = Math.max(8, Math.min(sel.x - 110, window.innerWidth - 260));
  const top = Math.max(8, sel.y - 54);

  return (
    <div
      class="floating-card selection-popover"
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div class="popover-row">
        {HIGHLIGHT_COLORS.map((c) => {
          const intent = highlightIntent(ranges, sel.startOffset, sel.endOffset, c);
          const title =
            intent === 'remove'
              ? '再次點擊移除劃線'
              : intent === 'recolour'
              ? '更換劃線顏色'
              : '螢光筆劃線';
          return (
            <button
              key={c}
              class={`hl-dot ${c}`}
              title={title}
              onClick={() => void applyColor(c)}
            />
          );
        })}
        {sel.isShortWord && (
          <button
            class="btn btn-ghost"
            style="height:24px"
            onClick={() => {
              const s = sel;
              activeSelection.value = null;
              window.getSelection()?.removeAllRanges();
              onLookupWord(s.text, s.contextSentence, s.unitId, s.paraIndex, s.x, s.y);
            }}
          >
            查字
          </button>
        )}
        <button class="btn btn-primary" style="height:24px" onClick={() => void askAi()}>
          問伴讀
        </button>
      </div>
    </div>
  );
}
