import type { D1Database } from "@/lib/cloudflare-types";
import {
  STATEMENT_FEE_MINOR,
  type StatementLine,
  type StatementLineVerdictView,
  type StatementQuoteKind,
  type StatementVendor,
  type StatementVerdict,
} from "./types";
import { isFiniteNumber, toIsoUtc } from "./period";

interface GenericRow {
  id: string;
  seller_org_id: string;
  total_minor: number;
  currency: string;
  updated_at: string;
  has_letter: number;
  /** NULL unless the pre-credit read ran; the negative credited amount when it did. */
  credit_minor?: number | null;
}
interface LegacyRow {
  /** quote_responses.quote_request_id — the quote reference a challenge names. */
  quote_ref: string;
  manufacturer_id: number;
  total_price_amount: number | null;
  unit_price_amount: number | null;
  quantity_offered: number | null;
  unit_price_currency: string;
  /** quote_responses.reviewed_at, written with the same integer as quote_requests.accepted_at. */
  accepted_at: number;
  org_id: string | null;
  has_letter: number;
}

/** A legacy value is total, else unit × quantity, else null — never zero for an unknown value. */
export function legacyValueMinor(
  row: Pick<LegacyRow, "total_price_amount" | "unit_price_amount" | "quantity_offered">,
): number | null {
  if (isFiniteNumber(row.total_price_amount)) return Math.round(row.total_price_amount * 100);
  if (isFiniteNumber(row.unit_price_amount) && isFiniteNumber(row.quantity_offered)) {
    return Math.round(row.unit_price_amount * row.quantity_offered * 100);
  }
  return null;
}

export function mapGenericRow(
  row: GenericRow, period: string, options: { preCredit?: boolean } = {},
): StatementLine {
  const credit = options.preCredit === true ? (row.credit_minor ?? 0) : 0;
  return {
    quoteKind: "generic",
    quoteRef: row.id,
    vendor: { kind: "org", ref: row.seller_org_id, orgId: row.seller_org_id },
    acceptedAt: toIsoUtc(row.updated_at),
    period,
    currency: row.currency,
    orderValueMinor: row.total_minor - credit, // credit is negative, so the value rises by C
    feeMinor: STATEMENT_FEE_MINOR,
    hasLetter: row.has_letter === 1,
    verdict: null,
  };
}

export function mapLegacyRow(row: LegacyRow, period: string): StatementLine {
  return {
    quoteKind: "legacy",
    quoteRef: row.quote_ref,
    vendor: row.org_id === null
      ? { kind: "manufacturer", ref: String(row.manufacturer_id), orgId: null }
      : { kind: "org", ref: row.org_id, orgId: row.org_id },
    acceptedAt: toIsoUtc(row.accepted_at),
    period,
    currency: row.unit_price_currency,
    orderValueMinor: legacyValueMinor(row),
    feeMinor: STATEMENT_FEE_MINOR,
    hasLetter: row.has_letter === 1,
    verdict: null,
  };
}

const GENERIC_SQL = `SELECT q.id, q.seller_org_id, q.total_minor, q.currency, q.updated_at,
       CASE WHEN l.quote_id IS NULL THEN 0 ELSE 1 END AS has_letter
  FROM quotes q
  LEFT JOIN quote_letters l ON l.quote_id = q.id
 WHERE q.status = 'accepted' AND q.seller_org_id = ?1 AND substr(q.updated_at, 1, 7) = ?2
 ORDER BY q.updated_at, q.id`;

/** The shipped read plus the charge row's delivery marker (§2.3); no quote-line text is read. */
const GENERIC_CREDIT_SQL = `SELECT q.id, q.seller_org_id, q.total_minor, q.currency, q.updated_at,
       CASE WHEN l.quote_id IS NULL THEN 0 ELSE 1 END AS has_letter,
       (SELECT -SUM(ec.credited_amount_minor) FROM engineering_charges ec
         WHERE ec.delivered_quote_id = q.id AND ec.vendor_org_id = q.seller_org_id
           AND ec.credited_amount_minor IS NOT NULL AND ec.credited_currency = q.currency)
         AS credit_minor
  FROM quotes q
  LEFT JOIN quote_letters l ON l.quote_id = q.id
 WHERE q.status = 'accepted' AND q.seller_org_id = ?1 AND substr(q.updated_at, 1, 7) = ?2
 ORDER BY q.updated_at, q.id`;

const LEGACY_SQL = `SELECT qr.quote_request_id AS quote_ref, qr.manufacturer_id, qr.total_price_amount,
       qr.unit_price_amount, qr.quantity_offered, qr.unit_price_currency,
       qr.reviewed_at AS accepted_at, m.org_id,
       CASE WHEN l.quote_id IS NULL THEN 0 ELSE 1 END AS has_letter
  FROM quote_responses qr
  JOIN manufacturers m ON m.id = qr.manufacturer_id
  LEFT JOIN quote_letters l ON l.response_id = qr.id
 WHERE qr.status = 'accepted' AND qr.reviewed_at IS NOT NULL
   AND strftime('%Y-%m', qr.reviewed_at, 'unixepoch') = ?2
   AND (CASE WHEN ?1 = 'org' THEN m.org_id ELSE CAST(qr.manufacturer_id AS TEXT) END) = ?3
 ORDER BY qr.reviewed_at, qr.quote_request_id`;

/** Every line of one vendor's statement for one period, computed on read. */
export async function linesForVendor(
  db: D1Database,
  vendor: StatementVendor,
  period: string,
  options: { preCredit?: boolean } = {},
): Promise<StatementLine[]> {
  const preCredit = options.preCredit === true;
  const [generic, legacy] = await Promise.all([
    vendor.orgId === null
      ? Promise.resolve([] as GenericRow[])
      : (preCredit
        ? db.prepare(GENERIC_CREDIT_SQL).bind(vendor.orgId, period)
        : db.prepare(GENERIC_SQL).bind(vendor.orgId, period))
        .all<GenericRow>().then((r) => r.results ?? []),
    db.prepare(LEGACY_SQL).bind(vendor.kind, period, vendor.ref).all<LegacyRow>()
      .then((r) => r.results ?? []),
  ]);
  return [
    ...generic.map((row) => mapGenericRow(row, period, options)),
    ...legacy.map((row) => mapLegacyRow(row, period)),
  ].sort((a, b) =>
    a.acceptedAt === b.acceptedAt
      ? a.quoteRef.localeCompare(b.quoteRef)
      : a.acceptedAt.localeCompare(b.acceptedAt),
  );
}

/** The stored verdicts for one vendor and period, keyed `${quoteKind}:${quoteRef}` (B4). */
export async function verdictsForVendor(
  db: D1Database,
  vendor: StatementVendor,
  period: string,
): Promise<Map<string, StatementLineVerdictView>> {
  const result = await db.prepare(
    `SELECT quote_kind, quote_ref, verdict, reason, decided_at
       FROM statement_line_verdicts
      WHERE vendor_kind = ? AND vendor_ref = ? AND period = ?`,
  ).bind(vendor.kind, vendor.ref, period).all<{
    quote_kind: StatementQuoteKind; quote_ref: string; verdict: StatementVerdict;
    reason: string | null; decided_at: string;
  }>();
  const map = new Map<string, StatementLineVerdictView>();
  for (const row of result.results ?? []) {
    map.set(`${row.quote_kind}:${row.quote_ref}`, {
      verdict: row.verdict, reason: row.reason, decidedAt: row.decided_at,
    });
  }
  return map;
}
