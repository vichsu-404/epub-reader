import type { DatabaseSync } from 'node:sqlite';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { formatReadingContext } from '../../core/ai/context.ts';
import type { WordRanks } from '../../core/vocab/word-levels.ts';
import {
  addParaNote,
  assignBookShelvesBatch,
  formatGlossaryPromptBlock,
  getBookGuide,
  getBookMeta,
  getBookRow,
  getChapterHeader,
  getChapterSummariesBefore,
  getChapterUnits,
  getPreferences,
  getProgress,
  listBookshelves,
  listGlossaryTerms,
  listSeriesSummary,
  saveBookGuide,
  saveChapterTranslations,
  upsertGlossaryTerms,
  upsertVocab,
} from '../../db/queries.ts';
import type { GlossaryCategory } from '../../shared/types.ts';
import { TTS_CATALOG } from '../../shared/tts-catalog.ts';
import type { ServerConfig } from '../config.ts';
import {
  buildOpenBookPayload,
  listLibraryCards,
  resolveBookId,
} from '../services/books.ts';
import type { TtsService } from '../services/tts.ts';

export const APP_URI = 'ui://epub-reader/app.html';

export interface ServerDeps {
  db: DatabaseSync;
  config: ServerConfig;
  ranks: WordRanks;
  tts: TtsService;
}

export function registerCompanionTools(server: McpServer, deps: ServerDeps): void {
  const { db, config, ranks, tts } = deps;

  // 1. open_epub_reader
  registerAppTool(
    server,
    'open_epub_reader',
    {
      title: 'Open EPUB Reader',
      description:
        'Open the interactive EPUB Reader studio in the side pane. Pass view="bookshelf" to open the personal library, or specify filePath/bookId and optional chapterIndex/paraIndex/bilingualMode.',
      inputSchema: {
        view: z.enum(['bookshelf', 'reader']).optional(),
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        chapterIndex: z.number().int().min(0).optional(),
        paraIndex: z.number().int().min(0).optional(),
        highlightText: z.string().optional(),
        bilingualMode: z.boolean().optional(),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'EPUB Reader', hideFloatingComposer: true },
            { type: 'global', title: 'EPUB Reader' },
          ],
        },
      },
    },
    async ({ view, filePath, bookId, chapterIndex, paraIndex, highlightText, bilingualMode }) => {
      if (view === 'bookshelf') {
        const items = listLibraryCards(db, config.libraryDir);
        const prefs = getPreferences(db);
        const allSeries = listSeriesSummary(db);
        const allShelves = listBookshelves(db);
        return {
          content: [{ type: 'text', text: `Opened EPUB bookshelf (${items.length} books).` }],
          structuredContent: {
            view: 'bookshelf',
            items,
            allSeries,
            allShelves,
            preferences: prefs,
            ttsCatalog: TTS_CATALOG,
            ttsAvailable: tts.isAvailable(),
          },
        };
      }

      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        const items = listLibraryCards(db, config.libraryDir);
        const prefs = getPreferences(db);
        const allSeries = listSeriesSummary(db);
        const allShelves = listBookshelves(db);
        return {
          content: [{ type: 'text', text: 'No EPUB book open yet. Showing bookshelf so the user can import or explore books.' }],
          structuredContent: {
            view: 'bookshelf',
            items,
            allSeries,
            allShelves,
            preferences: prefs,
            ttsCatalog: TTS_CATALOG,
            ttsAvailable: tts.isAvailable(),
          },
        };
      }

      const payload = buildOpenBookPayload(db, resolvedId, ranks, tts.isAvailable(), {
        chapterIndex,
        paraIndex,
        highlightText,
        bilingualMode,
      });
      return {
        content: [
          {
            type: 'text',
            text: `Opened "${payload.book.title}" at Chapter ${payload.chapterIndex + 1}/${payload.book.totalChapters}: ${payload.chapter.title}`,
          },
        ],
        structuredContent: payload,
      };
    },
  );

  // 2. get_chapter_text (unbounded pagination across all paragraphs)
  registerAppTool(
    server,
    'get_chapter_text',
    {
      title: 'Get Chapter Plain Text',
      description:
        'Read numbered plain text paragraphs ([paraIndex] text) for a chapter of an EPUB book. Paginates cleanly across chapters of any length using startPara and maxChars.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        chapterIndex: z.number().int().min(0).optional(),
        startPara: z.number().int().min(0).optional(),
        maxChars: z.number().int().min(1000).max(60000).optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, chapterIndex, startPara = 0, maxChars = 28000 }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'No EPUB book found.' }] };
      }
      const book = getBookRow(db, resolvedId)!;
      const prog = getProgress(db, resolvedId);
      const chIdx = Math.max(
        0,
        Math.min(typeof chapterIndex === 'number' ? chapterIndex : prog.chapterIndex, Math.max(0, book.total_chapters - 1)),
      );
      const header = getChapterHeader(db, resolvedId, chIdx);
      const allUnits = getChapterUnits(db, resolvedId, chIdx);
      const sliced = allUnits.filter((u) => u.para_index >= startPara);

      const lines: string[] = [];
      let charLen = 0;
      let truncated = false;
      let lastParaIncluded = startPara - 1;

      for (const u of sliced) {
        const line = `[${u.para_index}] ${u.text}`;
        if (charLen + line.length > maxChars && lines.length > 0) {
          truncated = true;
          break;
        }
        lines.push(line);
        charLen += line.length + 2;
        lastParaIncluded = u.para_index;
      }

      let text = lines.join('\n\n');
      if (truncated) {
        text += `\n\n[...truncated at paragraph ${lastParaIncluded}/${allUnits.length - 1}; call again with startPara=${lastParaIncluded + 1} for more...]`;
      }

      const glossary = listGlossaryTerms(db, resolvedId);
      const glossaryBlock = formatGlossaryPromptBlock(glossary.seriesName, glossary.terms);
      if (glossaryBlock) {
        text = `${glossaryBlock}\n\n---\n\n${text}`;
      }

      return {
        content: [{ type: 'text', text }],
        structuredContent: {
          bookId: resolvedId,
          filePath: book.file_path,
          bookTitle: book.title,
          seriesName: glossary.seriesName,
          glossaryCount: glossary.terms.length,
          chapterIndex: chIdx,
          totalChapters: book.total_chapters,
          title: header?.title ?? `Chapter ${chIdx + 1}`,
          totalParagraphs: allUnits.length,
          startPara,
          lastParaIncluded,
          truncated,
        },
      };
    },
  );

  // 3. get_reading_context (live visible range + anti-spoiler storySoFar < chapterIndex)
  registerAppTool(
    server,
    'get_reading_context',
    {
      title: 'Get Live Reading Context',
      description:
        'Inspect the exact paragraphs currently visible in the user\'s EPUB reader viewport, plus a spoiler-free recap of strictly prior chapters.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        padding: z.number().int().min(0).max(5).optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, padding = 1 }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'No active EPUB book found.' }] };
      }
      const book = getBookRow(db, resolvedId)!;
      const prog = getProgress(db, resolvedId);
      const chIdx = prog.chapterIndex;
      const header = getChapterHeader(db, resolvedId, chIdx);
      const allUnits = getChapterUnits(db, resolvedId, chIdx);

      const start = Math.max(0, prog.visibleRange.start - padding);
      const end = Math.min(allUnits.length - 1, prog.visibleRange.end + padding);
      const visible = allUnits
        .filter((u) => u.para_index >= start && u.para_index <= end)
        .map((u) => ({ paraIndex: u.para_index, unitId: u.unit_id, text: u.text }));

      const priorSummaries = getChapterSummariesBefore(db, resolvedId, chIdx);
      const { storySoFar, contextText } = formatReadingContext({
        bookTitle: book.title,
        author: book.author,
        chapterIndex: chIdx,
        totalChapters: book.total_chapters,
        chapterTitle: header?.title ?? `Chapter ${chIdx + 1}`,
        visibleUnits: visible,
        priorSummaries,
      });

      const glossary = listGlossaryTerms(db, resolvedId);
      const glossaryBlock = formatGlossaryPromptBlock(glossary.seriesName, glossary.terms);
      const fullContext = glossaryBlock ? `${glossaryBlock}\n\n${contextText}` : contextText;

      return {
        content: [{ type: 'text', text: fullContext }],
        structuredContent: {
          bookId: resolvedId,
          filePath: book.file_path,
          bookTitle: book.title,
          seriesName: glossary.seriesName,
          glossaryCount: glossary.terms.length,
          chapterIndex: chIdx,
          chapterTitle: header?.title ?? `Chapter ${chIdx + 1}`,
          visibleRange: prog.visibleRange,
          storySoFar,
          paragraphs: visible,
          hasBookGuide: Boolean(getBookGuide(db, resolvedId)),
        },
      };
    },
  );

  // 4. save_book_guide
  registerAppTool(
    server,
    'save_book_guide',
    {
      title: 'Save Book Companion Guide',
      description: 'Save a structured Markdown companion guide for the book into the Guide drawer tab.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        guideMarkdown: z.string().min(1),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, guideMarkdown }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
      }
      saveBookGuide(db, resolvedId, guideMarkdown);
      const meta = getBookMeta(db, resolvedId, false);
      return {
        content: [{ type: 'text', text: `Saved companion guide for "${meta?.title ?? resolvedId}".` }],
        structuredContent: { ok: true, bookId: resolvedId },
      };
    },
  );

  // 5. save_paragraph_note
  registerAppTool(
    server,
    'save_paragraph_note',
    {
      title: 'Pin Paragraph Note',
      description:
        'Pin an AI insight or discussion note directly onto a specific paragraph (shows a 💬 badge inline and increments chapter revision for live UI patching).',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        chapterIndex: z.number().int().min(0),
        paraIndex: z.number().int().min(0),
        noteText: z.string().min(1),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, chapterIndex, paraIndex, noteText }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
      }
      const units = getChapterUnits(db, resolvedId, chapterIndex);
      const target = units.find((u) => u.para_index === paraIndex);
      const { note, revision } = addParaNote(db, {
        bookId: resolvedId,
        unitId: target?.unit_id ?? null,
        chapterIndex,
        paraIndex,
        text: noteText,
      });
      return {
        content: [
          {
            type: 'text',
            text: `Pinned note onto chapter ${chapterIndex + 1}, paragraph [${paraIndex}].`,
          },
        ],
        structuredContent: { ok: true, bookId: resolvedId, note, revision },
      };
    },
  );

  // 6. save_chapter_translations
  registerAppTool(
    server,
    'save_chapter_translations',
    {
      title: 'Save Chapter Translations',
      description:
        'Persist paragraph-by-paragraph translations for a chapter. Prefer passing `items: [{ paraIndex: 0, text: "翻譯..." }, ...]` (or `unitId` instead of `paraIndex`). Also accepts `translationsJson` (JSON string) or legacy `translations` map. Automatically bumps chapter revision so the open reader patches live without losing scroll or audio.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        chapterIndex: z.number().int().min(0),
        items: z
          .array(
            z.object({
              paraIndex: z.number().int().min(0).optional(),
              unitId: z.string().optional(),
              text: z.string(),
            }),
          )
          .optional()
          .describe('Recommended: array of { paraIndex, text } (or { unitId, text }) entries.'),
        translationsJson: z
          .string()
          .optional()
          .describe('Optional fallback: JSON-encoded object {"0": "翻譯..."} or array of items.'),
        translations: z
          .record(z.string(), z.string())
          .optional()
          .describe('Legacy map keyed by paraIndex or unitId (prefer `items`).'),
        lang: z.string().optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, chapterIndex, items, translationsJson, translations, lang = 'zh-TW' }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
      }

      const merged: Record<string, string> = {};

      if (translations && typeof translations === 'object') {
        for (const [k, v] of Object.entries(translations)) {
          if (typeof v === 'string' && v.trim()) merged[k] = v;
        }
      }

      if (typeof translationsJson === 'string' && translationsJson.trim()) {
        try {
          const parsed = JSON.parse(translationsJson) as unknown;
          if (Array.isArray(parsed)) {
            for (const row of parsed) {
              if (!row || typeof row !== 'object') continue;
              const r = row as { unitId?: unknown; paraIndex?: unknown; text?: unknown };
              const key =
                typeof r.unitId === 'string' && r.unitId
                  ? r.unitId
                  : typeof r.paraIndex === 'number'
                  ? String(r.paraIndex)
                  : '';
              if (key && typeof r.text === 'string' && r.text.trim()) {
                merged[key] = r.text;
              }
            }
          } else if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
              if (typeof v === 'string' && v.trim()) merged[k] = v;
            }
          }
        } catch {
          return {
            isError: true,
            content: [{ type: 'text', text: 'Invalid JSON in translationsJson.' }],
          };
        }
      }

      if (Array.isArray(items)) {
        for (const item of items) {
          const key =
            item.unitId && item.unitId.trim()
              ? item.unitId.trim()
              : typeof item.paraIndex === 'number'
              ? String(item.paraIndex)
              : '';
          if (key && item.text.trim()) {
            merged[key] = item.text;
          }
        }
      }

      if (Object.keys(merged).length === 0) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'No translation entries received. Pass `items: [{ paraIndex: 0, text: "..." }, ...]` (do not rely on an empty dynamic-key `translations` object).',
            },
          ],
        };
      }

      const res = saveChapterTranslations(db, resolvedId, chapterIndex, merged, lang);
      return {
        content: [
          {
            type: 'text',
            text: `Saved ${res.savedCount} paragraph translations for chapter ${chapterIndex + 1} (total translated: ${res.totalTranslated}, rev ${res.revision}).`,
          },
        ],
        structuredContent: { ok: true, bookId: resolvedId, chapterIndex, ...res },
      };
    },
  );

  // 7. save_vocab_meaning
  registerAppTool(
    server,
    'save_vocab_meaning',
    {
      title: 'Save Vocabulary Meaning',
      description: 'Save or enrich a word in the book\'s vocabulary notebook with contextual Chinese/English explanation.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        word: z.string().min(1),
        meaning: z.string().min(1),
        context: z.string().optional(),
        chapterIndex: z.number().int().min(0).optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, word, meaning, context, chapterIndex }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
      }
      const prog = getProgress(db, resolvedId);
      const chIdx = chapterIndex ?? prog.chapterIndex;
      const header = getChapterHeader(db, resolvedId, chIdx);
      const entry = upsertVocab(db, {
        bookId: resolvedId,
        word,
        meaning,
        context,
        chapterIndex: chIdx,
        chapterTitle: header?.title ?? '',
      });
      return {
        content: [{ type: 'text', text: `Saved vocabulary "${entry.word}": ${entry.meaning}` }],
        structuredContent: { ok: true, bookId: resolvedId, entry },
      };
    },
  );

  // 8. save_glossary_terms (Series / Book shared terminology for consistent translation)
  registerAppTool(
    server,
    'save_glossary_terms',
    {
      title: 'Save Series/Book Translation Glossary',
      description:
        'Persist canonical translations for characters, organizations, places, recurring terms, or style rules. Automatically shared across all books in the same series and injected into get_chapter_text and get_reading_context.',
      inputSchema: {
        filePath: z.string().optional(),
        bookId: z.string().optional(),
        seriesName: z
          .string()
          .optional()
          .describe('Optional series name override. Defaults to the book\'s assigned series (or book-scoped if standalone).'),
        scope: z.enum(['series', 'book']).optional(),
        items: z
          .array(
            z.object({
              source: z.string().min(1),
              target: z.string().min(1),
              category: z.enum(['person', 'place', 'term', 'style']).optional(),
              note: z.string().optional(),
            }),
          )
          .min(1),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ filePath, bookId, seriesName, scope, items }) => {
      const resolvedId = await resolveBookId(db, config.libraryDir, { bookId, filePath });
      if (!resolvedId) {
        return { isError: true, content: [{ type: 'text', text: 'Book not found.' }] };
      }
      const book = getBookRow(db, resolvedId)!;
      const effectiveSeries = (seriesName ?? book.series_name ?? '').trim();
      const scopeType: 'series' | 'book' =
        scope === 'book' ? 'book' : effectiveSeries ? 'series' : 'book';
      const scopeId = scopeType === 'series' ? effectiveSeries : resolvedId;

      const res = upsertGlossaryTerms(db, {
        scopeType,
        scopeId,
        items: items.map((i) => ({
          source: i.source,
          target: i.target,
          category: (i.category ?? 'term') as GlossaryCategory,
          note: i.note,
        })),
      });
      const updated = listGlossaryTerms(db, resolvedId);
      return {
        content: [
          {
            type: 'text',
            text: `Saved ${res.savedCount} glossary term(s) to ${scopeType} "${scopeId}" (total active terms: ${updated.terms.length}).`,
          },
        ],
        structuredContent: {
          ok: true,
          scopeType,
          scopeId,
          savedCount: res.savedCount,
          terms: updated.terms,
        },
      };
    },
  );

  // 9. organize_bookshelves (AI auto-categorize books into physical topic shelves)
  registerAppTool(
    server,
    'organize_bookshelves',
    {
      title: 'Organize Bookshelves',
      description:
        'Assign one or more EPUB books to physical topic bookshelves (1 book = 1 shelf, empty string moves to unsorted). Automatically creates new shelves as needed.',
      inputSchema: {
        items: z
          .array(
            z.object({
              bookId: z.string().min(1),
              shelf: z.string(),
            }),
          )
          .min(1),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async ({ items }) => {
      const res = assignBookShelvesBatch(db, items);
      return {
        content: [
          {
            type: 'text',
            text: `Updated shelves for ${res.updatedCount} book(s). Active shelves: ${res.shelves.join(', ') || '(none)'}.`,
          },
        ],
        structuredContent: {
          ok: true,
          updatedCount: res.updatedCount,
          allShelves: res.shelves,
          items: listLibraryCards(db, config.libraryDir),
          allSeries: listSeriesSummary(db),
        },
      };
    },
  );
}
