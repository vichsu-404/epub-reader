import { levelOf } from '../../core/vocab/word-levels.ts';
import type { ChapterPayload, Preferences, WordMark } from '../../shared/types.ts';

export interface ActiveWordLevelSpan {
  readonly start: number;
  readonly end: number;
  readonly level: 'new' | 'learning';
}

/**
 * Computes active vocabulary-level spans per unit for inline rendering.
 * Rendering as inline `<span>` instead of `CSS.highlights` avoids Chromium's
 * HighlightOverlay glyph-clipping bug on italic/oblique characters while
 * keeping character offsets 100% invariant.
 */
export function computeChapterWordLevels(
  ch: ChapterPayload | null,
  prefs: Preferences,
  marks: Record<string, WordMark>,
): Map<string, ActiveWordLevelSpan[]> {
  const map = new Map<string, ActiveWordLevelSpan[]>();
  if (!ch) return map;

  const size = prefs.wordLevelsEnabled ? prefs.wordLevelSize : null;
  const hasMarks = Object.keys(marks).length > 0;
  if (size === null && !hasMarks) return map;

  const seenLemmas = new Set<string>();
  for (const unit of ch.units) {
    if (unit.wordSpans.length === 0) continue;
    const active: ActiveWordLevelSpan[] = [];
    for (const span of unit.wordSpans) {
      const mark = marks[span.lemma];
      const level = levelOf(span.rank, size, mark);
      if (!level) continue;

      if (level === 'new' && prefs.vocabDedupe) {
        if (seenLemmas.has(span.lemma)) continue;
        seenLemmas.add(span.lemma);
      }

      active.push({ start: span.start, end: span.end, level });
    }
    if (active.length > 0) {
      active.sort((a, b) => a.start - b.start);
      map.set(unit.unitId, active);
    }
  }
  return map;
}
