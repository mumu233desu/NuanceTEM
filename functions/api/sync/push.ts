import { getBearerToken, verifyJWT } from '../auth/_utils';

interface Env {
  DB: D1Database;
  JWT_SECRET?: string;
}

interface SyncItem {
  questionId: string;
  status: 'new' | 'learning' | 'mastered';
  interval: number;
  ease: number;
  repetitions: number;
  nextReview: number;
  lastAnswered: number;
  updatedAt?: number;
  stability?: number;
  difficulty?: number;
  lapses?: number;
  fsrsState?: number;
  learningSteps?: number;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  try {
    const token = getBearerToken(context.request);
    if (!token) {
      return Response.json({ error: '未授权' }, { status: 401 });
    }

    const payload = await verifyJWT(token, context.env.JWT_SECRET);
    if (!payload) {
      return Response.json({ error: '凭证无效或已过期' }, { status: 401 });
    }

    const body = await context.request.json() as { items?: SyncItem[] };
    const rawItems = body.items || [];

    if (!Array.isArray(rawItems)) {
      return Response.json({ error: '数据格式错误' }, { status: 400 });
    }

    // 防止超大数据批次导致 Worker CPU 超时
    const MAX_ITEMS = 500;
    if (rawItems.length > MAX_ITEMS) {
      return Response.json({ error: `单次同步不能超过 ${MAX_ITEMS} 条数据` }, { status: 400 });
    }

    // 数据有效性校验与清洗
    const validItems = rawItems.filter(item => {
      return (
        typeof item.questionId === 'string' &&
        item.questionId.length > 0 &&
        item.questionId.length < 100 &&
        ['new', 'learning', 'mastered'].includes(item.status) &&
        Number.isFinite(item.interval) &&
        Number.isFinite(item.ease) &&
        Number.isFinite(item.repetitions) &&
        Number.isFinite(item.nextReview) &&
        Number.isFinite(item.lastAnswered)
      );
    });

    if (validItems.length === 0) {
      return Response.json({ success: true, updatedCount: 0 });
    }

    const now = Date.now();
    // 使用 D1 batch 执行批量 Upsert
    const statements = validItems.map(item => {
      const updatedAt = Number.isFinite(item.updatedAt) ? item.updatedAt! : item.lastAnswered || now;
      const stability = Number.isFinite(item.stability) ? item.stability! : 0;
      const difficulty = Number.isFinite(item.difficulty) ? item.difficulty! : 0;
      const lapses = Number.isFinite(item.lapses) ? item.lapses! : 0;
      const fsrsState = Number.isFinite(item.fsrsState) ? item.fsrsState! : 0;
      const learningSteps = Number.isFinite(item.learningSteps) ? item.learningSteps! : 0;

      return context.env.DB.prepare(`
        INSERT INTO user_progress (
          user_id, question_id, status, interval, ease, repetitions, next_review, last_answered, updated_at,
          stability, difficulty, lapses, fsrs_state, learning_steps
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, question_id) DO UPDATE SET
          status = excluded.status,
          interval = excluded.interval,
          ease = excluded.ease,
          repetitions = excluded.repetitions,
          next_review = excluded.next_review,
          last_answered = excluded.last_answered,
          updated_at = excluded.updated_at,
          stability = excluded.stability,
          difficulty = excluded.difficulty,
          lapses = excluded.lapses,
          fsrs_state = excluded.fsrs_state,
          learning_steps = excluded.learning_steps
        WHERE excluded.updated_at >= user_progress.updated_at
      `).bind(
        payload.userId,
        item.questionId,
        item.status,
        item.interval,
        item.ease,
        item.repetitions,
        item.nextReview,
        item.lastAnswered,
        updatedAt,
        stability,
        difficulty,
        lapses,
        fsrsState,
        learningSteps
      );
    });

    // D1 一次性最多批处理 50 条
    const CHUNK_SIZE = 50;
    for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
      const chunk = statements.slice(i, i + CHUNK_SIZE);
      await context.env.DB.batch(chunk);
    }

    return Response.json({
      success: true,
      updatedCount: validItems.length,
      serverTime: now,
    });
  } catch (error: any) {
    return Response.json({ error: '同步推送失败: ' + error.message }, { status: 500 });
  }
};
