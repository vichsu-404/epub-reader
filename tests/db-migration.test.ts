import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../src/db/client.ts';
import { migrateLegacyDataIfNeeded } from '../src/db/migrate-v01.ts';
import {
  getBookGuide,
  getChapterTranslations,
  getDictEntry,
  getPreferences,
  listBookParaNotes,
  listHighlights,
  listVisibleBooks,
  listVocab,
} from '../src/db/queries.ts';

async function createMiniEpub(outPath: string) {
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file(
    'content.opf',
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Legacy Test Book</dc:title><dc:creator>Ada Lovelace</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`,
  );
  zip.file(
    'c1.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Introduction</h1><p>The analytical engine weaves algebraic patterns.</p></body></html>`,
  );
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
}

describe('node:sqlite & v0.1 PLUGIN_DATA migration', () => {
  it('backs up v0.1 JSON/MD files and migrates all books, translations, highlights, notes, vocab, guides, and dict audio', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-v02-mig-'));
    try {
      const epubPath = path.join(tmpDir, 'library', 'legacy.epub');
      await createMiniEpub(epubPath);
      const legacyId = crypto.createHash('sha1').update(path.resolve(epubPath)).digest('hex').slice(0, 12);

      // Populate legacy v0.1 files
      fs.writeFileSync(
        path.join(tmpDir, 'state.json'),
        JSON.stringify({
          lastBook: epubPath,
          fontSize: 18,
          themeMode: 'sepia',
          bilingualMode: true,
          bilingualLayout: 'split',
          vocabLevel: 'b2',
          books: {
            [epubPath]: { chapterIndex: 0, scrollMap: { 0: 0.42 }, sessionId: 'conv-123', sessionTitle: '📖 Legacy' },
          },
          recentBooks: [{ filePath: epubPath, title: 'Legacy Test Book', author: 'Ada Lovelace' }],
        }),
      );

      fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'translations', `${legacyId}-ch0.json`),
        JSON.stringify({ '1': '分析機能編織代數圖樣。' }),
      );

      fs.mkdirSync(path.join(tmpDir, 'annotations'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'annotations', `${legacyId}.json`),
        JSON.stringify({
          highlights: [
            {
              id: 'hl-1',
              chapterIndex: 0,
              chapterTitle: 'Introduction',
              paraIndex: 1,
              text: 'algebraic patterns',
              color: 'blue',
              note: 'Key metaphor',
            },
          ],
          vocab: [
            {
              id: 'v-1',
              word: 'algebraic',
              meaning: '代數的',
              context: 'weaves algebraic patterns',
              chapterIndex: 0,
              chapterTitle: 'Introduction',
            },
          ],
        }),
      );

      fs.mkdirSync(path.join(tmpDir, 'guides'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'guides', `${legacyId}.md`), '# Guide\nGreat book!');

      fs.mkdirSync(path.join(tmpDir, 'para-notes'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'para-notes', `${legacyId}.json`),
        JSON.stringify({ '0': { '1': [{ id: 'pn-1', text: 'AI insight here', createdAt: 1000 }] } }),
      );

      fs.writeFileSync(
        path.join(tmpDir, 'dict-cache.json'),
        JSON.stringify({
          algebraic: {
            word: 'algebraic',
            phonetic: '/ˌældʒɪˈbreɪɪk/',
            source: 'Free Dictionary',
            audio: { us: `data:audio/mpeg;base64,${Buffer.from('FAKE_MP3').toString('base64')}` },
            meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'Relating to algebra.' }] }],
          },
        }),
      );

      const db = openDatabase(path.join(tmpDir, 'reader.db'));
      const report = await migrateLegacyDataIfNeeded(db, tmpDir);

      expect(report.ran).toBe(true);
      expect(report.booksMigrated).toBe(1);
      expect(report.translationsMigrated).toBe(1);
      expect(report.highlightsMigrated).toBe(1);
      expect(report.notesMigrated).toBe(1);
      expect(report.vocabMigrated).toBe(1);
      expect(report.guidesMigrated).toBe(1);
      expect(report.dictEntriesMigrated).toBe(1);
      expect(fs.existsSync(path.join(tmpDir, 'backup-v01', 'state.json'))).toBe(true);

      const prefs = getPreferences(db);
      expect(prefs.fontSize).toBe(18);
      expect(prefs.themeMode).toBe('sepia');
      expect(prefs.bilingualLayout).toBe('split');
      expect(prefs.wordLevelSize).toBe(8000);

      const books = listVisibleBooks(db);
      expect(books).toHaveLength(1);
      const bookId = books[0]!.book_id;
      expect(books[0]!.session_id).toBe('conv-123');

      const trans = getChapterTranslations(db, bookId, 0);
      expect([...trans.values()]).toEqual(['分析機能編織代數圖樣。']);

      const hls = listHighlights(db, bookId);
      expect(hls).toHaveLength(1);
      expect(hls[0]!.startOffset).toBe('The analytical engine weaves '.length);
      expect(hls[0]!.color).toBe('blue');

      expect(listBookParaNotes(db, bookId)).toHaveLength(1);
      expect(listVocab(db, bookId)).toHaveLength(1);
      expect(getBookGuide(db, bookId)).toContain('Great book!');

      const dict = getDictEntry(db, 'algebraic');
      expect(dict?.us_audio_file).toBe('algebraic-us.mp3');
      expect(fs.existsSync(path.join(tmpDir, 'dict-audio', 'algebraic-us.mp3'))).toBe(true);

      // Idempotent on second call
      const second = await migrateLegacyDataIfNeeded(db, tmpDir);
      expect(second.ran).toBe(false);
      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
