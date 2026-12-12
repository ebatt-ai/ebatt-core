/**
 * ADR-078 CYC-1 cycling-duty (RAPS) sizing types (EBATT-941, spec §4.1).
 *
 * Client-safe: this file has type-only imports and no runtime I/O, so the
 * calculator UI and the definitions parity test can import it. The arithmetic
 * lives server-only under `src/lib/calculations/server/raps/`.
 */
import type {
  LithiumCurrentCheck,
  LithiumShortTimeTier,
  LithiumTemperatureRating,
} from "./lithium-sizing-types";

/** ADR-078 method version; printed wherever a CYC-1 result appears. */
export const RAPS_METHOD_VERSION = "CYC-1" as const;
export type RapsMethodVersion = typeof RAPS_METHOD_VERSION;
export const RAPS_STANDARD = "AS/NZS 4509.2:2010" as const;

/** Lead-acid is vrla|vla; NiCd and non-LFP lithium are refused. */
export type RapsChemistry = "vrla" | "vla" | "lithium";
export type RapsFactorSource = "default" | "entered" | "catalogue" | "not-checked";

export interface RapsFactor<T = number> {
  value: T;
  source: RapsFactorSource;
}

/** One daily load step; minutes from midnight, DC bus watts. */
export interface RapsDailyLoadStep {
  startMinute: number;
  endMinute: number;
  watts: number;
}

export interface RapsGeneratorControlPoints {
  startSoc: number;
  stopSoc: number;
  serviceIntervalDays: number;
}

export interface RapsSurgeDemand {
  watts: number;
  seconds: number;
}

export interface RapsShortTimeRating {
  amps: number;
  seconds: number;
}

/** The catalogue fields the 100-hour resolver reads; the route supplies them. */
export interface RapsLeadAcidProduct {
  modelName: string;
  chemistry: "VRLA" | "VLA";
  nominalCapacityAh: number;
  capacityRateHours: number | null;
  /** end voltage -> duration minutes -> amps, as `getBatteryById` returns it. */
  dischargeRates: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** The LFP-2 current/factor keys RAPS reuses; no standby-only key is accepted. */
export interface RapsLithiumOptions {
  usableFraction?: number;
  endOfLifeFraction?: number;
  coldCapacityFraction?: number | null;
  continuousC?: number;
  shortTimeTiers?: readonly LithiumShortTimeTier[] | null;
  recoverySeconds?: number | null;
  currentRatingByTemperature?: readonly LithiumTemperatureRating[] | null;
  cellChemistry?: string;
  maxDischargeTemperature?: number;
}

export interface RapsCycleLifeInput {
  cycles: number;
  rateC: number;
  temperatureC: number;
  depthOfDischarge: number;
  endOfHealthFraction: number;
}

/** The request-level options; mirrors the route schema minus the resolved product. */
export interface RapsSizingQuery {
  chemistry: RapsChemistry;
  systemVoltage: number;
  temperature: number;
  dailyLoad: readonly RapsDailyLoadStep[];
  daysOfAutonomy?: number;
  generatorControlPoints?: RapsGeneratorControlPoints;
  maxDepthOfDischarge?: number;
  dailyDepthOfDischargeLimit: number;
  designMargin?: number;
  temperatureDerate?: number;
  surgeDemand?: RapsSurgeDemand;
  batteryId?: number;
  ratedAh100h?: number;
  leadAcidShortTimeRating?: RapsShortTimeRating;
  lithium?: RapsLithiumOptions;
  cycleLife?: RapsCycleLifeInput;
  designLifeYears?: number;
}

/** The route adds the catalogue product; the module never reads D1. */
export interface RapsSizingInput extends RapsSizingQuery {
  leadAcidProduct?: RapsLeadAcidProduct | null;
}

export type RapsGoverningCheck = "energy-storage" | "daily-depth" | "surge" | "current";

export interface RapsCheck {
  /** The governing clause for this check. */
  clause: string;
  /** Every clause the check cites. */
  clauses: readonly string[];
  requiredAh: number;
  /** Deterministic ASCII arithmetic line, `x` and `toFixed`. */
  detail: string;
}

export interface RapsCurrentCheck extends RapsCheck {
  current: LithiumCurrentCheck;
}

export type RapsCycleLifeStatus = "ok" | "exceeded" | "not-covered" | "not-checked";

export interface RapsCycleLifeCheck {
  status: RapsCycleLifeStatus;
  detail: string;
  requiredCycles: number | null;
  sizedDailyDepth: number;
  rating: RapsCycleLifeInput | null;
}

export interface RapsWorkingLines {
  /** Operator amendment 2026-12-09: present, first, when no design margin was entered. */
  designMarginNote?: string;
  energyStorage: string;
  dailyDepth: string;
  surge: string | null;
  current: string | null;
  cycleLife: string;
  sizedBy: string;
}

export interface RapsSizingResult {
  methodVersion: RapsMethodVersion;
  standard: typeof RAPS_STANDARD;
  chemistry: RapsChemistry;
  systemVoltage: number;
  temperatureC: number;
  dailyEnergyWh: number;
  daysOfAutonomy: RapsFactor;
  generatorControlPoints: RapsGeneratorControlPoints | null;
  factors: {
    designMargin: RapsFactor;
    maxDepthOfDischarge: RapsFactor;
    dailyDepthOfDischarge: RapsFactor;
    temperatureDerate: RapsFactor;
    usableFraction: RapsFactor | null;
    endOfLifeFraction: RapsFactor | null;
    coldCapacityFraction: RapsFactor<number | null> | null;
    continuousC: RapsFactor | null;
  };
  checks: {
    energyStorage: RapsCheck;
    dailyDepth: RapsCheck;
    surge: RapsCheck | null;
    current: RapsCurrentCheck | null;
  };
  cycleLife: RapsCycleLifeCheck;
  governedBy: RapsGoverningCheck;
  ratedAh: number;
  ratedAhOneDecimal: number;
  installedAh: number;
  headlineAh: number;
  parallelStrings: number | null;
  warnings: readonly string[];
  notChecked: readonly string[];
  provisional: string | null;
  working: RapsWorkingLines;
}

export class RapsSizingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RapsSizingInputError";
  }
}
