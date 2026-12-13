import { useState } from 'preact/hooks';
import { callTool } from '../api.ts';
import { activeParaNotes, book, chapter, showToast } from '../state.ts';
import { IconX } from './Icons.tsx';
import { MarkdownView } from './MarkdownView.tsx';

export function ParaNotesPopover() {
  const target = activeParaNotes.value;
  const activeBook = book.value;
  const ch = chapter.value;
  const [draft, setDraft] = useState('');

  if (!target || !activeBook || !ch) return null;

  const notes = ch.paraNotes[target.unitId] ?? ch.paraNotes[String(target.paraIndex)] ?? [];

  const handleAdd = async () => {
    const text = draft.trim();
    if (!text) return;
    try {
      const sc = await callTool('reader_annotations', {
        action: 'add_note',
        bookId: activeBook.bookId,
        unitId: target.unitId,
        chapterIndex: ch.chapterIndex,
        paraIndex: target.paraIndex,
        text,
      });
      chapter.value = {
        ...ch,
        revision: sc.revision ?? ch.revision + 1,
        paraNotes: sc.chapterParaNotes ?? ch.paraNotes,
      };
      setDraft('');
      showToast('已釘上段落筆記');
    } catch (err: any) {
      showToast(`新增失敗：${err?.message || err}`);
    }
  };

  const handleDelete = async (noteId: string) => {
    try {
      const sc = await callTool('reader_annotations', {
        action: 'delete_note',
        bookId: activeBook.bookId,
        chapterIndex: ch.chapterIndex,
        id: noteId,
      });
      chapter.value = {
        ...ch,
        revision: sc.revision ?? ch.revision + 1,
        paraNotes: sc.chapterParaNotes ?? ch.paraNotes,
      };
    } catch {
      // ignore
    }
  };

  const left = Math.max(8, Math.min(target.x, window.innerWidth - 320));
  const top = Math.max(8, Math.min(target.y, window.innerHeight - 260));

  return (
    <div
      class="floating-card para-notes-popover"
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="font-size:12.5px;font-weight:500">第 {target.paraIndex + 1} 段註解</strong>
        <button class="btn btn-ghost btn-icon" onClick={() => (activeParaNotes.value = null)}>
          <IconX size={13} />
        </button>
      </div>

      <div style="overflow-y:auto;display:flex;flex-direction:column;gap:6px;max-height:220px">
        {notes.length === 0 ? (
          <div style="font-size:12px;color:var(--text-secondary)">尚無筆記。</div>
        ) : (
          notes.map((n) => (
            <div key={n.id} class="drawer-entry">
              <MarkdownView source={n.text} />
              <div style="display:flex;justify-content:flex-end">
                <button
                  class="btn"
                  style="height:20px;font-size:10.5px;padding:0 6px"
                  onClick={() => void handleDelete(n.id)}
                >
                  刪除
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div class="input-row">
        <input
          class="text-input"
          type="text"
          value={draft}
          placeholder="寫下筆記或重點…"
          onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && void handleAdd()}
        />
        <button class="btn btn-primary" onClick={() => void handleAdd()}>
          釘上
        </button>
      </div>
    </div>
  );
}
