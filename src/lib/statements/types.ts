/** A statement line is either a generic `q_` quote or a legacy quote request. */
export const STATEMENT_QUOTE_KINDS = ["generic", "legacy"] as const;
export type StatementQuoteKind = (typeof STATEMENT_QUOTE_KINDS)[number];

/** The only two answers a vendor may give. */
export const STATEMENT_VERDICTS = ["confirmed", "challenged"] as const;
export type StatementVerdict = (typeof STATEMENT_VERDICTS)[number];

/** The fee on every statement line, in integer minor units (PRD §3 R3, rulings N3/N4). */
export const STATEMENT_FEE_MINOR = 0 as const;

/** The maximum length of a challenge reason, matching the verbatim copy of PRD §5.5. */
export const STATEMENT_REASON_MAX_CHARS = 1000;

/** Who the statement belongs to: an organisation, or a manufacturer with no organisation. */
export type StatementVendorKind = "org" | "manufacturer";

export interface StatementVendor {
  kind: StatementVendorKind;
  /** organisations.id, or manufacturers.id as text when `kind` is "manufacturer". */
  ref: string;
  /** organisations.id when known; null for a manufacturer with no organisation. */
  orgId: string | null;
}

/** The stored verdict, as the vendor sees it. */
export interface StatementLineVerdictView {
  verdict: StatementVerdict;
  reason: string | null;
  decidedAt: string;
}

/** One line of a vendor's statement for one period. */
export interface StatementLine {
  quoteKind: StatementQuoteKind;
  /** quotes.id (`q_…`) or quote_requests.id. */
  quoteRef: string;
  vendor: StatementVendor;
  /** UTC ISO-8601, normalised from `quotes.updated_at` or `quote_responses.reviewed_at`. */
  acceptedAt: string;
  /** UTC calendar month, `YYYY-MM`. */
  period: string;
  currency: string;
  /** Integer minor units, or null when a legacy value was never recorded. Never 0 for unknown. */
  orderValueMinor: number | null;
  /** Always `STATEMENT_FEE_MINOR` (0). */
  feeMinor: number;
  hasLetter: boolean;
  verdict: StatementLineVerdictView | null;
}

/** The statement ledger's three signed entry kinds (NR_S6; owner, 5 Dec 2026). */
export const STATEMENT_ENTRY_KINDS = ["order", "charge_received", "charge_credited"] as const;
export type StatementEntryKind = (typeof STATEMENT_ENTRY_KINDS)[number];

interface StatementEntryBase {
  /** UTC ISO-8601: quote acceptance, the receipt, or the order's acceptance for a credit. */
  at: string;
  period: string;
  currency: string;
  /** Signed integer minor units; a legacy order that was never valued is null, never 0. */
  amountMinor: number | null;
  feeMinor: number;
}

/** An order a buyer accepted; amountMinor is the value BEFORE the engineering-charge credit. */
export interface StatementOrderEntry extends StatementEntryBase {
  kind: "order";
  quoteKind: StatementQuoteKind;
  quoteRef: string;
  /** The same stored answer as lines[].verdict; a charge entry never has one. */
  verdict: StatementLineVerdictView | null;
}

/** A charge the vendor recorded as received: amountMinor is positive. */
export interface StatementReceivedEntry extends StatementEntryBase {
  kind: "charge_received";
  chargeId: string;
  amountMinor: number;
}

/** The credit NR_S4 recorded on an accepted order: amountMinor is negative. */
export interface StatementCreditedEntry extends StatementEntryBase {
  kind: "charge_credited";
  chargeId: string;
  quoteRef: string;
  amountMinor: number;
}

export type StatementChargeEntry = StatementReceivedEntry | StatementCreditedEntry;
export type StatementEntry = StatementOrderEntry | StatementChargeEntry;

/** One net total per currency in the ledger; currencies are never added together. */
export interface StatementCurrencyTotal {
  currency: string;
  netMinor: number;
}
