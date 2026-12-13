import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ServerConfig {
  dataDir: string;
  dbPath: string;
  libraryDir: string;
  dictAudioDir: string;
  ttsCacheDir: string;
  pluginRoot: string;
  appHtmlPath: string;
  newsreaderFontPath: string | null;
  enRanksPath: string | null;
  ttsPython: string | null;
  ttsWorker: string | null;
  exportDir: string;
}

function firstExisting(candidates: Array<string | undefined | null>): string | null {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

export function resolveServerConfig(argv = process.argv): ServerConfig {
  const dataArg = argv.find((a) => a.startsWith('--data_dir='));
  const dataDir = path.resolve(
    dataArg
      ? dataArg.slice('--data_dir='.length)
      : process.env.EPUB_READER_DATA_DIR || path.join(__dirname, '.data'),
  );
  const libraryDir = path.join(dataDir, 'library');
  const dictAudioDir = path.join(dataDir, 'dict-audio');
  const ttsCacheDir = path.join(dataDir, 'tts-cache');
  const exportDir = path.join(dataDir, 'exports');

  for (const d of [dataDir, libraryDir, dictAudioDir, ttsCacheDir, exportDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  // When bundled as dist/server.mjs, __dirname is <root>/dist; when run from src/server, resolve up
  const pluginRoot = path.resolve(__dirname, '..');

  const appHtmlPath =
    firstExisting([
      process.env.EPUB_READER_APP_HTML,
      path.join(__dirname, 'app.html'),
      path.join(pluginRoot, 'dist/app.html'),
    ]) || path.join(__dirname, 'app.html');

  const newsreaderFontPath = firstExisting([
    process.env.EPUB_READER_FONT_NEWSREADER,
    path.join(__dirname, 'newsreader.woff2'),
    path.join(pluginRoot, 'dist/newsreader.woff2'),
    path.join(pluginRoot, 'src/ui/fonts/newsreader.woff2'),
    path.join(pluginRoot, '../src/ui/fonts/newsreader.woff2'),
  ]);

  const enRanksPath = firstExisting([
    process.env.EPUB_READER_RANKS,
    path.join(__dirname, 'en-ranks.txt'),
    path.join(pluginRoot, 'data/en-ranks.txt'),
    path.join(pluginRoot, '../data/en-ranks.txt'),
  ]);

  const ttsPython = firstExisting([
    process.env.EPUB_READER_PYTHON,
    path.join(pluginRoot, '.venv/bin/python'),
    path.join(pluginRoot, '../.venv/bin/python'),
  ]);

  const ttsWorker = firstExisting([
    path.join(__dirname, 'tts-worker.py'),
    path.join(pluginRoot, 'dist/tts-worker.py'),
    path.join(pluginRoot, 'src/worker/tts-worker.py'),
    path.join(pluginRoot, '../src/worker/tts-worker.py'),
  ]);

  return {
    dataDir,
    dbPath: path.join(dataDir, 'reader.db'),
    libraryDir,
    dictAudioDir,
    ttsCacheDir,
    pluginRoot,
    appHtmlPath,
    newsreaderFontPath,
    enRanksPath,
    ttsPython,
    ttsWorker,
    exportDir,
  };
}
