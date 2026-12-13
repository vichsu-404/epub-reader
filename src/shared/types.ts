export type UnitKind = 'paragraph' | 'heading' | 'list_item' | 'quote';
export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';
export type BilingualLayout = 'stacked' | 'peek' | 'split';
export type ThemeMode = 'system' | 'sepia' | 'dark';
export type FontFamily = 'serif' | 'charter' | 'sans';
export type DictAutoPronounce = 'off' | 'uk' | 'us';
export type PenInkColor = 'blue' | 'amber' | 'green' | 'rose';
export type TtsEngine = 'kokoro' | 'qwen3';
export type WordMark = 'known' | 'learning';
export type WordLevel = 'new' | 'learning';

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  'yellow',
  'green',
  'blue',
  'pink',
];

export type TextAlign = 'left' | 'right' | 'center' | 'justify';
export type TextIndent = 'first-line' | 'hanging';
export type FontStyle = 'italic';

export interface BlockPresentation {
  readonly textAlign: TextAlign | null;
  readonly textIndent: TextIndent | null;
  readonly fontStyle: FontStyle | null;
}

export interface Preferences {
  fontSize: number;
  fontFamily: FontFamily;
  lineHeight: number;
  themeMode: ThemeMode;
  bilingualMode: boolean;
  bilingualLayout: BilingualLayout;
  wordLevelsEnabled: boolean;
  wordLevelSize: number;
  vocabFocusMode: boolean;
  vocabDedupe: boolean;
  clickWordLookup: boolean;
  arrowKeyMode: 'page' | 'chapter';
  dictAutoPronounce: DictAutoPronounce;
  ttsEngine: TtsEngine;
  ttsVoiceKokoro: string;
  ttsVoiceQwen3: string;
  ttsStyleQwen3: string;
  ttsSpeed: number;
  ttsReadChinese: boolean;
  penColor: PenInkColor;
  penWidth: number;
  penOpacity: number;
  penHoldMs: number;
}

export const DEFAULT_PREFERENCES: Preferences = {
  fontSize: 17,
  fontFamily: 'serif',
  lineHeight: 1.85,
  themeMode: 'system',
  bilingualMode: false,
  bilingualLayout: 'stacked',
  wordLevelsEnabled: true,
  wordLevelSize: 4000,
  vocabFocusMode: false,
  vocabDedupe: true,
  clickWordLookup: true,
  arrowKeyMode: 'page',
  dictAutoPronounce: 'off',
  ttsEngine: 'kokoro',
  ttsVoiceKokoro: 'bm_george',
  ttsVoiceQwen3: 'Ryan',
  ttsStyleQwen3: 'narrator',
  ttsSpeed: 1.0,
  ttsReadChinese: false,
  penColor: 'blue',
  penWidth: 4,
  penOpacity: 0.38,
  penHoldMs: 1500,
};

export interface ChapterMeta {
  chapterIndex: number;
  title: string;
}

export interface TranslationSummary {
  translatedChapters: number;
  totalChapters: number;
  byChapter: Record<number, number>;
}

export interface BookMeta {
  bookId: string;
  filePath: string;
  title: string;
  author: string;
  seriesName: string;
  seriesIndex: number | null;
  shelf: string;
  coverDataUrl?: string | null;
  totalChapters: number;
  chapters: ChapterMeta[];
  translationSummary?: TranslationSummary;
  sessionId?: string | null;
  sessionTitle?: string | null;
}

export type GlossaryCategory = 'person' | 'place' | 'term' | 'style';

export interface GlossaryTermDTO {
  id: string;
  scopeType: 'series' | 'book';
  scopeId: string;
  source: string;
  target: string;
  category: GlossaryCategory;
  note: string;
  updatedAt: number;
}

export interface WordSpanInfo {
  word: string;
  lemma: string;
  start: number;
  end: number;
  rank: number | null;
}

export interface UnitMarkDTO {
  offset: number;
  label: string;
  footnoteUnitId: string | null;
}

export interface ChapterUnitDTO {
  unitId: string;
  paraIndex: number;
  seq: number;
  kind: UnitKind;
  text: string;
  presentation: BlockPresentation;
  marks: UnitMarkDTO[];
  translation: string | null;
  wordSpans: WordSpanInfo[];
}

export interface ChapterFigureDTO {
  unitId: string;
  seq: number;
  alt: string | null;
  dataUrl: string;
}

export interface ChapterFootnoteDTO {
  unitId: string;
  seq: number;
  label: string | null;
  text: string;
}

export interface HighlightDTO {
  id: string;
  bookId: string;
  unitId: string;
  chapterIndex: number;
  chapterTitle: string;
  paraIndex: number;
  startOffset: number;
  endOffset: number;
  text: string;
  color: HighlightColor;
  note: string;
  createdAt: number;
}

export interface ParaNoteDTO {
  id: string;
  bookId: string;
  unitId: string;
  chapterIndex: number;
  paraIndex: number;
  text: string;
  createdAt: number;
}

export interface VocabDTO {
  id: string;
  bookId: string;
  word: string;
  lemma: string;
  meaning: string;
  context: string;
  chapterIndex: number;
  chapterTitle: string;
  unitId: string | null;
  createdAt: number;
}

export interface ChapterPayload {
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  totalChapters: number;
  title: string;
  revision: number;
  wordCount: number;
  estimatedMinutes: number;
  units: ChapterUnitDTO[];
  figures: ChapterFigureDTO[];
  footnotes: ChapterFootnoteDTO[];
  highlights: HighlightDTO[];
  paraNotes: Record<string, ParaNoteDTO[]>;
  wordMarks: Record<string, WordMark>;
}
