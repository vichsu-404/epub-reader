import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  loadChapter,
  refreshBookshelf,
  requestTranslateWholeBook,
  saveStateDebounced,
  sendChatMessage,
} from '../api.ts';
import { useRevisionWatcher } from '../hooks/useRevisionWatcher.ts';
import { computeChapterWordLevels } from '../hooks/useWordLevels.ts';
import {
  aaOpen,
  bilingualChipDismissedKey,
  book,
  chapter,
  closeAllPopovers,
  drawerOpen,
  jumpTarget,
  lightboxSrc,
  loadingMessage,
  penMode,
  pendingScrollRatio,
  preferences,
  searchOpen,
  showToast,
  togglePenMode,
  ttsOpen,
  view,
  wordMarks,
} from '../state.ts';
import { AppearancePanel } from './AppearancePanel.tsx';
import {
  IconChevronLeft,
  IconChevronRight,
  IconHeadphones,
  IconLibrary,
  IconMenu,
  IconMore,
  IconPen,
  IconSearch,
  IconX,
} from './Icons.tsx';
import { ParagraphView } from './ParagraphView.tsx';

export interface ReaderViewProps {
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
  onDoubleClickSpeak: (paraIndex: number) => void;
  onPointerUpSelection: () => void;
  onStartBookSession: (translateChapter?: boolean) => void;
}

export function ReaderView({
  onWordClick,
  onDoubleClickSpeak,
  onPointerUpSelection,
  onStartBookSession,
}: ReaderViewProps) {
  const scrollRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const [scrollPct, setScrollPct] = useState(0);
  const [companionMenuOpen, setCompanionMenuOpen] = useState(false);

  const activeBook = book.value;
  const ch = chapter.value;
  const prefs = preferences.value;
  const marks = wordMarks.value;

  const wordLevelsByUnit = useMemo(
    () => computeChapterWordLevels(ch, prefs, marks),
    [ch, prefs.wordLevelsEnabled, prefs.wordLevelSize, prefs.vocabDedupe, marks],
  );
  useRevisionWatcher();

  // Close companion menu whenever global popovers close
  useEffect(() => {
    const close = () => setCompanionMenuOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const flowItems = useMemo(() => {
    if (!ch) return [];
    const items: Array<
      | { kind: 'unit'; seq: number; data: (typeof ch.units)[number] }
      | { kind: 'figure'; seq: number; data: (typeof ch.figures)[number] }
    > = [
      ...ch.units.map((u) => ({ kind: 'unit' as const, seq: u.seq, data: u })),
      ...ch.figures.map((f) => ({ kind: 'figure' as const, seq: f.seq, data: f })),
    ];
    items.sort((a, b) => a.seq - b.seq);
    return items;
  }, [ch]);

  const highlightsByUnit = useMemo(() => {
    const map = new Map<string, NonNullable<typeof ch>['highlights']>();
    if (!ch) return map;
    for (const h of ch.highlights) {
      const key = h.unitId || String(h.paraIndex);
      const arr = map.get(key) ?? [];
      arr.push(h);
      map.set(key, arr);
    }
    return map;
  }, [ch]);

  const translatedCount = useMemo(
    () => (ch ? ch.units.filter((u) => Boolean(u.translation)).length : 0),
    [ch],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !ch) return;
    if (pendingScrollRatio.value !== null) {
      const ratio = pendingScrollRatio.value;
      pendingScrollRatio.value = null;
      requestAnimationFrame(() => {
        const max = el.scrollHeight - el.clientHeight;
        el.scrollTop = Math.max(0, max * ratio);
      });
    } else if (!jumpTarget.value) {
      el.scrollTop = 0;
    }
  }, [ch?.bookId, ch?.chapterIndex]);

  useEffect(() => {
    const jt = jumpTarget.value;
    const root = contentRef.current;
    if (!jt || !root || !ch) return;
    jumpTarget.value = null;
    requestAnimationFrame(() => {
      let targetEl: HTMLElement | null = null;
      if (typeof jt.paraIndex === 'number') {
        targetEl = root.querySelector<HTMLElement>(`.unit-block[data-para-idx="${jt.paraIndex}"]`);
      } else if (jt.highlightText) {
        const needle = jt.highlightText.toLowerCase();
        const match = ch.units.find((u) => u.text.toLowerCase().includes(needle));
        if (match) {
          targetEl = root.querySelector<HTMLElement>(`.unit-block[data-para-idx="${match.paraIndex}"]`);
        }
      }
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.remove('jump-flash');
        void targetEl.offsetWidth;
        targetEl.classList.add('jump-flash');
      }
    });
  }, [jumpTarget.value, ch?.chapterIndex]);

  const handleScroll = () => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || !ch) return;

    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.max(0, Math.min(1, el.scrollTop / max));
    setScrollPct(Math.round(ratio * 100));

    const scrollRect = el.getBoundingClientRect();
    const blocks = content.querySelectorAll<HTMLElement>('.unit-block[data-para-idx]');
    let vStart = 0;
    let vEnd = 6;
    let foundFirst = false;
    for (const blk of blocks) {
      const r = blk.getBoundingClientRect();
      if (r.bottom >= scrollRect.top + 8 && r.top <= scrollRect.bottom - 8) {
        const idx = Number(blk.dataset.paraIdx);
        if (!foundFirst) {
          vStart = idx;
          foundFirst = true;
        }
        vEnd = idx;
      }
    }
    saveStateDebounced({
      chapterIndex: ch.chapterIndex,
      scrollRatio: ratio,
      visibleStart: vStart,
      visibleEnd: vEnd,
    });
  };

  const requestTranslation = async () => {
    setCompanionMenuOpen(false);
    if (!activeBook || !ch) return;
    const nextStart = translatedCount < ch.units.length ? translatedCount : 0;
    const prompt = `請呼叫 get_chapter_text(bookId="${activeBook.bookId}", chapterIndex=${ch.chapterIndex}, startPara=${nextStart}) 讀取《${activeBook.title}》「${ch.title}」的原文，將段落翻譯成自然流暢的繁體中文並用 save_chapter_translations(bookId="${activeBook.bookId}", chapterIndex=${ch.chapterIndex}, items=[{ paraIndex: 0, text: "..." }, ...]) 存起來。`;
    const sent = await sendChatMessage(prompt);
    if (sent) {
      saveStateDebounced({ preferences: { bilingualMode: true } });
      showToast('已請求翻譯本章，完成後將自動同步至頁面');
    }
  };

  const requestIntro = async () => {
    setCompanionMenuOpen(false);
    if (!activeBook || !ch) return;
    await sendChatMessage(
      `請呼叫 get_chapter_text(bookId="${activeBook.bookId}", chapterIndex=${ch.chapterIndex}, startPara=0) 幫我導讀《${activeBook.title}》「${ch.title}」的核心論點與關鍵單詞（不要劇透後續章節）。`,
    );
  };

  const requestQuiz = async () => {
    setCompanionMenuOpen(false);
    if (!activeBook || !ch) return;
    await sendChatMessage(
      `我剛讀完《${activeBook.title}》「${ch.title}」，請幫我做一個簡短的章節重點總結與 3 題小測驗。`,
    );
  };

  const handleFootnoteClick = (fnUnitId: string) => {
    const el = contentRef.current?.querySelector<HTMLElement>(`[data-footnote-id="${fnUnitId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('jump-flash');
    }
  };

  const chipKey = activeBook && ch ? `${activeBook.bookId}:${ch.chapterIndex}` : null;
  const showFloatChip =
    Boolean(ch) &&
    prefs.bilingualMode &&
    translatedCount > 0 &&
    translatedCount < (ch?.units.length ?? 0) &&
    bilingualChipDismissedKey.value !== chipKey;

  const isSplit = prefs.bilingualMode && prefs.bilingualLayout === 'split';

  return (
    <section class="view-shell">
      <div class="progress-track">
        <div class="progress-fill" style={{ width: `${scrollPct}%` }} />
      </div>

      <header class="reader-header">
        <div class="toolbar-left">
          <button
            class="btn btn-ghost"
            title="回到書房"
            onClick={() => {
              closeAllPopovers();
              view.value = 'bookshelf';
              void refreshBookshelf();
            }}
          >
            <IconLibrary />
            <span>書房</span>
          </button>
          <button
            class="btn btn-ghost btn-icon"
            title="目錄、導覽、劃線與生字"
            onClick={() => {
              closeAllPopovers();
              drawerOpen.value = !drawerOpen.value;
            }}
          >
            <IconMenu />
          </button>
          <span class="header-sep">/</span>
          <span class="header-pill" title={activeBook?.title ?? 'EPUB Reader'}>
            {activeBook?.title ?? 'EPUB Reader'}
          </span>
        </div>

        <div class="toolbar-right">
          <button
            class={`btn btn-ghost ${prefs.bilingualMode ? 'btn-active' : ''}`}
            title="切換中英對照"
            onClick={() => saveStateDebounced({ preferences: { bilingualMode: !prefs.bilingualMode } })}
          >
            中英
          </button>
          <button
            class={`btn btn-ghost ${aaOpen.value ? 'btn-active' : ''}`}
            title="排版與生詞設定"
            onClick={(e) => {
              e.stopPropagation();
              const next = !aaOpen.value;
              closeAllPopovers();
              setCompanionMenuOpen(false);
              aaOpen.value = next;
            }}
          >
            Aa
          </button>
          <button
            class={`btn btn-ghost btn-icon ${penMode.value ? 'btn-active' : ''}`}
            title="閱讀筆模式（快捷鍵 P）：視覺跟讀、左鍵拖曳不跳選單"
            onClick={() => togglePenMode()}
          >
            <IconPen />
          </button>
          <button
            class={`btn btn-ghost btn-icon ${ttsOpen.value ? 'btn-active' : ''}`}
            title="有聲朗讀"
            onClick={() => (ttsOpen.value = !ttsOpen.value)}
          >
            <IconHeadphones />
          </button>
          <button
            class={`btn btn-ghost btn-icon ${searchOpen.value ? 'btn-active' : ''}`}
            title="全書搜尋"
            onClick={(e) => {
              e.stopPropagation();
              const next = !searchOpen.value;
              closeAllPopovers();
              setCompanionMenuOpen(false);
              searchOpen.value = next;
            }}
          >
            <IconSearch />
          </button>
          <button
            class={`btn btn-ghost ${companionMenuOpen ? 'btn-active' : ''}`}
            title="伴讀功能"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              closeAllPopovers();
              setCompanionMenuOpen(!companionMenuOpen);
            }}
          >
            <IconMore />
            <span>伴讀</span>
          </button>
        </div>
      </header>

      {/* Progressive Disclosure Companion Menu */}
      {companionMenuOpen && (
        <div class="companion-menu" onMouseDown={(e) => e.stopPropagation()}>
          <button class="menu-item" onClick={() => void requestIntro()}>
            <span>導讀本章</span>
          </button>
          <button class="menu-item" onClick={() => void requestTranslation()}>
            <span>{translatedCount > 0 ? `續翻本章 (${translatedCount}/${ch?.units.length ?? 0})` : '翻譯本章為繁中'}</span>
          </button>
          <button
            class="menu-item"
            onClick={() => {
              setCompanionMenuOpen(false);
              void requestTranslateWholeBook();
            }}
          >
            <span>翻譯全書</span>
            <span style="font-size:11px;color:var(--text-tertiary)">
              {activeBook?.translationSummary?.translatedChapters ?? 0}/{activeBook?.totalChapters ?? 0}
            </span>
          </button>
          <button class="menu-item" onClick={() => void requestQuiz()}>
            <span>本章總結與提問</span>
          </button>
          <div class="panel-divider" />
          <button
            class="menu-item accent"
            onClick={() => {
              setCompanionMenuOpen(false);
              onStartBookSession(false);
            }}
          >
            <span>建立本書專屬對話</span>
          </button>
        </div>
      )}

      {showFloatChip && (
        <div class="bilingual-float-chip">
          <button class="bilingual-chip-action" onClick={() => void requestTranslation()}>
            續翻本章（{translatedCount}/{ch!.units.length}）
          </button>
          <button
            class="bilingual-chip-close"
            title="隱藏"
            onClick={() => (bilingualChipDismissedKey.value = chipKey)}
          >
            <IconX size={12} />
          </button>
        </div>
      )}

      {aaOpen.value && <AppearancePanel />}

      <main
        ref={scrollRef}
        class={`reader-scroll ${penMode.value ? 'pen-mode' : ''}`}
        onScroll={handleScroll}
        onPointerUp={onPointerUpSelection}
      >
        {activeBook && ch && (
          <>
            <div class={`chapter-header-block ${isSplit ? 'wide' : ''}`}>
              <div style="min-width:0">
                <div class="chapter-eyebrow">
                  Chapter {ch.chapterIndex + 1} of {ch.totalChapters}
                </div>
                <h1 class="chapter-title-display">{ch.title}</h1>
              </div>
              <span class="chapter-readtime">
                {ch.estimatedMinutes} min · {ch.wordCount.toLocaleString()} words
              </span>
            </div>

            {prefs.bilingualMode && translatedCount === 0 && (
              <div class="bilingual-empty-banner">
                <span>本章尚未建立中文對照翻譯。</span>
                <button class="btn btn-primary" onClick={() => void requestTranslation()}>
                  翻譯本章
                </button>
              </div>
            )}
          </>
        )}

        <article
          ref={contentRef}
          class={`reader-content font-${prefs.fontFamily} ${isSplit ? 'bilingual-split' : ''}`}
        >
          {loadingMessage.value || !ch ? (
            <div class="empty-state">{loadingMessage.value ?? '尚未載入書籍'}</div>
          ) : (
            <>
              {flowItems.map((item) => {
                if (item.kind === 'figure') {
                  return (
                    <figure key={item.data.unitId} class="figure-block">
                      <img
                        src={item.data.dataUrl}
                        alt={item.data.alt ?? ''}
                        onClick={() => (lightboxSrc.value = item.data.dataUrl)}
                      />
                      {item.data.alt && <figcaption class="figure-caption">{item.data.alt}</figcaption>}
                    </figure>
                  );
                }

                const unit = item.data;
                const unitHighlights =
                  highlightsByUnit.get(unit.unitId) ??
                  highlightsByUnit.get(String(unit.paraIndex)) ??
                  [];
                const unitNotes =
                  ch.paraNotes[unit.unitId] ?? ch.paraNotes[String(unit.paraIndex)] ?? [];
                const unitWordLevels = wordLevelsByUnit.get(unit.unitId) ?? [];

                return (
                  <ParagraphView
                    key={unit.unitId}
                    unit={unit}
                    highlights={unitHighlights}
                    wordLevels={unitWordLevels}
                    notes={unitNotes}
                    bilingualMode={prefs.bilingualMode}
                    bilingualLayout={prefs.bilingualLayout}
                    onWordClick={onWordClick}
                    onFootnoteClick={handleFootnoteClick}
                    onDoubleClickSpeak={onDoubleClickSpeak}
                  />
                );
              })}

              {ch.footnotes.length > 0 && (
                <section class="footnotes-section">
                  <div style="font-weight:500;margin-bottom:8px;color:var(--text-primary)">註腳</div>
                  {ch.footnotes.map((fn) => (
                    <div key={fn.unitId} class="footnote-item" data-footnote-id={fn.unitId}>
                      <strong>[{fn.label ?? '*'}]</strong> {fn.text}
                    </div>
                  ))}
                </section>
              )}
            </>
          )}
        </article>

        {ch && (
          <footer class="chapter-footer">
            <button
              class="btn btn-ghost"
              disabled={ch.chapterIndex <= 0}
              onClick={() => void loadChapter(ch.chapterIndex - 1)}
            >
              <IconChevronLeft />
              <span>上一章</span>
            </button>
            <button class="btn" onClick={() => void requestQuiz()}>
              本章小結
            </button>
            <button
              class="btn btn-ghost"
              disabled={ch.chapterIndex >= ch.totalChapters - 1}
              onClick={() => void loadChapter(ch.chapterIndex + 1)}
            >
              <span>下一章</span>
              <IconChevronRight />
            </button>
          </footer>
        )}
      </main>
    </section>
  );
}
