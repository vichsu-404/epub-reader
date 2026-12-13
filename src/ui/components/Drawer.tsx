import { useState } from 'preact/hooks';
import type { GlossaryCategory } from '../../shared/types.ts';
import {
  callTool,
  loadChapter,
  mcpApp,
  requestTranslateWholeBook,
  sendChatMessage,
} from '../api.ts';
import {
  allHighlights,
  allSeries,
  allVocab,
  book,
  bookGuide,
  chapter,
  drawerOpen,
  drawerTab,
  glossaryTerms,
  jumpTarget,
  libraryItems,
  showToast,
} from '../state.ts';
import { IconX } from './Icons.tsx';
import { MarkdownView } from './MarkdownView.tsx';

const CATEGORY_LABEL: Record<GlossaryCategory, string> = {
  person: '人名',
  place: '地名・組織',
  term: '專有名詞',
  style: '語氣規則',
};

export function Drawer() {
  const [srcDraft, setSrcDraft] = useState('');
  const [tgtDraft, setTgtDraft] = useState('');
  const [catDraft, setCatDraft] = useState<GlossaryCategory>('person');
  const [noteDraft, setNoteDraft] = useState('');
  const [editingSeries, setEditingSeries] = useState(false);
  const [seriesInput, setSeriesInput] = useState('');

  if (!drawerOpen.value) return null;
  const activeBook = book.value;
  const ch = chapter.value;
  const tab = drawerTab.value;
  const terms = glossaryTerms.value;

  const jumpTo = async (chapterIndex: number, paraIndex?: number, highlightText?: string) => {
    drawerOpen.value = false;
    if (!ch || ch.chapterIndex !== chapterIndex) {
      await loadChapter(chapterIndex, false);
    }
    if (typeof paraIndex === 'number' || highlightText) {
      jumpTarget.value = {
        paraIndex: paraIndex ?? null,
        highlightText: highlightText ?? null,
        ts: Date.now(),
      };
    }
  };

  const handleExport = async () => {
    if (!activeBook) return;
    try {
      const sc = await callTool('reader_annotations', {
        action: 'export_markdown',
        bookId: activeBook.bookId,
      });
      if (sc?.markdown && sc?.fileName) {
        try {
          await mcpApp.downloadFile({
            contents: [
              {
                uri: `file:///${sc.fileName}`,
                mimeType: 'text/markdown',
                text: sc.markdown,
              },
            ],
          });
        } catch {
          // Host download optional
        }
        showToast(`筆記已匯出：${sc.fileName}`);
      }
    } catch (err: any) {
      showToast(`匯出失敗：${err?.message || err}`);
    }
  };

  const handleRequestGuide = async () => {
    if (!activeBook) return;
    drawerOpen.value = false;
    await sendChatMessage(
      `請為《${activeBook.title}》整理一份結構化的「全書伴讀指南」（作者背景、核心主旨、閱讀地圖與關鍵概念，不要劇透），並用 save_book_guide(bookId="${activeBook.bookId}") 存進導覽分頁。`,
    );
  };

  const deleteHl = async (id: string) => {
    if (!activeBook) return;
    const sc = await callTool('reader_annotations', {
      action: 'delete_highlight',
      bookId: activeBook.bookId,
      id,
    });
    const list = sc.highlights ?? [];
    allHighlights.value = list;
    if (ch) {
      chapter.value = { ...ch, highlights: list.filter((h: any) => h.chapterIndex === ch.chapterIndex) };
    }
  };

  const deleteVocab = async (id: string) => {
    if (!activeBook) return;
    const sc = await callTool('reader_annotations', {
      action: 'delete_vocab',
      bookId: activeBook.bookId,
      id,
    });
    if (sc.vocab) allVocab.value = sc.vocab;
  };

  const addGlossaryTerm = async () => {
    if (!activeBook || !srcDraft.trim() || !tgtDraft.trim()) return;
    try {
      const sc = await callTool('reader_annotations', {
        action: 'upsert_glossary',
        bookId: activeBook.bookId,
        source: srcDraft.trim(),
        target: tgtDraft.trim(),
        category: catDraft,
        note: noteDraft.trim(),
      });
      if (Array.isArray(sc.terms)) glossaryTerms.value = sc.terms;
      setSrcDraft('');
      setTgtDraft('');
      setNoteDraft('');
      showToast('已加入譯名表（AI 翻譯時將自動套用）');
    } catch (err: any) {
      showToast(`新增失敗：${err?.message || err}`);
    }
  };

  const removeGlossaryTerm = async (id: string) => {
    if (!activeBook) return;
    const sc = await callTool('reader_annotations', {
      action: 'delete_glossary',
      bookId: activeBook.bookId,
      id,
    });
    if (Array.isArray(sc.terms)) glossaryTerms.value = sc.terms;
  };

  const saveCurrentSeries = async () => {
    if (!activeBook) return;
    const sc = await callTool('reader_library', {
      action: 'set_series',
      bookId: activeBook.bookId,
      seriesName: seriesInput.trim(),
      seriesIndex: activeBook.seriesIndex,
    });
    if (sc.book) book.value = sc.book;
    if (Array.isArray(sc.glossary)) glossaryTerms.value = sc.glossary;
    if (Array.isArray(sc.items)) libraryItems.value = sc.items;
    if (Array.isArray(sc.allSeries)) allSeries.value = sc.allSeries;
    setEditingSeries(false);
    showToast(seriesInput.trim() ? `已歸入系列「${seriesInput.trim()}」` : '已設為獨立書籍');
  };

  const requestExtractGlossary = async () => {
    if (!activeBook) return;
    drawerOpen.value = false;
    const seriesHint = activeBook.seriesName
      ? `（歸屬系列「${activeBook.seriesName}」，請存為系列共用譯名）`
      : '';
    await sendChatMessage(
      `請檢視《${activeBook.title}》（bookId="${activeBook.bookId}"）已閱讀或已翻譯的章節，幫我整理出固定人名、地名／組織、專有名詞與語氣規則，並呼叫 save_glossary_terms(bookId="${activeBook.bookId}", items=[{ source: "...", target: "...", category: "person"|"place"|"term"|"style", note: "..." }]) 存進譯名表${seriesHint}，讓後續章節與續集保持用詞一致。`,
      '萃取譯名表',
    );
  };

  return (
    <>
      <div class="drawer-backdrop" onClick={() => (drawerOpen.value = false)} />
      <aside class="toc-drawer" onMouseDown={(e) => e.stopPropagation()}>
        <div class="drawer-tabs">
          {(
            [
              ['toc', '目錄'],
              ['guide', '導覽'],
              ['glossary', '譯名'],
              ['highlights', '劃線'],
              ['vocab', '生字'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              class={`drawer-tab ${tab === id ? 'active' : ''}`}
              onClick={() => (drawerTab.value = id)}
            >
              {label}
            </button>
          ))}
          <button
            class="btn btn-ghost btn-icon"
            style="margin-bottom:4px"
            onClick={() => (drawerOpen.value = false)}
          >
            <IconX size={14} />
          </button>
        </div>

        <div class="drawer-body">
          {tab === 'toc' &&
            activeBook?.chapters.map((c) => {
              const transCount = activeBook.translationSummary?.byChapter?.[c.chapterIndex] ?? 0;
              return (
                <button
                  key={c.chapterIndex}
                  class={`toc-item ${ch?.chapterIndex === c.chapterIndex ? 'active' : ''}`}
                  onClick={() => void jumpTo(c.chapterIndex)}
                >
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    {c.chapterIndex + 1}. {c.title}
                  </span>
                  {transCount > 0 && <span class="toc-tag">譯</span>}
                </button>
              );
            })}

          {tab === 'guide' &&
            (bookGuide.value ? (
              <div style="display:flex;flex-direction:column;gap:10px">
                <MarkdownView source={bookGuide.value} />
                <button class="btn" onClick={() => void handleRequestGuide()}>
                  更新全書導覽
                </button>
              </div>
            ) : (
              <div class="empty-state" style="display:flex;flex-direction:column;gap:12px;align-items:center">
                <div>尚無全書伴讀指南。</div>
                <button class="btn btn-primary" onClick={() => void handleRequestGuide()}>
                  建立全書導覽
                </button>
              </div>
            ))}

          {tab === 'glossary' && activeBook && (
            <div style="display:flex;flex-direction:column;gap:10px">
              <div style="padding:8px 10px;border-radius:var(--radius);background:var(--bg-primary);border:1px solid var(--border-primary);display:flex;flex-direction:column;gap:6px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <span style="font-size:11.5px;color:var(--text-secondary)">
                    {activeBook.seriesName
                      ? `所屬系列：${activeBook.seriesName}（全系列共用）`
                      : '獨立書籍（僅本書生效）'}
                  </span>
                  <button
                    class="text-link-btn"
                    onClick={() => {
                      setSeriesInput(activeBook.seriesName || '');
                      setEditingSeries(!editingSeries);
                    }}
                  >
                    {editingSeries ? '取消' : '變更'}
                  </button>
                </div>
                {editingSeries && (
                  <div class="input-row">
                    <input
                      class="text-input"
                      type="text"
                      value={seriesInput}
                      placeholder="輸入系列名稱（如 Spy School）"
                      onInput={(e) => setSeriesInput((e.currentTarget as HTMLInputElement).value)}
                      onKeyDown={(e) => e.key === 'Enter' && void saveCurrentSeries()}
                    />
                    <button class="btn btn-primary" onClick={() => void saveCurrentSeries()}>
                      套用
                    </button>
                  </div>
                )}
              </div>

              <div style="display:flex;flex-direction:column;gap:6px;padding-bottom:10px;border-bottom:1px solid var(--border-primary)">
                <div class="input-row">
                  <input
                    class="text-input"
                    type="text"
                    value={srcDraft}
                    placeholder="原文（如 SPYDER）"
                    onInput={(e) => setSrcDraft((e.currentTarget as HTMLInputElement).value)}
                  />
                  <input
                    class="text-input"
                    type="text"
                    value={tgtDraft}
                    placeholder="統一譯名（如 蜘蛛組織）"
                    onInput={(e) => setTgtDraft((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => e.key === 'Enter' && void addGlossaryTerm()}
                  />
                </div>
                <div class="input-row">
                  <select
                    class="select-input"
                    value={catDraft}
                    onChange={(e) =>
                      setCatDraft((e.currentTarget as HTMLSelectElement).value as GlossaryCategory)
                    }
                  >
                    <option value="person">人名</option>
                    <option value="place">地名・組織</option>
                    <option value="term">專有名詞</option>
                    <option value="style">語氣規則</option>
                  </select>
                  <input
                    class="text-input"
                    type="text"
                    value={noteDraft}
                    placeholder="備註（選填）"
                    onInput={(e) => setNoteDraft((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => e.key === 'Enter' && void addGlossaryTerm()}
                  />
                  <button class="btn btn-primary" onClick={() => void addGlossaryTerm()}>
                    新增
                  </button>
                </div>
              </div>

              {terms.length === 0 ? (
                <div class="empty-state" style="padding:28px 8px">
                  尚無譯名紀錄。新增後，AI 每次讀取或翻譯章節都會自動遵循這份對照表。
                </div>
              ) : (
                terms.map((t) => (
                  <div key={t.id} class="drawer-entry">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                      <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap">
                        <span style="font-family:var(--font-serif);font-weight:500">{t.source}</span>
                        <span style="color:var(--text-tertiary)">→</span>
                        <span style="color:var(--accent-text);font-weight:500">{t.target}</span>
                      </div>
                      <button class="text-link-btn" onClick={() => void removeGlossaryTerm(t.id)}>
                        刪除
                      </button>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-tertiary)">
                      <span class="toc-tag">{CATEGORY_LABEL[t.category] ?? t.category}</span>
                      <span class="toc-tag">{t.scopeType === 'series' ? '系列共用' : '本書'}</span>
                      {t.note && <span>{t.note}</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'highlights' &&
            (allHighlights.value.length === 0 ? (
              <div class="empty-state">選取書中文字即可加上劃線與筆記。</div>
            ) : (
              allHighlights.value.map((h) => (
                <div key={h.id} class="drawer-entry">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                    <span
                      style="font-size:11px;color:var(--text-tertiary);cursor:pointer"
                      onClick={() => void jumpTo(h.chapterIndex, h.paraIndex, h.text)}
                    >
                      <span
                        class={`hl-dot ${h.color}`}
                        style="display:inline-block;width:8px;height:8px;margin-right:6px;vertical-align:middle"
                      />
                      {h.chapterTitle || `第 ${h.chapterIndex + 1} 章`}
                    </span>
                    <button class="text-link-btn" onClick={() => void deleteHl(h.id)}>
                      刪除
                    </button>
                  </div>
                  <div
                    style="cursor:pointer;line-height:1.5;font-family:var(--font-serif)"
                    onClick={() => void jumpTo(h.chapterIndex, h.paraIndex, h.text)}
                  >
                    「{h.text}」
                  </div>
                  {h.note && (
                    <div style="font-size:12px;color:var(--text-secondary);border-left:2px solid var(--accent);padding-left:8px">
                      {h.note}
                    </div>
                  )}
                </div>
              ))
            ))}

          {tab === 'vocab' &&
            (allVocab.value.length === 0 ? (
              <div class="empty-state">點擊任何英文單字查字典即可收錄至生字本。</div>
            ) : (
              allVocab.value.map((v) => (
                <div key={v.id} class="drawer-entry">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                    <span
                      style="cursor:pointer;font-family:var(--font-serif);font-size:14px;font-weight:500"
                      onClick={() => void jumpTo(v.chapterIndex, undefined, v.word)}
                    >
                      {v.word}
                    </span>
                    <button class="text-link-btn" onClick={() => void deleteVocab(v.id)}>
                      刪除
                    </button>
                  </div>
                  {v.meaning && <div style="font-size:12px;color:var(--text-primary)">{v.meaning}</div>}
                  {v.context && (
                    <div style="font-size:11.5px;color:var(--text-tertiary);font-style:italic">
                      “{v.context}”
                    </div>
                  )}
                </div>
              ))
            ))}
        </div>

        {tab === 'toc' && activeBook && (
          <div class="drawer-footer">
            <button
              class="btn btn-primary"
              style="flex:1"
              onClick={() => {
                drawerOpen.value = false;
                void requestTranslateWholeBook();
              }}
            >
              翻譯全書（已譯 {activeBook.translationSummary?.translatedChapters ?? 0}/
              {activeBook.totalChapters} 章）
            </button>
          </div>
        )}

        {tab === 'glossary' && activeBook && (
          <div class="drawer-footer">
            <button class="btn btn-primary" style="flex:1" onClick={() => void requestExtractGlossary()}>
              請 AI 自動萃取本書譯名表
            </button>
          </div>
        )}

        {(tab === 'highlights' || tab === 'vocab' || tab === 'guide') && activeBook && (
          <div class="drawer-footer">
            <button class="btn btn-primary" style="flex:1" onClick={() => void handleExport()}>
              匯出 Markdown 筆記
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
