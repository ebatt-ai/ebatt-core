/**
 * EBATT-874 Sprint 6 — the daily Letter of Intent follow-up (05:00 UTC).
 *
 * One branch of `src/worker-entry.ts` runs this when `event.cron` is `0 5 * * *`. It retries a
 * waiting email that never reached the supplier (up to `LETTER_EMAIL_MAX_ATTEMPTS`) and sends one
 * reminder for a letter authorised at least three days ago with no clause-7 agreement. Both sends
 * are awaited sequentially (no burst, as `vendor-notify.ts` does) and claimed with a guarded
 * `UPDATE`, so overlapping or repeated runs cannot send twice. The switch arrives as a parameter
 * from the scheduled handler's `env`; an isolate that has served no request must not rely on
 * `process.env` (operator amendment 11). Off means no read, no send and no write.
 */
import { sendResendEmail } from "@/lib/comms/resend";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  LETTER_EMAIL_MAX_ATTEMPTS,
  alertVendorEmailFailed,
  buildVendorReminderEmail,
  buildVendorWaitingEmail,
  claimVendorEmailRetry,
  markVendorEmailFailed,
  markVendorEmailSent,
  type LetterEmailEnv,
} from "@/lib/quotes/letter-email";
import { resolveVendorEmail, resolveVendorForQuote } from "@/lib/quotes/letter-release";

export { LETTER_EMAIL_MAX_ATTEMPTS };

export const LETTER_REMINDER_CRON = "0 5 * * *";
export const LETTER_REMINDER_AFTER_DAYS = 3;

/** At most this many letters are scanned per run (SPEC §7: a loop, not a burst). */
const LETTER_FOLLOWUP_BATCH = 100;

interface RetryRow {
  quote_id: string;
  vendor_email_attempts: number;
}

interface ReminderRow {
  quote_id: string;
}

/** Sends one message; returns false rather than throwing. */
async function sendWaiting(quoteId: string, to: string, env: LetterEmailEnv): Promise<boolean> {
  const message = buildVendorWaitingEmail(quoteId);
  try {
    return await sendResendEmail({
      apiKey: env.RESEND_API_KEY ?? "",
      from: PLATFORM_CONFIG.fromEmail,
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      apiBase: env.apiBase,
      idempotencyKey: `loi-waiting/${quoteId}`,
    });
  } catch {
    return false;
  }
}

/** Sends the one reminder; returns false rather than throwing. */
async function sendReminder(quoteId: string, to: string, env: LetterEmailEnv): Promise<boolean> {
  const message = buildVendorReminderEmail(quoteId);
  try {
    return await sendResendEmail({
      apiKey: env.RESEND_API_KEY ?? "",
      from: PLATFORM_CONFIG.fromEmail,
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      apiBase: env.apiBase,
      idempotencyKey: `loi-reminder/${quoteId}`,
    });
  } catch {
    return false;
  }
}

/**
 * Retries waiting emails that were never sent, whose letter is still unagreed and unlapsed, at
 * most `LETTER_EMAIL_MAX_ATTEMPTS`. Each attempt is claimed with a compare-and-swap so a second
 * run cannot send the same letter twice. A final failure alerts the operator once.
 */
export async function retryPendingLetterEmails(
  db: D1Database,
  env: LetterEmailEnv,
): Promise<{ attempted: number; sent: number }> {
  const due = await db
    .prepare(
      `SELECT quote_id, vendor_email_attempts FROM quote_letters
        WHERE vendor_email_sent_at IS NULL
          AND vendor_agreed_at IS NULL
          AND vendor_email_attempts < ?1
          AND (end_date IS NULL OR end_date >= date('now'))
        LIMIT ?2`,
    )
    .bind(LETTER_EMAIL_MAX_ATTEMPTS, LETTER_FOLLOWUP_BATCH)
    .all<RetryRow>();

  let attempted = 0;
  let sent = 0;
  for (const row of due.results ?? []) {
    try {
      const expected = Number(row.vendor_email_attempts);
      const vendor = await resolveVendorForQuote(db, row.quote_id);
      if (!vendor.ok) {
        console.warn(
          JSON.stringify({ event: "letter_retry_vendor_unresolved", quoteId: row.quote_id }),
        );
        continue;
      }
      const email = await resolveVendorEmail(db, vendor.vendor);
      if (!(await claimVendorEmailRetry(db, row.quote_id, expected))) continue;
      attempted += 1;
      const attempts = expected + 1;
      if (email === null) {
        await markVendorEmailFailed(db, row.quote_id, "no_contact");
        if (attempts >= LETTER_EMAIL_MAX_ATTEMPTS) await alertVendorEmailFailed(row.quote_id, env);
        continue;
      }
      if (await sendWaiting(row.quote_id, email, env)) {
        await markVendorEmailSent(db, row.quote_id);
        sent += 1;
      } else {
        await markVendorEmailFailed(db, row.quote_id, "send_failed");
        if (attempts >= LETTER_EMAIL_MAX_ATTEMPTS) await alertVendorEmailFailed(row.quote_id, env);
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "letter_email_retry_failed",
          quoteId: row.quote_id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return { attempted, sent };
}

/**
 * Sends one reminder to each unagreed, unlapsed letter whose waiting email was sent and whose
 * authorisation and waiting email are both at least three days old (so a late retry is not followed
 * by its reminder minutes later). Resolves the contact before claiming; a changed row is claimed
 * once and `vendor_reminder_sent_at` is set only when the send returned true.
 */
export async function sendLetterReminders(
  db: D1Database,
  env: LetterEmailEnv,
): Promise<{ reminded: number }> {
  const due = await db
    .prepare(
      `SELECT quote_id FROM quote_letters
        WHERE vendor_agreed_at IS NULL
          AND vendor_reminder_claimed_at IS NULL
          AND vendor_email_sent_at IS NOT NULL
          AND datetime(vendor_email_sent_at) <= datetime('now', ?1)
          AND (end_date IS NULL OR end_date >= date('now'))
          AND datetime(authorised_at) <= datetime('now', ?1)
        LIMIT ?2`,
    )
    .bind(`-${LETTER_REMINDER_AFTER_DAYS} days`, LETTER_FOLLOWUP_BATCH)
    .all<ReminderRow>();

  let reminded = 0;
  for (const row of due.results ?? []) {
    try {
      const vendor = await resolveVendorForQuote(db, row.quote_id);
      if (!vendor.ok) {
        console.warn(
          JSON.stringify({ event: "letter_reminder_vendor_unresolved", quoteId: row.quote_id }),
        );
        continue;
      }
      const email = await resolveVendorEmail(db, vendor.vendor);
      if (email === null) continue;
      const now = new Date().toISOString();
      const claim = await db
        .prepare(
          `UPDATE quote_letters SET vendor_reminder_claimed_at = ?1
            WHERE quote_id = ?2 AND vendor_agreed_at IS NULL AND vendor_reminder_claimed_at IS NULL`,
        )
        .bind(now, row.quote_id)
        .run();
      if ((claim.meta.changes ?? 0) !== 1) continue;
      if (!(await sendReminder(row.quote_id, email, env))) continue;
      await db
        .prepare(
          `UPDATE quote_letters SET vendor_reminder_sent_at = ?1 WHERE quote_id = ?2`,
        )
        .bind(now, row.quote_id)
        .run();
      reminded += 1;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "letter_reminder_failed",
          quoteId: row.quote_id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return { reminded };
}

/** The worker branch: `enabled` comes from the scheduled handler's `env`, the switch off is a no-op. */
export async function runLetterFollowups(
  db: D1Database,
  env: LetterEmailEnv,
  enabled: boolean,
): Promise<{ retried: number; reminded: number }> {
  if (enabled !== true) return { retried: 0, reminded: 0 };
  const retried = await retryPendingLetterEmails(db, env);
  const reminded = await sendLetterReminders(db, env);
  return { retried: retried.sent, reminded: reminded.reminded };
}
