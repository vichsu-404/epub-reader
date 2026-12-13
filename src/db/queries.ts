import crypto from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { rematchUnits } from '../core/identity/rematch.ts';
import type { ExistingUnit } from '../core/identity/rematch.ts';
import type { AssembledBook, ParsedBook } from '../core/ingest/units.ts';
import { DEFAULT_PREFERENCES } from '../shared/types.ts';
import type {
  BookMeta,
  ChapterFigureDTO,
  ChapterFootnoteDTO,
  ChapterMeta,
  GlossaryCategory,
  GlossaryTermDTO,
  HighlightColor,
  HighlightDTO,
  ParaNoteDTO,
  Preferences,
  TranslationSummary,
  UnitKind,
  UnitMarkDTO,
  VocabDTO,
  WordMark,
} from '../shared/types.ts';

export interface BookRow {
  book_id: string;
  file_path: string;
  mtime_ms: number;
  title: string;
  author: string;
  series_name: string;
  series_index: number | null;
  shelf: string;
  hide_from_continue: number;
  bilingual_mode: number;
  total_chapters: number;
  hidden: number;
  session_id: string | null;
  session_title: string | null;
  last_opened_at: number;
  created_at: number;
}

export interface ProgressRow {
  book_id: string;
  chapter_index: number;
  scroll_map_json: string;
  visible_start: number;
  visible_end: number;
  updated_at: number;
}

export interface RawUnitRow {
  unit_id: string;
  book_id: string;
  chapter_index: number;
  para_index: number;
  seq: number;
  kind: UnitKind;
  text: string;
  text_align: string | null;
  text_indent: string | null;
  font_style: string | null;
}

export interface DictEntryRow {
  word: string;
  headword: string;
  phonetic: string;
  source: string;
  meanings_json: string;
  uk_audio_file: string | null;
  us_audio_file: string | null;
  fallback_audio_file: string | null;
  updated_at: number;
}

function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getKv(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setKv(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export function getPreferences(db: DatabaseSync): Preferences {
  const raw = getKv(db, 'preferences');
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      fontSize: Math.max(12, Math.min(28, Number(parsed.fontSize ?? DEFAULT_PREFERENCES.fontSize))),
      lineHeight: Math.max(1.3, Math.min(2.4, Number(parsed.lineHeight ?? DEFAULT_PREFERENCES.lineHeight))),
      wordLevelSize: Math.max(1000, Math.min(30000, Number(parsed.wordLevelSize ?? DEFAULT_PREFERENCES.wordLevelSize))),
      ttsSpeed: Math.max(0.7, Math.min(1.6, Number(parsed.ttsSpeed ?? DEFAULT_PREFERENCES.ttsSpeed))),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function updatePreferences(db: DatabaseSync, patch: Partial<Preferences>): Preferences {
  const next = { ...getPreferences(db), ...patch };
  setKv(db, 'preferences', JSON.stringify(next));
  return next;
}

export function getLastBookId(db: DatabaseSync): string | null {
  return getKv(db, 'last_book_id');
}

export function setLastBookId(db: DatabaseSync, bookId: string | null): void {
  if (!bookId) {
    db.prepare('DELETE FROM kv WHERE key = ?').run('last_book_id');
  } else {
    setKv(db, 'last_book_id', bookId);
  }
}

export function ingestBookToDb(
  db: DatabaseSync,
  params: {
    bookId: string;
    filePath: string;
    mtimeMs: number;
    parsed: ParsedBook;
    assembled: AssembledBook;
  },
): { orphanedCount: number; rematchedCount: number } {
  const { bookId, filePath, mtimeMs, parsed, assembled } = params;
  const absPath = path.resolve(filePath);
  const now = Date.now();

  return inTransaction(db, () => {
    const existingBook = db
      .prepare('SELECT book_id FROM books WHERE book_id = ?')
      .get(bookId) as { book_id: string } | undefined;

    if (!existingBook) {
      db.prepare(
        `INSERT INTO books (book_id, file_path, mtime_ms, title, author, series_name, series_index, total_chapters, hidden, last_opened_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        bookId,
        absPath,
        Math.trunc(mtimeMs),
        parsed.title,
        parsed.author ?? '',
        parsed.seriesName ?? '',
        parsed.seriesIndex ?? null,
        assembled.chapters.length,
        now,
        now,
      );
    } else {
      db.prepare(
        `UPDATE books SET file_path = ?, mtime_ms = ?, title = ?, author = ?,
           series_name = CASE WHEN series_name = '' THEN ? ELSE series_name END,
           series_index = COALESCE(series_index, ?),
           total_chapters = ?, hidden = 0
         WHERE book_id = ?`,
      ).run(
        absPath,
        Math.trunc(mtimeMs),
        parsed.title,
        parsed.author ?? '',
        parsed.seriesName ?? '',
        parsed.seriesIndex ?? null,
        assembled.chapters.length,
        bookId,
      );
    }

    if (parsed.cover) {
      db.prepare(
        `INSERT INTO covers (book_id, media_type, data_base64) VALUES (?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET media_type = excluded.media_type, data_base64 = excluded.data_base64`,
      ).run(bookId, parsed.cover.mediaType, parsed.cover.data);
    }

    // Rematch existing units if re-importing
    const existingUnits = db
      .prepare('SELECT unit_id, seq, text, is_orphaned FROM units WHERE book_id = ?')
      .all(bookId) as unknown as ExistingUnit[];

    const rematch = rematchUnits(assembled.units, existingUnits);

    // Count words per chapter
    const wordsByChapter = new Map<number, number>();
    for (const u of rematch.units) {
      const words = u.text.match(/\S+/g)?.length ?? 0;
      wordsByChapter.set(u.chapterIndex, (wordsByChapter.get(u.chapterIndex) ?? 0) + words);
    }

    // Preserve chapter revisions if chapters already exist
    const existingRevs = new Map<number, number>();
    for (const row of db
      .prepare('SELECT chapter_index, revision FROM chapters WHERE book_id = ?')
      .all(bookId) as Array<{ chapter_index: number; revision: number }>) {
      existingRevs.set(row.chapter_index, row.revision);
    }

    db.prepare('DELETE FROM chapters WHERE book_id = ?').run(bookId);
    const insCh = db.prepare(
      'INSERT INTO chapters (book_id, chapter_index, title, word_count, revision) VALUES (?, ?, ?, ?, ?)',
    );
    for (const ch of assembled.chapters) {
      insCh.run(
        bookId,
        ch.chapterIndex,
        ch.title,
        wordsByChapter.get(ch.chapterIndex) ?? 0,
        existingRevs.get(ch.chapterIndex) ?? 1,
      );
    }

    // Mark orphaned units instead of deleting them (preserves foreign keys)
    const markOrphan = db.prepare('UPDATE units SET is_orphaned = 1 WHERE unit_id = ?');
    for (const orphanId of rematch.orphanedUnitIds) {
      markOrphan.run(orphanId);
    }

    const upsertUnit = db.prepare(
      `INSERT INTO units (unit_id, book_id, chapter_index, para_index, seq, kind, text, text_align, text_indent, font_style, matched_from_unit_id, is_orphaned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(unit_id) DO UPDATE SET
         chapter_index = excluded.chapter_index,
         para_index = excluded.para_index,
         seq = excluded.seq,
         kind = excluded.kind,
         text = excluded.text,
         text_align = excluded.text_align,
         text_indent = excluded.text_indent,
         font_style = excluded.font_style,
         matched_from_unit_id = COALESCE(excluded.matched_from_unit_id, units.matched_from_unit_id),
         is_orphaned = 0`,
    );

    let rematchedCount = 0;
    for (const u of rematch.units) {
      upsertUnit.run(
        u.unitId,
        bookId,
        u.chapterIndex,
        u.paraIndex,
        u.seq,
        u.kind,
        u.text,
        u.presentation.textAlign,
        u.presentation.textIndent,
        u.presentation.fontStyle,
        u.matchedFromUnitId ?? null,
      );
      if (u.matchedFromUnitId) {
        rematchedCount += 1;
        // Carry forward highlights, para_notes, vocab, and translations onto the matched successor unit
        db.prepare('UPDATE highlights SET unit_id = ?, chapter_index = ?, para_index = ? WHERE book_id = ? AND unit_id = ?')
          .run(u.unitId, u.chapterIndex, u.paraIndex, bookId, u.matchedFromUnitId);
        db.prepare('UPDATE para_notes SET unit_id = ?, chapter_index = ?, para_index = ? WHERE book_id = ? AND unit_id = ?')
          .run(u.unitId, u.chapterIndex, u.paraIndex, bookId, u.matchedFromUnitId);
        db.prepare('UPDATE vocab SET unit_id = ?, chapter_index = ? WHERE book_id = ? AND unit_id = ?')
          .run(u.unitId, u.chapterIndex, bookId, u.matchedFromUnitId);
        db.prepare('UPDATE OR IGNORE translations SET unit_id = ?, chapter_index = ?, para_index = ? WHERE book_id = ? AND unit_id = ?')
          .run(u.unitId, u.chapterIndex, u.paraIndex, bookId, u.matchedFromUnitId);
      }
    }

    // Replace unit_marks, figures, footnotes cleanly
    db.prepare('DELETE FROM unit_marks WHERE book_id = ?').run(bookId);
    const insMark = db.prepare(
      'INSERT INTO unit_marks (book_id, unit_id, offset, label, footnote_unit_id) VALUES (?, ?, ?, ?, ?)',
    );
    for (const m of assembled.marks) {
      insMark.run(bookId, m.unitId, m.offset, m.label, m.footnoteUnitId);
    }

    db.prepare('DELETE FROM figures WHERE book_id = ?').run(bookId);
    const insFig = db.prepare(
      'INSERT OR REPLACE INTO figures (unit_id, book_id, chapter_index, seq, src, alt, media_type, data_base64) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const f of assembled.figures) {
      const img = parsed.images.get(f.src);
      if (!img) continue;
      insFig.run(f.unitId, bookId, f.chapterIndex, f.seq, f.src, f.alt, img.mediaType, img.data);
    }

    db.prepare('DELETE FROM footnotes WHERE book_id = ?').run(bookId);
    const insFn = db.prepare(
      'INSERT OR REPLACE INTO footnotes (unit_id, book_id, chapter_index, seq, label, text) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const fn of assembled.footnotes) {
      insFn.run(fn.unitId, bookId, fn.chapterIndex, fn.seq, fn.label, fn.text);
    }

    return { orphanedCount: rematch.orphanedUnitIds.length, rematchedCount };
  });
}

export function getBookRow(db: DatabaseSync, bookId: string): BookRow | null {
  const row = db.prepare('SELECT * FROM books WHERE book_id = ?').get(bookId) as BookRow | undefined;
  return row ?? null;
}

export function findBookByFilePath(db: DatabaseSync, filePath: string): BookRow | null {
  const abs = path.resolve(filePath);
  const row = db.prepare('SELECT * FROM books WHERE file_path = ?').get(abs) as BookRow | undefined;
  return row ?? null;
}

export function resolveLegacyBookId(db: DatabaseSync, legacyOrBookId: string): string {
  const mapped = db
    .prepare('SELECT book_id FROM legacy_book_map WHERE legacy_id = ?')
    .get(legacyOrBookId) as { book_id: string } | undefined;
  return mapped ? mapped.book_id : legacyOrBookId;
}

export function getBookMeta(db: DatabaseSync, bookId: string, includeCover = false): BookMeta | null {
  const book = getBookRow(db, bookId);
  if (!book) return null;

  const chapters = db
    .prepare('SELECT chapter_index AS chapterIndex, title FROM chapters WHERE book_id = ? ORDER BY chapter_index ASC')
    .all(bookId) as unknown as ChapterMeta[];

  let coverDataUrl: string | null | undefined;
  if (includeCover) {
    const cov = db
      .prepare('SELECT media_type, data_base64 FROM covers WHERE book_id = ?')
      .get(bookId) as { media_type: string; data_base64: string } | undefined;
    coverDataUrl = cov ? `data:${cov.media_type};base64,${cov.data_base64}` : null;
  }

  return {
    bookId: book.book_id,
    filePath: book.file_path,
    title: book.title,
    author: book.author,
    seriesName: book.series_name ?? '',
    seriesIndex: typeof book.series_index === 'number' ? book.series_index : null,
    shelf: book.shelf ?? '',
    ...(includeCover ? { coverDataUrl } : {}),
    totalChapters: chapters.length,
    chapters,
    translationSummary: getBookTranslationSummary(db, bookId, chapters.length),
    sessionId: book.session_id,
    sessionTitle: book.session_title,
  };
}

export function touchBookOpened(db: DatabaseSync, bookId: string): void {
  db.prepare(
    'UPDATE books SET last_opened_at = ?, hidden = 0, hide_from_continue = 0 WHERE book_id = ?',
  ).run(Date.now(), bookId);
}

export function setBookHideFromContinue(db: DatabaseSync, bookId: string, hide: boolean): void {
  db.prepare('UPDATE books SET hide_from_continue = ? WHERE book_id = ?').run(hide ? 1 : 0, bookId);
}

export function setBookBilingualMode(db: DatabaseSync, bookId: string, enabled: boolean): void {
  db.prepare('UPDATE books SET bilingual_mode = ? WHERE book_id = ?').run(enabled ? 1 : 0, bookId);
}

export function saveCoverThumbnail(
  db: DatabaseSync,
  bookId: string,
  mediaType: string,
  base64: string,
): void {
  db.prepare(
    'UPDATE covers SET thumb_media_type = ?, thumb_base64 = ? WHERE book_id = ?',
  ).run(mediaType, base64, bookId);
}

export function getBookCoverForShelf(
  db: DatabaseSync,
  bookId: string,
): {
  mediaType: string;
  dataBase64: string;
  hasThumb: boolean;
} | null {
  const row = db
    .prepare(
      'SELECT media_type, data_base64, thumb_media_type, thumb_base64 FROM covers WHERE book_id = ?',
    )
    .get(bookId) as
    | {
        media_type: string;
        data_base64: string;
        thumb_media_type: string | null;
        thumb_base64: string | null;
      }
    | undefined;
  if (!row) return null;
  if (row.thumb_base64 && row.thumb_media_type) {
    return {
      mediaType: row.thumb_media_type,
      dataBase64: row.thumb_base64,
      hasThumb: true,
    };
  }
  return {
    mediaType: row.media_type,
    dataBase64: row.data_base64,
    hasThumb: false,
  };
}

export function setBookHidden(db: DatabaseSync, bookId: string, hidden: boolean): void {
  db.prepare('UPDATE books SET hidden = ? WHERE book_id = ?').run(hidden ? 1 : 0, bookId);
}

export function setBookSession(
  db: DatabaseSync,
  bookId: string,
  sessionId: string,
  sessionTitle?: string,
): void {
  db.prepare(
    'UPDATE books SET session_id = ?, session_title = COALESCE(?, session_title) WHERE book_id = ?',
  ).run(sessionId, sessionTitle ?? null, bookId);
}

export function listVisibleBooks(db: DatabaseSync): BookRow[] {
  return db
    .prepare('SELECT * FROM books WHERE hidden = 0 ORDER BY last_opened_at DESC, created_at DESC')
    .all() as unknown as BookRow[];
}

export function getProgress(db: DatabaseSync, bookId: string): {
  chapterIndex: number;
  scrollMap: Record<number, number>;
  visibleRange: { start: number; end: number };
} {
  const row = db.prepare('SELECT * FROM progress WHERE book_id = ?').get(bookId) as
    | ProgressRow
    | undefined;
  if (!row) {
    return { chapterIndex: 0, scrollMap: {}, visibleRange: { start: 0, end: 6 } };
  }
  let scrollMap: Record<number, number> = {};
  try {
    scrollMap = JSON.parse(row.scroll_map_json);
  } catch {
    scrollMap = {};
  }
  return {
    chapterIndex: row.chapter_index,
    scrollMap,
    visibleRange: { start: row.visible_start, end: row.visible_end },
  };
}

export function saveProgress(
  db: DatabaseSync,
  bookId: string,
  patch: {
    chapterIndex?: number;
    scrollRatio?: number;
    visibleStart?: number;
    visibleEnd?: number;
  },
): void {
  const cur = getProgress(db, bookId);
  const chIdx = typeof patch.chapterIndex === 'number' ? patch.chapterIndex : cur.chapterIndex;
  const scrollMap = { ...cur.scrollMap };
  if (typeof patch.scrollRatio === 'number') {
    scrollMap[chIdx] = Math.max(0, Math.min(1, patch.scrollRatio));
  }
  const vStart = typeof patch.visibleStart === 'number' ? patch.visibleStart : cur.visibleRange.start;
  const vEnd = typeof patch.visibleEnd === 'number' ? patch.visibleEnd : cur.visibleRange.end;

  db.prepare(
    `INSERT INTO progress (book_id, chapter_index, scroll_map_json, visible_start, visible_end, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(book_id) DO UPDATE SET
       chapter_index = excluded.chapter_index,
       scroll_map_json = excluded.scroll_map_json,
       visible_start = excluded.visible_start,
       visible_end = excluded.visible_end,
       updated_at = excluded.updated_at`,
  ).run(bookId, chIdx, JSON.stringify(scrollMap), vStart, vEnd, Date.now());
}

export function getChapterHeader(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): { title: string; wordCount: number; revision: number } | null {
  const row = db
    .prepare('SELECT title, word_count AS wordCount, revision FROM chapters WHERE book_id = ? AND chapter_index = ?')
    .get(bookId, chapterIndex) as { title: string; wordCount: number; revision: number } | undefined;
  return row ?? null;
}

export function bumpChapterRevision(db: DatabaseSync, bookId: string, chapterIndex: number): number {
  db.prepare(
    'UPDATE chapters SET revision = revision + 1 WHERE book_id = ? AND chapter_index = ?',
  ).run(bookId, chapterIndex);
  return getChapterHeader(db, bookId, chapterIndex)?.revision ?? 1;
}

export function getChapterUnits(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): RawUnitRow[] {
  return db
    .prepare(
      `SELECT unit_id, book_id, chapter_index, para_index, seq, kind, text, text_align, text_indent, font_style
       FROM units
       WHERE book_id = ? AND chapter_index = ? AND is_orphaned = 0
       ORDER BY seq ASC`,
    )
    .all(bookId, chapterIndex) as unknown as RawUnitRow[];
}

export function getChapterMarks(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): Map<string, UnitMarkDTO[]> {
  const rows = db
    .prepare(
      `SELECT m.unit_id, m.offset, m.label, m.footnote_unit_id
       FROM unit_marks m
       JOIN units u ON u.unit_id = m.unit_id
       WHERE m.book_id = ? AND u.chapter_index = ? AND u.is_orphaned = 0
       ORDER BY m.offset ASC`,
    )
    .all(bookId, chapterIndex) as Array<{
    unit_id: string;
    offset: number;
    label: string;
    footnote_unit_id: string | null;
  }>;
  const map = new Map<string, UnitMarkDTO[]>();
  for (const r of rows) {
    const arr = map.get(r.unit_id) ?? [];
    arr.push({ offset: r.offset, label: r.label, footnoteUnitId: r.footnote_unit_id });
    map.set(r.unit_id, arr);
  }
  return map;
}

export function getChapterFigures(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): ChapterFigureDTO[] {
  const rows = db
    .prepare(
      `SELECT unit_id, seq, alt, media_type, data_base64
       FROM figures
       WHERE book_id = ? AND chapter_index = ?
       ORDER BY seq ASC`,
    )
    .all(bookId, chapterIndex) as Array<{
    unit_id: string;
    seq: number;
    alt: string | null;
    media_type: string;
    data_base64: string;
  }>;
  return rows.map((r) => ({
    unitId: r.unit_id,
    seq: r.seq,
    alt: r.alt,
    dataUrl: `data:${r.media_type};base64,${r.data_base64}`,
  }));
}

export function getChapterFootnotes(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): ChapterFootnoteDTO[] {
  return db
    .prepare(
      `SELECT unit_id AS unitId, seq, label, text
       FROM footnotes
       WHERE book_id = ? AND chapter_index = ?
       ORDER BY seq ASC`,
    )
    .all(bookId, chapterIndex) as unknown as ChapterFootnoteDTO[];
}

export function getChapterTranslations(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
  lang = 'zh-TW',
): Map<string, string> {
  const rows = db
    .prepare(
      'SELECT unit_id, text FROM translations WHERE book_id = ? AND chapter_index = ? AND lang = ?',
    )
    .all(bookId, chapterIndex, lang) as Array<{ unit_id: string; text: string }>;
  return new Map(rows.map((r) => [r.unit_id, r.text]));
}

export function saveChapterTranslations(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
  entries: Record<string, string>,
  lang = 'zh-TW',
): { savedCount: number; totalTranslated: number; revision: number } {
  const units = getChapterUnits(db, bookId, chapterIndex);
  const byPara = new Map(units.map((u) => [String(u.para_index), u]));
  const byUnit = new Map(units.map((u) => [u.unit_id, u]));
  const now = Date.now();

  return inTransaction(db, () => {
    const stmt = db.prepare(
      `INSERT INTO translations (book_id, unit_id, chapter_index, para_index, lang, text, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(book_id, unit_id, lang) DO UPDATE SET
         text = excluded.text,
         para_index = excluded.para_index,
         updated_at = excluded.updated_at`,
    );

    let savedCount = 0;
    for (const [key, rawText] of Object.entries(entries)) {
      const text = String(rawText ?? '').trim();
      if (!text) continue;
      const unit = byUnit.get(key) ?? byPara.get(key);
      if (!unit) continue;
      stmt.run(bookId, unit.unit_id, chapterIndex, unit.para_index, lang, text, now);
      savedCount += 1;
    }

    const revision = bumpChapterRevision(db, bookId, chapterIndex);
    const totalRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM translations WHERE book_id = ? AND chapter_index = ? AND lang = ?')
      .get(bookId, chapterIndex, lang) as { cnt: number };

    return { savedCount, totalTranslated: totalRow.cnt, revision };
  });
}

export function getBookTranslationSummary(
  db: DatabaseSync,
  bookId: string,
  totalChapters: number,
  lang = 'zh-TW',
): TranslationSummary {
  const rows = db
    .prepare(
      'SELECT chapter_index, COUNT(*) AS cnt FROM translations WHERE book_id = ? AND lang = ? GROUP BY chapter_index',
    )
    .all(bookId, lang) as Array<{ chapter_index: number; cnt: number }>;

  const byChapter: Record<number, number> = {};
  let translatedChapters = 0;
  for (const r of rows) {
    if (r.cnt > 0) {
      byChapter[r.chapter_index] = r.cnt;
      translatedChapters += 1;
    }
  }
  return { translatedChapters, totalChapters, byChapter };
}

export function listHighlights(db: DatabaseSync, bookId: string, chapterIndex?: number): HighlightDTO[] {
  const sql =
    typeof chapterIndex === 'number'
      ? `SELECT id, book_id AS bookId, COALESCE(unit_id, '') AS unitId, chapter_index AS chapterIndex,
           chapter_title AS chapterTitle, para_index AS paraIndex, start_offset AS startOffset,
           end_offset AS endOffset, text, color, note, created_at AS createdAt
         FROM highlights WHERE book_id = ? AND chapter_index = ? ORDER BY created_at ASC`
      : `SELECT id, book_id AS bookId, COALESCE(unit_id, '') AS unitId, chapter_index AS chapterIndex,
           chapter_title AS chapterTitle, para_index AS paraIndex, start_offset AS startOffset,
           end_offset AS endOffset, text, color, note, created_at AS createdAt
         FROM highlights WHERE book_id = ? ORDER BY chapter_index ASC, para_index ASC, start_offset ASC`;
  return (
    typeof chapterIndex === 'number'
      ? db.prepare(sql).all(bookId, chapterIndex)
      : db.prepare(sql).all(bookId)
  ) as unknown as HighlightDTO[];
}

export function addHighlight(
  db: DatabaseSync,
  params: {
    id?: string;
    bookId: string;
    unitId: string | null;
    chapterIndex: number;
    chapterTitle: string;
    paraIndex: number;
    startOffset: number;
    endOffset: number;
    text: string;
    color?: HighlightColor;
    note?: string;
    createdAt?: number;
  },
): HighlightDTO {
  const id = params.id ?? `hl-${crypto.randomBytes(5).toString('hex')}`;
  const createdAt = params.createdAt ?? Date.now();
  const color: HighlightColor = params.color ?? 'yellow';
  const note = params.note ?? '';
  db.prepare(
    `INSERT OR REPLACE INTO highlights (id, book_id, unit_id, chapter_index, chapter_title, para_index, start_offset, end_offset, text, color, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.bookId,
    params.unitId,
    params.chapterIndex,
    params.chapterTitle,
    params.paraIndex,
    params.startOffset,
    params.endOffset,
    params.text,
    color,
    note,
    createdAt,
  );
  return {
    id,
    bookId: params.bookId,
    unitId: params.unitId ?? '',
    chapterIndex: params.chapterIndex,
    chapterTitle: params.chapterTitle,
    paraIndex: params.paraIndex,
    startOffset: params.startOffset,
    endOffset: params.endOffset,
    text: params.text,
    color,
    note,
    createdAt,
  };
}

export function updateHighlight(
  db: DatabaseSync,
  id: string,
  patch: { color?: HighlightColor; note?: string },
): void {
  if (patch.color !== undefined) {
    db.prepare('UPDATE highlights SET color = ? WHERE id = ?').run(patch.color, id);
  }
  if (patch.note !== undefined) {
    db.prepare('UPDATE highlights SET note = ? WHERE id = ?').run(patch.note, id);
  }
}

export function deleteHighlight(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM highlights WHERE id = ?').run(id);
}

export function listChapterParaNotes(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): Record<string, ParaNoteDTO[]> {
  const rows = db
    .prepare(
      `SELECT id, book_id AS bookId, COALESCE(unit_id, '') AS unitId, chapter_index AS chapterIndex,
         para_index AS paraIndex, text, created_at AS createdAt
       FROM para_notes WHERE book_id = ? AND chapter_index = ? ORDER BY created_at ASC`,
    )
    .all(bookId, chapterIndex) as unknown as ParaNoteDTO[];

  const map: Record<string, ParaNoteDTO[]> = {};
  for (const r of rows) {
    const key = r.unitId || String(r.paraIndex);
    (map[key] ??= []).push(r);
  }
  return map;
}

export function listBookParaNotes(db: DatabaseSync, bookId: string): ParaNoteDTO[] {
  return db
    .prepare(
      `SELECT id, book_id AS bookId, COALESCE(unit_id, '') AS unitId, chapter_index AS chapterIndex,
         para_index AS paraIndex, text, created_at AS createdAt
       FROM para_notes WHERE book_id = ? ORDER BY chapter_index ASC, para_index ASC, created_at ASC`,
    )
    .all(bookId) as unknown as ParaNoteDTO[];
}

export function countBookParaNotes(db: DatabaseSync, bookId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM para_notes WHERE book_id = ?')
    .get(bookId) as { cnt: number };
  return row.cnt;
}

export function addParaNote(
  db: DatabaseSync,
  params: {
    id?: string;
    bookId: string;
    unitId: string | null;
    chapterIndex: number;
    paraIndex: number;
    text: string;
    createdAt?: number;
  },
): { note: ParaNoteDTO; revision: number } {
  const id = params.id ?? `pn-${crypto.randomBytes(5).toString('hex')}`;
  const createdAt = params.createdAt ?? Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO para_notes (id, book_id, unit_id, chapter_index, para_index, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, params.bookId, params.unitId, params.chapterIndex, params.paraIndex, params.text.trim(), createdAt);
  const revision = bumpChapterRevision(db, params.bookId, params.chapterIndex);
  return {
    note: {
      id,
      bookId: params.bookId,
      unitId: params.unitId ?? '',
      chapterIndex: params.chapterIndex,
      paraIndex: params.paraIndex,
      text: params.text.trim(),
      createdAt,
    },
    revision,
  };
}

export function deleteParaNote(db: DatabaseSync, bookId: string, chapterIndex: number, noteId: string): number {
  db.prepare('DELETE FROM para_notes WHERE id = ? AND book_id = ?').run(noteId, bookId);
  return bumpChapterRevision(db, bookId, chapterIndex);
}

export function listVocab(db: DatabaseSync, bookId: string): VocabDTO[] {
  return db
    .prepare(
      `SELECT id, book_id AS bookId, word, lemma, meaning, context,
         chapter_index AS chapterIndex, chapter_title AS chapterTitle,
         unit_id AS unitId, created_at AS createdAt
       FROM vocab WHERE book_id = ? ORDER BY created_at DESC`,
    )
    .all(bookId) as unknown as VocabDTO[];
}

export function upsertVocab(
  db: DatabaseSync,
  params: {
    id?: string;
    bookId: string;
    word: string;
    lemma?: string;
    meaning?: string;
    context?: string;
    chapterIndex?: number;
    chapterTitle?: string;
    unitId?: string | null;
    createdAt?: number;
  },
): VocabDTO {
  const cleanWord = params.word.trim();
  const lemma = (params.lemma ?? cleanWord).toLowerCase().trim();
  const existing = db
    .prepare('SELECT id, meaning, context, chapter_index, chapter_title, unit_id, created_at FROM vocab WHERE book_id = ? AND LOWER(word) = LOWER(?)')
    .get(params.bookId, cleanWord) as
    | {
        id: string;
        meaning: string;
        context: string;
        chapter_index: number;
        chapter_title: string;
        unit_id: string | null;
        created_at: number;
      }
    | undefined;

  if (existing) {
    const meaning = params.meaning?.trim() || existing.meaning;
    const context = params.context?.trim() || existing.context;
    db.prepare('UPDATE vocab SET meaning = ?, context = ?, lemma = ? WHERE id = ?').run(
      meaning,
      context,
      lemma,
      existing.id,
    );
    return {
      id: existing.id,
      bookId: params.bookId,
      word: cleanWord,
      lemma,
      meaning,
      context,
      chapterIndex: existing.chapter_index,
      chapterTitle: existing.chapter_title,
      unitId: existing.unit_id,
      createdAt: existing.created_at,
    };
  }

  const id = params.id ?? `v-${crypto.randomBytes(5).toString('hex')}`;
  const createdAt = params.createdAt ?? Date.now();
  db.prepare(
    `INSERT INTO vocab (id, book_id, unit_id, word, lemma, meaning, context, chapter_index, chapter_title, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.bookId,
    params.unitId ?? null,
    cleanWord,
    lemma,
    (params.meaning ?? '').trim(),
    (params.context ?? '').trim(),
    params.chapterIndex ?? 0,
    params.chapterTitle ?? '',
    createdAt,
  );
  // Also mark lemma as 'learning'
  setWordMark(db, lemma, 'learning');
  return {
    id,
    bookId: params.bookId,
    word: cleanWord,
    lemma,
    meaning: (params.meaning ?? '').trim(),
    context: (params.context ?? '').trim(),
    chapterIndex: params.chapterIndex ?? 0,
    chapterTitle: params.chapterTitle ?? '',
    unitId: params.unitId ?? null,
    createdAt,
  };
}

export function deleteVocab(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM vocab WHERE id = ?').run(id);
}

export function getWordMarks(db: DatabaseSync): Record<string, WordMark> {
  const rows = db.prepare('SELECT lemma, mark FROM word_states').all() as Array<{
    lemma: string;
    mark: WordMark;
  }>;
  const out: Record<string, WordMark> = {};
  for (const r of rows) out[r.lemma] = r.mark;
  return out;
}

export function setWordMark(db: DatabaseSync, lemma: string, mark: WordMark | null): void {
  const clean = lemma.toLowerCase().trim();
  if (!clean) return;
  if (mark === null) {
    db.prepare('DELETE FROM word_states WHERE lemma = ?').run(clean);
  } else {
    db.prepare(
      `INSERT INTO word_states (lemma, mark, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(lemma) DO UPDATE SET mark = excluded.mark, updated_at = excluded.updated_at`,
    ).run(clean, mark, Date.now());
  }
}

export function getBookGuide(db: DatabaseSync, bookId: string): string {
  const row = db.prepare('SELECT markdown FROM guides WHERE book_id = ?').get(bookId) as
    | { markdown: string }
    | undefined;
  return row ? row.markdown : '';
}

export function saveBookGuide(db: DatabaseSync, bookId: string, markdown: string): void {
  db.prepare(
    `INSERT INTO guides (book_id, markdown, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(book_id) DO UPDATE SET markdown = excluded.markdown, updated_at = excluded.updated_at`,
  ).run(bookId, markdown, Date.now());
}

export function getChapterSummariesBefore(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
): Array<{ chapterIndex: number; chapterTitle: string; summary: string }> {
  return db
    .prepare(
      `SELECT s.chapter_index AS chapterIndex, COALESCE(c.title, 'Chapter ' || (s.chapter_index + 1)) AS chapterTitle, s.summary
       FROM chapter_summaries s
       LEFT JOIN chapters c ON c.book_id = s.book_id AND c.chapter_index = s.chapter_index
       WHERE s.book_id = ? AND s.chapter_index < ?
       ORDER BY s.chapter_index ASC`,
    )
    .all(bookId, chapterIndex) as Array<{
    chapterIndex: number;
    chapterTitle: string;
    summary: string;
  }>;
}

export function saveChapterSummary(
  db: DatabaseSync,
  bookId: string,
  chapterIndex: number,
  summary: string,
): void {
  db.prepare(
    `INSERT INTO chapter_summaries (book_id, chapter_index, summary, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(book_id, chapter_index) DO UPDATE SET summary = excluded.summary, updated_at = excluded.updated_at`,
  ).run(bookId, chapterIndex, summary.trim(), Date.now());
}

export function searchBookUnits(
  db: DatabaseSync,
  bookId: string,
  query: string,
  maxResults = 40,
): Array<{ chapterIndex: number; chapterTitle: string; paraIndex: number; unitId: string; snippet: string }> {
  const q = query.trim();
  if (!q) return [];
  const escaped = q.replace(/[%_\\]/g, '\\$&');
  const rows = db
    .prepare(
      `SELECT u.chapter_index AS chapterIndex, COALESCE(c.title, '') AS chapterTitle,
         u.para_index AS paraIndex, u.unit_id AS unitId, u.text
       FROM units u
       LEFT JOIN chapters c ON c.book_id = u.book_id AND c.chapter_index = u.chapter_index
       WHERE u.book_id = ? AND u.is_orphaned = 0 AND u.text LIKE ? ESCAPE '\\'
       ORDER BY u.seq ASC
       LIMIT ?`,
    )
    .all(bookId, `%${escaped}%`, maxResults) as Array<{
    chapterIndex: number;
    chapterTitle: string;
    paraIndex: number;
    unitId: string;
    text: string;
  }>;

  const qLower = q.toLowerCase();
  return rows.map((r) => {
    const pos = r.text.toLowerCase().indexOf(qLower);
    const start = Math.max(0, pos - 60);
    const end = Math.min(r.text.length, Math.max(pos, 0) + q.length + 90);
    const snippet =
      (start > 0 ? '…' : '') + r.text.slice(start, end) + (end < r.text.length ? '…' : '');
    return {
      chapterIndex: r.chapterIndex,
      chapterTitle: r.chapterTitle,
      paraIndex: r.paraIndex,
      unitId: r.unitId,
      snippet,
    };
  });
}

export function getDictEntry(db: DatabaseSync, word: string): DictEntryRow | null {
  const row = db
    .prepare('SELECT * FROM dict_entries WHERE word = ?')
    .get(word.toLowerCase().trim()) as DictEntryRow | undefined;
  return row ?? null;
}

export function saveDictEntry(db: DatabaseSync, entry: Omit<DictEntryRow, 'updated_at'>): void {
  db.prepare(
    `INSERT INTO dict_entries (word, headword, phonetic, source, meanings_json, uk_audio_file, us_audio_file, fallback_audio_file, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(word) DO UPDATE SET
       headword = excluded.headword,
       phonetic = excluded.phonetic,
       source = excluded.source,
       meanings_json = excluded.meanings_json,
       uk_audio_file = excluded.uk_audio_file,
       us_audio_file = excluded.us_audio_file,
       fallback_audio_file = excluded.fallback_audio_file,
       updated_at = excluded.updated_at`,
  ).run(
    entry.word.toLowerCase().trim(),
    entry.headword,
    entry.phonetic,
    entry.source,
    entry.meanings_json,
    entry.uk_audio_file,
    entry.us_audio_file,
    entry.fallback_audio_file,
    Date.now(),
  );
}

export function touchTtsCache(
  db: DatabaseSync,
  cacheKey: string,
  filePath: string,
  byteSize: number,
): void {
  db.prepare(
    `INSERT INTO tts_cache_index (cache_key, file_path, byte_size, last_used_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       file_path = excluded.file_path,
       byte_size = excluded.byte_size,
       last_used_at = excluded.last_used_at`,
  ).run(cacheKey, filePath, byteSize, Date.now());
}

export function pruneTtsCache(db: DatabaseSync, maxBytes: number): string[] {
  const rows = db
    .prepare('SELECT cache_key, file_path, byte_size FROM tts_cache_index ORDER BY last_used_at DESC')
    .all() as Array<{ cache_key: string; file_path: string; byte_size: number }>;

  let total = 0;
  const evicted: string[] = [];
  const del = db.prepare('DELETE FROM tts_cache_index WHERE cache_key = ?');
  for (const r of rows) {
    total += r.byte_size;
    if (total > maxBytes) {
      del.run(r.cache_key);
      evicted.push(r.file_path);
    }
  }
  return evicted;
}

export function setBookSeries(
  db: DatabaseSync,
  bookId: string,
  seriesName: string,
  seriesIndex?: number | null,
): void {
  const cleanName = seriesName.trim();
  const idx =
    typeof seriesIndex === 'number' && Number.isFinite(seriesIndex) ? seriesIndex : null;
  db.prepare('UPDATE books SET series_name = ?, series_index = ? WHERE book_id = ?').run(
    cleanName,
    cleanName ? idx : null,
    bookId,
  );
}

export function listSeriesSummary(db: DatabaseSync): Array<{ seriesName: string; count: number }> {
  return db
    .prepare(
      `SELECT series_name AS seriesName, COUNT(*) AS count
       FROM books
       WHERE hidden = 0 AND series_name != ''
       GROUP BY series_name
       ORDER BY series_name COLLATE NOCASE ASC`,
    )
    .all() as unknown as Array<{ seriesName: string; count: number }>;
}

export function listGlossaryTerms(
  db: DatabaseSync,
  bookId: string,
): { seriesName: string; terms: GlossaryTermDTO[] } {
  const book = getBookRow(db, bookId);
  const seriesName = book?.series_name?.trim() ?? '';

  const seriesRows = seriesName
    ? (db
        .prepare(
          `SELECT id, scope_type AS scopeType, scope_id AS scopeId, source, target, category, note, updated_at AS updatedAt
           FROM glossary_terms
           WHERE scope_type = 'series' AND LOWER(scope_id) = LOWER(?)
           ORDER BY category ASC, source COLLATE NOCASE ASC`,
        )
        .all(seriesName) as unknown as GlossaryTermDTO[])
    : [];

  const bookRows = db
    .prepare(
      `SELECT id, scope_type AS scopeType, scope_id AS scopeId, source, target, category, note, updated_at AS updatedAt
       FROM glossary_terms
       WHERE scope_type = 'book' AND scope_id = ?
       ORDER BY category ASC, source COLLATE NOCASE ASC`,
    )
    .all(bookId) as unknown as GlossaryTermDTO[];

  // Merge: book-level overrides series-level for the same source term
  const bySource = new Map<string, GlossaryTermDTO>();
  for (const r of seriesRows) bySource.set(r.source.toLowerCase(), r);
  for (const r of bookRows) bySource.set(r.source.toLowerCase(), r);

  const merged = [...bySource.values()].sort((a, b) =>
    a.category === b.category
      ? a.source.localeCompare(b.source, undefined, { sensitivity: 'base' })
      : a.category.localeCompare(b.category),
  );

  return { seriesName, terms: merged };
}

export function upsertGlossaryTerms(
  db: DatabaseSync,
  params: {
    scopeType: 'series' | 'book';
    scopeId: string;
    items: ReadonlyArray<{
      source: string;
      target: string;
      category?: GlossaryCategory;
      note?: string;
    }>;
  },
): { savedCount: number } {
  const scopeId = params.scopeId.trim();
  if (!scopeId) return { savedCount: 0 };
  const now = Date.now();
  const validCategories = new Set<GlossaryCategory>(['person', 'place', 'term', 'style']);

  return inTransaction(db, () => {
    const stmt = db.prepare(
      `INSERT INTO glossary_terms (id, scope_type, scope_id, source, target, category, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope_type, scope_id, source) DO UPDATE SET
         target = excluded.target,
         category = excluded.category,
         note = CASE WHEN excluded.note != '' THEN excluded.note ELSE glossary_terms.note END,
         updated_at = excluded.updated_at`,
    );

    let savedCount = 0;
    for (const item of params.items) {
      const source = item.source.trim();
      const target = item.target.trim();
      if (!source || !target) continue;
      const cat: GlossaryCategory =
        item.category && validCategories.has(item.category) ? item.category : 'term';
      const note = (item.note ?? '').trim();
      const id = `gl-${crypto.randomBytes(5).toString('hex')}`;
      stmt.run(id, params.scopeType, scopeId, source, target, cat, note, now);
      savedCount += 1;
    }
    return { savedCount };
  });
}

export function deleteGlossaryTerm(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM glossary_terms WHERE id = ?').run(id);
}

export function formatGlossaryPromptBlock(
  seriesName: string,
  terms: readonly GlossaryTermDTO[],
): string {
  if (terms.length === 0) return '';
  const heading = seriesName
    ? `[Series Glossary — ${seriesName} (MUST use these exact translations consistently)]`
    : `[Book Glossary (MUST use these exact translations consistently)]`;
  const lines = terms.map(
    (t) => `- ${t.source} => ${t.target} (${t.category})${t.note ? ` — ${t.note}` : ''}`,
  );
  return `${heading}\n${lines.join('\n')}`;
}

export function listBookshelves(db: DatabaseSync): string[] {
  const rows = db
    .prepare('SELECT name FROM bookshelves ORDER BY sort_order ASC, created_at ASC')
    .all() as Array<{ name: string }>;
  const seen = new Set(rows.map((r) => r.name.toLowerCase()));
  const out = rows.map((r) => r.name);

  // Also include any shelf assigned on books that wasn't explicitly in bookshelves yet
  const bookShelves = db
    .prepare("SELECT DISTINCT shelf FROM books WHERE hidden = 0 AND shelf != '' ORDER BY shelf COLLATE NOCASE ASC")
    .all() as Array<{ shelf: string }>;
  for (const r of bookShelves) {
    const clean = r.shelf.trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

export function createBookshelf(db: DatabaseSync, name: string): string[] {
  const clean = name.trim();
  if (!clean) return listBookshelves(db);
  const existing = db
    .prepare('SELECT name FROM bookshelves WHERE name = ? COLLATE NOCASE')
    .get(clean) as { name: string } | undefined;
  if (!existing) {
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM bookshelves')
      .get() as { m: number };
    db.prepare('INSERT INTO bookshelves (name, sort_order, created_at) VALUES (?, ?, ?)').run(
      clean,
      (maxRow?.m ?? -1) + 1,
      Date.now(),
    );
  }
  return listBookshelves(db);
}

export function renameBookshelf(db: DatabaseSync, oldName: string, newName: string): string[] {
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return listBookshelves(db);

  return inTransaction(db, () => {
    const existingOld = db
      .prepare('SELECT sort_order, created_at FROM bookshelves WHERE name = ? COLLATE NOCASE')
      .get(from) as { sort_order: number; created_at: number } | undefined;
    const existingNew = db
      .prepare('SELECT name FROM bookshelves WHERE name = ? COLLATE NOCASE')
      .get(to) as { name: string } | undefined;

    if (existingOld && !existingNew) {
      db.prepare('DELETE FROM bookshelves WHERE name = ? COLLATE NOCASE').run(from);
      db.prepare('INSERT INTO bookshelves (name, sort_order, created_at) VALUES (?, ?, ?)').run(
        to,
        existingOld.sort_order,
        existingOld.created_at,
      );
    } else if (existingOld && existingNew) {
      db.prepare('DELETE FROM bookshelves WHERE name = ? COLLATE NOCASE').run(from);
    } else if (!existingNew) {
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM bookshelves')
        .get() as { m: number };
      db.prepare('INSERT INTO bookshelves (name, sort_order, created_at) VALUES (?, ?, ?)').run(
        to,
        (maxRow?.m ?? -1) + 1,
        Date.now(),
      );
    }
    db.prepare('UPDATE books SET shelf = ? WHERE shelf = ? COLLATE NOCASE').run(to, from);
    return listBookshelves(db);
  });
}

export function deleteBookshelf(db: DatabaseSync, name: string): { shelves: string[]; movedCount: number } {
  const clean = name.trim();
  if (!clean) return { shelves: listBookshelves(db), movedCount: 0 };
  return inTransaction(db, () => {
    db.prepare('DELETE FROM bookshelves WHERE name = ? COLLATE NOCASE').run(clean);
    const res = db
      .prepare("UPDATE books SET shelf = '' WHERE shelf = ? COLLATE NOCASE")
      .run(clean);
    return { shelves: listBookshelves(db), movedCount: Number(res.changes ?? 0) };
  });
}

export function reorderBookshelves(db: DatabaseSync, orderedNames: readonly string[]): string[] {
  const now = Date.now();
  return inTransaction(db, () => {
    const stmt = db.prepare(
      `INSERT INTO bookshelves (name, sort_order, created_at) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET sort_order = excluded.sort_order`,
    );
    let idx = 0;
    for (const raw of orderedNames) {
      const clean = raw.trim();
      if (!clean) continue;
      stmt.run(clean, idx, now);
      idx += 1;
    }
    return listBookshelves(db);
  });
}

export function setBookShelf(db: DatabaseSync, bookId: string, shelfName: string): void {
  const clean = shelfName.trim();
  if (clean) createBookshelf(db, clean);
  db.prepare('UPDATE books SET shelf = ? WHERE book_id = ?').run(clean, bookId);
}

export function setSeriesShelf(db: DatabaseSync, seriesName: string, shelfName: string): number {
  const cleanSeries = seriesName.trim();
  if (!cleanSeries) return 0;
  const cleanShelf = shelfName.trim();
  if (cleanShelf) createBookshelf(db, cleanShelf);
  const res = db
    .prepare('UPDATE books SET shelf = ? WHERE series_name = ? COLLATE NOCASE')
    .run(cleanShelf, cleanSeries);
  return Number(res.changes ?? 0);
}

export function getBookCountsBatch(db: DatabaseSync): {
  highlights: Map<string, number>;
  vocab: Map<string, number>;
  notes: Map<string, number>;
  guides: Set<string>;
  translatedChapters: Map<string, number>;
  progressByBook: Map<string, number>;
  chapterTitles: Map<string, string>;
  glossaryByScope: Map<string, number>;
} {
  const toCountMap = (sql: string) => {
    const m = new Map<string, number>();
    for (const r of db.prepare(sql).all() as Array<{ k: string; cnt: number }>) {
      m.set(r.k, r.cnt);
    }
    return m;
  };
  const highlights = toCountMap('SELECT book_id AS k, COUNT(*) AS cnt FROM highlights GROUP BY book_id');
  const vocab = toCountMap('SELECT book_id AS k, COUNT(*) AS cnt FROM vocab GROUP BY book_id');
  const notes = toCountMap('SELECT book_id AS k, COUNT(*) AS cnt FROM para_notes GROUP BY book_id');
  const translatedChapters = toCountMap(
    "SELECT book_id AS k, COUNT(DISTINCT chapter_index) AS cnt FROM translations WHERE lang = 'zh-TW' GROUP BY book_id",
  );
  const guides = new Set<string>(
    (db.prepare("SELECT book_id FROM guides WHERE markdown != ''").all() as Array<{ book_id: string }>).map(
      (r) => r.book_id,
    ),
  );
  const progressByBook = new Map<string, number>();
  for (const r of db.prepare('SELECT book_id, chapter_index FROM progress').all() as Array<{
    book_id: string;
    chapter_index: number;
  }>) {
    progressByBook.set(r.book_id, r.chapter_index);
  }
  const chapterTitles = new Map<string, string>();
  for (const r of db
    .prepare(
      `SELECT p.book_id, c.title
       FROM progress p
       JOIN chapters c ON c.book_id = p.book_id AND c.chapter_index = p.chapter_index`,
    )
    .all() as Array<{ book_id: string; title: string }>) {
    chapterTitles.set(r.book_id, r.title);
  }
  const glossaryByScope = new Map<string, number>();
  for (const r of db
    .prepare('SELECT scope_type, LOWER(scope_id) AS sid, COUNT(*) AS cnt FROM glossary_terms GROUP BY scope_type, LOWER(scope_id)')
    .all() as Array<{ scope_type: string; sid: string; cnt: number }>) {
    glossaryByScope.set(`${r.scope_type}:${r.sid}`, r.cnt);
  }

  return {
    highlights,
    vocab,
    notes,
    guides,
    translatedChapters,
    progressByBook,
    chapterTitles,
    glossaryByScope,
  };
}

export function assignBookShelvesBatch(
  db: DatabaseSync,
  items: ReadonlyArray<{ bookId: string; shelf: string }>,
): { updatedCount: number; shelves: string[] } {
  return inTransaction(db, () => {
    let updatedCount = 0;
    const upd = db.prepare('UPDATE books SET shelf = ? WHERE book_id = ?');
    for (const item of items) {
      const shelf = item.shelf.trim();
      if (shelf) createBookshelf(db, shelf);
      const res = upd.run(shelf, item.bookId.trim());
      if (Number(res.changes ?? 0) > 0) updatedCount += 1;
    }
    return { updatedCount, shelves: listBookshelves(db) };
  });
}
