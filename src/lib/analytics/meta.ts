import type { D1Database } from "@/lib/cloudflare-types";

/** The host value for rows that apply to every host: the switch and the visitor salt. */
export const META_GLOBAL_HOST = "";

/** True only for SQLite's missing-table error; every other error is rethrown. */
export function isMissingAnalyticsTable(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : String((error as { message?: unknown } | null)?.message ?? error);
  return /no such table/i.test(message);
}

/** The stored value for `(host, key)`, or null when the row is absent. */
export async function readMeta(
  db: D1Database,
  key: string,
  host: string = META_GLOBAL_HOST,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM analytics_meta WHERE host = ? AND key = ?")
    .bind(host, key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

/** Inserts or replaces `(host, key)`; `updated_at` is Unix seconds. */
export async function writeMeta(
  db: D1Database,
  key: string,
  value: string,
  now: Date,
  host: string = META_GLOBAL_HOST,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO analytics_meta (host, key, value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(host, key) DO UPDATE
         SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(host, key, value, Math.floor(now.getTime() / 1000))
    .run();
}

/** `'1'` is on; a missing row, `'0'` or a missing table is off. No caching: a flip is immediate. */
export async function isCountingEnabled(db: D1Database): Promise<boolean> {
  try {
    return (await readMeta(db, "counting_enabled")) === "1";
  } catch (error: unknown) {
    if (isMissingAnalyticsTable(error)) return false;
    throw error;
  }
}
