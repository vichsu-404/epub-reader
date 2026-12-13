import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { computeBookId } from '../../core/identity/hash.ts';
import { parseEpub } from '../../core/ingest/epub.ts';
import { assembleUnits } from '../../core/ingest/units.ts';
import { extractCandidateWordSpans } from '../../core/vocab/word-levels.ts';
import type { WordRanks } from '../../core/vocab/word-levels.ts';
import {
  countBookParaNotes,
  findBookByFilePath,
  getBookCountsBatch,
  getBookCoverForShelf,
  getBookGuide,
  getBookMeta,
  getBookRow,
  getChapterFigures,
  getChapterFootnotes,
  getChapterHeader,
  getChapterMarks,
  getChapterTranslations,
  getChapterUnits,
  getLastBookId,
  getPreferences,
  getProgress,
  getWordMarks,
  ingestBookToDb,
  listBookshelves,
  listChapterParaNotes,
  listHighlights,
  listGlossaryTerms,
  listSeriesSummary,
  listVisibleBooks,
  listVocab,
  resolveLegacyBookId,
  saveCoverThumbnail,
  saveProgress,
  setBookBilingualMode,
  setLastBookId,
  touchBookOpened,
} from '../../db/queries.ts';
import { generateCoverThumbnail } from './thumbnails.ts';
import { TTS_CATALOG } from '../../shared/tts-catalog.ts';
import type {
  BookMeta,
  ChapterPayload,
  ChapterUnitDTO,
  FontStyle,
  TextAlign,
  TextIndent,
} from '../../shared/types.ts';

export async function ensureBookIngested(db: DatabaseSync, filePath: string): Promise<string> {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`EPUB file not found: ${absPath}`);
  }
  const stat = fs.statSync(absPath);
  const existing = findBookByFilePath(db, absPath);
  if (existing && existing.mtime_ms === Math.trunc(stat.mtimeMs) && existing.total_chapters > 0) {
    return existing.book_id;
  }

  const bytes = fs.readFileSync(absPath);
  const fallbackTitle = path.basename(absPath, '.epub');
  const parsed = await parseEpub(bytes, fallbackTitle);
  const bookId = await computeBookId(parsed.title, parsed.author);
  const assembled = await assembleUnits(bookId, parsed);

  ingestBookToDb(db, {
    bookId,
    filePath: absPath,
    mtimeMs: stat.mtimeMs,
    parsed,
    assembled,
  });

  if (parsed.cover) {
    const thumb = generateCoverThumbnail(parsed.cover.mediaType, parsed.cover.data);
    saveCoverThumbnail(db, bookId, thumb.mediaType, thumb.base64);
  }

  return bookId;
}

export async function resolveBookId(
  db: DatabaseSync,
  libraryDir: string,
  ref?: { bookId?: string; filePath?: string },
): Promise<string | null> {
  if (ref?.filePath) {
    if (fs.existsSync(path.resolve(ref.filePath))) {
      return ensureBookIngested(db, ref.filePath);
    }
    const existing = findBookByFilePath(db, ref.filePath);
    if (existing) return existing.book_id;
  }

  if (ref?.bookId) {
    const resolved = resolveLegacyBookId(db, ref.bookId);
    const row = getBookRow(db, resolved);
    if (row) return row.book_id;
  }

  const lastId = getLastBookId(db);
  if (lastId && getBookRow(db, lastId)) return lastId;

  const visible = listVisibleBooks(db);
  if (visible.length > 0) return visible[0]!.book_id;

  // Scan libraryDir for any un-ingested EPUBs
  if (fs.existsSync(libraryDir)) {
    for (const f of fs.readdirSync(libraryDir)) {
      if (f.toLowerCase().endsWith('.epub') && !f.startsWith('.tmp-')) {
        try {
          return await ensureBookIngested(db, path.join(libraryDir, f));
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

export function guessStartChapter(meta: BookMeta): number {
  const idx = meta.chapters.findIndex(
    (c, i) => i > 0 && i < 5 && /\b(introduction|preface|chapter\s*i\b|chapter\s*1\b)/i.test(c.title),
  );
  return idx >= 0 ? idx : 0;
}

export function buildChapterPayload(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
  ranks: WordRanks,
): ChapterPayload {
  const book = getBookRow(db, bookId);
  if (!book) throw new Error(`Book not found: ${bookId}`);
  const safeCh = Math.max(0, Math.min(chapterIndex, Math.max(0, book.total_chapters - 1)));
  const header = getChapterHeader(db, bookId, safeCh);
  const rawUnits = getChapterUnits(db, bookId, safeCh);
  const marksMap = getChapterMarks(db, bookId, safeCh);
  const transMap = getChapterTranslations(db, bookId, safeCh);
  const figures = getChapterFigures(db, bookId, safeCh);
  const footnotes = getChapterFootnotes(db, bookId, safeCh);
  const highlights = listHighlights(db, bookId, safeCh);
  const paraNotes = listChapterParaNotes(db, bookId, safeCh);
  const wordMarks = getWordMarks(db);

  const units: ChapterUnitDTO[] = rawUnits.map((u) => ({
    unitId: u.unit_id,
    paraIndex: u.para_index,
    seq: u.seq,
    kind: u.kind,
    text: u.text,
    presentation: {
      textAlign: (u.text_align as TextAlign | null) ?? null,
      textIndent: (u.text_indent as TextIndent | null) ?? null,
      fontStyle: (u.font_style as FontStyle | null) ?? null,
    },
    marks: marksMap.get(u.unit_id) ?? [],
    translation: transMap.get(u.unit_id) ?? null,
    wordSpans: ranks.size > 0 ? extractCandidateWordSpans(u.text, ranks) : [],
  }));

  const wordCount = header?.wordCount ?? units.reduce((acc, u) => acc + (u.text.match(/\S+/g)?.length ?? 0), 0);

  return {
    bookId,
    bookTitle: book.title,
    chapterIndex: safeCh,
    totalChapters: book.total_chapters,
    title: header?.title ?? `Chapter ${safeCh + 1}`,
    revision: header?.revision ?? 1,
    wordCount,
    estimatedMinutes: Math.max(1, Math.round(wordCount / 220)),
    units,
    figures,
    footnotes,
    highlights,
    paraNotes,
    wordMarks,
  };
}

export function buildOpenBookPayload(
  db: DatabaseSync,
  bookId: string,
  ranks: WordRanks,
  ttsAvailable: boolean,
  overrides: {
    chapterIndex?: number;
    paraIndex?: number;
    highlightText?: string;
    bilingualMode?: boolean;
  } = {},
) {
  const meta = getBookMeta(db, bookId, false);
  if (!meta) throw new Error(`Book metadata not found: ${bookId}`);

  const prog = getProgress(db, bookId);
  const targetChapter =
    typeof overrides.chapterIndex === 'number'
      ? Math.max(0, Math.min(overrides.chapterIndex, Math.max(0, meta.totalChapters - 1)))
      : prog.chapterIndex > 0
      ? Math.min(prog.chapterIndex, Math.max(0, meta.totalChapters - 1))
      : guessStartChapter(meta);

  if (typeof overrides.bilingualMode === 'boolean') {
    setBookBilingualMode(db, bookId, overrides.bilingualMode);
  }

  touchBookOpened(db, bookId);
  setLastBookId(db, bookId);
  saveProgress(db, bookId, { chapterIndex: targetChapter });

  const chapter = buildChapterPayload(db, bookId, targetChapter, ranks);
  const bookRow = getBookRow(db, bookId);
  const preferences = {
    ...getPreferences(db),
    bilingualMode: Boolean(bookRow?.bilingual_mode),
  };
  const highlights = listHighlights(db, bookId);
  const vocab = listVocab(db, bookId);
  const bookGuide = getBookGuide(db, bookId);
  const paragraphNotesCount = countBookParaNotes(db, bookId);
  const glossary = listGlossaryTerms(db, bookId);
  const allSeries = listSeriesSummary(db);
  const allShelves = listBookshelves(db);

  return {
    view: 'reader' as const,
    book: meta,
    chapterIndex: targetChapter,
    chapter,
    scrollRatio: typeof overrides.paraIndex === 'number' ? 0 : (prog.scrollMap[targetChapter] ?? 0),
    jumpTo:
      typeof overrides.paraIndex === 'number' || overrides.highlightText
        ? {
            paraIndex: overrides.paraIndex ?? null,
            highlightText: overrides.highlightText ?? null,
            ts: Date.now(),
          }
        : null,
    preferences,
    ttsCatalog: TTS_CATALOG,
    ttsAvailable,
    annotations: { highlights, vocab },
    glossary: glossary.terms,
    allSeries,
    allShelves,
    bookGuide,
    paragraphNotesCount,
  };
}

export function listLibraryCards(db: DatabaseSync, libraryDir: string) {
  const absLib = path.resolve(libraryDir);
  const books = listVisibleBooks(db);
  const stats = getBookCountsBatch(db);
  const items = [];
  for (const b of books) {
    const chapterIndex = stats.progressByBook.get(b.book_id) ?? 0;
    const progressPct =
      b.total_chapters > 1 ? Math.round((chapterIndex / (b.total_chapters - 1)) * 100) : 0;

    let coverDataUrl: string | null = null;
    const cov = getBookCoverForShelf(db, b.book_id);
    if (cov) {
      if (cov.hasThumb) {
        coverDataUrl = `data:${cov.mediaType};base64,${cov.dataBase64}`;
      } else {
        const thumb = generateCoverThumbnail(cov.mediaType, cov.dataBase64);
        saveCoverThumbnail(db, b.book_id, thumb.mediaType, thumb.base64);
        coverDataUrl = `data:${thumb.mediaType};base64,${thumb.base64}`;
      }
    }

    const seriesKey = (b.series_name ?? '').trim().toLowerCase();
    const glossaryCount =
      (seriesKey ? stats.glossaryByScope.get(`series:${seriesKey}`) ?? 0 : 0) +
      (stats.glossaryByScope.get(`book:${b.book_id.toLowerCase()}`) ?? 0);

    items.push({
      bookId: b.book_id,
      filePath: b.file_path,
      title: b.title,
      author: b.author,
      seriesName: b.series_name ?? '',
      seriesIndex: typeof b.series_index === 'number' ? b.series_index : null,
      shelf: b.shelf ?? '',
      hideFromContinue: Boolean(b.hide_from_continue),
      coverDataUrl,
      totalChapters: b.total_chapters,
      chapterIndex,
      chapterTitle: stats.chapterTitles.get(b.book_id) ?? '',
      progress: progressPct,
      translatedChapters: stats.translatedChapters.get(b.book_id) ?? 0,
      highlightsCount: stats.highlights.get(b.book_id) ?? 0,
      vocabCount: stats.vocab.get(b.book_id) ?? 0,
      notesCount: stats.notes.get(b.book_id) ?? 0,
      glossaryCount,
      hasGuide: stats.guides.has(b.book_id),
      sessionId: b.session_id,
      sessionTitle: b.session_title,
      isImported: path.resolve(b.file_path).startsWith(absLib + path.sep),
      lastOpenedAt: b.last_opened_at,
    });
  }
  return items;
}
