/**
 * EBATT-867 — the one guarded `db.batch` behind the legacy quote accept.
 *
 * `acceptQuoteResponse` used to run three independent unguarded `UPDATE`s after its pre-reads, so
 * two fast accepts could accept two different responses and leave the quote pointing at whichever
 * complete write ran last. These three statements run in one D1 implicit transaction and each one
 * refuses to change a row unless the whole accept is still valid at execution time.
 *
 * The cross-statement guards are the point: the reject and complete statements require the target
 * to have been accepted *in this batch* (`t.reviewed_at = ?1`, where `?1` is the same integer `now`
 * bound into the accept statement), and they repeat the quote-open and ownership predicates, so a
 * zero-change accept also makes them no-ops. A failure can therefore never leave a partial accept.
 *
 * Kept in its own module so `acceptance-queries.ts` stays under the 300-line cap. The
 * `acceptance-queries.ts` → `acceptance-batch.ts` runtime edge is one-way; the `AcceptanceError`
 * import is type-only.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { AcceptanceError } from "./acceptance-queries";

/** The quote statuses the legacy accept allows as its starting point. */
export const ACCEPTABLE_QUOTE_STATUSES: readonly string[] = ["sent", "responses_received"];

/**
 * Accept the target response. Bound `(now, responseId, quoteId, userId)` = `?1..?4`.
 *
 * The `quote_request_id` and `valid_until` predicates mirror the pre-read checks, so a response
 * that moved to another quote or expired between the pre-read and the batch changes no row.
 */
export const ACCEPT_RESPONSE_SQL = `UPDATE quote_responses
   SET status = 'accepted', reviewed_at = ?1, updated_at = ?1
 WHERE id = ?2
   AND status = 'submitted'
   AND quote_request_id = ?3
   AND (valid_until IS NULL OR valid_until >= ?1)
   AND EXISTS (
     SELECT 1 FROM quote_requests q
      WHERE q.id = ?3
        AND q.user_id = ?4
        AND q.status IN ('sent', 'responses_received')
        AND q.accepted_response_id IS NULL
   )`;

/**
 * Reject every other submitted response for the same quote. Bound `(now, quoteId, responseId)` =
 * `?1..?3`. Requires the target to be accepted with this batch's `now`, and the quote to still be
 * open and owned.
 */
export const REJECT_OTHERS_SQL = `UPDATE quote_responses
   SET status = 'rejected', reviewed_at = ?1, updated_at = ?1
 WHERE quote_request_id = ?2
   AND id != ?3
   AND status = 'submitted'
   AND EXISTS (
     SELECT 1 FROM quote_responses t
      WHERE t.id = ?3 AND t.status = 'accepted' AND t.reviewed_at = ?1
   )
   AND EXISTS (
     SELECT 1 FROM quote_requests q
      WHERE q.id = ?2
        AND q.status IN ('sent', 'responses_received')
        AND q.accepted_response_id IS NULL
   )`;

/**
 * Complete the quote with the accepted response. Bound `(now, responseId, quoteId, userId)` =
 * `?1..?4`. Requires the target to be accepted with this batch's `now`, and repeats the quote-open
 * and ownership predicates.
 */
export const COMPLETE_QUOTE_SQL = `UPDATE quote_requests
   SET status = 'completed',
       accepted_response_id = ?2,
       accepted_at = ?1,
       updated_at = ?1
 WHERE id = ?3
   AND user_id = ?4
   AND status IN ('sent', 'responses_received')
   AND accepted_response_id IS NULL
   AND EXISTS (
     SELECT 1 FROM quote_responses t
      WHERE t.id = ?2 AND t.status = 'accepted' AND t.reviewed_at = ?1
   )`;

/**
 * EBATT-874 Sprint 2 — the guard the letter insert appends to this batch. The literal names
 * `quote_requests`, so it lives in this file (already acknowledged for that table in
 * `scripts/org-scope-baseline.json`); `letter-store.ts` must never name it itself.
 *
 * Placeholders are pinned to the letter insert's bind list: `?2` is the quote id, `?3` the accepted
 * response id and `?18` the accept token (the same unix seconds `COMPLETE_QUOTE_SQL` above writes
 * into `accepted_at`). The letter therefore inserts only when the accept completed this quote, for
 * this response, in this batch.
 */
export const LEGACY_LETTER_ACCEPT_GUARD_SQL = `EXISTS (
  SELECT 1 FROM quote_requests qr
   WHERE qr.id = ?2
     AND qr.status = 'completed'
     AND qr.accepted_response_id = ?3
     AND qr.accepted_at = ?18
)`;

/**
 * Classify a zero-change batch from a fresh read. The pre-read already refused the common cases with
 * precise errors; this handles only the race the pre-read could not see. Reuses the existing error
 * vocabulary: an otherwise valid response that no longer changes any row was already accepted.
 */
export async function classifyAcceptanceNoChange(
  db: D1Database,
  quoteId: string,
  responseId: string,
  userId: string,
  now: number,
): Promise<AcceptanceError> {
  const quote = await db
    .prepare(
      `SELECT user_id, status, accepted_response_id FROM quote_requests WHERE id = ?`,
    )
    .bind(quoteId)
    .first<{ user_id: string; status: string; accepted_response_id: string | null }>();

  if (!quote) return "quote_not_found";
  if (quote.user_id !== userId) return "not_owner";
  if (quote.accepted_response_id) return "already_accepted";
  if (!ACCEPTABLE_QUOTE_STATUSES.includes(quote.status)) return "invalid_quote_status";

  const response = await db
    .prepare(
      `SELECT status, valid_until, quote_request_id FROM quote_responses WHERE id = ?`,
    )
    .bind(responseId)
    .first<{ status: string; valid_until: number | null; quote_request_id: string }>();

  if (!response) return "response_not_found";
  if (response.quote_request_id !== quoteId) return "response_quote_mismatch";
  if (response.status === "accepted") return "already_accepted";
  if (response.status !== "submitted") return "response_not_submitted";
  if (response.valid_until !== null && response.valid_until < now) return "response_expired";
  return "already_accepted";
}
