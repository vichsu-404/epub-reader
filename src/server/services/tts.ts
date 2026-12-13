import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { pruneTtsCache, touchTtsCache } from '../../db/queries.ts';
import { TTS_CATALOG } from '../../shared/tts-catalog.ts';
import type { TtsEngine } from '../../shared/types.ts';

const DEFAULT_MAX_CACHE_BYTES = 200 * 1024 * 1024; // 200 MB LRU cap

interface PendingReq {
  resolve: (msg: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface QueuedTask {
  priority: boolean;
  run: () => Promise<void>;
}

export class TtsService {
  private readonly db: DatabaseSync;
  private readonly cacheDir: string;
  private readonly pythonBin: string | null;
  private readonly workerScript: string | null;
  private readonly maxCacheBytes: number;

  private proc: ChildProcess | null = null;
  private buf = '';
  private nextId = 1;
  private pending = new Map<number, PendingReq>();
  private queue: QueuedTask[] = [];
  private busy = false;

  constructor(opts: {
    db: DatabaseSync;
    cacheDir: string;
    pythonBin: string | null;
    workerScript: string | null;
    maxCacheBytes?: number;
  }) {
    this.db = opts.db;
    this.cacheDir = opts.cacheDir;
    this.pythonBin = opts.pythonBin;
    this.workerScript = opts.workerScript;
    this.maxCacheBytes = opts.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    process.on('exit', () => this.shutdown());
  }

  isAvailable(): boolean {
    return Boolean(
      this.pythonBin &&
        this.workerScript &&
        fs.existsSync(this.pythonBin) &&
        fs.existsSync(this.workerScript),
    );
  }

  private ensureWorker(): void {
    if (this.proc && !this.proc.killed) return;
    if (!this.isAvailable() || !this.pythonBin || !this.workerScript) {
      throw new Error(`TTS runtime not found (python=${this.pythonBin})`);
    }

    this.proc = spawn(this.pythonBin, [this.workerScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    this.proc.stdout?.on('data', (chunk: Buffer) => {
      this.buf += chunk.toString('utf8');
      const lines = this.buf.split('\n');
      this.buf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; ok?: boolean; error?: string };
          const entry = typeof msg.id === 'number' ? this.pending.get(msg.id) : undefined;
          if (entry && typeof msg.id === 'number') {
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg);
            else entry.reject(new Error(msg.error || 'TTS synthesis failed'));
          }
        } catch {
          // ignore non-JSON stdout noise
        }
      }
    });

    this.proc.on('exit', () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('TTS worker exited unexpectedly'));
      }
      this.pending.clear();
      this.proc = null;
    });
  }

  shutdown(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
  }

  private sendWorkerRequest(payload: Record<string, unknown>, timeoutMs = 120_000): Promise<any> {
    this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // Restart wedged GPU worker cleanly on timeout
        this.shutdown();
        reject(new Error('TTS synthesis timed out; worker restarted'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc?.stdin?.write(JSON.stringify({ ...payload, id }) + '\n');
    });
  }

  private enqueue<T>(priority: boolean, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask = {
        priority,
        run: async () => {
          try {
            resolve(await fn());
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        },
      };
      if (priority) {
        // Insert ahead of non-priority tasks (e.g. single-word pronunciation ahead of prefetch)
        const idx = this.queue.findIndex((t) => !t.priority);
        if (idx === -1) this.queue.push(task);
        else this.queue.splice(idx, 0, task);
      } else {
        this.queue.push(task);
      }
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift()!;
        await next.run();
      }
    } finally {
      this.busy = false;
    }
  }

  async synthesize(params: {
    text: string;
    engine?: TtsEngine;
    voice?: string;
    speed?: number;
    styleId?: string;
    unitId?: string;
    priority?: boolean;
  }) {
    const cleanText = String(params.text || '').replace(/\s+/g, ' ').trim();
    if (!cleanText) throw new Error('Empty paragraph text');

    const eng: TtsEngine = params.engine === 'qwen3' ? 'qwen3' : 'kokoro';
    const resolvedVoice = params.voice || (eng === 'kokoro' ? 'bm_george' : 'Ryan');
    const styleObj =
      TTS_CATALOG.qwen3.styles.find((s) => s.id === params.styleId) ?? TTS_CATALOG.qwen3.styles[0]!;
    const instruct = eng === 'qwen3' ? styleObj.instruct : '';
    const synthSpeed =
      eng === 'kokoro' ? Math.max(0.7, Math.min(1.5, Number(params.speed) || 1.0)) : 1.0;

    const hash = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          eng,
          resolvedVoice,
          synthSpeed,
          instruct,
          key: params.unitId ? `${params.unitId}:${cleanText}` : cleanText,
        }),
      )
      .digest('hex')
      .slice(0, 16);
    const cacheKey = `${eng}-${hash}`;
    const outPath = path.join(this.cacheDir, `${cacheKey}.mp3`);

    if (fs.existsSync(outPath)) {
      const buf = fs.readFileSync(outPath);
      if (buf.length > 500) {
        touchTtsCache(this.db, cacheKey, outPath, buf.length);
        return {
          ok: true,
          cached: true,
          engine: eng,
          voice: resolvedVoice,
          audioDataUrl: `data:audio/mpeg;base64,${buf.toString('base64')}`,
        };
      }
    }

    return this.enqueue(Boolean(params.priority), async () => {
      if (!fs.existsSync(outPath)) {
        await this.sendWorkerRequest({
          action: 'synthesize',
          engine: eng,
          text: cleanText,
          voice: resolvedVoice,
          speed: synthSpeed,
          instruct,
          outPath,
        });
      }
      const buf = fs.readFileSync(outPath);
      touchTtsCache(this.db, cacheKey, outPath, buf.length);

      // Evict oldest MP3s beyond LRU budget
      const evicted = pruneTtsCache(this.db, this.maxCacheBytes);
      for (const p of evicted) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }

      return {
        ok: true,
        cached: false,
        engine: eng,
        voice: resolvedVoice,
        audioDataUrl: `data:audio/mpeg;base64,${buf.toString('base64')}`,
      };
    });
  }
}
