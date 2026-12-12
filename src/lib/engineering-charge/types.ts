/**
 * Engineering-charge vocabularies and the D1 row shapes (EBATT-894, programme
 * engineering-charge-2026-12). A branded site's vendor charges for, or waives, the design behind
 * a firm price. eBatt is not a party: nothing here records a payment, a fee or a commission
 * (OD-5, ADR-053 rule 4). Migration 0126 stores the vocabularies with no CHECK (0081 house rule).
 */

/** Lifecycle (plan §6). The last four are terminal. */
export const ENGINEERING_CHARGE_STATUSES = [
  "requested", "offered", "waived", "accepted", "received",
  "delivered", "declined", "withdrawn", "vendor_closed",
] as const;
export type EngineeringChargeStatus = (typeof ENGINEERING_CHARGE_STATUSES)[number];

export const TERMINAL_CHARGE_STATUSES: readonly EngineeringChargeStatus[] = [
  "delivered", "declined", "withdrawn", "vendor_closed",
];

/** The statuses idx_engineering_charges_open covers: at most one such charge per RFQ and vendor. */
export const OPEN_CHARGE_STATUSES: readonly EngineeringChargeStatus[] = [
  "requested", "offered", "accepted", "received", "waived",
];

/** One action per row of the plan §6 table. */
export const ENGINEERING_CHARGE_ACTIONS = [
  "request", "offer", "waive", "accept", "decline", "withdraw", "receive", "deliver", "close",
] as const;
export type EngineeringChargeAction = (typeof ENGINEERING_CHARGE_ACTIONS)[number];

/** engineering_charge_events.event: every action, plus `credited` (NR_S4, on delivery). */
export const ENGINEERING_CHARGE_EVENTS = [...ENGINEERING_CHARGE_ACTIONS, "credited"] as const;
export type EngineeringChargeEvent = (typeof ENGINEERING_CHARGE_EVENTS)[number];

export const CHARGE_SIDES = ["buyer", "vendor"] as const;
export type ChargeSide = (typeof CHARGE_SIDES)[number];

/** The owner's four waiver factors, plus "other". Vendor-only: never in a buyer view (R11). */
export const WAIVER_BASES = [
  "relationship", "project_size", "design_complexity", "design_effort", "other",
] as const;
export type WaiverBasis = (typeof WAIVER_BASES)[number];

/** Roles of the vendor organisation that may offer, waive and edit its default (plan §8). */
export const ENGINEERING_CHARGE_WRITE_ROLES = ["owner", "admin"] as const;
export type EngineeringChargeWriteRole = (typeof ENGINEERING_CHARGE_WRITE_ROLES)[number];

/** True only for the two roles above; a null role (no membership) is never a writer. */
export function isEngineeringChargeWriter(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/** engineering_charge_events.notice_status; NULL until NR_S5 schedules a notice. */
export const NOTICE_STATUSES = ["sent", "skipped", "failed"] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

/** The quote-line bound (quote-schemas.ts:18), so any receipt fits one credit line. Not a price. */
export const ENGINEERING_CHARGE_MAX_MINOR = 100_000_000;
/** Bound on each free-text column: buyer note, vendor terms, waiver note, closed note. */
export const ENGINEERING_CHARGE_TEXT_MAX = 1000;

/**
 * The only money parser (A5): never parse an amount through floating point. Integer major digits
 * 1–7 and at most two decimals; anything else is null. A null result shows the existing
 * `CHARGE_ERRORS.body` message and sends nothing. `"1234.56"` → 123456.
 */
export function parseMajorToMinor(text: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (m === null) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** The D1 row, snake_case exactly as migration 0126 stores it. */
export interface EngineeringChargeRow {
  id: string;
  rfq_id: string;
  site_id: string;
  vendor_org_id: string;
  buyer_org_id: string;
  buyer_user_id: string;
  status: EngineeringChargeStatus;
  buyer_note: string | null;
  amount_minor: number | null;
  currency: string | null;
  vendor_terms: string | null;
  waiver_basis: WaiverBasis | null;
  waiver_note: string | null;
  accepted_amount_minor: number | null;
  accepted_currency: string | null;
  accepted_wording_version: string | null;
  accepted_at: string | null;
  buyer_contact_email: string | null;
  contact_consent_version: string | null;
  received_amount_minor: number | null;
  received_currency: string | null;
  received_at: string | null;
  delivered_quote_id: string | null;
  credited_amount_minor: number | null;
  credited_currency: string | null;
  closed_note: string | null;
  created_at: string;
  updated_at: string;
}

/** One engineering_charge_events row as the history reads select it. */
export interface EngineeringChargeEventRow {
  event: EngineeringChargeEvent;
  actor_side: ChargeSide;
  actor_user_id: string;
  amount_minor: number | null;
  currency: string | null;
  at: string;
}
