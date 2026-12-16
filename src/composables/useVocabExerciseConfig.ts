import { ref, watch } from 'vue';
import type { Question } from '../db';

export type VocabExerciseMode = 'en_to_zh' | 'zh_to_en' | 'flashcard' | 'cloze' | 'spelling';

export interface VocabModeMeta {
  id: VocabExerciseMode;
  label: string;
  desc: string;
}

export const VOCAB_MODE_OPTIONS: VocabModeMeta[] = [
  { id: 'en_to_zh', label: '看英选义', desc: '看单词与发音，四选一选释义' },
  { id: 'zh_to_en', label: '看义选词', desc: '看中文释义，四选一选单词' },
  { id: 'flashcard', label: '闪卡自测', desc: '只看单词与发音，翻转后自评' },
  { id: 'cloze', label: '例句完形', desc: '语境例句挖空四选一' },
  { id: 'spelling', label: '拼写巩固', desc: '看释义与发音，手打拼出单词' },
];

const MODES_STORAGE_KEY = 'nuancetem_vocab_modes';
const AUTO_AUDIO_STORAGE_KEY = 'nuancetem_auto_play_audio';
const DEFAULT_MODES: VocabExerciseMode[] = ['en_to_zh', 'zh_to_en', 'flashcard', 'cloze'];

const VALID_MODES = new Set<VocabExerciseMode>(VOCAB_MODE_OPTIONS.map((m) => m.id));

function loadInitialModes(): VocabExerciseMode[] {
  try {
    const raw = localStorage.getItem(MODES_STORAGE_KEY);
    if (!raw) return [...DEFAULT_MODES];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_MODES];
    const filtered = parsed.filter((m): m is VocabExerciseMode => VALID_MODES.has(m));
    return filtered.length > 0 ? filtered : [...DEFAULT_MODES];
  } catch {
    return [...DEFAULT_MODES];
  }
}

const selectedVocabModes = ref<VocabExerciseMode[]>(loadInitialModes());
const autoPlayAudio = ref<boolean>(localStorage.getItem(AUTO_AUDIO_STORAGE_KEY) === '1');

watch(
  selectedVocabModes,
  (val) => {
    localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(val));
  },
  { deep: true }
);

watch(autoPlayAudio, (val) => {
  localStorage.setItem(AUTO_AUDIO_STORAGE_KEY, val ? '1' : '0');
});

export function useVocabExerciseConfig() {
  const toggleVocabMode = (mode: VocabExerciseMode) => {
    const exists = selectedVocabModes.value.includes(mode);
    if (exists) {
      if (selectedVocabModes.value.length <= 1) return; // 至少保留 1 种题型
      selectedVocabModes.value = selectedVocabModes.value.filter((m) => m !== mode);
    } else {
      selectedVocabModes.value = [...selectedVocabModes.value, mode];
    }
  };

  const setSingleVocabMode = (mode: VocabExerciseMode) => {
    selectedVocabModes.value = [mode];
  };

  const pickVocabMode = (q: Question): VocabExerciseMode => {
    if (q.book_kind !== 'vocab') return 'cloze';
    const pool = selectedVocabModes.value.length > 0 ? selectedVocabModes.value : DEFAULT_MODES;
    return pool[Math.floor(Math.random() * pool.length)];
  };

  return {
    selectedVocabModes,
    autoPlayAudio,
    toggleVocabMode,
    setSingleVocabMode,
    pickVocabMode,
  };
}
