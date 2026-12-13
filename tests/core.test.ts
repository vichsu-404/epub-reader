import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { computeBookId, computeUnitId } from '../src/core/identity/hash.ts';
import { normalizeText } from '../src/core/identity/normalize.ts';
import { rematchUnits } from '../src/core/identity/rematch.ts';
import { inferSeriesFromTitle, parseEpub } from '../src/core/ingest/epub.ts';
import { assembleUnits } from '../src/core/ingest/units.ts';
import {
  extractCandidateWordSpans,
  lemmaOf,
  parseRanks,
  rankOf,
} from '../src/core/vocab/word-levels.ts';
import { highlightIntent, segmentText, withMarks } from '../src/core/text/highlight.ts';
import { parseMarkdown } from '../src/core/text/markdown.ts';
import {
  buildAntiSpoilerStorySoFar,
  buildBatchQuotePrompt,
  formatQuoteContextBlocks,
} from '../src/core/ai/context.ts';
import { compareSemver, resolveAppVersion } from '../src/server/services/updates.ts';

async function buildSampleEpub(paraText = 'Natural selection acts slowly through countless generations.'): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Sample Science Book</dc:title>
    <dc:creator>Charles Darwin</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Chapter 1</title></head>
<body>
  <h1>Chapter 1: Variation</h1>
  <p>${paraText}<a epub:type="noteref" href="#fn1">1</a></p>
  <p>Yes.</p>
  <p>Yes.</p>
  <aside epub:type="footnote" id="fn1"><p>Darwin wrote this in 1859.</p></aside>
</body>
</html>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('Core identity & rematch', () => {
  it('derives identical book_id regardless of file path', async () => {
    const a = await computeBookId('On the Origin of Species', 'Charles Darwin');
    const b = await computeBookId('  On  the Origin of Species ', 'Charles   Darwin');
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });

  it('rematches slightly edited paragraphs on re-import', async () => {
    const bookId = await computeBookId('Test', 'Author');
    const oldText = normalizeText('Natural selection acts slowly through countless generations.');
    const newText = normalizeText('Natural selection acts slowly through countless generations!');
    const oldId = await computeUnitId(bookId, 0, oldText);
    const newId = await computeUnitId(bookId, 0, newText);
    expect(oldId).not.toBe(newId);

    const res = rematchUnits(
      [{ unitId: newId, seq: 1, text: newText }],
      [{ unit_id: oldId, seq: 1, text: oldText, is_orphaned: 0 }],
    );
    expect(res.units[0]?.matchedFromUnitId).toBe(oldId);
    expect(res.orphanedUnitIds).toEqual([oldId]);
  });
});

describe('EPUB ingestion with linkedom', () => {
  it('parses metadata, strips note refs into marks, extracts footnotes, and disambiguates duplicate lines', async () => {
    const bytes = await buildSampleEpub();
    const parsed = await parseEpub(bytes, 'fallback');
    expect(parsed.title).toBe('Sample Science Book');
    expect(parsed.author).toBe('Charles Darwin');
    expect(parsed.chapters).toHaveLength(1);

    const bookId = await computeBookId(parsed.title, parsed.author);
    const assembled = await assembleUnits(bookId, parsed);
    // Heading + main para + two "Yes." paragraphs = 4 units with unique IDs
    expect(assembled.units).toHaveLength(4);
    const uniqueIds = new Set(assembled.units.map((u) => u.unitId));
    expect(uniqueIds.size).toBe(4);
    // Note ref stripped from text and preserved as mark linked to footnote
    expect(assembled.units[1]?.text).toBe('Natural selection acts slowly through countless generations.');
    expect(assembled.marks).toHaveLength(1);
    expect(assembled.footnotes).toHaveLength(1);
    expect(assembled.marks[0]?.footnoteUnitId).toBe(assembled.footnotes[0]?.unitId);
  });

  it('infers series name and book number from common title patterns', () => {
    expect(inferSeriesFromTitle('Spy School 1: Spy School')).toEqual({
      seriesName: 'Spy School',
      seriesIndex: 1,
    });
    expect(inferSeriesFromTitle('Spy Camp (Spy School #2)')).toEqual({
      seriesName: 'Spy School',
      seriesIndex: 2,
    });
    expect(inferSeriesFromTitle('Dune, Book 3: Children of Dune')).toEqual({
      seriesName: 'Dune',
      seriesIndex: 3,
    });
    expect(inferSeriesFromTitle('On the Origin of Species')).toEqual({
      seriesName: null,
      seriesIndex: null,
    });
  });

  it('parses EPUB calibre series metadata automatically', async () => {
    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    );
    zip.file(
      'content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Evil Spy School</dc:title>
    <dc:creator>Stuart Gibbs</dc:creator>
    <meta name="calibre:series" content="Spy School"/>
    <meta name="calibre:series_index" content="3"/>
  </metadata>
  <manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="c1"/></spine>
</package>`,
    );
    zip.file('c1.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Ben Ripley returned.</p></body></html>`);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const parsed = await parseEpub(bytes, 'Evil Spy School');
    expect(parsed.seriesName).toBe('Spy School');
    expect(parsed.seriesIndex).toBe(3);
  });

  it('parses real EPUB fixture cleanly if EPUB_TEST_FIXTURE is provided', async () => {
    const realPath = process.env.EPUB_TEST_FIXTURE;
    if (!realPath || !fs.existsSync(realPath)) return;
    const bytes = fs.readFileSync(realPath);
    const parsed = await parseEpub(bytes, 'Fixture');
    const bookId = await computeBookId(parsed.title, parsed.author);
    const assembled = await assembleUnits(bookId, parsed);
    expect(assembled.chapters.length).toBeGreaterThan(0);
    expect(assembled.units.length).toBeGreaterThan(0);
  });
});

describe('Vocab word-levels (50k en-ranks.txt)', () => {
  it('loads clean 50k rank table and extracts candidate spans without common words or names', () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'data/en-ranks.txt'),
      'utf8',
    );
    const ranks = parseRanks(raw);
    expect(ranks.size).toBeGreaterThan(45000);
    expect(ranks.has('xnxx')).toBe(false);
    expect(lemmaOf('marrows', ranks)).toBe('marrow');
    expect(rankOf('marrows', ranks)).toBe(rankOf('marrow', ranks));

    const spans = extractCandidateWordSpans(
      'In London, Darwin observed sublime variation and meticulous adaptations.',
      ranks,
      1000,
    );
    const words = spans.map((s) => s.word);
    expect(words).not.toContain('London');
    expect(words).not.toContain('Darwin');
    expect(words).toContain('sublime');
    expect(words).toContain('meticulous');
  });
});

describe('Highlights, Markdown, and Anti-Spoiler Context', () => {
  it('segments overlapping highlights and inserts footnote marks accurately', () => {
    const segs = segmentText('Hello brave new world', [
      { id: 'h1', start: 6, end: 15, color: 'yellow' },
      { id: 'h2', start: 12, end: 21, color: 'green' },
    ]);
    expect(segs.map((s) => [s.text, s.color])).toEqual([
      ['Hello ', null],
      ['brave ', 'yellow'],
      ['new world', 'green'],
    ]);
    expect(highlightIntent([{ id: 'h1', start: 6, end: 15, color: 'yellow' }], 7, 10, 'yellow')).toBe('remove');
    expect(highlightIntent([{ id: 'h1', start: 6, end: 15, color: 'yellow' }], 7, 10, 'blue')).toBe('recolour');

    const nodes = withMarks(segs, [{ offset: 11, label: '1', footnoteUnitId: 'fn1' }]);
    expect(nodes.some((n) => n.node === 'mark' && n.mark.label === '1')).toBe(true);
  });

  it('rejects javascript: URLs and parses [[id]] note links safely', () => {
    const blocks = parseMarkdown('See [[n-123]] and [bad](javascript:alert(1)) and [ok](https://example.com)');
    expect(blocks).toHaveLength(1);
    const para = blocks[0]!;
    expect(para.kind).toBe('paragraph');
    if (para.kind === 'paragraph') {
      expect(para.spans.some((s) => s.kind === 'link' && s.noteId === 'n-123')).toBe(true);
      expect(para.spans.some((s) => s.kind === 'url' && s.href === 'https://example.com')).toBe(true);
      expect(para.spans.some((s) => s.kind === 'url' && s.href.startsWith('javascript'))).toBe(false);
    }
  });

  it('excludes current and future chapter summaries to prevent spoilers', () => {
    const story = buildAntiSpoilerStorySoFar(2, [
      { chapterIndex: 0, chapterTitle: 'Intro', summary: 'Setup.' },
      { chapterIndex: 1, chapterTitle: 'Ch 2', summary: 'Rising action.' },
      { chapterIndex: 2, chapterTitle: 'Ch 3', summary: 'CURRENT CHAPTER SPOILER' },
      { chapterIndex: 3, chapterTitle: 'Ch 4', summary: 'ENDING SPOILER' },
    ]);
    expect(story).toContain('Setup.');
    expect(story).toContain('Rising action.');
    expect(story).not.toContain('SPOILER');
  });

  it('formats selected quotes/comments into Antigravity model context pills and batch prompt', () => {
    const items = [
      {
        id: 'q1',
        bookId: 'b1',
        bookTitle: 'Evil Spy School',
        chapterIndex: 0,
        chapterTitle: 'Chapter 1',
        paraIndex: 2,
        text: 'We have SO many more books for kids',
        comment: '',
        selected: true,
      },
      {
        id: 'q2',
        bookId: 'b1',
        bookTitle: 'Evil Spy School',
        chapterIndex: 0,
        chapterTitle: 'Chapter 1',
        paraIndex: 5,
        text: 'This should be skipped because unchecked',
        comment: 'ignored',
        selected: false,
      },
      {
        id: 'q3',
        bookId: 'b1',
        bookTitle: 'Evil Spy School',
        chapterIndex: 1,
        chapterTitle: 'Chapter 2',
        paraIndex: 1,
        text: 'Ben Ripley looked around nervously.',
        comment: '這裡的語氣有伏筆嗎？',
        selected: true,
      },
    ];

    const blocks = formatQuoteContextBlocks(items);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?._meta?.['com.google.antigravity/ui']?.label).toContain('Quote · Ch.1 [2]');
    expect(blocks[1]?._meta?.['com.google.antigravity/ui']?.label).toContain('Comment · Ch.2 [1]');
    expect(blocks[1]?.text).toContain('備註／問題：這裡的語氣有伏筆嗎？');

    const prompt = buildBatchQuotePrompt(items, '請比較這兩段語氣');
    expect(prompt).toContain('2 則引用／備註');
    expect(prompt).toContain('We have SO many more books for kids');
    expect(prompt).toContain('這裡的語氣有伏筆嗎？');
    expect(prompt).toContain('請比較這兩段語氣');
    expect(prompt).not.toContain('This should be skipped');
  });

  it('compares semver versions and resolves local app version offline', () => {
    expect(compareSemver('0.5.0', '0.4.1')).toBe(1);
    expect(compareSemver('v0.10.0', '0.4.1')).toBe(1);
    expect(compareSemver('v0.4.1', '0.4.1')).toBe(0);
    expect(compareSemver('0.4.0', '0.4.1')).toBe(-1);
    expect(compareSemver('1.0.0', '0.9.9')).toBe(1);
    expect(resolveAppVersion(path.resolve(process.cwd(), 'src'))).toBe('0.4.2');
  });
});
