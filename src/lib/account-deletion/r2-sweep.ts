// EBATT-900 AD_S3 (Sprint 2) — the R2 sweep. One pending row at a time; a failure
// leaves that row for the next run and never stops the rest. An unshared content
// object is moved to the hold and deleted only if no doc_versions row references
// its hash when the held row falls due (D-6; EBATT-909 hold, OD-51 c).
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { getDeletion } from "./log-queries";
import {
  contentHash, holdCutoff, moveToHold, referenceCount, releaseHeld,
} from "./r2-hold";
import { assertLaneShape } from "./r2-lanes";
import { R2_PENDING_KINDS, type DeletionBuckets, type R2BucketName } from "./types";

const LIST_LIMIT = 100;
const ERROR_MAX = 200;

/** A5: the operator repeats the sweep route until it reports 0. */
export const MAX_ROWS_PER_SWEEP = 50;

// EBATT-985 (#2974): attempts first, so a block of rows that keep failing rotates behind every
// untried row instead of holding the 50-row page. id keeps the order deterministic within a count.
const PENDING_SQL = `SELECT id, bucket, r2_key, kind FROM account_deletion_r2_pending
 WHERE deletion_id = ?1 AND (kind <> 'held' OR created_at <= ?3)
 ORDER BY attempts, id LIMIT ?2`;
const COUNT_SQL =
  "SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ?1";
const REMOVE_SQL = "DELETE FROM account_deletion_r2_pending WHERE id = ?1";
const FAIL_SQL = `UPDATE account_deletion_r2_pending
   SET attempts = attempts + 1, last_error = ?2 WHERE id = ?1`;
const COMPLETE_SQL = `UPDATE account_deletions SET status = 'complete',
   completed_at = COALESCE(completed_at, ?2)
 WHERE id = ?1 AND status = 'd1_done'
   AND NOT EXISTS (SELECT 1 FROM account_deletion_r2_pending WHERE deletion_id = ?1)`;

export interface SweepResult {
  status: "d1_done" | "complete";
  r2Deleted: number;
  r2Pending: number;
}
export type SweepOutcome =
  | { kind: "not_found" }
  | { kind: "not_executed" }
  | { kind: "done"; result: SweepResult };

interface PendingRow { id: string; bucket: string; r2_key: string; kind: string }

/** How many rows are still queued for this deletion (0 for a complete one). */
export async function pendingCount(db: D1Database, deletionId: string): Promise<number> {
  const row = await db.prepare(COUNT_SQL).bind(deletionId).first<{ n: number }>();
  return row?.n ?? 0;
}

async function recordFailure(db: D1Database, id: string, error: unknown): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MAX);
  await db.prepare(FAIL_SQL).bind(id, message).run();
}

/** Deletes one prefix page with one call; a throw leaves the row pending for the next run. */
async function sweepPrefix(bucket: R2Bucket, prefix: string): Promise<number> {
  let deleted = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, limit: LIST_LIMIT, ...(cursor ? { cursor } : {}) });
    const keys = page.objects.map((object) => object.key);
    if (keys.length > 0) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return deleted;
}

/** D-6: an unshared content object is moved to the hold, never deleted at reference-check time. */
async function sweepContent(
  db: D1Database, bucket: R2Bucket, deletionId: string,
  bucketName: R2BucketName, key: string,
): Promise<number> {
  const hash = contentHash(key);
  if (hash === null) throw new Error("key_shape_refused");
  if ((await referenceCount(db, hash)) > 0) return 0;
  return moveToHold(db, bucket, deletionId, bucketName, key);
}

/** Kind -> shape -> binding, then the R2 call; every failure records the row and returns 0. */
async function sweepOne(
  db: D1Database, buckets: DeletionBuckets, deletionId: string, subjectId: string,
  row: PendingRow,
): Promise<number> {
  try {
    if (!(R2_PENDING_KINDS as readonly string[]).includes(row.kind)) {
      throw new Error("unknown_kind");
    }
    assertLaneShape(row, subjectId, deletionId);
    const bucketName = row.bucket as R2BucketName;
    const bucket = buckets[bucketName];
    if (!bucket) throw new Error("r2_bucket_not_bound");
    let deleted: number;
    if (row.kind === "prefix") deleted = await sweepPrefix(bucket, row.r2_key);
    else if (row.kind === "content") {
      deleted = await sweepContent(db, bucket, deletionId, bucketName, row.r2_key);
    } else if (row.kind === "held") {
      deleted = await releaseHeld(db, bucket, deletionId, bucketName, row.r2_key);
    } else {
      await bucket.delete(row.r2_key);
      deleted = 1;
    }
    await db.prepare(REMOVE_SQL).bind(row.id).run();
    return deleted;
  } catch (error) {
    console.error(JSON.stringify({
      event: "account_deletion_r2_pending_failed", deletionId, bucket: row.bucket,
      errorName: error instanceof Error ? error.name : "Error",
    }));
    await recordFailure(db, row.id, error);
    return 0;
  }
}

/**
 * Sweeps one executed deletion's bounded queue. `not_executed` comes before the D1 batch
 * ran, because only that batch writes pending rows. A missing binding leaves its row
 * pending; a complete deletion answers idempotently without writing.
 */
export async function sweepDeletion(
  db: D1Database, deletionId: string, buckets: DeletionBuckets,
): Promise<SweepOutcome> {
  const row = await getDeletion(db, deletionId);
  if (row === null || row.subject_kind !== "user") return { kind: "not_found" };
  if (row.status === "previewed" || row.status === "refused") return { kind: "not_executed" };
  let deleted = 0;
  if (row.status === "d1_done") {
    const pending = await db
      .prepare(PENDING_SQL)
      .bind(deletionId, MAX_ROWS_PER_SWEEP, holdCutoff(new Date()))
      .all<PendingRow>();
    for (const item of pending.results ?? []) {
      deleted += await sweepOne(db, buckets, deletionId, row.subject_id, item);
    }
    await db.prepare(COMPLETE_SQL).bind(deletionId, new Date().toISOString()).run();
  }
  const fresh = await getDeletion(db, deletionId);
  return {
    kind: "done",
    result: {
      status: fresh?.status === "complete" ? "complete" : "d1_done",
      r2Deleted: deleted,
      r2Pending: await pendingCount(db, deletionId),
    },
  };
}
