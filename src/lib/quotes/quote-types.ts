// Generic quote vocabularies and records (EBATT-664, MT_P1A_S3R; ADR-048, ADR-052). Single
// declaration: generated/types.ts re-exports these and the Sprint 2 parity test pins them to
// schema/definitions.json (#646). The stored vocabularies are plain `as const` tuples; no behaviour.

/** Generic quote lifecycle (ADR-048 rule 1). S3 writes only "draft". */
export const GENERIC_QUOTE_STATUSES = [
  "draft", "issued", "accepted", "superseded", "withdrawn", "expired",
] as const;
export type GenericQuoteStatus = (typeof GENERIC_QUOTE_STATUSES)[number];
/** ADR-048 rule 2. */
export const QUOTE_LINE_KINDS = [
  "product", "service", "freight", "allowance", "rebate",
] as const;
export type QuoteLineKind = (typeof QUOTE_LINE_KINDS)[number];
/** Written only by POST /api/v1/quotes/{id}/lines/{n}/confirm. */
export const QUOTE_LINE_CONFIRMATIONS = ["indicative", "confirmed"] as const;
export type QuoteLineConfirmation = (typeof QUOTE_LINE_CONFIRMATIONS)[number];
/** 02 I13. */
export const FIRMNESS_VALUES = ["firm", "indicative"] as const;
export type Firmness = (typeof FIRMNESS_VALUES)[number];
/** Engine-written only; NULL throughout EBATT-664. */
export const ENGINE_CHECKS = ["pass", "warn", "fail"] as const;
export type EngineCheck = (typeof ENGINE_CHECKS)[number];
/** Membership roles that may create or confirm. A viewer reads only. */
export const QUOTE_WRITE_ROLES = ["owner", "admin", "member"] as const;
export type QuoteWriteRole = (typeof QUOTE_WRITE_ROLES)[number];

/** One date-versioned market row (`migrations/0088_generic-quotes-markets.sql`). */
export interface Market {
  marketId: string;
  currency: string;
  taxName: string;
  taxRateBp: number;
  displayTaxInclusive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  /** The page the rate was read from (provenance, CLAUDE.md "provenance-labelled lookup tables"). */
  sourceUrl: string;
}

export interface Quote {
  id: string;
  sellerOrgId: string;
  buyerOrgId: string | null;
  rfqId: string | null;
  projectId: string | null;
  version: number;
  status: GenericQuoteStatus;
  firmness: Firmness;
  validUntil: string | null;
  currency: string;
  marketId: string;
  taxName: string;
  taxRateBp: number;
  taxResolved: boolean;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  importerOfRecord: string | null;
  discloseSupplier: boolean;
  fxSnapshot: Record<string, unknown> | null;
  issuedAt: string | null;
}

export interface QuoteLine {
  id: string;
  quoteId: string;
  lineNo: number;
  kind: QuoteLineKind;
  description: string;
  brand: string | null;
  model: string | null;
  supplierOrgId: string | null;
  sourcedFromLineId: string | null;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  costMinor: number | null;
  taxRateBp: number;
  taxable: boolean;
  warrantyHolderOrgId: string | null;
  leadTimeDays: number | null;
  confirmation: QuoteLineConfirmation;
  confirmedAt: string | null;
  engineCheck: EngineCheck | null;
  engineRef: string | null;
  snapshot: Record<string, unknown>;
}
export type FirmnessReason =
  | "line_unconfirmed"
  | "engine_check_failed"
  | "valid_until_missing"
  | "valid_until_passed"
  | "tax_unresolved";
export interface QuoteView extends Quote {
  viewer: "seller" | "buyer";
  /** The buyer's stored public identity, or null on a legacy/non-RFQ quote (EBATT-866). */
  buyerName: string | null;
  buyerCompany: string | null;
  firmnessReasons: FirmnessReason[];
  lines: QuoteLine[];
  /** Empty unless the RFQ is an equipment_rack RFQ whose stored source parses. Derived, never stored. */
  lineHistory: QuoteLineHistory[];
}

/** One stored state a buyer may see for a quote line (EBATT-666). `label` is a pinned constant. */
export interface QuoteLineHistoryEntry {
  state: "envelope" | "confirmed";
  label: string;
  /** confirmed_at on a confirmed entry; null on an envelope entry. */
  at: string | null;
  modelNumber: string | null;
  ruHeight: number | null;
  widthMm: number | null;
  depthMm: number | null;
  weightKg: number | null;
  /** Integer minor units (ADR-052). Null on the Phase 1A envelope. */
  unitPriceMinor: number | null;
  currency: string | null;
}

export interface QuoteLineHistory {
  lineNo: number;
  entries: QuoteLineHistoryEntry[];
}
