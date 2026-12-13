import fs from 'node:fs';
import { parseRanks } from '../../core/vocab/word-levels.ts';
import type { WordRanks } from '../../core/vocab/word-levels.ts';

let cachedRanks: WordRanks | null = null;
let cachedPath: string | null = null;

export function loadWordRanks(enRanksPath: string | null): WordRanks {
  if (cachedRanks && cachedPath === enRanksPath) return cachedRanks;
  if (!enRanksPath || !fs.existsSync(enRanksPath)) {
    cachedRanks = new Map();
    cachedPath = enRanksPath;
    return cachedRanks;
  }
  const raw = fs.readFileSync(enRanksPath, 'utf8');
  cachedRanks = parseRanks(raw);
  cachedPath = enRanksPath;
  return cachedRanks;
}
