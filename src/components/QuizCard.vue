<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue';
import type { Question } from '../db';
import { VOCAB_MODE_OPTIONS, useVocabExerciseConfig, type VocabExerciseMode } from '../composables/useVocabExerciseConfig';

const props = withDefaults(defineProps<{
  question: Question;
  userChoice: string;
  isAnswered: boolean;
  mode?: VocabExerciseMode;
}>(), {
  mode: 'cloze',
});

const emit = defineEmits<{
  (e: 'select', option: string): void;
}>();

const { autoPlayAudio } = useVocabExerciseConfig();

const isPlayingAudio = ref(false);
const spellingInput = ref('');
const showSpellingHint = ref(false);
const spellingInputEl = ref<HTMLInputElement | null>(null);
let activeAudio: HTMLAudioElement | null = null;

const modeLabel = computed(() => {
  if (props.question.book_kind !== 'vocab') return '';
  return VOCAB_MODE_OPTIONS.find((m) => m.id === props.mode)?.label || '';
});

const canShowAudioBeforeAnswer = computed(
  () => props.mode === 'en_to_zh' || props.mode === 'flashcard' || props.mode === 'spelling'
);

const playPronunciation = () => {
  const url = props.question.audio_url;
  if (!url) return;
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  const audio = new Audio(url);
  activeAudio = audio;
  isPlayingAudio.value = true;
  audio.onended = () => {
    isPlayingAudio.value = false;
  };
  audio.onerror = () => {
    isPlayingAudio.value = false;
  };
  audio.play().catch(() => {
    isPlayingAudio.value = false;
  });
};

watch(
  () => [props.question.id, props.mode] as const,
  async () => {
    spellingInput.value = '';
    showSpellingHint.value = false;
    if (props.mode === 'spelling' && !props.isAnswered) {
      await nextTick();
      spellingInputEl.value?.focus();
    }
    if (autoPlayAudio.value && props.question.audio_url && canShowAudioBeforeAnswer.value) {
      playPronunciation();
    }
  },
  { immediate: true }
);

const stripIpa = (text: string) => {
  if (!text) return '';
  return text.replace(/^\/[^/]+\/\s*/, '').trim();
};

const promptMeaning = computed(() => {
  if (props.question.senses && props.question.senses.length > 0) {
    return props.question.senses.join('；');
  }
  const raw = props.question.distractor_analysis?.[props.question.answer] || '';
  return stripIpa(raw) || props.question.translation;
});

const optionLabelFor = (option: string) => {
  if (props.mode === 'en_to_zh') {
    const raw = props.question.distractor_analysis?.[option] || option;
    return stripIpa(raw) || option;
  }
  return option;
};

const revealFlashcard = () => {
  if (props.isAnswered) return;
  emit('select', props.question.answer);
};

const submitSpelling = () => {
  if (props.isAnswered) return;
  const typed = spellingInput.value.trim();
  const target = props.question.target_word.trim();
  const ans = props.question.answer.trim();
  if (typed && (typed.toLowerCase() === ans.toLowerCase() || typed.toLowerCase() === target.toLowerCase())) {
    emit('select', props.question.answer);
  } else {
    emit('select', typed || '（未作答）');
  }
};

// Replace ___ in question text with a styled blank element
const formattedQuestion = computed(() => {
  const blankHtml = `<span class="blank-indicator ${props.isAnswered ? 'answered' : ''}">${props.isAnswered ? props.question.answer : '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'}</span>`;
  return props.question.question.replace('___', blankHtml);
});

const getOptionClass = (option: string) => {
  if (!props.isAnswered) {
    return props.userChoice === option ? 'selected' : '';
  }

  if (option === props.question.answer) {
    return 'correct';
  }

  if (props.userChoice === option && option !== props.question.answer) {
    return 'incorrect';
  }

  return 'disabled';
};
</script>

<template>
  <div class="quiz-card" :class="{ 'has-explanation': isAnswered }">
    <div class="card-meta">
      <span class="badge badge-primary">{{ question.book_kind === 'vocab' ? '核心词库' : question.level }}</span>
      <span v-if="modeLabel" class="mode-pill">{{ modeLabel }}</span>
      <span v-if="question.ipa && (mode !== 'zh_to_en' || isAnswered)" class="ipa-pill">{{ question.ipa }}</span>
      <button
        v-if="question.audio_url && (isAnswered || canShowAudioBeforeAnswer)"
        type="button"
        class="audio-btn"
        :class="{ playing: isPlayingAudio }"
        @click="playPronunciation"
        title="播放美式发音"
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        </svg>
        <span>发音</span>
      </button>
      <span v-else-if="!question.ipa && question.book_kind !== 'vocab'" class="group-label">辨析组：{{ question.group_name }}</span>
    </div>

    <!-- 1. 看英选义 / 闪卡自测：大号目标词 -->
    <div v-if="mode === 'en_to_zh' || mode === 'flashcard'" class="word-prompt-block">
      <div class="big-target-word">{{ question.target_word }}</div>
      <p v-if="mode === 'flashcard' && !isAnswered" class="prompt-subhint">回想词义与用法，点击下方按钮或按 <kbd class="kbd-inline">Space</kbd> 查看解析</p>
    </div>

    <!-- 2. 看义选词 / 拼写巩固：中文释义提示 -->
    <div v-else-if="mode === 'zh_to_en' || mode === 'spelling'" class="meaning-prompt-block">
      <div class="meaning-prompt-text">{{ promptMeaning }}</div>
      <p v-if="mode === 'spelling' && showSpellingHint && !isAnswered" class="prompt-subhint">
        首字母提示：<strong>{{ question.target_word.slice(0, 2) }}{{ '_'.repeat(Math.max(1, question.target_word.length - 2)) }}</strong>（共 {{ question.target_word.length }} 个字母）
      </p>
    </div>

    <!-- 3. 默认例句完形 -->
    <div v-else class="question-text" v-html="formattedQuestion"></div>

    <!-- 闪卡模式翻转按钮 -->
    <div v-if="mode === 'flashcard' && !isAnswered" class="flashcard-actions">
      <button type="button" class="reveal-btn" @click="revealFlashcard">
        查看释义与例句（Space）
      </button>
    </div>

    <!-- 拼写模式输入框 -->
    <div v-else-if="mode === 'spelling' && !isAnswered" class="spelling-box">
      <input
        ref="spellingInputEl"
        v-model="spellingInput"
        type="text"
        class="spelling-input"
        placeholder="输入英文单词，按 Enter 提交..."
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        @keydown.enter.prevent="submitSpelling"
      />
      <div class="spelling-actions">
        <button type="button" class="hint-btn" @click="showSpellingHint = !showSpellingHint">
          {{ showSpellingHint ? '隐藏提示' : '提示首字母' }}
        </button>
        <button type="button" class="submit-spelling-btn" @click="submitSpelling">
          提交拼写
        </button>
      </div>
    </div>

    <!-- 四选一选项网格（cloze / en_to_zh / zh_to_en） -->
    <div v-else-if="mode !== 'flashcard' && mode !== 'spelling'" class="options-grid" :class="{ answered: isAnswered, 'single-col': mode === 'en_to_zh' }">
      <button
        v-for="(option, index) in question.options"
        :key="option"
        type="button"
        @click="!isAnswered && emit('select', option)"
        :disabled="isAnswered"
        class="option-btn"
        :class="getOptionClass(option)"
      >
        <span class="option-index">{{ String.fromCharCode(65 + index) }}</span>
        <span class="option-word">{{ optionLabelFor(option) }}</span>

        <!-- Icon indicating correct/incorrect state -->
        <span class="state-icon" v-if="isAnswered && (option === question.answer || userChoice === option)">
          <svg v-if="option === question.answer" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" class="check" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" class="cross" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.quiz-card {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  width: 100%;
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  padding: 1.75rem 2rem;
  box-shadow: var(--shadow-sm);
}

.quiz-card.has-explanation {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  border-bottom: none;
  padding-bottom: 1.5rem;
}

.card-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.65rem;
}

.group-label {
  font-size: 0.84rem;
  color: var(--text-muted);
  font-weight: 500;
}

.ipa-pill {
  font-size: 0.85rem;
  color: var(--text-muted);
  font-family: var(--font-sans);
  background: var(--bg-subtle);
  padding: 0.12rem 0.5rem;
  border-radius: 6px;
}

.audio-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--primary);
  background: var(--primary-light, rgba(37, 99, 235, 0.08));
  border: 1px solid transparent;
  padding: 0.14rem 0.55rem;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.12s ease;
}

.audio-btn svg {
  width: 14px;
  height: 14px;
}

.audio-btn:hover {
  background: rgba(37, 99, 235, 0.14);
}

.audio-btn.playing {
  border-color: var(--primary);
}

.question-text {
  font-family: var(--font-serif);
  font-size: 1.42rem;
  line-height: 1.7;
  color: var(--text-main);
  font-weight: 500;
  overflow-wrap: break-word;
  word-break: break-word;
}

:deep(.blank-indicator) {
  display: inline-block;
  min-width: 78px;
  border-bottom: 2px solid var(--border-strong);
  text-align: center;
  margin: 0 0.35rem;
  font-weight: 600;
  color: var(--primary);
  transition: border-color 0.2s ease, color 0.2s ease;
  padding: 0 0.2rem;
}

:deep(.blank-indicator.answered) {
  border-bottom-color: var(--primary);
  color: var(--primary);
}

.options-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}

.options-grid.single-col {
  grid-template-columns: 1fr;
}

.mode-pill {
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--primary);
  background: var(--primary-light);
  padding: 0.12rem 0.5rem;
  border-radius: 999px;
}

.word-prompt-block,
.meaning-prompt-block {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.35rem 0;
}

.big-target-word {
  font-family: var(--font-serif);
  font-size: 2.1rem;
  font-weight: 700;
  color: var(--text-main);
  letter-spacing: -0.01em;
}

.meaning-prompt-text {
  font-size: 1.2rem;
  font-weight: 600;
  line-height: 1.65;
  color: var(--text-main);
}

.prompt-subhint {
  font-size: 0.88rem;
  color: var(--text-muted);
}

.kbd-inline {
  display: inline-block;
  padding: 0.05rem 0.35rem;
  border-radius: 4px;
  font-size: 0.78rem;
  font-weight: 700;
  background: var(--bg-subtle);
  border: 1px solid var(--border-color);
}

.flashcard-actions {
  display: flex;
}

.reveal-btn {
  width: 100%;
  padding: 0.95rem 1.25rem;
  border-radius: var(--radius-md);
  background: var(--primary);
  color: var(--text-on-primary);
  font-weight: 700;
  font-size: 1rem;
  cursor: pointer;
  transition: filter 0.15s ease;
}

.reveal-btn:hover {
  filter: brightness(0.95);
}

.spelling-box {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.spelling-input {
  width: 100%;
  padding: 0.85rem 1rem;
  border-radius: var(--radius-md);
  border: 1.5px solid var(--border-strong);
  background: var(--bg-app);
  color: var(--text-main);
  font-size: 1.12rem;
  font-family: var(--font-sans);
  outline: none;
}

.spelling-input:focus {
  border-color: var(--primary);
}

.spelling-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.65rem;
}

.hint-btn {
  padding: 0.55rem 0.95rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-weight: 600;
  font-size: 0.88rem;
}

.submit-spelling-btn {
  padding: 0.55rem 1.25rem;
  border-radius: var(--radius-sm);
  background: var(--primary);
  color: var(--text-on-primary);
  font-weight: 700;
  font-size: 0.92rem;
}

@media (max-width: 339px) {
  .options-grid {
    grid-template-columns: 1fr;
  }
}

.option-btn {
  display: flex;
  align-items: center;
  padding: 0.85rem 1.1rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease;
  position: relative;
  min-width: 0;
}

.option-btn:not(:disabled):hover {
  border-color: var(--primary);
  background-color: var(--teal-soft);
}

.option-btn:not(:disabled):active {
  background-color: var(--primary-light);
}

.option-index {
  font-family: var(--font-display);
  font-weight: 700;
  background-color: var(--bg-subtle);
  color: var(--text-muted);
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.8rem;
  margin-right: 0.75rem;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.option-btn:not(:disabled):hover .option-index {
  background-color: var(--primary);
  color: var(--text-on-primary);
}

.option-word {
  font-family: var(--font-sans);
  font-weight: 500;
  font-size: 1.05rem;
  color: var(--text-main);
  flex: 1;
  min-width: 0;
  overflow-wrap: break-word;
  line-height: 1.3;
}

/* Response states styling */
.option-btn.selected {
  border-color: var(--primary);
  background-color: var(--primary-light);
}

.option-btn.selected .option-word {
  color: var(--primary);
  font-weight: 600;
}

.option-btn.selected .option-index {
  background-color: var(--primary);
  color: var(--text-on-primary);
}

.option-btn.correct {
  border-color: var(--success-border);
  background-color: var(--success-light);
}

.option-btn.correct .option-index {
  background-color: var(--success);
  color: #ffffff;
}

.option-btn.correct .option-word {
  color: var(--success);
  font-weight: 700;
}

.option-btn.incorrect {
  border-color: var(--error-border);
  background-color: var(--error-light);
}

.option-btn.incorrect .option-index {
  background-color: var(--error);
  color: #ffffff;
}

.option-btn.incorrect .option-word {
  color: var(--error);
  font-weight: 700;
}

.option-btn.disabled {
  opacity: 0.58;
  cursor: default;
  background-color: var(--bg-app);
}

.state-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-left: 0.4rem;
  flex-shrink: 0;
}

.state-icon svg {
  width: 100%;
  height: 100%;
}

.state-icon svg.check {
  color: var(--success);
}

.state-icon svg.cross {
  color: var(--error);
}

@media (max-width: 640px) {
  .quiz-card {
    padding: 1.25rem 1.15rem;
    gap: 1.15rem;
  }

  .quiz-card.has-explanation {
    padding-bottom: 1.15rem;
  }

  .question-text {
    font-size: 1.22rem;
    line-height: 1.65;
  }

  .options-grid {
    gap: 0.55rem;
  }

  .option-btn {
    padding: 0.7rem 0.75rem;
  }

  .option-index {
    width: 22px;
    height: 22px;
    font-size: 0.72rem;
    margin-right: 0.5rem;
  }

  .option-word {
    font-size: 0.94rem;
  }

  .state-icon {
    width: 15px;
    height: 15px;
    margin-left: 0.25rem;
  }
}
</style>
