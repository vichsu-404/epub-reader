export interface TtsVoiceOption {
  readonly id: string;
  readonly label: string;
}

export interface TtsStyleOption {
  readonly id: string;
  readonly label: string;
  readonly instruct: string;
}

export interface TtsCatalog {
  readonly kokoro: {
    readonly id: 'kokoro';
    readonly label: string;
    readonly voices: readonly TtsVoiceOption[];
  };
  readonly qwen3: {
    readonly id: 'qwen3';
    readonly label: string;
    readonly voices: readonly TtsVoiceOption[];
    readonly styles: readonly TtsStyleOption[];
  };
}

export const TTS_CATALOG: TtsCatalog = {
  kokoro: {
    id: 'kokoro',
    label: 'Kokoro-82M (極速・自然英式/美式)',
    voices: [
      { id: 'bm_george', label: 'George · 英式男聲（沉穩敘事）' },
      { id: 'bm_lewis', label: 'Lewis · 英式男聲（清晰）' },
      { id: 'bf_emma', label: 'Emma · 英式女聲（溫潤）' },
      { id: 'af_heart', label: 'Heart · 美式女聲（自然）' },
      { id: 'am_michael', label: 'Michael · 美式男聲' },
    ],
  },
  qwen3: {
    id: 'qwen3',
    label: 'Qwen3-TTS (情感語調・支援中英)',
    voices: [
      { id: 'Ryan', label: 'Ryan (自然敘事男聲)' },
      { id: 'Aiden', label: 'Aiden (清亮男聲)' },
      { id: 'Vivian', label: 'Vivian (自然女聲)' },
      { id: 'Serena', label: 'Serena (溫柔女聲)' },
    ],
    styles: [
      {
        id: 'narrator',
        label: '紀錄片沉穩敘事',
        instruct:
          'Read calmly, clearly, and warmly like a BBC documentary narrator with natural pauses and intonation.',
      },
      {
        id: 'expressive',
        label: '生動有感情起伏',
        instruct:
          'Read with rich expressive intonation, engaging emphasis, and natural storytelling rhythm.',
      },
      {
        id: 'slow',
        label: '緩慢清晰學習用',
        instruct:
          'Speak slowly, clearly, and articulately for an English learner, with gentle pauses between clauses.',
      },
    ],
  },
};
