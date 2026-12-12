/**
 * EBATT-878 Sprint 3 — the outcome-only notice to losing bidders.
 *
 * Sent only from a successful Letter of Intent authorise (`POST …/letter/authorise`), after the
 * accept batch has marked every other submitted response `rejected`. A `q_` quote has no rejected
 * responses and so sends nothing. The message carries the outcome, the quote id and the
 * manufacturer portal link only: no buyer name, company, email, phone or address, no price, and no
 * order/PO claim. One notice per rejected manufacturer with an active contact; the accepted
 * response's manufacturer is excluded. Sends are sequential (as `vendor-notify.ts` does) and each
 * recipient has its own try/catch, so one failure never stops the rest. The module never throws and
 * logs no email address (operator amendment 2).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { sendResendEmail } from "@/lib/comms/resend";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import { resolveVendorEmail } from "./letter-release";

const LETTER_ORIGIN = "https://ebatt.ai";
const SUBJECT = "Your bid was not selected";

export interface LosingBidderEmail {
  subject: string;
  text: string;
  html: string;
}

export interface BidderNoticeEnv {
  RESEND_API_KEY?: string;
  apiBase?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Outcome only: no buyer name, company, email, phone or address, no price, no order/PO claim. */
export function buildLosingBidderEmail(quoteId: string): LosingBidderEmail {
  const link = `${LETTER_ORIGIN}/manufacturer/portal/rfq/${encodeURIComponent(quoteId)}`;
  return {
    subject: SUBJECT,
    text: [
      "Your bid for this request was not selected.",
      "",
      "No further action is needed.",
      "",
      `Request: ${quoteId}`,
      link,
    ].join("\n"),
    html: [
      "<p>Your bid for this request was not selected.</p>",
      "<p>No further action is needed.</p>",
      `<p>Request: ${escapeHtml(quoteId)}<br><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    ].join(""),
  };
}

/** Structured log line: event, quoteId, manufacturerId and error; never an email address. */
function log(
  level: "warn" | "error",
  event: string,
  quoteId: string,
  manufacturerId?: number,
  error?: unknown,
): void {
  const payload: Record<string, unknown> = { event, quoteId };
  if (manufacturerId !== undefined) payload.manufacturerId = manufacturerId;
  if (error !== undefined) payload.error = error instanceof Error ? error.message : String(error);
  if (level === "warn") console.warn(JSON.stringify(payload));
  else console.error(JSON.stringify(payload));
}

/** One notice per rejected manufacturer with an active contact; never throws. */
export async function sendLosingBidderNotices(
  db: D1Database,
  quoteId: string,
  env: BidderNoticeEnv,
): Promise<{ sent: number; skipped: number }> {
  let manufacturers: number[];
  try {
    const rows = await db
      .prepare(
        `SELECT DISTINCT qr.manufacturer_id AS manufacturer_id
           FROM quote_responses qr
          WHERE qr.quote_request_id = ?1
            AND qr.status = 'rejected'
            AND qr.manufacturer_id NOT IN (
              SELECT manufacturer_id FROM quote_responses
               WHERE quote_request_id = ?1 AND status = 'accepted'
            )
          ORDER BY qr.manufacturer_id`,
      )
      .bind(quoteId)
      .all<{ manufacturer_id: number }>();
    manufacturers = (rows.results ?? []).map((row) => row.manufacturer_id);
  } catch (error) {
    log("error", "letter_losing_bidder_query_failed", quoteId, undefined, error);
    return { sent: 0, skipped: 0 };
  }

  let sent = 0;
  let skipped = 0;
  // Sequential, as vendor-notify.ts does: a concurrent burst risks Resend 429s.
  for (const manufacturerId of manufacturers) {
    try {
      const email = await resolveVendorEmail(db, {
        kind: "manufacturer",
        ref: String(manufacturerId),
        orgId: null,
      });
      if (email === null) {
        skipped += 1;
        log("warn", "letter_losing_bidder_no_contact", quoteId, manufacturerId);
        continue;
      }
      const message = buildLosingBidderEmail(quoteId);
      const ok = await sendResendEmail({
        apiKey: env.RESEND_API_KEY ?? "",
        from: PLATFORM_CONFIG.fromEmail,
        to: email,
        subject: message.subject,
        text: message.text,
        html: message.html,
        apiBase: env.apiBase,
        idempotencyKey: `loi-loser/${quoteId}/${manufacturerId}`,
      });
      if (!ok) {
        skipped += 1;
        log("error", "letter_losing_bidder_send_failed", quoteId, manufacturerId);
        continue;
      }
      sent += 1;
    } catch (error) {
      skipped += 1;
      log("error", "letter_losing_bidder_failed", quoteId, manufacturerId, error);
    }
  }
  return { sent, skipped };
}
