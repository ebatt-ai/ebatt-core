/**
 * Cron module — auto-settle vendor clarification threads that have been
 * silent for 14+ days. Runs daily at 04:30 UTC (see `wrangler.jsonc`
 * `triggers.crons`). EBATT-224 Sprint 3, FR-quote-4.
 *
 * For each stale thread, invokes the same {@link settleClarificationThread}
 * primitive used by the manual settle endpoint, with `actorId='system:cron'`
 * and the tenant and owner of the thread's own `project_contexts` row
 * (#1373 A1). A thread whose `project_id` resolves to no `project_contexts`
 * row is skipped and logged as `auto_settle_tenant_unresolved`. No tenant is
 * ever defaulted.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import { settleClarificationThread } from '@/lib/comms/thread-queries';

/** Default age threshold (days). Override via env `CLARIFICATION_AUTO_SETTLE_DAYS`. */
const DEFAULT_AGE_DAYS = 14;
const SECONDS_PER_DAY = 86400;
export const SYSTEM_ACTOR = 'system:cron';

export interface AutoSettleResult {
  settled: number;
  alreadySettled: number;
  skipped: number;
  failed: number;
  threadIds: string[];
}

/** One stale thread and the project it resolves to; tenant/owner are NULL on a LEFT JOIN miss. */
interface StaleThreadRow {
  id: string;
  project_id: string;
  tenant_id: string | null;
  owner_user_id: string | null;
}

export async function autoSettleStaleClarifications(
  db: D1Database,
  r2: R2Bucket,
  options: { ageDays?: number; nowSeconds?: number } = {},
): Promise<AutoSettleResult> {
  const ageDays = options.ageDays ?? DEFAULT_AGE_DAYS;
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const cutoff = now - ageDays * SECONDS_PER_DAY;

  // Stale = open VENDOR_CLARIFICATION whose latest message is older than the cutoff (threads
  // with no messages fall back to created_at). #1373: each thread's tenant and owner come from
  // its own project. LEFT, not INNER, so an unresolvable thread reaches the loop and is logged.
  const { results } = await db
    .prepare(
      `SELECT t.id AS id, t.project_id AS project_id,
              pc.tenant_id AS tenant_id, pc.user_id AS owner_user_id
         FROM threads t
         LEFT JOIN project_contexts pc ON pc.id = t.project_id
        WHERE t.thread_type = 'VENDOR_CLARIFICATION'
          AND t.settled_at IS NULL
          AND COALESCE(
                (SELECT MAX(m.sent_at) FROM messages m WHERE m.thread_id = t.id),
                t.created_at
              ) < ?`,
    )
    .bind(cutoff)
    .all<StaleThreadRow>();

  const out: AutoSettleResult = {
    settled: 0, alreadySettled: 0, skipped: 0, failed: 0, threadIds: [],
  };

  for (const row of results ?? []) {
    out.threadIds.push(row.id);
    // No project_contexts row → no tenant and no owner to save under. Never defaulted.
    if (!row.tenant_id || !row.owner_user_id) {
      out.skipped++;
      console.error(JSON.stringify({
        event: 'auto_settle_tenant_unresolved', threadId: row.id, projectId: row.project_id,
      }));
      continue;
    }
    try {
      const r = await settleClarificationThread({
        db, r2, threadId: row.id,
        tenantId: row.tenant_id, ownerUserId: row.owner_user_id, actorId: SYSTEM_ACTOR,
      });
      if (r.kind === 'settled') out.settled++;
      else if (r.kind === 'already_settled') out.alreadySettled++;
      else out.skipped++;
    } catch (err) {
      out.failed++;
      console.error(JSON.stringify({
        event: 'auto_settle_clarification_failed',
        threadId: row.id,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }

  return out;
}
