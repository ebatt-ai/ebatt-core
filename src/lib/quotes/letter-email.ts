/**
 * EBATT-874 — the Letter of Intent email builders (Sprint 4) and their send/record code (Sprint 6).
 *
 * The builders interpolate only the quote id and one fixed link: no buyer name, company, email,
 * phone, address, clause sentence, letter body or template version. Every send goes through the
 * shared `sendResendEmail` (never throws, returns false); the outcome is recorded on
 * `quote_letters` as a fixed code, never provider text, so a failed send can never be rendered
 * "sent" (operator amendment 9).
 */
import { sendResendEmail } from "@/lib/comms/resend";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import type { D1Database } from "@/lib/cloudflare-types";
import { DEFAULT_ADMIN_RECIPIENT } from "./vendor-notify";

const LETTER_ORIGIN = "https://ebatt.ai";

/** The retry ceiling after which a stored email error is final (`failed_final`). */
export const LETTER_EMAIL_MAX_ATTEMPTS = 3;

/** The fixed codes `vendor_email_last_error` may hold; provider text never reaches the column. */
export type VendorEmailErrorCode = "send_failed" | "no_contact";

/** Everything the send/record functions read from the runtime. */
export interface LetterEmailEnv {
  RESEND_API_KEY?: string;
  apiBase?: string;
  adminRecipient?: string;
}

/** The one link every vendor message carries. */
function vendorLink(quoteId: string): string {
  return `${LETTER_ORIGIN}/quotes/${encodeURIComponent(quoteId)}/letter/vendor`;
}

/** HTML-escape a displayed or linked value; the raw id never reaches markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface LetterEmail {
  subject: string;
  text: string;
  html: string;
}

export interface LetterAlertEmail {
  subject: string;
  text: string;
}

/** The first notice: a letter is waiting, clause 7 must be agreed first. No letter text. */
export function buildVendorWaitingEmail(quoteId: string): LetterEmail {
  const link = vendorLink(quoteId);
  return {
    subject: "A Letter of Intent is waiting for your agreement",
    text: [
      "A Letter of Intent is waiting for your agreement.",
      "",
      "Agree to clause 7 to open the Letter of Intent:",
      link,
      "",
      "If you have already agreed, no further action is needed.",
    ].join("\n"),
    html: [
      "<p>A Letter of Intent is waiting for your agreement.</p>",
      "<p>Agree to clause 7 to open the Letter of Intent:</p>",
      `<p><a href='${escapeHtml(link)}'>${escapeHtml(link)}</a></p>`,
      "<p>If you have already agreed, no further action is needed.</p>",
    ].join(""),
  };
}

/** The single three-day reminder; same link, no letter text. */
export function buildVendorReminderEmail(quoteId: string): LetterEmail {
  const link = vendorLink(quoteId);
  return {
    subject: "Reminder: agree to clause 7 to open the Letter of Intent",
    text: [
      "This is a reminder that a Letter of Intent is waiting for your agreement.",
      "",
      "Agree to clause 7 to open the Letter of Intent:",
      link,
    ].join("\n"),
    html: [
      "<p>This is a reminder that a Letter of Intent is waiting for your agreement.</p>",
      "<p>Agree to clause 7 to open the Letter of Intent:</p>",
      `<p><a href='${escapeHtml(link)}'>${escapeHtml(link)}</a></p>`,
    ].join(""),
  };
}

/**
 * The buyer's confirmation that the letter was authorised. `vendorSent` is the outcome the caller
 * just recorded: the buyer is never told the supplier was notified when that send failed
 * (claim ↔ effect parity).
 */
export function buildBuyerConfirmationEmail(quoteId: string, vendorSent: boolean): LetterEmail {
  const outcome = vendorSent
    ? "The supplier has been notified and must agree to clause 7 before the letter and your contact details are released."
    : "We could not email the supplier yet; we will retry. The letter and your contact details stay private until the supplier agrees to clause 7.";
  return {
    subject: "Your Letter of Intent has been authorised",
    text: ["Your Letter of Intent has been authorised.", "", outcome, "", `Quote: ${quoteId}`].join(
      "\n",
    ),
    html: [
      "<p>Your Letter of Intent has been authorised.</p>",
      `<p>${escapeHtml(outcome)}</p>`,
      `<p>Quote: ${escapeHtml(quoteId)}</p>`,
    ].join(""),
  };
}

/** The operator alert when R-3 refused the acceptance: the supplier has no email contact. */
export function buildVendorEmailMissingAlert(quoteId: string): LetterAlertEmail {
  return {
    subject: "Letter of Intent blocked: supplier has no email contact",
    text: [
      `The supplier for quote ${quoteId} has no email contact, so the Letter of Intent cannot be sent and the quote has not been accepted.`,
      "",
      "Add an active contact for the supplier and authorise the letter again.",
    ].join("\n"),
  };
}

/** The operator alert when the waiting email failed for the last time (`failed_final`). */
export function buildVendorEmailFailedAlert(quoteId: string): LetterAlertEmail {
  return {
    subject: "Letter of Intent: supplier email could not be sent",
    text: [
      `The supplier waiting email for quote ${quoteId} could not be sent after ${LETTER_EMAIL_MAX_ATTEMPTS} attempts.`,
      "",
      "The buyer will be told to contact eBatt support. Check the supplier's contact and Resend, then send the letter link directly.",
    ].join("\n"),
  };
}

/** The operator address for an alert: the configured recipient, else the shared default. */
function adminRecipient(env: LetterEmailEnv): string {
  return env.adminRecipient || DEFAULT_ADMIN_RECIPIENT;
}

/** Send one message; returns false rather than throwing. */
async function send(params: {
  apiKey: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  apiBase: string | undefined;
  idempotencyKey: string;
}): Promise<boolean> {
  try {
    return await sendResendEmail({
      apiKey: params.apiKey,
      from: PLATFORM_CONFIG.fromEmail,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
      apiBase: params.apiBase,
      idempotencyKey: params.idempotencyKey,
    });
  } catch {
    return false;
  }
}

/**
 * Sends the vendor waiting email and the buyer confirmation, recording the vendor outcome. The
 * buyer message states the real vendor outcome. Never throws; a failed side returns false.
 */
export async function sendAuthorisedLetterNotices(
  db: D1Database,
  quoteId: string,
  vendorEmail: string,
  buyerEmail: string | null,
  env: LetterEmailEnv,
  now: Date = new Date(),
): Promise<{ vendorSent: boolean; buyerSent: boolean }> {
  const apiKey = env.RESEND_API_KEY ?? "";
  const waiting = buildVendorWaitingEmail(quoteId);
  const vendorSent = await send({
    apiKey,
    to: vendorEmail,
    subject: waiting.subject,
    text: waiting.text,
    html: waiting.html,
    apiBase: env.apiBase,
    idempotencyKey: `loi-waiting/${quoteId}`,
  });
  try {
    await recordVendorEmailAttempt(db, quoteId, vendorSent, vendorSent ? null : "send_failed", now);
  } catch (error) {
    // A missing letter row must not fail the accept; the cron picks up an unrecorded attempt.
    console.error(
      JSON.stringify({
        event: "letter_vendor_email_record_failed",
        quoteId,
        vendorSent,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  if (buyerEmail === null) return { vendorSent, buyerSent: false };
  const confirmation = buildBuyerConfirmationEmail(quoteId, vendorSent);
  const buyerSent = await send({
    apiKey,
    to: buyerEmail,
    subject: confirmation.subject,
    text: confirmation.text,
    html: confirmation.html,
    apiBase: env.apiBase,
    idempotencyKey: `loi-buyer-confirmation/${quoteId}`,
  });
  return { vendorSent, buyerSent };
}

/** The operator alert when R-3 refused; never throws, returns whether it was accepted. */
export async function alertVendorEmailMissing(
  quoteId: string,
  env: LetterEmailEnv,
): Promise<boolean> {
  const alert = buildVendorEmailMissingAlert(quoteId);
  return send({
    apiKey: env.RESEND_API_KEY ?? "",
    to: adminRecipient(env),
    subject: alert.subject,
    text: alert.text,
    apiBase: env.apiBase,
    idempotencyKey: `loi-vendor-missing/${quoteId}`,
  });
}

/** The operator alert when the waiting email reached its final failure; never throws. */
export async function alertVendorEmailFailed(
  quoteId: string,
  env: LetterEmailEnv,
): Promise<boolean> {
  const alert = buildVendorEmailFailedAlert(quoteId);
  return send({
    apiKey: env.RESEND_API_KEY ?? "",
    to: adminRecipient(env),
    subject: alert.subject,
    text: alert.text,
    apiBase: env.apiBase,
    idempotencyKey: `loi-vendor-failed/${quoteId}`,
  });
}

/**
 * Records one first-send attempt: increments the attempt count, stamps the time, sets
 * `vendor_email_sent_at` with `COALESCE` on success (never overwriting an existing value), and
 * stores the fixed error code on failure. Returns the stored attempt count.
 */
export async function recordVendorEmailAttempt(
  db: D1Database,
  quoteId: string,
  sent: boolean,
  errorCode: VendorEmailErrorCode | null,
  now: Date = new Date(),
): Promise<{ attempts: number }> {
  const at = now.toISOString();
  const sql = sent
    ? `UPDATE quote_letters
          SET vendor_email_attempts = vendor_email_attempts + 1,
              vendor_email_last_attempt_at = ?1,
              vendor_email_sent_at = COALESCE(vendor_email_sent_at, ?1),
              vendor_email_last_error = NULL
        WHERE quote_id = ?2`
    : `UPDATE quote_letters
          SET vendor_email_attempts = vendor_email_attempts + 1,
              vendor_email_last_attempt_at = ?1,
              vendor_email_last_error = ?2
        WHERE quote_id = ?3`;
  const statement = sent
    ? db.prepare(sql).bind(at, quoteId)
    : db.prepare(sql).bind(at, errorCode ?? "send_failed", quoteId);
  await statement.run();
  const row = await db
    .prepare(`SELECT vendor_email_attempts FROM quote_letters WHERE quote_id = ?1`)
    .bind(quoteId)
    .first<{ vendor_email_attempts: number }>();
  return { attempts: Number(row?.vendor_email_attempts ?? 0) };
}

/**
 * The cron's compare-and-swap claim: increments the attempt count only while the letter is still
 * unsent, unagreed and at `expectedAttempts`. `false` means another run won and must skip the send.
 */
export async function claimVendorEmailRetry(
  db: D1Database,
  quoteId: string,
  expectedAttempts: number,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quote_letters
          SET vendor_email_attempts = vendor_email_attempts + 1,
              vendor_email_last_attempt_at = ?1
        WHERE quote_id = ?2
          AND vendor_email_sent_at IS NULL
          AND vendor_agreed_at IS NULL
          AND vendor_email_attempts = ?3`,
    )
    .bind(now.toISOString(), quoteId, expectedAttempts)
    .run();
  return (result.meta.changes ?? 0) === 1;
}

/** Marks the waiting email sent; never overwrites an existing timestamp. */
export async function markVendorEmailSent(
  db: D1Database,
  quoteId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE quote_letters
          SET vendor_email_sent_at = COALESCE(vendor_email_sent_at, ?1),
              vendor_email_last_error = NULL
        WHERE quote_id = ?2`,
    )
    .bind(now.toISOString(), quoteId)
    .run();
}

/** Marks the latest retry failed with a fixed code; never touches `vendor_email_sent_at`. */
export async function markVendorEmailFailed(
  db: D1Database,
  quoteId: string,
  code: VendorEmailErrorCode,
): Promise<void> {
  await db
    .prepare(
      `UPDATE quote_letters
          SET vendor_email_last_error = ?1
        WHERE quote_id = ?2 AND vendor_email_sent_at IS NULL`,
    )
    .bind(code, quoteId)
    .run();
}
