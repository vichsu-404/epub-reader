import {
  McpAppBridge,
  applyDocumentTheme,
  applyHostStyleVariables,
} from './mcp-bridge.ts';
import type { Preferences } from '../shared/types.ts';
import {
  allSeries,
  allShelves,
  applyBookPayload,
  applyThemeAttributes,
  book,
  canMessage,
  canUpdateContext,
  chapter,
  drawerOpen,
  drawerTab,
  libraryItems,
  loadingMessage,
  preferences,
  promptFallback,
  showToast,
  ttsAvailable,
  ttsCatalog,
  view,
  wordMarks,
} from './state.ts';

export const mcpApp = new McpAppBridge({ name: 'EPUB Reader', version: '0.2.0' });

let connected = false;

export async function connectHost(): Promise<void> {
  if (connected) return;
  connected = true;

  mcpApp.ontoolinput = () => {
    if (!chapter.value) loadingMessage.value = '開啟書籍中…';
  };
  mcpApp.ontoolresult = (result: any) => {
    if (result?.structuredContent) applyBookPayload(result.structuredContent);
  };
  mcpApp.onhostcontextchanged = (ctx: any) => {
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  };

  await mcpApp.connect();
  const ctx = mcpApp.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = (mcpApp.getHostCapabilities() as Record<string, unknown> | undefined) ?? {};
  canMessage.value = Boolean(caps.message);
  canUpdateContext.value = Boolean(caps.updateModelContext);

  // Check local TTS runtime availability
  callTool('reader_tts', { action: 'status' })
    .then((sc) => {
      if (sc?.catalog) ttsCatalog.value = sc.catalog;
      if (typeof sc?.available === 'boolean') ttsAvailable.value = sc.available;
    })
    .catch(() => {});
}

export async function callTool(name: string, args: Record<string, unknown>): Promise<any> {
  const res = await mcpApp.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const msg = (res.content?.[0] as any)?.text || `Tool ${name} failed`;
    throw new Error(msg);
  }
  return res?.structuredContent ?? {};
}

export async function copyTextResilient(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function sendChatMessage(text: string, fallbackTitle = '伴讀指令'): Promise<boolean> {
  if (!canMessage.value) {
    const copied = await copyTextResilient(text);
    promptFallback.value = { title: fallbackTitle, prompt: text, copied };
    return false;
  }
  const res = await mcpApp.sendMessage({
    role: 'user',
    content: [{ type: 'text', text }],
  });
  if (res?.isError) {
    const copied = await copyTextResilient(text);
    promptFallback.value = { title: fallbackTitle, prompt: text, copied };
    return false;
  }
  return true;
}

let stateTimer: ReturnType<typeof setTimeout> | null = null;

export function saveStateDebounced(
  extra: {
    chapterIndex?: number;
    scrollRatio?: number;
    visibleStart?: number;
    visibleEnd?: number;
    preferences?: Partial<Preferences>;
  } = {},
): void {
  if (extra.preferences) {
    const next = { ...preferences.value, ...extra.preferences };
    preferences.value = next;
    applyThemeAttributes(next);
  }
  if (stateTimer) clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    const b = book.value;
    callTool('reader_chapter', {
      action: 'save_state',
      bookId: b?.bookId ?? '',
      chapterIndex: extra.chapterIndex ?? chapter.value?.chapterIndex,
      scrollRatio: extra.scrollRatio,
      visibleStart: extra.visibleStart,
      visibleEnd: extra.visibleEnd,
      preferences: preferences.value as unknown as Record<string, unknown>,
    }).catch(() => {});
  }, 220);
}

export async function refreshBookshelf(): Promise<void> {
  const sc = await callTool('reader_library', { action: 'list' });
  if (Array.isArray(sc.items)) libraryItems.value = sc.items;
  if (Array.isArray(sc.allSeries)) allSeries.value = sc.allSeries;
  if (Array.isArray(sc.allShelves)) allShelves.value = sc.allShelves;
}

export async function openBook(ref: {
  bookId?: string;
  filePath?: string;
  chapterIndex?: number;
  openGlossaryTab?: boolean;
}): Promise<void> {
  loadingMessage.value = '載入書籍中…';
  view.value = 'reader';
  const { openGlossaryTab, ...toolArgs } = ref;
  const sc = await callTool('reader_library', { action: 'load', ...toolArgs });
  applyBookPayload(sc);
  if (openGlossaryTab) {
    drawerTab.value = 'glossary';
    drawerOpen.value = true;
  }
}

export async function loadChapter(chapterIndex: number, restoreScroll = false): Promise<void> {
  const b = book.value;
  if (!b) return;
  const clamped = Math.max(0, Math.min(chapterIndex, b.totalChapters - 1));
  const sc = await callTool('reader_chapter', {
    action: 'get',
    bookId: b.bookId,
    chapterIndex: clamped,
  });
  if (sc.chapter) {
    chapter.value = sc.chapter;
    if (sc.chapter.wordMarks) wordMarks.value = sc.chapter.wordMarks;
    saveStateDebounced({ chapterIndex: clamped, ...(restoreScroll ? {} : { scrollRatio: 0 }) });
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export async function uploadEpubFile(file: File): Promise<void> {
  if (!file.name.toLowerCase().endsWith('.epub')) {
    showToast('請選擇 .epub 格式的電子書檔案');
    return;
  }
  const CHUNK_SIZE = 240 * 1024;
  const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const buf = new Uint8Array(await file.arrayBuffer());
  const totalChunks = Math.max(1, Math.ceil(buf.length / CHUNK_SIZE));

  showToast(`正在匯入《${file.name}》…`, 6000);
  for (let i = 0; i < totalChunks; i += 1) {
    const slice = buf.subarray(i * CHUNK_SIZE, Math.min(buf.length, (i + 1) * CHUNK_SIZE));
    await callTool('reader_library', {
      action: 'import_chunk',
      uploadId,
      fileName: file.name,
      chunkIndex: i,
      base64Data: uint8ToBase64(slice),
    });
  }
  const sc = await callTool('reader_library', {
    action: 'import_commit',
    uploadId,
    fileName: file.name,
  });
  applyBookPayload(sc);
  showToast(`已加入書房：${sc.book?.title ?? file.name}`);
}

export async function requestTranslateWholeBook(): Promise<void> {
  const activeBook = book.value;
  if (!activeBook) return;

  const byCh = activeBook.translationSummary?.byChapter ?? {};
  const untranslated: number[] = [];
  for (let i = 0; i < activeBook.totalChapters; i += 1) {
    if (!byCh[i] || byCh[i] === 0) untranslated.push(i);
  }

  if (untranslated.length === 0) {
    showToast('全書章節皆已完成翻譯');
    return;
  }

  // Prioritize starting from current chapter if untranslated, then remaining chapters in order
  const curIdx = chapter.value?.chapterIndex ?? 0;
  const ordered = [
    ...untranslated.filter((i) => i >= curIdx),
    ...untranslated.filter((i) => i < curIdx),
  ];

  const previewList = ordered.slice(0, 12).join(', ') + (ordered.length > 12 ? ` …（共 ${ordered.length} 章）` : '');
  const prompt = `請幫我翻譯《${activeBook.title}》（bookId="${activeBook.bookId}"）全書尚未翻譯的章節（尚餘 ${ordered.length} / ${activeBook.totalChapters} 章，建議順序 chapterIndex：${previewList}）。\n\n請逐章處理：對每一章呼叫 get_chapter_text(bookId="${activeBook.bookId}", chapterIndex=..., startPara=0)（若 truncated 為 true 請接續讀取），翻成自然流暢的繁體中文，並在**每完成一章後立即呼叫 save_chapter_translations(bookId="${activeBook.bookId}", chapterIndex=..., items=[{ paraIndex: 0, text: "..." }, ...])** 存檔（不需要重開閱讀器，我的畫面與目錄會即時自動更新）。`;

  const sent = await sendChatMessage(prompt);
  if (sent) {
    saveStateDebounced({ preferences: { bilingualMode: true } });
    showToast(`已請求翻譯全書（尚餘 ${ordered.length} 章），每完成一章將自動更新`);
  }
}
