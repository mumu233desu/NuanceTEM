<script setup lang="ts">
import { ref, onMounted, computed, watch, onUnmounted } from 'vue';
import { db, type Question, toggleMastered, createDefaultProgress, TAXONOMY_FIELDS, TAXONOMY_MECHANISMS } from '../db';
import { useScope, type LevelScope } from '../composables/useScope';
import { availableBooks } from '../db/loader';

interface QuestionWithProgress extends Question {
  status: 'new' | 'learning' | 'mastered';
  ease: number;
  interval: number;
  repetitions: number;
}

const { currentScope, setScope } = useScope();

const list = ref<QuestionWithProgress[]>([]);
const searchQuery = ref('');
const statusFilter = ref<string>('all');
const mechanismFilter = ref<string>('all');
const fieldFilter = ref<string>('all');
const expandedQuestionId = ref<string | null>(null);

const levelFilter = computed<string>({
  get: () => (currentScope.value === 'ALL' ? 'all' : currentScope.value),
  set: (val: string) => {
    setScope(val === 'all' ? 'ALL' : (val as LevelScope));
  },
});

const loadData = async () => {
  const allQuestions = await db.questions.toArray();
  const allProgress = await db.progress.toArray();
  
  const progressMap = new Map(allProgress.map(p => [p.questionId, p]));

  list.value = allQuestions.map(q => {
    const prog = progressMap.get(q.id);
    return {
      ...q,
      status: prog ? prog.status : 'new',
      ease: prog ? prog.ease : 2.5,
      interval: prog ? prog.interval : 0,
      repetitions: prog ? prog.repetitions : 0,
    };
  });
};

const handleToggleMaster = async (item: QuestionWithProgress) => {
  const nextVal = item.status !== 'mastered';
  await toggleMastered(item.id, nextVal);
  item.status = nextVal ? 'mastered' : 'learning';
};

const handleResetProgress = async (item: QuestionWithProgress) => {
  if (confirm(`确定要重置“${item.target_word}”的记忆曲线进度吗？`)) {
    await db.progress.put(createDefaultProgress(item.id));
    item.status = 'new';
    item.ease = 2.5;
    item.interval = 0;
    item.repetitions = 0;
  }
};

const filteredList = computed(() => {
  return list.value.filter(item => {
    // Level filter
    if (levelFilter.value !== 'all' && item.level !== levelFilter.value) {
      return false;
    }

    // Mechanism filter
    if (mechanismFilter.value !== 'all' && item.mechanism !== mechanismFilter.value) {
      return false;
    }

    // Field filter
    if (fieldFilter.value !== 'all' && item.field !== fieldFilter.value) {
      return false;
    }

    // Search filter
    const query = searchQuery.value.toLowerCase().trim();
    const matchesSearch = 
      item.target_word.toLowerCase().includes(query) ||
      item.group_name.toLowerCase().includes(query) ||
      item.translation.toLowerCase().includes(query) ||
      item.question.toLowerCase().includes(query) ||
      item.id.toLowerCase().includes(query);

    // Status filter
    if (statusFilter.value === 'all') return matchesSearch;
    return matchesSearch && item.status === statusFilter.value;
  });
});

const toggleExpand = (id: string) => {
  expandedQuestionId.value = expandedQuestionId.value === id ? null : id;
};

const PAGE_SIZE = 50;
const displayedCount = ref(PAGE_SIZE);
const loadMoreSentinel = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

const displayedList = computed(() => {
  return filteredList.value.slice(0, displayedCount.value);
});

watch([searchQuery, statusFilter, levelFilter, mechanismFilter, fieldFilter], () => {
  displayedCount.value = PAGE_SIZE;
});

const setupObserver = () => {
  observer = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      if (displayedCount.value < filteredList.value.length) {
        displayedCount.value += PAGE_SIZE;
      }
    }
  }, { rootMargin: '400px' });
  
  if (loadMoreSentinel.value) {
    observer.observe(loadMoreSentinel.value);
  }
};

onMounted(async () => {
  await loadData();
  setTimeout(setupObserver, 100);
});

onUnmounted(() => {
  if (observer) {
    observer.disconnect();
  }
});
</script>

<template>
  <div class="database-view slide-up">
    <div class="header">
      <h2>词库浏览器</h2>
      <p>搜索和浏览专四专八词汇辨析库，快速标记熟记单词或重置学习进度。</p>
    </div>

    <!-- Filters and Search Bar -->
    <div class="filters-bar glass-card">
      <div class="search-input-wrapper">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" class="search-icon" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input v-model="searchQuery" type="text" placeholder="输入单词、词组、中文释义或句子..." class="search-input" aria-label="搜索词库" />
      </div>
      
      <div class="select-wrapper">
        <select v-model="levelFilter" class="status-select" aria-label="词书筛选">
          <option value="all">全部词书</option>
          <option v-for="book in availableBooks" :key="book.id" :value="book.id">{{ book.label }}</option>
        </select>
      </div>

      <div class="select-wrapper">
        <select v-model="mechanismFilter" class="status-select" aria-label="考点机制筛选">
          <option value="all">所有考点机制</option>
          <option v-for="(v, k) in TAXONOMY_MECHANISMS" :key="k" :value="k">{{ v.label }}</option>
        </select>
      </div>

      <div class="select-wrapper">
        <select v-model="fieldFilter" class="status-select" aria-label="功能场景筛选">
          <option value="all">所有功能场景</option>
          <option v-for="(v, k) in TAXONOMY_FIELDS" :key="k" :value="k">{{ v.label }}</option>
        </select>
      </div>

      <div class="select-wrapper">
        <select v-model="statusFilter" class="status-select" aria-label="学习状态筛选">
          <option value="all">所有状态</option>
          <option value="new">未学习</option>
          <option value="learning">学习中 (记忆曲线)</option>
          <option value="mastered">已熟记 (跳过)</option>
        </select>
      </div>
    </div>

    <!-- Main List -->
    <div v-if="filteredList.length === 0" class="no-results glass-card">
      <p>没有找到匹配的词条。请尝试其他搜索词或清除状态筛选。</p>
    </div>
    
    <div v-else class="list-grid">
      <div
        v-for="item in displayedList"
        :key="item.id"
        class="item-card"
        :class="{ expanded: expandedQuestionId === item.id }"
      >
          <div class="item-header" @click="toggleExpand(item.id)">
            <div class="word-info">
              <span class="id-tag">{{ item.id }}</span>
              <span class="badge" :class="item.level === 'TEM-8' ? 'badge-warning' : 'badge-primary'">{{ item.level }}</span>
              <span v-if="item.mechanism && TAXONOMY_MECHANISMS[item.mechanism as keyof typeof TAXONOMY_MECHANISMS]" 
                    class="badge badge-mech"
                    :class="'mech-' + item.mechanism.toLowerCase()">
                {{ TAXONOMY_MECHANISMS[item.mechanism as keyof typeof TAXONOMY_MECHANISMS].label }}
              </span>
              <span class="target-word">{{ item.target_word }}</span>
              <span class="group-name">（同组：{{ item.group_name }}）</span>
            </div>
            
            <div class="word-actions">
              <span class="status-badge" :class="item.status">{{ 
                item.status === 'mastered' ? '已熟记' : 
                item.status === 'learning' ? '复习中' : '未学习'
              }}</span>
              
              <button
                class="btn-expand"
                :aria-expanded="expandedQuestionId === item.id"
                :aria-label="expandedQuestionId === item.id ? '收起详情' : '展开详情'"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" class="chevron" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            </div>
          </div>

          <!-- Expanded content -->
          <div v-if="expandedQuestionId === item.id" class="item-body scale-in">
            <div class="info-row">
              <span class="label">挖空句</span>
              <p class="sentence">{{ item.question }}</p>
            </div>
            <div class="info-row">
              <span class="label">中文翻译</span>
              <p class="translation">{{ item.translation }}</p>
            </div>
            <div class="info-row">
              <span class="label">近义词解析</span>
              <div class="explanation-box">
                <div v-for="(detail, option) in item.distractor_analysis" :key="option" class="dict-item">
                  <strong class="dict-word">{{ option }}</strong>: <span>{{ detail }}</span>
                </div>
              </div>
            </div>
            <div class="info-row" v-if="item.taxonomy_notes">
              <span class="label">考点辨析指引</span>
              <p class="taxonomy-note">
                <strong v-if="item.field && TAXONOMY_FIELDS[item.field as keyof typeof TAXONOMY_FIELDS]">
                  [{{ TAXONOMY_FIELDS[item.field as keyof typeof TAXONOMY_FIELDS].label }}]
                </strong>
                {{ item.taxonomy_notes }}
              </p>
            </div>
            <div class="info-row stats-row" v-if="item.status !== 'new'">
              <span class="label">记忆统计</span>
              <p>间隔: <strong>{{ item.interval }}天</strong> | 简易度: <strong>{{ item.ease.toFixed(2) }}</strong> | 重复数: <strong>{{ item.repetitions }}次</strong></p>
            </div>
            <div class="item-control-buttons">
              <button @click="handleToggleMaster(item)" class="btn-action master" :class="{ active: item.status === 'mastered' }">
                {{ item.status === 'mastered' ? '取消已熟记' : '标记为已熟记' }}
              </button>
              <button @click="handleResetProgress(item)" class="btn-action reset" v-if="item.status !== 'new'">
                重置进度
              </button>
            </div>
          </div>
        </div>
        <!-- Infinite Scroll Sentinel -->
        <div ref="loadMoreSentinel" class="sentinel"></div>
      </div>
  </div>
</template>

<style scoped>
.database-view {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.filters-bar {
  display: flex;
  gap: 1rem;
  padding: 1.25rem 1.5rem;
  align-items: center;
  flex-wrap: wrap;
}

.search-input-wrapper {
  flex: 1;
  min-width: 200px;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  background: rgba(255, 255, 255, 0.5);
  border: 1px solid var(--border-color);
  padding: 0.65rem 1rem;
  border-radius: var(--radius-md);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

[data-theme="dark"] .search-input-wrapper {
  background: rgba(15, 23, 42, 0.4);
}

.search-input-wrapper:focus-within,
.select-wrapper:focus-within {
  border-color: var(--border-focus);
  box-shadow: 0 0 0 2px var(--primary-light);
}

.search-icon {
  width: 18px;
  height: 18px;
  color: var(--text-muted);
}

.search-input {
  width: 100%;
  font-size: 0.95rem;
}

.search-input:focus-visible,
.status-select:focus-visible {
  outline: none;
}

.select-wrapper {
  flex: 1 1 calc(50% - 0.5rem);
  min-width: 120px;
  background: rgba(255, 255, 255, 0.5);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  overflow: hidden;
  padding: 0.65rem 1rem;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

[data-theme="dark"] .select-wrapper {
  background: rgba(15, 23, 42, 0.4);
}

.status-select {
  width: 100%;
  font-size: 0.95rem;
  cursor: pointer;
}

@media (max-width: 640px) {
  .filters-bar {
    padding: 1rem;
    gap: 0.75rem;
  }
  .search-input-wrapper {
    min-width: 100%;
  }
}

.list-grid {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.no-results {
  text-align: center;
  padding: 3rem;
  color: var(--text-muted);
}

.item-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  padding: 1.25rem 1.5rem;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  transition: box-shadow 0.2s ease, border-color 0.2s ease, background-color 0.2s ease;
}

.item-card:hover {
  box-shadow: var(--shadow-md);
  border-color: var(--primary);
  background: var(--bg-card-hover);
}

.item-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  width: 100%;
}

.word-info {
  display: flex;
  align-items: center;
  gap: 0.5rem 0.75rem;
  flex-wrap: wrap;
  flex: 1;
  min-width: 0;
}

.target-word {
  font-size: 1.15rem;
  font-weight: 700;
  font-family: var(--font-display);
}

.group-name {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.word-actions {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-shrink: 0;
}

.status-badge {
  font-size: 0.75rem;
  font-weight: 600;
  padding: 0.25rem 0.5rem;
  border-radius: var(--radius-sm);
  background-color: var(--border-color);
  color: var(--text-muted);
}

.status-badge.mastered { background-color: var(--primary-light); color: var(--primary); }
.status-badge.learning { background-color: var(--success-light); color: var(--success); }

.btn-expand {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  padding: 0.4rem;
  border-radius: var(--radius-sm);
  transition: background-color 0.2s ease, color 0.2s ease;
}

.btn-expand:hover {
  background-color: var(--primary-light);
  color: var(--primary);
}

.chevron {
  width: 18px;
  height: 18px;
  transition: transform 0.3s ease;
}

.item-card.expanded .chevron {
  transform: rotate(180deg);
}

.item-body {
  border-top: 1px solid var(--border-color);
  padding-top: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  cursor: default;
}

.info-row {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.info-row .label {
  font-size: 0.75rem;
  text-transform: uppercase;
  color: var(--text-muted);
  font-weight: 600;
  letter-spacing: 0.05em;
}

.info-row .sentence {
  font-size: 1.1rem;
  font-weight: 500;
  color: var(--text-main);
}

.info-row .translation {
  font-size: 0.95rem;
  color: var(--text-muted);
}

.explanation-box {
  background: var(--bg-app);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.dict-item {
  font-size: 0.9rem;
}

.dict-word {
  font-family: var(--font-mono);
  color: var(--primary);
}

.stats-row {
  font-size: 0.85rem;
}

.item-control-buttons {
  display: flex;
  gap: 0.75rem;
  margin-top: 0.5rem;
}

.btn-action {
  padding: 0.5rem 1rem;
  font-size: 0.85rem;
  font-weight: 600;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  transition: all 0.2s ease;
}

.btn-action.master {
  background: var(--bg-app);
  border-color: var(--border-color);
  color: var(--text-muted);
}

.btn-action.master.active {
  background: var(--primary);
  color: var(--text-on-primary);
  border-color: var(--primary);
}

.btn-action.master:not(.active):hover {
  border-color: var(--primary);
  color: var(--primary);
}

.btn-action.reset {
  color: var(--error);
  border-color: var(--border-color);
}

.btn-action.reset:hover {
  background-color: var(--error-light);
  border-color: var(--error);
}

.sentinel {
  height: 20px;
  width: 100%;
}

.id-tag {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: #475569;
  background: rgba(0, 0, 0, 0.05);
  padding: 0.15rem 0.4rem;
  border-radius: var(--radius-sm);
  font-weight: 600;
}
[data-theme="dark"] .id-tag {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-main);
}

.badge-mech {
  background: transparent;
  border: 1px solid currentColor;
  font-size: 0.72rem;
  padding: 0.12rem 0.45rem;
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.badge-mech.mech-mech_collocation { color: var(--mech-collocation); border-color: var(--mech-collocation); background: var(--mech-collocation-bg); }
.badge-mech.mech-mech_connotation { color: var(--mech-connotation); border-color: var(--mech-connotation); background: var(--mech-connotation-bg); }
.badge-mech.mech-mech_register { color: var(--mech-register); border-color: var(--mech-register); background: var(--mech-register-bg); }
.badge-mech.mech-mech_nuance { color: var(--mech-nuance); border-color: var(--mech-nuance); background: var(--mech-nuance-bg); }

.taxonomy-note {
  font-size: 0.9rem;
  color: var(--primary);
  background: var(--primary-light);
  padding: 0.6rem 0.85rem;
  border-radius: var(--radius-sm);
  border-left: 3px solid var(--primary);
  line-height: 1.45;
}
</style>
