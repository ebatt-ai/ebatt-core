/**
 * LFP-1 standby sizing types — client-safe (ADR-077).
 * The method is server-only under src/lib/calculations/server/lithium/.
 * This file has no imports, no I/O and no calculation code.
 */

/** Both versions this build can read from a stored or returned result. */
export const LFP_METHOD_VERSIONS = ["LFP-1", "LFP-2"] as const;
export type LfpMethodVersion = (typeof LFP_METHOD_VERSIONS)[number];

/** The version the engine writes for a NEW result (ADR-077 amendment, 2026-12-09). */
export const LFP_METHOD_VERSION: LfpMethodVersion = "LFP-2";

export function isLfpMethodVersion(value: unknown): value is LfpMethodVersion {
  return value === "LFP-1" || value === "LFP-2";
}

/** A loose projection (`{ methodVersion?: string }`) narrows here; never mislabels a known block. */
export function lfpMethodVersionOf(value: string | null | undefined): LfpMethodVersion {
  return isLfpMethodVersion(value) ? value : LFP_METHOD_VERSION;
}

/** ADR-077 amendment rule 1: one entered continuous rating at a temperature (°C, C). */
export interface LithiumTemperatureRating {
  temperatureC: number;
  continuousC: number;
}

/** Rule 5: the only sized chemistry; "LiFePO4" is accepted as an alias and normalised to "LFP". */
export type LithiumCellChemistry = "LFP";

/** ADR-077 fixed low-charge defaults (not per-request inputs). */
export const LFP_LOW_CHARGE_THRESHOLD = 0.3;
export const LFP_LOW_CHARGE_WARNING_LEVEL_C = 0.2;

/** ADR-077: every factor says whether the operator supplied it. */
export type LithiumFactorSource = "default" | "entered";

export interface LithiumFactor<T = number> {
  value: T;
  source: LithiumFactorSource;
}

/** One duty-cycle step. Times are minutes; amperes are DC bus current. */
export interface LithiumLoadStep {
  startTime: number;
  endTime: number;
  amperes: number;
}

/** An entered short-time rating, e.g. 2 C for 15 s. */
export interface LithiumShortTimeTier {
  cRating: number;
  durationSeconds: number;
}

export interface LithiumSizingFactors {
  designMargin: LithiumFactor;
  usableFraction: LithiumFactor;
  /** null = no cold figure entered; the 20 °C rule resolves it to 1.00. */
  coldCapacityFraction: LithiumFactor<number | null>;
  endOfLifeFraction: LithiumFactor;
  continuousC: LithiumFactor;
  shortTimeTiers: LithiumFactor<readonly LithiumShortTimeTier[]>;
  /** null = the selected tier's own duration (NO SOURCE). */
  recoverySeconds: LithiumFactor<number | null>;
  /** null = warning only, no low-charge rating entered. */
  lowChargeContinuousC: LithiumFactor<number | null>;
  rackAh: LithiumFactor;
  /** Rule 4: always present from Sprint 4. */
  startingCharge?: LithiumFactor;
  /** Rule 3: present when entered (Sprint 4); always present in Sprint 6. */
  maxDischargeTemperature?: LithiumFactor;
  /** Rule 5: present when declared (Sprint 5); always present in Sprint 6. */
  cellChemistry?: LithiumFactor<LithiumCellChemistry>;
  /** Rule 1: the entered table, only when one was entered. */
  currentRatingByTemperature?: LithiumFactor<readonly LithiumTemperatureRating[] | null>;
  /** Rule 1: the row temperature applied; only with a table. */
  currentRatingAppliedAtC?: LithiumFactor<number | null>;
}

export interface LithiumSizingInput {
  steps: readonly LithiumLoadStep[];
  /**
   * The current-check step list (ADR-077 ruling 4). Same boundaries and
   * length as `steps`; amperes converted at minOperatingVoltage less the
   * cable drop. Absent = `steps` (the 15 shipped cases).
   */
  currentSteps?: readonly LithiumLoadStep[];
  cellsInSeries: number;
  systemVoltage: number;
  temperatureC: number;
  factors: LithiumSizingFactors;
  currentRatingByTemperature?: readonly LithiumTemperatureRating[] | null;
  /** Rule 4: fraction in (0, 1]; absent = 100 %. */
  startingCharge?: number;
  /** Rule 3: °C; absent = 55 in LFP-2 (Sprint 6 enforces and discloses the default). */
  maxDischargeTemperature?: number;
  /** Rule 5: the raw declared chemistry; the engine normalises or refuses it. */
  cellChemistry?: string;
}

/** The request-level lithium options; the engine's optional 11th argument (ADR-077). */
export interface LithiumSizingQuery {
  cellsInSeries?: number;
  usableFraction?: number;
  /** null or absent = no cold figure entered; the 20 °C rule resolves it. */
  coldCapacityFraction?: number | null;
  endOfLifeFraction?: number;
  continuousC?: number;
  shortTimeTiers?: readonly LithiumShortTimeTier[] | null;
  /** null or absent = the selected tier's own duration (NO SOURCE). */
  recoverySeconds?: number | null;
  /** null or absent = warning only, no low-charge rating entered. */
  lowChargeContinuousC?: number | null;
  rackAh?: number;
  minDischargeTemperature?: number;
  manufacturer?: string | null;
  model?: string | null;
  datasheetRevision?: string | null;
  /** "default" when the request omitted designMargin; "entered" when it sent one. */
  designMarginSource?: LithiumFactorSource;
  currentRatingByTemperature?: readonly LithiumTemperatureRating[] | null;
  /** Rule 4: fraction in (0, 1]; absent = 100 %. */
  startingCharge?: number;
  /** Rule 3: °C; absent = 55 in LFP-2 (Sprint 6 enforces and discloses the default). */
  maxDischargeTemperature?: number;
  /** Rule 5: the raw declared chemistry; the engine normalises or refuses it. */
  cellChemistry?: string;
  /** EBATT-942: bus float voltage in V; absent = the float check is not checked. */
  floatVoltage?: number;
  /** EBATT-942: manufacturer's maximum charge voltage per cell, V/cell. */
  cellChargeMaxV?: number;
  /** EBATT-942: manufacturer's discharge cut-off per cell, V/cell. */
  cellCutoffV?: number;
  /** EBATT-942: bottom of the float window, V/cell; enter with cellFloatMaxV. */
  cellFloatMinV?: number;
  /** EBATT-942: top of the float window, V/cell; enter with cellFloatMinV. */
  cellFloatMaxV?: number;
  /** EBATT-945: recharge time in hours; absent = the recharge is not sized. */
  rechargeTimeHours?: number;
  /** EBATT-945: charge current limit per module (rack), A; absent = not entered. */
  chargeCurrentLimitA?: number;
  /** EBATT-945: minimum charge temperature, °C; enter with chargeTemperatureMaxC. */
  chargeTemperatureMinC?: number;
  /** EBATT-945: maximum charge temperature, °C; enter with chargeTemperatureMinC. */
  chargeTemperatureMaxC?: number;
  /** EBATT-945: Ah returned per Ah removed, 1-2; absent = 1 and the result says so. */
  chargeEfficiencyFactor?: number;
}

/** EBATT-942: the three advisory cell-count checks. */
export type LfpStringCheckId = "float" | "charge-max" | "cutoff";

/**
 * `ok` — inside the entered bound(s); `high` — the actual V/cell is above an
 * entered upper bound; `low` — below an entered lower bound; `not-checked` —
 * at least one input the check needs was not entered.
 */
export type LfpStringCheckStatus = "ok" | "high" | "low" | "not-checked";

export interface LfpStringCheck {
  id: LfpStringCheckId;
  status: LfpStringCheckStatus;
  /** The entered bus voltage in V (whole string, not per cell); null when not entered. */
  busVoltageV: number | null;
  /** The entered lower per-cell bound (float minimum or cut-off); null when not entered. */
  minVpc: number | null;
  /** The entered upper per-cell bound (float maximum or charge maximum); null when not entered. */
  maxVpc: number | null;
  /** busVoltageV / cellsInSeries, rounded to 3 decimals; null when not checked. */
  actualVpc: number | null;
  /** One sentence the calculator, report and card print verbatim. */
  message: string;
}

/** The feasible cell-count range from the entered limits. */
export interface LfpStringOptions {
  minCells: number;
  maxCells: number;
}

export interface LfpStringDesign {
  /** The count the result was sized with; never re-derived by this module. */
  cellsInSeries: number;
  /** null when no limit was entered, or when no count fits every entered limit. */
  options: LfpStringOptions | null;
  /** clamp(cellsInSeries, options), or null; advisory, never applied. */
  recommendedCells: number | null;
  /** Exactly three, in order: float, charge-max, cutoff. */
  checks: readonly LfpStringCheck[];
  warnings: readonly string[];
}

export interface LithiumAmpereHourCheck {
  removedAh: number;
  designMargin: number;
  usableFraction: number;
  coldFraction: number;
  endOfLifeFraction: number;
  ratedAh: number;
}

/** One distinct step current's whole-run current check (spec §2.3). */
export interface LithiumCurrentRun {
  amperes: number;
  runSeconds: number;
  /** null when the continuous rating applies. */
  tierDurationSeconds: number | null;
  ratingC: number;
  ratedAh: number;
}

export interface LithiumCurrentCheck {
  runs: readonly LithiumCurrentRun[];
  governingRun: LithiumCurrentRun | null;
  ratedAh: number;
}

/** The low-charge warning and the optional low-charge rating (spec §2.1(3)). */
export interface LithiumLowChargeResult {
  ratingC: number | null;
  warning: string | null;
  candidateAh: number | null;
  governingStepIndex: number | null;
}

/** One duty-cycle step on the FINAL rated capacity (spec §4.1). */
export interface LithiumStepResult {
  startTime: number;
  endTime: number;
  amperes: number;
  durationMinutes: number;
  ahRemoved: number;
  cumulativeAhRemoved: number;
  /** On the FINAL rated capacity and the end-of-life/cold basis. */
  stateOfCharge: number;
}

export interface LithiumRackResult {
  rackAh: number;
  racksRequired: number;
  racksInstalled: number;
  cRateOnRequiredRacks: number;
}

export type LithiumGoverningCheck = "ampere-hours" | "current" | "low-charge";

export interface LithiumWorkingLines {
  ampereHours: string;
  current: string;
  lowCharge: string | null;
  sizedBy: string;
}

export interface LithiumSizingResult {
  methodVersion: LfpMethodVersion;
  cellsInSeries: number;
  systemVoltage: number;
  totalAhRemoved: number;
  /** Cold is normalised to the applied fraction; its source stays default|entered. */
  factors: LithiumSizingFactors;
  ampereHours: LithiumAmpereHourCheck;
  current: LithiumCurrentCheck;
  lowCharge: LithiumLowChargeResult;
  racks: LithiumRackResult;
  governedBy: LithiumGoverningCheck;
  ratedAh: number;
  ratedAhOneDecimal: number;
  headlineAh: number;
  steps: readonly LithiumStepResult[];
  warnings: readonly string[];
  /** Cold and/or default-current-rating disclosure below 20 °C; null when neither applies. */
  provisional: string | null;
  working: LithiumWorkingLines;
}

export class LithiumSizingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LithiumSizingInputError";
  }
}

/** EBATT-945: the recharge block's own state. */
export type LithiumRechargeStatus = "sized" | "not-sized" | "refused";

/** EBATT-945: allowed / blocked at the design temperature / no window entered. */
export type LithiumChargeTemperatureStatus = "allowed" | "blocked" | "not-checked";

export interface LithiumChargeTemperature {
  /** The entered minimum, or null when the window was not entered. */
  minC: number | null;
  /** The entered maximum, or null when the window was not entered. */
  maxC: number | null;
  status: LithiumChargeTemperatureStatus;
  /** One sentence the calculator, report and card print verbatim. */
  message: string;
}

/**
 * EBATT-945: lithium recharge sizing. Advisory to the battery sizing: it never
 * changes rated Ah. `sized` carries a charger current; `not-sized` (no recharge
 * time) and `refused` (the limit cannot meet the time) carry null.
 */
export interface LithiumRechargeResult {
  /** Duty-cycle ampere-hours removed; the factor applies to the recharge current, not to this figure. */
  ahToRestore: number;
  /** The duty-cycle current at the end of the last step, A. */
  continuousLoadA: number;
  /** The entered recharge time in hours; null when none was entered. */
  rechargeTimeHours: number | null;
  /** ahToRestore / rechargeTimeHours; null when not sized or refused. */
  requiredRechargeCurrentA: number | null;
  /** The entered per-module limit, A; null when none was entered. */
  chargeCurrentLimitPerModuleA: number | null;
  /** The per-module limit x racksInstalled, A; null when none was entered. */
  chargeCurrentLimitTotalA: number | null;
  /** continuousLoadA + requiredRechargeCurrentA; null when not sized or refused. */
  chargerCurrentA: number | null;
  status: LithiumRechargeStatus;
  /** One or more sentences every surface prints verbatim. */
  messages: readonly string[];
  /** EBATT-945 S3: absent on a result produced before the charge-temperature check. */
  chargeTemperature?: LithiumChargeTemperature;
  /** EBATT-945 S3: the factor used (1 when none was entered). */
  chargeEfficiencyFactor: number;
  /** EBATT-945 S3: true when a factor was entered; false when the 1.00 default applied. */
  chargeEfficiencyFactorEntered: boolean;
}
