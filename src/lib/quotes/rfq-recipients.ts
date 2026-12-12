/**
 * Who an RFQ's notification goes to, read from the rows submit wrote (EBATT-798, PRD V1 / OD-3).
 *
 * A matched manufacturer contributes every manufacturer_users address with account_status = 'active'.
 * An invited organisation contributes every owner/admin member's users.email. Addresses are
 * lower-cased and de-duplicated across both arms. The buyer's name and company come from the
 * snapshot stored on the RFQ at submit (`readPublicBuyerIdentity`); never an email, phone, address
 * or user id (EBATT-866). Errors propagate: the caller's try/catch keeps the submit 200.
 *
 * `manufacturerId === null` identifies the invited-organisation arm; the sender chooses that arm's
 * portal link (EBATT-798 A3).
 *
 * The RFQ row is read through the org-scope kernel (`orgScope`), as ADR-049 rule 2 requires for
 * `quote_requests`; a scope that cannot see the row gets `null`, exactly like a missing id.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { orgScope, type ProjectScopeInput } from "@/lib/data/project-scope";
import { readPublicBuyerIdentity } from "./buyer-identity";

/** One address, with the matched manufacturer it belongs to (null on the invited-org arm). */
export interface RfqRecipientAddress {
  email: string;
  manufacturerId: number | null;
}

/**
 * Everything the vendor message needs. The buyer fields carry the stored name and company only;
 * there is deliberately no email, phone or address field (EBATT-866).
 */
export interface RfqNotificationTargets {
  rfqId: string;
  title: string;
  deliveryCountry: string | null;
  buyerName: string | null;
  buyerCompany: string | null;
  recipients: RfqRecipientAddress[];
}

interface RfqRow {
  title: string;
  delivery_country: string | null;
}

interface RecipientRow {
  email: string;
  manufacturer_id: number | null;
}

/** The RFQ row, visible only to the scope: the kernel clause is the org predicate (ADR-049 rule 2). */
const rfqSql = (orgSql: string): string =>
  `SELECT qr.title, qr.delivery_country FROM quote_requests qr WHERE qr.id = ?1 AND ${orgSql}`;

// Both arms are index-prefixed: quote_request_manufacturers by its PK, rfq_invitations by its
// UNIQUE (rfq_id, invitee_org_id). memberships is reached through idx_memberships_org.
// Two indexed statements (title/country, then addresses) rather than one UNION that repeats the
// title on every address; both read the same stored state once.
const RECIPIENT_SQL = `SELECT lower(mu.email) AS email, qrm.manufacturer_id AS manufacturer_id
  FROM quote_request_manufacturers qrm
  JOIN manufacturer_users mu ON mu.manufacturer_id = qrm.manufacturer_id
 WHERE qrm.quote_request_id = ?1 AND mu.account_status = 'active'
UNION ALL
SELECT lower(u.email) AS email, NULL AS manufacturer_id
  FROM rfq_invitations i
  JOIN memberships mem ON mem.org_id = i.invitee_org_id
  JOIN users u ON u.id = mem.user_id
 WHERE i.rfq_id = ?1 AND mem.role IN ('owner', 'admin')`;

/** The RFQ's notification targets, or null when the scope cannot see it. Errors propagate. */
export async function loadRfqNotificationTargets(
  db: D1Database,
  rfqId: string,
  scope: ProjectScopeInput,
): Promise<RfqNotificationTargets | null> {
  const read = orgScope("qr", scope);
  const rfq = await db
    .prepare(rfqSql(read.orgSql))
    .bind(rfqId, ...read.orgParams)
    .first<RfqRow>();
  if (!rfq) return null;

  // The org-scoped row read above authorises the id; the snapshot read names no contact column.
  const buyer = await readPublicBuyerIdentity(db, rfqId);

  const rows = (await db.prepare(RECIPIENT_SQL).bind(rfqId).all<RecipientRow>()).results ?? [];
  // One entry per lower-cased address; the manufacturer id wins when either arm supplies one,
  // so a vendor login shared with an invited org still counts toward the manufacturer total.
  const byEmail = new Map<string, number | null>();
  for (const row of rows) {
    const email = row.email.trim();
    if (email === "") continue;
    const seen = byEmail.get(email);
    if (seen === undefined || (seen === null && row.manufacturer_id !== null)) {
      byEmail.set(email, row.manufacturer_id);
    }
  }

  return {
    rfqId,
    title: rfq.title,
    deliveryCountry: rfq.delivery_country,
    buyerName: buyer.buyerName,
    buyerCompany: buyer.buyerCompany,
    recipients: [...byEmail].map(([email, manufacturerId]) => ({ email, manufacturerId })),
  };
}
