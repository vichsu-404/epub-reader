import { useEffect, useRef } from 'preact/hooks';
import {
  callTool,
  connectHost,
  copyTextResilient,
  loadChapter,
  mcpApp,
  sendChatMessage,
  uploadEpubFile,
} from './api.ts';
import { AudiobookPill } from './components/AudiobookPill.tsx';
import { BookshelfView } from './components/BookshelfView.tsx';
import { DictionaryCard } from './components/DictionaryCard.tsx';
import { Drawer } from './components/Drawer.tsx';
import { HighlightEditor } from './components/HighlightEditor.tsx';
import { ParaNotesPopover } from './components/ParaNotesPopover.tsx';
import { QuoteQueueBar } from './components/QuoteQueueBar.tsx';
import { ReadingPenOverlay } from './components/ReadingPenOverlay.tsx';
import { ReaderView } from './components/ReaderView.tsx';
import { SearchOverlay } from './components/SearchOverlay.tsx';
import { SelectionPopover } from './components/SelectionPopover.tsx';
import { storedOffset } from './hooks/text-offset.ts';
import {
  activeDict,
  activeSelection,
  applyThemeAttributes,
  book,
  canMessage,
  chapter,
  closeAllPopovers,
  draggingOver,
  drawerOpen,
  editingHighlight,
  lightboxSrc,
  loadingMessage,
  penMode,
  pendingScrollRatio,
  preferences,
  promptFallback,
  showToast,
  toastText,
  togglePenMode,
  view,
} from './state.ts';

export function App() {
  const playTriggerRef = useRef<((paraIdx: number) => void) | null>(null);

  useEffect(() => {
    applyThemeAttributes(preferences.value);
    connectHost().catch((err) => {
      loadingMessage.value = `初始化失敗：${err?.message || err}`;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const hadModal =
          Boolean(
            drawerOpen.value ||
              lightboxSrc.value ||
              promptFallback.value ||
              activeSelection.value ||
              activeDict.value ||
              editingHighlight.value,
          );
        closeAllPopovers();
        drawerOpen.value = false;
        lightboxSrc.value = null;
        promptFallback.value = null;
        if (!hadModal && penMode.value) {
          togglePenMode(false);
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (drawerOpen.value || promptFallback.value || editingHighlight.value || lightboxSrc.value) return;

      if (view.value === 'reader' && chapter.value) {
        const scroller = document.querySelector<HTMLElement>('.reader-scroll');
        const ch = chapter.value;
        const mode = preferences.value.arrowKeyMode ?? 'page';

        const pageTurn = (dir: 1 | -1) => {
          if (!scroller) return;
          e.preventDefault();
          const step = Math.max(160, Math.round(scroller.clientHeight * 0.88));
          const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8;
          const atTop = scroller.scrollTop <= 8;

          if (dir === 1) {
            if (atBottom && ch.chapterIndex < ch.totalChapters - 1) {
              void loadChapter(ch.chapterIndex + 1);
            } else {
              scroller.scrollBy({ top: step, behavior: 'smooth' });
            }
          } else {
            if (atTop && ch.chapterIndex > 0) {
              pendingScrollRatio.value = 1;
              void loadChapter(ch.chapterIndex - 1, true);
            } else {
              scroller.scrollBy({ top: -step, behavior: 'smooth' });
            }
          }
        };

        if (e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          togglePenMode();
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'j') {
          if (scroller) {
            e.preventDefault();
            scroller.scrollBy({ top: 120, behavior: 'smooth' });
          }
        } else if (e.key === 'ArrowUp' || e.key === 'k') {
          if (scroller) {
            e.preventDefault();
            scroller.scrollBy({ top: -120, behavior: 'smooth' });
          }
        } else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
          pageTurn(1);
        } else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
          pageTurn(-1);
        } else if (e.key === 'ArrowRight') {
          if (mode === 'page') {
            pageTurn(1);
          } else if (ch.chapterIndex < ch.totalChapters - 1) {
            e.preventDefault();
            void loadChapter(ch.chapterIndex + 1);
          }
        } else if (e.key === 'ArrowLeft') {
          if (mode === 'page') {
            pageTurn(-1);
          } else if (ch.chapterIndex > 0) {
            e.preventDefault();
            void loadChapter(ch.chapterIndex - 1);
          }
        } else if (e.key === ']' && ch.chapterIndex < ch.totalChapters - 1) {
          e.preventDefault();
          void loadChapter(ch.chapterIndex + 1);
        } else if (e.key === '[' && ch.chapterIndex > 0) {
          e.preventDefault();
          void loadChapter(ch.chapterIndex - 1);
        }
      }
    };

    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      draggingOver.value = true;
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) draggingOver.value = false;
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      draggingOver.value = false;
      const file = e.dataTransfer?.files?.[0];
      if (file) void uploadEpubFile(file);
    };

    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const lookupWord = async (info: {
    word: string;
    lemma: string;
    levelLabel: string;
    contextSentence: string;
    unitId: string | null;
    paraIndex: number | null;
    x: number;
    y: number;
  }) => {
    activeDict.value = {
      ...info,
      loading: true,
      entry: null,
    };
    try {
      const entry = await callTool('reader_dictionary', { action: 'lookup', word: info.word });
      if (activeDict.value?.word === info.word) {
        activeDict.value = { ...activeDict.value, loading: false, entry };
      }
    } catch {
      if (activeDict.value?.word === info.word) {
        activeDict.value = { ...activeDict.value, loading: false, entry: { found: false, word: info.word } };
      }
    }
  };

  const handlePointerUpSelection = () => {
    if (penMode.value) {
      activeSelection.value = null;
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      activeSelection.value = null;
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 2) {
      activeSelection.value = null;
      return;
    }

    const range = sel.getRangeAt(0);
    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement;
    const unitEl = startEl?.closest<HTMLElement>('.unit-text[data-unit-id]');
    if (!unitEl) {
      activeSelection.value = null;
      return;
    }

    const unitId = unitEl.dataset.unitId!;
    const paraIndex = Number(unitEl.dataset.paraIdx ?? 0);
    const unit = chapter.value?.units.find((u) => u.unitId === unitId);
    if (!unit) return;

    const sOff = storedOffset(unitEl, range.startContainer, range.startOffset);
    // Clip end offset cleanly when triple-click spills into the next paragraph
    const endInside = unitEl.contains(range.endContainer);
    const eOff = endInside
      ? storedOffset(unitEl, range.endContainer, range.endOffset)
      : unit.text.length;

    if (sOff === null || eOff === null || eOff <= sOff) {
      activeSelection.value = null;
      return;
    }

    const clippedText = unit.text.slice(sOff, eOff).trim();
    if (!clippedText) return;

    const rect = range.getBoundingClientRect();
    const isShortWord = /^[A-Za-z][A-Za-z'’-]{1,28}$/.test(clippedText);
    activeSelection.value = {
      unitId,
      paraIndex,
      startOffset: sOff,
      endOffset: eOff,
      text: clippedText,
      contextSentence: unit.text.slice(Math.max(0, sOff - 80), Math.min(unit.text.length, eOff + 100)),
      isShortWord,
      x: rect.left + rect.width / 2,
      y: rect.top,
    };
  };

  const handleStartBookSession = async (translateChapter = false) => {
    const activeBook = book.value;
    const ch = chapter.value;
    if (!activeBook) return;
    showToast('正在建立專屬伴讀對話…', 4000);
    try {
      const sc = await callTool('reader_session', {
        action: 'create',
        bookId: activeBook.bookId,
        chapterIndex: ch?.chapterIndex,
        translateChapter,
      });
      if (sc?.ok && sc.conversationId) {
        book.value = {
          ...activeBook,
          sessionId: sc.conversationId,
          sessionTitle: sc.sessionTitle ?? activeBook.sessionTitle,
        };
        showToast(`已建立專屬對話「${sc.sessionTitle}」，可從左側對話清單切換`, 4200);
        return;
      }

      if (sc?.needsHostNewChat && sc.prompt && canMessage.value) {
        const msgRes = await mcpApp.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: sc.prompt }],
          _meta: { 'com.google.antigravity/message': { target: 'new' } },
        });
        if (!msgRes?.isError) {
          const convId = msgRes?._meta?.['com.google.antigravity/message']?.conversationId;
          if (convId) {
            await callTool('reader_session', {
              action: 'save',
              bookId: activeBook.bookId,
              sessionId: convId,
              sessionTitle: sc.sessionTitle,
            }).catch(() => {});
            book.value = {
              ...activeBook,
              sessionId: convId,
              sessionTitle: sc.sessionTitle ?? activeBook.sessionTitle,
            };
          }
          showToast('已建立本書專屬對話，請從左側對話清單切換', 4200);
          return;
        }
      }

      if (sc?.prompt) {
        const copied = await copyTextResilient(sc.prompt);
        promptFallback.value = {
          title: '建立本書專屬對話',
          prompt: sc.prompt,
          copied,
          allowSendInCurrentChat: canMessage.value,
          hint: canMessage.value
            ? '無法自動在背景建立新對話。你可以點「在目前對話開始」直接送出，或複製以下開場指令貼到新對話。'
            : copied
            ? '目前視窗尚未綁定進行中的對話（剛開啟的空白新對話需先送出第一則訊息，或全頁視窗未綁定對話）。已自動複製開場指令，直接貼到左側輸入框送出即可；對話建立後即可一鍵直連。'
            : '目前視窗尚未綁定進行中的對話（剛開啟的空白新對話需先送出第一則訊息，或全頁視窗未綁定對話）。請複製以下開場指令貼到左側輸入框送出即可。',
        };
      }
    } catch (err: any) {
      showToast(`建立失敗：${err?.message || err}`);
    }
  };

  return (
    <div class="app-shell" onMouseDown={() => closeAllPopovers()}>
      {draggingOver.value && <div class="drop-overlay">放開以匯入 EPUB 至書房</div>}

      {view.value === 'bookshelf' ? (
        <BookshelfView />
      ) : (
        <ReaderView
          onWordClick={(info) => void lookupWord(info)}
          onDoubleClickSpeak={(paraIdx) => playTriggerRef.current?.(paraIdx)}
          onPointerUpSelection={handlePointerUpSelection}
          onStartBookSession={(tr) => void handleStartBookSession(tr)}
        />
      )}

      <Drawer />
      <SearchOverlay />
      <SelectionPopover
        onLookupWord={(word, contextSentence, unitId, paraIndex, x, y) =>
          void lookupWord({
            word,
            lemma: word.toLowerCase(),
            levelLabel: '',
            contextSentence,
            unitId,
            paraIndex,
            x,
            y,
          })
        }
      />
      <HighlightEditor />
      <DictionaryCard />
      <ParaNotesPopover />
      <QuoteQueueBar />
      <ReadingPenOverlay />
      <AudiobookPill playTriggerRef={playTriggerRef} />

      {lightboxSrc.value && (
        <div class="lightbox" onClick={() => (lightboxSrc.value = null)}>
          <img src={lightboxSrc.value} alt="" />
        </div>
      )}

      {promptFallback.value && (
        <div class="drawer-backdrop" onClick={() => (promptFallback.value = null)}>
          <div
            class="floating-card"
            style={{
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'min(440px, calc(100vw - 32px))',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div style="display:flex;align-items:center;justify-content:space-between">
              <strong style="font-size:13.5px;font-weight:500">{promptFallback.value.title}</strong>
              <button class="btn btn-ghost" onClick={() => (promptFallback.value = null)}>
                關閉
              </button>
            </div>
            <div style="font-size:12px;line-height:1.6;color:var(--text-secondary)">
              {promptFallback.value.hint ??
                (promptFallback.value.copied
                  ? '目前視窗尚未綁定進行中的對話（空白新對話頁需先送出第一則訊息，或全頁視窗未綁定對話）。已為你複製指令，直接貼到左側輸入框送出即可。'
                  : '目前視窗尚未綁定進行中的對話（空白新對話頁需先送出第一則訊息，或全頁視窗未綁定對話）。請複製以下指令貼到左側輸入框送出即可。')}
            </div>
            <textarea
              class="hl-textarea"
              readOnly
              value={promptFallback.value.prompt}
              style="min-height:110px;font-size:12px"
              onClick={(e) => (e.currentTarget as HTMLTextAreaElement).select()}
            />
            <div style="display:flex;justify-content:flex-end;gap:6px">
              {promptFallback.value.allowSendInCurrentChat && (
                <button
                  class="btn"
                  onClick={async () => {
                    const p = promptFallback.value!.prompt;
                    promptFallback.value = null;
                    await sendChatMessage(p, '建立本書專屬對話');
                  }}
                >
                  在目前對話開始
                </button>
              )}
              <button
                class="btn btn-primary"
                onClick={async () => {
                  const ok = await copyTextResilient(promptFallback.value!.prompt);
                  showToast(ok ? '已複製開場指令' : '請手動全選上方文字複製');
                }}
              >
                複製指令
              </button>
            </div>
          </div>
        </div>
      )}

      {toastText.value && <div class="toast">{toastText.value}</div>}
    </div>
  );
}
