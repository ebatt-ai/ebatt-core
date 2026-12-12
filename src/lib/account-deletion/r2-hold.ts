// EBATT-909 AR_S2 (Sprint 1) — the reversible content hold. An unshared content object
// is copied under held-content/<deletion id>/<sha256> and only deleted after HOLD_MINUTES,
// so an upload that already skipped its PUT (storage.ts:69-75) can still get its bytes
// (OD-51 c). The held row's created_at is the hold clock.
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import type { R2BucketName } from "./types";

/** The hold period: longer than any upload request (OD-51 c's bound). */
export const HOLD_MINUTES = 15;

const CONTENT_PREFIX = "objects/";
const HELD_PREFIX = "held-content/";
const CONTENT_HASH = /^[0-9a-f]{64}$/;

const REFERENCE_SQL =
  "SELECT COUNT(*) AS n FROM doc_versions WHERE sha256 = ?1 OR r2_key = ?2";
const INSERT_HELD_SQL = `INSERT OR IGNORE INTO account_deletion_r2_pending
  (id, deletion_id, bucket, r2_key, kind) VALUES (?1, ?2, ?3, ?4, 'held')`;
const REMOVE_SQL = "DELETE FROM account_deletion_r2_pending WHERE id = ?1";

/** `objects/<sha256>` -> hash, or null for any other key. */
export function contentHash(key: string): string | null {
  if (!key.startsWith(CONTENT_PREFIX)) return null;
  const hash = key.slice(CONTENT_PREFIX.length);
  return CONTENT_HASH.test(hash) ? hash : null;
}

/** The one held key shape: `held-content/<this deletion id>/<sha256>`. */
export function heldKey(deletionId: string, hash: string): string {
  return `${HELD_PREFIX}${deletionId}/${hash}`;
}

/** The hash of a held key naming THIS deletion, or null when it names another. */
export function heldHash(deletionId: string, key: string): string | null {
  const prefix = `${HELD_PREFIX}${deletionId}/`;
  if (!key.startsWith(prefix)) return null;
  const hash = key.slice(prefix.length);
  return CONTENT_HASH.test(hash) ? hash : null;
}

/** The latest `created_at` that is due: `now` minus HOLD_MINUTES, rendered in SQLite's
 *  `datetime('now')` text form (UTC), so `created_at <= ?` compares lexically. */
export function holdCutoff(now: Date): string {
  const cutoff = new Date(now.getTime() - HOLD_MINUTES * 60_000);
  return cutoff.toISOString().slice(0, 19).replace("T", " ");
}

/** D-6: how many remaining doc_versions rows name this content object. */
export async function referenceCount(db: D1Database, hash: string): Promise<number> {
  const row = await db
    .prepare(REFERENCE_SQL)
    .bind(hash, `${CONTENT_PREFIX}${hash}`)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

const heldRowId = (deletionId: string, hash: string): string => `${deletionId}:held:${hash}`;

/** Inserts the held row before the only live copy is deleted; OR IGNORE keeps the clock. */
async function recordHeld(
  db: D1Database, deletionId: string, bucketName: R2BucketName, key: string, hash: string,
): Promise<void> {
  await db
    .prepare(INSERT_HELD_SQL)
    .bind(heldRowId(deletionId, hash), deletionId, bucketName, key)
    .run();
}

/**
 * Moves one unshared content object to the hold key: copy, record the held row, then delete
 * the live key. A crash anywhere leaves at most a duplicate, never zero copies. Returns 1
 * when this call deleted the live key; 0 when it was already moved (a retry).
 */
export async function moveToHold(
  db: D1Database, bucket: R2Bucket, deletionId: string,
  bucketName: R2BucketName, key: string,
): Promise<number> {
  const hash = contentHash(key);
  if (hash === null) throw new Error("key_shape_refused");
  const held = heldKey(deletionId, hash);
  const live = await bucket.get(key);
  if (live === null) {
    if ((await bucket.head(held)) === null) return 0;
    await recordHeld(db, deletionId, bucketName, held, hash);
    return 0;
  }
  await bucket.put(held, live.body, { httpMetadata: live.httpMetadata });
  await recordHeld(db, deletionId, bucketName, held, hash);
  await bucket.delete(key);
  return 1;
}

/**
 * Retires one due held row. When a doc_versions row names the hash again, the live key is
 * restored from the held copy and `account_deletion_object_restored` is logged. The held
 * copy and its row go last, so a crash repeats this work rather than losing bytes.
 */
export async function releaseHeld(
  db: D1Database, bucket: R2Bucket, deletionId: string,
  bucketName: R2BucketName, key: string,
): Promise<number> {
  const hash = heldHash(deletionId, key);
  if (hash === null) throw new Error("key_shape_refused");
  const contentKey = `${CONTENT_PREFIX}${hash}`;
  const held = await bucket.get(key);
  if ((await referenceCount(db, hash)) > 0) {
    if (held === null) {
      if ((await bucket.head(contentKey)) === null) {
        console.error(JSON.stringify({
          event: "account_deletion_object_hold_missing", deletionId, bucket: bucketName,
        }));
      }
    } else if ((await bucket.head(contentKey)) === null) {
      await bucket.put(contentKey, held.body, { httpMetadata: held.httpMetadata });
      console.error(JSON.stringify({
        event: "account_deletion_object_restored", deletionId, bucket: bucketName,
      }));
    }
  }
  if (held !== null) await bucket.delete(key);
  await db.prepare(REMOVE_SQL).bind(heldRowId(deletionId, hash)).run();
  return held === null ? 0 : 1;
}
