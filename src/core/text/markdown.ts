/**
 * Safe structured Markdown parser (ported from Thoth).
 * Produces typed AST spans instead of raw HTML, preventing XSS and unsafe schemes.
 */

export type Span =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'bold'; readonly text: string }
  | { readonly kind: 'quote'; readonly text: string }
  | { readonly kind: 'link'; readonly noteId: string }
  | { readonly kind: 'url'; readonly text: string; readonly href: string };

export type Block =
  | { readonly kind: 'paragraph'; readonly spans: Span[] }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: Span[][] }
  | { readonly kind: 'heading'; readonly level: number; readonly spans: Span[] }
  | { readonly kind: 'quote'; readonly spans: Span[] };

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\][\s]+\]\]|\[[^\][]+\]\([^()\s]+\))/g;
const LINK_PIECE = /^\[\[[^\][\s]+\]\]$/;
const URL_PIECE = /^\[([^\][]+)\]\(([^()\s]+)\)$/;
const SAFE_SCHEME = /^https?:\/\//i;

export function parseSpans(line: string): Span[] {
  const spans: Span[] = [];
  for (const piece of line.split(INLINE)) {
    if (piece.length === 0) continue;

    if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) {
      spans.push({ kind: 'bold', text: piece.slice(2, -2) });
    } else if (piece.startsWith('`') && piece.endsWith('`') && piece.length > 2) {
      spans.push({ kind: 'quote', text: piece.slice(1, -1) });
    } else if (LINK_PIECE.test(piece)) {
      spans.push({ kind: 'link', noteId: piece.slice(2, -2) });
    } else {
      const url = URL_PIECE.exec(piece);
      if (url && SAFE_SCHEME.test(url[2] ?? '')) {
        spans.push({ kind: 'url', text: url[1] ?? '', href: url[2] ?? '' });
      } else {
        spans.push({ kind: 'text', text: piece });
      }
    }
  }
  return spans;
}

const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const QUOTE = /^\s*>(?:\s(.*))?$/;

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let items: string[] = [];
  let ordered = false;
  let quoted: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: 'paragraph', spans: parseSpans(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = () => {
    if (items.length === 0) return;
    blocks.push({ kind: 'list', ordered, items: items.map(parseSpans) });
    items = [];
  };
  const flushQuote = () => {
    if (quoted.length === 0) return;
    blocks.push({ kind: 'quote', spans: parseSpans(quoted.join(' ').trim()) });
    quoted = [];
  };

  for (const line of source.split('\n')) {
    const quote = QUOTE.exec(line);
    if (quote) {
      flushList();
      flushParagraph();
      quoted.push(quote[1] ?? '');
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushQuote();
      flushList();
      flushParagraph();
      blocks.push({
        kind: 'heading',
        level: Math.min(heading[1]?.length ?? 1, 3),
        spans: parseSpans(heading[2] ?? ''),
      });
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (bullet || numbered) {
      flushQuote();
      flushParagraph();
      const nowOrdered = numbered !== null;
      if (items.length > 0 && nowOrdered !== ordered) flushList();
      ordered = nowOrdered;
      items.push((bullet ?? numbered)?.[1] ?? '');
      continue;
    }

    if (line.trim().length === 0) {
      flushQuote();
      flushList();
      flushParagraph();
      continue;
    }

    flushQuote();
    flushList();
    paragraph.push(line.trim());
  }

  flushQuote();
  flushList();
  flushParagraph();
  return blocks;
}
