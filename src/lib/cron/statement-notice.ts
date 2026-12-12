/**
 * EBATT-884 Sprint 6 — the monthly zero-fee statement notice (05:00 UTC, days 1–3).
 *
 * `src/worker-entry.ts` runs this beside the Letter of Intent follow-ups. For the month just closed
 * it claims one `statement_notices` row per vendor with at least one accepted line, sends the one
 * email, then marks it sent. Both owner switches must be exactly `"true"`. The claim happens before
 * the send, so a repeated run cannot send twice; a row marked sent is never claimed again, while a
 * row left with `sent_at` NULL — a failed send or a missing contact — is retried on a later notice
 * day (days 2–3) of the same period under the same notice id, so the unsubscribe link already
 * delivered still resolves. The two notice log lines carry the vendor kind and the period only (R10).
 * The notice records a fee of zero only (PRD §3 R3, rulings N3/N4): no rate, percentage, commission
 * or future charge appears here.
 */
import { sendResendEmail } from "@/lib/comms/resend";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import type { D1Database } from "@/lib/cloudflare-types";
import { resolveVendorEmail } from "@/lib/quotes/letter-release";
import { lastCompleteMonth, periodLabel } from "@/lib/statements/period";
import { isOptedOut } from "@/lib/statements/optouts";
import type { StatementVendorKind } from "@/lib/statements/types";

export const STATEMENT_ORIGIN = "https://ebatt.ai";
export const STATEMENT_NOTICE_DAYS = [1, 2, 3] as const;
/** B3: stop after this many vendors in one run and log it. */
export const STATEMENT_NOTICE_BATCH = 100;

export interface StatementNoticeEnv {
  RESEND_API_KEY?: string; apiBase?: string; origin?: string;
  /** Owner-managed Worker variables; both must be exactly "true" for a send (B3). */
  VENDOR_STATEMENTS_ENABLED?: string; VENDOR_STATEMENT_NOTICES_ENABLED?: string;
}

/** The identity the notice needs; never returned to an HTTP caller (B1). */
export interface StatementNoticeVendor {
  vendorKind: StatementVendorKind; vendorRef: string; vendorOrgId: string | null; lines: number;
}

export function noticesEnabled(env: StatementNoticeEnv): boolean {
  return env.VENDOR_STATEMENTS_ENABLED === "true" && env.VENDOR_STATEMENT_NOTICES_ENABLED === "true";
}

/** PRD §5.5, word for word; grammar follows the count (B3). */
export function buildStatementEmail(
  period: string, count: number, noticeId: string, origin = STATEMENT_ORIGIN,
): { subject: string; text: string; html: string } {
  const month = periodLabel(period);
  const subject = `Your eBatt statement for ${month}`;
  const text = `${count} of your quotes ${count === 1 ? "was" : "were"} accepted in ${month}. ` +
    `eBatt charges no fee on them. Please confirm or challenge each line:\n${origin}/vendor/statements` +
    `\n\nTo stop these monthly emails: ${origin}/vendor/statements/unsubscribe?n=${noticeId}`;
  return { subject, text, html: text.replace(/\n/g, "<br>") };
}

// The legacy accept time is quote_responses.reviewed_at; this file must never name quote_requests
// (org-scope guard). Same accepted-line predicates as admin-queries.ts, grouped by vendor only.
const VENDORS_SQL = `SELECT vendor_kind, vendor_ref, vendor_org_id, COUNT(*) AS lines FROM (
    SELECT 'org' AS vendor_kind, q.seller_org_id AS vendor_ref, q.seller_org_id AS vendor_org_id
      FROM quotes q WHERE q.status = 'accepted' AND substr(q.updated_at, 1, 7) = ?1
    UNION ALL
    SELECT CASE WHEN m.org_id IS NULL THEN 'manufacturer' ELSE 'org' END AS vendor_kind,
           COALESCE(m.org_id, CAST(m.id AS TEXT)) AS vendor_ref, m.org_id AS vendor_org_id
      FROM quote_responses qr JOIN manufacturers m ON m.id = qr.manufacturer_id
     WHERE qr.status = 'accepted' AND qr.reviewed_at IS NOT NULL
       AND strftime('%Y-%m', qr.reviewed_at, 'unixepoch') = ?1)
  GROUP BY vendor_kind, vendor_ref, vendor_org_id
  ORDER BY vendor_kind, vendor_ref`;

interface VendorRow {
  vendor_kind: StatementVendorKind; vendor_ref: string; vendor_org_id: string | null; lines: number;
}

export async function statementVendorsForPeriod(db: D1Database, period: string): Promise<StatementNoticeVendor[]> {
  const result = await db.prepare(VENDORS_SQL).bind(period).all<VendorRow>();
  return (result.results ?? []).map((row) => ({
    vendorKind: row.vendor_kind, vendorRef: row.vendor_ref, vendorOrgId: row.vendor_org_id,
    lines: Number(row.lines),
  }));
}

/** B3: `resolveVendorEmail` first; add only the manufacturer-user fallback for an org vendor. */
export async function resolveStatementRecipient(db: D1Database, vendor: StatementNoticeVendor): Promise<string | null> {
  const email = await resolveVendorEmail(db, {
    kind: vendor.vendorKind, ref: vendor.vendorRef, orgId: vendor.vendorOrgId,
  });
  if (email !== null || vendor.vendorOrgId === null) return email;
  const row = await db.prepare(
    `SELECT mu.email AS email FROM manufacturer_users mu
       JOIN manufacturers m ON m.id = mu.manufacturer_id
      WHERE m.org_id = ?1 AND mu.role IN ('admin', 'sales_rep') AND mu.account_status = 'active'
      ORDER BY CASE mu.role WHEN 'admin' THEN 0 ELSE 1 END, mu.created_at, mu.email LIMIT 1`,
  ).bind(vendor.vendorOrgId).first<{ email: string }>();
  return row?.email ?? null;
}

/**
 * Claims the notice for this vendor and period. A row already marked sent answers null and is never
 * reclaimed; a row left with sent_at NULL (a failed send or a missing contact) is reclaimed on a
 * later notice day, and its original id is returned so the unsubscribe link stays valid.
 */
async function claimNotice(db: D1Database, vendor: StatementNoticeVendor, period: string, now: Date): Promise<string | null> {
  const row = await db.prepare(
    `INSERT INTO statement_notices (id, vendor_kind, vendor_ref, vendor_org_id, period, claimed_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(vendor_kind, vendor_ref, period) DO UPDATE SET claimed_at = excluded.claimed_at
       WHERE statement_notices.sent_at IS NULL
     RETURNING id`,
  ).bind(
    `sn_${crypto.randomUUID()}`,
    vendor.vendorKind, vendor.vendorRef, vendor.vendorOrgId, period, now.toISOString(),
  ).first<{ id: string }>();
  return row?.id ?? null;
}

/** One claimed vendor: resolve, send once, mark only on a successful send. Never throws to the loop. */
async function sendNotice(
  db: D1Database, vendor: StatementNoticeVendor, id: string, period: string,
  env: StatementNoticeEnv, now: Date,
): Promise<"sent" | "no_contact" | "failed"> {
  const to = await resolveStatementRecipient(db, vendor);
  if (to === null) {
    console.warn(JSON.stringify({ event: "statement_notice_no_contact", vendorKind: vendor.vendorKind, period }));
    return "no_contact";
  }
  const message = buildStatementEmail(period, vendor.lines, id, env.origin ?? STATEMENT_ORIGIN);
  const ok = await sendResendEmail({
    apiKey: env.RESEND_API_KEY ?? "", from: PLATFORM_CONFIG.fromEmail, to,
    subject: message.subject, text: message.text, html: message.html, apiBase: env.apiBase,
    idempotencyKey: `statement/${vendor.vendorKind}/${vendor.vendorRef}/${period}`,
  });
  if (!ok) {
    console.warn(JSON.stringify({ event: "statement_notice_send_failed", vendorKind: vendor.vendorKind, period }));
    return "failed";
  }
  await db.prepare(`UPDATE statement_notices SET sent_at = ? WHERE id = ?`).bind(now.toISOString(), id).run();
  return "sent";
}

/** Days 1–3 UTC only; one claimed notice per vendor per period; a failure is logged, never thrown. */
export async function runStatementNotices(
  db: D1Database, env: StatementNoticeEnv, now: Date = new Date(),
): Promise<{ skipped?: "switched_off" | "not_notice_day"; attempted: number; sent: number; optedOut: number }> {
  if (!noticesEnabled(env)) return { skipped: "switched_off", attempted: 0, sent: 0, optedOut: 0 };
  if (!STATEMENT_NOTICE_DAYS.some((day) => day === now.getUTCDate())) {
    return { skipped: "not_notice_day", attempted: 0, sent: 0, optedOut: 0 };
  }
  const period = lastCompleteMonth(now);
  const vendors = await statementVendorsForPeriod(db, period);
  const batch = vendors.slice(0, STATEMENT_NOTICE_BATCH);
  if (vendors.length > batch.length) {
    console.warn(JSON.stringify({ event: "statement_notice_cap", period, scanned: vendors.length, processed: batch.length }));
  }
  let attempted = 0;
  let sent = 0;
  let optedOut = 0;
  for (const vendor of batch) {
    try {
      if (await isOptedOut(db, vendor.vendorKind, vendor.vendorRef)) {
        optedOut += 1;
        continue;
      }
      const id = await claimNotice(db, vendor, period, now);
      if (id === null) continue;
      attempted += 1;
      if ((await sendNotice(db, vendor, id, period, env, now)) === "sent") sent += 1;
    } catch (error: unknown) {
      console.warn(JSON.stringify({
        event: "statement_notice_error", period,
        errorClass: error instanceof Error ? error.name : typeof error,
      }));
    }
  }
  return { attempted, sent, optedOut };
}
