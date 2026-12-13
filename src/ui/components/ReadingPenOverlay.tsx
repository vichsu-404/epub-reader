import { useEffect, useRef } from 'preact/hooks';
import type { PenInkColor } from '../../shared/types.ts';
import { saveStateDebounced } from '../api.ts';
import { chapter, penMode, penSettingsOpen, preferences, togglePenMode, view } from '../state.ts';
import { IconPen, IconSliders } from './Icons.tsx';

interface PenStroke {
  points: Array<{ x: number; y: number }>;
  endedAt: number | null;
  color: string;
  width: number;
  opacity: number;
  holdMs: number;
}

const FADE_MS = 700;

const INK_HEX: Record<PenInkColor, { light: string; dark: string; dot: string; label: string }> = {
  blue: { light: '#2c6283', dark: '#6eb2d9', dot: 'blue', label: '海藍' },
  amber: { light: '#c88b2e', dark: '#e3a95c', dot: 'yellow', label: '琥珀' },
  green: { light: '#4f8562', dark: '#7cb58e', dot: 'green', label: '松綠' },
  rose: { light: '#b2596c', dark: '#db8698', dot: 'pink', label: '胭脂' },
};

const PEN_COLORS: readonly PenInkColor[] = ['blue', 'amber', 'green', 'rose'];

export function ReadingPenOverlay() {
  const active = view.value === 'reader' && penMode.value;
  const ch = chapter.value;
  const chapterKey = ch ? `${ch.bookId}:${ch.chapterIndex}` : '';
  const prefs = preferences.value;
  const settingsOpen = penSettingsOpen.value;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clearFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!active) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scroller = document.querySelector<HTMLElement>('.reader-scroll');
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let activeStroke: PenStroke | null = null;
    let rafId = 0;
    const strokes: PenStroke[] = [];

    const isDarkTheme = (): boolean => {
      const root = document.documentElement;
      return (
        root.getAttribute('data-reader-theme') === 'dark' ||
        (root.getAttribute('data-theme') === 'dark' &&
          root.getAttribute('data-reader-theme') !== 'sepia')
      );
    };

    const toContentPoint = (e: PointerEvent): { x: number; y: number } => {
      if (!scroller) return { x: e.clientX, y: e.clientY };
      const rect = scroller.getBoundingClientRect();
      return {
        x: e.clientX - rect.left + scroller.scrollLeft,
        y: e.clientY - rect.top + scroller.scrollTop,
      };
    };

    const renderFrame = () => {
      const now = performance.now();
      let needsNextFrame = false;

      for (let i = strokes.length - 1; i >= 0; i -= 1) {
        const s = strokes[i]!;
        if (s.endedAt !== null && s.holdMs >= 0 && now - s.endedAt >= s.holdMs + FADE_MS) {
          strokes.splice(i, 1);
        }
      }

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      if (strokes.length > 0) {
        ctx.save();
        if (scroller) {
          const rect = scroller.getBoundingClientRect();
          ctx.beginPath();
          ctx.rect(rect.left, rect.top, rect.width, rect.height);
          ctx.clip();
          ctx.translate(rect.left - scroller.scrollLeft, rect.top - scroller.scrollTop);
        }

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (const s of strokes) {
          const pts = s.points;
          if (pts.length < 2) continue;

          let alpha = s.opacity;
          if (s.endedAt !== null && s.holdMs >= 0) {
            const elapsed = now - s.endedAt;
            if (elapsed > s.holdMs) {
              const fadeP = Math.min(1, (elapsed - s.holdMs) / FADE_MS);
              alpha = s.opacity * (1 - fadeP * fadeP);
            }
            needsNextFrame = true;
          } else if (s.endedAt === null) {
            needsNextFrame = true;
          }

          if (alpha <= 0.005) continue;

          ctx.globalAlpha = alpha;
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.width;
          ctx.beginPath();
          ctx.moveTo(pts[0]!.x, pts[0]!.y);
          for (let i = 1; i < pts.length - 1; i += 1) {
            const p = pts[i]!;
            const next = pts[i + 1]!;
            ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) * 0.5, (p.y + next.y) * 0.5);
          }
          const last = pts[pts.length - 1]!;
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
        ctx.restore();
        ctx.globalAlpha = 1;
      }

      if (needsNextFrame && !rafId) {
        rafId = requestAnimationFrame(drawLoop);
      }
    };

    const drawLoop = () => {
      rafId = 0;
      renderFrame();
    };

    const ensureLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(drawLoop);
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (strokes.length > 0) renderFrame();
    };
    resize();

    const clearAll = () => {
      strokes.length = 0;
      activeStroke = null;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
    clearFnRef.current = clearAll;

    const isInReadingArea = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      if (
        el.closest(
          'button, input, textarea, select, a, .floating-card, .toc-drawer, .popover-panel, .companion-menu, .audio-pill, .quote-queue-chip, .pen-mode-bar, .pen-settings-popover',
        )
      ) {
        return false;
      }
      return Boolean(el.closest('.reader-scroll'));
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (!isInReadingArea(e.target)) return;
      e.preventDefault();
      const cur = preferences.value;
      if ((cur.penWidth ?? 4) <= 0) return;
      const pal = INK_HEX[cur.penColor ?? 'blue'] ?? INK_HEX.blue;
      activeStroke = {
        points: [toContentPoint(e)],
        endedAt: null,
        color: isDarkTheme() ? pal.dark : pal.light,
        width: cur.penWidth ?? 4,
        opacity: cur.penOpacity ?? 0.38,
        holdMs: cur.penHoldMs ?? 1500,
      };
      strokes.push(activeStroke);
      ensureLoop();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeStroke) return;
      const pt = toContentPoint(e);
      const pts = activeStroke.points;
      const last = pts[pts.length - 1]!;
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        pts.push(pt);
        ensureLoop();
      }
    };

    const stopDrawing = () => {
      if (!activeStroke) return;
      activeStroke.endedAt = performance.now();
      activeStroke = null;
      ensureLoop();
    };

    const onScroll = () => {
      if (strokes.length > 0) renderFrame();
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', stopDrawing);
    window.addEventListener('pointercancel', stopDrawing);
    document.addEventListener('mouseleave', stopDrawing);
    scroller?.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      clearFnRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrawing);
      window.removeEventListener('pointercancel', stopDrawing);
      document.removeEventListener('mouseleave', stopDrawing);
      scroller?.removeEventListener('scroll', onScroll);
    };
  }, [active, chapterKey]);

  if (!active) return null;

  const curColor: PenInkColor = prefs.penColor ?? 'blue';
  const curWidth = prefs.penWidth ?? 4;
  const curOpacity = prefs.penOpacity ?? 0.38;
  const curHoldMs = prefs.penHoldMs ?? 1500;

  return (
    <>
      <canvas ref={canvasRef} class="pen-trail-canvas" aria-hidden="true" />

      {settingsOpen && (
        <div
          class="floating-card pen-settings-popover"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="panel-row">
            <span>墨色</span>
            <div style="display:flex;gap:6px;align-items:center">
              {PEN_COLORS.map((c) => (
                <button
                  key={c}
                  class={`hl-dot ${INK_HEX[c].dot}`}
                  title={INK_HEX[c].label}
                  style={curColor === c ? 'outline:2px solid var(--accent);outline-offset:1px' : ''}
                  onClick={() => saveStateDebounced({ preferences: { penColor: c } })}
                />
              ))}
            </div>
          </div>

          <div class="panel-row">
            <span>粗細</span>
            <div class="seg-group">
              {[
                { label: '無墨', v: 0 },
                { label: '細', v: 2.5 },
                { label: '中', v: 4 },
                { label: '粗', v: 8 },
              ].map((opt) => (
                <button
                  key={opt.v}
                  class={`seg-btn ${curWidth === opt.v ? 'active' : ''}`}
                  onClick={() => saveStateDebounced({ preferences: { penWidth: opt.v } })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div class="panel-row">
            <span>濃度</span>
            <div class="seg-group">
              {[
                { label: '淡', v: 0.22 },
                { label: '中', v: 0.38 },
                { label: '濃', v: 0.6 },
              ].map((opt) => (
                <button
                  key={opt.v}
                  class={`seg-btn ${Math.abs(curOpacity - opt.v) < 0.05 ? 'active' : ''}`}
                  onClick={() => saveStateDebounced({ preferences: { penOpacity: opt.v } })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div class="panel-row">
            <span>停留</span>
            <div class="seg-group">
              {[
                { label: '即時', v: 0 },
                { label: '1.5s', v: 1500 },
                { label: '4s', v: 4000 },
                { label: '常駐', v: -1 },
              ].map((opt) => (
                <button
                  key={opt.v}
                  class={`seg-btn ${curHoldMs === opt.v ? 'active' : ''}`}
                  onClick={() => saveStateDebounced({ preferences: { penHoldMs: opt.v } })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div class="panel-divider" />
          <div style="display:flex;justify-content:space-between;align-items:center">
            <button
              class="btn btn-ghost"
              style="height:24px;font-size:11.5px;padding:0 6px"
              onClick={() => clearFnRef.current?.()}
            >
              清除筆跡
            </button>
            <button
              class="btn btn-ghost"
              style="height:24px;font-size:11.5px;padding:0 6px"
              onClick={() => togglePenMode(false)}
            >
              關閉閱讀筆
            </button>
          </div>
        </div>
      )}

      <div class="pen-mode-bar" onMouseDown={(e) => e.stopPropagation()}>
        <button
          class="pen-bar-btn"
          title="點擊或按 P 關閉閱讀筆模式"
          onClick={() => togglePenMode(false)}
        >
          <IconPen size={13} />
          <span>閱讀筆</span>
          <kbd class="kbd-hint">P</kbd>
        </button>
        <button
          class={`pen-bar-settings ${settingsOpen ? 'active' : ''}`}
          title="調整筆跡墨色、粗細、濃度與停留時間"
          onClick={() => (penSettingsOpen.value = !settingsOpen)}
        >
          <IconSliders size={12} />
        </button>
      </div>
    </>
  );
}
