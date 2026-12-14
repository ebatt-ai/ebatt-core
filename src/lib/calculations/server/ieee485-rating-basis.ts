/**
 * EBATT-724 (MT_DV_S8; OD-39, DV-3, DV-13): derives `IEEE485Result.capacityRatingBasis`.
 * Reads only constants the arithmetic already uses and values the engine computed; it
 * changes no number. States the basis THIS calculation used (ADR-016 rulings (a), (j)).
 * EBATT-782 (#714): it also builds the Kt provenance note from the same governing-tier array.
 *
 * Never import or name the datasheet or class-envelope table modules here: two static
 * inertness guards fail on any other file under src/lib/ that names them. The curve's
 * voltage arrives from the engine as a plain number.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { CapacityRatingBasis, IEEE485BatteryType } from "../shared/types";
import type { KtTier } from "../shared/sizing-provenance";
import {
  IEEE485_KT_PROVENANCE_PREFIX,
  IEEE485_KT_SOURCE_DATASHEET,
  IEEE485_KT_SOURCE_ENVELOPE,
  IEEE485_KT_SOURCE_MIXED_SUFFIX,
  IEEE485_KT_SOURCE_TABLE,
} from "../shared/constants-public";
import { CAPACITY_RATING_FACTORS } from "./tables/kt-factors";
import { REFERENCE_CELSIUS } from "./tables/temperature-correction-table";
import { NICAD_RATING_BASIS_TEMP_C } from "../shared/nicad-method";

const MINUTES_PER_HOUR = 60;

/** `resolveKtAt`'s tier order: the product's own curve, then the envelope, then the table. */
const KT_SOURCE_ORDER: readonly KtTier[] = ["datasheet", "envelope", "table"];

const KT_SOURCE_PHRASE: Readonly<Record<KtTier, string>> = {
  datasheet: IEEE485_KT_SOURCE_DATASHEET,
  envelope: IEEE485_KT_SOURCE_ENVELOPE,
  table: IEEE485_KT_SOURCE_TABLE,
};

export interface RatingBasisInputs {
  batteryType: IEEE485BatteryType;
  /** `voltageWindow.inputs.endOfDischargeVoltage` when the window was evaluated, else null. */
  designEndVoltage: number | null;
  /** The datasheet curve's own `endVoltageVpc` when one was passed in, else null. */
  curveEndVoltage: number | null;
  /** `sourceAt(p)` for every period of the governing section, in order. */
  governingTiers: readonly KtTier[];
  /** The governing curve's own anchor in minutes; null/omitted when no curve governed. */
  curveAnchorMinutes?: number | null;
}

/**
 * The generic table's LAST key: `interpolateFromTable` holds every longer duration
 * there, and its factor is unity, so the required Ah is the capacity at this duration.
 * The unity anchor is pinned by the rating-basis test's anchor case (every chemistry's
 * last key carries factor exactly 1, matching the datasheet and envelope anchors), not
 * by a runtime throw — a source edit that loses it fails that test instead.
 */
export function ratingAnchorMinutes(batteryType: IEEE485BatteryType): number {
  return Math.max(
    ...Object.keys(CAPACITY_RATING_FACTORS[batteryType]).map(Number),
  );
}

/** The rating basis of `requiredCellCapacity`, from the inputs the engine already holds. */
export function deriveCapacityRatingBasis(
  i: RatingBasisInputs,
): CapacityRatingBasis {
  const endCellVoltage = i.designEndVoltage ?? i.curveEndVoltage;
  const everyPeriodOnTheCurve =
    i.governingTiers.length > 0 &&
    i.governingTiers.every((tier) => tier === "datasheet");
  // EBATT-946 S3: only a curve that governs EVERY period states its own anchor
  // (300 for NiCd C5, 480 for lead-acid). A mixed or table/envelope section keeps
  // the generic table's last key.
  const anchorMinutes =
    everyPeriodOnTheCurve && i.curveAnchorMinutes != null
      ? i.curveAnchorMinutes
      : ratingAnchorMinutes(i.batteryType);
  return {
    rateHours: anchorMinutes / MINUTES_PER_HOUR,
    // EBATT-964 Sprint 5 / spec §4.9: the NiCd catalogue is printed at 20 °C
    // (the shipped C5 capacity), not at the lead-acid 25 °C reference.
    refTempC:
      i.batteryType === "nicad" ? NICAD_RATING_BASIS_TEMP_C : REFERENCE_CELSIUS,
    endCellVoltage,
    endVoltageAppliedToCapacity:
      endCellVoltage !== null &&
      i.curveEndVoltage === endCellVoltage &&
      everyPeriodOnTheCurve,
  };
}

/** "a", "a and b", "a, b and c". */
function joinPhrases(phrases: readonly string[]): string {
  if (phrases.length <= 1) return phrases.join("");
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

/**
 * EBATT-782 (#714, ruling F; ADR-016 (j.ii)): the Kt provenance note for an in-scope
 * chemistry. Names every tier in `governingTiers` once, in tier order, and no other.
 * An empty list (no section governs) names the table: the same fallback
 * `resolveSizingProvenance` is given in `calculateIEEE485BatterySize`, so the note and
 * the "Rating-factor source" label cannot disagree.
 */
export function ktProvenanceNote(
  chemistryName: string,
  governingTiers: readonly KtTier[],
): string {
  const used = KT_SOURCE_ORDER.filter((tier) => governingTiers.includes(tier));
  const tiers: readonly KtTier[] = used.length > 0 ? used : ["table"];
  const sources = joinPhrases(tiers.map((tier) => KT_SOURCE_PHRASE[tier]));
  const scope = tiers.length > 1 ? IEEE485_KT_SOURCE_MIXED_SUFFIX : "";
  return `${IEEE485_KT_PROVENANCE_PREFIX}; values from ${sources}${scope} (${chemistryName}).`;
}
