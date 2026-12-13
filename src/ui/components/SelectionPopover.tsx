import { useEffect, useRef, useState } from 'preact/hooks';
import { highlightIntent, overlappingHighlights } from '../../core/text/highlight.ts';
import type { HighlightRange } from '../../core/text/highlight.ts';
import { HIGHLIGHT_COLORS } from '../../shared/types.ts';
import type { HighlightColor } from '../../shared/types.ts';
import { addPendingQuote, callTool } from '../api.ts';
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
  const [commentMode, setCommentMode] = useState(false);
  const [commentText, setCommentText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCommentMode(false);
    setCommentText('');
  }, [sel?.unitId, sel?.startOffset, sel?.endOffset]);

  useEffect(() => {
    if (commentMode) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commentMode]);

  useEffect(() => {
    if (!sel || !activeBook || !ch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;
      const key = e.key.toLowerCase();
      if (key === 'q') {
        e.preventDefault();
        e.stopPropagation();
        addPendingQuote({
          bookId: activeBook.bookId,
          bookTitle: activeBook.title,
          chapterIndex: ch.chapterIndex,
          chapterTitle: ch.title,
          paraIndex: sel.paraIndex,
          text: sel.text,
          comment: '',
        });
        activeSelection.value = null;
        window.getSelection()?.removeAllRanges();
      } else if (key === 'c') {
        e.preventDefault();
        e.stopPropagation();
        setCommentMode(true);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [sel?.unitId, sel?.startOffset, sel?.endOffset, activeBook?.bookId, ch?.chapterIndex]);

  if (!sel || !activeBook || !ch) return null;

  const unitHls = ch.highlights.filter((h) => h.unitId === sel.unitId);
  const ranges: HighlightRange[] = unitHls.map((h) => ({
    id: h.id,
    start: h.startOffset,
    end: h.endOffset,
    color: h.color,
  }));

  const clearSelection = () => {
    activeSelection.value = null;
    window.getSelection()?.removeAllRanges();
  };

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
      clearSelection();
    }
  };

  const enqueueSelection = (comment = '') => {
    addPendingQuote({
      bookId: activeBook.bookId,
      bookTitle: activeBook.title,
      chapterIndex: ch.chapterIndex,
      chapterTitle: ch.title,
      paraIndex: sel.paraIndex,
      text: sel.text,
      comment,
    });
    clearSelection();
  };

  const popWidth = commentMode ? 330 : 320;
  const left = Math.max(8, Math.min(sel.x - popWidth / 2, window.innerWidth - popWidth - 8));
  const top = Math.max(8, sel.y - (commentMode ? 96 : 54));

  return (
    <div
      class="floating-card selection-popover"
      style={{ left: `${left}px`, top: `${top}px`, maxWidth: 'calc(100vw - 16px)' }}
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
              clearSelection();
              onLookupWord(s.text, s.contextSentence, s.unitId, s.paraIndex, s.x, s.y);
            }}
          >
            查字
          </button>
        )}
        <button
          class="btn"
          style="height:24px"
          title="加入 Quote（快捷鍵 Q，不會立即送出）"
          onClick={() => enqueueSelection('')}
        >
          <span>Quote</span>
          <kbd class="kbd-hint">Q</kbd>
        </button>
        <button
          class={`btn ${commentMode ? 'btn-active' : 'btn-primary'}`}
          style="height:24px"
          title="為選取文字加上 Comment（快捷鍵 C，稍後一次提問）"
          onClick={() => setCommentMode((v) => !v)}
        >
          <span>Comment</span>
          <kbd class={`kbd-hint ${commentMode ? '' : 'on-primary'}`}>C</kbd>
        </button>
      </div>

      {commentMode && (
        <div class="selection-comment-row">
          <input
            ref={inputRef}
            class="selection-comment-input"
            type="text"
            value={commentText}
            placeholder="輸入 Comment 或疑問（Enter 加入，Esc 取消）…"
            onInput={(e) => setCommentText((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                enqueueSelection(commentText);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setCommentMode(false);
              }
            }}
          />
          <button
            class="btn btn-primary"
            style="height:26px;flex-shrink:0"
            onClick={() => enqueueSelection(commentText)}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}
