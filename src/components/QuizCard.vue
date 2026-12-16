<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Question } from '../db';

const props = defineProps<{
  question: Question;
  userChoice: string;
  isAnswered: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', option: string): void;
}>();

const isPlayingAudio = ref(false);
let activeAudio: HTMLAudioElement | null = null;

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
      <span v-if="question.ipa" class="ipa-pill">{{ question.ipa }}</span>
      <button
        v-if="question.audio_url && isAnswered"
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
      <span v-else-if="!question.ipa" class="group-label">辨析组：{{ question.group_name }}</span>
    </div>

    <!-- Render formatted sentence with custom blank space styling -->
    <div class="question-text" v-html="formattedQuestion"></div>

    <div class="options-grid" :class="{ answered: isAnswered }">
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
        <span class="option-word">{{ option }}</span>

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
