import type { BlockPresentation, UnitKind } from '../../shared/types.ts';
import { computeUnitId } from '../identity/hash.ts';
import { normalizeText } from '../identity/normalize.ts';
import { normalizeWithMarks } from './marks.ts';
import type { RawMark } from './marks.ts';

export const MAX_FIGURE_BYTES = 2 * 1024 * 1024; // 2 MB cap per embedded figure/cover

export interface ParsedTextBlock {
  kind: UnitKind;
  text: string;
  marks: RawMark[];
  presentation: BlockPresentation;
}

export interface ParsedImageBlock {
  kind: 'image';
  src: string;
  alt: string | null;
}

export type ParsedBlock = ParsedTextBlock | ParsedImageBlock;

export interface ParsedFootnote {
  anchorId: string;
  text: string;
}

export interface ParsedChapter {
  title: string | null;
  blocks: ParsedBlock[];
  footnotes: ParsedFootnote[];
}

export interface ParsedImage {
  mediaType: string;
  data: string; // base64
  byteSize: number;
}

export interface ParsedBook {
  title: string;
  author: string | null;
  seriesName: string | null;
  seriesIndex: number | null;
  chapters: ParsedChapter[];
  images: Map<string, ParsedImage>;
  cover: ParsedImage | null;
}

export interface AssembledChapter {
  chapterIndex: number;
  title: string;
}

export interface AssembledUnit {
  unitId: string;
  chapterIndex: number;
  paraIndex: number;
  seq: number;
  kind: UnitKind;
  text: string;
  presentation: BlockPresentation;
  matchedFromUnitId?: string | null;
}

export interface AssembledFootnote {
  unitId: string;
  chapterIndex: number;
  seq: number;
  label: string | null;
  text: string;
}

export interface AssembledMark {
  unitId: string;
  offset: number;
  label: string;
  footnoteUnitId: string | null;
}

export interface AssembledFigure {
  unitId: string;
  chapterIndex: number;
  seq: number;
  src: string;
  alt: string | null;
}

export interface AssembledBook {
  chapters: AssembledChapter[];
  units: AssembledUnit[];
  figures: AssembledFigure[];
  footnotes: AssembledFootnote[];
  marks: AssembledMark[];
}

function safePlace(raw: string, marks: readonly RawMark[]) {
  try {
    return normalizeWithMarks(raw.normalize('NFC'), marks);
  } catch {
    return { text: normalizeText(raw), marks: [] };
  }
}

export function footnoteMarker(anchorId: string): string {
  return `note:${anchorId}`;
}

export function imageMarker(src: string, ordinal: number): string {
  return `${src}#${ordinal}`;
}

export async function assembleUnits(
  bookId: string,
  book: ParsedBook,
): Promise<AssembledBook> {
  const chapters: AssembledChapter[] = [];
  const units: AssembledUnit[] = [];
  const figures: AssembledFigure[] = [];
  const footnotes: AssembledFootnote[] = [];
  const marks: AssembledMark[] = [];
  let seq = 0;

  for (const [chapterIndex, chapter] of book.chapters.entries()) {
    const chTitle = (chapter.title || `Chapter ${chapterIndex + 1}`).slice(0, 120);
    chapters.push({ chapterIndex, title: chTitle });

    const seenSrc = new Map<string, number>();
    const seenText = new Map<string, number>();
    const pendingMarks: Array<{
      unitId: string;
      offset: number;
      label: string;
      target: string;
    }> = [];
    let paraIndex = 0;

    for (const block of chapter.blocks) {
      if (block.kind === 'image') {
        const ordinal = (seenSrc.get(block.src) ?? 0) + 1;
        seenSrc.set(block.src, ordinal);
        figures.push({
          unitId: await computeUnitId(
            bookId,
            chapterIndex,
            normalizeText(imageMarker(block.src, ordinal)),
          ),
          chapterIndex,
          seq,
          src: block.src,
          alt: block.alt,
        });
        seq += 1;
        continue;
      }

      const placed = safePlace(block.text, block.marks);
      const text = placed.text;
      if (text.length === 0) continue;

      const textOcc = (seenText.get(text) ?? 0) + 1;
      seenText.set(text, textOcc);
      const hashInput = textOcc === 1 ? text : `${text}\u0000#${textOcc}`;
      const unitId = await computeUnitId(bookId, chapterIndex, hashInput);
      units.push({
        unitId,
        chapterIndex,
        paraIndex,
        seq,
        kind: block.kind,
        text,
        presentation: block.presentation,
      });
      paraIndex += 1;

      for (const mark of placed.marks) {
        pendingMarks.push({
          unitId,
          offset: mark.offset,
          label: mark.label,
          target: mark.target,
        });
      }
      seq += 1;
    }

    const idToUnit = new Map<string, string>();
    for (const note of chapter.footnotes) {
      const noteUnitId = await computeUnitId(
        bookId,
        chapterIndex,
        normalizeText(footnoteMarker(note.anchorId)),
      );
      idToUnit.set(note.anchorId, noteUnitId);
      const label = pendingMarks.find((m) => m.target === note.anchorId)?.label ?? null;
      footnotes.push({
        unitId: noteUnitId,
        chapterIndex,
        seq,
        label,
        text: normalizeText(note.text),
      });
      seq += 1;
    }

    for (const pending of pendingMarks) {
      marks.push({
        unitId: pending.unitId,
        offset: pending.offset,
        label: pending.label,
        footnoteUnitId: idToUnit.get(pending.target) ?? null,
      });
    }
  }

  return { chapters, units, figures, footnotes, marks };
}
