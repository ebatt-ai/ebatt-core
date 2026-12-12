/**
 * EBATT-846 Sprint 3 (SPEC §4.4): global bounded retry of `delete_pending` interview artefacts.
 *
 * The scan is global — it does not join `interview_respondents`, because a withdrawal sets
 * `response_id = NULL` and the retention sweep may tombstone or remove the respondent. At most
 * `PENDING_ARTEFACT_BATCH` rows are read per run, ordered by `created_at, rowid`, so repeated runs
 * converge. The run is idempotent: a row whose object R2 accepted is marked `deleted` (terminal);
 * a row R2 refused, whose key is outside `interview-artefacts/`, or whose bucket is absent stays
 * `delete_pending` and is retried. Counts come only from the `RETURNING` rows and from
 * `deleteArtefactObjects`; the result carries no PII, key or file name. No log call, no
 * `server-only`, no Node builtin, no `process.env`.
 */
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { deleteArtefactObjects } from "@/lib/interviews/artefact-storage";

export const PENDING_ARTEFACT_BATCH = 100;

export interface PendingArtefactSweepResult {
  scanned: number;
  deleted: number;
  stillPending: number;
  failed: number;
}

interface PendingArtefactRow {
  id: string;
  r2Key: string;
}

const LIST_PENDING_SQL = `SELECT id, r2_key AS r2Key FROM interview_artefacts
 WHERE status = 'delete_pending' ORDER BY created_at, rowid LIMIT ?1`;

const MARK_DELETED_SQL = `UPDATE interview_artefacts SET status = 'deleted'
 WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'delete_pending'
 RETURNING id`;

export async function retryPendingInterviewArtefacts(
  db: D1Database,
  bucket: R2Bucket | null,
  options: { limit?: number } = {},
): Promise<PendingArtefactSweepResult> {
  const limit = options.limit ?? PENDING_ARTEFACT_BATCH;
  const { results } = await db.prepare(LIST_PENDING_SQL).bind(limit)
    .all<PendingArtefactRow>();
  const rows = results ?? [];
  const removal = await deleteArtefactObjects(bucket, rows);
  let deleted = 0;
  if (removal.removedIds.length > 0) {
    const out = await db.prepare(MARK_DELETED_SQL)
      .bind(JSON.stringify(removal.removedIds)).all<{ id: string }>();
    deleted = (out.results ?? []).length;
  }
  return {
    scanned: rows.length,
    deleted,
    stillPending: rows.length - deleted,
    failed: removal.pendingIds.length,
  };
}
