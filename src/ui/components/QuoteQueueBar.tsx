import { useState } from 'preact/hooks';
import {
  clearPendingQuotes,
  removePendingQuote,
  sendSelectedPendingQuotes,
  setAllPendingQuotesSelected,
  togglePendingQuote,
  updatePendingQuoteComment,
} from '../api.ts';
import {
  canUpdateContext,
  pendingQuotes,
  quoteTrayOpen,
  ttsOpen,
} from '../state.ts';
import { IconX } from './Icons.tsx';

export function QuoteQueueBar() {
  const items = pendingQuotes.value;
  const open = quoteTrayOpen.value;
  const [overallQuestion, setOverallQuestion] = useState('');

  if (items.length === 0) return null;

  const selectedCount = items.filter((i) => i.selected).length;
  const allSelected = selectedCount === items.length;
  const bottomOffset = ttsOpen.value ? 62 : 18;

  const handleSend = async () => {
    const ok = await sendSelectedPendingQuotes(overallQuestion);
    if (ok) setOverallQuestion('');
  };

  return (
    <>
      {open && (
        <div
          class="floating-card quote-tray"
          style={{ bottom: `${bottomOffset + 42}px` }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="quote-tray-header">
            <div style="display:flex;align-items:baseline;gap:6px">
              <strong style="font-size:12.5px;font-weight:500">待提問清單</strong>
              <span style="font-size:11px;color:var(--text-tertiary)">
                已選 {selectedCount} / {items.length}
              </span>
            </div>
            <div style="display:flex;align-items:center;gap:4px">
              <button
                class="btn btn-ghost"
                style="height:22px;font-size:11px;padding:0 6px"
                onClick={() => setAllPendingQuotesSelected(!allSelected)}
              >
                {allSelected ? '全不選' : '全選'}
              </button>
              <button
                class="btn btn-ghost"
                style="height:22px;font-size:11px;padding:0 6px"
                onClick={() => clearPendingQuotes()}
              >
                清空
              </button>
              <button
                class="btn btn-ghost btn-icon"
                style="height:22px;min-width:22px"
                title="收合"
                onClick={() => (quoteTrayOpen.value = false)}
              >
                <IconX size={13} />
              </button>
            </div>
          </div>

          {canUpdateContext.value && (
            <div class="quote-tray-hint">
              已勾選項目會即時掛載為左側輸入框的原生引用 pill；可直接於左側輸入提問，或在此點「一次提問」。
            </div>
          )}

          <div class="quote-tray-list">
            {items.map((item) => (
              <div key={item.id} class={`quote-tray-item ${item.selected ? 'selected' : ''}`}>
                <div class="quote-tray-item-top">
                  <label class="quote-tray-check">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={() => togglePendingQuote(item.id)}
                    />
                    <span class="badge-pill" style="font-size:10px;padding:0 5px">
                      {item.comment.trim() ? 'Comment' : 'Quote'}
                    </span>
                    <span class="quote-tray-loc">
                      Ch.{item.chapterIndex + 1} · [{item.paraIndex}]
                    </span>
                  </label>
                  <button
                    class="btn btn-ghost btn-icon"
                    style="height:20px;min-width:20px"
                    title="移除這則"
                    onClick={() => removePendingQuote(item.id)}
                  >
                    <IconX size={12} />
                  </button>
                </div>

                <div class="quote-tray-excerpt">{item.text}</div>

                <input
                  class="quote-tray-comment"
                  type="text"
                  value={item.comment}
                  placeholder="補充 Comment 或疑問（選填）…"
                  onInput={(e) =>
                    updatePendingQuoteComment(item.id, (e.currentTarget as HTMLInputElement).value)
                  }
                />
              </div>
            ))}
          </div>

          <div class="quote-tray-footer">
            <input
              class="quote-tray-overall"
              type="text"
              value={overallQuestion}
              placeholder="整體補充問題（選填，Enter 送出）…"
              onInput={(e) => setOverallQuestion((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <button
              class="btn btn-primary"
              style="height:28px;flex-shrink:0"
              disabled={selectedCount === 0}
              onClick={() => void handleSend()}
            >
              一次提問 ({selectedCount})
            </button>
          </div>
        </div>
      )}

      <div
        class="quote-queue-chip"
        style={{ bottom: `${bottomOffset}px` }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          class="quote-chip-toggle"
          onClick={() => (quoteTrayOpen.value = !open)}
        >
          待提問 {selectedCount}/{items.length}
        </button>
        {selectedCount > 0 && (
          <button
            class="quote-chip-send"
            title="將已勾選的引用與備註一次送給伴讀"
            onClick={() => void handleSend()}
          >
            一次提問
          </button>
        )}
      </div>
    </>
  );
}
