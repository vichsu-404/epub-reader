import { useEffect, useState } from 'preact/hooks';
import { HIGHLIGHT_COLORS } from '../../shared/types.ts';
import type { HighlightColor } from '../../shared/types.ts';
import { addPendingQuote, callTool } from '../api.ts';
import { allHighlights, book, chapter, editingHighlight, showToast } from '../state.ts';

export function HighlightEditor() {
  const hl = editingHighlight.value;
  const activeBook = book.value;
  const ch = chapter.value;
  const [note, setNote] = useState(hl?.note ?? '');
  const [color, setColor] = useState<HighlightColor>(hl?.color ?? 'yellow');

  useEffect(() => {
    if (hl) {
      setNote(hl.note);
      setColor(hl.color);
    }
  }, [hl?.id]);

  if (!hl || !activeBook) return null;

  const syncHighlights = (list: typeof allHighlights.value) => {
    allHighlights.value = list;
    if (ch) {
      chapter.value = {
        ...ch,
        highlights: list.filter((h) => h.chapterIndex === ch.chapterIndex),
      };
    }
  };

  const handleSave = async () => {
    try {
      const sc = await callTool('reader_annotations', {
        action: 'update_highlight',
        bookId: activeBook.bookId,
        id: hl.id,
        color,
        note,
      });
      syncHighlights(sc.highlights ?? allHighlights.value);
      editingHighlight.value = null;
      showToast('已儲存劃線筆記');
    } catch (err: any) {
      showToast(`儲存失敗：${err?.message || err}`);
    }
  };

  const handleDelete = async () => {
    try {
      const sc = await callTool('reader_annotations', {
        action: 'delete_highlight',
        bookId: activeBook.bookId,
        id: hl.id,
      });
      syncHighlights(sc.highlights ?? allHighlights.value);
      editingHighlight.value = null;
      showToast('已刪除劃線');
    } catch (err: any) {
      showToast(`刪除失敗：${err?.message || err}`);
    }
  };

  return (
    <div
      class="floating-card hl-editor"
      style={{ left: '50%', top: '22%', transform: 'translateX(-50%)' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="font-size:12.5px;font-weight:500">劃線筆記</strong>
        <div style="display:flex;gap:5px">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              class={`hl-dot ${c}`}
              style={color === c ? 'outline:2px solid var(--accent);outline-offset:1px' : ''}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </div>

      <div style="font-size:11.5px;color:var(--text-secondary);padding:5px 8px;border-left:2.5px solid var(--accent);background:var(--bg-secondary);border-radius:4px;max-height:60px;overflow:hidden">
        {hl.text}
      </div>

      <textarea
        class="hl-textarea"
        value={note}
        placeholder="記下想法、重點，或用 [[筆記ID]] 串連其他筆記…"
        onInput={(e) => setNote((e.currentTarget as HTMLTextAreaElement).value)}
      />

      <div style="display:flex;justify-content:space-between;gap:6px">
        <div style="display:flex;gap:6px">
          <button class="btn btn-danger" onClick={() => void handleDelete()}>
            刪除
          </button>
          <button
            class="btn"
            title="加入 Quote / Comment 待提問清單（連同劃線筆記）"
            onClick={() => {
              addPendingQuote({
                bookId: activeBook.bookId,
                bookTitle: activeBook.title,
                chapterIndex: hl.chapterIndex,
                chapterTitle: hl.chapterTitle,
                paraIndex: hl.paraIndex,
                text: hl.text,
                comment: note,
              });
              editingHighlight.value = null;
            }}
          >
            Quote
          </button>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn" onClick={() => (editingHighlight.value = null)}>
            取消
          </button>
          <button class="btn btn-primary" onClick={() => void handleSave()}>
            儲存
          </button>
        </div>
      </div>
    </div>
  );
}
