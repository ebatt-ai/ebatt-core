/**
 * EBATT-727 Sprint 1 (SPEC §4.2, §5; PRD §7.7, §7.10): the `PROJECT_DOCS` calls one interview
 * artefact needs. The bucket is resolved here from the opennext context, so the withdrawal batch
 * keeps the signature EBATT-720 gave it; every caller may pass a bucket instead, which is the test
 * seam. Keys are `interview-artefacts/<respondentId>/<artefactId>`, never a file name or a hash.
 */
import type { R2Bucket, R2ObjectBody } from "@/lib/cloudflare-types";

export const INTERVIEW_ARTEFACT_PREFIX = "interview-artefacts/";

/** An artefact row as the storage step sees it. */
export interface ArtefactObjectRow { id: string; r2Key: string }

/** Which rows' objects the storage step removed; every other row stays `delete_pending`. */
export interface ArtefactObjectRemoval { removedIds: string[]; pendingIds: string[] }

/** One key segment: an id from this application, never a path (`/` and `..` must fail). */
const KEY_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** PROJECT_DOCS from the opennext context (.claude/rules/project-stack.md "R2 binding access"). */
export function interviewArtefactBucket(): R2Bucket | null {
  // any: the opennext context is reached through a Symbol key (route-context.ts:22-23)
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    { PROJECT_DOCS?: R2Bucket } | undefined;
  return env?.PROJECT_DOCS ?? null;
}

/** The one key shape this prefix holds; an id that could leave its segment throws, without an echo. */
export function interviewArtefactKey(respondentId: string, artefactId: string): string {
  for (const segment of [respondentId, artefactId]) {
    if (!KEY_SEGMENT.test(segment)) throw new Error("invalid artefact key segment");
  }
  return `${INTERVIEW_ARTEFACT_PREFIX}${respondentId}/${artefactId}`;
}

/** Lower-case hex SHA-256 of the whole file; Web Crypto only (no Node builtin, guard:worker). */
export async function artefactSha256(body: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await body.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Put the file itself (A7: no ArrayBuffer copy) as an attachment; no custom metadata is written. */
export async function putArtefactObject(
  bucket: R2Bucket, key: string, body: Blob, contentType: string,
): Promise<void> {
  if (!key.startsWith(INTERVIEW_ARTEFACT_PREFIX)) throw new Error("invalid artefact key");
  await bucket.put(key, body, {
    httpMetadata: { contentType, contentDisposition: "attachment" },
  });
}

/** A key outside the prefix is never read: null without calling R2 (SPEC §4.2). */
export async function openArtefactObject(
  bucket: R2Bucket, key: string,
): Promise<R2ObjectBody | null> {
  if (!key.startsWith(INTERVIEW_ARTEFACT_PREFIX)) return null;
  return bucket.get(key);
}

/**
 * One delete per row, so one failure does not hide the rest. A row is removed only when R2 accepted
 * its delete; a rejection, a key outside the prefix, or no bucket leaves it pending (PRD §7.7). R2
 * treats a missing key as deleted, so a retry after a partial failure is safe. The call is wrapped
 * in a promise so a binding that throws synchronously still lets the later rows be attempted.
 */
export async function deleteArtefactObjects(
  bucket: R2Bucket | null, rows: readonly ArtefactObjectRow[],
): Promise<ArtefactObjectRemoval> {
  const removal: ArtefactObjectRemoval = { removedIds: [], pendingIds: [] };
  for (const row of rows) {
    const removed = bucket !== null && row.r2Key.startsWith(INTERVIEW_ARTEFACT_PREFIX)
      && await Promise.resolve().then(() => bucket.delete(row.r2Key)).then(() => true, () => false);
    (removed ? removal.removedIds : removal.pendingIds).push(row.id);
  }
  return removal;
}
