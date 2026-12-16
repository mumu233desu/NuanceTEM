<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { db, getDailyLimits, getTodayStudyStats, getTodayReviewCutoff } from '../db';
import { useScope, type LevelScope } from '../composables/useScope';
import { availableBooks } from '../db/loader';

const emit = defineEmits<{
  (e: 'navigate', view: string): void;
}>();

const { currentScope, setScope } = useScope();

const totalQuestions = ref(0);
const masteredCount = ref(0);
const learningCount = ref(0);
const newCount = ref(0);
const dueCount = ref(0);

const newToday = ref(0);
const reviewToday = ref(0);
const dailyNewLimit = ref(20);
const dailyReviewLimit = ref(50);

const newPercent = computed(() =>
  Math.min(100, Math.round((newToday.value / Math.max(1, dailyNewLimit.value)) * 100))
);

const reviewGoalToday = computed(() => {
  if (dailyReviewLimit.value > 0) {
    return dailyReviewLimit.value;
  }
  return Math.max(1, reviewToday.value + dueCount.value);
});

const reviewPercent = computed(() => {
  if (dueCount.value === 0 && reviewToday.value === 0) return 0;
  return Math.min(100, Math.round((reviewToday.value / reviewGoalToday.value) * 100));
});

const masteredPercent = computed(() =>
  totalQuestions.value > 0 ? Math.round((masteredCount.value / totalQuestions.value) * 1000) / 10 : 0
);

const loadStats = async () => {
  const limits = getDailyLimits();
  dailyNewLimit.value = limits.dailyNewLimit;
  dailyReviewLimit.value = limits.dailyReviewLimit;

  const reviewCutoff = getTodayReviewCutoff();

  let levelQuestionIds: Set<string> | null = null;
  if (currentScope.value === 'ALL') {
    totalQuestions.value = await db.questions.count();
  } else {
    const keys = await db.questions.where('level').equals(currentScope.value).primaryKeys();
    levelQuestionIds = new Set(keys as string[]);
    totalQuestions.value = keys.length;
  }

  let mastered = 0;
  let learning = 0;
  let fresh = 0;
  let due = 0;

  const allProgress = await db.progress.toArray();
  const seenIds = new Set<string>();
  for (const p of allProgress) {
    if (levelQuestionIds && !levelQuestionIds.has(p.questionId)) continue;
    seenIds.add(p.questionId);
    if (p.status === 'mastered') {
      mastered++;
    } else if (p.status === 'learning') {
      learning++;
      if (p.nextReview <= reviewCutoff) due++;
    } else {
      fresh++;
    }
  }

  // 尚未初始化 progress 的题目也视为未学新题
  const untrackedNew = Math.max(0, totalQuestions.value - seenIds.size);
  masteredCount.value = mastered;
  learningCount.value = learning;
  newCount.value = fresh + untrackedNew;
  dueCount.value = due;

  const todayStats = await getTodayStudyStats(levelQuestionIds);
  newToday.value = todayStats.newCountToday;
  reviewToday.value = todayStats.reviewCountToday;
};

watch(currentScope, () => {
  loadStats();
});

onMounted(loadStats);
</script>

<template>
  <div class="dashboard slide-up">
    <!-- Compact Top Header -->
    <div class="dash-header">
      <div class="dash-title-group">
        <h1>学习概览</h1>
        <p class="dash-subtitle">
          {{ currentScope === 'ALL' ? '全部词书综合题库' : (availableBooks.find(b => b.id === currentScope)?.label || currentScope) + ' 专项词库' }} · FSRS 记忆曲线调度
        </p>
      </div>
      <div class="level-tabs" role="tablist" aria-label="词书切换">
        <button
          type="button"
          class="level-tab-btn"
          :class="{ active: currentScope === 'ALL' }"
          @click="setScope('ALL')"
        >
          综合
        </button>
        <button
          v-for="book in availableBooks"
          :key="book.id"
          type="button"
          class="level-tab-btn"
          :class="{ active: currentScope === book.id }"
          @click="setScope(book.id as LevelScope)"
        >
          {{ book.label }}
        </button>
      </div>
    </div>

    <!-- Dual Daily Progress Bars (New vs Review) -->
    <div class="progress-panel">
      <div class="progress-group">
        <div class="progress-row">
          <div class="progress-label-group">
            <span class="progress-dot teal" aria-hidden="true"></span>
            <span class="progress-title">今日新学</span>
          </div>
          <div class="progress-meta">
            <strong>{{ newToday }}</strong> / {{ dailyNewLimit }} 题
            <span class="progress-pct">({{ newPercent }}%)</span>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill teal" :style="{ width: `${newPercent}%` }"></div>
        </div>
      </div>

      <div class="progress-group secondary">
        <div class="progress-row">
          <div class="progress-label-group">
            <span class="progress-dot amber" aria-hidden="true"></span>
            <span class="progress-title">今日复习</span>
          </div>
          <div class="progress-meta">
            <strong class="amber-text">{{ reviewToday }}</strong> / {{ dailyReviewLimit > 0 ? dailyReviewLimit + ' 题' : (reviewToday + dueCount) + ' 题' }}
            <span class="progress-pct">· 尚有 {{ dueCount }} 题到期 · 已熟记 {{ masteredPercent }}%</span>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill amber" :style="{ width: `${reviewPercent}%` }"></div>
        </div>
      </div>
    </div>

    <!-- Primary Action Cards (Balanced Semantic Tints) -->
    <div class="action-section">
      <button type="button" @click="emit('navigate', 'quiz')" class="action-card study-card">
        <div class="action-card-top">
          <div class="action-icon teal">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
            </svg>
          </div>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="action-arrow" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" />
          </svg>
        </div>
        <div class="action-card-body">
          <h2>开始学习</h2>
          <p>近义词辨析挑战 · 剩余 {{ newCount }} 道未学新题</p>
        </div>
      </button>

      <button
        type="button"
        @click="emit('navigate', 'review')"
        class="action-card review-card"
        :class="{ empty: dueCount === 0 }"
      >
        <div class="action-card-top">
          <div class="action-icon amber">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path>
            </svg>
          </div>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="action-arrow" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" />
          </svg>
        </div>
        <div class="action-card-body">
          <h2>智能复习</h2>
          <p v-if="dueCount > 0">记忆曲线调度 · 今日 {{ dueCount }} 题待巩固</p>
          <p v-else>今日到期复习任务已清空</p>
        </div>
      </button>
    </div>

    <!-- Compact Semantic Stat Strip -->
    <div class="stats-strip">
      <div class="stat-cell">
        <div class="stat-number amber">{{ dueCount }}</div>
        <div class="stat-label">待复习</div>
      </div>
      <div class="stat-cell">
        <div class="stat-number blue">{{ learningCount }}</div>
        <div class="stat-label">学习中</div>
      </div>
      <div class="stat-cell">
        <div class="stat-number emerald">{{ masteredCount }}</div>
        <div class="stat-label">已熟记</div>
      </div>
      <div class="stat-cell">
        <div class="stat-number slate">{{ totalQuestions }}</div>
        <div class="stat-label">总题量</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dashboard {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  max-width: 860px;
  margin: 0 auto;
}

.dash-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem;
}

.dash-title-group h1 {
  font-size: clamp(1.5rem, 3.5vw, 1.85rem);
  margin-bottom: 0.2rem;
  color: var(--text-main);
}

.dash-subtitle {
  font-size: 0.9rem;
  color: var(--text-muted);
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

/* Progress Panel */
.progress-panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  padding: 1.35rem 1.5rem;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.progress-group {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.progress-group.secondary {
  padding-top: 0.85rem;
  border-top: 1px solid var(--border-color);
}

.progress-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.progress-label-group {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.progress-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.progress-dot.teal {
  background: var(--primary);
}

.progress-dot.amber {
  background: var(--warning);
}

.progress-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-main);
}

.progress-meta {
  font-size: 0.88rem;
  color: var(--text-muted);
}

.progress-meta strong {
  color: var(--text-main);
  font-weight: 700;
}

.progress-meta strong.amber-text {
  color: var(--warning);
}

.progress-pct {
  color: var(--text-muted);
  margin-left: 0.2rem;
}

.progress-track {
  width: 100%;
  height: 8px;
  background: var(--bg-subtle);
  border-radius: 999px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s ease;
}

.progress-fill.teal {
  background: var(--primary);
}

.progress-fill.amber {
  background: var(--warning);
}

/* Action Cards */
.action-section {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}

@media (max-width: 560px) {
  .action-section {
    gap: 0.75rem;
  }
}

.action-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 1.15rem;
  padding: 1.35rem 1.4rem;
  border-radius: var(--radius-lg);
  text-align: left;
  border: 1px solid var(--border-color);
  transition: border-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
  box-shadow: var(--shadow-sm);
}

.action-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}

.action-card:active {
  transform: translateY(0);
}

.action-card.study-card {
  background: var(--teal-soft);
  border-color: var(--teal-border);
}

.action-card.study-card:hover {
  border-color: var(--primary);
}

.action-card.review-card {
  background: var(--amber-soft);
  border-color: var(--amber-border);
}

.action-card.review-card:hover {
  border-color: var(--warning);
}

.action-card.review-card.empty {
  opacity: 0.85;
}

.action-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.action-icon {
  width: 42px;
  height: 42px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
}

.action-icon.teal {
  background: var(--primary);
  color: var(--text-on-primary);
}

.action-icon.amber {
  background: var(--warning);
  color: #ffffff;
}

.action-icon svg {
  width: 21px;
  height: 21px;
}

.action-arrow {
  width: 18px;
  height: 18px;
  color: var(--text-muted);
  transition: transform 0.15s ease;
}

.action-card:hover .action-arrow {
  transform: translateX(3px);
}

.action-card.study-card .action-arrow {
  color: var(--primary);
}

.action-card.review-card .action-arrow {
  color: var(--warning);
}

.action-card-body h2 {
  font-size: 1.18rem;
  margin-bottom: 0.3rem;
  color: var(--text-main);
}

.action-card-body p {
  font-size: 0.85rem;
  color: var(--text-muted);
  line-height: 1.45;
}

/* Stats Strip */
.stats-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}

.stat-cell {
  padding: 1.2rem 0.75rem;
  text-align: center;
  border-right: 1px solid var(--border-color);
}

.stat-cell:last-child {
  border-right: none;
}

.stat-number {
  font-family: var(--font-display);
  font-size: 1.65rem;
  font-weight: 700;
  line-height: 1.15;
  margin-bottom: 0.25rem;
}

.stat-number.amber { color: var(--warning); }
.stat-number.blue { color: var(--info); }
.stat-number.emerald { color: var(--success); }
.stat-number.slate { color: var(--text-main); }

.stat-label {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 500;
}

@media (max-width: 640px) {
  .progress-panel {
    padding: 1.1rem 1.15rem;
  }

  .action-card {
    padding: 1.05rem 1rem;
    gap: 0.85rem;
  }

  .action-icon {
    width: 36px;
    height: 36px;
  }

  .action-icon svg {
    width: 18px;
    height: 18px;
  }

  .action-card-body h2 {
    font-size: 1.05rem;
  }

  .action-card-body p {
    font-size: 0.78rem;
  }

  .stats-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-cell:nth-child(2) {
    border-right: none;
  }

  .stat-cell:nth-child(1),
  .stat-cell:nth-child(2) {
    border-bottom: 1px solid var(--border-color);
  }

  .stat-number {
    font-size: 1.45rem;
  }
}
</style>
