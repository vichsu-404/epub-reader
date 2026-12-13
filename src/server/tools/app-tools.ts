import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { lemmaOf } from '../../core/vocab/word-levels.ts';
import {
  addHighlight,
  addParaNote,
  createBookshelf,
  deleteBookshelf,
  deleteGlossaryTerm,
  deleteHighlight,
  deleteParaNote,
  deleteVocab,
  getBookGuide,
  getBookMeta,
  getBookRow,
  getBookTranslationSummary,
  getChapterHeader,
  getChapterUnits,
  getWordMarks,
  listBookParaNotes,
  listBookshelves,
  listChapterParaNotes,
  listGlossaryTerms,
  listHighlights,
  listSeriesSummary,
  listVocab,
  renameBookshelf,
  reorderBookshelves,
  saveChapterSummary,
  saveProgress,
  searchBookUnits,
  setBookBilingualMode,
  setBookHideFromContinue,
  setBookSeries,
  setBookSession,
  setBookShelf,
  setSeriesShelf,
  setWordMark,
  updateHighlight,
  updatePreferences,
  upsertGlossaryTerms,
  upsertVocab,
} from '../../db/queries.ts';
import { TTS_CATALOG } from '../../shared/tts-catalog.ts';
import type { GlossaryCategory, HighlightColor, TtsEngine, WordMark } from '../../shared/types.ts';
import {
  buildChapterPayload,
  buildOpenBookPayload,
  listLibraryCards,
  resolveBookId,
} from '../services/books.ts';
import type { DictionaryService } from '../services/dictionary.ts';
import {
  downloadPublicBook,
  importBookChunk,
  importBookCommit,
  removeBookFromLibrary,
  searchPublicBooks,
} from '../services/library.ts';
import { createDedicatedBookSession } from '../services/session.ts';
import { checkForUpdates, resolveAppVersion } from '../services/updates.ts';
import type { ServerDeps } from './companion-tools.ts';

export interface AppToolsDeps extends ServerDeps {
  dictionary: DictionaryService;
}

export function registerAppTools(server: McpServer, deps: AppToolsDeps): void {
  const { db, config, ranks, tts, dictionary } = deps;
  let cachedNewsreaderBase64: string | null = null;

  // 8. reader_library (App-only)
  registerAppTool(
    server,
    'reader_library',
    {
      title: 'Reader Library Operations',
      description: 'App-only bookshelf operations: list, load, chunked import, remove, and Gutendex public book search/download.',
      inputSchema: {
        action: z.enum([
          'list',
          'load',
          'import_chunk',
          'import_commit',
          'remove',
          'set_series',
          'create_shelf',
          'rename_shelf',
          'delete_shelf',
          'reorder_shelves',
          'set_book_shelf',
          'set_series_shelf',
          'hide_from_continue',
          'get_font',
          'check_update',
          'search_public',
          'download_public',
        ]),
        bookId: z.string().optional(),
        filePath: z.string().optional(),
        seriesName: z.string().optional(),
        seriesIndex: z.number().nullable().optional(),
        shelfName: z.string().optional(),
        oldName: z.string().optional(),
        newName: z.string().optional(),
        shelfOrder: z.array(z.string()).optional(),
        hide: z.boolean().optional(),
        force: z.boolean().optional(),
        chapterIndex: z.number().int().min(0).optional(),
        uploadId: z.string().optional(),
        fileName: z.string().optional(),
        chunkIndex: z.number().int().min(0).optional(),
        base64Data: z.string().optional(),
        query: z.string().optional(),
        publicId: z.union([z.number(), z.string()]).optional(),
        title: z.string().optional(),
        epubUrl: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      switch (args.action) {
        case 'list': {
          const items = listLibraryCards(db, config.libraryDir);
          const allSeries = listSeriesSummary(db);
          const allShelves = listBookshelves(db);
          return {
            content: [{ type: 'text', text: `Found ${items.length} books.` }],
            structuredContent: { ok: true, items, allSeries, allShelves },
          };
        }
        case 'load': {
          const resolvedId = await resolveBookId(db, config.libraryDir, {
            bookId: args.bookId,
            filePath: args.filePath,
          });
          if (!resolvedId) {
            return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          }
          const payload = buildOpenBookPayload(db, resolvedId, ranks, tts.isAvailable(), {
            chapterIndex: args.chapterIndex,
          });
          return {
            content: [{ type: 'text', text: `Loaded ${payload.book.title}` }],
            structuredContent: { ok: true, ...payload },
          };
        }
        case 'import_chunk': {
          const res = importBookChunk(config.libraryDir, {
            uploadId: args.uploadId ?? '',
            fileName: args.fileName ?? 'book.epub',
            chunkIndex: args.chunkIndex ?? 0,
            base64Data: args.base64Data ?? '',
          });
          return {
            content: [{ type: 'text', text: `Chunk ${res.chunkIndex} received.` }],
            structuredContent: res,
          };
        }
        case 'import_commit': {
          const res = await importBookCommit(db, config.libraryDir, {
            uploadId: args.uploadId ?? '',
            fileName: args.fileName,
          });
          const payload = buildOpenBookPayload(db, res.bookId, ranks, tts.isAvailable());
          return {
            content: [{ type: 'text', text: `Imported ${payload.book.title}` }],
            structuredContent: { ok: true, ...payload },
          };
        }
        case 'remove': {
          const resolvedId = await resolveBookId(db, config.libraryDir, {
            bookId: args.bookId,
            filePath: args.filePath,
          });
          if (!resolvedId) {
            return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          }
          const res = removeBookFromLibrary(db, config.libraryDir, resolvedId);
          return {
            content: [{ type: 'text', text: `Removed book ${resolvedId}` }],
            structuredContent: res,
          };
        }
        case 'set_series': {
          const resolvedId = await resolveBookId(db, config.libraryDir, {
            bookId: args.bookId,
            filePath: args.filePath,
          });
          if (!resolvedId) {
            return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          }
          setBookSeries(db, resolvedId, args.seriesName ?? '', args.seriesIndex ?? null);
          const meta = getBookMeta(db, resolvedId, false);
          const glossary = listGlossaryTerms(db, resolvedId);
          const items = listLibraryCards(db, config.libraryDir);
          const allSeries = listSeriesSummary(db);
          const allShelves = listBookshelves(db);
          return {
            content: [{ type: 'text', text: `Updated series for ${meta?.title ?? resolvedId}` }],
            structuredContent: {
              ok: true,
              book: meta,
              glossary: glossary.terms,
              items,
              allSeries,
              allShelves,
            },
          };
        }
        case 'create_shelf': {
          const allShelves = createBookshelf(db, args.shelfName ?? '');
          return {
            content: [{ type: 'text', text: `Created shelf ${args.shelfName ?? ''}` }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves,
            },
          };
        }
        case 'rename_shelf': {
          const allShelves = renameBookshelf(db, args.oldName ?? '', args.newName ?? '');
          return {
            content: [{ type: 'text', text: `Renamed shelf ${args.oldName ?? ''} to ${args.newName ?? ''}` }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves,
            },
          };
        }
        case 'delete_shelf': {
          const { shelves: allShelves, movedCount } = deleteBookshelf(db, args.shelfName ?? '');
          return {
            content: [{ type: 'text', text: `Deleted shelf ${args.shelfName ?? ''}` }],
            structuredContent: {
              ok: true,
              movedCount,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves,
            },
          };
        }
        case 'reorder_shelves': {
          const allShelves = reorderBookshelves(db, args.shelfOrder ?? []);
          return {
            content: [{ type: 'text', text: 'Reordered bookshelves.' }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves,
            },
          };
        }
        case 'set_book_shelf': {
          const resolvedId = await resolveBookId(db, config.libraryDir, {
            bookId: args.bookId,
            filePath: args.filePath,
          });
          if (!resolvedId) {
            return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          }
          setBookShelf(db, resolvedId, args.shelfName ?? '');
          return {
            content: [{ type: 'text', text: `Moved book to shelf ${args.shelfName || '(unsorted)'}` }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves: listBookshelves(db),
            },
          };
        }
        case 'set_series_shelf': {
          setSeriesShelf(db, args.seriesName ?? '', args.shelfName ?? '');
          return {
            content: [{ type: 'text', text: `Moved series ${args.seriesName ?? ''} to shelf ${args.shelfName || '(unsorted)'}` }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves: listBookshelves(db),
            },
          };
        }
        case 'hide_from_continue': {
          const resolvedId = await resolveBookId(db, config.libraryDir, {
            bookId: args.bookId,
            filePath: args.filePath,
          });
          if (!resolvedId) {
            return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          }
          const hideVal = args.hide ?? true;
          setBookHideFromContinue(db, resolvedId, hideVal);
          return {
            content: [{ type: 'text', text: hideVal ? 'Removed from Continue Reading.' : 'Restored to Continue Reading.' }],
            structuredContent: {
              ok: true,
              items: listLibraryCards(db, config.libraryDir),
              allSeries: listSeriesSummary(db),
              allShelves: listBookshelves(db),
            },
          };
        }
        case 'get_font': {
          if (cachedNewsreaderBase64 === null) {
            if (config.newsreaderFontPath && fs.existsSync(config.newsreaderFontPath)) {
              cachedNewsreaderBase64 = fs.readFileSync(config.newsreaderFontPath).toString('base64');
            } else {
              cachedNewsreaderBase64 = '';
            }
          }
          if (!cachedNewsreaderBase64) {
            return {
              content: [{ type: 'text', text: 'Font unavailable.' }],
              structuredContent: { ok: false },
            };
          }
          return {
            content: [{ type: 'text', text: 'Loaded Newsreader font.' }],
            structuredContent: {
              ok: true,
              family: 'Newsreader',
              weight: '300 700',
              base64: cachedNewsreaderBase64,
            },
          };
        }
        case 'check_update': {
          const currentVersion = resolveAppVersion(config.pluginRoot);
          const info = await checkForUpdates(db, currentVersion, { force: Boolean(args.force) });
          return {
            content: [
              {
                type: 'text',
                text: info.hasUpdate
                  ? `Update available: v${info.currentVersion} -> v${info.latestVersion}`
                  : `EPUB Reader v${info.currentVersion} is up to date.`,
              },
            ],
            structuredContent: { ok: true, ...info },
          };
        }
        case 'search_public': {
          const results = await searchPublicBooks(args.query ?? '');
          return {
            content: [{ type: 'text', text: `Found ${results.length} public domain books.` }],
            structuredContent: { ok: true, results },
          };
        }
        case 'download_public': {
          const res = await downloadPublicBook(db, config.libraryDir, {
            id: args.publicId,
            title: args.title,
            epubUrl: args.epubUrl ?? '',
          });
          const payload = buildOpenBookPayload(db, res.bookId, ranks, tts.isAvailable());
          return {
            content: [{ type: 'text', text: `Downloaded ${payload.book.title}` }],
            structuredContent: { ok: true, ...payload },
          };
        }
      }
    },
  );

  // 9. reader_chapter (App-only)
  registerAppTool(
    server,
    'reader_chapter',
    {
      title: 'Reader Chapter & State Operations',
      description: 'App-only chapter loading (with revision and word-level spans), revision polling, reading state persistence, search, and chapter summary.',
      inputSchema: {
        action: z.enum(['get', 'revision', 'save_state', 'search', 'save_summary']),
        bookId: z.string(),
        chapterIndex: z.number().int().min(0).optional(),
        scrollRatio: z.number().min(0).max(1).optional(),
        visibleStart: z.number().int().min(0).optional(),
        visibleEnd: z.number().int().min(0).optional(),
        preferences: z.record(z.string(), z.unknown()).optional(),
        query: z.string().optional(),
        summary: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      switch (args.action) {
        case 'get': {
          const ch = buildChapterPayload(db, args.bookId, args.chapterIndex ?? 0, ranks);
          return {
            content: [{ type: 'text', text: `Chapter ${ch.chapterIndex + 1}: ${ch.title}` }],
            structuredContent: { ok: true, chapter: ch },
          };
        }
        case 'revision': {
          const header = getChapterHeader(db, args.bookId, args.chapterIndex ?? 0);
          const bookGuide = getBookGuide(db, args.bookId);
          const bookRow = getBookRow(db, args.bookId);
          const translationSummary = bookRow
            ? getBookTranslationSummary(db, args.bookId, bookRow.total_chapters)
            : undefined;
          const glossary = listGlossaryTerms(db, args.bookId);
          return {
            content: [{ type: 'text', text: `rev=${header?.revision ?? 1}` }],
            structuredContent: {
              ok: true,
              revision: header?.revision ?? 1,
              hasGuide: Boolean(bookGuide),
              bookGuideLength: bookGuide.length,
              translationSummary,
              glossaryCount: glossary.terms.length,
            },
          };
        }
        case 'save_state': {
          if (args.preferences) {
            const { bilingualMode, ...globalPrefs } = args.preferences as Record<string, unknown>;
            if (typeof bilingualMode === 'boolean' && args.bookId && getBookRow(db, args.bookId)) {
              setBookBilingualMode(db, args.bookId, bilingualMode);
            }
            updatePreferences(db, { ...globalPrefs, bilingualMode: false } as any);
          }
          if (
            args.bookId &&
            (typeof args.chapterIndex === 'number' ||
              typeof args.scrollRatio === 'number' ||
              typeof args.visibleStart === 'number')
          ) {
            if (getBookRow(db, args.bookId)) {
              saveProgress(db, args.bookId, {
                chapterIndex: args.chapterIndex,
                scrollRatio: args.scrollRatio,
                visibleStart: args.visibleStart,
                visibleEnd: args.visibleEnd,
              });
            }
          }
          return {
            content: [{ type: 'text', text: 'Saved state.' }],
            structuredContent: { ok: true },
          };
        }
        case 'search': {
          const results = searchBookUnits(db, args.bookId, args.query ?? '');
          return {
            content: [{ type: 'text', text: `Found ${results.length} matches.` }],
            structuredContent: { ok: true, results },
          };
        }
        case 'save_summary': {
          saveChapterSummary(db, args.bookId, args.chapterIndex ?? 0, args.summary ?? '');
          return {
            content: [{ type: 'text', text: 'Saved chapter summary.' }],
            structuredContent: { ok: true },
          };
        }
      }
    },
  );

  // 10. reader_annotations (App-only)
  registerAppTool(
    server,
    'reader_annotations',
    {
      title: 'Reader Annotations & Vocabulary',
      description: 'App-only CRUD for highlights, paragraph notes, vocabulary, word knowledge marks, and Markdown export.',
      inputSchema: {
        action: z.enum([
          'add_highlight',
          'update_highlight',
          'delete_highlight',
          'add_note',
          'delete_note',
          'add_vocab',
          'delete_vocab',
          'set_word_mark',
          'list_glossary',
          'upsert_glossary',
          'delete_glossary',
          'export_markdown',
        ]),
        bookId: z.string(),
        id: z.string().optional(),
        unitId: z.string().optional(),
        chapterIndex: z.number().int().min(0).optional(),
        chapterTitle: z.string().optional(),
        paraIndex: z.number().int().min(0).optional(),
        startOffset: z.number().int().min(0).optional(),
        endOffset: z.number().int().min(0).optional(),
        text: z.string().optional(),
        color: z.enum(['yellow', 'green', 'blue', 'pink']).optional(),
        note: z.string().optional(),
        word: z.string().optional(),
        meaning: z.string().optional(),
        context: z.string().optional(),
        mark: z.enum(['known', 'learning', 'clear']).optional(),
        source: z.string().optional(),
        target: z.string().optional(),
        category: z.enum(['person', 'place', 'term', 'style']).optional(),
        scope: z.enum(['series', 'book']).optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      switch (args.action) {
        case 'add_highlight': {
          const chIdx = args.chapterIndex ?? 0;
          const header = getChapterHeader(db, args.bookId, chIdx);
          const hl = addHighlight(db, {
            bookId: args.bookId,
            unitId: args.unitId ?? null,
            chapterIndex: chIdx,
            chapterTitle: args.chapterTitle ?? header?.title ?? '',
            paraIndex: args.paraIndex ?? 0,
            startOffset: args.startOffset ?? 0,
            endOffset: args.endOffset ?? (args.text?.length ?? 0),
            text: args.text ?? '',
            color: (args.color ?? 'yellow') as HighlightColor,
            note: args.note ?? '',
          });
          return {
            content: [{ type: 'text', text: `Added highlight ${hl.id}` }],
            structuredContent: {
              ok: true,
              highlight: hl,
              highlights: listHighlights(db, args.bookId),
            },
          };
        }
        case 'update_highlight': {
          if (args.id) {
            updateHighlight(db, args.id, {
              color: args.color as HighlightColor | undefined,
              note: args.note,
            });
          }
          return {
            content: [{ type: 'text', text: 'Updated highlight.' }],
            structuredContent: { ok: true, highlights: listHighlights(db, args.bookId) },
          };
        }
        case 'delete_highlight': {
          if (args.id) deleteHighlight(db, args.id);
          return {
            content: [{ type: 'text', text: 'Deleted highlight.' }],
            structuredContent: { ok: true, highlights: listHighlights(db, args.bookId) },
          };
        }
        case 'add_note': {
          const chIdx = args.chapterIndex ?? 0;
          const pIdx = args.paraIndex ?? 0;
          const unitId =
            args.unitId ??
            getChapterUnits(db, args.bookId, chIdx).find((u) => u.para_index === pIdx)?.unit_id ??
            null;
          const { note, revision } = addParaNote(db, {
            bookId: args.bookId,
            unitId,
            chapterIndex: chIdx,
            paraIndex: pIdx,
            text: args.text ?? '',
          });
          return {
            content: [{ type: 'text', text: `Added note ${note.id}` }],
            structuredContent: {
              ok: true,
              note,
              revision,
              chapterParaNotes: listChapterParaNotes(db, args.bookId, chIdx),
            },
          };
        }
        case 'delete_note': {
          const chIdx = args.chapterIndex ?? 0;
          const revision = args.id ? deleteParaNote(db, args.bookId, chIdx, args.id) : 1;
          return {
            content: [{ type: 'text', text: 'Deleted note.' }],
            structuredContent: {
              ok: true,
              revision,
              chapterParaNotes: listChapterParaNotes(db, args.bookId, chIdx),
            },
          };
        }
        case 'add_vocab': {
          const word = args.word ?? '';
          const lemma = ranks.size > 0 ? lemmaOf(word, ranks) : word.toLowerCase();
          const chIdx = args.chapterIndex ?? 0;
          const header = getChapterHeader(db, args.bookId, chIdx);
          const entry = upsertVocab(db, {
            bookId: args.bookId,
            word,
            lemma,
            meaning: args.meaning ?? '',
            context: args.context ?? '',
            chapterIndex: chIdx,
            chapterTitle: args.chapterTitle ?? header?.title ?? '',
            unitId: args.unitId ?? null,
          });
          return {
            content: [{ type: 'text', text: `Saved vocab ${entry.word}` }],
            structuredContent: {
              ok: true,
              entry,
              vocab: listVocab(db, args.bookId),
              wordMarks: getWordMarks(db),
            },
          };
        }
        case 'delete_vocab': {
          if (args.id) deleteVocab(db, args.id);
          return {
            content: [{ type: 'text', text: 'Deleted vocab.' }],
            structuredContent: { ok: true, vocab: listVocab(db, args.bookId) },
          };
        }
        case 'set_word_mark': {
          const word = args.word ?? '';
          const lemma = ranks.size > 0 ? lemmaOf(word, ranks) : word.toLowerCase();
          const markVal: WordMark | null =
            args.mark === 'clear' ? null : (args.mark as WordMark | undefined) ?? 'known';
          setWordMark(db, lemma, markVal);
          return {
            content: [{ type: 'text', text: `Marked ${lemma} as ${markVal ?? 'unmarked'}` }],
            structuredContent: { ok: true, lemma, wordMarks: getWordMarks(db) },
          };
        }
        case 'list_glossary': {
          const res = listGlossaryTerms(db, args.bookId);
          return {
            content: [{ type: 'text', text: `Loaded ${res.terms.length} glossary terms.` }],
            structuredContent: { ok: true, seriesName: res.seriesName, terms: res.terms },
          };
        }
        case 'upsert_glossary': {
          const bookRow = getBookRow(db, args.bookId);
          const seriesName = bookRow?.series_name?.trim() ?? '';
          const scopeType: 'series' | 'book' =
            args.scope === 'book' ? 'book' : seriesName ? 'series' : 'book';
          const scopeId = scopeType === 'series' ? seriesName : args.bookId;
          if (args.source && args.target) {
            upsertGlossaryTerms(db, {
              scopeType,
              scopeId,
              items: [
                {
                  source: args.source,
                  target: args.target,
                  category: (args.category ?? 'term') as GlossaryCategory,
                  note: args.note,
                },
              ],
            });
          }
          const updated = listGlossaryTerms(db, args.bookId);
          return {
            content: [{ type: 'text', text: `Saved glossary term.` }],
            structuredContent: { ok: true, seriesName: updated.seriesName, terms: updated.terms },
          };
        }
        case 'delete_glossary': {
          if (args.id) deleteGlossaryTerm(db, args.id);
          const updated = listGlossaryTerms(db, args.bookId);
          return {
            content: [{ type: 'text', text: `Deleted glossary term.` }],
            structuredContent: { ok: true, seriesName: updated.seriesName, terms: updated.terms },
          };
        }
        case 'export_markdown': {
          const meta = getBookMeta(db, args.bookId, false);
          if (!meta) return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
          const guide = getBookGuide(db, args.bookId);
          const hls = listHighlights(db, args.bookId);
          const notes = listBookParaNotes(db, args.bookId);
          const vocab = listVocab(db, args.bookId);

          const lines: string[] = [
            `# ${meta.title} — 閱讀筆記`,
            meta.author ? `> 作者：${meta.author}` : '',
            '',
          ];
          if (guide) {
            lines.push('## 🗺️ 全書伴讀指南', '', guide, '');
          }
          lines.push('## 🖍️ 劃線與筆記', '');
          if (hls.length === 0) lines.push('_尚無劃線紀錄_', '');
          else {
            for (const h of hls) {
              lines.push(`### ${h.chapterTitle || `Chapter ${h.chapterIndex + 1}`}`, `> ${h.text}`, '');
              if (h.note) lines.push(`- **筆記**：${h.note}`, '');
            }
          }
          if (notes.length > 0) {
            lines.push('## 💬 段落討論註解', '');
            for (const n of notes) {
              const chTitle = meta.chapters[n.chapterIndex]?.title ?? `Chapter ${n.chapterIndex + 1}`;
              lines.push(`- **[${chTitle} · #${n.paraIndex}]** ${n.text}`);
            }
            lines.push('');
          }
          lines.push('## 📝 生字本', '');
          if (vocab.length === 0) lines.push('_尚無生字紀錄_', '');
          else {
            for (const v of vocab) {
              lines.push(`- **${v.word}**${v.meaning ? `：${v.meaning}` : ''} _(${v.chapterTitle})_`);
              if (v.context) lines.push(`  > ${v.context}`);
            }
            lines.push('');
          }

          const markdown = lines.join('\n');
          const slug = meta.title.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || meta.bookId;
          const fileName = `${slug}-reading-notes.md`;
          const outPath = path.join(config.exportDir, fileName);
          fs.writeFileSync(outPath, markdown, 'utf8');
          return {
            content: [{ type: 'text', text: `Exported notes to ${outPath}` }],
            structuredContent: { ok: true, outPath, fileName, markdown },
          };
        }
      }
    },
  );

  // 11. reader_dictionary (App-only)
  registerAppTool(
    server,
    'reader_dictionary',
    {
      title: 'Reader Dictionary & Pronunciation',
      description: 'App-only English-English dictionary lookup and local priority UK/US pronunciation synthesis.',
      inputSchema: {
        action: z.enum(['lookup', 'pronounce']),
        word: z.string().min(1),
        accent: z.enum(['uk', 'us']).optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      if (args.action === 'lookup') {
        const res = await dictionary.lookup(args.word);
        return {
          content: [{ type: 'text', text: res.found ? `Definition for ${res.word}` : `Not found: ${args.word}` }],
          structuredContent: res as unknown as Record<string, unknown>,
        };
      }

      const accent = args.accent === 'uk' ? 'uk' : 'us';
      const voice = accent === 'uk' ? 'bm_george' : 'af_heart';
      if (!tts.isAvailable()) {
        return {
          content: [{ type: 'text', text: 'Local TTS unavailable; use browser speechSynthesis fallback.' }],
          structuredContent: { ok: false, fallbackBrowserSpeech: true, word: args.word, accent },
        };
      }
      const res = await tts.synthesize({
        text: args.word.trim(),
        engine: 'kokoro',
        voice,
        speed: 0.9,
        priority: true,
      });
      return {
        content: [{ type: 'text', text: `Pronounced ${args.word} (${accent})` }],
        structuredContent: res,
      };
    },
  );

  // 12. reader_tts (App-only)
  registerAppTool(
    server,
    'reader_tts',
    {
      title: 'Reader Local MLX Audiobook TTS',
      description: 'App-only local AI audiobook synthesis (Kokoro-82M / Qwen3-TTS) and runtime availability status.',
      inputSchema: {
        action: z.enum(['status', 'synthesize']),
        text: z.string().optional(),
        unitId: z.string().optional(),
        engine: z.enum(['kokoro', 'qwen3']).optional(),
        voice: z.string().optional(),
        speed: z.number().min(0.7).max(1.5).optional(),
        styleId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      if (args.action === 'status') {
        return {
          content: [{ type: 'text', text: `TTS available: ${tts.isAvailable()}` }],
          structuredContent: { ok: true, available: tts.isAvailable(), catalog: TTS_CATALOG },
        };
      }
      const res = await tts.synthesize({
        text: args.text ?? '',
        unitId: args.unitId,
        engine: (args.engine ?? 'kokoro') as TtsEngine,
        voice: args.voice,
        speed: args.speed,
        styleId: args.styleId,
      });
      return {
        content: [{ type: 'text', text: `Synthesized audio (${res.engine})` }],
        structuredContent: res,
      };
    },
  );

  // 13. reader_session (App-only)
  registerAppTool(
    server,
    'reader_session',
    {
      title: 'Reader Dedicated Companion Session',
      description: 'App-only dedicated per-book Antigravity conversation creation and session persistence.',
      inputSchema: {
        action: z.enum(['create', 'save']),
        bookId: z.string(),
        chapterIndex: z.number().int().min(0).optional(),
        translateChapter: z.boolean().optional(),
        sessionId: z.string().optional(),
        sessionTitle: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      if (args.action === 'save') {
        if (args.sessionId) {
          setBookSession(db, args.bookId, args.sessionId, args.sessionTitle);
        }
        return {
          content: [{ type: 'text', text: 'Saved session.' }],
          structuredContent: { ok: true },
        };
      }
      const res = await createDedicatedBookSession(db, {
        bookId: args.bookId,
        chapterIndex: args.chapterIndex,
        translateChapter: args.translateChapter,
      });
      return {
        content: [{ type: 'text', text: res.ok ? `Created session ${res.conversationId}` : 'Starter prompt ready' }],
        structuredContent: res,
      };
    },
  );
}
