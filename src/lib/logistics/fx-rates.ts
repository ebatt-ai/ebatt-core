/**
 * Dated ECB euro foreign exchange reference rates for the six quote currencies (EBATT-810, K2.3).
 *
 * Source: European Central Bank, euro foreign exchange reference rates, 2026-11-23
 * (https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml; the 2026-11-23 cube of
 * eurofxref-hist-90d.xml was re-read 2026-11-24 and matches every value below).
 * The ECB publishes 1 EUR = X units of each currency. Landed cost works in USD, so this module
 * derives the USD cross rate for one unit: usdPerUnit(c) = unitsPerEur(USD) / unitsPerEur(c).
 *
 * The rates are a dated snapshot, not a live feed: every converted figure carries the date below so
 * a stale rate cannot be mistaken for today's, and the Workers runtime never fetches at request
 * time. Change a rate only together with FX_RATES_DATE and its source.
 *
 * The same six-value vocabulary is declared for quote writes as PRICE_CURRENCIES
 * (src/lib/quotes/response-schemas.ts:10-17); fx-rates.test.ts keeps the two lists identical
 * rather than importing zod into this pure module.
 */
export const FX_RATES_SOURCE = 'European Central Bank euro foreign exchange reference rates';
export const FX_RATES_DATE = '2026-11-23';
export const FX_RATES_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

/** The currencies a quote reply may be priced in (migrations/0009_quote-engine.sql:130-131). */
export const QUOTE_CURRENCIES = ['USD', 'EUR', 'GBP', 'CNY', 'AUD', 'NZD'] as const;
export type QuoteCurrency = (typeof QUOTE_CURRENCIES)[number];

/** ECB reference rates as published: units of each currency per 1 EUR (2026-11-23). */
export const ECB_UNITS_PER_EUR: Readonly<Record<QuoteCurrency, number>> = {
  USD: 1.0939,
  EUR: 1,
  GBP: 0.83673,
  CNY: 7.2905,
  AUD: 1.6532,
  NZD: 2.0079,
};

export function isQuoteCurrency(value: string): value is QuoteCurrency {
  // `.includes` on the readonly tuple takes a QuoteCurrency; widen the receiver, as the quote
  // modules do.
  return (QUOTE_CURRENCIES as readonly string[]).includes(value);
}

/** USD per 1 unit of `currency`, derived from the published EUR rates (unrounded). */
export function usdPerUnit(currency: QuoteCurrency): number {
  return ECB_UNITS_PER_EUR.USD / ECB_UNITS_PER_EUR[currency];
}

export interface FxConversion {
  currency: QuoteCurrency;
  /** The quoted amount, in `currency`. */
  amount: number;
  /** USD per 1 unit of `currency`, rounded to 6 decimal places for display and transport. */
  usdPerUnit: number;
  /** `amount` converted to USD, rounded to cents. */
  usdAmount: number;
  /** The rate's date (FX_RATES_DATE). */
  date: string;
  /** The rate's source (FX_RATES_SOURCE). */
  source: string;
}

/** `Math.round(value * 10**places) / 10**places` — mirrors roundUsd in landed-cost.ts:60-62. */
function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export function convertQuoteAmount(amount: number, currency: QuoteCurrency): FxConversion {
  const rate = usdPerUnit(currency);
  return {
    currency,
    amount,
    usdPerUnit: roundTo(rate, 6),
    usdAmount: roundTo(amount * rate, 2), // unrounded rate, per amendment 1
    date: FX_RATES_DATE,
    source: FX_RATES_SOURCE,
  };
}

export type ConversionSubject = 'goods value' | 'CIF value';

/** The provenance note a converted landed-cost line carries (operator amendment 1, exact). */
export function conversionNote(conversion: FxConversion, subject: ConversionSubject): string {
  return `${subject} converted from ${conversion.currency} ${conversion.amount.toFixed(2)} at 1 ${conversion.currency} = ${conversion.usdPerUnit} USD (${FX_RATES_SOURCE}, ${FX_RATES_DATE}; cross rate derived from the published EUR rates, shown to 6 places; the USD amount uses the unrounded rate)`;
}
