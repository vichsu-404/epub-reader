import JSZip from 'jszip';
import { DOMParser, parseHTML } from 'linkedom';
import type { UnitKind } from '../../shared/types.ts';
import { NO_PRESENTATION, parseStylesheet, resolvePresentation } from './css.ts';
import type { StyleRule } from './css.ts';
import type { RawMark } from './marks.ts';
import { MAX_FIGURE_BYTES } from './units.ts';
import type {
  ParsedBlock,
  ParsedBook,
  ParsedChapter,
  ParsedFootnote,
  ParsedImage,
  ParsedImageBlock,
  ParsedTextBlock,
} from './units.ts';

const CONTAINER_PATH = 'META-INF/container.xml';
const NCX_MEDIA_TYPE = 'application/x-dtbncx+xml';
const NOTE_ROLES = new Set(['doc-noteref', 'doc-backlink']);
const NOTE_BODY_ROLES = new Set(['doc-footnote', 'doc-endnote']);
const NOTE_BODY_TYPES = new Set(['footnote', 'endnote', 'rearnote']);
const NOTE_LINK_CLASS = /(?:foot|end)note-?(?:link|ref)|noteref/i;
const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote';
const SKIP_ANCESTOR_SELECTOR = 'nav, aside, footer, header, figure, figcaption, table';
const IMAGE_SKIP_ANCESTOR_SELECTOR = 'nav, aside, footer, header, table';
const MIN_BLOCK_LENGTH = 2;

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

export class EpubParseError extends Error {}

function parseXmlDoc(source: string): Document {
  return new DOMParser().parseFromString(source, 'text/xml') as unknown as Document;
}

function parseContentDoc(source: string): Document {
  // Expand XHTML self-closing non-void tags (like <a id="p1"/>) before HTML5 parse
  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const safeHtml = source.replace(/<([a-zA-Z][a-zA-Z0-9:-]*)(\b[^>]*?)\s*\/>/g, (full, tag, attrs) => {
    if (voidTags.has(String(tag).toLowerCase())) return full;
    return `<${tag}${attrs}></${tag}>`;
  });
  return parseHTML(safeHtml).document as unknown as Document;
}

function resolvePath(basePath: string, relative: string): string {
  const decoded = (() => {
    try {
      return decodeURIComponent(relative);
    } catch {
      return relative;
    }
  })();
  const base = basePath.slice(0, basePath.lastIndexOf('/') + 1);
  const segments = `${base}${decoded}`.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (segment === '.' || segment === '') continue;
    if (segment === '..') resolved.pop();
    else resolved.push(segment);
  }
  return resolved.join('/');
}

function stripFragment(href: string): string {
  const hash = href.indexOf('#');
  const clean = hash === -1 ? href : href.slice(0, hash);
  const q = clean.indexOf('?');
  return q === -1 ? clean : clean.slice(0, q);
}

function elementKind(tagName: string): UnitKind {
  if (/^h[1-6]$/.test(tagName)) return 'heading';
  if (tagName === 'li') return 'list_item';
  if (tagName === 'blockquote') return 'quote';
  return 'paragraph';
}

function attributeTokens(value: string | null): string[] {
  return value ? value.trim().split(/\s+/) : [];
}

function getEpubType(element: Element): string | null {
  return element.getAttribute('epub:type') ?? element.getAttribute('type');
}

export function isNoteReference(element: Element): boolean {
  if (element.tagName.toLowerCase() !== 'a') return false;
  const roles = attributeTokens(element.getAttribute('role'));
  if (roles.some((role) => NOTE_ROLES.has(role))) return true;
  if (attributeTokens(getEpubType(element)).includes('noteref')) return true;
  return NOTE_LINK_CLASS.test(element.getAttribute('class') ?? '');
}

function blockTextWithMarks(element: Element): { text: string; marks: RawMark[] } {
  let text = '';
  const marks: RawMark[] = [];

  const walk = (node: Element): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === TEXT_NODE) {
        text += child.nodeValue ?? '';
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style') continue;

      if (!isNoteReference(el)) {
        walk(el);
        continue;
      }

      const href = el.getAttribute('href') ?? '';
      const hash = href.indexOf('#');
      if (hash === -1) continue;

      marks.push({
        rawOffset: text.length,
        label: (el.textContent ?? '').trim(),
        target: href.slice(hash + 1),
      });
    }
  };

  walk(element);
  return { text, marks };
}

function extractFootnotes(doc: Document): ParsedFootnote[] {
  const found: ParsedFootnote[] = [];
  for (const aside of Array.from(doc.querySelectorAll('aside, [role="doc-footnote"], [role="doc-endnote"]'))) {
    const epubType = getEpubType(aside);
    const roles = attributeTokens(aside.getAttribute('role'));
    const isNote =
      attributeTokens(epubType).some((t) => NOTE_BODY_TYPES.has(t)) ||
      roles.some((r) => NOTE_BODY_ROLES.has(r));

    const id = aside.getAttribute('id');
    if (!isNote || !id) continue;

    const text = blockTextWithMarks(aside).text.trim();
    if (text.length < MIN_BLOCK_LENGTH) continue;
    found.push({ anchorId: id, text });
  }
  return found;
}

async function readZipEntry(zip: JSZip, entryPath: string): Promise<JSZip.JSZipObject | null> {
  return zip.file(entryPath) ?? zip.file(decodeURIComponent(entryPath)) ?? null;
}

async function readText(zip: JSZip, entryPath: string): Promise<string> {
  const file = await readZipEntry(zip, entryPath);
  if (!file) throw new EpubParseError(`missing entry: ${entryPath}`);
  return file.async('string');
}

async function documentStyleRules(
  zip: JSZip,
  doc: Document,
  documentPath: string,
  cache: Map<string, StyleRule[]>,
): Promise<StyleRule[]> {
  const rules: StyleRule[] = [];
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"]'))) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const cssPath = resolvePath(documentPath, stripFragment(href));
    let sheet = cache.get(cssPath);
    if (!sheet) {
      try {
        sheet = parseStylesheet(await readText(zip, cssPath));
      } catch {
        sheet = [];
      }
      cache.set(cssPath, sheet);
    }
    for (const rule of sheet) rules.push({ ...rule, order: rules.length });
  }

  for (const style of Array.from(doc.querySelectorAll('style'))) {
    for (const rule of parseStylesheet(style.textContent ?? '')) {
      rules.push({ ...rule, order: rules.length });
    }
  }
  return rules;
}

function imageBlock(element: Element, documentPath: string): ParsedImageBlock | null {
  if (element.parentElement?.closest(IMAGE_SKIP_ANCESTOR_SELECTOR)) return null;
  if (element.closest('[hidden]')) return null;
  const src = element.getAttribute('src');
  if (!src || /^https?:\/\//i.test(src) || src.startsWith('data:')) return null;
  const alt = element.getAttribute('alt')?.trim();
  return {
    kind: 'image',
    src: resolvePath(documentPath, stripFragment(src)),
    alt: alt && alt.length > 0 ? alt : null,
  };
}

function extractBlocks(
  doc: Document,
  rules: readonly StyleRule[],
  documentPath: string,
): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  for (const element of Array.from(doc.querySelectorAll(`${BLOCK_SELECTOR}, img`))) {
    const tag = element.tagName.toLowerCase();
    if (tag === 'img') {
      const fig = imageBlock(element, documentPath);
      if (fig) blocks.push(fig);
      continue;
    }

    if (element.querySelector(BLOCK_SELECTOR)) continue;
    if (element.parentElement?.closest(SKIP_ANCESTOR_SELECTOR)) continue;
    if (element.closest('[hidden]')) continue;

    const { text, marks } = blockTextWithMarks(element);
    if (text.trim().length < MIN_BLOCK_LENGTH) continue;

    blocks.push({
      kind: elementKind(tag),
      text,
      marks,
      presentation:
        rules.length === 0
          ? NO_PRESENTATION
          : resolvePresentation(rules, {
              tag,
              classes: (element.getAttribute('class') ?? '')
                .trim()
                .split(/\s+/)
                .filter((n) => n.length > 0),
              inlineStyle: element.getAttribute('style'),
            }),
    });
  }
  return blocks;
}

async function findOpfPath(zip: JSZip): Promise<string> {
  const xml = await readText(zip, CONTAINER_PATH);
  const container = parseXmlDoc(xml);
  const fullPath =
    container.querySelector('rootfile')?.getAttribute('full-path') ??
    xml.match(/full-path\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!fullPath) throw new EpubParseError('container.xml has no rootfile');
  return fullPath;
}

function findMetadataText(opfXml: string, opf: Document, localName: string): string | null {
  const byNs = opf.getElementsByTagName(`dc:${localName}`)[0]?.textContent?.trim();
  if (byNs) return byNs;
  const byLocal = opf.getElementsByTagName(localName)[0]?.textContent?.trim();
  if (byLocal) return byLocal;
  const re = new RegExp(`<dc:${localName}\\b[^>]*>([\\s\\S]*?)<\\/dc:${localName}>`, 'i');
  const m = opfXml.match(re);
  if (m?.[1]) return m[1].replace(/<[^>]+>/g, '').trim() || null;
  return null;
}

async function readTocTitles(
  zip: JSZip,
  opf: Document,
  opfPath: string,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const record = (basePath: string, src: string | null, text: string | null | undefined) => {
    const label = text?.replace(/\s+/g, ' ').trim();
    if (!src || !label) return;
    const resolved = resolvePath(basePath, stripFragment(src));
    if (!titles.has(resolved)) titles.set(resolved, label);
  };

  for (const item of Array.from(opf.querySelectorAll('manifest > item, item'))) {
    const href = item.getAttribute('href');
    if (!href) continue;
    const mediaType = item.getAttribute('media-type') ?? '';
    const properties = attributeTokens(item.getAttribute('properties'));
    const isNcx = mediaType === NCX_MEDIA_TYPE || href.toLowerCase().endsWith('.ncx');
    const isNav = properties.includes('nav') || href.toLowerCase().includes('toc.xhtml');
    if (!isNcx && !isNav) continue;

    const tocPath = resolvePath(opfPath, href);
    try {
      const source = await readText(zip, tocPath);
      if (isNcx) {
        const ncx = parseXmlDoc(source);
        for (const point of Array.from(ncx.querySelectorAll('navPoint'))) {
          record(
            tocPath,
            point.querySelector('content')?.getAttribute('src') ?? null,
            point.querySelector('navLabel > text, text')?.textContent,
          );
        }
      } else {
        const nav = parseContentDoc(source);
        for (const anchor of Array.from(nav.querySelectorAll('nav a[href], a[href]'))) {
          record(tocPath, anchor.getAttribute('href'), anchor.textContent);
        }
      }
    } catch {
      continue;
    }
  }
  return titles;
}

const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

function base64ByteSize(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length * 3) / 4 - padding;
}

async function readImages(
  zip: JSZip,
  chapters: readonly ParsedChapter[],
  mediaTypeByPath: ReadonlyMap<string, string>,
): Promise<Map<string, ParsedImage>> {
  const images = new Map<string, ParsedImage>();
  const paths = new Set(
    chapters.flatMap((chapter) =>
      chapter.blocks
        .filter((b): b is ParsedImageBlock => b.kind === 'image')
        .map((b) => b.src),
    ),
  );

  for (const imgPath of paths) {
    const file = await readZipEntry(zip, imgPath);
    if (!file) continue;
    const data = await file.async('base64');
    const byteSize = base64ByteSize(data);
    if (byteSize > MAX_FIGURE_BYTES) continue;
    const ext = imgPath.slice(imgPath.lastIndexOf('.') + 1).toLowerCase();
    const mediaType =
      mediaTypeByPath.get(imgPath) ?? MEDIA_TYPE_BY_EXTENSION[ext] ?? 'application/octet-stream';
    images.set(imgPath, { mediaType, data, byteSize });
  }
  return images;
}

async function readCover(
  zip: JSZip,
  opf: Document,
  opfPath: string,
): Promise<ParsedImage | null> {
  const items = Array.from(opf.querySelectorAll('manifest > item, item'));
  const isImage = (item: Element) => (item.getAttribute('media-type') ?? '').startsWith('image/');

  const byProperties = items.find(
    (item) => attributeTokens(item.getAttribute('properties')).includes('cover-image') && isImage(item),
  );

  const metaEl = Array.from(opf.querySelectorAll('meta')).find(
    (m) => (m.getAttribute('name') ?? '').toLowerCase() === 'cover',
  );
  const metaId = metaEl?.getAttribute('content');
  const byMeta = metaId
    ? items.find((item) => item.getAttribute('id') === metaId && isImage(item))
    : undefined;

  const byName = items.find((item) => {
    const href = item.getAttribute('href') ?? '';
    const base = href.slice(href.lastIndexOf('/') + 1);
    return isImage(item) && /^cover\b|^cover\./i.test(base);
  });

  const chosen = byProperties ?? byMeta ?? byName;
  const href = chosen?.getAttribute('href');
  if (!href) return null;

  const file = await readZipEntry(zip, resolvePath(opfPath, stripFragment(href)));
  if (!file) return null;

  const data = await file.async('base64');
  const byteSize = base64ByteSize(data);
  if (byteSize > MAX_FIGURE_BYTES) return null;

  const ext = href.slice(href.lastIndexOf('.') + 1).toLowerCase();
  const mediaType =
    chosen?.getAttribute('media-type') || MEDIA_TYPE_BY_EXTENSION[ext] || 'image/jpeg';
  return { mediaType, data, byteSize };
}

export function inferSeriesFromTitle(title: string): {
  seriesName: string | null;
  seriesIndex: number | null;
} {
  const clean = title.trim();
  // Pattern 1: "Spy School 1: Spy School" / "Dune Book 2: Messiah" / "Series #3 - Subtitle"
  const m1 = clean.match(/^(.+?)\s+(?:(?:book|vol\.?|volume|part|#)\s*)?(\d+(?:\.\d+)?)\s*[:：\-—–]/i);
  if (m1?.[1] && m1[2]) {
    const name = m1[1].replace(/[,\-—–:：]+$/, '').trim();
    const idx = Number.parseFloat(m1[2]);
    if (name.length >= 2 && Number.isFinite(idx) && idx > 0 && idx < 200) {
      return { seriesName: name, seriesIndex: idx };
    }
  }
  // Pattern 2: "Title (Series Name, Book 2)" or "Title (Series Name #2)"
  const m2 = clean.match(/\(([^()]+?)(?:,\s*|\s+)(?:book\s*|vol\.?\s*|#)?(\d+(?:\.\d+)?)\)\s*$/i);
  if (m2?.[1] && m2[2]) {
    const name = m2[1].replace(/[,\-—–:：]+$/, '').trim();
    const idx = Number.parseFloat(m2[2]);
    if (name.length >= 2 && Number.isFinite(idx) && idx > 0 && idx < 200) {
      return { seriesName: name, seriesIndex: idx };
    }
  }
  return { seriesName: null, seriesIndex: null };
}

function extractSeriesMetadata(
  opf: Document,
  title: string,
): { seriesName: string | null; seriesIndex: number | null } {
  let seriesName: string | null = null;
  let seriesIndex: number | null = null;

  for (const meta of Array.from(opf.querySelectorAll('meta'))) {
    const nameAttr = (meta.getAttribute('name') ?? '').toLowerCase();
    const propAttr = (meta.getAttribute('property') ?? '').toLowerCase();
    if (nameAttr === 'calibre:series') {
      const val = meta.getAttribute('content')?.trim();
      if (val) seriesName = val;
    } else if (nameAttr === 'calibre:series_index') {
      const n = Number.parseFloat(meta.getAttribute('content') ?? '');
      if (Number.isFinite(n)) seriesIndex = n;
    } else if (propAttr === 'belongs-to-collection' && !seriesName) {
      const val = meta.textContent?.trim();
      if (val) seriesName = val;
    } else if (propAttr === 'group-position' && seriesIndex === null) {
      const n = Number.parseFloat(meta.textContent ?? '');
      if (Number.isFinite(n)) seriesIndex = n;
    }
  }

  if (!seriesName) {
    return inferSeriesFromTitle(title);
  }
  return { seriesName, seriesIndex };
}

export async function parseEpub(
  bytes: ArrayBuffer | Uint8Array,
  fallbackTitle: string,
): Promise<ParsedBook> {
  const zip = await JSZip.loadAsync(bytes);
  const opfPath = await findOpfPath(zip);
  const opfXml = await readText(zip, opfPath);
  const opf = parseXmlDoc(opfXml);

  const title = findMetadataText(opfXml, opf, 'title') || fallbackTitle;
  const author = findMetadataText(opfXml, opf, 'creator');
  const { seriesName, seriesIndex } = extractSeriesMetadata(opf, title);

  const hrefById = new Map<string, string>();
  const mediaTypeByPath = new Map<string, string>();
  for (const item of Array.from(opf.querySelectorAll('manifest > item, item'))) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') ?? '';
    if (!id || !href) continue;

    const resolved = resolvePath(opfPath, href);
    if (mediaType.startsWith('image/')) mediaTypeByPath.set(resolved, mediaType);
    if (!/xhtml|html/.test(mediaType) && !/\.x?html?$/i.test(resolved)) continue;
    hrefById.set(id, resolved);
  }

  const tocTitles = await readTocTitles(zip, opf, opfPath);
  const styleCache = new Map<string, StyleRule[]>();

  const chapters: ParsedChapter[] = [];
  let leading: ParsedBlock[] = [];

  for (const itemref of Array.from(opf.querySelectorAll('spine > itemref, itemref'))) {
    if (itemref.getAttribute('linear') === 'no') continue;
    const itemPath = hrefById.get(itemref.getAttribute('idref') ?? '');
    if (!itemPath) continue;

    let rawDoc: string;
    try {
      rawDoc = await readText(zip, itemPath);
    } catch {
      continue;
    }

    const doc = parseContentDoc(rawDoc);
    const rules = await documentStyleRules(zip, doc, itemPath, styleCache);
    const blocks = extractBlocks(doc, rules, itemPath);
    if (blocks.length === 0) continue;

    if (!blocks.some((b) => b.kind !== 'image')) {
      const previous = chapters.at(-1);
      if (previous) previous.blocks.push(...blocks);
      else leading.push(...blocks);
      continue;
    }

    const heading = blocks.find((b): b is ParsedTextBlock => b.kind === 'heading');
    const rawTitle =
      tocTitles.get(itemPath) ??
      (heading?.text.replace(/\s+/g, ' ').trim() || doc.title?.trim() || null);

    chapters.push({
      title: rawTitle,
      blocks: leading.length > 0 ? [...leading, ...blocks] : blocks,
      footnotes: extractFootnotes(doc),
    });
    leading = [];
  }

  if (chapters.length === 0) {
    throw new EpubParseError('no readable content found in spine');
  }

  return {
    title,
    author,
    seriesName,
    seriesIndex,
    chapters,
    images: await readImages(zip, chapters, mediaTypeByPath),
    cover: await readCover(zip, opf, opfPath),
  };
}
