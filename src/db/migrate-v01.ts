import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { computeBookId } from '../core/identity/hash.ts';
import { parseEpub } from '../core/ingest/epub.ts';
import { assembleUnits } from '../core/ingest/units.ts';
import type { HighlightColor } from '../shared/types.ts';
import {
  addHighlight,
  addParaNote,
  getChapterUnits,
  getKv,
  ingestBookToDb,
  saveBookGuide,
  saveChapterTranslations,
  saveDictEntry,
  saveProgress,
  setBookHidden,
  setBookSession,
  setKv,
  setLastBookId,
  updatePreferences,
  upsertVocab,
} from './queries.ts';

function legacyBookIdForPath(filePath: string): string {
  return crypto.createHash('sha1').update(path.resolve(filePath)).digest('hex').slice(0, 12);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    }
  } catch {
    // ignore corrupt legacy json
  }
  return fallback;
}

function copyDirSafe(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirSafe(s, d);
    else fs.copyFileSync(s, d);
  }
}

function saveDataUrlAudio(dictAudioDir: string, word: string, suffix: string, dataUrl: string | null | undefined): string | null {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  try {
    fs.mkdirSync(dictAudioDir, { recursive: true });
    const safeWord = word.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 40);
    const fileName = `${safeWord}-${suffix}.mp3`;
    const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64');
    if (buf.length === 0) return null;
    fs.writeFileSync(path.join(dictAudioDir, fileName), buf);
    return fileName;
  } catch {
    return null;
  }
}

const LEGACY_CEFR_TO_SIZE: Record<string, { enabled: boolean; size: number }> = {
  off: { enabled: false, size: 4000 },
  a2: { enabled: true, size: 2000 },
  b1: { enabled: true, size: 4000 },
  b2: { enabled: true, size: 8000 },
  c1: { enabled: true, size: 15000 },
};

export interface MigrationReport {
  ran: boolean;
  backupDir?: string;
  booksMigrated: number;
  translationsMigrated: number;
  highlightsMigrated: number;
  notesMigrated: number;
  vocabMigrated: number;
  guidesMigrated: number;
  dictEntriesMigrated: number;
}

/**
 * Safe one-time migration from v0.1 JSON/MD PLUGIN_DATA into reader.db.
 * Snapshots all legacy metadata into `${dataDir}/backup-v01/` before touching SQLite.
 */
export async function migrateLegacyDataIfNeeded(
  db: DatabaseSync,
  dataDir: string,
): Promise<MigrationReport> {
  if (getKv(db, 'v01_migrated') === '1') {
    return {
      ran: false,
      booksMigrated: 0,
      translationsMigrated: 0,
      highlightsMigrated: 0,
      notesMigrated: 0,
      vocabMigrated: 0,
      guidesMigrated: 0,
      dictEntriesMigrated: 0,
    };
  }

  const stateFile = path.join(dataDir, 'state.json');
  const dictFile = path.join(dataDir, 'dict-cache.json');
  const translationsDir = path.join(dataDir, 'translations');
  const annotationsDir = path.join(dataDir, 'annotations');
  const guidesDir = path.join(dataDir, 'guides');
  const notesDir = path.join(dataDir, 'para-notes');
  const libraryDir = path.join(dataDir, 'library');

  const hasLegacy =
    fs.existsSync(stateFile) ||
    fs.existsSync(dictFile) ||
    fs.existsSync(annotationsDir) ||
    fs.existsSync(translationsDir);

  if (!hasLegacy) {
    setKv(db, 'v01_migrated', '1');
    return {
      ran: false,
      booksMigrated: 0,
      translationsMigrated: 0,
      highlightsMigrated: 0,
      notesMigrated: 0,
      vocabMigrated: 0,
      guidesMigrated: 0,
      dictEntriesMigrated: 0,
    };
  }

  // 1. Pre-migration backup of all legacy JSON/MD files (leave library/*.epub and tts-cache untouched in place)
  const backupDir = path.join(dataDir, 'backup-v01');
  fs.mkdirSync(backupDir, { recursive: true });
  if (fs.existsSync(stateFile)) fs.copyFileSync(stateFile, path.join(backupDir, 'state.json'));
  if (fs.existsSync(dictFile)) fs.copyFileSync(dictFile, path.join(backupDir, 'dict-cache.json'));
  copyDirSafe(translationsDir, path.join(backupDir, 'translations'));
  copyDirSafe(annotationsDir, path.join(backupDir, 'annotations'));
  copyDirSafe(guidesDir, path.join(backupDir, 'guides'));
  copyDirSafe(notesDir, path.join(backupDir, 'para-notes'));

  const state = readJsonSafe<Record<string, any>>(stateFile, {});
  const report: MigrationReport = {
    ran: true,
    backupDir,
    booksMigrated: 0,
    translationsMigrated: 0,
    highlightsMigrated: 0,
    notesMigrated: 0,
    vocabMigrated: 0,
    guidesMigrated: 0,
    dictEntriesMigrated: 0,
  };

  // 2. Migrate preferences
  const levelMap = LEGACY_CEFR_TO_SIZE[String(state.vocabLevel || 'b1')] ?? LEGACY_CEFR_TO_SIZE.b1;
  updatePreferences(db, {
    fontSize: typeof state.fontSize === 'number' ? state.fontSize : 16,
    fontFamily: state.fontFamily === 'sans' ? 'sans' : 'serif',
    lineHeight: typeof state.lineHeight === 'number' ? state.lineHeight : 1.78,
    themeMode: ['system', 'sepia', 'dark'].includes(state.themeMode) ? state.themeMode : 'system',
    bilingualMode: Boolean(state.bilingualMode),
    bilingualLayout: ['stacked', 'peek', 'split'].includes(state.bilingualLayout)
      ? state.bilingualLayout
      : 'stacked',
    wordLevelsEnabled: levelMap.enabled,
    wordLevelSize: levelMap.size,
    vocabFocusMode: Boolean(state.vocabFocusMode),
    vocabDedupe: state.vocabDedupe !== undefined ? Boolean(state.vocabDedupe) : true,
    dictAutoPronounce: ['off', 'uk', 'us'].includes(state.dictAutoPronounce)
      ? state.dictAutoPronounce
      : 'off',
    ttsEngine: state.ttsEngine === 'qwen3' ? 'qwen3' : 'kokoro',
    ttsVoiceKokoro: state.ttsVoiceKokoro || 'bm_george',
    ttsVoiceQwen3: state.ttsVoiceQwen3 || 'Ryan',
    ttsStyleQwen3: state.ttsStyleQwen3 || 'narrator',
    ttsSpeed: typeof state.ttsSpeed === 'number' ? state.ttsSpeed : 1.0,
  });

  // 3. Collect all candidate book paths from library/, recentBooks, and state.books
  const candidatePaths = new Set<string>();
  if (fs.existsSync(libraryDir)) {
    for (const f of fs.readdirSync(libraryDir)) {
      if (f.toLowerCase().endsWith('.epub') && !f.startsWith('.tmp-')) {
        candidatePaths.add(path.resolve(libraryDir, f));
      }
    }
  }
  for (const b of state.recentBooks ?? []) {
    if (b?.filePath) candidatePaths.add(path.resolve(b.filePath));
  }
  for (const p of Object.keys(state.books ?? {})) {
    candidatePaths.add(path.resolve(p));
  }
  if (state.lastBook) candidatePaths.add(path.resolve(state.lastBook));

  const hiddenSet = new Set<string>((state.hiddenBooks ?? []).map((p: string) => path.resolve(p)));
  const legacyToNew = new Map<string, string>();
  const pathToBookId = new Map<string, string>();

  // 4. Parse & ingest each surviving EPUB
  for (const filePath of candidatePaths) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const stat = fs.statSync(filePath);
      const bytes = fs.readFileSync(filePath);
      const fallbackTitle = path.basename(filePath, '.epub');
      const parsed = await parseEpub(bytes, fallbackTitle);
      const bookId = await computeBookId(parsed.title, parsed.author);
      const assembled = await assembleUnits(bookId, parsed);

      ingestBookToDb(db, {
        bookId,
        filePath,
        mtimeMs: stat.mtimeMs,
        parsed,
        assembled,
      });

      const legacyId = legacyBookIdForPath(filePath);
      legacyToNew.set(legacyId, bookId);
      pathToBookId.set(filePath, bookId);

      db.prepare(
        'INSERT OR REPLACE INTO legacy_book_map (legacy_id, book_id, file_path) VALUES (?, ?, ?)',
      ).run(legacyId, bookId, filePath);

      if (hiddenSet.has(filePath)) {
        setBookHidden(db, bookId, true);
      }

      const saved = state.books?.[filePath];
      if (saved) {
        if (saved.sessionId) {
          setBookSession(db, bookId, saved.sessionId, saved.sessionTitle);
        }
        const chIdx = Math.max(0, Math.min(Number(saved.chapterIndex ?? 0), Math.max(0, assembled.chapters.length - 1)));
        const scrollRatio = saved.scrollMap?.[chIdx] ?? 0;
        saveProgress(db, bookId, {
          chapterIndex: chIdx,
          scrollRatio,
          visibleStart: saved.visibleRange?.start ?? 0,
          visibleEnd: saved.visibleRange?.end ?? 6,
        });
      }

      report.booksMigrated += 1;
    } catch {
      // Skip unreadable/corrupt EPUB without failing overall migration
    }
  }

  if (state.lastBook) {
    const mappedLast = pathToBookId.get(path.resolve(state.lastBook));
    if (mappedLast) setLastBookId(db, mappedLast);
  }

  // 5. Migrate translations, annotations, guides, para-notes by legacyId -> bookId
  for (const [legacyId, bookId] of legacyToNew.entries()) {
    // Translations: support both `${legacyId}-ch${n}.json` and `${legacyId}/ch-${n}.json`
    const legacyTransSubdir = path.join(translationsDir, legacyId);
    if (fs.existsSync(legacyTransSubdir) && fs.statSync(legacyTransSubdir).isDirectory()) {
      for (const f of fs.readdirSync(legacyTransSubdir)) {
        const m = f.match(/^ch-(\d+)\.json$/);
        if (!m) continue;
        const chIdx = Number(m[1]);
        const data = readJsonSafe<Record<string, string>>(path.join(legacyTransSubdir, f), {});
        const res = saveChapterTranslations(db, bookId, chIdx, data);
        report.translationsMigrated += res.savedCount;
      }
    }
    if (fs.existsSync(translationsDir)) {
      for (const f of fs.readdirSync(translationsDir)) {
        const m = f.match(new RegExp(`^${legacyId}-ch(\\d+)\\.json$`));
        if (!m) continue;
        const chIdx = Number(m[1]);
        const data = readJsonSafe<Record<string, string>>(path.join(translationsDir, f), {});
        const res = saveChapterTranslations(db, bookId, chIdx, data);
        report.translationsMigrated += res.savedCount;
      }
    }

    // Annotations (highlights + vocab)
    const annFile = path.join(annotationsDir, `${legacyId}.json`);
    if (fs.existsSync(annFile)) {
      const ann = readJsonSafe<{ highlights?: any[]; vocab?: any[] }>(annFile, {});
      for (const h of ann.highlights ?? []) {
        const chIdx = Number(h.chapterIndex ?? 0);
        const units = getChapterUnits(db, bookId, chIdx);
        const targetUnit =
          units.find((u) => u.para_index === Number(h.paraIndex)) ??
          units.find((u) => h.text && u.text.includes(String(h.text)));
        const hlText = String(h.text ?? '');
        let startOffset = 0;
        let endOffset = hlText.length;
        if (targetUnit && hlText) {
          const idx = targetUnit.text.indexOf(hlText);
          if (idx >= 0) {
            startOffset = idx;
            endOffset = idx + hlText.length;
          }
        }
        const color: HighlightColor = ['yellow', 'green', 'blue', 'pink'].includes(h.color)
          ? h.color
          : 'yellow';
        addHighlight(db, {
          id: h.id,
          bookId,
          unitId: targetUnit?.unit_id ?? null,
          chapterIndex: chIdx,
          chapterTitle: String(h.chapterTitle ?? ''),
          paraIndex: targetUnit?.para_index ?? Number(h.paraIndex ?? 0),
          startOffset,
          endOffset,
          text: hlText,
          color,
          note: String(h.note ?? ''),
          createdAt: typeof h.createdAt === 'number' ? h.createdAt : Date.now(),
        });
        report.highlightsMigrated += 1;
      }

      for (const v of ann.vocab ?? []) {
        if (!v?.word) continue;
        upsertVocab(db, {
          id: v.id,
          bookId,
          word: String(v.word),
          meaning: String(v.meaning ?? ''),
          context: String(v.context ?? ''),
          chapterIndex: Number(v.chapterIndex ?? 0),
          chapterTitle: String(v.chapterTitle ?? ''),
          createdAt: typeof v.createdAt === 'number' ? v.createdAt : Date.now(),
        });
        report.vocabMigrated += 1;
      }
    }

    // Guides
    const guideFile = path.join(guidesDir, `${legacyId}.md`);
    if (fs.existsSync(guideFile)) {
      const md = fs.readFileSync(guideFile, 'utf8').trim();
      if (md) {
        saveBookGuide(db, bookId, md);
        report.guidesMigrated += 1;
      }
    }

    // Paragraph notes
    const noteFile = path.join(notesDir, `${legacyId}.json`);
    if (fs.existsSync(noteFile)) {
      const notesObj = readJsonSafe<Record<string, Record<string, any[]>>>(noteFile, {});
      for (const [chKey, paraMap] of Object.entries(notesObj)) {
        const chIdx = Number(chKey);
        const units = getChapterUnits(db, bookId, chIdx);
        for (const [paraKey, arr] of Object.entries(paraMap ?? {})) {
          const pIdx = Number(paraKey);
          const unit = units.find((u) => u.para_index === pIdx);
          for (const n of arr ?? []) {
            if (!n?.text) continue;
            addParaNote(db, {
              id: n.id,
              bookId,
              unitId: unit?.unit_id ?? null,
              chapterIndex: chIdx,
              paraIndex: pIdx,
              text: String(n.text),
              createdAt: typeof n.createdAt === 'number' ? n.createdAt : Date.now(),
            });
            report.notesMigrated += 1;
          }
        }
      }
    }
  }

  // 6. Migrate dict-cache.json (splitting base64 audio out to dict-audio/ files!)
  if (fs.existsSync(dictFile)) {
    const dictAudioDir = path.join(dataDir, 'dict-audio');
    const dictCache = readJsonSafe<Record<string, any>>(dictFile, {});
    for (const [word, entry] of Object.entries(dictCache)) {
      if (!entry || !Array.isArray(entry.meanings)) continue;
      const ukFile = saveDataUrlAudio(dictAudioDir, word, 'uk', entry.audio?.uk);
      const usFile = saveDataUrlAudio(dictAudioDir, word, 'us', entry.audio?.us);
      const fbFile = saveDataUrlAudio(dictAudioDir, word, 'fb', entry.audioDataUrl);
      saveDictEntry(db, {
        word,
        headword: String(entry.word ?? word),
        phonetic: String(entry.phonetic ?? ''),
        source: String(entry.source ?? 'Free Dictionary'),
        meanings_json: JSON.stringify(entry.meanings),
        uk_audio_file: ukFile,
        us_audio_file: usFile,
        fallback_audio_file: fbFile,
      });
      report.dictEntriesMigrated += 1;
    }
  }

  setKv(db, 'v01_migrated', '1');
  return report;
}
