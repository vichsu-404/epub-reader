import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createEpubReaderServer } from '../src/server/index.ts';

async function createBook(outPath: string, title = 'M2 Integration Book', author = 'Test Author') {
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file(
    'content.opf',
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
  );
  zip.file(
    'c1.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter 1</h1><p>Evolution proceeds through meticulous adaptation and subtle variation.</p></body></html>`,
  );
  zip.file(
    'c2.xhtml',
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter 2</h1><p>In the second chapter, we observe how sublime ecosystems emerge.</p></body></html>`,
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, await zip.generateAsync({ type: 'nodebuffer' }));
}

describe('MCP Server 15-tool integration', () => {
  it('registers exactly 15 tools and executes full reading, translation, series glossary, physical bookshelves, annotation, and anti-spoiler workflows', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-m2-'));
    const epubPath = path.join(tmpDir, 'library', 'book.epub');
    await createBook(epubPath);

    const { server, db, tts } = await createEpubReaderServer([
      'node',
      'test',
      `--data_dir=${tmpDir}`,
    ]);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        'get_chapter_text',
        'get_reading_context',
        'open_epub_reader',
        'organize_bookshelves',
        'reader_annotations',
        'reader_chapter',
        'reader_dictionary',
        'reader_library',
        'reader_session',
        'reader_tts',
        'save_book_guide',
        'save_chapter_translations',
        'save_glossary_terms',
        'save_paragraph_note',
        'save_vocab_meaning',
      ]);

      // 1. Open book
      const openRes = await client.callTool({
        name: 'open_epub_reader',
        arguments: { filePath: epubPath, chapterIndex: 0 },
      });
      const openData = openRes.structuredContent as any;
      expect(openData.view).toBe('reader');
      expect(openData.book.title).toBe('M2 Integration Book');
      expect(openData.chapter.units.length).toBe(2);
      const bookId = openData.book.bookId as string;
      const paraUnit = openData.chapter.units[1];
      expect(paraUnit.wordSpans.some((w: any) => w.word === 'meticulous')).toBe(true);

      // 2. Save translation via named `items` array (primary path) -> revision increments
      const revBefore = openData.chapter.revision as number;
      const transItemsRes = await client.callTool({
        name: 'save_chapter_translations',
        arguments: {
          bookId,
          chapterIndex: 0,
          items: [
            { paraIndex: 0, text: '第一章' },
            { unitId: paraUnit.unitId, text: '演化透過細緻的適應與微妙的變異推進。' },
          ],
        },
      });
      const transItemsData = transItemsRes.structuredContent as any;
      expect(transItemsData.savedCount).toBe(2);
      expect(transItemsData.totalTranslated).toBe(2);
      expect(transItemsData.revision).toBe(revBefore + 1);

      // 2b. Backward-compatible `translations` map and `translationsJson` string paths
      const transMapRes = await client.callTool({
        name: 'save_chapter_translations',
        arguments: {
          bookId,
          chapterIndex: 0,
          translations: { '1': '演化透過精微的適應與變異推進。' },
        },
      });
      expect((transMapRes.structuredContent as any).savedCount).toBe(1);

      const transJsonRes = await client.callTool({
        name: 'save_chapter_translations',
        arguments: {
          bookId,
          chapterIndex: 0,
          translationsJson: JSON.stringify({ '0': '第 1 章' }),
        },
      });
      expect((transJsonRes.structuredContent as any).savedCount).toBe(1);

      // 2c. Empty translations object returns explicit error instead of silently saving 0
      const emptyRes = await client.callTool({
        name: 'save_chapter_translations',
        arguments: { bookId, chapterIndex: 0, translations: {} },
      });
      expect(emptyRes.isError).toBe(true);

      // 3. Revision polling reflects updated revision + translationSummary
      const revCheck = await client.callTool({
        name: 'reader_chapter',
        arguments: { action: 'revision', bookId, chapterIndex: 0 },
      });
      expect((revCheck.structuredContent as any).revision).toBe(revBefore + 3);
      expect((revCheck.structuredContent as any).translationSummary.translatedChapters).toBe(1);

      // 4. Highlights, notes, vocab, word marks, and export
      const hlRes = await client.callTool({
        name: 'reader_annotations',
        arguments: {
          action: 'add_highlight',
          bookId,
          unitId: paraUnit.unitId,
          chapterIndex: 0,
          paraIndex: 1,
          startOffset: 27,
          endOffset: 37,
          text: 'meticulous',
          color: 'green',
          note: 'Great word',
        },
      });
      expect((hlRes.structuredContent as any).highlights).toHaveLength(1);

      await client.callTool({
        name: 'save_paragraph_note',
        arguments: { bookId, chapterIndex: 0, paraIndex: 1, noteText: 'Core thesis!' },
      });

      await client.callTool({
        name: 'save_vocab_meaning',
        arguments: { bookId, word: 'meticulous', meaning: '一絲不苟的' },
      });

      await client.callTool({
        name: 'save_book_guide',
        arguments: { bookId, guideMarkdown: '# Book Guide\nCore concepts.' },
      });

      // 5. Anti-spoiler storySoFar check on Chapter 2
      await client.callTool({
        name: 'reader_chapter',
        arguments: { action: 'save_summary', bookId, chapterIndex: 0, summary: 'Ch1 introduces adaptation.' },
      });
      await client.callTool({
        name: 'reader_chapter',
        arguments: { action: 'save_summary', bookId, chapterIndex: 1, summary: 'CH2 FUTURE SPOILER' },
      });
      await client.callTool({
        name: 'reader_chapter',
        arguments: { action: 'save_state', bookId, chapterIndex: 1, visibleStart: 0, visibleEnd: 1 },
      });

      const ctxRes = await client.callTool({
        name: 'get_reading_context',
        arguments: { bookId },
      });
      const ctxData = ctxRes.structuredContent as any;
      expect(ctxData.storySoFar).toContain('Ch1 introduces adaptation.');
      expect(ctxData.storySoFar).not.toContain('SPOILER');

      // 6. Series grouping, shared glossary, and auto-injection into get_chapter_text / get_reading_context
      const setSeriesRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'set_series', bookId, seriesName: 'Spy School', seriesIndex: 1 },
      });
      expect((setSeriesRes.structuredContent as any).book.seriesName).toBe('Spy School');
      expect((setSeriesRes.structuredContent as any).book.seriesIndex).toBe(1);

      const saveGlRes = await client.callTool({
        name: 'save_glossary_terms',
        arguments: {
          bookId,
          items: [
            { source: 'Ben Ripley', target: '班·雷普利', category: 'person', note: '主角' },
            { source: 'SPYDER', target: '蜘蛛組織', category: 'term' },
          ],
        },
      });
      expect((saveGlRes.structuredContent as any).scopeType).toBe('series');
      expect((saveGlRes.structuredContent as any).scopeId).toBe('Spy School');
      expect((saveGlRes.structuredContent as any).savedCount).toBe(2);

      // Case-insensitive upsert updates existing term without duplicating
      await client.callTool({
        name: 'save_glossary_terms',
        arguments: {
          bookId,
          items: [{ source: 'ben ripley', target: '班·瑞普利', category: 'person' }],
        },
      });
      const listGlRes = await client.callTool({
        name: 'reader_annotations',
        arguments: { action: 'list_glossary', bookId },
      });
      const glTerms = (listGlRes.structuredContent as any).terms as any[];
      expect(glTerms).toHaveLength(2);
      expect(glTerms.find((t) => t.source.toLowerCase() === 'ben ripley')?.target).toBe('班·瑞普利');

      // Second book in the same series automatically inherits the series glossary
      const epubPath2 = path.join(tmpDir, 'library', 'book2.epub');
      await createBook(epubPath2, 'Spy School 2: Spy Camp', 'Stuart Gibbs');
      const openRes2 = await client.callTool({
        name: 'open_epub_reader',
        arguments: { filePath: epubPath2, chapterIndex: 0 },
      });
      const openData2 = openRes2.structuredContent as any;
      expect(openData2.book.seriesName).toBe('Spy School');
      expect(openData2.book.seriesIndex).toBe(2);
      const bookId2 = openData2.book.bookId as string;

      const chText2 = await client.callTool({
        name: 'get_chapter_text',
        arguments: { bookId: bookId2, chapterIndex: 0 },
      });
      const chText2Str = (chText2.content as any)[0]?.text as string;
      expect(chText2Str).toContain('[Series Glossary — Spy School');
      expect(chText2Str).toContain('班·瑞普利');
      expect(chText2Str).toContain('SPYDER => 蜘蛛組織');

      const ctxRes2 = await client.callTool({
        name: 'get_reading_context',
        arguments: { bookId: bookId2 },
      });
      const ctxText2Str = (ctxRes2.content as any)[0]?.text as string;
      expect(ctxText2Str).toContain('[Series Glossary — Spy School');

      // Delete glossary term via reader_annotations
      const spyderTerm = glTerms.find((t) => t.source === 'SPYDER');
      const delGlRes = await client.callTool({
        name: 'reader_annotations',
        arguments: { action: 'delete_glossary', bookId, id: spyderTerm.id },
      });
      expect((delGlRes.structuredContent as any).terms).toHaveLength(1);

      // 7. Physical Bookshelves (create, reorder, move whole series, rename, batch AI organize, delete)
      await client.callTool({
        name: 'reader_library',
        arguments: { action: 'create_shelf', shelfName: '冒險小說' },
      });
      await client.callTool({
        name: 'reader_library',
        arguments: { action: 'create_shelf', shelfName: '科學經典' },
      });
      const reorderRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'reorder_shelves', shelfOrder: ['科學經典', '冒險小說'] },
      });
      expect((reorderRes.structuredContent as any).allShelves).toEqual(['科學經典', '冒險小說']);

      const moveSeriesRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'set_series_shelf', seriesName: 'Spy School', shelfName: '冒險小說' },
      });
      const movedItems = (moveSeriesRes.structuredContent as any).items as any[];
      expect(movedItems.filter((b) => b.shelf === '冒險小說')).toHaveLength(2);

      const renameShelfRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'rename_shelf', oldName: '冒險小說', newName: '間諜與冒險' },
      });
      expect((renameShelfRes.structuredContent as any).allShelves).toEqual(['科學經典', '間諜與冒險']);
      expect(
        ((renameShelfRes.structuredContent as any).items as any[]).filter(
          (b) => b.shelf === '間諜與冒險',
        ),
      ).toHaveLength(2);

      const aiOrgRes = await client.callTool({
        name: 'organize_bookshelves',
        arguments: { items: [{ bookId, shelf: '睡前讀物' }] },
      });
      expect((aiOrgRes.structuredContent as any).updatedCount).toBe(1);
      expect((aiOrgRes.structuredContent as any).allShelves).toContain('睡前讀物');

      const delShelfRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'delete_shelf', shelfName: '睡前讀物' },
      });
      expect((delShelfRes.structuredContent as any).movedCount).toBe(1);
      expect(
        ((delShelfRes.structuredContent as any).items as any[]).find((b) => b.bookId === bookId)
          ?.shelf,
      ).toBe('');

      // 7b. Per-book bilingualMode isolation & hide_from_continue
      await client.callTool({
        name: 'reader_chapter',
        arguments: { action: 'save_state', bookId, preferences: { bilingualMode: true } },
      });
      const openBook1Again = await client.callTool({
        name: 'open_epub_reader',
        arguments: { bookId },
      });
      expect((openBook1Again.structuredContent as any).preferences.bilingualMode).toBe(true);

      const openBook2Again = await client.callTool({
        name: 'open_epub_reader',
        arguments: { bookId: bookId2 },
      });
      expect((openBook2Again.structuredContent as any).preferences.bilingualMode).toBe(false);

      const hideRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'hide_from_continue', bookId, hide: true },
      });
      expect(
        ((hideRes.structuredContent as any).items as any[]).find((b) => b.bookId === bookId)
          ?.hideFromContinue,
      ).toBe(true);

      // 7c. Async Newsreader font delivery
      const fontRes = await client.callTool({
        name: 'reader_library',
        arguments: { action: 'get_font' },
      });
      const fontData = fontRes.structuredContent as any;
      expect(fontData.ok).toBe(true);
      expect(fontData.family).toBe('Newsreader');
      expect(fontData.base64.length).toBeGreaterThan(50000);

      // 8. Export Markdown
      const expRes = await client.callTool({
        name: 'reader_annotations',
        arguments: { action: 'export_markdown', bookId },
      });
      const expData = expRes.structuredContent as any;
      expect(expData.ok).toBe(true);
      expect(expData.markdown).toContain('Core thesis!');
      expect(expData.markdown).toContain('meticulous');
      expect(fs.existsSync(expData.outPath)).toBe(true);
    } finally {
      tts.shutdown();
      await client.close();
      await server.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
