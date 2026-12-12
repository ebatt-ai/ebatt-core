// EBATT-900 AD_S3 (Sprint 2) — the bucket resolver and the lane-shape allowlist (A4).
// assertLaneShape is the second line of defence behind A1: a pending row whose bucket,
// kind and key do not match the writer-derived table below is never handed to R2.
import type { R2Bucket } from "@/lib/cloudflare-types";
import {
  R2_BUCKET_NAMES,
  type DeletionBuckets,
  type R2BucketName,
} from "./types";

const CONTENT_PREFIX = "objects/";
const CONTENT_HASH = /^[0-9a-f]{64}$/;
const PACKAGE_PREFIXES = ["staging/", "packages/", "drawing-inputs/"] as const;

/** One `account_deletion_r2_pending` row as the shape check reads it. */
export interface PendingLane {
  bucket: string;
  r2_key: string;
  kind: string;
}

/** One non-empty segment, with no second slash, ending in `/`. */
function isSingleSegment(rest: string): boolean {
  return rest.endsWith("/") && rest.length > 1 && !rest.slice(0, -1).includes("/");
}

function isSingleSegmentAfter(key: string, prefix: string): boolean {
  return key.startsWith(prefix) && isSingleSegment(key.slice(prefix.length));
}

function refused(): never {
  throw new Error("key_shape_refused");
}

/**
 * A4's allowlist, and nothing else. Unknown buckets, kinds or key shapes throw
 * `key_shape_refused`; the caller leaves the row pending and records `last_error`.
 */
export function assertLaneShape(
  row: PendingLane, subjectId: string, deletionId?: string,
): void {
  if (row.bucket === "PROJECT_DOCS") {
    if (row.kind === "held") {
      if (deletionId === undefined) refused();
      const prefix = `held-content/${deletionId}/`;
      if (row.r2_key.startsWith(prefix) &&
          CONTENT_HASH.test(row.r2_key.slice(prefix.length))) return;
      refused();
    }
    if (row.kind === "content") {
      if (row.r2_key.startsWith(CONTENT_PREFIX) &&
          CONTENT_HASH.test(row.r2_key.slice(CONTENT_PREFIX.length))) return;
      refused();
    }
    if (row.kind === "key") {
      if (row.r2_key.startsWith(`project-docs/${subjectId}/`) ||
          row.r2_key.startsWith("interview-artefacts/") ||
          row.r2_key.startsWith("closeout/")) return;
      refused();
    }
    if (row.kind === "prefix") {
      if (PACKAGE_PREFIXES.some((prefix) => isSingleSegmentAfter(row.r2_key, prefix)) ||
          isSingleSegmentAfter(row.r2_key, "closeout/")) return;
      refused();
    }
  }
  if (row.bucket === "DATASHEET_STORAGE" && row.kind === "key" &&
      row.r2_key.startsWith(`user-datasheets/${subjectId}/`)) return;
  if (row.bucket === "WORKFLOW_OUTPUTS") {
    if (row.kind === "key" && row.r2_key.startsWith("simulations/")) return;
    if (row.kind === "prefix" &&
        isSingleSegmentAfter(row.r2_key, "workflow-outputs/")) return;
  }
  refused();
}

/** The bindings a route's Workers env supplies; unknown names are never resolved. */
export function pickDeletionBuckets(
  env: Partial<Record<R2BucketName, R2Bucket>>,
): DeletionBuckets {
  const buckets: DeletionBuckets = {};
  for (const name of R2_BUCKET_NAMES) {
    const bucket = env[name];
    if (bucket) buckets[name] = bucket;
  }
  return buckets;
}
