-- 4. 为 user_progress 补充 FSRS 算法字段，并为 user_attempts 补充学习模式字段
ALTER TABLE user_progress ADD COLUMN stability REAL NOT NULL DEFAULT 0;
ALTER TABLE user_progress ADD COLUMN difficulty REAL NOT NULL DEFAULT 0;
ALTER TABLE user_progress ADD COLUMN lapses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_progress ADD COLUMN fsrs_state INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_progress ADD COLUMN learning_steps INTEGER NOT NULL DEFAULT 0;

ALTER TABLE user_attempts ADD COLUMN mode TEXT NOT NULL DEFAULT 'new';
