/**
 * Who a submitted RFQ was sent to, read from the rows submit wrote (EBATT-785, walkthrough Q5).
 *
 * submitQuoteRequest (queries.ts) writes one quote_request_manufacturers row per platform match and
 * one rfq_invitations row on an invitation-routed or derived-publisher submit. This module reads
 * those rows back. It never re-runs matching: a fresh computation is not what was sent.
 */
import type { D1Database } from "@/lib/cloudflare-types";

/** "invitation": an rfq_invitations row; "manufacturer": a quote_request_manufacturers row. */
export type RfqRecipientKind = "invitation" | "manufacturer";

/** One stored recipient of an RFQ, as GET /api/v1/quotes/:id returns it in result.recipients. */
export interface RfqRecipient {
  kind: RfqRecipientKind;
  /** rfq_invitations.id for an invitation; manufacturers.id as a string for a manufacturer. */
  id: string;
  name: string;
}

interface RecipientRow {
  kind: string;
  id: string;
  name: string;
}

// Both reads use an existing index: rfq_invitations UNIQUE (rfq_id, invitee_org_id) and
// quote_request_manufacturers PRIMARY KEY (quote_request_id, manufacturer_id). The row count is
// bounded by what submit wrote, so no LIMIT truncates the list. The invitation branch returns the
// invitation row id, not the invitee's organisation id: the id is a list key only.
const RECIPIENTS_SQL = `SELECT 'invitation' AS kind, i.id AS id, o.name AS name
  FROM rfq_invitations i
  JOIN organisations o ON o.id = i.invitee_org_id
 WHERE i.rfq_id = ?1
UNION ALL
SELECT 'manufacturer' AS kind, CAST(qrm.manufacturer_id AS TEXT) AS id, m.name AS name
  FROM quote_request_manufacturers qrm
  JOIN manufacturers m ON m.id = qrm.manufacturer_id
 WHERE qrm.quote_request_id = ?1
 ORDER BY kind, name, id`;

/** The stored recipients of `rfqId`, invitations first, then manufacturers, each by name. Errors propagate. */
export async function listRfqRecipients(db: D1Database, rfqId: string): Promise<RfqRecipient[]> {
  const rows = (await db.prepare(RECIPIENTS_SQL).bind(rfqId).all<RecipientRow>()).results ?? [];
  return rows.map((r) => ({
    kind: r.kind === "invitation" ? "invitation" : "manufacturer",
    id: r.id,
    name: r.name,
  }));
}
