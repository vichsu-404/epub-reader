import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { openDatabase } from '../db/client.ts';
import { migrateLegacyDataIfNeeded } from '../db/migrate-v01.ts';
import { resolveServerConfig } from './config.ts';
import { DictionaryService } from './services/dictionary.ts';
import { TtsService } from './services/tts.ts';
import { resolveAppVersion } from './services/updates.ts';
import { loadWordRanks } from './services/vocab-ranks.ts';
import { registerAppTools } from './tools/app-tools.ts';
import { APP_URI, registerCompanionTools } from './tools/companion-tools.ts';

export async function createEpubReaderServer(argv = process.argv) {
  const config = resolveServerConfig(argv);
  const db = openDatabase(config.dbPath);
  await migrateLegacyDataIfNeeded(db, config.dataDir);

  const ranks = loadWordRanks(config.enRanksPath);
  const dictionary = new DictionaryService(db, config.dictAudioDir);
  const tts = new TtsService({
    db,
    cacheDir: config.ttsCacheDir,
    pythonBin: config.ttsPython,
    workerScript: config.ttsWorker,
  });

  const server = new McpServer({
    name: 'epub-reader',
    version: resolveAppVersion(config.pluginRoot),
  });

  registerCompanionTools(server, { db, config, ranks, tts });
  registerAppTools(server, { db, config, ranks, tts, dictionary });

  let cachedAppHtml: { mtimeMs: number; html: string } | null = null;
  registerAppResource(
    server,
    'EPUB Reader App',
    APP_URI,
    {
      description:
        'Immersive AI-powered EPUB reading studio with bookshelf, bilingual view, word-level highlighting, dictionary, and local MLX audiobooks',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => {
      const mtimeMs = fs.statSync(config.appHtmlPath).mtimeMs;
      if (cachedAppHtml === null || cachedAppHtml.mtimeMs !== mtimeMs) {
        cachedAppHtml = {
          mtimeMs,
          html: fs.readFileSync(config.appHtmlPath, 'utf8'),
        };
      }
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: cachedAppHtml.html,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      };
    },
  );

  return { server, db, config, tts };
}

// Only start stdio transport when executed directly (not imported by Vitest)
const isEntrypoint =
  process.argv[1] &&
  (process.argv[1].endsWith('server.mjs') || process.argv[1].endsWith('index.ts'));

if (isEntrypoint) {
  const { server } = await createEpubReaderServer(process.argv);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
