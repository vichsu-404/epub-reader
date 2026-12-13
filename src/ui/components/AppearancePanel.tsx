import { WORD_LEVEL_LIMITS } from '../../core/vocab/word-levels.ts';
import type { BilingualLayout, DictAutoPronounce, FontFamily, ThemeMode } from '../../shared/types.ts';
import { saveStateDebounced } from '../api.ts';
import { preferences } from '../state.ts';

export function AppearancePanel() {
  const p = preferences.value;

  const setPref = (patch: Partial<typeof p>) => saveStateDebounced({ preferences: patch });

  return (
    <div class="popover-panel" onMouseDown={(e) => e.stopPropagation()}>
      <div class="panel-row">
        <span>光線</span>
        <div class="seg-group">
          {([['system', '系統'], ['sepia', '日光紙'], ['dark', '夜燈']] as Array<[ThemeMode, string]>).map(
            ([val, label]) => (
              <button
                key={val}
                class={`seg-btn ${p.themeMode === val ? 'active' : ''}`}
                onClick={() => setPref({ themeMode: val })}
              >
                {label}
              </button>
            ),
          )}
        </div>
      </div>

      <div class="panel-row">
        <span>字體</span>
        <div class="seg-group">
          {(
            [
              ['serif', 'Newsreader'],
              ['charter', 'Charter'],
              ['sans', 'Sans'],
            ] as Array<[FontFamily, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              class={`seg-btn ${p.fontFamily === val ? 'active' : ''}`}
              onClick={() => setPref({ fontFamily: val })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div class="panel-row">
        <span>字號</span>
        <div style="display:flex;align-items:center;gap:6px">
          <button
            class="btn btn-icon"
            onClick={() => setPref({ fontSize: Math.max(12, p.fontSize - 1) })}
          >
            A-
          </button>
          <span style="min-width:36px;text-align:center">{p.fontSize}px</span>
          <button
            class="btn btn-icon"
            onClick={() => setPref({ fontSize: Math.min(26, p.fontSize + 1) })}
          >
            A+
          </button>
        </div>
      </div>

      <div class="panel-row">
        <span>行距</span>
        <div class="seg-group">
          {([[1.5, '緊湊'], [1.78, '舒適'], [2.05, '寬鬆']] as Array<[number, string]>).map(([val, label]) => (
            <button
              key={val}
              class={`seg-btn ${Math.abs(p.lineHeight - val) < 0.05 ? 'active' : ''}`}
              onClick={() => setPref({ lineHeight: val })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div class="panel-divider" />

      <div class="panel-row">
        <span>雙語排版</span>
        <div class="seg-group">
          {([['stacked', '上下'], ['peek', '模糊偷看'], ['split', '寬版並排']] as Array<[BilingualLayout, string]>).map(
            ([val, label]) => (
              <button
                key={val}
                class={`seg-btn ${p.bilingualLayout === val ? 'active' : ''}`}
                onClick={() => setPref({ bilingualLayout: val })}
              >
                {label}
              </button>
            ),
          )}
        </div>
      </div>

      <div class="panel-divider" />

      <div class="panel-row">
        <span>生字底線</span>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input
            type="checkbox"
            checked={p.wordLevelsEnabled}
            onChange={(e) => setPref({ wordLevelsEnabled: (e.currentTarget as HTMLInputElement).checked })}
          />
          {p.wordLevelsEnabled ? `詞彙量 ${p.wordLevelSize.toLocaleString()}` : '已關閉'}
        </label>
      </div>

      {p.wordLevelsEnabled && (
        <div style="display:flex;flex-direction:column;gap:4px">
          <input
            type="range"
            min={WORD_LEVEL_LIMITS.min}
            max={WORD_LEVEL_LIMITS.max}
            step={WORD_LEVEL_LIMITS.step}
            value={p.wordLevelSize}
            onInput={(e) => setPref({ wordLevelSize: Number((e.currentTarget as HTMLInputElement).value) })}
          />
          <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-tertiary)">
            <span>1k (A2)</span>
            <span>4k (B1)</span>
            <span>8k (B2)</span>
            <span>15k (C1)</span>
            <span>30k</span>
          </div>
        </div>
      )}

      <div class="panel-row">
        <span>降噪</span>
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-size:11.5px">
          <input
            type="checkbox"
            checked={p.vocabDedupe}
            onChange={(e) => setPref({ vocabDedupe: (e.currentTarget as HTMLInputElement).checked })}
          />
          同章只標首次出現
        </label>
      </div>

      <div class="panel-row">
        <span>← → 鍵</span>
        <div class="seg-group">
          {([['page', '翻頁'], ['chapter', '換章']] as Array<['page' | 'chapter', string]>).map(([val, label]) => (
            <button
              key={val}
              class={`seg-btn ${p.arrowKeyMode === val ? 'active' : ''}`}
              onClick={() => setPref({ arrowKeyMode: val })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div style="font-size:11px;color:var(--text-tertiary);margin-top:-4px">
        ↑ ↓ 捲動 · 空白鍵／PageDown 下一頁 · Shift+空白／PageUp 上一頁
      </div>

      <div class="panel-row">
        <span>點字查字典</span>
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-size:11.5px">
          <input
            type="checkbox"
            checked={p.clickWordLookup}
            onChange={(e) => setPref({ clickWordLookup: (e.currentTarget as HTMLInputElement).checked })}
          />
          {p.clickWordLookup ? '單擊英文即查' : '已關閉（框選可查）'}
        </label>
      </div>

      <div class="panel-row">
        <span>查字發音</span>
        <div class="seg-group">
          {([['off', '手動'], ['uk', '自動 UK'], ['us', '自動 US']] as Array<[DictAutoPronounce, string]>).map(
            ([val, label]) => (
              <button
                key={val}
                class={`seg-btn ${p.dictAutoPronounce === val ? 'active' : ''}`}
                onClick={() => setPref({ dictAutoPronounce: val })}
              >
                {label}
              </button>
            ),
          )}
        </div>
      </div>

      <div style="font-size:11px;color:var(--text-tertiary);display:flex;gap:10px;padding-top:2px">
        <span>
          <span style="border-bottom:2px dotted var(--word-new-line)">虛線</span> 新字
        </span>
        <span>
          <span style="border-bottom:2px solid var(--word-learning-line)">實線</span> 學習中
        </span>
      </div>
    </div>
  );
}
