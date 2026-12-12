/**
 * DC power-system sizing engine contracts (EBATT-303).
 * Shared (client-safe): types the /api/v1/dc-systems/calculate request/response
 * and the recommendation core's catalog/result shapes.
 * The engine itself is server-only — see ../server/dc-system/engine.ts (Sprint 2+).
 * No `server-only` import and no correction-factor VALUES here (spec §2.5
 * values-not-factors rule — this file carries only shapes).
 */

/** One load-profile row. Django Load, models.py L119–126. start/stop are
 *  carried for the P03 builder; the engine reads only the other three. */
export interface DcLoadInput {
  isContinuous: boolean;
  powerWatts: number;
  durationMinutes: number;
  startMinutes?: number;
  stopMinutes?: number;
}

/** Django CalculationInput engineering fields, models.py L109–115.
 *  depthOfDischargePercent is the EFFECTIVE usable fraction (95/85/75
 *  presets) — legacy complement semantics are resolved in the golden
 *  harness, never here (spec §2.3). */
export interface DcSystemCalculationInput {
  nominalBatteryVoltage: number;
  futureGrowthContingencyPercent: number;
  designMarginPercent: number;
  batteryTemperatureDegreesC: number;
  depthOfDischargePercent: number;
  rechargeRatePercent: number;
  loads: DcLoadInput[];
}

/** Django CalculationOutput calculated fields, models.py L212–219, plus
 *  totalEnergyDemandWh (intermediate the wizard displays). */
export interface DcSystemNumericOutputs {
  batteryAgingFactor: number;
  /** NAME COLLISION — this is NOT IEEE 485 §6.4.3's capacity rating factor.
   *  ADR-017 (c.1) rules the DCSC's value has no standard basis: it is a
   *  piecewise-linear curve over four anchors ported from the inherited Django
   *  table (see CAPACITY_RATING_KNOTS in server/dc-system/tables.ts), while
   *  §6.4.3's quantity takes three arguments and is not tabulated generically
   *  in the standard. A shared name is not a shared provenance — do not cite
   *  this field to IEEE 485 on any surface that renders it.
   *  ADR-017 (c.3) via EBATT-465 retired the four-step lookup this comment used
   *  to describe; the (c.1) fence above is untouched by that rework.
   *  Renaming the FIELD is out of scope (20+ files, the persisted D1 payload
   *  in lib/dc-systems/dc-persistence.ts, and column 12 of the immutable
   *  430-row golden corpus); the DISPLAY LABEL is plan item A06's territory. */
  capacityRatingFactor: number;
  batteryTemperatureCorrectionFactor: number;
  totalLoadWatts: number;
  totalEnergyDemandWh: number;
  designEnergyDemandWh: number;
  optimumBatteryCapacityAh: number;
  continuousLoadCurrentA: number;
  optimumChargerContinuousRatingA: number;
}

/** What computeDcSystemDemand returns: the numeric bag plus the disclosure
 *  channel (EBATT-462 Sprint 3). Mirrors IEEE485Result's `warnings: string[]`
 *  (shared/types.ts) — the same shape, a separate engine.
 *  ALWAYS AN ARRAY, never undefined: an absent safety disclosure and an empty
 *  one must not look alike. This is the SAFETY CONTRACT.
 *  Extends rather than modifies DcSystemNumericOutputs (spec §5.0-F): a
 *  `string[]` member inside the numeric bag breaks the compile where
 *  `keyof DcSystemNumericOutputs` indexes a number-only formatter. */
export interface DcSystemDemandResult extends DcSystemNumericOutputs {
  warnings: string[];
  /** ADR-017 (e) / EBATT-466. ALWAYS PRESENT and always `DESIGN_AID_NOTE` — a
   *  STATIC disclosure, unlike `warnings` above, which is conditional on input
   *  (plan D8(a): the two are different mechanisms and must not be merged).
   *  It is a payload field and not only a client constant because the AI tool
   *  and both API routes are machine-readable surfaces that render no React,
   *  and because a client-side constant cannot be asserted browser-free (§8.A). */
  capacityBasisNote: string;
}

/** The DISPLAY boundary — client result/props/snapshot slots. `warnings` is
 *  OPTIONAL here and REQUIRED on the engine return above. Deliberate, and the
 *  reasoning is in spec §5.0-F: at a render boundary an absent array and an
 *  empty one are display-identical, while requiring it would force a
 *  `warnings: []` line into six unrelated fixtures for no assertion gained.
 *  The honest cost, stated rather than hidden: the type system no longer forces
 *  a client slot to carry the array, so a refactor could drop it between the
 *  route and the panel and still compile. Two things cover that gap — the
 *  engine-side required contract (dc-system-characterization.test.ts case 10)
 *  and spec §8.A probe A, which asserts the field is present in the REAL HTTP
 *  response over the Workers preview, where a client-side cast cannot lie. */
/** `capacityBasisNote` is OPTIONAL here for the same reason and required on the
 *  engine return above (EBATT-466). Client surfaces do not depend on it: they
 *  import `DESIGN_AID_NOTE` by symbol, so the label renders even from a snapshot
 *  saved before EBATT-466 landed. */
export type DcSystemDisplayOutputs = DcSystemNumericOutputs & {
  warnings?: string[];
  capacityBasisNote?: string;
};

/** What the recommendation core filters on (derived from the numeric core). */
export interface DcSystemRequirement {
  nominalBatteryVoltage: number;
  optimumBatteryCapacityAh: number;
  optimumChargerContinuousRatingA: number;
}

/** One catalog row as the ENGINE consumes it. Django System, models.py
 *  L22–46. The caller (P02 route / P05 tool) maps DB rows to this shape,
 *  including parsing origin_lat_lng "1.342051, 103.942513" into numbers —
 *  the engine takes no strings-to-parse and no D1 handle. */
export interface DcCatalogSystemInput {
  id: number;
  batteryVoltage: number;
  chargerAmps: number;
  batteryCapacityAmpHours: number;
  chargerEnclosureHeightMm: number;
  chargerEnclosureWidthMm: number;
  chargerEnclosureDepthMm: number;
  chargerEnclosureDescription: string;
  batteryEnclosureHeightMm: number;
  batteryEnclosureWidthMm: number;
  batteryEnclosureDepthMm: number;
  batteryEnclosureDescription: string;
  chargerInputSupply: number;
  chargerInputMcbPolesCount: number;
  chargerInputMcbPolesRating: number;
  vendorDescription: string;
  countryOfOrigin: string;
  originLatitudeDeg: number;
  originLongitudeDeg: number;
  totalPrice: number;
  currencyType: string;
}

export interface DcRecommendOptions {
  landedCostCurrency: string;
  /** Absent → deliveryCostFactor 1.0 for every candidate and
   *  result.deliveryEstimated = false (explicit no-estimate state,
   *  plan P03 assumption — never a silent default band). */
  delivery?: { latitudeDeg: number; longitudeDeg: number };
}

/** Django RecommendedSystem, models.py L132–174: catalog row + evaluation. */
export interface DcRecommendedSystem {
  system: DcCatalogSystemInput;
  surplusChargingCapacity: number;
  surplusBatteryCapacity: number;
  typicalHeatLoadW: number;
  footprintSqMm: number;
  genericSystemId: string;
  landedCostCurrencyConversion: number;
  deliveryCostFactor: number;
  estimatedLandedCost: number;
  landedCostCurrency: string;
}

/** Most options recommendDcSystems returns (EBATT-678 §4.1: "up to 5"). A count
 *  cap, not a sizing value, so it may live in this shapes-only module. */
export const DC_MAX_RECOMMEND_OPTIONS = 5;

export interface DcRecommendationResult {
  cheapest: DcRecommendedSystem | null;
  smallest: DcRecommendedSystem | null;
  /** Up to DC_MAX_RECOMMEND_OPTIONS feasible systems, by estimatedLandedCost
   *  then system.id. options[0] is cheapest when any exist (EBATT-678). */
  options: DcRecommendedSystem[];
  candidateCount: number;
  deliveryEstimated: boolean;
}
