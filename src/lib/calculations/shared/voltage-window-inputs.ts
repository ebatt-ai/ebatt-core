import type { IEEE485BatteryType } from "./types";
import { DEFAULT_EODV_VPC } from "./voltage-tables";
import type { VoltageWindowInputs } from "./voltage-window";

/**
 * The five request-scoped EBATT-441 fields as they arrive at the Zod boundary,
 * BEFORE chemistry defaults are resolved.
 *
 * This module exists so the Zod layer (Sprint 3) and the engine (Sprint 4)
 * cannot disagree about WHAT WAS VALIDATED. Both derive their
 * `VoltageWindowInputs` here; if they derived it twice, a divergence in the
 * resolved EODV or the run-time would let `checkVoltageInputsAdmissible` admit
 * one value while `evaluateVoltageWindow` reports on another, violating that
 * function's documented precondition (voltage-window.ts:243-249).
 */
export interface RawVoltageWindowFields {
  endOfDischargeVoltage?: number;
  equalizeVoltage?: number;
  minOperatingVoltage?: number;
  maxChargeVoltage?: number;
  cableVoltageDrop?: number;
}

/**
 * THE GATE. True when the caller supplied at least one of the FOUR voltages.
 *
 * `cableVoltageDrop` is deliberately EXCLUDED: it carries `.default(0)` at the
 * Zod boundary, so it is ALWAYS present after parsing. Testing it would put
 * every pre-EBATT-441 request on the new path, which is exactly the regression
 * the spec's Journey A forbids.
 */
export function hasAnyVoltageWindowInput(
  f: RawVoltageWindowFields | null | undefined,
): boolean {
  if (f == null) return false;
  return (
    f.endOfDischargeVoltage != null ||
    f.equalizeVoltage != null ||
    f.minOperatingVoltage != null ||
    f.maxChargeVoltage != null
  );
}

/**
 * Omitted selects the ADR-019 (a)/(a.2) chemistry default (`DEFAULT_EODV_VPC`).
 * The Sprint 4 engine MUST call this rather than re-deriving the default, or
 * the two layers can validate and evaluate different voltages.
 */
export function resolveEndOfDischargeVoltage(
  batteryType: IEEE485BatteryType,
  supplied: number | undefined,
): number {
  return supplied ?? DEFAULT_EODV_VPC[batteryType];
}

/**
 * MUST equal `buildDutyCyclePeriods`' `totalDuration` (engine-ieee485.ts:136):
 * `Math.max(...dcLoads.map((l) => l.endTime))`, where `dcLoads` is
 * `loads.map(...)` — a MAP, not a filter, so AC loads count too. The unit is
 * MINUTES (engine-ieee485.ts:287 divides it by 60 to get hours).
 *
 * `[]` returns 0 rather than `Math.max()`'s -Infinity so the function is total
 * and `checkVoltageInputsAdmissible`'s positive-duration check reports the
 * degenerate case rather than propagating a non-finite number. The Zod schema
 * already requires at least one load, so this branch is unreachable from the
 * API — it exists so the helper is safe for the engine and for direct callers.
 */
export function totalDurationMinutesFromLoads(
  loads: readonly { endTime: number }[],
): number {
  if (loads.length === 0) return 0;
  return Math.max(...loads.map((l) => l.endTime));
}

/**
 * Assembles the argument both `checkVoltageInputsAdmissible` and
 * `evaluateVoltageWindow` take.
 *
 * `totalDurationMinutes` is passed IN rather than derived here so the Sprint 4
 * engine can hand over the value `buildDutyCyclePeriods` already computed
 * instead of recomputing it. Callers that only have the raw loads should use
 * `totalDurationMinutesFromLoads`.
 */
export function buildVoltageWindowInputs(args: {
  batteryType: IEEE485BatteryType;
  systemVoltage: number;
  totalDurationMinutes: number;
  fields: RawVoltageWindowFields;
}): VoltageWindowInputs {
  const { batteryType, systemVoltage, totalDurationMinutes, fields } = args;
  return {
    batteryType,
    systemVoltage,
    totalDurationMinutes,
    endOfDischargeVoltage: resolveEndOfDischargeVoltage(
      batteryType,
      fields.endOfDischargeVoltage,
    ),
    equalizeVoltage: fields.equalizeVoltage,
    minOperatingVoltage: fields.minOperatingVoltage,
    maxChargeVoltage: fields.maxChargeVoltage,
    cableVoltageDrop: fields.cableVoltageDrop,
  };
}
