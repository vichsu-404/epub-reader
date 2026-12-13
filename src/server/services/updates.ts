import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getKv, setKv } from '../../db/queries.ts';

export const GITHUB_REPO = 'vichsu-404/epub-reader';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string | null;
  checkedAt: number;
  source: 'release' | 'main' | 'error';
  error?: string;
}

const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4500;
const CACHE_KEY = 'update_check_cache';

function parseVersionParts(version: string): number[] {
  const clean = version.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  return clean
    .split('.')
    .slice(0, 3)
    .map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
}

export function compareSemver(a: string, b: string): number {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  for (let i = 0; i < 3; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function resolveAppVersion(pluginRoot: string): string {
  const candidates = [
    path.join(pluginRoot, 'plugin.json'),
    path.join(pluginRoot, 'plugin-bundle/plugin.json'),
    path.join(pluginRoot, '../plugin-bundle/plugin.json'),
    path.join(pluginRoot, 'package.json'),
    path.join(pluginRoot, '../package.json'),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: unknown };
      if (typeof parsed?.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim().replace(/^v/i, '');
      }
    } catch {
      // try next candidate
    }
  }
  return '0.0.0';
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string>): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdates(
  db: DatabaseSync,
  currentVersion: string,
  options?: { force?: boolean; ttlMs?: number },
): Promise<UpdateInfo> {
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  let cached: UpdateInfo | null = null;
  const rawCached = getKv(db, CACHE_KEY);
  if (rawCached) {
    try {
      cached = JSON.parse(rawCached) as UpdateInfo;
    } catch {
      cached = null;
    }
  }

  if (
    cached &&
    !options?.force &&
    cached.source !== 'error' &&
    Date.now() - cached.checkedAt < ttlMs
  ) {
    const hasUpdate = Boolean(
      cached.latestVersion && compareSemver(cached.latestVersion, currentVersion) > 0,
    );
    return {
      ...cached,
      currentVersion,
      hasUpdate,
    };
  }

  const now = Date.now();
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'epub-reader-mcp-app',
  };

  try {
    let info: UpdateInfo | null = null;
    try {
      const rel = await fetchJsonWithTimeout(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        headers,
      );
      if (rel?.tag_name) {
        const latestVersion = String(rel.tag_name).replace(/^v/i, '').trim();
        info = {
          currentVersion,
          latestVersion,
          hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
          releaseUrl: String(
            rel.html_url || `https://github.com/${GITHUB_REPO}/releases`,
          ),
          releaseName: String(rel.name || rel.tag_name),
          releaseNotes: String(rel.body || '').trim().slice(0, 1200),
          publishedAt: typeof rel.published_at === 'string' ? rel.published_at : null,
          checkedAt: now,
          source: 'release',
        };
      }
    } catch {
      // Fall back to main branch plugin.json when no GitHub Release exists yet
    }

    if (!info) {
      const pkg = await fetchJsonWithTimeout(
        `https://raw.githubusercontent.com/${GITHUB_REPO}/main/plugin-bundle/plugin.json`,
        { 'User-Agent': 'epub-reader-mcp-app' },
      );
      if (!pkg?.version) {
        throw new Error('無法讀取遠端版本資訊');
      }
      const latestVersion = String(pkg.version).replace(/^v/i, '').trim();
      info = {
        currentVersion,
        latestVersion,
        hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
        releaseUrl: `https://github.com/${GITHUB_REPO}`,
        releaseName: 'GitHub main 分支',
        releaseNotes: '',
        publishedAt: null,
        checkedAt: now,
        source: 'main',
      };
    }

    setKv(db, CACHE_KEY, JSON.stringify(info));
    return info;
  } catch (err: any) {
    const latestVersion = cached?.latestVersion ?? null;
    return {
      currentVersion,
      latestVersion,
      hasUpdate: Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0),
      releaseUrl: cached?.releaseUrl || `https://github.com/${GITHUB_REPO}`,
      releaseName: cached?.releaseName || '',
      releaseNotes: cached?.releaseNotes || '',
      publishedAt: cached?.publishedAt ?? null,
      checkedAt: now,
      source: 'error',
      error: err?.name === 'AbortError' ? '連線逾時' : err?.message || '無法連線至 GitHub',
    };
  }
}
