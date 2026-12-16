<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue';
import {
  db,
  type Question,
  type Progress,
  recordAttempt,
  revertAttempt,
  toggleMastered,
  getDailyLimits,
  getTodayStudyStats,
  getTodayReviewCutoff,
} from '../db';
import { useScope, type LevelScope } from '../composables/useScope';
import { availableBooks } from '../db/loader';
import { prefetchVocabQueue } from '../db/dictPrefetch';
import { useVocabExerciseConfig, type VocabExerciseMode } from '../composables/useVocabExerciseConfig';
import QuizCard from '../components/QuizCard.vue';
import ExplanationSheet from '../components/ExplanationSheet.vue';

const { currentScope, setScope } = useScope();
const { pickVocabMode } = useVocabExerciseConfig();

const dueQuestions = ref<Question[]>([]);
const currentQuestion = ref<Question | null>(null);
const currentExerciseMode = ref<VocabExerciseMode>('cloze');
const currentProgress = ref<Progress | null>(null);
const currentIndex = ref(0);
const userChoice = ref('');
const isAnswered = ref(false);
const isCorrect = ref(false);
const showExplanation = ref(false);
const isLoading = ref(true);

const totalDueAvailable = ref(0);
const reviewedToday = ref(0);
const dailyReviewLimit = ref(50);
const extraReviewBonus = ref(0);
const isLimitReached = ref(false);

const forecast = ref<{ dayStr: string, count: number }[]>([]);

const changeLevel = (lvl: LevelScope) => {
  setScope(lvl);
};

interface ShortTermItem {
  question: Question;
  dueAt: number;
}

interface ReviewHistoryEntry {
  question: Question;
  userChoice: string;
  isCorrect: boolean;
  previousProgress: Progress | null;
  logId: number;
  chosenQuality: number;
  wasFromShortTerm: boolean;
  previousIndex: number;
  previousShortTermQueue: ShortTermItem[];
}

const shortTermQueue = ref<ShortTermItem[]>([]);
const historyStack = ref<ReviewHistoryEntry[]>([]);
const isFromShortTerm = ref(false);
const lastAnsweredId = ref<string | null>(null);
const reRatingFrom = ref<number | null>(null);

const loadForecast = async () => {
  const cutoff = getTodayReviewCutoff();
  const oneDay = 24 * 60 * 60 * 1000;

  let learningProgress = await db.progress
    .where('status')
    .equals('learning')
    .filter(p => p.nextReview > cutoff)
    .toArray();

  if (currentScope.value !== 'ALL') {
    const levelIds = new Set(await db.questions.where('level').equals(currentScope.value).primaryKeys());
    learningProgress = learningProgress.filter(p => levelIds.has(p.questionId));
  }

  const counts = [0, 0, 0, 0, 0];

  learningProgress.forEach(p => {
    const daysAhead = Math.floor((p.nextReview - cutoff) / oneDay) + 1;
    if (daysAhead >= 1 && daysAhead <= 5) {
      counts[daysAhead - 1]++;
    }
  });

  const labels = ['明天', '后天', '大后天', '4天后', '5天后'];
  forecast.value = counts.map((count, i) => ({
    dayStr: labels[i],
    count
  }));
};

const loadDueQuestions = async () => {
  isLoading.value = true;
  isLimitReached.value = false;
  shortTermQueue.value = [];
  historyStack.value = [];
  reRatingFrom.value = null;

  const limits = getDailyLimits();
  dailyReviewLimit.value = limits.dailyReviewLimit;

  const stats = await getTodayStudyStats(null);
  reviewedToday.value = stats.reviewCountToday;

  const cutoff = getTodayReviewCutoff();

  let dueProgress = await db.progress
    .where('status')
    .equals('learning')
    .filter(p => p.nextReview <= cutoff)
    .toArray();

  if (currentScope.value !== 'ALL') {
    const levelIds = new Set(await db.questions.where('level').equals(currentScope.value).primaryKeys());
    dueProgress = dueProgress.filter(p => levelIds.has(p.questionId));
  }

  totalDueAvailable.value = dueProgress.length;

  // 若启用每日复习上限，按剩余额度截取本次队列
  if (dailyReviewLimit.value > 0) {
    const effectiveLimit = dailyReviewLimit.value + extraReviewBonus.value;
    const remainingQuota = Math.max(0, effectiveLimit - reviewedToday.value);
    if (remainingQuota === 0 && dueProgress.length > 0) {
      isLimitReached.value = true;
      dueQuestions.value = [];
      currentQuestion.value = null;
      await loadForecast();
      isLoading.value = false;
      return;
    }
    dueProgress.sort((a, b) => a.nextReview - b.nextReview);
    dueProgress = dueProgress.slice(0, remainingQuota);
  } else {
    dueProgress.sort((a, b) => a.nextReview - b.nextReview);
  }

  if (dueProgress.length === 0) {
    dueQuestions.value = [];
    currentQuestion.value = null;
    await loadForecast();
    isLoading.value = false;
    return;
  }

  const dueIds = dueProgress.map(p => p.questionId);
  const questions = await db.questions.where('id').anyOf(dueIds).toArray();
  const idToProgressMap = new Map(dueProgress.map(p => [p.questionId, p]));

  dueQuestions.value = questions.sort((a, b) => {
    const nextA = idToProgressMap.get(a.id)?.nextReview ?? 0;
    const nextB = idToProgressMap.get(b.id)?.nextReview ?? 0;
    return nextA - nextB;
  });

  currentIndex.value = 0;
  await setCurrentQuestion();
  isLoading.value = false;

  void prefetchVocabQueue(
    dueQuestions.value,
    (id, patch) => {
      const idx = dueQuestions.value.findIndex((q) => q.id === id);
      if (idx !== -1) {
        dueQuestions.value[idx] = { ...dueQuestions.value[idx], ...patch };
      }
      if (currentQuestion.value?.id === id) {
        currentQuestion.value = { ...currentQuestion.value, ...patch };
      }
    },
    25
  );
};

const addExtraReviewQuota = () => {
  extraReviewBonus.value += 20;
  loadDueQuestions();
};

watch(currentScope, () => {
  loadDueQuestions();
});

const setCurrentQuestion = async () => {
  userChoice.value = '';
  isAnswered.value = false;
  isCorrect.value = false;
  showExplanation.value = false;
  reRatingFrom.value = null;

  // 1. 优先检查当轮短期重学队列中已到期的词条
  if (shortTermQueue.value.length > 0) {
    const now = Date.now();
    const dueIdx = shortTermQueue.value.findIndex(
      (item) =>
        item.dueAt <= now &&
        (shortTermQueue.value.length === 1 || item.question.id !== lastAnsweredId.value)
    );
    if (dueIdx !== -1) {
      const [item] = shortTermQueue.value.splice(dueIdx, 1);
      currentQuestion.value = item.question;
      currentExerciseMode.value = pickVocabMode(item.question);
      currentProgress.value = (await db.progress.get(item.question.id)) || null;
      isFromShortTerm.value = true;
      return;
    }
  }

  // 2. 正常到期复习队列
  if (dueQuestions.value.length > 0 && currentIndex.value < dueQuestions.value.length) {
    const selected = dueQuestions.value[currentIndex.value];
    currentQuestion.value = selected;
    currentExerciseMode.value = pickVocabMode(selected);
    currentProgress.value = (await db.progress.get(selected.id)) || null;
    isFromShortTerm.value = false;
    return;
  }

  // 3. 主队列完成但短期队列仍有词条时，提前拉出巩固
  if (shortTermQueue.value.length > 0) {
    shortTermQueue.value.sort((a, b) => a.dueAt - b.dueAt);
    const item = shortTermQueue.value.shift()!;
    currentQuestion.value = item.question;
    currentProgress.value = (await db.progress.get(item.question.id)) || null;
    isFromShortTerm.value = true;
    return;
  }

  currentQuestion.value = null;
  await loadForecast();
};

const handleSelect = (option: string) => {
  if (isAnswered.value) return;

  userChoice.value = option;
  isAnswered.value = true;
  isCorrect.value = option === currentQuestion.value?.answer;
  showExplanation.value = true;
};

const handleToggleMaster = async () => {
  if (!currentQuestion.value || !currentProgress.value) return;

  const nextVal = currentProgress.value.status !== 'mastered';
  await toggleMastered(currentQuestion.value.id, nextVal);

  const updated = await db.progress.get(currentQuestion.value.id);
  if (updated) {
    currentProgress.value = updated;
  }
};

const handleRateDifficulty = async (quality: number) => {
  if (!currentQuestion.value) return;
  const q = currentQuestion.value;
  const prevSnapshot = currentProgress.value ? { ...currentProgress.value } : null;
  const prevIndex = currentIndex.value;
  const prevShortTerm = shortTermQueue.value.map((item) => ({ ...item }));

  const { progress: updated, logId } = await recordAttempt(
    q.id,
    userChoice.value,
    isCorrect.value,
    quality,
    'review'
  );

  lastAnsweredId.value = q.id;
  reviewedToday.value++;

  if (!isFromShortTerm.value && dueQuestions.value[currentIndex.value]?.id === q.id) {
    currentIndex.value++;
  }

  shortTermQueue.value = shortTermQueue.value.filter((item) => item.question.id !== q.id);
  if (updated.interval < 1) {
    shortTermQueue.value.push({ question: q, dueAt: updated.nextReview });
  }

  historyStack.value = [
    ...historyStack.value.slice(-19),
    {
      question: q,
      userChoice: userChoice.value,
      isCorrect: isCorrect.value,
      previousProgress: prevSnapshot,
      logId,
      chosenQuality: quality,
      wasFromShortTerm: isFromShortTerm.value,
      previousIndex: prevIndex,
      previousShortTermQueue: prevShortTerm,
    },
  ];

  await setCurrentQuestion();
};

const handleUndoPrevious = async () => {
  if (historyStack.value.length === 0) return;
  const snap = historyStack.value[historyStack.value.length - 1];
  historyStack.value = historyStack.value.slice(0, -1);

  const restored = await revertAttempt(snap.question.id, snap.previousProgress, snap.logId);
  currentIndex.value = snap.previousIndex;
  shortTermQueue.value = snap.previousShortTermQueue.map((item) => ({ ...item }));
  reviewedToday.value = Math.max(0, reviewedToday.value - 1);

  currentQuestion.value = snap.question;
  currentProgress.value = restored;
  isFromShortTerm.value = snap.wasFromShortTerm;
  userChoice.value = snap.userChoice;
  isCorrect.value = snap.isCorrect;
  isAnswered.value = true;
  showExplanation.value = true;
  reRatingFrom.value = snap.chosenQuality;
};

const onKeydown = (e: KeyboardEvent) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  const key = e.key.toLowerCase();
  if ((key === 'z' || e.key === 'Backspace') && historyStack.value.length > 0) {
    e.preventDefault();
    handleUndoPrevious();
    return;
  }

  if (!currentQuestion.value) return;

  if (!isAnswered.value) {
    if (currentExerciseMode.value === 'flashcard' && e.code === 'Space') {
      e.preventDefault();
      handleSelect(currentQuestion.value.answer);
      return;
    }
    if (currentExerciseMode.value === 'flashcard' || currentExerciseMode.value === 'spelling') {
      return;
    }
    const idxMap: Record<string, number> = { '1': 0, '2': 1, '3': 2, '4': 3, a: 0, b: 1, c: 2, d: 3 };
    if (key in idxMap) {
      const opt = currentQuestion.value.options[idxMap[key]];
      if (opt) {
        e.preventDefault();
        handleSelect(opt);
      }
    }
    return;
  }

  if (e.key === '1') {
    e.preventDefault();
    handleRateDifficulty(isCorrect.value ? 2 : 0);
  } else if (e.key === '2') {
    e.preventDefault();
    handleRateDifficulty(3);
  } else if (e.key === '3' || e.key === 'Enter') {
    e.preventDefault();
    handleRateDifficulty(4);
  } else if (e.key === '4') {
    e.preventDefault();
    handleRateDifficulty(5);
  }
};

onMounted(() => {
  loadDueQuestions();
  window.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="review-view slide-up">
    <div class="header">
      <div class="title-row">
        <div>
          <h2>智能复习</h2>
          <p v-if="dueQuestions.length > 0">
            {{ currentScope === 'ALL' ? '综合题库' : (availableBooks.find(b => b.id === currentScope)?.label || currentScope) + ' 专项' }} 今日剩余 <span class="highlight">{{ Math.max(0, dueQuestions.length - currentIndex) }}</span> 道到期题目待复习。
          </p>
          <p v-else>
            {{ currentScope === 'ALL' ? '综合题库' : (availableBooks.find(b => b.id === currentScope)?.label || currentScope) + ' 专项' }} 当前暂无到期复习任务。
          </p>
        </div>
        <div class="level-tabs">
          <button
            class="level-tab-btn"
            :class="{ active: currentScope === 'ALL' }"
            @click="changeLevel('ALL')"
          >
            综合
          </button>
          <button
            v-for="book in availableBooks"
            :key="book.id"
            class="level-tab-btn"
            :class="{ active: currentScope === book.id }"
            @click="changeLevel(book.id as LevelScope)"
          >
            {{ book.label }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="isLoading" class="loading-state glass-card">
      <div class="spinner"></div>
      <p>正在拉取需要复习的到期错题...</p>
    </div>

    <div v-else-if="currentQuestion" class="quiz-container">
      <div class="progress-bar-container">
        <div class="progress-bar" :style="{ width: `${(currentIndex / dueQuestions.length) * 100}%` }"></div>
      </div>

      <QuizCard
        :question="currentQuestion"
        :userChoice="userChoice"
        :isAnswered="isAnswered"
        :mode="currentExerciseMode"
        @select="handleSelect"
      />

      <ExplanationSheet
        :visible="showExplanation"
        :isCorrect="isCorrect"
        :answer="currentQuestion.answer"
        :userChoice="userChoice"
        :translation="currentQuestion.translation"
        :analysis="currentQuestion.distractor_analysis"
        :isMastered="currentProgress?.status === 'mastered'"
        :questionText="currentQuestion.question"
        :optionsList="currentQuestion.options"
        :taxonomyNotes="currentQuestion.taxonomy_notes"
        :mechanism="currentQuestion.mechanism"
        :enDefinitions="currentQuestion.en_definitions"
        :phrases="currentQuestion.phrases"
        :examples="currentQuestion.examples"
        :synonyms="currentQuestion.synonyms"
        :antonyms="currentQuestion.antonyms"
        :etymology="currentQuestion.etymology"
        :synsNote="currentQuestion.syns_note"
        :progress="currentProgress"
        :isReviewMode="true"
        :reRatingFrom="reRatingFrom"
        :canUndo="historyStack.length > 0"
        @toggleMaster="handleToggleMaster"
        @rateDifficulty="handleRateDifficulty"
        @undo="handleUndoPrevious"
      />
    </div>

    <div v-else class="empty-state glass-card">
      <div class="empty-icon">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
          <polyline points="22 4 12 14.01 9 11.01"></polyline>
        </svg>
      </div>
      <template v-if="isLimitReached">
        <h3>今日复习上限已达成（{{ reviewedToday }} 题）</h3>
        <p>还有 {{ totalDueAvailable }} 道到期词条可留待明日分批消化，也可以继续加练。</p>
        <button type="button" class="btn-primary" @click="addExtraReviewQuota">继续加练 20 题</button>
      </template>
      <template v-else>
        <h3>今日复习计划已全部完成</h3>
        <p>暂时没有更多到期复习题目，可以前往“词汇挑战”学习新词条。</p>
      </template>

      <div class="forecast-container" v-if="forecast.length > 0">
        <h4>近期复习预告</h4>
        <div class="forecast-grid">
          <div class="forecast-card" v-for="item in forecast" :key="item.dayStr" :class="{ 'has-reviews': item.count > 0 }">
            <span class="day">{{ item.dayStr }}</span>
            <span class="count">{{ item.count }} 题</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.review-view {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  max-width: 800px;
  margin: 0 auto;
}

.header {
  margin-bottom: 0.5rem;
}

.title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem;
}

.level-tabs {
  display: flex;
  background: var(--bg-surface);
  padding: 0.2rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  gap: 0.2rem;
}

.level-tab-btn {
  padding: 0.42rem 0.85rem;
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.82rem;
  font-weight: 600;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  border: none;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.level-tab-btn:hover {
  color: var(--text-main);
}

.level-tab-btn.active {
  background: var(--primary);
  color: var(--text-on-primary);
  font-weight: 700;
}

.highlight {
  font-weight: 700;
  color: var(--warning);
  font-size: 1.05rem;
}

.quiz-container {
  display: flex;
  flex-direction: column;
}

.progress-bar-container {
  width: 100%;
  height: 6px;
  background-color: var(--bg-subtle);
  border-radius: 999px;
  overflow: hidden;
  margin-bottom: 1rem;
}

.progress-bar {
  height: 100%;
  background-color: var(--warning);
  border-radius: 999px;
  transition: width 0.3s ease;
}

.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 3rem;
  text-align: center;
}

.spinner {
  width: 36px;
  height: 36px;
  border: 3px solid var(--border-color);
  border-top-color: var(--primary);
  border-radius: 50%;
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.empty-state {
  text-align: center;
  padding: 3.5rem 2rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.85rem;
}

.empty-icon {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--success-light);
  color: var(--success);
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-icon svg {
  width: 26px;
  height: 26px;
}

.empty-state h3 {
  font-size: 1.35rem;
  margin-top: 0.25rem;
}

.forecast-container {
  width: 100%;
  margin-top: 1.5rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border-color);
}

.forecast-container h4 {
  font-size: 0.95rem;
  color: var(--text-muted);
  margin-bottom: 0.9rem;
}

.forecast-grid {
  display: flex;
  gap: 0.65rem;
  justify-content: center;
  flex-wrap: wrap;
}

.forecast-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0.65rem 0.95rem;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border-color);
  min-width: 78px;
}

.forecast-card.has-reviews {
  border-color: var(--amber-border);
  background: var(--amber-soft);
}

.forecast-card .day {
  font-size: 0.8rem;
  color: var(--text-muted);
  margin-bottom: 0.2rem;
}

.forecast-card .count {
  font-size: 1rem;
  font-weight: 700;
  color: var(--text-muted);
}

.forecast-card.has-reviews .count {
  color: var(--warning);
}
</style>
