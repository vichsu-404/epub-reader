import { useEffect, useRef, useState } from 'preact/hooks';
import { speakableWord, tooltipPosition, WORD_RATE } from '../../core/vocab/words.ts';
import { callTool, sendChatMessage } from '../api.ts';
import {
  activeDict,
  allVocab,
  book,
  chapter,
  preferences,
  showToast,
  wordMarks,
} from '../state.ts';
import { IconX } from './Icons.tsx';

export function DictionaryCard() {
  const dict = activeDict.value;
  const activeBook = book.value;
  const ch = chapter.value;
  const audioRef = useRef<HTMLAudioElement>(null);
  const [pronLoading, setPronLoading] = useState<'uk' | 'us' | null>(null);

  const playAccent = async (accent: 'uk' | 'us') => {
    if (!dict) return;
    const cachedUrl = dict.entry?.audio?.[accent] || (accent === 'us' ? dict.entry?.audioDataUrl : null);
    if (cachedUrl && audioRef.current) {
      audioRef.current.src = cachedUrl;
      await audioRef.current.play().catch(() => {});
      return;
    }

    setPronLoading(accent);
    try {
      const sc = await callTool('reader_dictionary', {
        action: 'pronounce',
        word: speakableWord(dict.word),
        accent,
      });
      if (sc?.ok && sc.audioDataUrl && audioRef.current) {
        audioRef.current.src = sc.audioDataUrl;
        await audioRef.current.play().catch(() => {});
        return;
      }
    } catch {
      // fall through
    } finally {
      setPronLoading(null);
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(speakableWord(dict.word));
      utter.lang = accent === 'uk' ? 'en-GB' : 'en-US';
      utter.rate = WORD_RATE;
      window.speechSynthesis.speak(utter);
    }
  };

  useEffect(() => {
    const auto = preferences.value.dictAutoPronounce;
    if (!dict || dict.loading || auto === 'off') return;
    void playAccent(auto);
  }, [dict?.word, dict?.loading]);

  if (!dict) return null;

  const pos = tooltipPosition(dict.x, dict.y, window.innerWidth, window.innerHeight);
  const posStyle: Record<string, string> = { left: `${pos.left}px` };
  if ('top' in pos) posStyle.top = `${pos.top}px`;
  else posStyle.bottom = `${pos.bottom}px`;

  const currentMark = wordMarks.value[dict.lemma];

  const toggleWordMark = async (nextMark: 'known' | 'learning') => {
    if (!activeBook) return;
    const actionMark = currentMark === nextMark ? 'clear' : nextMark;
    try {
      const sc = await callTool('reader_annotations', {
        action: 'set_word_mark',
        bookId: activeBook.bookId,
        word: dict.lemma,
        mark: actionMark,
      });
      if (sc.wordMarks) wordMarks.value = sc.wordMarks;
      showToast(
        actionMark === 'clear'
          ? `已清除「${dict.lemma}」標記`
          : actionMark === 'known'
          ? `已標記「${dict.lemma}」為熟記`
          : `已標記「${dict.lemma}」為學習中`,
      );
    } catch {
      // ignore
    }
  };

  const saveVocab = async () => {
    if (!activeBook) return;
    const firstDef = dict.entry?.meanings?.[0]?.definitions?.[0]?.definition ?? '';
    try {
      const sc = await callTool('reader_annotations', {
        action: 'add_vocab',
        bookId: activeBook.bookId,
        word: dict.word,
        meaning: firstDef,
        context: dict.contextSentence,
        chapterIndex: ch?.chapterIndex ?? 0,
        chapterTitle: ch?.title ?? '',
        unitId: dict.unitId ?? undefined,
      });
      if (sc.vocab) allVocab.value = sc.vocab;
      if (sc.wordMarks) wordMarks.value = sc.wordMarks;
      showToast(`已收錄至生字本：${dict.word}`);
    } catch (err: any) {
      showToast(`加入失敗：${err?.message || err}`);
    }
  };

  const askContext = async () => {
    if (!activeBook || !ch) return;
    const prompt = `我在讀《${activeBook.title}》「${ch.title}」，遇到單字「${dict.word}」，句子是：\n> ${dict.contextSentence}\n請幫我用繁體中文解釋它在這句語境下的意思與語氣，並用 save_vocab_meaning 存進生字本。`;
    activeDict.value = null;
    await sendChatMessage(prompt);
  };

  return (
    <div
      class="floating-card dict-card"
      style={posStyle}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:6px">
        <div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap">
          <span style="font-family:var(--font-serif);font-size:17px;font-weight:500">
            {dict.entry?.word || dict.word}
          </span>
          {dict.entry?.phonetic && (
            <span style="font-size:12px;color:var(--text-tertiary)">{dict.entry.phonetic}</span>
          )}
          {dict.levelLabel && <span class="badge-pill">{dict.levelLabel}</span>}
        </div>
        <div style="display:flex;gap:3px;align-items:center">
          <button
            class="btn btn-ghost"
            style="height:22px;font-size:11px;padding:0 5px"
            disabled={pronLoading === 'uk'}
            onClick={() => void playAccent('uk')}
          >
            UK
          </button>
          <button
            class="btn btn-ghost"
            style="height:22px;font-size:11px;padding:0 5px"
            disabled={pronLoading === 'us'}
            onClick={() => void playAccent('us')}
          >
            US
          </button>
          <button
            class="btn btn-ghost btn-icon"
            style="height:22px;min-width:22px"
            onClick={() => (activeDict.value = null)}
          >
            <IconX size={13} />
          </button>
        </div>
      </div>

      <div class="dict-body">
        {dict.loading ? (
          <div style="color:var(--text-tertiary);padding:6px 0">查詢字典中…</div>
        ) : dict.entry?.found && Array.isArray(dict.entry.meanings) ? (
          dict.entry.meanings.map((m: any, idx: number) => (
            <div key={idx} style="display:flex;flex-direction:column;gap:3px">
              <div style="font-size:10.5px;letter-spacing:0.08em;color:var(--accent-text);text-transform:uppercase">
                {m.partOfSpeech}
              </div>
              {(m.definitions ?? []).slice(0, 2).map((d: any, di: number) => (
                <div key={di} style="font-size:12.5px;line-height:1.5;color:var(--text-primary)">
                  <div>{d.definition}</div>
                  {d.example && (
                    <div style="font-size:11.5px;color:var(--text-secondary);font-style:italic;margin-top:2px">
                      “{d.example}”
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))
        ) : (
          <div style="color:var(--text-secondary);font-size:12px">
            字典查無「{dict.word}」，可點下方詢問語境。
          </div>
        )}
      </div>

      <div style="display:flex;gap:5px">
        <button
          class={`btn ${currentMark === 'known' ? 'btn-active' : ''}`}
          style="flex:1;height:25px;font-size:11.5px"
          onClick={() => void toggleWordMark('known')}
        >
          已熟記
        </button>
        <button
          class={`btn ${currentMark === 'learning' ? 'btn-active' : ''}`}
          style="flex:1;height:25px;font-size:11.5px"
          onClick={() => void toggleWordMark('learning')}
        >
          學習中
        </button>
      </div>

      <div class="dict-footer">
        <button class="btn btn-primary" style="flex:1" onClick={() => void askContext()}>
          問語境
        </button>
        <button class="btn" onClick={() => void saveVocab()}>
          收錄生字
        </button>
      </div>
      <audio ref={audioRef} style="display:none" />
    </div>
  );
}
