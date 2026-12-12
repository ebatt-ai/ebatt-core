/**
 * Cron module — hard-delete soft-deleted AI chat threads past the 30-day
 * retention window (EBATT-221 Sprint 5, §2.7 / FR-mem-9). Runs daily at
 * 04:00 UTC (see `wrangler.jsonc` `triggers.crons` + `worker-entry.ts`).
 *
 * Selection is a global retention sweep (tenant-agnostic) over
 * `ai_threads.status = 'deleted'` with `deleted_at` older than the cutoff. For
 * the selected ids, the four `ai_*` tables are purged children-first
 * (message feedback, then messages + checkpoints, then the thread) so the FK
 * ordering holds. Mirrors the auto-settle-stale-clarifications cron pattern.
 */
import type { D1Database } from '@/lib/cloudflare-types';

/** §2.7 retention window (days) before a soft-deleted thread is hard-deleted. */
export const DEFAULT_RETENTION_DAYS = 30;
const SECONDS_PER_DAY = 86400;

export interface SweepDeletedThreadsResult {
  sweptThreads: number;
  sweptMessages: number;
  sweptCheckpoints: number;
  sweptFeedback: number;
  threadIds: string[];
}

export async function sweepDeletedThreads(
  db: D1Database,
  options: { retentionDays?: number; nowSeconds?: number } = {},
): Promise<SweepDeletedThreadsResult> {
  const retentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const cutoff = now - retentionDays * SECONDS_PER_DAY;

  const { results } = await db
    .prepare(
      `SELECT id FROM ai_threads
        WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < ?`,
    )
    .bind(cutoff)
    .all<{ id: string }>();

  const ids = (results ?? []).map((r) => r.id);
  if (ids.length === 0) {
    return {
      sweptThreads: 0,
      sweptMessages: 0,
      sweptCheckpoints: 0,
      sweptFeedback: 0,
      threadIds: [],
    };
  }

  const placeholders = ids.map(() => '?').join(',');
  // Children-first to respect the FKs; one atomic batch. `ai_message_feedback` is
  // a child of BOTH `ai_messages` and `ai_threads` (migration 0074) and must be
  // purged first — see EBATT-471 §2.4 for what a missing statement here costs.
  const [fbResult, msgResult, ckptResult] = await db.batch([
    db
      .prepare(`DELETE FROM ai_message_feedback WHERE thread_id IN (${placeholders})`)
      .bind(...ids),
    db.prepare(`DELETE FROM ai_messages WHERE thread_id IN (${placeholders})`).bind(...ids),
    db.prepare(`DELETE FROM ai_thread_checkpoints WHERE thread_id IN (${placeholders})`).bind(...ids),
    db.prepare(`DELETE FROM ai_threads WHERE id IN (${placeholders})`).bind(...ids),
  ]);

  return {
    sweptThreads: ids.length,
    sweptMessages: msgResult?.meta?.changes ?? 0,
    sweptCheckpoints: ckptResult?.meta?.changes ?? 0,
    sweptFeedback: fbResult?.meta?.changes ?? 0,
    threadIds: ids,
  };
}
