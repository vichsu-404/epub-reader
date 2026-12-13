const LINK = /\[\[([^\][\s]+)\]\]/g;
export const UNTITLED = '未命名筆記';

export interface NoteLike {
  readonly id: string;
  readonly text: string;
}

export function noteTitle(body: string, max = 60): string {
  const line = body
    .split('\n')
    .map((t) => t.trim())
    .find((t) => t.length > 0);
  if (!line) return UNTITLED;
  const stripped = line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').trim();
  if (stripped.length === 0 || /^#+$/.test(stripped)) return UNTITLED;
  return stripped.length > max ? `${stripped.slice(0, max)}…` : stripped;
}

export function linkedIds(body: string): string[] {
  return [...new Set([...body.matchAll(LINK)].map((m) => m[1] ?? ''))].filter(
    (id) => id.length > 0,
  );
}

export function backlinksTo(
  noteId: string,
  notes: readonly NoteLike[],
): Array<{ id: string; title: string }> {
  return notes
    .filter((note) => note.id !== noteId && linkedIds(note.text).includes(noteId))
    .map((note) => ({ id: note.id, title: noteTitle(note.text) }));
}
