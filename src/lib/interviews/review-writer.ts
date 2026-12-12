/**
 * The confirming call and the 01 §5 record-sheet fields (EBATT-721 Sprint 3, PRD §7.9). One
 * upsert per response (unique index migrations/0100:155); PUT replaces every field. The INSERT
 * reads the response through its active respondent, so a response deleted by a withdrawal in
 * flight inserts nothing (null → 404) instead of leaving a review that quotes a withdrawn person.
 * call_held_by is the operator recording the call (SPEC §2 E2). A call date cannot be in the
 * future (SPEC A7).
 */
import { z } from "zod";
import type { D1Database } from "@/lib/cloudflare-types";
import { REVIEW_COLUMNS, toReview, type ReviewRow } from "./response-detail";
import type { InterviewReview } from "./response-types";
import { INTERVIEW_CALL_MEDIA, INTERVIEW_PAYMENT_FORMS } from "./vocab";

export const REVIEW_TEXT_MAX = 4_000;
export const REVIEW_SHORT_MAX = 200;

/** The last accepted call date: UTC today + 1 day, as YYYY-MM-DD (SPEC A7). */
function callDateLimit(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD that round-trips through Date, so 2026-02-30 is refused, and is not in the future (A7). */
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (value) => !Number.isNaN(Date.parse(value))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value,
  { message: "not a calendar date" },
).refine((value) => value <= callDateLimit(), { message: "call date is in the future" });

/** An empty string is stored as NULL, never as "". */
function emptyToNull(value: string | null): string | null {
  return value === "" ? null : value;
}

const longText = z.string().trim().max(REVIEW_TEXT_MAX).nullable().default(null).transform(emptyToNull);
const shortText = z.string().trim().max(REVIEW_SHORT_MAX).nullable().default(null).transform(emptyToNull);

export const reviewBodySchema = z.object({
  call: z.object({
    heldAt: calendarDate,
    medium: z.enum(INTERVIEW_CALL_MEDIA),
    notes: longText,
  }).strict().nullable().default(null),
  closingPaymentForm: z.enum(INTERVIEW_PAYMENT_FORMS).nullable().default(null),
  closingNoNumber: shortText,
  surprised: longText,
  modelChangeOccurred: z.boolean().nullable().default(null),
  modelChangeNote: longText,
}).strict();

export type ReviewBody = z.infer<typeof reviewBodySchema>;

const UPSERT_REVIEW_SQL = `INSERT INTO interview_reviews
  (id, response_id, call_held_at, call_held_by, call_medium, call_notes, closing_payment_form,
   closing_no_number, surprised_text, model_change_occurred, model_change_note, recorded_by)
SELECT ?1, r.id, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
 WHERE r.id = ?2 AND p.status = 'active'
ON CONFLICT(response_id) DO UPDATE SET
  call_held_at = excluded.call_held_at, call_held_by = excluded.call_held_by,
  call_medium = excluded.call_medium, call_notes = excluded.call_notes,
  closing_payment_form = excluded.closing_payment_form,
  closing_no_number = excluded.closing_no_number, surprised_text = excluded.surprised_text,
  model_change_occurred = excluded.model_change_occurred,
  model_change_note = excluded.model_change_note, recorded_by = excluded.recorded_by,
  updated_at = datetime('now')
RETURNING ${REVIEW_COLUMNS}`;

/** The stored review, or null when the response is gone or its respondent is not active. */
export async function writeReview(
  db: D1Database, responseId: string, body: ReviewBody, operatorUserId: string,
): Promise<InterviewReview | null> {
  const call = body.call;
  const flag = body.modelChangeOccurred === null ? null : body.modelChangeOccurred ? 1 : 0;
  const { results } = await db.prepare(UPSERT_REVIEW_SQL).bind(
    `irev_${crypto.randomUUID()}`, responseId,
    call?.heldAt ?? null, call === null ? null : operatorUserId, call?.medium ?? null, call?.notes ?? null,
    body.closingPaymentForm, body.closingNoNumber, body.surprised, flag, body.modelChangeNote,
    operatorUserId,
  ).all<ReviewRow>();
  const row = results?.[0];
  return row ? toReview(row) : null;
}
