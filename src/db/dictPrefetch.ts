import { db, type Question } from './index';

const attemptedIds = new Set<string>();
let sessionDisabled = false;

export type DictEnrichPatch = Pick<
  Question,
  'en_definitions' | 'examples' | 'audio_url' | 'etymology' | 'syns_note' | 'synonyms' | 'antonyms'
>;

/**
 * Silently prefetches Merriam-Webster dictionary & thesaurus entries for vocab-book
 * questions in the active study/review queue and persists them into IndexedDB.
 */
export async function prefetchVocabQueue(
  questions: Question[],
  onEnriched?: (questionId: string, patch: DictEnrichPatch) => void,
  maxCount = 20
): Promise<void> {
  if (sessionDisabled || questions.length === 0) return;

  const targets = questions
    .filter(
      (q) =>
        q.book_kind === 'vocab' &&
        (!q.en_definitions || q.en_definitions.length === 0) &&
        !attemptedIds.has(q.id)
    )
    .slice(0, maxCount);

  if (targets.length === 0) return;

  for (const q of targets) {
    attemptedIds.add(q.id);
  }

  let cursor = 0;
  const concurrency = 2;

  const worker = async () => {
    while (cursor < targets.length && !sessionDisabled) {
      const q = targets[cursor++];
      try {
        const res = await fetch(`/api/dict?word=${encodeURIComponent(q.target_word)}`);
        if (res.status === 429 || res.status === 404) {
          sessionDisabled = true;
          return;
        }
        if (!res.ok) continue;

        const payload = await res.json();
        if (payload?.configured === false || payload?.quotaExceeded) {
          sessionDisabled = true;
          return;
        }

        const data = payload?.data as DictEnrichPatch | undefined;
        if (!payload?.ok || !data || Object.keys(data).length === 0) continue;

        await db.questions.update(q.id, data);
        onEnriched?.(q.id, data);
      } catch {
        // Network error or offline: fail silently without blocking study flow
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
}
