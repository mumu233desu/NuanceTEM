import Dexie, { type Table } from 'dexie';
import { fsrs, createEmptyCard, Rating, State, type Card, type Grade } from 'ts-fsrs';

export interface Question {
  id: string;
  group_id: number;
  group_name: string;
  level: string;
  target_word: string;
  question: string;
  options: string[];
  answer: string;
  distractor_analysis: Record<string, string>;
  translation: string;
  field?: string; // 语义场 (FIELD_CHANGE, FIELD_STANCE, ...)
  mechanism?: string; // 辨析机制 (MECH_COLLOCATION, MECH_CONNOTATION, ...)
  taxonomy_notes?: string; // 辨析要点简记
  book_kind?: 'nuance' | 'vocab';
  ipa?: string;
  audio_url?: string;
  senses?: string[];
  phrases?: string[];
  en_definitions?: { pos: string; def: string }[];
  examples?: string[];
  synonyms?: string[];
  antonyms?: string[];
  etymology?: string;
  syns_note?: string;
}

// 标签分类元数据
export const TAXONOMY_FIELDS = {
  FIELD_CHANGE: { code: 'FIELD_CHANGE', label: '变化与态势', desc: '增减、涨跌、恶化、缓解、剧变' },
  FIELD_STANCE: { code: 'FIELD_STANCE', label: '立场与评价', desc: '赞同、攻讦、辩护、质疑、批判' },
  FIELD_COGNITION: { code: 'FIELD_COGNITION', label: '认知与思维', desc: '理解、晦涩、清晰、误导、推论' },
  FIELD_BEHAVIOR: { code: 'FIELD_BEHAVIOR', label: '意志与行事', desc: '勤勉、怠惰、坚持、放弃、挥霍' },
  FIELD_RELATION: { code: 'FIELD_RELATION', label: '规约与社会', desc: '顺从、抵触、契约、法庭、规章' },
  FIELD_NATURE: { code: 'FIELD_NATURE', label: '状态与时空', desc: '持续、短暂、分布、永恒、渗透' },
} as const;

export const TAXONOMY_MECHANISMS = {
  MECH_COLLOCATION: { code: 'MECH_COLLOCATION', label: '介词与搭配', color: '#1d4ed8' },
  MECH_CONNOTATION: { code: 'MECH_CONNOTATION', label: '感情与褒贬', color: '#7e22ce' },
  MECH_REGISTER: { code: 'MECH_REGISTER', label: '语境与庄谐', color: '#b45309' },
  MECH_NUANCE: { code: 'MECH_NUANCE', label: '词义与侧重', color: '#047857' },
} as const;

export type StudyMode = 'new' | 'review' | 'practice';

export interface Progress {
  questionId: string;
  status: 'new' | 'learning' | 'mastered';
  interval: number; // scheduled_days
  ease: number; // legacy SM-2 ease factor (kept for display/backward compat)
  repetitions: number; // reps
  nextReview: number; // timestamp in ms
  lastAnswered: number; // timestamp in ms
  updatedAt?: number; // timestamp in ms (for two-way sync)
  // FSRS 核心状态字段
  stability?: number;
  difficulty?: number;
  lapses?: number;
  fsrsState?: number; // 0=New, 1=Learning, 2=Review, 3=Relearning
  learningSteps?: number;
}

export interface StudyLog {
  id?: number;
  timestamp: number;
  questionId: string;
  userChoice: string;
  isCorrect: boolean;
  quality: number; // 0-5
  mode?: StudyMode;
}

class NuanceTEMDatabase extends Dexie {
  questions!: Table<Question>;
  progress!: Table<Progress>;
  logs!: Table<StudyLog>;

  constructor() {
    super('NuanceTEMDatabase');
    this.version(1).stores({
      questions: 'id, group_id, target_word',
      progress: 'questionId, status, nextReview',
      logs: '++id, timestamp, questionId',
    });
    this.version(2).stores({
      questions: 'id, group_id, target_word, level',
      progress: 'questionId, status, nextReview',
      logs: '++id, timestamp, questionId',
    });
    this.version(3).stores({
      questions: 'id, group_id, target_word, level, field, mechanism',
      progress: 'questionId, status, nextReview',
      logs: '++id, timestamp, questionId',
    });
    this.version(4).stores({
      questions: 'id, group_id, target_word, level, field, mechanism',
      progress: 'questionId, status, nextReview',
      logs: '++id, timestamp, questionId, mode',
    });
  }
}

export const db = new NuanceTEMDatabase();

// FSRS 调度器实例：目标留存率 0.9，启用短期巩固步长与轻微随机扰动
const fsrsScheduler = fsrs({
  request_retention: 0.9,
  maximum_interval: 365,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: ['1m'],
  relearning_steps: ['5m'],
});

// 自动熟记晋升阈值（天）
export const AUTO_MASTER_INTERVAL_DAYS = 60;

// 换日线：凌晨 04:00 作为新学习日的起点
const STUDY_DAY_ROLLOVER_HOUR = 4;

export function getStudyDayStart(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  if (d.getHours() < STUDY_DAY_ROLLOVER_HOUR) {
    d.setDate(d.getDate() - 1);
  }
  d.setHours(STUDY_DAY_ROLLOVER_HOUR, 0, 0, 0);
  return d.getTime();
}

export function getTodayReviewCutoff(nowMs = Date.now()): number {
  const start = new Date(getStudyDayStart(nowMs));
  start.setDate(start.getDate() + 1);
  return start.getTime() - 1;
}

function alignDueToStudyDay(dueDate: Date, nowDate: Date, scheduledDays: number): number {
  if (scheduledDays < 1) {
    return dueDate.getTime();
  }
  // 将跨天排程对齐到目标日历天的凌晨 04:00，避免晚间刷题导致次日白天不到期
  const aligned = new Date(dueDate.getTime());
  const nowDayStart = new Date(getStudyDayStart(nowDate.getTime()));
  const minDue = new Date(nowDayStart.getTime());
  minDue.setDate(minDue.getDate() + Math.max(1, Math.round(scheduledDays)));
  if (aligned.getTime() < minDue.getTime()) {
    return minDue.getTime();
  }
  aligned.setHours(STUDY_DAY_ROLLOVER_HOUR, 0, 0, 0);
  return aligned.getTime();
}

export interface DailyLimits {
  dailyNewLimit: number;
  dailyReviewLimit: number; // 0 表示不限
}

export function getDailyLimits(): DailyLimits {
  const legacyTarget = Number(localStorage.getItem('dailyTarget'));
  const rawNew = localStorage.getItem('dailyNewLimit');
  const rawReview = localStorage.getItem('dailyReviewLimit');

  const dailyNewLimit = rawNew !== null
    ? Math.max(1, Number(rawNew) || 20)
    : (legacyTarget > 0 ? legacyTarget : 20);

  const dailyReviewLimit = rawReview !== null
    ? Math.max(0, Number(rawReview) || 0)
    : 50;

  return { dailyNewLimit, dailyReviewLimit };
}

export function setDailyLimits(limits: Partial<DailyLimits>) {
  if (limits.dailyNewLimit !== undefined) {
    const val = Math.min(200, Math.max(1, Math.round(limits.dailyNewLimit)));
    localStorage.setItem('dailyNewLimit', String(val));
    localStorage.setItem('dailyTarget', String(val));
  }
  if (limits.dailyReviewLimit !== undefined) {
    const val = Math.min(500, Math.max(0, Math.round(limits.dailyReviewLimit)));
    localStorage.setItem('dailyReviewLimit', String(val));
  }
}

const DAILY_NEW_BONUS_KEY = 'nuancetem_daily_new_bonus';

export function getTodayNewBonus(): number {
  try {
    const raw = localStorage.getItem(DAILY_NEW_BONUS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { dayStart?: number; bonus?: number };
    if (parsed.dayStart === getStudyDayStart() && Number.isFinite(parsed.bonus) && (parsed.bonus ?? 0) > 0) {
      return Math.floor(parsed.bonus!);
    }
  } catch {
    // ignore malformed bonus
  }
  return 0;
}

export function setTodayNewBonus(bonus: number) {
  const safe = Math.max(0, Math.floor(bonus));
  localStorage.setItem(
    DAILY_NEW_BONUS_KEY,
    JSON.stringify({ dayStart: getStudyDayStart(), bonus: safe })
  );
}

export async function getTodayStudyStats(levelIds?: Set<string> | null): Promise<{
  newCountToday: number;
  reviewCountToday: number;
  practiceCountToday: number;
}> {
  const startOfStudyDay = getStudyDayStart();
  const logs = await db.logs.where('timestamp').aboveOrEqual(startOfStudyDay).toArray();

  let newCountToday = 0;
  let reviewCountToday = 0;
  let practiceCountToday = 0;

  for (const log of logs) {
    if (levelIds && !levelIds.has(log.questionId)) continue;
    if (log.mode === 'review') {
      reviewCountToday++;
    } else if (log.mode === 'practice') {
      practiceCountToday++;
    } else {
      newCountToday++;
    }
  }

  return { newCountToday, reviewCountToday, practiceCountToday };
}

export function createDefaultProgress(questionId: string): Progress {
  return {
    questionId,
    status: 'new',
    interval: 0,
    ease: 2.5,
    repetitions: 0,
    nextReview: 0,
    lastAnswered: 0,
    updatedAt: Date.now(),
    stability: 0,
    difficulty: 0,
    lapses: 0,
    fsrsState: State.New,
    learningSteps: 0,
  };
}

// 将本地 Progress（包含历史 SM-2 记录）无损转换为 ts-fsrs Card
function toFSRSCard(progress: Progress | null | undefined, nowDate: Date): Card {
  if (!progress || progress.status === 'new') {
    return createEmptyCard(nowDate);
  }

  // 已有 FSRS 状态字段
  if (typeof progress.stability === 'number' && progress.stability > 0) {
    return {
      due: progress.nextReview > 0 ? new Date(progress.nextReview) : nowDate,
      stability: progress.stability,
      difficulty: progress.difficulty && progress.difficulty > 0 ? progress.difficulty : 5,
      scheduled_days: progress.interval || 0,
      learning_steps: progress.learningSteps || 0,
      reps: progress.repetitions || 0,
      lapses: progress.lapses || 0,
      state: (progress.fsrsState as State) ?? State.Review,
      last_review: progress.lastAnswered > 0 ? new Date(progress.lastAnswered) : undefined,
    };
  }

  // 老 SM-2 数据平滑迁移映射
  const estimatedStability = Math.max(1, progress.interval || 1);
  const estimatedDifficulty = Math.min(10, Math.max(1, 11 - (progress.ease || 2.5) * 2));
  return {
    due: progress.nextReview > 0 ? new Date(progress.nextReview) : nowDate,
    stability: estimatedStability,
    difficulty: estimatedDifficulty,
    scheduled_days: Math.max(1, progress.interval || 1),
    learning_steps: 0,
    reps: Math.max(1, progress.repetitions || 1),
    lapses: 0,
    state: State.Review,
    last_review: progress.lastAnswered > 0 ? new Date(progress.lastAnswered) : nowDate,
  };
}

function qualityToFSRSGrade(quality: number): Grade {
  if (quality <= 2) return Rating.Again;
  if (quality === 3) return Rating.Hard;
  if (quality === 4) return Rating.Good;
  return Rating.Easy;
}

export function formatIntervalLabel(scheduledDays: number, dueDate: Date, nowDate: Date): string {
  const diffMs = Math.max(0, dueDate.getTime() - nowDate.getTime());
  const diffMins = Math.round(diffMs / 60000);

  if (scheduledDays < 1) {
    if (diffMins < 60) {
      return `${Math.max(1, diffMins)}分钟`;
    }
    const hours = Math.round(diffMins / 60);
    return `${hours}小时`;
  }

  const days = Math.max(1, Math.round(scheduledDays));
  if (days < 30) {
    return `${days}天`;
  }
  const months = Math.round((days / 30) * 10) / 10;
  return `${months}个月`;
}

export interface FSRSPreviewLabels {
  again: string;
  hard: string;
  good: string;
  easy: string;
}

export function previewFSRS(progress: Progress | null | undefined, nowDate = new Date()): FSRSPreviewLabels {
  const card = toFSRSCard(progress, nowDate);
  const preview = fsrsScheduler.repeat(card, nowDate);

  return {
    again: formatIntervalLabel(preview[Rating.Again].card.scheduled_days, preview[Rating.Again].card.due, nowDate),
    hard: formatIntervalLabel(preview[Rating.Hard].card.scheduled_days, preview[Rating.Hard].card.due, nowDate),
    good: formatIntervalLabel(preview[Rating.Good].card.scheduled_days, preview[Rating.Good].card.due, nowDate),
    easy: formatIntervalLabel(preview[Rating.Easy].card.scheduled_days, preview[Rating.Easy].card.due, nowDate),
  };
}

// 保留 SM-2 导出以兼容旧有单测
export function calculateSM2(
  quality: number,
  prevInterval: number,
  prevEase: number,
  prevRepetitions: number
): { interval: number; ease: number; repetitions: number } {
  let interval = 1;
  let ease = prevEase;
  let repetitions = prevRepetitions;

  if (quality >= 3) {
    if (repetitions === 0) {
      if (quality === 5) interval = 4;
      else if (quality === 4) interval = 2;
      else interval = 1;
    } else if (repetitions === 1) {
      if (quality === 5) interval = 8;
      else if (quality === 4) interval = 6;
      else interval = 3;
    } else {
      interval = Math.round(prevInterval * prevEase);
    }
    repetitions++;
  } else {
    repetitions = 0;
    interval = 1;
  }

  ease = prevEase + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (ease < 1.3) ease = 1.3;

  return { interval, ease, repetitions };
}

// Update progress for a question after answering
export async function recordAttempt(
  questionId: string,
  userChoice: string,
  isCorrect: boolean,
  quality: number, // 0-5
  mode: StudyMode = 'new'
): Promise<{ progress: Progress; logId: number }> {
  const timestamp = Date.now();
  const nowDate = new Date(timestamp);

  // 1. 记录流水日志（包含学习模式）
  const logId = await db.logs.add({
    timestamp,
    questionId,
    userChoice,
    isCorrect,
    quality,
    mode,
  });

  // 自由刷题模式不修改 FSRS 记忆排程
  if (mode === 'practice') {
    const existing = await db.progress.get(questionId);
    return { progress: existing || createDefaultProgress(questionId), logId: Number(logId) };
  }

  // 2. 获取现有进度
  let progress = await db.progress.get(questionId);
  if (!progress) {
    progress = createDefaultProgress(questionId);
  }

  // 3. 执行 FSRS 排程计算
  const grade = qualityToFSRSGrade(quality);
  const currentCard = toFSRSCard(progress, nowDate);
  const result = fsrsScheduler.next(currentCard, nowDate, grade);
  const nextCard = result.card;

  const scheduledDays = Math.max(0, Math.round(nextCard.scheduled_days));
  let status: Progress['status'] = progress.status;
  if (status !== 'mastered') {
    if (grade >= Rating.Good && scheduledDays >= AUTO_MASTER_INTERVAL_DAYS) {
      status = 'mastered';
    } else {
      status = 'learning';
    }
  }

  const nextReview = status === 'mastered'
    ? timestamp + 365 * 24 * 60 * 60 * 1000
    : alignDueToStudyDay(nextCard.due, nowDate, nextCard.scheduled_days);

  const updated: Progress = {
    questionId,
    status,
    interval: scheduledDays,
    ease: progress.ease || 2.5,
    repetitions: nextCard.reps,
    nextReview,
    lastAnswered: timestamp,
    updatedAt: timestamp,
    stability: nextCard.stability,
    difficulty: nextCard.difficulty,
    lapses: nextCard.lapses,
    fsrsState: nextCard.state,
    learningSteps: nextCard.learning_steps,
  };

  await db.progress.put(updated);
  return { progress: updated, logId: Number(logId) };
}

export async function revertAttempt(
  questionId: string,
  previousProgress: Progress | null,
  logId: number | null
): Promise<Progress | null> {
  const now = Date.now();
  await db.transaction('rw', db.progress, db.logs, async () => {
    if (logId !== null) {
      await db.logs.delete(logId);
    }
    if (previousProgress) {
      await db.progress.put({
        ...previousProgress,
        updatedAt: now,
      });
    } else {
      await db.progress.put({
        ...createDefaultProgress(questionId),
        updatedAt: now,
      });
    }
  });
  return previousProgress ? { ...previousProgress, updatedAt: now } : null;
}

// Toggle "mastered" (熟记) status. If mastered, it will be excluded from ordinary study.
export async function toggleMastered(questionId: string, isMastered: boolean) {
  let progress = await db.progress.get(questionId);
  if (!progress) {
    progress = createDefaultProgress(questionId);
  }

  progress.status = isMastered ? 'mastered' : 'learning';
  progress.nextReview = isMastered ? Date.now() + 365 * 24 * 60 * 60 * 1000 : Date.now();
  progress.updatedAt = Date.now();

  await db.progress.put(progress);
}
