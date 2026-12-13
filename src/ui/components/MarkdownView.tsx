import { parseMarkdown } from '../../core/text/markdown.ts';
import type { Span } from '../../core/text/markdown.ts';
import { mcpApp } from '../api.ts';

function renderSpans(spans: readonly Span[]) {
  return spans.map((s, i) => {
    switch (s.kind) {
      case 'bold':
        return <strong key={i}>{s.text}</strong>;
      case 'quote':
        return <code key={i}>{s.text}</code>;
      case 'link':
        return (
          <span key={i} class="badge-pill" title={`筆記連結 ${s.noteId}`}>
            [[{s.noteId}]]
          </span>
        );
      case 'url':
        return (
          <a
            key={i}
            href={s.href}
            style="color:var(--accent-text)"
            onClick={(e) => {
              e.preventDefault();
              void mcpApp.openLink({ url: s.href }).catch(() => window.open(s.href, '_blank'));
            }}
          >
            {s.text}
          </a>
        );
      default:
        return s.text;
    }
  });
}

export function MarkdownView({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div class="md-view">
      {blocks.map((block, i) => {
        if (block.kind === 'heading') {
          if (block.level === 1) return <h1 key={i}>{renderSpans(block.spans)}</h1>;
          if (block.level === 2) return <h2 key={i}>{renderSpans(block.spans)}</h2>;
          return <h3 key={i}>{renderSpans(block.spans)}</h3>;
        }
        if (block.kind === 'quote') {
          return <blockquote key={i}>{renderSpans(block.spans)}</blockquote>;
        }
        if (block.kind === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag key={i}>
              {block.items.map((item, idx) => (
                <li key={idx}>{renderSpans(item)}</li>
              ))}
            </Tag>
          );
        }
        return <p key={i}>{renderSpans(block.spans)}</p>;
      })}
    </div>
  );
}
