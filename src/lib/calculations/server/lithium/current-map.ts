import "server-only";

import {
  LithiumSizingInputError,
  type LithiumLoadStep,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type {
  LithiumCurrentMapCell,
  LithiumCurrentMapCheck,
  LithiumCurrentMapGoverning,
  LithiumCurrentMapStepCheck,
} from "@/lib/calculations/shared/ieee485-lithium-result";
import { joinedRunSeconds } from "./current-check";

const EPSILON = 1e-9;
/** Every pass settles a step or moves it up a map row; only a defect reaches this guard. */
const MAX_GROWTH_PASSES = 1000;

/** The inputs the sizing seam hands the walk; every figure comes from the caller. */
export interface CurrentMapEvaluation {
  map: readonly LithiumCurrentMapCell[];
  /** The catalogue module's rated Ah: the module the map's amperes belong to. Never `rackAh`. */
  moduleAh: number;
  /** The ampere-hour step list: its Ah removed set each step's state of charge. */
  steps: readonly LithiumLoadStep[];
  /** The current-check step list: same boundaries as `steps`, amperes at the check voltage. */
  currentSteps: readonly LithiumLoadStep[];
  designTemperatureC: number;
  /** The starting charge as a fraction (1 = full). */
  startingCharge: number;
  endOfLifeFraction: number;
  coldFraction: number;
  /** The design margin as a fraction (0.1 = 10 %). */
  designMargin: number;
  /** The size the earlier checks reached before this walk. */
  ratedAhSoFar: number;
  /** The entered recovery time; null = each cell's own pulse duration. */
  recoverySeconds: number | null;
}

interface TemperatureRow {
  appliedTemperatureC: number;
  cells: readonly LithiumCurrentMapCell[];
}

/** Rule 1: the highest stored temperature at or below the design temperature. */
export function selectTemperatureRow(
  map: readonly LithiumCurrentMapCell[],
  designTemperatureC: number,
): TemperatureRow {
  const temperatures = [...new Set(map.map((cell) => cell.temperature_c))].sort(
    (a, b) => a - b,
  );
  const atOrBelow = temperatures.filter(
    (temperature) => temperature <= designTemperatureC + EPSILON,
  );
  if (atOrBelow.length === 0) {
    throw new LithiumSizingInputError(
      `Design temperature ${designTemperatureC} °C is below the coldest current-map row ${temperatures[0]} °C`,
    );
  }
  const appliedTemperatureC = atOrBelow[atOrBelow.length - 1];
  const cells = map
    .filter((cell) => cell.temperature_c === appliedTemperatureC)
    .sort((a, b) => a.state_of_charge_pct - b.state_of_charge_pct);
  return { appliedTemperatureC, cells };
}

/** Rule 2: the highest stored state of charge at or below the step's start; null = no cell. `cells` is sorted. */
export function selectCell(
  cells: readonly LithiumCurrentMapCell[],
  stateOfCharge: number,
): LithiumCurrentMapCell | null {
  const percent = stateOfCharge * 100 + EPSILON;
  const atOrBelow = cells.filter((cell) => cell.state_of_charge_pct <= percent);
  return atOrBelow.length === 0 ? null : atOrBelow[atOrBelow.length - 1];
}

interface AppliedLimit {
  limitA: number;
  basis: "continuous" | "short-time";
}

/** Rule 3: the pulse limit only when the joined run fits the cell's pulse duration. */
export function limitAt(
  cell: LithiumCurrentMapCell,
  currentSteps: readonly LithiumLoadStep[],
  amperes: number,
  recoverySeconds: number | null,
): AppliedLimit {
  if (cell.short_time_a !== null && cell.short_time_seconds !== null) {
    const runSeconds = joinedRunSeconds(
      currentSteps,
      amperes,
      recoverySeconds ?? cell.short_time_seconds,
    );
    if (runSeconds <= cell.short_time_seconds + EPSILON) {
      return { limitA: cell.short_time_a, basis: "short-time" };
    }
  }
  return { limitA: cell.continuous_a, basis: "continuous" };
}

/** Rule 4: modules a step needs with the design margin. */
export function requiredModules(
  amperes: number,
  limitA: number,
  designMargin: number,
): number {
  return Math.max(1, Math.ceil((amperes * (1 + designMargin)) / limitA - EPSILON));
}

interface PassResult {
  rows: LithiumCurrentMapStepCheck[];
  /** The modules the failing steps ask for next; null when every covered step fits. */
  nextModules: number | null;
  governing: LithiumCurrentMapGoverning | null;
}

function modulesFor(ratedAh: number, moduleAh: number): number {
  return Math.max(1, Math.ceil(ratedAh / moduleAh - EPSILON));
}

/** The smallest module count that could clear a failing step: meet this row's limit, or start on the next row up. */
function nextCandidate(
  evaluation: CurrentMapEvaluation,
  row: TemperatureRow,
  cell: LithiumCurrentMapCell,
  cumulativeAh: number,
  modules: number,
): number {
  const above = row.cells.find(
    (other) => other.state_of_charge_pct > cell.state_of_charge_pct,
  );
  if (above === undefined || cumulativeAh <= 0) return modules;
  const usable = evaluation.startingCharge - above.state_of_charge_pct / 100;
  if (usable <= EPSILON) return modules;
  const ahPerModule =
    usable * evaluation.endOfLifeFraction * evaluation.coldFraction * evaluation.moduleAh;
  return Math.min(modules, Math.ceil(cumulativeAh / ahPerModule - EPSILON));
}

/** One walk at one rated Ah: each step's cell, limit, module current and growth need. */
function runPass(
  evaluation: CurrentMapEvaluation,
  row: TemperatureRow,
  ratedAh: number,
): PassResult {
  const basisAh = ratedAh * evaluation.endOfLifeFraction * evaluation.coldFraction;
  const inService = modulesFor(ratedAh, evaluation.moduleAh);
  let cumulativeAh = 0;
  let nextModules: number | null = null;
  let governing: LithiumCurrentMapGoverning | null = null;
  const rows = evaluation.steps.map((step, stepIndex): LithiumCurrentMapStepCheck => {
    const removedBefore = cumulativeAh;
    cumulativeAh += ((step.endTime - step.startTime) * step.amperes) / 60;
    const startStateOfCharge =
      basisAh > 0 ? evaluation.startingCharge - removedBefore / basisAh : 0;
    const { amperes } = evaluation.currentSteps[stepIndex];
    const cell = selectCell(row.cells, startStateOfCharge);
    if (cell === null) {
      return { stepIndex, amperes, startStateOfCharge, stateOfChargePct: null, limitA: null, limitBasis: null, moduleCurrentA: null };
    }
    const limit = limitAt(cell, evaluation.currentSteps, amperes, evaluation.recoverySeconds);
    const stateOfChargePct = cell.state_of_charge_pct;
    const evidence = { stepIndex, amperes, stateOfChargePct, limitA: limit.limitA, limitBasis: limit.basis };
    const needed = requiredModules(amperes, limit.limitA, evaluation.designMargin);
    if (needed > inService) {
      const candidate = nextCandidate(evaluation, row, cell, removedBefore, needed);
      if (nextModules === null || candidate > nextModules) {
        nextModules = candidate;
        governing = { ...evidence, requiredAmperes: amperes * (1 + evaluation.designMargin) };
      }
    }
    return { ...evidence, startStateOfCharge, moduleCurrentA: amperes / inService };
  });
  return { rows, nextModules, governing };
}

/** The next rated Ah: fill the modules in service first, then add at least one. */
function grow(ratedAh: number, moduleAh: number, nextModules: number): number {
  const inService = modulesFor(ratedAh, moduleAh);
  const floor = inService * moduleAh > ratedAh + EPSILON ? inService : inService + 1;
  return Math.max(floor, nextModules) * moduleAh;
}

function buildMessages(check: Omit<LithiumCurrentMapCheck, "messages">): string[] {
  const total = check.steps.length;
  const covered = check.steps.filter((step) => step.limitA !== null).length;
  const at = `${check.appliedTemperatureC} °C`;
  const coverage =
    check.status === "partial"
      ? `Current map at ${at} covers ${covered} of ${total} steps; the uncovered steps are sized by the continuous current rating.`
      : `Current map applied at ${at}: every step (${total}) is within its cell's limit.`;
  const g = check.governing;
  if (g === null) return [coverage];
  return [
    coverage,
    `The current map raised the battery to ${check.requiredAh.toFixed(1)} Ah (${check.modulesRequired} × ${check.moduleAh} Ah modules): step ${g.stepIndex + 1} requires ${g.requiredAmperes.toFixed(1)} A with the design margin, and at the smaller size it started on the ${g.stateOfChargePct} % state-of-charge row, which allows ${g.limitA.toFixed(1)} A per module.`,
  ];
}

/** The map's whole contribution; null when the store holds no cell (LFP-2 stands). */
export function evaluateCurrentMap(
  evaluation: CurrentMapEvaluation,
): LithiumCurrentMapCheck | null {
  if (evaluation.map.length === 0) return null;
  if (!(evaluation.moduleAh > 0)) {
    throw new LithiumSizingInputError("The current map needs the module's rated Ah");
  }
  const row = selectTemperatureRow(evaluation.map, evaluation.designTemperatureC);
  let ratedAh = evaluation.ratedAhSoFar;
  let governing: LithiumCurrentMapGoverning | null = null;
  let pass = runPass(evaluation, row, ratedAh);
  for (let count = 1; pass.nextModules !== null; count += 1) {
    if (count > MAX_GROWTH_PASSES) {
      throw new LithiumSizingInputError("The current map did not settle");
    }
    governing = pass.governing;
    ratedAh = grow(ratedAh, evaluation.moduleAh, pass.nextModules);
    pass = runPass(evaluation, row, ratedAh);
  }
  const base: Omit<LithiumCurrentMapCheck, "messages"> = {
    status: pass.rows.every((step) => step.limitA !== null) ? "applied" : "partial",
    designTemperatureC: evaluation.designTemperatureC,
    appliedTemperatureC: row.appliedTemperatureC,
    moduleAh: evaluation.moduleAh,
    modulesRequired: modulesFor(ratedAh, evaluation.moduleAh),
    requiredAh: ratedAh,
    governed: governing !== null,
    governing,
    steps: pass.rows,
  };
  return { ...base, messages: buildMessages(base) };
}
