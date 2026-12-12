/**
 * Date-versioned markets and quote-level tax (EBATT-664 Sprint 3; ADR-052).
 *
 * `markets` is the shipped STRICT table from `migrations/0088_generic-quotes-markets.sql`: a row
 * holds a statutory rate for one market and the date range it was in force. Selection is the
 * latest row with `effective_from <= at` and (`effective_to` IS NULL OR `effective_to > at`), so an
 * end date is exclusive: a row ending on the quote date is no longer in force that day (spec §2.4).
 *
 * `listMarkets` returns one row per market — the same row `resolveMarket` would pick for each
 * market — so a preview cannot offer the same market twice. Dates are UTC calendar dates
 * (`quoteDate`), and every value is bound, never interpolated. Errors propagate: the caller's route
 * answers 500.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { Market } from "./quote-types";

/** The stored row; `display_tax_inclusive` is INTEGER 0/1 in the table, boolean on `Market`. */
interface MarketRow {
  market_id: string;
  currency: string;
  tax_name: string;
  tax_rate_bp: number;
  display_tax_inclusive: number;
  effective_from: string;
  effective_to: string | null;
  source_url: string;
}

const MARKET_COLUMNS = `market_id, currency, tax_name, tax_rate_bp, display_tax_inclusive,
       effective_from, effective_to, source_url`;

/** Spec §5 Sprint 1 key function; `.first` because at most one row can be in force. */
const RESOLVE_SQL = `SELECT ${MARKET_COLUMNS}
  FROM markets
 WHERE market_id = ?1
   AND effective_from <= ?2
   AND (effective_to IS NULL OR effective_to > ?2)
 ORDER BY effective_from DESC
 LIMIT 1`;

/** The row in force per market for `?1`: the same correlated max `resolveMarket` picks. */
const LIST_SQL = `SELECT m.market_id, m.currency, m.tax_name, m.tax_rate_bp, m.display_tax_inclusive,
       m.effective_from, m.effective_to, m.source_url
  FROM markets m
 WHERE m.effective_from = (
         SELECT MAX(prev.effective_from)
           FROM markets prev
          WHERE prev.market_id = m.market_id
            AND prev.effective_from <= ?1
            AND (prev.effective_to IS NULL OR prev.effective_to > ?1))
 ORDER BY m.market_id`;

function toMarket(row: MarketRow): Market {
  return {
    marketId: row.market_id,
    currency: row.currency,
    taxName: row.tax_name,
    taxRateBp: row.tax_rate_bp,
    displayTaxInclusive: row.display_tax_inclusive !== 0,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    sourceUrl: row.source_url,
  };
}

/** The UTC calendar date a quote is created on, used to pick the market row. */
export function quoteDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Effective market rows for the date, one per market, ordered by market_id. */
export async function listMarkets(db: D1Database, at: string = quoteDate()): Promise<Market[]> {
  const rows = (await db.prepare(LIST_SQL).bind(at).all<MarketRow>()).results ?? [];
  return rows.map(toMarket);
}

/** The latest row with effective_from <= at and (effective_to IS NULL OR effective_to > at). */
export async function resolveMarket(
  db: D1Database,
  marketId: string,
  at: string = quoteDate(),
): Promise<Market | null> {
  const row = await db.prepare(RESOLVE_SQL).bind(marketId, at).first<MarketRow>();
  return row === null ? null : toMarket(row);
}

/**
 * Round half-up: the quote-level tax on an integer minor-unit taxable base, in basis points.
 * `BigInt` keeps the intermediate exact above `Number.MAX_SAFE_INTEGER`; add half of 10 000 then
 * truncate. Rejects a non-safe-integer or negative input rather than returning a wrong number.
 */
export function taxOnMinor(taxableBaseMinor: number, rateBp: number): number {
  if (!Number.isSafeInteger(taxableBaseMinor) || !Number.isSafeInteger(rateBp)) {
    throw new Error("taxOnMinor requires integer minor units and basis points");
  }
  if (taxableBaseMinor < 0 || rateBp < 0) {
    throw new Error("taxOnMinor requires a non-negative base and rate");
  }
  return Number((BigInt(taxableBaseMinor) * BigInt(rateBp) + BigInt(5000)) / BigInt(10000));
}
