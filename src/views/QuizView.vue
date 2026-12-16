<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import {
  db,
  type Question,
  type Progress,
  recordAttempt,
  revertAttempt,
  toggleMastered,
  createDefaultProgress,
  getDailyLimits,
  getTodayStudyStats,
  getTodayNewBonus,
  setTodayNewBonus,
  TAXONOMY_MECHANISMS,
} from '../db';
import { useScope, type LevelScope } from '../composables/useScope';
import { availableBooks } from '../db/loader';
import { prefetchVocabQueue } from '../db/dictPrefetch';
import {
  useVocabExerciseConfig,
  VOCAB_MODE_OPTIONS,
  type VocabExerciseMode,
} from '../composables/useVocabExerciseConfig';
import QuizCard from '../components/QuizCard.vue';
import ExplanationSheet from '../components/ExplanationSheet.vue';

const { currentScope, setScope } = useScope();
const { selectedVocabModes, toggleVocabMode, pickVocabMode } = useVocabExerciseConfig();

const currentQuestion = ref<Question | null>(null);
const currentExerciseMode = ref<VocabExerciseMode>('cloze');
const currentProgress = ref<Progress | null>(null);
const userChoice = ref('');
const isAnswered = ref(false);
const isCorrect = ref(false);
const showExplanation = ref(false);

interface ShortTermItem {
  question: Question;
  dueAt: number;
}

interface QuizHistoryEntry {
  question: Question;
  userChoice: string;
  isCorrect: boolean;
  previousProgress: Progress | null;
  logId: number;
  chosenQuality: number;
  wasFromShortTerm: boolean;
  previousShortTermQueue: ShortTermItem[];
}

const recentQuestionIds = ref<string[]>([]);
const currentMechFilter = ref<string>(localStorage.getItem('nuancetem_quiz_mech') || 'ALL');
const isPracticeMode = ref<boolean>(localStorage.getItem('nuancetem_practice_mode') === '1');

const shortTermQueue = ref<ShortTermItem[]>([]);
const historyStack = ref<QuizHistoryEntry[]>([]);
const lastAnsweredId = ref<string | null>(null);
const isFromShortTerm = ref(false);
const reRatingFrom = ref<number | null>(null);

const isCategoryEmpty = ref(false);
const isDailyLimitReached = ref(false);

const newToday = ref(0);
const dailyNewLimit = ref(20);
const extraNewBonus = ref(getTodayNewBonus());

const effectiveNewLimit = computed(() => dailyNewLimit.value + extraNewBonus.value);
const newProgressPercent = computed(() =>
  Math.min(100, Math.round((newToday.value / Math.max(1, effectiveNewLimit.value)) * 100))
);

const togglePracticeMode = () => {
  isPracticeMode.value = !isPracticeMode.value;
  localStorage.setItem('nuancetem_practice_mode', isPracticeMode.value ? '1' : '0');
  recentQuestionIds.value = [];
  loadNextQuestion();
};

const changeLevel = (lvl: LevelScope) => {
  if (currentScope.value === lvl) {
    recentQuestionIds.value = [];
    loadNextQuestion();
  } else {
    setScope(lvl);
  }
};

const isVocabBookScope = computed(
  () => availableBooks.value.find((b) => b.id === currentScope.value)?.kind === 'vocab'
);

watch(currentScope, () => {
  if (isVocabBookScope.value) {
    currentMechFilter.value = 'ALL';
  }
  recentQuestionIds.value = [];
  loadNextQuestion();
});

const changeMech = (mech: string) => {
  currentMechFilter.value = mech;
  localStorage.setItem('nuancetem_quiz_mech', mech);
  recentQuestionIds.value = [];
  loadNextQuestion();
};

const addExtraQuota = () => {
  extraNewBonus.value += 10;
  setTodayNewBonus(extraNewBonus.value);
  isDailyLimitReached.value = false;
  loadNextQuestion();
};

const applyEnrichPatch = (id: string, patch: Partial<Question>) => {
  if (currentQuestion.value?.id === id) {
    currentQuestion.value = { ...currentQuestion.value, ...patch };
  }
};

const presentQuestion = (q: Question, prog: Progress | null, fromShortTerm: boolean) => {
  currentQuestion.value = q;
  currentExerciseMode.value = pickVocabMode(q);
  currentProgress.value = prog || createDefaultProgress(q.id);
  isFromShortTerm.value = fromShortTerm;
  void prefetchVocabQueue([q], applyEnrichPatch, 1);
};

const loadNextQuestion = async () => {
  userChoice.value = '';
  isAnswered.value = false;
  isCorrect.value = false;
  showExplanation.value = false;
  isDailyLimitReached.value = false;
  reRatingFrom.value = null;

  const limits = getDailyLimits();
  dailyNewLimit.value = limits.dailyNewLimit;
  extraNewBonus.value = getTodayNewBonus();

  const stats = await getTodayStudyStats(null);
  newToday.value = stats.newCountToday;

  // 读取所有进度，区分 new / learning / mastered
  const allProgress = await db.progress.toArray();
  const progressMap = new Map(allProgress.map(p => [p.questionId, p]));

  // 1. 优先检查本轮短期巩固队列：已到期则立刻插入当前练习流
  if (!isPracticeMode.value && shortTermQueue.value.length > 0) {
    const now = Date.now();
    const dueIdx = shortTermQueue.value.findIndex(
      (item) =>
        item.dueAt <= now &&
        (shortTermQueue.value.length === 1 || item.question.id !== lastAnsweredId.value)
    );
    if (dueIdx !== -1) {
      const [item] = shortTermQueue.value.splice(dueIdx, 1);
      presentQuestion(item.question, progressMap.get(item.question.id) || null, true);
      return;
    }
  }

  let hitLimit = false;
  let picked: Question | null = null;

  let scopeQuestions: Question[] = [];
  if (currentScope.value !== 'ALL' && currentMechFilter.value !== 'ALL') {
    scopeQuestions = await db.questions
      .where('level').equals(currentScope.value)
      .filter(q => q.mechanism === currentMechFilter.value)
      .toArray();
  } else if (currentScope.value !== 'ALL') {
    scopeQuestions = await db.questions
      .where('level').equals(currentScope.value)
      .toArray();
  } else if (currentMechFilter.value !== 'ALL') {
    scopeQuestions = await db.questions
      .where('mechanism').equals(currentMechFilter.value)
      .toArray();
  } else {
    scopeQuestions = await db.questions.toArray();
  }

  isCategoryEmpty.value = scopeQuestions.length === 0;

  // 正常新学模式下检查每日新学限额
  if (!isPracticeMode.value && newToday.value >= effectiveNewLimit.value) {
    hitLimit = true;
  } else if (scopeQuestions.length > 0) {
    const inShortTerm = new Set(shortTermQueue.value.map(x => x.question.id));
    // 新学模式仅抽 status === 'new'；自由刷题模式可抽所有未熟记题
    const availableQuestions = scopeQuestions.filter(q => {
      if (inShortTerm.has(q.id)) return false;
      const p = progressMap.get(q.id);
      if (!p) return true;
      if (isPracticeMode.value) {
        return p.status !== 'mastered';
      }
      return p.status === 'new';
    });

    if (availableQuestions.length > 0) {
      let candidates = availableQuestions.filter(q => !recentQuestionIds.value.includes(q.id));
      if (candidates.length === 0) {
        recentQuestionIds.value = [];
        candidates = availableQuestions;
      }
      const randomIndex = Math.floor(Math.random() * candidates.length);
      picked = candidates[randomIndex];
      void prefetchVocabQueue(
        candidates.filter((c) => c.id !== picked!.id).slice(0, 10),
        applyEnrichPatch,
        10
      );
    }
  }

  if (picked) {
    recentQuestionIds.value.push(picked.id);
    if (recentQuestionIds.value.length > 20) {
      recentQuestionIds.value.shift();
    }
    presentQuestion(picked, progressMap.get(picked.id) || null, false);
    return;
  }

  // 2. 新词已达上限或已抽完时，若本轮仍有短期重学词条，提前拉出巩固
  if (!isPracticeMode.value && shortTermQueue.value.length > 0) {
    shortTermQueue.value.sort((a, b) => a.dueAt - b.dueAt);
    const item = shortTermQueue.value.shift()!;
    presentQuestion(item.question, progressMap.get(item.question.id) || null, true);
    return;
  }

  currentQuestion.value = null;
  if (hitLimit) {
    isDailyLimitReached.value = true;
  }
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
  const prevShortTerm = shortTermQueue.value.map((item) => ({ ...item }));

  const { progress: updated, logId } = await recordAttempt(
    q.id,
    userChoice.value,
    isCorrect.value,
    quality,
    isPracticeMode.value ? 'practice' : 'new'
  );

  lastAnsweredId.value = q.id;

  if (!isPracticeMode.value) {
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
        previousShortTermQueue: prevShortTerm,
      },
    ];
  }

  await loadNextQuestion();
};

const handleUndoPrevious = async () => {
  if (historyStack.value.length === 0 || isPracticeMode.value) return;
  const snap = historyStack.value[historyStack.value.length - 1];
  historyStack.value = historyStack.value.slice(0, -1);

  const restored = await revertAttempt(snap.question.id, snap.previousProgress, snap.logId);
  shortTermQueue.value = snap.previousShortTermQueue.map((item) => ({ ...item }));
  newToday.value = Math.max(0, newToday.value - 1);
  isDailyLimitReached.value = false;

  currentQuestion.value = snap.question;
  currentProgress.value = restored || createDefaultProgress(snap.question.id);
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
  if ((key === 'z' || e.key === 'Backspace') && historyStack.value.length > 0 && !isPracticeMode.value) {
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
  loadNextQuestion();
  window.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="quiz-view slide-up">
    <div class="header">
      <div class="title-row">
        <div>
          <h2>{{ isPracticeMode ? '自由刷题' : '每日新词学习' }}</h2>
          <p v-if="!isPracticeMode">
            仅抽取未学新词 · 今日已新学 <strong>{{ newToday }}</strong> / {{ effectiveNewLimit }} 题
          </p>
          <p v-else>
            自由突击模式 · 不消耗每日新学名额，也不改变 FSRS 记忆排程
          </p>
        </div>
        <div class="header-controls">
          <button
            type="button"
            class="mode-switch-btn"
            :class="{ active: isPracticeMode }"
            @click="togglePracticeMode"
          >
            {{ isPracticeMode ? '切回新词学习' : '自由刷题模式' }}
          </button>
          <div class="level-tabs">
            <button
              type="button"
              class="level-tab-btn"
              :class="{ active: currentScope === 'ALL' }"
              @click="changeLevel('ALL')"
            >
              综合
            </button>
            <button
              v-for="book in availableBooks"
              :key="book.id"
              type="button"
              class="level-tab-btn"
              :class="{ active: currentScope === book.id }"
              @click="changeLevel(book.id as LevelScope)"
            >
              {{ book.label }}
            </button>
          </div>
        </div>
      </div>

      <!-- 今日新学进度条 -->
      <div v-if="!isPracticeMode" class="mini-progress-track">
        <div class="mini-progress-fill" :style="{ width: `${newProgressPercent}%` }"></div>
      </div>

      <!-- 考点机制专项突破栏（仅辨析题库显示） -->
      <div v-if="!isVocabBookScope" class="mech-tabs-bar">
        <span class="mech-tabs-label">专项筛选：</span>
        <div class="mech-tabs">
          <button
            type="button"
            class="mech-tab-btn"
            :class="{ active: currentMechFilter === 'ALL' }"
            @click="changeMech('ALL')"
          >全部考点</button>
          <button
            v-for="(v, k) in TAXONOMY_MECHANISMS"
            :key="k"
            type="button"
            class="mech-tab-btn"
            :class="{ active: currentMechFilter === k }"
            @click="changeMech(k)"
          >{{ v.label }}</button>
        </div>
      </div>
      <div v-else class="mech-tabs-bar">
        <span class="mech-tabs-label">考察题型：</span>
        <div class="mech-tabs">
          <button
            v-for="m in VOCAB_MODE_OPTIONS"
            :key="m.id"
            type="button"
            class="mech-tab-btn"
            :class="{ active: selectedVocabModes.includes(m.id) }"
            :title="m.desc"
            @click="toggleVocabMode(m.id)"
          >{{ m.label }}</button>
        </div>
      </div>
    </div>

    <div v-if="currentQuestion" class="quiz-container">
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
        :isReviewMode="false"
        :isPracticeMode="isPracticeMode"
        :reRatingFrom="reRatingFrom"
        :canUndo="historyStack.length > 0"
        @toggleMaster="handleToggleMaster"
        @rateDifficulty="handleRateDifficulty"
        @undo="handleUndoPrevious"
      />
    </div>

    <div v-else class="empty-state glass-card">
      <template v-if="isDailyLimitReached">
        <div class="empty-icon success">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        </div>
        <h3>今日新学目标已达成（{{ newToday }} / {{ effectiveNewLimit }} 题）</h3>
        <p>新学词汇已自动纳入 FSRS 记忆曲线。建议先去“智能复习”巩固到期词条，或按需临时加量。</p>
        <div class="empty-actions">
          <button type="button" class="btn-primary" @click="addExtraQuota">再加学 10 题</button>
          <button type="button" class="mode-switch-btn" @click="togglePracticeMode">进入自由刷题</button>
        </div>
      </template>

      <template v-else-if="isCategoryEmpty">
        <div class="empty-icon neutral">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          </svg>
        </div>
        <h3>当前考点暂未收录题目</h3>
        <p>该分类题库正在整理扩充中，可以切换其他考点或学段继续练习。</p>
      </template>

      <template v-else>
        <div class="empty-icon success">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        </div>
        <h3>{{ isPracticeMode ? '该分类下题目均已熟记' : '该分类下暂无未学新题' }}</h3>
        <p>所有词条都已进入记忆曲线或已熟记，可以前往“智能复习”巩固记忆，或切换其他考点。</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.quiz-view {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  max-width: 800px;
  margin: 0 auto;
}

.header {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.85rem;
}

.header-controls {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.mode-switch-btn {
  padding: 0.45rem 0.85rem;
  min-height: 36px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--bg-surface);
  color: var(--text-muted);
  font-size: 0.82rem;
  font-weight: 600;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.mode-switch-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.mode-switch-btn.active {
  background: var(--teal-soft);
  border-color: var(--primary);
  color: var(--primary);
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

.mini-progress-track {
  width: 100%;
  height: 5px;
  background: var(--bg-subtle);
  border-radius: 999px;
  overflow: hidden;
}

.mini-progress-fill {
  height: 100%;
  background: var(--primary);
  border-radius: 999px;
  transition: width 0.3s ease;
}

.mech-tabs-bar {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}

.mech-tabs-label {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}

.mech-tabs {
  display: flex;
  background: var(--bg-surface);
  padding: 0.2rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  gap: 0.2rem;
  flex-wrap: wrap;
}

.mech-tab-btn {
  padding: 0.32rem 0.72rem;
  font-size: 0.78rem;
  font-weight: 600;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  border: none;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.mech-tab-btn:hover {
  color: var(--text-main);
}
.mech-tab-btn.active {
  background: var(--primary-light);
  color: var(--primary);
  font-weight: 700;
}

.quiz-container {
  display: flex;
  flex-direction: column;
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
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-icon svg {
  width: 26px;
  height: 26px;
}

.empty-icon.neutral {
  background: var(--bg-subtle);
  color: var(--text-muted);
}

.empty-icon.success {
  background: var(--success-light);
  color: var(--success);
}

.empty-state h3 {
  font-size: 1.3rem;
  margin-top: 0.25rem;
}

.empty-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  justify-content: center;
  margin-top: 0.5rem;
}
</style>
