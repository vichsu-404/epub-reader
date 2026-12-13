import { useState } from 'preact/hooks';
import { callTool, loadChapter } from '../api.ts';
import { book, chapter, jumpTarget, searchOpen } from '../state.ts';

export function SearchOverlay() {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [searched, setSearched] = useState(false);

  if (!searchOpen.value) return null;
  const activeBook = book.value;
  const ch = chapter.value;

  const runSearch = async () => {
    const q = query.trim();
    if (!q || !activeBook) return;
    setLoading(true);
    setSearched(true);
    try {
      const sc = await callTool('reader_chapter', {
        action: 'search',
        bookId: activeBook.bookId,
        query: q,
      });
      setResults(sc.results ?? []);
    } finally {
      setLoading(false);
    }
  };

  const jumpHit = async (hit: any) => {
    searchOpen.value = false;
    if (!ch || ch.chapterIndex !== hit.chapterIndex) {
      await loadChapter(hit.chapterIndex, false);
    }
    jumpTarget.value = { paraIndex: hit.paraIndex, highlightText: null, ts: Date.now() };
  };

  return (
    <div class="search-overlay" onMouseDown={(e) => e.stopPropagation()}>
      <div class="input-row">
        <input
          class="text-input"
          type="text"
          value={query}
          autoFocus
          placeholder="搜尋全書關鍵字…"
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && void runSearch()}
        />
        <button class="btn btn-primary" disabled={loading} onClick={() => void runSearch()}>
          {loading ? '搜尋中' : '搜尋'}
        </button>
      </div>

      <div class="search-results">
        {searched && !loading && results.length === 0 && (
          <div style="font-size:12px;color:var(--text-secondary);padding:6px">找不到相符的段落。</div>
        )}
        {results.map((r, i) => (
          <button key={`${r.unitId}-${i}`} class="search-hit" onClick={() => void jumpHit(r)}>
            <div style="font-size:11px;font-weight:600;color:var(--accent-text);margin-bottom:2px">
              第 {r.chapterIndex + 1} 章 · {r.chapterTitle} (#{r.paraIndex})
            </div>
            <div>{r.snippet}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
