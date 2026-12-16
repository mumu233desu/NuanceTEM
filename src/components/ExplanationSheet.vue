<script setup lang="ts">
import { ref, computed } from 'vue';
import { TAXONOMY_MECHANISMS, previewFSRS, type Progress } from '../db';

const copySuccess = ref(false);

const props = withDefaults(defineProps<{
  visible: boolean;
  isCorrect: boolean;
  answer: string;
  userChoice: string;
  translation: string;
  analysis: Record<string, string>;
  isMastered: boolean;
  questionText: string;
  optionsList: string[];
  taxonomyNotes?: string;
  mechanism?: string;
  progress?: Progress | null;
  isReviewMode?: boolean;
  isPracticeMode?: boolean;
  reRatingFrom?: number | null;
  canUndo?: boolean;
  enDefinitions?: { pos: string; def: string }[];
  phrases?: string[];
  examples?: string[];
  synonyms?: string[];
  antonyms?: string[];
  etymology?: string;
  synsNote?: string;
}>(), {
  progress: null,
  isReviewMode: false,
  isPracticeMode: false,
  reRatingFrom: null,
  canUndo: false,
  enDefinitions: () => [],
  phrases: () => [],
  examples: () => [],
  synonyms: () => [],
  antonyms: () => [],
  etymology: '',
  synsNote: '',
});

const emit = defineEmits<{
  (e: 'toggleMaster'): void;
  (e: 'rateDifficulty', quality: number): void;
  (e: 'undo'): void;
}>();

const qualityLabel = (q: number) => {
  if (q <= 2) return '重来';
  if (q === 3) return '困难';
  if (q === 4) return '良好';
  return '简单';
};

const orderedAnalysis = computed(() => {
  const entries = Object.entries(props.analysis || {});
  return entries.sort(([wordA], [wordB]) => {
    const score = (w: string) => {
      if (w === props.answer) return 0;
      if (!props.isCorrect && w === props.userChoice) return 1;
      return 2;
    };
    return score(wordA) - score(wordB);
  });
});

const intervalHints = computed(() => {
  if (props.isPracticeMode) {
    return {
      again: '仅记录',
      hard: '仅记录',
      good: '仅记录',
      easy: '仅记录',
    };
  }
  const hints = previewFSRS(props.progress);
  return {
    again: hints.again,
    hard: hints.hard,
    good: hints.good,
    easy: hints.easy,
  };
});

const copyPrompt = () => {
  const prompt = `我遇到了一道英语题：
${props.questionText}

我的选择是：${props.userChoice || '（未选择）'}
给定的正确答案是：${props.answer}
所有选项为：${props.optionsList.join(', ')}

请完成以下两项任务：
1. 请保持独立思考并首先评估：这道题干本身是否存在语法、搭配语境或逻辑上的错误？给定的“正确答案”是否真的是最佳选项？如果有错题或“中式英语”的嫌疑，请毫不犹豫地直接指出。
2. 在确定题目无误（或指出问题）后，请详细解释这些选项词汇之间的微妙区别，并说明为什么在这个特定语境下应该选 ${props.answer} 而不能选 ${props.userChoice}。`;

  navigator.clipboard.writeText(prompt).then(() => {
    copySuccess.value = true;
    setTimeout(() => {
      copySuccess.value = false;
    }, 2000);
  });
};
</script>

<template>
  <div v-if="visible" class="explanation-sheet scale-in" aria-live="polite">
    <div v-if="reRatingFrom !== null && reRatingFrom !== undefined" class="rerate-banner">
      已返回上一题（原评分：<strong>{{ qualityLabel(reRatingFrom) }}</strong>）— 请重新选择评分或按 <strong>1–4</strong> 修改
    </div>

    <!-- 紧凑头部：对错状态 + 考点标签 + 快捷操作 -->
    <div class="sheet-header">
      <div class="status-group">
        <span class="result-text" :class="isCorrect ? 'correct' : 'incorrect'">
          <template v-if="isCorrect">✓ 答对了</template>
          <template v-else>✗ 答错了 · 正确答案：<strong class="answer-word">{{ answer }}</strong></template>
        </span>

        <span
          v-if="mechanism && TAXONOMY_MECHANISMS[mechanism as keyof typeof TAXONOMY_MECHANISMS]"
          class="mech-pill"
          :class="'mech-' + mechanism.toLowerCase()"
        >
          {{ TAXONOMY_MECHANISMS[mechanism as keyof typeof TAXONOMY_MECHANISMS].label }}
        </span>
      </div>

      <div class="header-actions">
        <button
          v-if="canUndo && !isPracticeMode"
          type="button"
          class="action-chip"
          @click="emit('undo')"
          title="撤销上一题评分 (Z / Backspace)"
        >
          <span>撤销上一题</span>
        </button>

        <button
          type="button"
          class="action-chip"
          :class="{ success: copySuccess }"
          @click="copyPrompt"
          title="复制提示词给 AI 深入解析"
        >
          <svg v-if="!copySuccess" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <span>{{ copySuccess ? '已复制' : 'AI 解析' }}</span>
        </button>

        <button
          type="button"
          @click="emit('toggleMaster')"
          class="action-chip"
          :class="{ mastered: isMastered }"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
          </svg>
          <span>{{ isMastered ? '已熟记' : '熟记' }}</span>
        </button>
      </div>
    </div>

    <!-- 译文与辨析要点 -->
    <div class="translation-block">
      <p class="translation-line">
        <span class="inline-label">译文</span>
        <span>{{ translation }}</span>
      </p>
      <p v-if="taxonomyNotes" class="taxonomy-note-line">
        <span class="inline-label">要点</span>
        <span>{{ taxonomyNotes }}</span>
      </p>
      <div v-if="enDefinitions && enDefinitions.length" class="en-def-block">
        <span class="inline-label">英解</span>
        <div class="en-def-items">
          <p v-for="(item, idx) in enDefinitions.slice(0, 3)" :key="idx" class="en-def-line">
            <span v-if="item.pos" class="en-pos">{{ item.pos }}</span>
            <span>{{ item.def }}</span>
          </p>
        </div>
      </div>
      <div v-if="examples && examples.length" class="en-def-block">
        <span class="inline-label">例句</span>
        <div class="en-def-items">
          <p v-for="(ex, idx) in examples.slice(0, 2)" :key="idx" class="en-def-line example-line">
            {{ ex }}
          </p>
        </div>
      </div>
      <p v-if="synonyms && synonyms.length" class="taxonomy-note-line">
        <span class="inline-label">同义</span>
        <span>{{ synonyms.join(' · ') }}</span>
      </p>
      <p v-if="antonyms && antonyms.length" class="taxonomy-note-line">
        <span class="inline-label">反义</span>
        <span>{{ antonyms.join(' · ') }}</span>
      </p>
      <p v-if="phrases && phrases.length" class="taxonomy-note-line">
        <span class="inline-label">短语</span>
        <span>{{ phrases.join(' · ') }}</span>
      </p>
      <p v-if="synsNote" class="taxonomy-note-line">
        <span class="inline-label">辨析</span>
        <span>{{ synsNote }}</span>
      </p>
      <p v-if="etymology" class="taxonomy-note-line">
        <span class="inline-label">词源</span>
        <span>{{ etymology }}</span>
      </p>
    </div>

    <!-- 近义词辨析：细分割线词典列表 -->
    <div class="analysis-list">
      <div
        v-for="[option, detail] in orderedAnalysis"
        :key="option"
        class="analysis-row"
        :class="{
          'is-correct': option === answer,
          'is-wrong-choice': !isCorrect && option === userChoice
        }"
      >
        <div class="row-word-col">
          <span class="row-dot" aria-hidden="true"></span>
          <span class="row-word">{{ option }}</span>
          <span v-if="option === answer" class="row-tag correct">正解</span>
          <span v-else-if="!isCorrect && option === userChoice" class="row-tag wrong">误选</span>
        </div>
        <p class="row-detail">{{ detail }}</p>
      </div>
    </div>

    <!-- 合并后的底部 SRS 评分与切题栏 -->
    <div class="srs-action-bar">
      <div class="srs-hint">
        {{ isPracticeMode ? '自由刷题模式（不改变 FSRS 记忆排程 · Enter 下一题）' : '评估掌握度并进入下一题（键盘 1–4 评分，Enter 默认良好，Z 撤销）' }}
      </div>
      <div class="rate-buttons">
        <button
          type="button"
          @click="emit('rateDifficulty', isCorrect ? 2 : 0)"
          class="rate-btn again"
          :class="{ 'was-selected': reRatingFrom !== null && reRatingFrom !== undefined && reRatingFrom <= 2 }"
        >
          <span class="rate-label"><kbd class="kbd">1</kbd> 重来</span>
          <span class="rate-interval">{{ intervalHints.again }}</span>
        </button>
        <button
          type="button"
          @click="emit('rateDifficulty', 3)"
          class="rate-btn hard"
          :class="{ 'was-selected': reRatingFrom === 3 }"
        >
          <span class="rate-label"><kbd class="kbd">2</kbd> 困难</span>
          <span class="rate-interval">{{ intervalHints.hard }}</span>
        </button>
        <button
          type="button"
          @click="emit('rateDifficulty', 4)"
          class="rate-btn good"
          :class="{ 'was-selected': reRatingFrom === 4 }"
        >
          <span class="rate-label"><kbd class="kbd">3</kbd> 良好</span>
          <span class="rate-interval">{{ intervalHints.good }}</span>
        </button>
        <button
          type="button"
          @click="emit('rateDifficulty', 5)"
          class="rate-btn easy"
          :class="{ 'was-selected': reRatingFrom === 5 }"
        >
          <span class="rate-label"><kbd class="kbd">4</kbd> 简单</span>
          <span class="rate-interval">{{ intervalHints.easy }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.explanation-sheet {
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-top: 1px solid var(--border-color);
  border-radius: 0 0 var(--radius-lg) var(--radius-lg);
  padding: 1.35rem 2rem 1.65rem;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
}

.rerate-banner {
  padding: 0.65rem 0.9rem;
  border-radius: var(--radius-sm);
  background: var(--warning-light);
  border: 1px solid var(--warning-border);
  color: var(--warning);
  font-size: 0.84rem;
  font-weight: 500;
}

.sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.status-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.6rem;
}

.result-text {
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.35;
}

.result-text.correct {
  color: var(--success);
}

.result-text.incorrect {
  color: var(--error);
}

.answer-word {
  color: var(--primary);
  font-family: var(--font-sans);
  font-weight: 700;
}

.mech-pill {
  font-size: 0.74rem;
  font-weight: 600;
  padding: 0.18rem 0.55rem;
  border-radius: 6px;
  white-space: nowrap;
}

.mech-pill.mech-mech_collocation { color: var(--mech-collocation); background-color: var(--mech-collocation-bg); }
.mech-pill.mech-mech_connotation { color: var(--mech-connotation); background-color: var(--mech-connotation-bg); }
.mech-pill.mech-mech_register { color: var(--mech-register); background-color: var(--mech-register-bg); }
.mech-pill.mech-mech_nuance { color: var(--mech-nuance); background-color: var(--mech-nuance-bg); }

.header-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.action-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.35rem 0.7rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--bg-surface);
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.action-chip svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.action-chip:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--teal-soft);
}

.action-chip.success {
  border-color: var(--success-border);
  background: var(--success-light);
  color: var(--success);
}

.action-chip.mastered {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--text-on-primary);
}

.action-chip.mastered svg {
  fill: currentColor;
}

.translation-block {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--border-color);
}

.translation-line,
.taxonomy-note-line {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  font-size: 0.96rem;
  line-height: 1.6;
  color: var(--text-main);
}

.taxonomy-note-line {
  color: var(--text-muted);
  font-size: 0.9rem;
}

.en-def-block {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  margin-top: 0.15rem;
}

.en-def-items {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.en-def-line {
  font-size: 0.9rem;
  line-height: 1.5;
  color: var(--text-main);
}

.example-line {
  color: var(--text-muted);
  font-style: italic;
}

.en-pos {
  font-style: italic;
  color: var(--primary);
  font-weight: 600;
  margin-right: 0.4rem;
}

.inline-label {
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--text-muted);
  background: var(--bg-subtle);
  padding: 0.1rem 0.45rem;
  border-radius: 4px;
  flex-shrink: 0;
}

.analysis-list {
  display: flex;
  flex-direction: column;
}

.analysis-row {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.7rem 0.85rem;
  border-radius: var(--radius-sm);
  border-bottom: 1px solid var(--border-color);
}

.analysis-row:last-child {
  border-bottom: none;
}

.analysis-row.is-correct {
  background: var(--success-light);
  border-bottom-color: transparent;
  margin-bottom: 0.35rem;
}

.analysis-row.is-wrong-choice {
  background: var(--error-light);
  border-bottom-color: transparent;
  margin-bottom: 0.35rem;
}

.row-word-col {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.row-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-light);
  flex-shrink: 0;
}

.analysis-row.is-correct .row-dot {
  background: var(--success);
}

.analysis-row.is-wrong-choice .row-dot {
  background: var(--error);
}

.row-word {
  font-family: var(--font-sans);
  font-weight: 700;
  font-size: 0.98rem;
  color: var(--text-main);
}

.analysis-row.is-correct .row-word {
  color: var(--success);
}

.analysis-row.is-wrong-choice .row-word {
  color: var(--error);
}

.row-tag {
  font-size: 0.7rem;
  font-weight: 700;
  padding: 0.08rem 0.4rem;
  border-radius: 4px;
}

.row-tag.correct {
  background: var(--success);
  color: #ffffff;
}

.row-tag.wrong {
  background: var(--error);
  color: #ffffff;
}

.row-detail {
  font-size: 0.92rem;
  line-height: 1.55;
  color: var(--text-main);
  padding-left: 0.9rem;
  overflow-wrap: break-word;
}

.srs-action-bar {
  padding-top: 1rem;
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.srs-hint {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-muted);
}

.rate-buttons {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.65rem;
}

.rate-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.1rem;
  padding: 0.65rem 0.4rem;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  font-weight: 600;
  transition: transform 0.12s ease, filter 0.15s ease;
}

.rate-btn:hover {
  filter: brightness(0.96);
}

.rate-btn:active {
  transform: scale(0.98);
}

.rate-btn.was-selected {
  box-shadow: 0 0 0 2px var(--primary);
}

.rate-label {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.9rem;
  font-weight: 700;
  line-height: 1.25;
}

.kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.15rem;
  height: 1.15rem;
  padding: 0 0.25rem;
  border-radius: 4px;
  font-family: var(--font-sans);
  font-size: 0.7rem;
  font-weight: 700;
  background: rgba(0, 0, 0, 0.06);
  border: 1px solid rgba(0, 0, 0, 0.1);
}

.rate-interval {
  font-size: 0.74rem;
  opacity: 0.85;
  line-height: 1.2;
}

.rate-btn.again {
  background: var(--error-light);
  color: var(--error);
  border-color: var(--error-border);
}

.rate-btn.hard {
  background: var(--warning-light);
  color: var(--warning);
  border-color: var(--warning-border);
}

.rate-btn.good {
  background: var(--info-light);
  color: var(--info);
  border-color: var(--info-border);
}

.rate-btn.easy {
  background: var(--success-light);
  color: var(--success);
  border-color: var(--success-border);
}

@media (max-width: 640px) {
  .explanation-sheet {
    padding: 1.15rem 1.15rem 1.25rem;
    gap: 0.95rem;
  }

  .analysis-row {
    padding: 0.6rem 0.65rem;
  }

  .row-detail {
    font-size: 0.88rem;
    padding-left: 0.75rem;
  }

  .rate-buttons {
    gap: 0.45rem;
  }

  .rate-btn {
    padding: 0.6rem 0.25rem;
  }

  .rate-label {
    font-size: 0.84rem;
  }

  .kbd {
    display: none;
  }

  .rate-interval {
    font-size: 0.7rem;
  }
}
</style>
