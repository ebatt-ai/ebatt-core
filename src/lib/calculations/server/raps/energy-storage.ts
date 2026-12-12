import "server-only";

import {
  RapsSizingInputError,
  type RapsCheck,
} from "@/lib/calculations/shared/raps-types";

/**
 * Input for the two chemistry-independent capacity checks. The single
 * `depthFraction` field is intentional: the orchestrator passes
 * `maxDepthOfDischarge` to `sizeEnergyStorage` and
 * `dailyDepthOfDischargeLimit` to `sizeDailyDepth`.
 */
export interface CapacityCheckInput {
  dailyEnergyWh: number;
  daysOfAutonomy: number;
  systemVoltage: number;
  designMargin: number;
  depthFraction: number;
  temperatureFactor: number;
  generator: boolean;
}

function validate(input: CapacityCheckInput): void {
  if (!Number.isFinite(input.dailyEnergyWh)) {
    throw new RapsSizingInputError("dailyEnergyWh must be a finite number");
  }
  if (!Number.isFinite(input.systemVoltage) || input.systemVoltage <= 0) {
    throw new RapsSizingInputError("systemVoltage must be a finite positive number");
  }
  if (!Number.isFinite(input.daysOfAutonomy) || input.daysOfAutonomy <= 0) {
    throw new RapsSizingInputError("daysOfAutonomy must be a finite positive number");
  }
  if (!Number.isFinite(input.designMargin) || input.designMargin < 0 || input.designMargin > 1) {
    throw new RapsSizingInputError("designMargin must be in [0, 1]");
  }
  if (!Number.isFinite(input.depthFraction) || input.depthFraction <= 0 || input.depthFraction > 1) {
    throw new RapsSizingInputError("depthFraction must be in (0, 1]");
  }
  if (!Number.isFinite(input.temperatureFactor) || input.temperatureFactor <= 0) {
    throw new RapsSizingInputError("temperatureFactor must be a finite positive number");
  }
}

/** AS/NZS 4509.2 clause 3.4.7.3 energy storage, with 3.4.7.6/3.4.7.7. */
export function sizeEnergyStorage(input: CapacityCheckInput): RapsCheck {
  validate(input);
  const margin = 1 + input.designMargin;
  const requiredAh =
    (input.dailyEnergyWh * input.daysOfAutonomy * margin) /
    (input.systemVoltage * input.depthFraction * input.temperatureFactor);
  return {
    clause: "3.4.7.3",
    clauses: input.generator
      ? ["3.4.7.3", "3.4.7.6", "3.4.7.7"]
      : ["3.4.7.3", "3.4.7.6"],
    requiredAh,
    detail:
      `${input.dailyEnergyWh.toFixed(1)} Wh x ${input.daysOfAutonomy} d x ${margin.toFixed(2)} / ` +
      `(${input.systemVoltage} V x ${input.depthFraction.toFixed(2)} x ` +
      `${input.temperatureFactor.toFixed(2)}) = ${requiredAh.toFixed(1)} Ah`,
  };
}

/** AS/NZS 4509.2 clause 3.4.7.5 daily depth of discharge. */
export function sizeDailyDepth(input: CapacityCheckInput): RapsCheck {
  validate(input);
  const margin = 1 + input.designMargin;
  const requiredAh =
    (input.dailyEnergyWh * margin) /
    (input.systemVoltage * input.depthFraction * input.temperatureFactor);
  return {
    clause: "3.4.7.5",
    clauses: ["3.4.7.5"],
    requiredAh,
    detail:
      `${input.dailyEnergyWh.toFixed(1)} Wh x ${margin.toFixed(2)} / ` +
      `(${input.systemVoltage} V x ${input.depthFraction.toFixed(2)} x ` +
      `${input.temperatureFactor.toFixed(2)}) = ${requiredAh.toFixed(1)} Ah`,
  };
}
