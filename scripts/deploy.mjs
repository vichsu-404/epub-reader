#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const bundleDir = path.join(rootDir, 'plugin-bundle');
const bundleDistDir = path.join(bundleDir, 'dist');
const installedDir = path.join(os.homedir(), '.gemini/config/plugins/epub-reader');

const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--skip-build');
const bundleOnly = args.has('--bundle-only');
const strictSize = args.has('--strict-size');

const PREFETCH_LIMIT_BYTES = 256 * 1024;

function run(cmd) {
  execSync(cmd, { cwd: rootDir, stdio: 'inherit', env: process.env });
}

function copyIfExists(src, dst) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

function copyDirRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
      fs.chmodSync(d, fs.statSync(s).mode);
    }
  }
}

if (!skipBuild) {
  console.log('🔨 Building UI and MCP server...');
  run('npm run build');
}

// Normalize Vite output index.html -> app.html if present
const viteHtml = path.join(distDir, 'index.html');
const appHtml = path.join(distDir, 'app.html');
if (fs.existsSync(viteHtml)) {
  fs.renameSync(viteHtml, appHtml);
}

if (!fs.existsSync(appHtml) || !fs.existsSync(path.join(distDir, 'server.mjs'))) {
  console.error('❌ Missing dist/app.html or dist/server.mjs');
  process.exit(1);
}

const appSize = fs.statSync(appHtml).size;
const serverSize = fs.statSync(path.join(distDir, 'server.mjs')).size;
console.log(
  `📦 Built artifacts: app.html=${(appSize / 1024).toFixed(1)} KB, server.mjs=${(serverSize / 1024).toFixed(1)} KB`
);

if (appSize > PREFETCH_LIMIT_BYTES) {
  const msg = `⚠️  app.html (${(appSize / 1024).toFixed(1)} KB) exceeds 256 KB MCP App prefetch threshold`;
  if (strictSize) {
    console.error(`❌ ${msg}`);
    process.exit(1);
  } else {
    console.warn(msg);
  }
} else {
  console.log(`✅ app.html is within 256 KB prefetch threshold (${(appSize / 1024).toFixed(1)} KB)`);
}

// Sync dist + runtime assets into plugin-bundle/dist/
fs.mkdirSync(bundleDistDir, { recursive: true });
copyIfExists(appHtml, path.join(bundleDistDir, 'app.html'));
copyIfExists(path.join(distDir, 'server.mjs'), path.join(bundleDistDir, 'server.mjs'));

const workerSrc = fs.existsSync(path.join(rootDir, 'src/worker/tts-worker.py'))
  ? path.join(rootDir, 'src/worker/tts-worker.py')
  : path.join(rootDir, 'src/tts-worker.py');
if (copyIfExists(workerSrc, path.join(bundleDistDir, 'tts-worker.py'))) {
  fs.chmodSync(path.join(bundleDistDir, 'tts-worker.py'), 0o755);
}

// Copy vocabulary rank table and UI fonts if present
copyIfExists(path.join(rootDir, 'data/en-ranks.txt'), path.join(bundleDistDir, 'en-ranks.txt'));
copyIfExists(
  path.join(rootDir, 'src/ui/fonts/newsreader.woff2'),
  path.join(distDir, 'newsreader.woff2'),
);
copyIfExists(
  path.join(rootDir, 'src/ui/fonts/newsreader.woff2'),
  path.join(bundleDistDir, 'newsreader.woff2'),
);

console.log(`✅ Synced plugin-bundle at ${bundleDir}`);

if (!bundleOnly) {
  try {
    copyDirRecursive(bundleDir, installedDir);
    const localVenv = path.join(rootDir, '.venv');
    const installedVenv = path.join(installedDir, '.venv');
    if (fs.existsSync(path.join(localVenv, 'bin/python')) && !fs.existsSync(installedVenv)) {
      fs.symlinkSync(localVenv, installedVenv, 'dir');
      console.log(`🔗 Linked local TTS .venv -> ${installedVenv}`);
    }
    console.log(`🚀 Deployed to installed plugin: ${installedDir}`);
  } catch (err) {
    console.error(`❌ Failed to deploy to ${installedDir}: ${err?.message || err}`);
    process.exit(1);
  }
}
