import { signal } from '@preact/signals';
import { TTS_CATALOG } from '../shared/tts-catalog.ts';
import type { TtsCatalog } from '../shared/tts-catalog.ts';
import { DEFAULT_PREFERENCES } from '../shared/types.ts';
import type {
  BookMeta,
  ChapterPayload,
  GlossaryTermDTO,
  HighlightDTO,
  Preferences,
  VocabDTO,
  WordMark,
} from '../shared/types.ts';

export interface LibraryCard {
  bookId: string;
  filePath: string;
  title: string;
  author: string;
  seriesName: string;
  seriesIndex: number | null;
  shelf: string;
  hideFromContinue: boolean;
  coverDataUrl: string | null;
  totalChapters: number;
  chapterIndex: number;
  chapterTitle: string;
  progress: number;
  translatedChapters: number;
  highlightsCount: number;
  vocabCount: number;
  notesCount: number;
  glossaryCount: number;
  hasGuide: boolean;
  sessionId: string | null;
  sessionTitle: string | null;
  isImported: boolean;
  lastOpenedAt: number;
}

export interface ActiveSelection {
  unitId: string;
  paraIndex: number;
  startOffset: number;
  endOffset: number;
  text: string;
  contextSentence: string;
  isShortWord: boolean;
  x: number;
  y: number;
}

export interface ActiveDictCard {
  word: string;
  lemma: string;
  levelLabel: string;
  contextSentence: string;
  unitId: string | null;
  paraIndex: number | null;
  x: number;
  y: number;
  loading: boolean;
  entry: any | null;
}

export interface ActiveParaNotes {
  unitId: string;
  paraIndex: number;
  x: number;
  y: number;
}

export interface PendingQuoteItem {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  paraIndex: number;
  text: string;
  comment: string;
  selected: boolean;
}

export interface PromptFallbackState {
  title: string;
  prompt: string;
  copied: boolean;
  hint?: string;
  allowSendInCurrentChat?: boolean;
}

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string | null;
  checkedAt: number;
  source: 'release' | 'main' | 'error';
  error?: string;
}

export const view = signal<'bookshelf' | 'reader'>('reader');
export const loadingMessage = signal<string | null>('準備載入書籍…');
export const book = signal<BookMeta | null>(null);
export const chapter = signal<ChapterPayload | null>(null);
export const libraryItems = signal<LibraryCard[]>([]);
export const preferences = signal<Preferences>({ ...DEFAULT_PREFERENCES });
export const allHighlights = signal<HighlightDTO[]>([]);
export const allVocab = signal<VocabDTO[]>([]);
export const glossaryTerms = signal<GlossaryTermDTO[]>([]);
export const allSeries = signal<Array<{ seriesName: string; count: number }>>([]);
export const allShelves = signal<string[]>([]);
export const wordMarks = signal<Record<string, WordMark>>({});
export const bookGuide = signal<string>('');
export const pendingScrollRatio = signal<number | null>(null);
export const jumpTarget = signal<{ paraIndex: number | null; highlightText: string | null; ts: number } | null>(null);

// Host capabilities
export const canMessage = signal<boolean>(false);
export const canUpdateContext = signal<boolean>(false);

// Overlays & navigation UI
export const drawerOpen = signal<boolean>(false);
export const drawerTab = signal<'toc' | 'guide' | 'glossary' | 'highlights' | 'vocab'>('toc');
export const aaOpen = signal<boolean>(false);
export const searchOpen = signal<boolean>(false);
export const bilingualChipDismissedKey = signal<string | null>(null);
export const activeSelection = signal<ActiveSelection | null>(null);
export const activeDict = signal<ActiveDictCard | null>(null);
export const editingHighlight = signal<HighlightDTO | null>(null);
export const activeParaNotes = signal<ActiveParaNotes | null>(null);
export const lightboxSrc = signal<string | null>(null);
export const promptFallback = signal<PromptFallbackState | null>(null);
export const toastText = signal<string | null>(null);
export const draggingOver = signal<boolean>(false);
export const pendingQuotes = signal<PendingQuoteItem[]>([]);
export const quoteTrayOpen = signal<boolean>(false);
export const penMode = signal<boolean>(false);
export const penSettingsOpen = signal<boolean>(false);

// Audiobook TTS signals
export const ttsCatalog = signal<TtsCatalog>(TTS_CATALOG);
export const ttsAvailable = signal<boolean>(false);
export const ttsOpen = signal<boolean>(false);
export const ttsSettingsOpen = signal<boolean>(false);
export const ttsPlaying = signal<boolean>(false);
export const ttsLoading = signal<boolean>(false);
export const ttsParaIndex = signal<number>(0);
export const ttsStatusText = signal<string>('就緒');
export const updateInfo = signal<UpdateStatus | null>(null);
export const checkingUpdate = signal<boolean>(false);

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(msg: string, durationMs = 2400): void {
  toastText.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastText.value = null;
  }, durationMs);
}

export function togglePenMode(force?: boolean): boolean {
  const next = typeof force === 'boolean' ? force : !penMode.value;
  penMode.value = next;
  if (next) {
    activeSelection.value = null;
    activeDict.value = null;
    editingHighlight.value = null;
    window.getSelection()?.removeAllRanges();
    showToast('閱讀筆模式已開啟（按 P 關閉，左鍵拖曳可跟讀）', 2600);
  } else {
    penSettingsOpen.value = false;
    showToast('閱讀筆模式已關閉', 1800);
  }
  return next;
}

export function closeAllPopovers(): void {
  aaOpen.value = false;
  searchOpen.value = false;
  activeSelection.value = null;
  activeDict.value = null;
  editingHighlight.value = null;
  activeParaNotes.value = null;
  ttsSettingsOpen.value = false;
  quoteTrayOpen.value = false;
  penSettingsOpen.value = false;
}

export function applyThemeAttributes(prefs: Preferences): void {
  const root = document.documentElement;
  if (prefs.themeMode === 'system') root.removeAttribute('data-reader-theme');
  else root.setAttribute('data-reader-theme', prefs.themeMode);
  root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(prefs.lineHeight));
}

export function applyBookPayload(payload: any): void {
  if (!payload) return;
  if (payload.preferences) {
    preferences.value = { ...DEFAULT_PREFERENCES, ...payload.preferences };
    applyThemeAttributes(preferences.value);
  }
  if (payload.ttsCatalog) ttsCatalog.value = payload.ttsCatalog;
  if (typeof payload.ttsAvailable === 'boolean') ttsAvailable.value = payload.ttsAvailable;

  if (payload.view === 'bookshelf') {
    if (Array.isArray(payload.items)) libraryItems.value = payload.items;
    if (Array.isArray(payload.allSeries)) allSeries.value = payload.allSeries;
    if (Array.isArray(payload.allShelves)) allShelves.value = payload.allShelves;
    view.value = 'bookshelf';
    loadingMessage.value = null;
    return;
  }

  if (payload.book) book.value = payload.book;
  if (payload.chapter) {
    chapter.value = payload.chapter;
    if (payload.chapter.wordMarks) wordMarks.value = payload.chapter.wordMarks;
  }
  if (payload.annotations) {
    allHighlights.value = payload.annotations.highlights ?? [];
    allVocab.value = payload.annotations.vocab ?? [];
  }
  if (Array.isArray(payload.glossary)) glossaryTerms.value = payload.glossary;
  if (Array.isArray(payload.allSeries)) allSeries.value = payload.allSeries;
  if (Array.isArray(payload.allShelves)) allShelves.value = payload.allShelves;
  if (typeof payload.bookGuide === 'string') bookGuide.value = payload.bookGuide;
  if (typeof payload.scrollRatio === 'number') pendingScrollRatio.value = payload.scrollRatio;
  if (payload.jumpTo) jumpTarget.value = payload.jumpTo;

  view.value = 'reader';
  loadingMessage.value = null;
}
