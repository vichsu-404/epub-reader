import { useRef, useState } from 'preact/hooks';
import { callTool, openBook, refreshBookshelf, uploadEpubFile } from '../api.ts';
import { allSeries, applyBookPayload, book, libraryItems, showToast, view } from '../state.ts';
import type { LibraryCard } from '../state.ts';
import { IconChevronLeft, IconPlus } from './Icons.tsx';

const CLOTH_PALETTES: Array<{ bg: string; spine: string; accent: string }> = [
  { bg: '#253949', spine: '#1c2c39', accent: '#c9b38c' }, // deep slate sea
  { bg: '#4b382c', spine: '#382920', accent: '#d8be92' }, // umber leather
  { bg: '#2d3b31', spine: '#212c24', accent: '#c7b897' }, // pine linen
  { bg: '#4e3338', spine: '#3b2529', accent: '#dfc4a2' }, // oxblood cloth
  { bg: '#374050', spine: '#29303d', accent: '#cbb896' }, // indigo bind
  { bg: '#544532', spine: '#3f3325', accent: '#dfd0b4' }, // walnut buckram
];

function clothPaletteFor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return CLOTH_PALETTES[Math.abs(hash) % CLOTH_PALETTES.length]!;
}

function Hardcover3D({
  item,
  featured = false,
}: {
  item: LibraryCard;
  featured?: boolean;
}) {
  const palette = clothPaletteFor(item.bookId);
  const showRibbon = item.progress > 0 && item.progress < 100;

  return (
    <div class={`book-3d-stage ${featured ? 'featured' : ''}`}>
      <div class="book-3d-object">
        {/* Stacked cream page block peeking out on 3D tilt */}
        <div class="book-pages-edge" />
        <div class="book-back-board" style={{ backgroundColor: palette.spine }} />

        {/* Front hardcover */}
        <div class="book-cover-3d">
          {item.coverDataUrl ? (
            <img class="book-cover-img" src={item.coverDataUrl} alt={item.title} />
          ) : (
            <div
              class="book-cover-cloth"
              style={{
                background: `linear-gradient(155deg, ${palette.bg} 0%, ${palette.spine} 100%)`,
              }}
            >
              <div
                class="book-cloth-frame"
                style={{ borderColor: `${palette.accent}44` }}
              >
                <div class="book-cloth-eyebrow" style={{ color: palette.accent }}>
                  {item.author ? item.author.split(',')[0] : 'Edition'}
                </div>
                <div class="book-cover-cloth-title">{item.title}</div>
                <div class="book-cloth-rule" style={{ backgroundColor: `${palette.accent}66` }} />
              </div>
            </div>
          )}
          {/* Realistic spine crease + sweeping hover sheen */}
          <div class="book-spine-crease" />
          <div class="book-sheen" />
        </div>

        {/* Woven bookmark ribbon peeking from bottom edge */}
        {showRibbon && (
          <div
            class="book-ribbon"
            style={{ height: `${Math.max(14, Math.min(26, 12 + item.progress * 0.14))}px` }}
          />
        )}
      </div>
      <div class="book-ground-shadow" />
    </div>
  );
}

export function BookshelfView() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pubOpen, setPubOpen] = useState(false);
  const [pathOpen, setPathOpen] = useState(false);
  const [pubQuery, setPubQuery] = useState('');
  const [pubLoading, setPubLoading] = useState(false);
  const [pubResults, setPubResults] = useState<any[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [seriesFilter, setSeriesFilter] = useState<string>('__all__');
  const [editingSeriesBook, setEditingSeriesBook] = useState<LibraryCard | null>(null);
  const [seriesDraft, setSeriesDraft] = useState('');
  const [seriesIdxDraft, setSeriesIdxDraft] = useState('');

  const items = libraryItems.value;
  const seriesList = allSeries.value;
  const activeBook = book.value;
  const featuredBook =
    items.find((i) => i.bookId === activeBook?.bookId) ?? (items.length > 0 ? items[0]! : null);

  const filteredItems =
    seriesFilter === '__all__'
      ? items
      : seriesFilter === '__standalone__'
      ? items.filter((i) => !i.seriesName)
      : items
          .filter((i) => i.seriesName.toLowerCase() === seriesFilter.toLowerCase())
          .sort((a, b) => (a.seriesIndex ?? 999) - (b.seriesIndex ?? 999));

  const openSeriesEditor = (item: LibraryCard, e: MouseEvent) => {
    e.stopPropagation();
    setEditingSeriesBook(item);
    setSeriesDraft(item.seriesName || '');
    setSeriesIdxDraft(item.seriesIndex != null ? String(item.seriesIndex) : '');
  };

  const saveSeriesAssignment = async () => {
    if (!editingSeriesBook) return;
    const idxNum = seriesIdxDraft.trim() ? Number.parseFloat(seriesIdxDraft.trim()) : null;
    try {
      const sc = await callTool('reader_library', {
        action: 'set_series',
        bookId: editingSeriesBook.bookId,
        seriesName: seriesDraft.trim(),
        seriesIndex: idxNum !== null && Number.isFinite(idxNum) ? idxNum : null,
      });
      if (Array.isArray(sc.items)) libraryItems.value = sc.items;
      if (Array.isArray(sc.allSeries)) allSeries.value = sc.allSeries;
      if (sc.book && book.value?.bookId === editingSeriesBook.bookId) {
        book.value = sc.book;
      }
      setEditingSeriesBook(null);
      showToast(seriesDraft.trim() ? `已歸入系列「${seriesDraft.trim()}」` : '已設為獨立書籍');
    } catch (err: any) {
      showToast(`設定失敗：${err?.message || err}`);
    }
  };

  const handleSearchPublic = async () => {
    const q = pubQuery.trim();
    if (!q) return;
    setPubLoading(true);
    try {
      const sc = await callTool('reader_library', { action: 'search_public', query: q });
      setPubResults(sc.results ?? []);
    } catch (err: any) {
      showToast(`搜尋失敗：${err?.message || err}`);
    } finally {
      setPubLoading(false);
    }
  };

  const handleDownloadPublic = async (item: any) => {
    showToast(`正在下載《${item.title}》…`, 8000);
    try {
      const sc = await callTool('reader_library', {
        action: 'download_public',
        publicId: item.id,
        title: item.title,
        epubUrl: item.epubUrl,
      });
      applyBookPayload(sc);
      showToast(`已下載並開啟《${item.title}》`);
    } catch (err: any) {
      showToast(`下載失敗：${err?.message || err}`);
    }
  };

  const handleRemove = async (bookId: string, e: MouseEvent) => {
    e.stopPropagation();
    if (confirmRemoveId !== bookId) {
      setConfirmRemoveId(bookId);
      setTimeout(() => setConfirmRemoveId((cur) => (cur === bookId ? null : cur)), 3500);
      return;
    }
    try {
      await callTool('reader_library', { action: 'remove', bookId });
      setConfirmRemoveId(null);
      await refreshBookshelf();
      showToast('已從書房移除');
    } catch (err: any) {
      showToast(`移除失敗：${err?.message || err}`);
    }
  };

  const handleOpenLocalPath = async () => {
    const p = localPath.trim();
    if (!p) return;
    try {
      await openBook({ filePath: p });
    } catch (err: any) {
      showToast(`無法開啟：${err?.message || err}`);
    }
  };

  return (
    <section class="view-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,application/epub+zip"
        style="display:none"
        onChange={(e) => {
          const f = (e.currentTarget as HTMLInputElement).files?.[0];
          if (f) void uploadEpubFile(f);
          (e.currentTarget as HTMLInputElement).value = '';
        }}
      />

      <header class="shelf-header">
        <div class="shelf-title">
          {activeBook && (
            <button
              class="btn btn-ghost btn-icon"
              title="返回閱讀"
              onClick={() => (view.value = 'reader')}
            >
              <IconChevronLeft />
            </button>
          )}
          <span>書房</span>
        </div>
        <button class="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
          <IconPlus />
          <span>匯入 EPUB</span>
        </button>
      </header>

      <div class="shelf-scroll">
        {/* Featured "Currently Reading" tactile showcase */}
        {featuredBook && (
          <div
            class="shelf-featured"
            onClick={() => void openBook({ bookId: featuredBook.bookId })}
          >
            <Hardcover3D item={featuredBook} featured />
            <div class="shelf-featured-info">
              <div class="shelf-eyebrow">Currently Reading</div>
              <h2 class="shelf-featured-title">{featuredBook.title}</h2>
              {featuredBook.author && (
                <div class="shelf-featured-author">{featuredBook.author}</div>
              )}
              <div class="shelf-featured-meta">
                <span>
                  第 {featuredBook.chapterIndex + 1} / {featuredBook.totalChapters} 章
                  {featuredBook.chapterTitle ? ` · ${featuredBook.chapterTitle}` : ''}
                </span>
              </div>
              <div class="book-progress-bar" style="max-width:260px;margin-top:8px">
                <div class="book-progress-fill" style={{ width: `${featuredBook.progress}%` }} />
              </div>
              <div class="shelf-featured-actions">
                <button class="btn btn-primary">繼續閱讀（{featuredBook.progress}%）</button>
                {featuredBook.highlightsCount > 0 && (
                  <span class="book-stat-text">{featuredBook.highlightsCount} 劃線</span>
                )}
                {featuredBook.notesCount > 0 && (
                  <span class="book-stat-text">{featuredBook.notesCount} 註解</span>
                )}
                {featuredBook.translatedChapters > 0 && (
                  <span class="book-stat-text">已譯 {featuredBook.translatedChapters} 章</span>
                )}
              </div>
            </div>
          </div>
        )}

        <div class="shelf-lead">
          <div>
            <div class="shelf-eyebrow">Library</div>
            <h1 class="shelf-heading">全部藏書</h1>
          </div>
          <span style="font-size:12px;color:var(--text-tertiary)">共 {filteredItems.length} 本</span>
        </div>

        {seriesList.length > 0 && (
          <div class="series-filter-bar">
            <button
              class={`series-chip ${seriesFilter === '__all__' ? 'active' : ''}`}
              onClick={() => setSeriesFilter('__all__')}
            >
              全部 ({items.length})
            </button>
            {seriesList.map((s) => (
              <button
                key={s.seriesName}
                class={`series-chip ${seriesFilter === s.seriesName ? 'active' : ''}`}
                onClick={() => setSeriesFilter(s.seriesName)}
              >
                {s.seriesName} ({s.count})
              </button>
            ))}
            {items.some((i) => !i.seriesName) && (
              <button
                class={`series-chip ${seriesFilter === '__standalone__' ? 'active' : ''}`}
                onClick={() => setSeriesFilter('__standalone__')}
              >
                獨立藏書
              </button>
            )}
          </div>
        )}

        {filteredItems.length === 0 ? (
          <div class="drop-zone" onClick={() => fileInputRef.current?.click()}>
            拖放 <strong>.epub</strong> 檔案至此，或點此選取電子書加入書房
          </div>
        ) : (
          <div class="bookshelf-grid">
            {filteredItems.map((item, idx) => {
              const stats: string[] = [];
              if (item.seriesName) {
                stats.push(
                  item.seriesIndex != null
                    ? `${item.seriesName} #${item.seriesIndex}`
                    : item.seriesName,
                );
              }
              if (item.translatedChapters > 0) stats.push(`譯 ${item.translatedChapters} 章`);
              if (item.highlightsCount > 0) stats.push(`${item.highlightsCount} 劃線`);
              if (item.notesCount > 0) stats.push(`${item.notesCount} 註`);
              return (
                <div
                  key={item.bookId}
                  class="book-item"
                  style={{ '--idx': String(idx) } as any}
                  onClick={() => void openBook({ bookId: item.bookId })}
                >
                  <Hardcover3D item={item} />

                  <div class="book-caption">
                    <div class="book-title" title={item.title}>
                      {item.title}
                    </div>
                    <div class="book-sub">
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        Ch. {item.chapterIndex + 1}/{item.totalChapters}
                      </span>
                      <span>{item.progress}%</span>
                    </div>
                    <div class="book-progress-bar">
                      <div class="book-progress-fill" style={{ width: `${item.progress}%` }} />
                    </div>
                    <div class="book-remove-row">
                      <span class="book-stat-text" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        {stats.join(' · ') || item.author || ''}
                      </span>
                      <div style="display:flex;gap:8px;flex-shrink:0">
                        <button
                          class="text-link-btn"
                          onClick={(e) => openSeriesEditor(item, e)}
                        >
                          系列
                        </button>
                        <button
                          class={`text-link-btn ${confirmRemoveId === item.bookId ? 'danger' : ''}`}
                          onClick={(e) => void handleRemove(item.bookId, e)}
                        >
                          {confirmRemoveId === item.bookId ? '確認移除' : '移除'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {editingSeriesBook && (
          <div class="drawer-backdrop" onClick={() => setEditingSeriesBook(null)}>
            <div
              class="floating-card"
              style={{
                left: '50%',
                top: '50%',
                transform: 'translate(-50%, -50%)',
                width: 'min(360px, calc(100vw - 32px))',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <strong style="font-size:13.5px;font-weight:500">設定所屬系列（共用譯名表）</strong>
              <div style="font-size:12px;color:var(--text-secondary)">《{editingSeriesBook.title}》</div>
              {seriesList.length > 0 && (
                <div style="display:flex;flex-wrap:wrap;gap:5px">
                  {seriesList.map((s) => (
                    <button
                      key={s.seriesName}
                      class={`series-chip ${seriesDraft === s.seriesName ? 'active' : ''}`}
                      onClick={() => setSeriesDraft(s.seriesName)}
                    >
                      {s.seriesName}
                    </button>
                  ))}
                </div>
              )}
              <div class="input-row">
                <input
                  class="text-input"
                  type="text"
                  value={seriesDraft}
                  placeholder="輸入系列名稱（留空代表獨立書籍）"
                  onInput={(e) => setSeriesDraft((e.currentTarget as HTMLInputElement).value)}
                />
                <input
                  class="text-input"
                  style="max-width:74px"
                  type="number"
                  min="1"
                  step="1"
                  value={seriesIdxDraft}
                  placeholder="第幾集"
                  onInput={(e) => setSeriesIdxDraft((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
              <div style="display:flex;justify-content:flex-end;gap:6px">
                <button class="btn" onClick={() => setEditingSeriesBook(null)}>
                  取消
                </button>
                <button class="btn btn-primary" onClick={() => void saveSeriesAssignment()}>
                  儲存
                </button>
              </div>
            </div>
          </div>
        )}

        <div class="drop-zone" onClick={() => fileInputRef.current?.click()}>
          拖放新的 <strong>.epub</strong> 檔案至此，或點此從電腦匯入
        </div>

        <div class="shelf-section">
          <button class="shelf-section-toggle" onClick={() => setPubOpen(!pubOpen)}>
            <span>探索公版書（Project Gutenberg）</span>
            <span>{pubOpen ? '−' : '+'}</span>
          </button>
          {pubOpen && (
            <div class="shelf-section-body">
              <div class="input-row">
                <input
                  class="text-input"
                  type="text"
                  value={pubQuery}
                  placeholder="搜尋英文書名或作者，例如 Darwin、Meditations…"
                  onInput={(e) => setPubQuery((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSearchPublic()}
                />
                <button
                  class="btn btn-primary"
                  disabled={pubLoading}
                  onClick={() => void handleSearchPublic()}
                >
                  {pubLoading ? '搜尋中' : '搜尋'}
                </button>
              </div>
              {pubResults.map((item) => (
                <div key={item.id} class="pub-item">
                  <div style="min-width:0;flex:1">
                    <div style="font-weight:500">{item.title}</div>
                    <div style="font-size:11.5px;color:var(--text-tertiary)">
                      {item.author} · {item.downloadCount.toLocaleString()} 次下載
                    </div>
                  </div>
                  <button class="btn" onClick={() => void handleDownloadPublic(item)}>
                    下載
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div class="shelf-section">
          <button class="shelf-section-toggle" onClick={() => setPathOpen(!pathOpen)}>
            <span>從本機路徑開啟</span>
            <span>{pathOpen ? '−' : '+'}</span>
          </button>
          {pathOpen && (
            <div class="shelf-section-body">
              <div class="input-row">
                <input
                  class="text-input"
                  type="text"
                  value={localPath}
                  placeholder="輸入 .epub 檔案絕對路徑…"
                  onInput={(e) => setLocalPath((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleOpenLocalPath()}
                />
                <button class="btn" onClick={() => void handleOpenLocalPath()}>
                  開啟
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
