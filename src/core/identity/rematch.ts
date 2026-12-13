/**
 * Re-import safety net (ported from Thoth). When an incoming paragraph's hash
 * is not found in existing rows, search nearby for the paragraph it probably used to be.
 */

export const AUTO_ACCEPT = 0.9;
export const NEEDS_REVIEW = 0.6;
export const SEARCH_RADIUS = 3;

export type MatchDecision = 'new' | 'auto' | 'review';

export interface IncomingUnit {
  readonly unitId: string;
  readonly seq: number;
  readonly text: string;
  readonly matchedFromUnitId?: string | null;
}

export interface ExistingUnit {
  readonly unit_id: string;
  readonly seq: number;
  readonly text: string;
  readonly is_orphaned: number;
}

export interface RematchCandidate<T extends IncomingUnit = IncomingUnit> {
  readonly incoming: T;
  readonly existing: ExistingUnit;
  readonly similarity: number;
}

export interface RematchResult<T extends IncomingUnit = IncomingUnit> {
  readonly units: T[];
  readonly review: RematchCandidate<T>[];
  readonly orphanedUnitIds: string[];
}

function wordBag(text: string): Map<string, number> {
  const bag = new Map<string, number>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}']+/u)) {
    if (word.length === 0) continue;
    bag.set(word, (bag.get(word) ?? 0) + 1);
  }
  return bag;
}

/** Bag-of-words cosine similarity, 0–1. */
export function similarity(a: string, b: string): number {
  const bagA = wordBag(a);
  const bagB = wordBag(b);
  if (bagA.size === 0 || bagB.size === 0) return 0;

  let dot = 0;
  for (const [word, countA] of bagA) {
    dot += countA * (bagB.get(word) ?? 0);
  }
  if (dot === 0) return 0;

  const norm = (bag: Map<string, number>) =>
    Math.sqrt([...bag.values()].reduce((sum, n) => sum + n * n, 0));

  return Math.min(1, dot / (norm(bagA) * norm(bagB)));
}

export function classify(score: number): MatchDecision {
  if (score > AUTO_ACCEPT) return 'auto';
  if (score >= NEEDS_REVIEW) return 'review';
  return 'new';
}

export function rematchUnits<T extends IncomingUnit>(
  incoming: readonly T[],
  existing: readonly ExistingUnit[],
): RematchResult<T> {
  const existingById = new Map(existing.map((unit) => [unit.unit_id, unit]));
  const claimed = new Set<string>();
  const units: T[] = [];
  const review: RematchCandidate<T>[] = [];

  for (const unit of incoming) {
    if (existingById.has(unit.unitId)) {
      claimed.add(unit.unitId);
      units.push(unit);
      continue;
    }

    let best: ExistingUnit | null = null;
    let bestScore = 0;

    for (const candidate of existing) {
      if (claimed.has(candidate.unit_id)) continue;
      if (Math.abs(candidate.seq - unit.seq) > SEARCH_RADIUS) continue;

      const score = similarity(unit.text, candidate.text);
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    const decision = best ? classify(bestScore) : 'new';

    if (decision === 'auto' && best) {
      claimed.add(best.unit_id);
      units.push({ ...unit, matchedFromUnitId: best.unit_id });
    } else if (decision === 'review' && best) {
      review.push({ incoming: unit, existing: best, similarity: bestScore });
      units.push(unit);
    } else {
      units.push(unit);
    }
  }

  const surviving = new Set(incoming.map((unit) => unit.unitId));
  const orphanedUnitIds = existing
    .filter((unit) => !surviving.has(unit.unit_id) && unit.is_orphaned === 0)
    .map((unit) => unit.unit_id);

  return { units, review, orphanedUnitIds };
}
