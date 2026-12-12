/**
 * EBATT-942: the advisory LFP string-design check. Pure and server-only: it
 * computes no capacity and nothing here reaches `sizeLithiumStandby`.
 */

import "server-only";
import {
  LithiumSizingInputError,
  type LfpStringCheck,
  type LfpStringDesign,
} from "@/lib/calculations/shared/lithium-sizing-types";

export interface LfpStringDesignInput {
  cellsInSeries: number;
  floatVoltage?: number | null;
  cellFloatMinV?: number | null;
  cellFloatMaxV?: number | null;
  cellChargeMaxV?: number | null;
  cellCutoffV?: number | null;
  maxChargeVoltage?: number | null;
  minOperatingVoltage?: number | null;
}

const EPS = 1e-9;
const round3 = (value: number): number => Math.round((value + Number.EPSILON) * 1000) / 1000;
const ceilCount = (value: number): number => Math.ceil(value - EPS);
const floorCount = (value: number): number => Math.floor(value + EPS);

type Maybe = number | null | undefined;
const nullable = (value: Maybe): number | null => (value == null ? null : value);

const NOT_CHECKED: Record<string, string> = {
  float: "Float voltage: not checked — enter the bus float voltage and both float-window limits per cell.",
  "charge-max": "Charge maximum: not checked — enter the bus maximum charge voltage and the charge maximum per cell.",
  cutoff: "Cut-off: not checked — enter the minimum load operating voltage and the cut-off per cell.",
};

function checkResult(
  id: LfpStringCheck["id"],
  status: LfpStringCheck["status"],
  bus: number | null,
  min: number | null,
  max: number | null,
  actual: number | null,
  message: string,
): LfpStringCheck {
  return { id, status, busVoltageV: bus, minVpc: min, maxVpc: max, actualVpc: actual, message };
}

function floatCheck(cells: number, bus: number | null, lo: number | null, hi: number | null): LfpStringCheck {
  if (bus === null || lo === null || hi === null) return checkResult("float", "not-checked", bus, lo, hi, null, NOT_CHECKED.float);
  const actual = round3(bus / cells);
  const window = `${lo.toFixed(2)}-${hi.toFixed(2)}`;
  const head = `Float voltage: ${bus.toFixed(2)} V over ${cells} cells is ${actual.toFixed(2)} V/cell`;
  if (actual > hi + EPS) return checkResult("float", "high", bus, lo, hi, actual, `${head}, above the entered window ${window} V/cell.`);
  if (actual < lo - EPS) return checkResult("float", "low", bus, lo, hi, actual, `${head}, below the entered window ${window} V/cell.`);
  return checkResult("float", "ok", bus, lo, hi, actual, `${head}, inside the entered window ${window} V/cell.`);
}

function chargeMaxCheck(cells: number, bus: number | null, max: number | null): LfpStringCheck {
  if (bus === null || max === null) return checkResult("charge-max", "not-checked", bus, null, max, null, NOT_CHECKED["charge-max"]);
  const actual = round3(bus / cells);
  const high = actual > max + EPS;
  const bound = high ? "above" : "at or below";
  const head = `Charge maximum: ${bus.toFixed(2)} V over ${cells} cells is ${actual.toFixed(2)} V/cell`;
  return checkResult("charge-max", high ? "high" : "ok", bus, null, max, actual, `${head}, ${bound} the entered maximum ${max.toFixed(2)} V/cell.`);
}

function cutoffCheck(cells: number, bus: number | null, min: number | null): LfpStringCheck {
  if (bus === null || min === null) return checkResult("cutoff", "not-checked", bus, min, null, null, NOT_CHECKED.cutoff);
  const actual = round3(bus / cells);
  const low = actual < min - EPS;
  const bound = low ? "below" : "at or above";
  const head = `Cut-off: ${bus.toFixed(2)} V over ${cells} cells is ${actual.toFixed(2)} V/cell`;
  return checkResult("cutoff", low ? "low" : "ok", bus, min, null, actual, `${head}, ${bound} the entered cut-off ${min.toFixed(2)} V/cell.`);
}

/** A provided value must be finite and positive; null/undefined means absent. */
function validate(input: LfpStringDesignInput): void {
  if (!Number.isInteger(input.cellsInSeries) || input.cellsInSeries <= 0) throw new LithiumSizingInputError("cellsInSeries must be a positive integer");
  const values: [string, Maybe][] = [
    ["floatVoltage", input.floatVoltage], ["cellFloatMinV", input.cellFloatMinV], ["cellFloatMaxV", input.cellFloatMaxV],
    ["cellChargeMaxV", input.cellChargeMaxV], ["cellCutoffV", input.cellCutoffV], ["maxChargeVoltage", input.maxChargeVoltage],
    ["minOperatingVoltage", input.minOperatingVoltage],
  ];
  for (const [name, value] of values) if (value != null && (!Number.isFinite(value) || value <= 0)) throw new LithiumSizingInputError(`${name} must be a finite positive number`);
  const lo = input.cellFloatMinV, hi = input.cellFloatMaxV;
  if ((lo == null) !== (hi == null)) throw new LithiumSizingInputError("Enter cellFloatMinV and cellFloatMaxV together, or neither: a float window needs both limits.");
  if (lo != null && hi != null && lo >= hi) throw new LithiumSizingInputError(`cellFloatMaxV ${hi} V/cell must be above cellFloatMinV ${lo} V/cell.`);
}

export function designLfpString(input: LfpStringDesignInput): LfpStringDesign {
  validate(input);
  const cells = input.cellsInSeries;
  const floatVoltage = nullable(input.floatVoltage), lo = nullable(input.cellFloatMinV), hi = nullable(input.cellFloatMaxV);
  const chargeBus = nullable(input.maxChargeVoltage), chargeMax = nullable(input.cellChargeMaxV);
  const cutoffBus = nullable(input.minOperatingVoltage), cutoff = nullable(input.cellCutoffV);

  const checks: LfpStringCheck[] = [
    floatCheck(cells, floatVoltage, lo, hi),
    chargeMaxCheck(cells, chargeBus, chargeMax),
    cutoffCheck(cells, cutoffBus, cutoff),
  ];

  let lower = 1, upper = Number.POSITIVE_INFINITY, constrained = false;
  const lowerBounds: [number | null, number | null][] = [[floatVoltage, hi], [chargeBus, chargeMax]];
  const upperBounds: [number | null, number | null][] = [[floatVoltage, lo], [cutoffBus, cutoff]];
  for (const [bus, limit] of lowerBounds) if (bus !== null && limit !== null) { lower = Math.max(lower, ceilCount(bus / limit)); constrained = true; }
  for (const [bus, limit] of upperBounds) if (bus !== null && limit !== null) { upper = Math.min(upper, floorCount(bus / limit)); constrained = true; }

  if (!constrained) return { cellsInSeries: cells, options: null, recommendedCells: null, checks, warnings: [] };
  if (lower > upper) {
    return { cellsInSeries: cells, options: null, recommendedCells: null, checks, warnings: ["String design: no cell count fits every entered limit. Advisory only: the rated Ah is unchanged."] };
  }
  const options = { minCells: lower, maxCells: upper };
  const recommendedCells = Math.min(upper, Math.max(lower, cells));
  const warning = `String design: ${cells} cells in series does not fit every entered limit; ${recommendedCells} cells is the nearest count that does. Advisory only: the rated Ah is unchanged.`;
  return { cellsInSeries: cells, options, recommendedCells, checks, warnings: recommendedCells === cells ? [] : [warning] };
}
