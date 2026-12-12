/**
 * The engineering charge's credit on the vendor's quote (EBATT-905; plan §5.4). One ordinary
 * `rebate` line for the amount the vendor recorded as received; `src/lib/quotes/quote-create.ts` is
 * untouched, so its rules price the line untaxed and freeze it in `snapshot_json`. eBatt moves no
 * money (OD-5): the vendor invoices the order net of the credit.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { quoteDate, resolveMarket } from "@/lib/quotes/markets";
import type { CreateQuoteFromRfqInput } from "@/lib/quotes/quote-schemas";
import { CREDIT_LINE_DESCRIPTION } from "./copy";
import type { EngineeringChargeRow } from "./types";

/** The credit needs one of the quote schema's 50 line slots (plan §5.4; X-5's body). */
export const CREDIT_LINE_LIMIT_MESSAGE =
  "A quote with an engineering-charge credit may have at most 49 other lines";

export interface CreditSource {
  amountMinor: number;
  currency: string;
}

export type CreditResult =
  | { ok: true; input: CreateQuoteFromRfqInput; credit: CreditSource | null }
  | { ok: false; reason: "credit_currency_mismatch"; expectedCurrency: string }
  | { ok: false; reason: "credit_line_limit" | "credit_duplicate" };

const CREDIT_SOURCE_SQL = `SELECT received_amount_minor, received_currency FROM engineering_charges
 WHERE rfq_id = ?1 AND vendor_org_id = ?2
   AND (status = 'received' OR (status = 'delivered' AND credited_amount_minor IS NOT NULL))
 ORDER BY rowid DESC LIMIT 1`;

/** The input plus one `rebate` line of quantity 1 for minus the receipt; identity without one. */
export async function withEngineeringCredit(
  db: D1Database,
  input: CreateQuoteFromRfqInput,
  sellerOrgId: string,
  now: Date = new Date(),
): Promise<CreditResult> {
  if (sellerOrgId === "") return { ok: true, input, credit: null };
  const row = await db
    .prepare(CREDIT_SOURCE_SQL)
    .bind(input.rfqId, sellerOrgId)
    .first<{ received_amount_minor: number | null; received_currency: string | null }>();
  if (row === null || row.received_amount_minor === null || row.received_currency === null) {
    return { ok: true, input, credit: null };
  }
  const credit = { amountMinor: row.received_amount_minor, currency: row.received_currency };
  if (input.lines.some((l) => l.kind === "rebate" && l.description === CREDIT_LINE_DESCRIPTION)) {
    return { ok: false, reason: "credit_duplicate" };
  }
  if (input.lines.length >= 50) return { ok: false, reason: "credit_line_limit" };
  const market = await resolveMarket(db, input.marketId, quoteDate(now));
  if (market === null) return { ok: true, input, credit: null };
  if (market.currency !== credit.currency) {
    return { ok: false, reason: "credit_currency_mismatch", expectedCurrency: credit.currency };
  }
  return {
    ok: true,
    credit,
    input: {
      ...input,
      lines: [
        ...input.lines,
        {
          kind: "rebate" as const,
          description: CREDIT_LINE_DESCRIPTION,
          quantity: 1,
          unitPriceMinor: -credit.amountMinor,
        },
      ],
    },
  };
}

export type DeliveryCheck =
  | { ok: true; credit: CreditSource | null }
  | { ok: false; reason: "quote_not_found" | "illegal_state" | "credit_present" }
  | { ok: false; reason: "credit_missing"; expectedCurrency?: string };

const DELIVERY_QUOTE_SQL = `SELECT q.seller_org_id, q.rfq_id, q.status, q.currency,
  (SELECT COUNT(*) FROM quote_lines l WHERE l.quote_id = q.id AND l.kind = 'rebate'
     AND l.description = ?2) AS any_credit,
  (SELECT COUNT(*) FROM quote_lines l WHERE l.quote_id = q.id AND l.kind = 'rebate'
     AND l.description = ?2 AND l.quantity = 1 AND l.unit_price_minor = -?3
     AND l.line_total_minor = -?3) AS exact_credit
  FROM quotes q WHERE q.id = ?1`;

/** The named quote must be this vendor's issued quote on the charge's RFQ, with (or without) the credit. */
export async function checkDeliveryQuote(
  db: D1Database,
  charge: EngineeringChargeRow,
  quoteId: string,
): Promise<DeliveryCheck> {
  const amount = charge.received_amount_minor ?? 0;
  const quote = await db
    .prepare(DELIVERY_QUOTE_SQL)
    .bind(quoteId, CREDIT_LINE_DESCRIPTION, amount)
    .first<{
      seller_org_id: string;
      rfq_id: string | null;
      status: string;
      currency: string;
      any_credit: number;
      exact_credit: number;
    }>();
  if (quote === null || quote.seller_org_id !== charge.vendor_org_id) {
    return { ok: false, reason: "quote_not_found" };
  }
  if (quote.status !== "issued" || quote.rfq_id !== charge.rfq_id) {
    return { ok: false, reason: "illegal_state" };
  }
  if (charge.status === "waived") {
    return Number(quote.any_credit) === 0
      ? { ok: true, credit: null }
      : { ok: false, reason: "credit_present" };
  }
  if (charge.received_amount_minor === null || charge.received_currency === null) {
    return { ok: false, reason: "credit_missing" };
  }
  if (quote.currency !== charge.received_currency) {
    return { ok: false, reason: "credit_missing", expectedCurrency: charge.received_currency };
  }
  return Number(quote.any_credit) === 1 && Number(quote.exact_credit) === 1
    ? { ok: true, credit: { amountMinor: charge.received_amount_minor, currency: charge.received_currency } }
    : { ok: false, reason: "credit_missing" };
}
