// EBATT-908 AD_S1 (Sprint 1) — the preview's bounded, read-only R2 measurement. Enumerates
// exactly the rows execute queues (`R2_COLLECT_SPECS`), measures them with `head`/`list`
// against the same bindings the sweep uses, reports shared content execute keeps, and says
// "incomplete" (a lower bound) when a budget, a refused row, a missing binding or an R2
// error stopped the count. It writes no pending row and no R2 object.
import type { D1Database } from "@/lib/cloudflare-types";
import { R2_COLLECT_SPECS, rowsSelectSql, selectParamCount } from "./r2-collect";
import { assertLaneShape } from "./r2-lanes";
import type {
  DeletionBuckets, DeletionScope, R2BucketName, R2PendingKind, R2PreviewSummary,
} from "./types";
import { R2_BUCKET_NAMES } from "./types";

/** One head or one list page costs one call; the preview never exceeds this. */
export const R2_PREVIEW_CALL_BUDGET = 500;
const LIST_LIMIT = 1000;
const CONTENT_PREFIX = "objects/";
const ERROR_EVENT = "account_deletion_preview_r2_error";

export interface LaneRow { bucket: R2BucketName; r2_key: string; kind: R2PendingKind }
export interface MeasureOptions { budget?: number }

/** The pre-delete complement of the sweep's D-6 check: references outside the sealed scope. */
const SHARED_CONTENT_SQL = `SELECT COUNT(*) AS n FROM doc_versions dv
 WHERE (dv.sha256 = ?1 OR dv.r2_key = ?2)
   AND dv.doc_id NOT IN (SELECT dr.id FROM doc_register dr
     WHERE dr.project_id IN (SELECT value FROM json_each(?3))
       AND (dr.org_id = ?4 OR dr.org_id IS NULL))`;

/** First row for each (bucket, key) wins, as the unique index keeps the first INSERT. */
export function dedupeLaneRows(rows: readonly LaneRow[]): LaneRow[] {
  const seen = new Set<string>();
  const out: LaneRow[] = [];
  for (const row of rows) {
    const id = JSON.stringify([row.bucket, row.r2_key]);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

/** The 13 lane SELECTs, in spec order, deduped. Reads only; writes no pending row. */
export async function userLaneRows(db: D1Database, scope: DeletionScope): Promise<LaneRow[]> {
  const values = [
    scope.userId, scope.personalOrgId, JSON.stringify(scope.sealedProjectIds),
    JSON.stringify(scope.legacyWorkflowIds), JSON.stringify(scope.legacyInstanceIds),
  ];
  const prepared = R2_COLLECT_SPECS.map((spec) => {
    const sql = rowsSelectSql(spec);
    return db.prepare(sql).bind(...values.slice(0, selectParamCount(sql)));
  });
  const results = await db.batch<LaneRow[]>(prepared);
  const rows: LaneRow[] = [];
  for (const result of results) rows.push(...(result.results ?? []));
  return dedupeLaneRows(rows);
}

async function isSharedContent(
  db: D1Database, scope: DeletionScope, key: string,
): Promise<boolean> {
  const row = await db.prepare(SHARED_CONTENT_SQL)
    .bind(
      key.slice(CONTENT_PREFIX.length), key,
      JSON.stringify(scope.sealedProjectIds), scope.personalOrgId,
    )
    .first<{ n: number }>();
  return (row?.n ?? 0) > 0;
}

interface Tally { files: number; bytes: number; complete: boolean }

/**
 * Measures the queued rows in R2 without writing. A key counts only when the object
 * exists; a prefix sums its pages; a shared content object is reported and not counted.
 * A refused row, missing binding, spent budget or R2 error makes the result incomplete
 * and every total a lower bound. R2 errors log the bucket and the error name, never a key.
 */
export async function measureStoredFiles(
  db: D1Database,
  rows: readonly LaneRow[],
  buckets: DeletionBuckets,
  scope: DeletionScope,
  options: MeasureOptions = {},
): Promise<R2PreviewSummary> {
  const budget = options.budget ?? R2_PREVIEW_CALL_BUDGET;
  const tallies = new Map<R2BucketName, Tally>();
  const loggedBuckets = new Set<R2BucketName>();
  const ordered = [...dedupeLaneRows(rows)].sort(
    (a, b) => a.bucket.localeCompare(b.bucket) || a.r2_key.localeCompare(b.r2_key),
  );
  let calls = 0;
  let files = 0;
  let bytes = 0;
  let sharedKept = 0;
  let refused = 0;
  let complete = true;

  const tally = (name: R2BucketName): Tally => {
    const found = tallies.get(name);
    if (found) return found;
    const created: Tally = { files: 0, bytes: 0, complete: true };
    tallies.set(name, created);
    return created;
  };

  for (const row of ordered) {
    const bucketTally = tally(row.bucket);
    try {
      assertLaneShape(row, scope.userId);
    } catch {
      refused++;
      bucketTally.complete = false;
      complete = false;
      continue;
    }
    const bucket = buckets[row.bucket];
    if (!bucket) {
      bucketTally.complete = false;
      complete = false;
      continue;
    }
    if (row.kind === "content" && await isSharedContent(db, scope, row.r2_key)) {
      sharedKept++;
      continue;
    }
    if (calls >= budget) {
      bucketTally.complete = false;
      complete = false;
      continue;
    }
    try {
      if (row.kind === "prefix") {
        let cursor: string | undefined;
        do {
          if (calls >= budget) {
            bucketTally.complete = false;
            complete = false;
            break;
          }
          calls++;
          const page = await bucket.list({
            prefix: row.r2_key, limit: LIST_LIMIT, ...(cursor ? { cursor } : {}),
          });
          for (const object of page.objects) {
            files++;
            bytes += object.size;
            bucketTally.files++;
            bucketTally.bytes += object.size;
          }
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
      } else {
        calls++;
        const object = await bucket.head(row.r2_key);
        if (object) {
          files++;
          bytes += object.size;
          bucketTally.files++;
          bucketTally.bytes += object.size;
        }
      }
    } catch (error) {
      bucketTally.complete = false;
      complete = false;
      if (!loggedBuckets.has(row.bucket)) {
        loggedBuckets.add(row.bucket);
        console.error(JSON.stringify({
          event: ERROR_EVENT, bucket: row.bucket,
          errorName: error instanceof Error ? error.name : "Error",
        }));
      }
    }
  }

  return {
    files, bytes, sharedKept, refused, complete,
    buckets: R2_BUCKET_NAMES.filter((name) => tallies.has(name))
      .map((name) => ({ bucket: name, ...tally(name) })),
  };
}
