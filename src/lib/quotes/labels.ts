/**
 * Pinned display vocabulary for generic quotes (EBATT-666 Sprint 2; DS-COMPONENTS PRD v2 §1,
 * ADR-048). One declaration per string so a label can only render from the stored state that
 * produced it (quality-gates "Claim ↔ Effect"): `INDICATIVE_ENVELOPE_LABEL` only from a stored
 * RFQ envelope, `VENDOR_CONFIRMED_LABEL` only from `quote_lines.confirmation = 'confirmed'` and
 * `FIRM_PRICE_LABEL` only from read-time firmness.
 */
import type { FirmnessReason } from "./quote-types";

/** Pinned vocabulary (DS-COMPONENTS PRD v2 §1; ADR-048). One declaration each. */
export const INDICATIVE_ENVELOPE_LABEL = "Indicative (envelope)";
export const VENDOR_CONFIRMED_LABEL = "Vendor confirmed";
export const FIRM_PRICE_LABEL = "Firm price";
export const INDICATIVE_PRICE_LABEL = "Indicative";

/** Copy for the stable tokens computeFirmness returns; describes stored state only. */
export const FIRMNESS_REASON_LABELS: Readonly<Record<FirmnessReason, string>> = {
  tax_unresolved: "Tax is not resolved",
  line_unconfirmed: "Not every line is vendor confirmed",
  engine_check_failed: "A line failed its engineering check",
  valid_until_missing: "No validity date",
  valid_until_passed: "The validity date has passed",
};
