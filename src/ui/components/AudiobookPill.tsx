import { useEffect, useRef } from 'preact/hooks';
import type { TtsEngine } from '../../shared/types.ts';
import { callTool, saveStateDebounced } from '../api.ts';
import {
  chapter,
  preferences,
  showToast,
  ttsAvailable,
  ttsCatalog,
  ttsLoading,
  ttsOpen,
  ttsParaIndex,
  ttsPlaying,
  ttsSettingsOpen,
  ttsStatusText,
} from '../state.ts';

import {
  IconPause,
  IconPlay,
  IconSkipBack,
  IconSkipForward,
  IconSliders,
  IconX,
} from './Icons.tsx';

const audioCache = new Map<string, Promise<string>>();

export function AudiobookPill({
  playTriggerRef,
}: {
  playTriggerRef: { current: ((paraIdx: number) => void) | null };
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const runIdRef = useRef(0);

  const prefs = preferences.value;
  const catalog = ttsCatalog.value;
  const ch = chapter.value;

  const getActiveVoice = (eng: TtsEngine) =>
    eng === 'qwen3' ? prefs.ttsVoiceQwen3 : prefs.ttsVoiceKokoro;

  const fetchUnitAudio = (paraIdx: number): Promise<string> | null => {
    const curCh = chapter.value;
    if (!curCh) return null;
    const unit = curCh.units.find((u) => u.paraIndex === paraIdx);
    if (!unit) return null;

    const p = preferences.value;
    const useZh = p.ttsEngine === 'qwen3' && p.ttsReadChinese && Boolean(unit.translation);
    const text = useZh ? unit.translation! : unit.text;
    const voice = getActiveVoice(p.ttsEngine);
    const key = `${unit.unitId}|${p.ttsEngine}|${voice}|${p.ttsSpeed}|${p.ttsStyleQwen3}|${useZh}`;

    let req = audioCache.get(key);
    if (!req) {
      req = callTool('reader_tts', {
        action: 'synthesize',
        text,
        unitId: unit.unitId,
        engine: p.ttsEngine,
        voice,
        speed: p.ttsSpeed,
        styleId: p.ttsStyleQwen3,
      }).then((sc) => {
        if (!sc?.audioDataUrl) throw new Error('合成音檔失敗');
        return sc.audioDataUrl as string;
      });
      req.catch(() => audioCache.delete(key));
      audioCache.set(key, req);
    }
    return req;
  };

  const stopPlayback = () => {
    runIdRef.current += 1;
    ttsPlaying.value = false;
    ttsLoading.value = false;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
    }
    ttsStatusText.value = '已暫停';
  };

  const playFrom = async (paraIdx: number) => {
    const curCh = chapter.value;
    if (!curCh || curCh.units.length === 0) return;
    if (!ttsAvailable.value) {
      showToast('本機 MLX TTS 尚未就緒（請檢查 .venv）');
      return;
    }

    const bounded = Math.max(0, Math.min(paraIdx, curCh.units.length - 1));
    const myRun = ++runIdRef.current;
    ttsParaIndex.value = bounded;
    ttsPlaying.value = true;
    ttsLoading.value = true;
    ttsStatusText.value = `合成第 ${bounded + 1}/${curCh.units.length} 段…`;

    // Scroll active paragraph into view softly
    const el = document.querySelector<HTMLElement>(`.unit-block[data-para-idx="${bounded}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    // Prefetch next paragraph in background
    if (bounded + 1 < curCh.units.length) {
      fetchUnitAudio(bounded + 1)?.catch(() => {});
    }

    try {
      const dataUrl = await fetchUnitAudio(bounded);
      if (myRun !== runIdRef.current || !dataUrl || !audioRef.current) return;

      ttsLoading.value = false;
      ttsStatusText.value = `播放第 ${bounded + 1}/${curCh.units.length} 段`;
      audioRef.current.src = dataUrl;
      audioRef.current.playbackRate = preferences.value.ttsEngine === 'qwen3' ? preferences.value.ttsSpeed : 1.0;
      await audioRef.current.play();
    } catch (err: any) {
      if (myRun !== runIdRef.current) return;
      ttsLoading.value = false;
      ttsPlaying.value = false;
      ttsStatusText.value = '合成失敗';
      showToast(`有聲書錯誤：${err?.message || err}`);
    }
  };

  useEffect(() => {
    playTriggerRef.current = (idx: number) => void playFrom(idx);
    return () => {
      playTriggerRef.current = null;
    };
  });

  // Stop audio when leaving chapter
  useEffect(() => {
    return () => stopPlayback();
  }, [ch?.bookId, ch?.chapterIndex]);

  if (!ttsOpen.value) return null;

  const togglePlay = () => {
    if (ttsPlaying.value) {
      stopPlayback();
    } else {
      void playFrom(ttsParaIndex.value);
    }
  };

  const voices = prefs.ttsEngine === 'qwen3' ? catalog.qwen3.voices : catalog.kokoro.voices;

  return (
    <>
      {ttsSettingsOpen.value && (
        <div class="audio-settings-popover" onMouseDown={(e) => e.stopPropagation()}>
          <div class="audio-setting-row">
            <label>AI 引擎</label>
            <select
              class="select-input"
              value={prefs.ttsEngine}
              onChange={(e) =>
                saveStateDebounced({
                  preferences: { ttsEngine: (e.currentTarget as HTMLSelectElement).value as TtsEngine },
                })
              }
            >
              <option value="kokoro">{catalog.kokoro.label}</option>
              <option value="qwen3">{catalog.qwen3.label}</option>
            </select>
          </div>

          <div class="audio-setting-row">
            <label>音色</label>
            <select
              class="select-input"
              value={getActiveVoice(prefs.ttsEngine)}
              onChange={(e) => {
                const v = (e.currentTarget as HTMLSelectElement).value;
                saveStateDebounced({
                  preferences: prefs.ttsEngine === 'qwen3' ? { ttsVoiceQwen3: v } : { ttsVoiceKokoro: v },
                });
              }}
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          {prefs.ttsEngine === 'qwen3' && (
            <>
              <div class="audio-setting-row">
                <label>語氣</label>
                <select
                  class="select-input"
                  value={prefs.ttsStyleQwen3}
                  onChange={(e) =>
                    saveStateDebounced({
                      preferences: { ttsStyleQwen3: (e.currentTarget as HTMLSelectElement).value },
                    })
                  }
                >
                  {catalog.qwen3.styles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
                <input
                  type="checkbox"
                  checked={prefs.ttsReadChinese}
                  onChange={(e) =>
                    saveStateDebounced({
                      preferences: { ttsReadChinese: (e.currentTarget as HTMLInputElement).checked },
                    })
                  }
                />
                改唸已翻譯的中文段落
              </label>
            </>
          )}

          <div style="font-size:11px;color:var(--text-tertiary)">
            提示：開啟播放器時「雙擊任意段落」可直接從該段跳播
          </div>
        </div>
      )}

      <div class="audio-pill" onMouseDown={(e) => e.stopPropagation()}>
        <button
          class="audio-pill-btn"
          title="上一段"
          onClick={() => void playFrom(ttsParaIndex.value - 1)}
        >
          <IconSkipBack />
        </button>
        <button class="audio-pill-btn play" title="播放 / 暫停" onClick={togglePlay}>
          {ttsLoading.value ? '…' : ttsPlaying.value ? <IconPause /> : <IconPlay />}
        </button>
        <button
          class="audio-pill-btn"
          title="下一段"
          onClick={() => void playFrom(ttsParaIndex.value + 1)}
        >
          <IconSkipForward />
        </button>
        <span class="audio-pill-status">{ttsStatusText.value}</span>
        <select
          class="audio-pill-speed"
          value={String(prefs.ttsSpeed)}
          onChange={(e) => {
            const spd = Number((e.currentTarget as HTMLSelectElement).value);
            saveStateDebounced({ preferences: { ttsSpeed: spd } });
            if (audioRef.current && prefs.ttsEngine === 'qwen3') {
              audioRef.current.playbackRate = spd;
            }
          }}
        >
          <option value="0.8">0.8x</option>
          <option value="0.9">0.9x</option>
          <option value="1">1.0x</option>
          <option value="1.15">1.15x</option>
          <option value="1.3">1.3x</option>
        </select>
        <button
          class="audio-pill-btn"
          title="切換語音引擎與音色"
          onClick={() => (ttsSettingsOpen.value = !ttsSettingsOpen.value)}
        >
          <IconSliders />
        </button>
        <button
          class="audio-pill-btn"
          title="關閉播放器"
          onClick={() => {
            stopPlayback();
            ttsSettingsOpen.value = false;
            ttsOpen.value = false;
          }}
        >
          <IconX size={13} />
        </button>
      </div>

      <audio
        ref={audioRef}
        style="display:none"
        onEnded={() => {
          const curCh = chapter.value;
          if (!curCh || !ttsPlaying.value) return;
          if (ttsParaIndex.value + 1 < curCh.units.length) {
            void playFrom(ttsParaIndex.value + 1);
          } else {
            stopPlayback();
            ttsStatusText.value = '本章播放完畢';
          }
        }}
      />
    </>
  );
}
