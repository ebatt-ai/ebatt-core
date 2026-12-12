/**
 * D1 query functions for quote acceptance/rejection (EBATT-047 Phase 1).
 * Separate from queries.ts and response-queries.ts for 300-line gate compliance.
 */
import type { D1Database, D1PreparedStatement, R2Bucket } from "@/lib/cloudflare-types";
import type { QuoteResponseDbRow } from "./queries";
import { mapQuoteResponseRow, type QuoteResponseRow } from "./queries";
import {
  ACCEPTABLE_QUOTE_STATUSES,
  ACCEPT_RESPONSE_SQL,
  COMPLETE_QUOTE_SQL,
  REJECT_OTHERS_SQL,
  classifyAcceptanceNoChange,
} from "./acceptance-batch";

export interface AcceptanceResult {
  acceptedResponse: QuoteResponseRow;
  rejectedCount: number;
  poNumber: string;
  quoteStatus: string;
  /** EBATT-672: the RFQ's project, so the browser can file QUOTE_RESPONSE. Null for an orphan RFQ. */
  projectId: string | null;
  /** EBATT-672: unix seconds of the accept, the `acceptedAt` QuoteResponsePDF prints. */
  acceptedAt: number;
}

export interface AcceptedResponseWithManufacturer extends QuoteResponseRow {
  manufacturerCompanyName: string;
  manufacturerEmail: string | null;
}

export type AcceptanceError =
  | "quote_not_found"
  | "not_owner"
  | "invalid_quote_status"
  | "response_not_found"
  | "response_not_submitted"
  | "response_expired"
  | "response_quote_mismatch"
  | "already_accepted";

/** Deterministic PO number: EB-PO-{first 8 chars of quoteId, uppercase}. */
export function generatePoNumber(quoteId: string): string {
  return `EB-PO-${quoteId.slice(0, 8).toUpperCase()}`;
}

/**
 * Accept a manufacturer's quote response. Validates ownership, quote status,
 * response status, and expiry. On success: accepts response, auto-rejects
 * others, completes quote with PO number, and returns the RFQ's project and the
 * accept timestamp so the browser can file `QUOTE_RESPONSE` (EBATT-672).
 *
 * @param _r2 Unused since EBATT-672 (the QUOTE_RESPONSE document is filed from
 *   the browser); kept so positional callers (accept route, tests) stay valid.
 * @param _tenantId Unused since EBATT-672 (same reason as `_r2`).
 * @param extra EBATT-874: builds statements appended to the same batch, called with the accept's
 *   `now` so the letter guard can bind the exact token the accept writes. Last so every existing
 *   positional caller still compiles.
 */
export async function acceptQuoteResponse(
  db: D1Database,
  quoteId: string,
  responseId: string,
  userId: string,
  _r2?: R2Bucket,
  _tenantId?: string,
  extra: (token: number) => D1PreparedStatement[] = () => [],
): Promise<
  | { result: AcceptanceResult; error: null }
  | { result: null; error: AcceptanceError }
> {
  const quote = await db
    .prepare(
      `SELECT id, user_id, status, accepted_response_id, project_id
       FROM quote_requests WHERE id = ?`,
    )
    .bind(quoteId)
    .first<{
      id: string;
      user_id: string;
      status: string;
      accepted_response_id: string | null;
      project_id: string | null;
    }>();

  if (!quote) return { result: null, error: "quote_not_found" };
  if (quote.user_id !== userId) return { result: null, error: "not_owner" };

  if (!ACCEPTABLE_QUOTE_STATUSES.includes(quote.status)) {
    if (quote.accepted_response_id) return { result: null, error: "already_accepted" };
    return { result: null, error: "invalid_quote_status" };
  }

  const response = await db
    .prepare(
      `SELECT id, quote_request_id, status, valid_until
       FROM quote_responses WHERE id = ?`,
    )
    .bind(responseId)
    .first<{
      id: string;
      quote_request_id: string;
      status: string;
      valid_until: number | null;
    }>();

  if (!response) return { result: null, error: "response_not_found" };
  if (response.quote_request_id !== quoteId) {
    return { result: null, error: "response_quote_mismatch" };
  }
  if (response.status !== "submitted") {
    if (response.status === "accepted") return { result: null, error: "already_accepted" };
    return { result: null, error: "response_not_submitted" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (response.valid_until !== null && response.valid_until < now) {
    return { result: null, error: "response_expired" };
  }

  const poNumber = generatePoNumber(quoteId);

  // One implicit D1 transaction. The accept, reject and complete statements share this single `now`
  // so the cross-statement guards (`t.reviewed_at = ?1`) see the same value in every statement.
  const results = await db.batch([
    db.prepare(ACCEPT_RESPONSE_SQL).bind(now, responseId, quoteId, userId),
    db.prepare(REJECT_OTHERS_SQL).bind(now, quoteId, responseId),
    db.prepare(COMPLETE_QUOTE_SQL).bind(now, responseId, quoteId, userId),
    ...extra(now),
  ]);

  const acceptedChanges = results[0]?.meta?.changes ?? 0;
  if (acceptedChanges === 0) {
    return {
      result: null,
      error: await classifyAcceptanceNoChange(db, quoteId, responseId, userId, now),
    };
  }
  const completedChanges = results[2]?.meta?.changes ?? 0;
  if (completedChanges === 0) {
    // The accept and complete guards read the same rows in one transaction; this is an invariant
    // violation, not a user-facing refusal. Throw so the route returns 500.
    throw new Error("acceptance batch applied the accept without completing the quote");
  }
  const rejectedCount = results[1]?.meta?.changes ?? 0;

  const acceptedRow = await db
    .prepare(
      `SELECT qr.*, m.name as manufacturer_name
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       WHERE qr.id = ?`,
    )
    .bind(responseId)
    .first<QuoteResponseDbRow>();

  if (!acceptedRow) throw new Error("Failed to retrieve accepted quote response");

  const accepted = mapQuoteResponseRow(acceptedRow);

  return {
    result: {
      acceptedResponse: accepted,
      rejectedCount,
      poNumber,
      quoteStatus: "completed",
      projectId: quote.project_id ?? null,
      acceptedAt: now,
    },
    error: null,
  };
}

/**
 * Reject a single quote response. Quote stays open for other responses.
 */
export async function rejectQuoteResponse(
  db: D1Database,
  quoteId: string,
  responseId: string,
  userId: string,
): Promise<
  | { result: { response: QuoteResponseRow }; error: null }
  | { result: null; error: AcceptanceError }
> {
  const quote = await db
    .prepare(`SELECT id, user_id FROM quote_requests WHERE id = ?`)
    .bind(quoteId)
    .first<{ id: string; user_id: string }>();

  if (!quote) return { result: null, error: "quote_not_found" };
  if (quote.user_id !== userId) return { result: null, error: "not_owner" };

  const response = await db
    .prepare(
      `SELECT id, quote_request_id, status FROM quote_responses WHERE id = ?`,
    )
    .bind(responseId)
    .first<{ id: string; quote_request_id: string; status: string }>();

  if (!response) return { result: null, error: "response_not_found" };
  if (response.quote_request_id !== quoteId) {
    return { result: null, error: "response_quote_mismatch" };
  }
  if (response.status !== "submitted") {
    return { result: null, error: "response_not_submitted" };
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE quote_responses
       SET status = 'rejected', reviewed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, now, responseId)
    .run();

  const updatedRow = await db
    .prepare(
      `SELECT qr.*, m.name as manufacturer_name
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       WHERE qr.id = ?`,
    )
    .bind(responseId)
    .first<QuoteResponseDbRow>();

  if (!updatedRow) throw new Error("Failed to retrieve rejected quote response");

  return { result: { response: mapQuoteResponseRow(updatedRow) }, error: null };
}

/**
 * Retrieve the accepted response for a quote with manufacturer info.
 * Returns null if no response has been accepted.
 */
export async function getAcceptedResponse(
  db: D1Database,
  quoteId: string,
): Promise<AcceptedResponseWithManufacturer | null> {
  const row = await db
    .prepare(
      `SELECT qr.*, m.name as manufacturer_name,
              mu.email as manufacturer_email
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       LEFT JOIN manufacturer_users mu
         ON mu.manufacturer_id = m.id AND mu.role = 'admin'
       WHERE qr.quote_request_id = ? AND qr.status = 'accepted'
       LIMIT 1`,
    )
    .bind(quoteId)
    .first<QuoteResponseDbRow & { manufacturer_email: string | null }>();

  if (!row) return null;

  return {
    ...mapQuoteResponseRow(row),
    manufacturerCompanyName: row.manufacturer_name,
    manufacturerEmail: row.manufacturer_email,
  };
}
