import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { baseCandidates } from '../../core/vocab/word-levels.ts';
import { answersWord } from '../../core/vocab/words.ts';
import { getDictEntry, saveDictEntry } from '../../db/queries.ts';

export interface DictMeaning {
  partOfSpeech: string;
  definitions: Array<{ definition: string; example: string }>;
}

export interface DictLookupResult {
  found: boolean;
  cached?: boolean;
  queried?: string;
  word: string;
  phonetic?: string;
  source?: string;
  audio?: { uk: string | null; us: string | null };
  audioDataUrl?: string | null;
  meanings?: DictMeaning[];
}

function stripHtmlTags(s: string): string {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchAudioBuffer(url: string): Promise<Buffer | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 220 * 1024) return null;
    return buf;
  } catch {
    return null;
  }
}

function readAudioFileDataUrl(audioDir: string, fileName: string | null): string | null {
  if (!fileName) return null;
  const full = path.join(audioDir, fileName);
  if (!fs.existsSync(full)) return null;
  try {
    const buf = fs.readFileSync(full);
    return buf.length > 0 ? `data:audio/mpeg;base64,${buf.toString('base64')}` : null;
  } catch {
    return null;
  }
}

function writeAudioFile(audioDir: string, word: string, suffix: string, buf: Buffer | null): string | null {
  if (!buf || buf.length === 0) return null;
  fs.mkdirSync(audioDir, { recursive: true });
  const safe = word.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 40);
  const fileName = `${safe}-${suffix}.mp3`;
  fs.writeFileSync(path.join(audioDir, fileName), buf);
  return fileName;
}

async function fetchFromFreeDict(word: string) {
  const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  const arr = (await res.json()) as any[];
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const entry = arr[0];
  const headword = String(entry.word || word);
  if (!answersWord(word, headword)) return null;

  let phonetic = String(entry.phonetic || '');
  let ukUrl = '';
  let usUrl = '';
  let fbUrl = '';
  for (const p of entry.phonetics || []) {
    if (!phonetic && p.text) phonetic = String(p.text);
    const au = String(p.audio || '');
    if (!au) continue;
    if (!fbUrl) fbUrl = au;
    if (/[-_/]uk[.-]|british/i.test(au) && !ukUrl) ukUrl = au;
    else if (/[-_/]us[.-]|american/i.test(au) && !usUrl) usUrl = au;
  }

  const [ukBuf, usBuf] = await Promise.all([fetchAudioBuffer(ukUrl), fetchAudioBuffer(usUrl)]);
  const fbBuf = usBuf || ukBuf || (fbUrl ? await fetchAudioBuffer(fbUrl) : null);

  const meanings: DictMeaning[] = [];
  for (const m of entry.meanings || []) {
    const defs = ((m.definitions || []) as any[]).slice(0, 3).map((d) => ({
      definition: String(d.definition || ''),
      example: String(d.example || ''),
    }));
    if (defs.length > 0) {
      meanings.push({ partOfSpeech: String(m.partOfSpeech || ''), definitions: defs });
    }
  }
  if (meanings.length === 0) return null;

  return {
    headword,
    phonetic,
    source: 'Free Dictionary',
    meanings: meanings.slice(0, 4),
    ukBuf,
    usBuf,
    fbBuf,
  };
}

async function fetchFromWiktionary(word: string) {
  const res = await fetch(
    `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
    {
      headers: { 'User-Agent': 'AntigravityEpubReader/2.0 (personal educational use)' },
      signal: AbortSignal.timeout(6000),
    },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { en?: any[] };
  const enList = data?.en;
  if (!Array.isArray(enList) || enList.length === 0) return null;

  const meanings: DictMeaning[] = [];
  for (const item of enList.slice(0, 4)) {
    const defs = ((item.definitions || []) as any[])
      .map((d) => ({
        definition: stripHtmlTags(d.definition),
        example: stripHtmlTags(d.examples?.[0] || ''),
      }))
      .filter((d) => d.definition)
      .slice(0, 3);
    if (defs.length > 0) {
      meanings.push({ partOfSpeech: String(item.partOfSpeech || ''), definitions: defs });
    }
  }
  if (meanings.length === 0) return null;

  return {
    headword: word,
    phonetic: '',
    source: 'Wiktionary',
    meanings,
    ukBuf: null as Buffer | null,
    usBuf: null as Buffer | null,
    fbBuf: null as Buffer | null,
  };
}

export class DictionaryService {
  private readonly db: DatabaseSync;
  private readonly audioDir: string;

  constructor(db: DatabaseSync, audioDir: string) {
    this.db = db;
    this.audioDir = audioDir;
    fs.mkdirSync(this.audioDir, { recursive: true });
  }

  private hydrateRow(row: ReturnType<typeof getDictEntry>, queried: string): DictLookupResult | null {
    if (!row) return null;
    let meanings: DictMeaning[] = [];
    try {
      meanings = JSON.parse(row.meanings_json) as DictMeaning[];
    } catch {
      return null;
    }
    const uk = readAudioFileDataUrl(this.audioDir, row.uk_audio_file);
    const us = readAudioFileDataUrl(this.audioDir, row.us_audio_file);
    const fb = us || uk || readAudioFileDataUrl(this.audioDir, row.fallback_audio_file);
    return {
      found: true,
      cached: true,
      queried,
      word: row.headword,
      phonetic: row.phonetic,
      source: row.source,
      audio: { uk, us },
      audioDataUrl: fb,
      meanings,
    };
  }

  async lookup(rawWord: string): Promise<DictLookupResult> {
    const cleaned = String(rawWord || '')
      .trim()
      .toLowerCase()
      .replace(/’/g, "'")
      .replace(/^[^a-z'-]+|[^a-z'-]+$/g, '');
    if (!cleaned) return { found: false, word: rawWord };

    const directHit = this.hydrateRow(getDictEntry(this.db, cleaned), cleaned);
    if (directHit) return directHit;

    const candidates = [cleaned, ...baseCandidates(cleaned)];
    for (const cand of candidates) {
      if (cand !== cleaned) {
        const cached = this.hydrateRow(getDictEntry(this.db, cand), cleaned);
        if (cached) return cached;
      }
      try {
        const hit = (await fetchFromFreeDict(cand)) || (await fetchFromWiktionary(cand));
        if (!hit) continue;

        const ukFile = writeAudioFile(this.audioDir, hit.headword, 'uk', hit.ukBuf);
        const usFile = writeAudioFile(this.audioDir, hit.headword, 'us', hit.usBuf);
        const fbFile = writeAudioFile(this.audioDir, hit.headword, 'fb', hit.fbBuf);
        const meaningsJson = JSON.stringify(hit.meanings);

        saveDictEntry(this.db, {
          word: cleaned,
          headword: hit.headword,
          phonetic: hit.phonetic,
          source: hit.source,
          meanings_json: meaningsJson,
          uk_audio_file: ukFile,
          us_audio_file: usFile,
          fallback_audio_file: fbFile,
        });
        if (cand !== cleaned) {
          saveDictEntry(this.db, {
            word: cand,
            headword: hit.headword,
            phonetic: hit.phonetic,
            source: hit.source,
            meanings_json: meaningsJson,
            uk_audio_file: ukFile,
            us_audio_file: usFile,
            fallback_audio_file: fbFile,
          });
        }

        const uk = readAudioFileDataUrl(this.audioDir, ukFile);
        const us = readAudioFileDataUrl(this.audioDir, usFile);
        const fb = us || uk || readAudioFileDataUrl(this.audioDir, fbFile);

        return {
          found: true,
          cached: false,
          queried: cleaned,
          word: hit.headword,
          phonetic: hit.phonetic,
          source: hit.source,
          audio: { uk, us },
          audioDataUrl: fb,
          meanings: hit.meanings,
        };
      } catch {
        continue;
      }
    }

    return { found: false, word: cleaned };
  }
}
