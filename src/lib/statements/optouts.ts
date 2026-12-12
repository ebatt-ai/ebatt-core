/**
 * EBATT-885 Sprint 1 — statement-notice opt-outs.
 *
 * The notice id already emailed is the sole credential: a recipient posts it and the
 * vendor identity behind it stops receiving the monthly statement email. The opt-out is
 * per vendor identity (not per notice), so one row is enough for every later period.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { StatementVendorKind } from "./types";

export type OptOutResult = "recorded" | "already" | "invalid";

/** Shape only: `sn_` then a UUID. Case-insensitive hex; nothing else reaches a query. */
const NOTICE_ID = /^sn_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isNoticeId(value: unknown): value is string {
  return typeof value === "string" && NOTICE_ID.test(value);
}

/** Looks the notice up by id, then inserts the vendor's opt-out (ON CONFLICT DO NOTHING). */
export async function recordOptOutByNotice(
  db: D1Database,
  noticeId: string,
  now: Date = new Date(),
): Promise<OptOutResult> {
  if (!isNoticeId(noticeId)) return "invalid";
  const notice = await db
    .prepare(`SELECT vendor_kind, vendor_ref FROM statement_notices WHERE id = ?1`)
    .bind(noticeId)
    .first<{ vendor_kind: StatementVendorKind; vendor_ref: string }>();
  if (notice === null) return "invalid";
  const result = await db
    .prepare(
      `INSERT INTO statement_notice_optouts
         (id, vendor_kind, vendor_ref, source_notice_id, opted_out_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(vendor_kind, vendor_ref) DO NOTHING`,
    )
    .bind(
      `sno_${crypto.randomUUID()}`,
      notice.vendor_kind,
      notice.vendor_ref,
      noticeId,
      now.toISOString(),
    )
    .run();
  return (result.meta.changes ?? 0) === 1 ? "recorded" : "already";
}

/** True when the vendor identity holds an opt-out row. */
export async function isOptedOut(
  db: D1Database,
  vendorKind: StatementVendorKind,
  vendorRef: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS present FROM statement_notice_optouts
        WHERE vendor_kind = ?1 AND vendor_ref = ?2 LIMIT 1`,
    )
    .bind(vendorKind, vendorRef)
    .first<{ present: number }>();
  return row !== null;
}
