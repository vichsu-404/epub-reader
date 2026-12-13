export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '0001_init',
    sql: `
CREATE TABLE IF NOT EXISTS books (
  book_id TEXT PRIMARY KEY,
  file_path TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  total_chapters INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  session_title TEXT,
  last_opened_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS legacy_book_map (
  legacy_id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  file_path TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS covers (
  book_id TEXT PRIMARY KEY REFERENCES books(book_id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (book_id, chapter_index)
);

CREATE TABLE IF NOT EXISTS units (
  unit_id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  para_index INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  text_align TEXT,
  text_indent TEXT,
  font_style TEXT,
  matched_from_unit_id TEXT,
  is_orphaned INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_units_book_ch ON units(book_id, chapter_index, is_orphaned, seq);

CREATE TABLE IF NOT EXISTS unit_marks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(unit_id) ON DELETE CASCADE,
  offset INTEGER NOT NULL,
  label TEXT NOT NULL,
  footnote_unit_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_unit_marks_unit ON unit_marks(unit_id);

CREATE TABLE IF NOT EXISTS figures (
  unit_id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  src TEXT NOT NULL,
  alt TEXT,
  media_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_figures_book_ch ON figures(book_id, chapter_index, seq);

CREATE TABLE IF NOT EXISTS footnotes (
  unit_id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  label TEXT,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_footnotes_book_ch ON footnotes(book_id, chapter_index, seq);

CREATE TABLE IF NOT EXISTS progress (
  book_id TEXT PRIMARY KEY REFERENCES books(book_id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  scroll_map_json TEXT NOT NULL DEFAULT '{}',
  visible_start INTEGER NOT NULL DEFAULT 0,
  visible_end INTEGER NOT NULL DEFAULT 6,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS translations (
  book_id TEXT NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL,
  chapter_index INTEGER NOT NULL,
  para_index INTEGER NOT NULL,
  lang TEXT NOT NULL DEFAULT 'zh-TW',
  text TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, unit_id, lang)
);
CREATE INDEX IF NOT EXISTS idx_translations_book_ch ON translations(book_id, chapter_index, lang);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  unit_id TEXT REFERENCES units(unit_id) ON DELETE SET NULL,
  chapter_index INTEGER NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  para_index INTEGER NOT NULL DEFAULT 0,
  start_offset INTEGER NOT NULL DEFAULT 0,
  end_offset INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'yellow',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, chapter_index);

CREATE TABLE IF NOT EXISTS para_notes (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  unit_id TEXT REFERENCES units(unit_id) ON DELETE SET NULL,
  chapter_index INTEGER NOT NULL,
  para_index INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_para_notes_book ON para_notes(book_id, chapter_index);

CREATE TABLE IF NOT EXISTS vocab (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  unit_id TEXT REFERENCES units(unit_id) ON DELETE SET NULL,
  word TEXT NOT NULL,
  lemma TEXT NOT NULL,
  meaning TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '',
  chapter_index INTEGER NOT NULL DEFAULT 0,
  chapter_title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vocab_book ON vocab(book_id, created_at DESC);

CREATE TABLE IF NOT EXISTS word_states (
  lemma TEXT PRIMARY KEY,
  mark TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guides (
  book_id TEXT PRIMARY KEY,
  markdown TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chapter_summaries (
  book_id TEXT NOT NULL,
  chapter_index INTEGER NOT NULL,
  summary TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, chapter_index)
);

CREATE TABLE IF NOT EXISTS dict_entries (
  word TEXT PRIMARY KEY,
  headword TEXT NOT NULL,
  phonetic TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  meanings_json TEXT NOT NULL,
  uk_audio_file TEXT,
  us_audio_file TEXT,
  fallback_audio_file TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tts_cache_index (
  cache_key TEXT PRIMARY KEY,
  file_path TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    name: '0002_series_glossary',
    sql: `
ALTER TABLE books ADD COLUMN series_name TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN series_index REAL;

CREATE TABLE IF NOT EXISTS glossary_terms (
  id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL,
  scope_id TEXT NOT NULL COLLATE NOCASE,
  source TEXT NOT NULL COLLATE NOCASE,
  target TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'term',
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  UNIQUE(scope_type, scope_id, source)
);
CREATE INDEX IF NOT EXISTS idx_glossary_scope ON glossary_terms(scope_type, scope_id);
`,
  },
  {
    version: 3,
    name: '0003_bookshelves',
    sql: `
ALTER TABLE books ADD COLUMN shelf TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS bookshelves (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`,
  },
  {
    version: 4,
    name: '0004_perf_continue_bilingual',
    sql: `
ALTER TABLE books ADD COLUMN hide_from_continue INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN bilingual_mode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE covers ADD COLUMN thumb_base64 TEXT;
ALTER TABLE covers ADD COLUMN thumb_media_type TEXT;
`,
  },
];
