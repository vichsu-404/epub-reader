import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  callTool,
  openBook,
  refreshBookshelf,
  sendChatMessage,
  uploadEpubFile,
} from '../api.ts';
import {
  allSeries,
  allShelves,
  applyBookPayload,
  book,
  libraryItems,
  showToast,
  view,
} from '../state.ts';
import type { LibraryCard } from '../state.ts';
import {
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconSearch,
  IconX,
} from './Icons.tsx';

const CLOTH_PALETTES: Array<{ bg: string; spine: string; accent: string }> = [
  { bg: '#253949', spine: '#1c2c39', accent: '#c9b38c' },
  { bg: '#4b382c', spine: '#382920', accent: '#d8be92' },
  { bg: '#2d3b31', spine: '#212c24', accent: '#c7b897' },
  { bg: '#4e3338', spine: '#3b2529', accent: '#dfc4a2' },
  { bg: '#374050', spine: '#29303d', accent: '#cbb896' },
  { bg: '#544532', spine: '#3f3325', accent: '#dfd0b4' },
];

function clothPaletteFor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return CLOTH_PALETTES[Math.abs(hash) % CLOTH_PALETTES.length]!;
}

function CoverFaceContent({ item }: { item: LibraryCard }) {
  const palette = clothPaletteFor(item.bookId);
  if (item.coverDataUrl) {
    return <img class="book-cover-img" src={item.coverDataUrl} alt={item.title} draggable={false} />;
  }
  return (
    <div
      class="book-cover-cloth"
      style={{ background: `linear-gradient(155deg, ${palette.bg} 0%, ${palette.spine} 100%)` }}
    >
      <div class="book-cloth-frame" style={{ borderColor: `${palette.accent}44` }}>
        <div class="book-cloth-eyebrow" style={{ color: palette.accent }}>
          {item.seriesName
            ? `${item.seriesName}${item.seriesIndex != null ? ` #${item.seriesIndex}` : ''}`
            : item.author
            ? item.author.split(',')[0]
            : 'Edition'}
        </div>
        <div class="book-cover-cloth-title">{item.title}</div>
        <div class="book-cloth-rule" style={{ backgroundColor: `${palette.accent}66` }} />
      </div>
    </div>
  );
}

function Hardcover3D({
  item,
  onDismissContinue,
}: {
  item: LibraryCard;
  onDismissContinue?: (e: MouseEvent) => void;
}) {
  return (
    <div class="book-3d-stage">
      <div class="book-3d-object">
        <div class="book-back-board" />
        <div class="book-pages-edge" />
        <div class="book-cover-3d">
          <CoverFaceContent item={item} />
          <div class="book-spine-crease" />
          <div class="book-sheen" />
          {onDismissContinue && (
            <button
              class="continue-dismiss-btn"
              title="從繼續閱讀移出（保留閱讀進度）"
              onClick={onDismissContinue}
            >
              <IconX size={11} />
            </button>
          )}
          {item.progress > 0 && (
            <div class="book-cover-progress">
              <div class="book-cover-progress-fill" style={{ width: `${item.progress}%` }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BoxSet3D({ books }: { books: LibraryCard[] }) {
  const lead = books.find((b) => b.progress > 0 && b.progress < 100) ?? books[0]!;
  const others = books.filter((b) => b.bookId !== lead.bookId);
  const back1 = others[0] ?? lead;
  const back2 = others[1] ?? back1;

  return (
    <div class="book-3d-stage">
      <div class="stack-back stack-back-2">
        <CoverFaceContent item={back2} />
      </div>
      <div class="stack-back stack-back-1">
        <CoverFaceContent item={back1} />
      </div>
      <div class="stack-front">
        <div class="book-3d-object">
          <div class="book-back-board" />
          <div class="book-pages-edge" />
          <div class="book-cover-3d">
            <CoverFaceContent item={lead} />
            <div class="book-spine-crease" />
            <div class="book-sheen" />
            <div class="boxset-badge">{books.length} 冊套書</div>
          </div>
        </div>
      </div>
    </div>
  );
}

type DragPayload =
  | { type: 'book'; key: string; label: string; coverItem: LibraryCard }
  | { type: 'series'; key: string; label: string; coverItem: LibraryCard };

export function BookshelfView() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suppressClickRef = useRef(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [pubOpen, setPubOpen] = useState(false);
  const [pathOpen, setPathOpen] = useState(false);
  const [pubQuery, setPubQuery] = useState('');
  const [pubLoading, setPubLoading] = useState(false);
  const [pubResults, setPubResults] = useState<any[]>([]);
  const [localPath, setLocalPath] = useState('');

  // Modals
  const [activeSeriesModal, setActiveSeriesModal] = useState<string | null>(null);
  const [shelfManagerOpen, setShelfManagerOpen] = useState(false);
  const [newShelfName, setNewShelfName] = useState('');
  const [renamingShelf, setRenamingShelf] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pickingShelf, setPickingShelf] = useState<string | null>(null);
  const [creatingShelfFor, setCreatingShelfFor] = useState<{
    type: 'book' | 'series';
    key: string;
    label: string;
  } | null>(null);
  const [createForDraft, setCreateForDraft] = useState('');

  // Single book editor modal (shelf + series + remove)
  const [editingBook, setEditingBook] = useState<LibraryCard | null>(null);
  const [seriesDraft, setSeriesDraft] = useState('');
  const [seriesIdxDraft, setSeriesIdxDraft] = useState('');
  const [shelfDraft, setShelfDraft] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  // Pointer-drag active visual state
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragHoverShelf, setDragHoverShelf] = useState<string | null>(null);
  const [draggingShelfIdx, setDraggingShelfIdx] = useState<number | null>(null);
  const [shelfDropIndicator, setShelfDropIndicator] = useState<{
    idx: number;
    after: boolean;
  } | null>(null);

  const items = libraryItems.value;
  const seriesList = allSeries.value;
  const shelves = allShelves.value;
  const activeBook = book.value;

  // Prevent native HTML5 drag inside bookshelf (preserves external file drop via App.tsx)
  useEffect(() => {
    const preventDrag = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    document.addEventListener('dragstart', preventDrag);
    return () => document.removeEventListener('dragstart', preventDrag);
  }, []);

  const syncLibraryResponse = (sc: any) => {
    if (Array.isArray(sc?.items)) libraryItems.value = sc.items;
    if (Array.isArray(sc?.allSeries)) allSeries.value = sc.allSeries;
    if (Array.isArray(sc?.allShelves)) allShelves.value = sc.allShelves;
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.seriesName.toLowerCase().includes(q) ||
        b.shelf.toLowerCase().includes(q),
    );
  }, [items, searchQuery]);

  // Build ordered swimlanes: Continue Reading + Custom Physical Shelves + Unsorted (auto-hidden when empty)
  const lanes = useMemo(() => {
    const out: Array<{
      id: string;
      shelfKey: string;
      title: string;
      subtitle: string;
      isAuto?: boolean;
      isUnsorted?: boolean;
      entries: Array<
        | { kind: 'book'; book: LibraryCard }
        | { kind: 'series'; seriesName: string; books: LibraryCard[] }
      >;
    }> = [];

    const hasQuery = searchQuery.trim().length > 0;

    // Auto Lane 1: Continue Reading (books with reading progress, excluding dismissed ones)
    if (!hasQuery) {
      const reading = filteredItems.filter(
        (b) => !b.hideFromContinue && b.progress > 0 && b.progress < 100,
      );
      const continueList =
        reading.length > 0
          ? reading
          : activeBook
          ? filteredItems.filter((b) => !b.hideFromContinue && b.bookId === activeBook.bookId)
          : [];
      if (continueList.length > 0) {
        out.push({
          id: 'lane-continue',
          shelfKey: '__continue__',
          title: '繼續閱讀',
          subtitle: `${continueList.length} 冊進行中`,
          isAuto: true,
          entries: continueList.map((b) => ({ kind: 'book', book: b })),
        });
      }
    }

    const shelfLowerSet = new Set(shelves.map((s) => s.toLowerCase()));
    const shelfKeys: string[] = [...shelves];
    const hasUnsorted = filteredItems.some(
      (b) => !b.shelf || !shelfLowerSet.has(b.shelf.toLowerCase()),
    );
    if (hasUnsorted || shelves.length === 0) shelfKeys.push('');

    for (const shelfKey of shelfKeys) {
      const isUnsorted = shelfKey === '';
      const laneBooks = filteredItems.filter((b) =>
        isUnsorted
          ? !b.shelf || !shelfLowerSet.has(b.shelf.toLowerCase())
          : b.shelf.toLowerCase() === shelfKey.toLowerCase(),
      );
      if (hasQuery && laneBooks.length === 0) continue;
      if (isUnsorted && laneBooks.length === 0 && shelves.length > 0) continue;

      const seriesBuckets = new Map<string, LibraryCard[]>();
      const standalones: LibraryCard[] = [];
      for (const b of laneBooks) {
        if (b.seriesName) {
          const key = b.seriesName;
          const arr = seriesBuckets.get(key) ?? [];
          arr.push(b);
          seriesBuckets.set(key, arr);
        } else {
          standalones.push(b);
        }
      }

      const entries: Array<
        | { kind: 'book'; book: LibraryCard }
        | { kind: 'series'; seriesName: string; books: LibraryCard[] }
      > = [];
      let boxCount = 0;
      for (const [sName, sBooks] of seriesBuckets.entries()) {
        sBooks.sort((a, b) => (a.seriesIndex ?? 999) - (b.seriesIndex ?? 999));
        if (sBooks.length > 1) {
          entries.push({ kind: 'series', seriesName: sName, books: sBooks });
          boxCount += 1;
        } else {
          entries.push({ kind: 'book', book: sBooks[0]! });
        }
      }
      for (const solo of standalones) entries.push({ kind: 'book', book: solo });

      const subtitle =
        laneBooks.length === 0
          ? '空書架'
          : boxCount > 0
          ? `${boxCount} 套書盒${standalones.length > 0 ? ` · ${standalones.length} 單行本` : ''}`
          : `${laneBooks.length} 冊`;

      out.push({
        id: `lane-${isUnsorted ? 'unsorted' : shelfKey.replace(/\s+/g, '-')}`,
        shelfKey,
        title: isUnsorted ? (shelves.length === 0 ? '全部藏書' : '未分類書架') : shelfKey,
        subtitle,
        isUnsorted,
        entries,
      });
    }

    return out;
  }, [filteredItems, shelves, searchQuery, activeBook?.bookId]);

  const scrollLane = (laneId: string, dir: 1 | -1) => {
    const el = document.getElementById(laneId);
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  // =========================================================================
  // Shelf CRUD & Assignment Actions
  // =========================================================================
  const assignItemToShelf = async (type: 'book' | 'series', key: string, targetShelf: string) => {
    try {
      const sc =
        type === 'series'
          ? await callTool('reader_library', {
              action: 'set_series_shelf',
              seriesName: key,
              shelfName: targetShelf,
            })
          : await callTool('reader_library', {
              action: 'set_book_shelf',
              bookId: key,
              shelfName: targetShelf,
            });
      syncLibraryResponse(sc);
      showToast(
        type === 'series'
          ? `已將《${key}》全系列移至「${targetShelf || '未分類書架'}」`
          : `已移至「${targetShelf || '未分類書架'}」`,
      );
    } catch (err: any) {
      showToast(`移動失敗：${err?.message || err}`);
    }
  };

  const handleToggleHideContinue = async (item: LibraryCard, hide: boolean, e?: MouseEvent) => {
    e?.stopPropagation();
    // Optimistic UI update for instant feel
    libraryItems.value = libraryItems.value.map((b) =>
      b.bookId === item.bookId ? { ...b, hideFromContinue: hide } : b,
    );
    try {
      const sc = await callTool('reader_library', {
        action: 'hide_from_continue',
        bookId: item.bookId,
        hide,
      });
      syncLibraryResponse(sc);
      showToast(
        hide
          ? `已將《${item.title}》移出繼續閱讀（進度仍保留）`
          : `已將《${item.title}》加回繼續閱讀`,
      );
    } catch (err: any) {
      showToast(`更新失敗：${err?.message || err}`);
    }
  };

  const handleCreateShelf = async (nameRaw: string) => {
    const name = nameRaw.trim();
    if (!name) return;
    try {
      const sc = await callTool('reader_library', { action: 'create_shelf', shelfName: name });
      syncLibraryResponse(sc);
      setNewShelfName('');
      showToast(`已新增書架「${name}」`);
    } catch (err: any) {
      showToast(`新增失敗：${err?.message || err}`);
    }
  };

  const handleRenameShelf = async (oldName: string, newRaw: string) => {
    const next = newRaw.trim();
    setRenamingShelf(null);
    if (!next || next === oldName) return;
    try {
      const sc = await callTool('reader_library', {
        action: 'rename_shelf',
        oldName,
        newName: next,
      });
      syncLibraryResponse(sc);
      showToast(`已更名為「${next}」`);
    } catch (err: any) {
      showToast(`更名失敗：${err?.message || err}`);
    }
  };

  const handleDeleteShelf = async (name: string) => {
    try {
      const sc = await callTool('reader_library', { action: 'delete_shelf', shelfName: name });
      syncLibraryResponse(sc);
      showToast(
        sc.movedCount > 0
          ? `已刪除「${name}」，${sc.movedCount} 冊退回未分類書架`
          : `已刪除書架「${name}」`,
      );
    } catch (err: any) {
      showToast(`刪除失敗：${err?.message || err}`);
    }
  };

  const handleReorderShelves = async (nextOrder: string[]) => {
    allShelves.value = nextOrder;
    try {
      const sc = await callTool('reader_library', {
        action: 'reorder_shelves',
        shelfOrder: nextOrder,
      });
      syncLibraryResponse(sc);
    } catch (err: any) {
      showToast(`排序儲存失敗：${err?.message || err}`);
    }
  };

  const handleCreateShelfForTarget = async () => {
    if (!creatingShelfFor) return;
    const clean = createForDraft.trim();
    if (!clean) return;
    const target = creatingShelfFor;
    setCreatingShelfFor(null);
    setCreateForDraft('');
    await assignItemToShelf(target.type, target.key, clean);
  };

  const handleAiAutoClassify = async () => {
    const shelfLowerSet = new Set(shelves.map((s) => s.toLowerCase()));
    const unsorted = items.filter((b) => !b.shelf || !shelfLowerSet.has(b.shelf.toLowerCase()));
    const targetBooks = unsorted.length > 0 ? unsorted : items;
    if (targetBooks.length === 0) return;

    const listStr = targetBooks
      .map(
        (b) =>
          `- bookId="${b.bookId}" | 《${b.title}》${b.author ? `（${b.author}）` : ''}${b.seriesName ? ` [系列: ${b.seriesName}]` : ''}`,
      )
      .join('\n');
    const existingStr = shelves.length > 0 ? `既有書架：${shelves.join('、')}` : '目前尚未建立自訂書架，請依主題建立 2–4 個簡潔的繁體中文書架名稱';

    const prompt = `請幫我自動整理書房，將以下書籍依主題歸類到適合的實體書架（同系列書籍請放同一個書架），並呼叫 organize_bookshelves(items=[{ bookId, shelf }, ...]) 儲存結果。\n\n${existingStr}\n\n待整理書籍：\n${listStr}`;
    const sent = await sendChatMessage(prompt, '請 AI 自動整理書架');
    if (sent) {
      setShelfManagerOpen(false);
      showToast('已請求 AI 自動整理書架，完成後點任意處或稍候將同步更新');
    }
  };

  // =========================================================================
  // Pointer-Event Card Drag & Drop (60fps, WebView-safe, never reloads!)
  // =========================================================================
  const startCardPointerDrag = (e: PointerEvent, payload: DragPayload) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let ghostEl: HTMLDivElement | null = null;
    let pillEl: HTMLDivElement | null = null;
    let activeTargetKey: string | null = null;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) < 7) return;
        active = true;
        suppressClickRef.current = true;
        document.body.classList.add('is-pointer-dragging');
        setDraggingKey(`${payload.type}:${payload.key}`);

        ghostEl = document.createElement('div');
        ghostEl.className = 'drag-ghost';
        if (payload.coverItem.coverDataUrl) {
          const img = document.createElement('img');
          img.src = payload.coverItem.coverDataUrl;
          img.className = 'book-cover-img';
          ghostEl.appendChild(img);
        } else {
          const pal = clothPaletteFor(payload.coverItem.bookId);
          ghostEl.style.background = `linear-gradient(155deg, ${pal.bg}, ${pal.spine})`;
          ghostEl.style.color = '#f5efe6';
          ghostEl.style.padding = '12px';
          ghostEl.style.fontFamily = 'var(--font-serif)';
          ghostEl.style.fontSize = '12px';
          ghostEl.textContent = payload.coverItem.title;
        }
        document.body.appendChild(ghostEl);

        pillEl = document.createElement('div');
        pillEl.className = 'drag-ghost-pill';
        pillEl.textContent = payload.label;
        document.body.appendChild(pillEl);
      }

      ev.preventDefault();
      if (ghostEl) {
        ghostEl.style.left = `${ev.clientX}px`;
        ghostEl.style.top = `${ev.clientY}px`;
      }
      if (pillEl) {
        pillEl.style.left = `${ev.clientX}px`;
        pillEl.style.top = `${ev.clientY}px`;
      }

      const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const dropEl = under?.closest<HTMLElement>('[data-drop-shelf], [data-drop-new-shelf]');
      const nextKey = dropEl
        ? dropEl.hasAttribute('data-drop-new-shelf')
          ? '__NEW__'
          : (dropEl.getAttribute('data-drop-shelf') ?? '')
        : null;
      if (nextKey !== activeTargetKey) {
        activeTargetKey = nextKey;
        setDragHoverShelf(nextKey);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      if (!active) return;
      document.body.classList.remove('is-pointer-dragging');
      ghostEl?.remove();
      pillEl?.remove();
      setDraggingKey(null);
      setDragHoverShelf(null);
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);

      if (activeTargetKey === null) return;
      if (activeTargetKey === '__NEW__') {
        setCreatingShelfFor({ type: payload.type, key: payload.key, label: payload.label });
        setCreateForDraft('');
        return;
      }
      void assignItemToShelf(payload.type, payload.key, activeTargetKey);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Pointer-Event Reorder inside Shelf Manager
  const startShelfRowDrag = (e: PointerEvent, fromIdx: number) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button, input')) return;
    e.preventDefault();

    const startY = e.clientY;
    let active = false;
    let target: { idx: number; after: boolean } | null = null;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.abs(ev.clientY - startY) < 5) return;
        active = true;
        document.body.classList.add('is-pointer-dragging');
        setDraggingShelfIdx(fromIdx);
      }
      ev.preventDefault();
      const rows = document.querySelectorAll<HTMLElement>('[data-shelf-row-idx]');
      let found: { idx: number; after: boolean } | null = null;
      for (const r of rows) {
        const rect = r.getBoundingClientRect();
        if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
          const idx = Number(r.dataset.shelfRowIdx);
          if (idx !== fromIdx) {
            found = { idx, after: ev.clientY - rect.top > rect.height / 2 };
          }
          break;
        }
      }
      target = found;
      setShelfDropIndicator(found);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (!active) return;
      document.body.classList.remove('is-pointer-dragging');
      setDraggingShelfIdx(null);
      setShelfDropIndicator(null);

      if (target && target.idx !== fromIdx) {
        const next = [...allShelves.value];
        const [moved] = next.splice(fromIdx, 1);
        if (!moved) return;
        let insertAt = target.idx;
        if (fromIdx < target.idx) insertAt -= 1;
        if (target.after) insertAt += 1;
        next.splice(Math.max(0, Math.min(next.length, insertAt)), 0, moved);
        void handleReorderShelves(next);
      }
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Specular sheen cursor tracking on book covers
  const handleCardMouseMove = (e: MouseEvent) => {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const mx = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100);
    const my = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100);
    el.style.setProperty('--mx', `${mx}%`);
    el.style.setProperty('--my', `${my}%`);
  };

  // Book editor modal actions
  const openBookEditor = (item: LibraryCard, e: MouseEvent) => {
    e.stopPropagation();
    setEditingBook(item);
    setSeriesDraft(item.seriesName || '');
    setSeriesIdxDraft(item.seriesIndex != null ? String(item.seriesIndex) : '');
    setShelfDraft(item.shelf || '');
    setConfirmRemoveId(null);
  };

  const saveBookEdits = async () => {
    if (!editingBook) return;
    const idxNum = seriesIdxDraft.trim() ? Number.parseFloat(seriesIdxDraft.trim()) : null;
    try {
      const sc1 = await callTool('reader_library', {
        action: 'set_series',
        bookId: editingBook.bookId,
        seriesName: seriesDraft.trim(),
        seriesIndex: idxNum !== null && Number.isFinite(idxNum) ? idxNum : null,
      });
      syncLibraryResponse(sc1);
      if (sc1.book && book.value?.bookId === editingBook.bookId) book.value = sc1.book;

      const sc2 = await callTool('reader_library', {
        action: 'set_book_shelf',
        bookId: editingBook.bookId,
        shelfName: shelfDraft.trim(),
      });
      syncLibraryResponse(sc2);
      setEditingBook(null);
      showToast('已更新書籍資訊');
    } catch (err: any) {
      showToast(`儲存失敗：${err?.message || err}`);
    }
  };

  const handleRemoveBook = async (bookId: string) => {
    if (confirmRemoveId !== bookId) {
      setConfirmRemoveId(bookId);
      return;
    }
    try {
      await callTool('reader_library', { action: 'remove', bookId });
      setEditingBook(null);
      setConfirmRemoveId(null);
      await refreshBookshelf();
      showToast('已從書房移除');
    } catch (err: any) {
      showToast(`移除失敗：${err?.message || err}`);
    }
  };

  // Public domain & local path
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

  const handleOpenLocalPath = async () => {
    const p = localPath.trim();
    if (!p) return;
    try {
      await openBook({ filePath: p });
    } catch (err: any) {
      showToast(`無法開啟：${err?.message || err}`);
    }
  };

  // Series Modal data
  const activeSeriesBooks = useMemo(() => {
    if (!activeSeriesModal) return [];
    return items
      .filter((b) => b.seriesName.toLowerCase() === activeSeriesModal.toLowerCase())
      .sort((a, b) => (a.seriesIndex ?? 999) - (b.seriesIndex ?? 999));
  }, [activeSeriesModal, items]);

  // Shelf Picker items (grouped by series + standalones)
  const pickerEntries = useMemo(() => {
    if (!pickingShelf) return [];
    const seriesMap = new Map<string, LibraryCard[]>();
    const solos: LibraryCard[] = [];
    for (const b of items) {
      if (b.seriesName) {
        const arr = seriesMap.get(b.seriesName) ?? [];
        arr.push(b);
        seriesMap.set(b.seriesName, arr);
      } else {
        solos.push(b);
      }
    }
    const entries: Array<{
      type: 'series' | 'book';
      key: string;
      title: string;
      sub: string;
      coverItem: LibraryCard;
      currentShelf: string;
    }> = [];
    for (const [sName, sBooks] of seriesMap.entries()) {
      sBooks.sort((a, b) => (a.seriesIndex ?? 999) - (b.seriesIndex ?? 999));
      entries.push({
        type: 'series',
        key: sName,
        title: sName,
        sub: `系列套書 · 共 ${sBooks.length} 冊`,
        coverItem: sBooks[0]!,
        currentShelf: sBooks[0]?.shelf ?? '',
      });
    }
    for (const b of solos) {
      entries.push({
        type: 'book',
        key: b.bookId,
        title: b.title,
        sub: b.author || `${b.totalChapters} 章`,
        coverItem: b,
        currentShelf: b.shelf ?? '',
      });
    }
    return entries;
  }, [pickingShelf, items]);

  const unsortedCount = useMemo(() => {
    const set = new Set(shelves.map((s) => s.toLowerCase()));
    return items.filter((b) => !b.shelf || !set.has(b.shelf.toLowerCase())).length;
  }, [items, shelves]);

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
          <span style="font-family:var(--font-ui);font-size:11.5px;color:var(--text-tertiary)">
            {items.length} 冊
          </span>
        </div>

        <div class="toolbar-right" style="gap:6px">
          <div class="shelf-search-box">
            <IconSearch size={12} />
            <input
              class="shelf-search-input"
              type="text"
              value={searchQuery}
              placeholder="搜尋書名、系列…"
              onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
            />
            {searchQuery && (
              <button
                class="text-link-btn"
                title="清除搜尋"
                onClick={() => setSearchQuery('')}
              >
                <IconX size={11} />
              </button>
            )}
          </div>
          <button class="btn" onClick={() => setShelfManagerOpen(true)}>
            整理書架
          </button>
          <button class="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
            <IconPlus size={13} />
            <span>匯入</span>
          </button>
        </div>
      </header>

      <div class="shelf-scroll">
        {items.length === 0 ? (
          <div class="drop-zone" onClick={() => fileInputRef.current?.click()}>
            拖放 <strong>.epub</strong> 檔案至此，或點此選取電子書加入書房
          </div>
        ) : lanes.length === 0 ? (
          <div class="empty-state">找不到符合「{searchQuery}」的藏書</div>
        ) : (
          lanes.map((lane, laneIdx) => {
            const isDropTarget = !lane.isAuto && dragHoverShelf === lane.shelfKey;
            return (
              <section
                key={lane.id}
                class={`shelf-lane ${laneIdx === 0 ? 'first-lane' : ''} ${isDropTarget ? 'drop-target' : ''}`}
                data-drop-shelf={!lane.isAuto ? lane.shelfKey : undefined}
              >
                <div class="shelf-lane-header">
                  <div class="shelf-lane-title-wrap">
                    <h2 class={`shelf-lane-title ${lane.isUnsorted ? 'muted' : ''}`}>
                      {lane.title}
                    </h2>
                    <span class="shelf-lane-meta">{lane.subtitle}</span>
                    {isDropTarget && <span class="shelf-lane-drop-pill">放開移入此排</span>}
                  </div>
                  <div class="shelf-lane-actions">
                    {lane.isUnsorted && items.length > 0 && (
                      <button
                        class="text-link-btn"
                        style="color:var(--accent-text)"
                        onClick={() => void handleAiAutoClassify()}
                      >
                        AI 自動分類 →
                      </button>
                    )}
                    {!lane.isAuto && !lane.isUnsorted && (
                      <>
                        <button
                          class="text-link-btn"
                          style="color:var(--accent-text)"
                          onClick={() => setPickingShelf(lane.shelfKey)}
                        >
                          選書
                        </button>
                        <button class="text-link-btn" onClick={() => setShelfManagerOpen(true)}>
                          管理
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {lane.entries.length === 0 ? (
                  <div class="shelf-empty-slot">
                    此書架目前是空的——點右上「選書」勾選，或直接將書封拖曳至此。
                  </div>
                ) : (
                  <div class="rail-wrap">
                    <button
                      class="rail-btn left"
                      title="向左捲動"
                      onClick={() => scrollLane(lane.id, -1)}
                    >
                      <IconChevronLeft size={13} />
                    </button>
                    <div id={lane.id} class="swimlane">
                      {lane.entries.map((entry) => {
                        if (entry.kind === 'series') {
                          const { seriesName, books: sBooks } = entry;
                          const lead =
                            sBooks.find((b) => b.progress > 0 && b.progress < 100) ?? sBooks[0]!;
                          const readingBook = sBooks.find(
                            (b) => b.progress > 0 && b.progress < 100,
                          );
                          const status = readingBook
                            ? `第 ${readingBook.seriesIndex ?? 1} 集 · ${readingBook.progress}%`
                            : `共 ${sBooks.length} 集`;
                          const dKey = `series:${seriesName}`;
                          return (
                            <div
                              key={dKey}
                              class={`shelf-item boxset-item ${draggingKey === dKey ? 'is-dragging' : ''}`}
                              onMouseMove={handleCardMouseMove}
                              onPointerDown={(e) =>
                                startCardPointerDrag(e, {
                                  type: 'series',
                                  key: seriesName,
                                  label: `${seriesName}（整套 ${sBooks.length} 冊）`,
                                  coverItem: lead,
                                })
                              }
                              onClick={() => {
                                if (suppressClickRef.current) {
                                  suppressClickRef.current = false;
                                  return;
                                }
                                setActiveSeriesModal(seriesName);
                              }}
                            >
                              <BoxSet3D books={sBooks} />
                              <div class="book-caption">
                                <div class="book-title" title={seriesName}>
                                  {seriesName}
                                </div>
                                <div class="book-sub">
                                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                    {status}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        const item = entry.book;
                        const dKey = `book:${item.bookId}`;
                        const subText =
                          item.progress === 100
                            ? '已讀完'
                            : item.progress > 0
                            ? `${item.progress}% · Ch.${item.chapterIndex + 1}/${item.totalChapters}`
                            : item.seriesName
                            ? `${item.seriesName}${item.seriesIndex != null ? ` #${item.seriesIndex}` : ''}`
                            : item.author || `${item.totalChapters} 章`;

                        return (
                          <div
                            key={`${lane.id}-${item.bookId}`}
                            class={`shelf-item ${draggingKey === dKey ? 'is-dragging' : ''}`}
                            onMouseMove={handleCardMouseMove}
                            onPointerDown={(e) =>
                              startCardPointerDrag(e, {
                                type: 'book',
                                key: item.bookId,
                                label: item.title,
                                coverItem: item,
                              })
                            }
                            onClick={() => {
                              if (suppressClickRef.current) {
                                suppressClickRef.current = false;
                                return;
                              }
                              void openBook({ bookId: item.bookId });
                            }}
                          >
                            <Hardcover3D
                              item={item}
                              onDismissContinue={
                                lane.isAuto
                                  ? (e) => void handleToggleHideContinue(item, true, e)
                                  : undefined
                              }
                            />
                            <div class="book-caption">
                              <div class="book-title" title={item.title}>
                                {item.title}
                              </div>
                              <div class="book-sub">
                                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                  {subText}
                                </span>
                                <button
                                  class="text-link-btn"
                                  style="flex-shrink:0"
                                  title="編輯書架、系列或移除"
                                  onClick={(e) => openBookEditor(item, e)}
                                >
                                  設定
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <button
                      class="rail-btn right"
                      title="向右捲動"
                      onClick={() => scrollLane(lane.id, 1)}
                    >
                      <IconChevronRight size={13} />
                    </button>
                  </div>
                )}
              </section>
            );
          })
        )}

        {draggingKey && (
          <div
            data-drop-new-shelf="1"
            class={`new-shelf-dropzone ${dragHoverShelf === '__NEW__' ? 'drop-target' : ''}`}
          >
            ＋ 拖曳至此處，立即建立新書架並移入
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

      {/* =====================================================================
          1. Netflix-style Series Episodes Modal
         ===================================================================== */}
      {activeSeriesModal && activeSeriesBooks.length > 0 && (() => {
        const lead =
          activeSeriesBooks.find((b) => b.progress > 0 && b.progress < 100) ??
          activeSeriesBooks[0]!;
        const currentShelf = activeSeriesBooks[0]?.shelf ?? '';
        const avgPct = Math.round(
          activeSeriesBooks.reduce((sum, b) => sum + b.progress, 0) / activeSeriesBooks.length,
        );
        const glossaryCnt = activeSeriesBooks[0]?.glossaryCount ?? 0;

        return (
          <div class="shelf-modal-backdrop" onClick={() => setActiveSeriesModal(null)}>
            <div class="shelf-modal" onClick={(e) => e.stopPropagation()}>
              <div class="shelf-modal-head">
                <div style="display:flex;gap:14px;min-width:0;flex:1">
                  <div class="episode-thumb" style="width:72px;height:108px">
                    <CoverFaceContent item={lead} />
                  </div>
                  <div style="min-width:0;flex:1">
                    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:11px;color:var(--text-tertiary)">
                      <span>系列藏書 · 共 {activeSeriesBooks.length} 集</span>
                      <span>·</span>
                      <select
                        class="select-input"
                        style="height:24px;font-size:11.5px;padding:0 6px;color:var(--accent-text)"
                        value={currentShelf}
                        onChange={(e) => {
                          const val = (e.currentTarget as HTMLSelectElement).value;
                          if (val === '__NEW__') {
                            setActiveSeriesModal(null);
                            setCreatingShelfFor({
                              type: 'series',
                              key: activeSeriesModal,
                              label: `${activeSeriesModal}（全系列）`,
                            });
                            setCreateForDraft('');
                          } else {
                            void assignItemToShelf('series', activeSeriesModal, val);
                          }
                        }}
                      >
                        {shelves.map((s) => (
                          <option key={s} value={s}>
                            書架：{s}
                          </option>
                        ))}
                        <option value="">未分類書架</option>
                        <option value="__NEW__">＋ 新增自訂書架…</option>
                      </select>
                    </div>
                    <h2
                      style="font-family:var(--font-serif);font-size:20px;font-weight:400;margin:4px 0 2px;color:var(--text-primary)"
                    >
                      {activeSeriesModal}
                    </h2>
                    <div style="font-size:12px;color:var(--text-secondary)">
                      {lead.author ? `${lead.author} · ` : ''}全系列總進度 {avgPct}%
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
                      <button
                        class="btn btn-primary"
                        onClick={() => {
                          setActiveSeriesModal(null);
                          void openBook({ bookId: lead.bookId });
                        }}
                      >
                        {lead.progress > 0
                          ? `繼續第 ${lead.seriesIndex ?? 1} 集`
                          : `開始第 ${lead.seriesIndex ?? 1} 集`}
                      </button>
                      <button
                        class="btn"
                        onClick={() => {
                          setActiveSeriesModal(null);
                          void openBook({ bookId: lead.bookId, openGlossaryTab: true });
                        }}
                      >
                        共用譯名表{glossaryCnt > 0 ? ` (${glossaryCnt})` : ''}
                      </button>
                    </div>
                  </div>
                </div>
                <button
                  class="btn btn-ghost btn-icon"
                  title="關閉"
                  onClick={() => setActiveSeriesModal(null)}
                >
                  <IconX size={14} />
                </button>
              </div>

              <div class="shelf-modal-body">
                {activeSeriesBooks.map((b, i) => (
                  <div
                    key={b.bookId}
                    class="episode-row"
                    onClick={() => {
                      setActiveSeriesModal(null);
                      void openBook({ bookId: b.bookId });
                    }}
                  >
                    <div class="episode-num">
                      {String(b.seriesIndex ?? i + 1).padStart(2, '0')}
                    </div>
                    <div class="episode-thumb">
                      <CoverFaceContent item={b} />
                      {b.progress > 0 && (
                        <div class="book-cover-progress" style="left:0">
                          <div class="book-cover-progress-fill" style={{ width: `${b.progress}%` }} />
                        </div>
                      )}
                    </div>
                    <div style="min-width:0;flex:1">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <span style="font-family:var(--font-serif);font-size:13.5px;font-weight:500">
                          {b.title}
                        </span>
                        {b.progress > 0 && (
                          <span class="badge-pill" style="color:var(--accent-text)">
                            {b.progress === 100 ? '已讀完' : `閱讀中 ${b.progress}%`}
                          </span>
                        )}
                      </div>
                      <div style="font-size:11.5px;color:var(--text-tertiary);margin-top:3px">
                        第 {b.chapterIndex + 1}/{b.totalChapters} 章
                        {b.translatedChapters > 0 ? ` · 雙語已譯 ${b.translatedChapters} 章` : ''}
                        {b.highlightsCount > 0 ? ` · ${b.highlightsCount} 劃線` : ''}
                      </div>
                    </div>
                    <button
                      class="text-link-btn"
                      onClick={(e) => {
                        setActiveSeriesModal(null);
                        openBookEditor(b, e);
                      }}
                    >
                      設定
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* =====================================================================
          2. Manage Physical Shelves Modal (Create, Drag-Reorder, Rename, Delete)
         ===================================================================== */}
      {shelfManagerOpen && (
        <div class="shelf-modal-backdrop" onClick={() => setShelfManagerOpen(false)}>
          <div class="shelf-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div class="shelf-modal-head">
              <div>
                <h2 style="font-family:var(--font-serif);font-size:16px;font-weight:400;margin:0">
                  整理書架
                </h2>
                <div style="font-size:11.5px;color:var(--text-tertiary);margin-top:2px">
                  拖曳「⋮⋮」調整書架順序，或點「選書」勾選藏書
                </div>
              </div>
              <button
                class="btn btn-ghost btn-icon"
                onClick={() => setShelfManagerOpen(false)}
              >
                <IconX size={14} />
              </button>
            </div>

            <div class="shelf-modal-body" style="padding:14px;display:flex;flex-direction:column;gap:12px">
              <div class="input-row">
                <input
                  class="text-input"
                  type="text"
                  value={newShelfName}
                  placeholder="新增書架名稱（例如：冒險小說、科學經典）…"
                  onInput={(e) => setNewShelfName((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateShelf(newShelfName)}
                />
                <button
                  class="btn btn-primary"
                  onClick={() => void handleCreateShelf(newShelfName)}
                >
                  新增
                </button>
              </div>

              {shelves.length === 0 ? (
                <div class="shelf-empty-slot">
                  尚未建立自訂書架。輸入上方名稱新增，或點下方讓 AI 自動分類。
                </div>
              ) : (
                <div style="border:1px solid var(--border-primary);border-radius:var(--radius);overflow:hidden;background:var(--bg-elevated)">
                  {shelves.map((s, idx) => {
                    const cnt = items.filter(
                      (b) => b.shelf.toLowerCase() === s.toLowerCase(),
                    ).length;
                    const isRen = renamingShelf === s;
                    const isDrag = draggingShelfIdx === idx;
                    const dropBefore =
                      shelfDropIndicator?.idx === idx && !shelfDropIndicator.after;
                    const dropAfter =
                      shelfDropIndicator?.idx === idx && shelfDropIndicator.after;
                    return (
                      <div
                        key={s}
                        data-shelf-row-idx={idx}
                        class={`shelf-mgr-row ${isDrag ? 'is-dragging' : ''} ${dropBefore ? 'drop-before' : ''} ${dropAfter ? 'drop-after' : ''}`}
                        onPointerDown={(e) => !isRen && startShelfRowDrag(e, idx)}
                      >
                        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
                          <span style="color:var(--text-tertiary);letter-spacing:-1px;font-size:13px">
                            ⋮⋮
                          </span>
                          {isRen ? (
                            <input
                              class="text-input"
                              style="height:26px"
                              type="text"
                              value={renameDraft}
                              onInput={(e) =>
                                setRenameDraft((e.currentTarget as HTMLInputElement).value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleRenameShelf(s, renameDraft);
                                if (e.key === 'Escape') setRenamingShelf(null);
                              }}
                            />
                          ) : (
                            <>
                              <span style="font-family:var(--font-serif);font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                {s}
                              </span>
                              <span style="font-size:11px;color:var(--text-tertiary)">
                                ({cnt} 冊)
                              </span>
                            </>
                          )}
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                          {isRen ? (
                            <button
                              class="text-link-btn"
                              style="color:var(--accent-text)"
                              onClick={() => void handleRenameShelf(s, renameDraft)}
                            >
                              儲存
                            </button>
                          ) : (
                            <>
                              <button
                                class="text-link-btn"
                                style="color:var(--accent-text)"
                                onClick={() => {
                                  setShelfManagerOpen(false);
                                  setPickingShelf(s);
                                }}
                              >
                                選書
                              </button>
                              <button
                                class="text-link-btn"
                                onClick={() => {
                                  setRenamingShelf(s);
                                  setRenameDraft(s);
                                }}
                              >
                                改名
                              </button>
                              <button
                                class="text-link-btn danger"
                                onClick={() => void handleDeleteShelf(s)}
                              >
                                刪除
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div
                style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:var(--radius);border:1px solid var(--border-primary);background:var(--bg-secondary)"
              >
                <div style="font-size:11.5px;color:var(--text-secondary)">
                  {unsortedCount > 0
                    ? `有 ${unsortedCount} 本未分類書籍（刪書架會退回未分類）`
                    : '所有書籍已完成歸類'}
                </div>
                <button class="btn btn-primary" onClick={() => void handleAiAutoClassify()}>
                  AI 自動分類
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          3. Per-Shelf Book Picker Modal (Check/Uncheck books & series)
         ===================================================================== */}
      {pickingShelf && (
        <div class="shelf-modal-backdrop" onClick={() => setPickingShelf(null)}>
          <div class="shelf-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div class="shelf-modal-head">
              <div>
                <div style="font-size:11px;color:var(--text-tertiary)">勾選收錄至此書架的藏書</div>
                <h2 style="font-family:var(--font-serif);font-size:16px;font-weight:400;margin:2px 0 0">
                  {pickingShelf}
                </h2>
              </div>
              <button class="btn btn-primary" onClick={() => setPickingShelf(null)}>
                完成
              </button>
            </div>
            <div class="shelf-modal-body">
              {pickerEntries.map((entry) => {
                const isOn = entry.currentShelf.toLowerCase() === pickingShelf.toLowerCase();
                return (
                  <div
                    key={`${entry.type}:${entry.key}`}
                    class={`picker-row ${isOn ? 'checked' : ''}`}
                    onClick={() =>
                      void assignItemToShelf(entry.type, entry.key, isOn ? '' : pickingShelf)
                    }
                  >
                    <input
                      type="checkbox"
                      checked={isOn}
                      style="accent-color:var(--accent);cursor:pointer"
                      onChange={() => {}}
                    />
                    <div class="episode-thumb" style="width:28px;height:42px">
                      <CoverFaceContent item={entry.coverItem} />
                    </div>
                    <div style="min-width:0;flex:1">
                      <div style="font-family:var(--font-serif);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        {entry.title}
                      </div>
                      <div style="font-size:11px;color:var(--text-tertiary)">{entry.sub}</div>
                    </div>
                    <span
                      style={`font-size:11px;flex-shrink:0;color:${isOn ? 'var(--accent-text)' : 'var(--text-tertiary)'}`}
                    >
                      {isOn
                        ? '已放入'
                        : entry.currentShelf
                        ? `目前：${entry.currentShelf}`
                        : '未分類'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          4. Create New Shelf for Dragged Item / Series Modal
         ===================================================================== */}
      {creatingShelfFor && (
        <div class="shelf-modal-backdrop" onClick={() => setCreatingShelfFor(null)}>
          <div class="shelf-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div class="shelf-modal-head">
              <div>
                <div style="font-size:11px;color:var(--text-tertiary)">建立新書架並移入</div>
                <div style="font-family:var(--font-serif);font-size:14.5px;margin-top:2px">
                  {creatingShelfFor.label}
                </div>
              </div>
              <button
                class="btn btn-ghost btn-icon"
                onClick={() => setCreatingShelfFor(null)}
              >
                <IconX size={14} />
              </button>
            </div>
            <div class="shelf-modal-body" style="padding:14px;display:flex;flex-direction:column;gap:10px">
              <input
                class="text-input"
                type="text"
                value={createForDraft}
                placeholder="輸入新書架名稱（例如：睡前輕鬆讀、2026 必讀）"
                onInput={(e) => setCreateForDraft((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleCreateShelfForTarget()}
              />
              <div style="display:flex;justify-content:flex-end;gap:6px">
                <button class="btn" onClick={() => setCreatingShelfFor(null)}>
                  取消
                </button>
                <button
                  class="btn btn-primary"
                  onClick={() => void handleCreateShelfForTarget()}
                >
                  建立並移入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          5. Book Settings Modal (Shelf + Series + Remove)
         ===================================================================== */}
      {editingBook && (
        <div class="shelf-modal-backdrop" onClick={() => setEditingBook(null)}>
          <div class="shelf-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div class="shelf-modal-head">
              <div style="min-width:0">
                <div style="font-size:11px;color:var(--text-tertiary)">書籍設定</div>
                <div style="font-family:var(--font-serif);font-size:15px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  《{editingBook.title}》
                </div>
              </div>
              <button class="btn btn-ghost btn-icon" onClick={() => setEditingBook(null)}>
                <IconX size={14} />
              </button>
            </div>
            <div class="shelf-modal-body" style="padding:14px;display:flex;flex-direction:column;gap:12px">
              <div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:5px">
                  所屬書架（實體單一歸屬）
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px">
                  {shelves.map((s) => (
                    <button
                      key={s}
                      class={`series-chip ${shelfDraft.toLowerCase() === s.toLowerCase() ? 'active' : ''}`}
                      onClick={() => setShelfDraft(s)}
                    >
                      {s}
                    </button>
                  ))}
                  <button
                    class={`series-chip ${shelfDraft === '' ? 'active' : ''}`}
                    onClick={() => setShelfDraft('')}
                  >
                    未分類
                  </button>
                </div>
                <input
                  class="text-input"
                  style="width:100%"
                  type="text"
                  value={shelfDraft}
                  placeholder="或輸入新書架名稱（留空代表未分類）"
                  onInput={(e) => setShelfDraft((e.currentTarget as HTMLInputElement).value)}
                />
              </div>

              <div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:5px">
                  所屬系列（同系列自動收成套書盒並共用譯名表）
                </div>
                {seriesList.length > 0 && (
                  <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px">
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
                    placeholder="系列名稱（留空為單行本）"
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
              </div>

              {editingBook.progress > 0 && editingBook.progress < 100 && (
                <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--text-secondary)">
                  <span>繼續閱讀列顯示</span>
                  <button
                    class="btn"
                    onClick={() => {
                      const nextHide = !editingBook.hideFromContinue;
                      setEditingBook({ ...editingBook, hideFromContinue: nextHide });
                      void handleToggleHideContinue(editingBook, nextHide);
                    }}
                  >
                    {editingBook.hideFromContinue ? '加回繼續閱讀' : '暫時移出繼續閱讀'}
                  </button>
                </div>
              )}

              <div
                style="display:flex;align-items:center;justify-content:space-between;padding-top:8px;border-top:1px solid var(--border-primary)"
              >
                <button
                  class="btn btn-danger"
                  onClick={() => void handleRemoveBook(editingBook.bookId)}
                >
                  {confirmRemoveId === editingBook.bookId ? '再次點擊確認移除' : '移除本書'}
                </button>
                <div style="display:flex;gap:6px">
                  <button class="btn" onClick={() => setEditingBook(null)}>
                    取消
                  </button>
                  <button class="btn btn-primary" onClick={() => void saveBookEdits()}>
                    儲存設定
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
