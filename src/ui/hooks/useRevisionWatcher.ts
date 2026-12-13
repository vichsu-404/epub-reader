import { useEffect } from 'preact/hooks';
import { callTool } from '../api.ts';
import { book, bookGuide, chapter, glossaryTerms, showToast, view, wordMarks } from '../state.ts';

/**
 * Watches current chapter revision in SQLite so when the AI companion saves
 * translations, paragraph notes, or a book guide, the reader patches cleanly in place
 * without resetting scroll position or stopping audiobook playback.
 */
export function useRevisionWatcher(): void {
  useEffect(() => {
    const timer = setInterval(async () => {
      if (view.value !== 'reader') return;
      const b = book.value;
      const ch = chapter.value;
      if (!b || !ch) return;

      try {
        const sc = await callTool('reader_chapter', {
          action: 'revision',
          bookId: b.bookId,
          chapterIndex: ch.chapterIndex,
        });
        if (sc.translationSummary) {
          const prev = b.translationSummary?.translatedChapters ?? 0;
          const next = sc.translationSummary.translatedChapters ?? 0;
          const prevKeys = Object.keys(b.translationSummary?.byChapter ?? {}).length;
          const nextKeys = Object.keys(sc.translationSummary.byChapter ?? {}).length;
          if (prev !== next || prevKeys !== nextKeys) {
            book.value = { ...b, translationSummary: sc.translationSummary };
          }
        }
        if (typeof sc.glossaryCount === 'number' && sc.glossaryCount !== glossaryTerms.value.length) {
          const gl = await callTool('reader_annotations', {
            action: 'list_glossary',
            bookId: b.bookId,
          });
          if (Array.isArray(gl.terms)) glossaryTerms.value = gl.terms;
        }
        if (typeof sc.revision === 'number' && sc.revision > ch.revision) {
          const fresh = await callTool('reader_chapter', {
            action: 'get',
            bookId: b.bookId,
            chapterIndex: ch.chapterIndex,
          });
          if (fresh.chapter) {
            chapter.value = fresh.chapter;
            if (fresh.chapter.wordMarks) wordMarks.value = fresh.chapter.wordMarks;
            showToast('已同步最新翻譯與筆記');
          }
        }
        if (sc.hasGuide && sc.bookGuideLength !== bookGuide.value.length) {
          const loaded = await callTool('reader_library', {
            action: 'load',
            bookId: b.bookId,
            chapterIndex: ch.chapterIndex,
          });
          if (typeof loaded.bookGuide === 'string') {
            bookGuide.value = loaded.bookGuide;
          }
        }
      } catch {
        // silent poll retry
      }
    }, 3500);

    return () => clearInterval(timer);
  }, []);
}
