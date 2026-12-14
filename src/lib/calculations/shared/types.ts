/**
 * Shared type definitions for eBatt.ai calculation engines.
 * These interfaces contain NO proprietary IP — safe for client import.
 *
 * Used by:
 * - Frontend calculator components (for API request/response typing)
 * - Server-side calculation engines (for function signatures)
 * - API endpoint route handlers (for validation and response shaping)
 * - PDF report components (for result display)
 */

import type { VoltageWindowVerdict } from "./voltage-window";
import type { ClassResolutionBasis } from "./class-resolution";
import type { SizingProvenance } from "./sizing-provenance";
import type { ChargeVoltageCompensation } from "./temperature-compensation";
import type { IEEE485LithiumSizing } from "./ieee485-lithium-result";

// ============== IEEE 485 TYPES ==============

export interface DutyCyclePeriod {
  periodNumber: number;
  startTime: number;
  endTime: number;
  duration: number;
  loadAtStart: number;
  loadAtEnd: number;
  loadChange: number;
  /**
   * EBATT-437 / ADR-015 (D1): minutes from this period's start to the end of the
   * GOVERNING SECTION `S*`, i.e. `end(S*) − start(P)`; `0` for periods after
   * `S*`. The identifier is retained for compatibility and no longer means
   * "time to the end of the duty cycle".
   *
   * Populated by `calculateCellSizeContributions` from EBATT-437 Sprint 3,
   * which overwrites the placeholder `buildDutyCyclePeriods` emits.
   */
  timeToEnd: number;
  Kt: number;
  cellSizeContribution: number;
  cumulativeCellSize: number;
  activeLoads: string[];
  /**
   * EBATT-419: true when this period's `Kt` was capped by a conservative bound
   * rather than taken from the shipped Annex A table. The bound is the class
   * envelope for VRLA/VLA (the tier that inherited the sub-hour floor's role
   * when EBATT-448 widened the band to 480 minutes) or, since EBATT-455 for
   * lead-acid and EBATT-946 for NiCd, a product's own measured datasheet
   * curve. EBATT-437 / ADR-015: the `Kt` in question is the one resolved
   * WITHIN the governing section `S*`, not at the end of the duty cycle.
   * EBATT-484: ratified by ADR-016 (ruling l.i); no longer provisional.
   * EBATT-986: a datasheet-governed bit no longer sets the result-level
   * `subHourFloorApplied`; it sets `datasheetKtApplied`.
   */
  ktFloorApplied: boolean;
  /**
   * EBATT-445 / ADR-020 (m).3: true when this period's `Kt` was HELD at the
   * table's last measured key rather than interpolated — i.e. the period runs
   * strictly more than `lastTabulatedKeyMinutes(chemistry)` to the end of the
   * governing section `S*`. Unlike `ktFloorApplied` above, no value changed:
   * the flag discloses a hold, not a substitution.
   *
   * OPTIONAL rather than required, on the `voltageWindow` precedent at
   * :81-95: the engine ALWAYS emits this key, and that runtime contract is
   * pinned by an exact 14-key `Object.keys` assertion in
   * `ieee485-characterization.test.ts` (Sprint 2), not by the compiler.
   */
  ktLongEndClampApplied?: boolean;
  /**
   * EBATT-964 Sprint 3: the NiCd temperature derating multiplier for this
   * period's `timeToEnd` (Tt = 1 / published performance factor), present only
   * inside `S*` of a NiCd result below 20 °C. Absent on every other chemistry,
   * at and above 20 °C, and outside the governing section. Optional so the exact
   * 14-key `Object.keys` pin in `ieee485-characterization.test.ts` stays green.
   */
  Tt?: number;
}

export interface LoadStep {
  id: number;
  type: "dc" | "ac";
  power: number;
  current: number;
  startTime: number;
  endTime: number;
  duration: number;
  powerFactor: number;
  inverterEfficiency: number;
  description: string;
}

/**
 * EBATT-724 (MT_DV_S8; OD-39, DV-3, DV-13): the basis on which `requiredCellCapacity`
 * is stated, AS THIS CALCULATION USED IT. Never a requirement of IEEE 485: ADR-016
 * ruling (a) holds unity at 480 minutes to be a product choice, and ruling (j) stays
 * open, so nothing here reconciles this basis with a catalogue battery's own.
 */
export interface CapacityRatingBasis {
  /** The duration, in hours, at which every capacity-factor tier is unity (480 min -> 8). */
  rateHours: number;
  /** The temperature-correction reference, °C (`REFERENCE_CELSIUS`). */
  refTempC: number;
  /**
   * The effective end-of-discharge voltage this calculation ran at, V per cell: the
   * entered value, or the ADR-019 (a)/(a.2) chemistry default when the voltage window
   * was evaluated or a datasheet curve was derived. `null` when neither happened: the
   * engine then applied no end voltage at all.
   */
  endCellVoltage: number | null;
  /**
   * True only when EVERY period of the governing section took its factor from a
   * datasheet curve keyed to `endCellVoltage`. False on the generic table, the class
   * envelope, the sub-hour floor or any mixture. Conservative: a curve consulted but
   * not binding resolves as the table.
   */
  endVoltageAppliedToCapacity: boolean;
}

export interface IEEE485Result {
  uncorrectedCellSize: number;
  temperatureFactor: number;
  designMargin: number;
  agingFactor: number;
  requiredCellCapacity: number;
  cellsInSeries: number;
  /**
   * IEEE 485 §6.2.2 / ADR-017 (i) / ADR-019 (c). `null` when the operator
   * supplied no voltage-window inputs — the default, which reproduces
   * pre-EBATT-441 behaviour exactly.
   *
   * OPTIONAL rather than required (a deliberate deviation from SPEC §4.4, see
   * `docs/plans/EBATT-441-sprint4-implementation-plan.md` §2): the engine
   * ALWAYS emits this key, and that runtime contract is pinned by
   * `ieee485-characterization.test.ts`'s exact 24-key `Object.keys` assertion —
   * not by the compiler. Optionality spares five unrelated test fixtures a
   * mechanical edit; it does not weaken the pin.
   *
   * `cellsInSeries` above is NOT derived from this verdict's rule-3 suggestion:
   * ADR-019 (d) forbids silent correction (SPEC §2.3).
   */
  voltageWindow?: VoltageWindowVerdict | null;
  stringCapacity: number;
  /**
   * KILOWATT-hours. `(ceil(requiredCellCapacity) × systemVoltage) / 1000`,
   * rounded to 1 dp, derived from the same ceiled capacity as
   * `requiredCellCapacity`/`stringCapacity` so the two always agree (#709).
   * Locate the derivation with `search: "#709: energy derives from the CEILED
   * capacity"` (engine-ieee485.ts); prior line cites in this docblock had
   * already decayed.
   *
   * EBATT-434 (#790): the absence of this annotation is the "root enabler"
   * recorded in BACKLOG-ieee485-dcsc-ruling-free-defects-2026-08-17.md. The
   * field is NOT renamed to `energyCapacityKwh` — see that spec's §7.3: the
   * public /api/v1/calculate/ieee485 response returns this result verbatim.
   */
  energyCapacity: number;
  periods: DutyCyclePeriod[];
  worstCasePeriod: number;
  maxCumulativeCellSize: number;
  warnings: string[];
  complianceNotes: string[];
  totalDurationHours: number;
  peakCurrent: number;
  avgCurrent: number;
  peakToAverageRatio: number;
  worstCaseKt: number;
  /**
   * EBATT-437 / ADR-015 presentation contract: the `periodNumber` within the
   * governing section whose signed term is largest, i.e. the period
   * `worstCaseKt` was read from. 0 when no section governs.
   *
   * NOT the same quantity as `worstCasePeriod`, which is `S*` — a COUNT of
   * periods, not a period ordinal (ADR-015 `:713`). The two coincide often
   * enough to be confused and must not share a field: D1 has `S* = 2` while
   * the largest term in that section is period 1's.
   */
  worstCaseKtPeriod: number;
  effectiveEfficiency: number;
  tempMarginAdjustment: number;
  /**
   * EBATT-419: true when at least one period of the governing section had its
   * `Kt` capped by the conservative envelope bound — the tier that inherited
   * the sub-hour floor's role when EBATT-448 widened the band to 480 minutes.
   * When true, `complianceNotes` carries `SUB_HOUR_FLOOR_NOTE` (VRLA) or
   * `VLA_ENVELOPE_NOTE` (VLA). Ratified by ADR-016 (ruling l.i) for the bound.
   *
   * EBATT-986: NARROWED. It is no longer "some bound bit": a period whose `Kt`
   * came from a product's own measured datasheet curve (EBATT-455 lead-acid,
   * EBATT-946 NiCd) does NOT set this flag; that case sets `datasheetKtApplied`
   * instead. The pre-EBATT-986 any-bound rollup is recoverable as
   * `subHourFloorApplied || datasheetKtApplied === true`.
   */
  subHourFloorApplied: boolean;
  /**
   * EBATT-986: true when at least one period of the governing section had its
   * `Kt` capped by a product's own measured datasheet curve (the `datasheet`
   * tier). Present ONLY when true: a result with no datasheet-governed period
   * (table-only or envelope-only) omits the key, so every such result —
   * including the frozen lead-acid corpus — keeps its exact byte shape.
   * Recover the old any-bound rollup with
   * `subHourFloorApplied || datasheetKtApplied === true`.
   */
  datasheetKtApplied?: boolean;
  /**
   * EBATT-445 / ADR-020 (m).3: true when at least one period of the GOVERNING
   * section had its `Kt` held at the table's last measured key. When true,
   * `complianceNotes` carries `LONG_END_CLAMP_NOTE` (Sprint 3).
   *
   * PER RESULT — the rollup sibling of `ktLongEndClampApplied`, exactly as
   * `subHourFloorApplied` at :139 is the rollup of `ktFloorApplied` at :45.
   * Optional for the same reason as `voltageWindow` (:81-95); the 24-key
   * `Object.keys` assertion in `ieee485-characterization.test.ts` is the
   * runtime pin.
   */
  longEndClampApplied?: boolean;
  /**
   * EBATT-454 (P23b3): how the construction class used for this sizing was
   * arrived at. `"no-model"` when no catalogue model was selected (the
   * majority flow) or the selected id was not visible to this tenant;
   * `"inferred"` when the model's family matched a construction-class rule;
   * `"degraded-no-match"` when a model name was present but matched none —
   * the only case that emits `CLASS_DEGRADE_NOTE` on `complianceNotes`.
   *
   * PER RESULT, machine-readable twin of that note, exactly as
   * `subHourFloorApplied` (:139) and `longEndClampApplied` (:151) are for
   * theirs. Optional for the same reason as those two (:147-149); the
   * 25-key `Object.keys` assertion in `ieee485-characterization.test.ts` is
   * the runtime pin that the engine ALWAYS emits it.
   */
  constructionClassBasis?: ClassResolutionBasis;

  /**
   * EBATT-456 (P24): WHICH SOURCE produced the capacity rating factor that sized
   * this battery — the tier that resolved the GOVERNING section's `Kt`, i.e. the
   * `Kt` reported as `worstCaseKt` at `:121`.
   *
   * PER RESULT, and NOT a rollup of "some period took tier X": a duty cycle can
   * mix tiers across periods, and the label names the one that produced the
   * number the customer procures against. The per-tier note channel
   * (`complianceNotes`) continues to disclose every tier that fired.
   *
   * Optional for the same reason as `constructionClassBasis` (:162-165); the
   * 26-key `Object.keys` assertion in `ieee485-characterization.test.ts` is the
   * runtime pin that the engine ALWAYS emits it.
   */
  sizingProvenance?: SizingProvenance;
  /**
   * EBATT-724 (DV-13): the rating basis of `requiredCellCapacity`. Optional for the
   * same reason as `sizingProvenance`: results stored before EBATT-724 lack it and
   * every reader treats absence as "no stated basis". The 27-key `Object.keys`
   * assertion in `ieee485-characterization.test.ts` is the runtime pin that the
   * engine ALWAYS emits it.
   */
  capacityRatingBasis?: CapacityRatingBasis;
  /**
   * EBATT-787 (#829, ADR-019 (b.2)). Float and equalize at the lowest expected
   * electrolyte temperature, and the ADR-019 (c) upper bound there. Reported, never
   * fed back into `cellsInSeries`. Optional for the same reason as
   * `capacityRatingBasis`: stored results predate it. The 28-key `Object.keys`
   * assertion in `ieee485-characterization.test.ts` is the runtime pin that the
   * engine ALWAYS emits it.
   */
  chargeVoltageCompensation?: ChargeVoltageCompensation;
  /** ADR-077 / LFP-1 (EBATT-912): present ONLY on a lithium result; non-lithium results omit it. */
  lithiumSizing?: IEEE485LithiumSizing;
}

// ============== H2 VENTING TYPES ==============

export interface HydrogenVentingInput {
  batteryType: string;
  chargingMethod: string;
  numCells: number;
  /** Rated capacity basis: C₁₀ for lead-acid, C₅ for NiCad (EN 50272-2:2001 cl. 8.2). */
  capacityC10: number;
  /** Accepted for backward compatibility and ignored — the ventilation flow does not depend on it. */
  targetConcentration?: number;
  roomVolume?: number;
  batteryVolume?: number;
  ventilationType?: string;
  heightDifference?: number;
  temperatureDifference?: number;
}

export interface HydrogenVentingResult {
  hydrogenProduction: number;
  ventilationFlow: number;
  apertureAreaStandard: number;
  apertureAreaEnhanced?: number;
  equivalentDiameter: number;
  /** EN 50272-2:2001 cl. 8.7 / Annex B safety distance d, N = 1, nearest mm. */
  safetyDistanceMm: number;
  airChangesPerHour?: number;
  gasEvolutionCurrent: number;
  recommendations: string[];
  complianceNotes: string[];
  warnings: string[];
}

// ============== API TYPES ==============

export type IEEE485BatteryType = "vrla" | "vla" | "lithium" | "nicad";
export type H2VentingBatteryType = "VRLA" | "VLA" | "NiCad";
export type H2ChargingMethod = "Float" | "Boost";

export interface ApiSuccessResponse<T> {
  success: true;
  result: T;
  metadata: {
    standard: string;
    apiVersion: string;
    calculatedAt: string;
    responseTimeMs: number;
    requestId: string;
  };
}

export interface ApiErrorResponse {
  success: false;
  error: {
    type: "validation_error" | "authentication_error" | "rate_limit_exceeded" | "internal_error";
    message: string;
    details?: Record<string, unknown>;
  };
  metadata: {
    apiVersion: string;
    requestId: string;
  };
}
