/**
 * EBATT-554 (#1235): the IEEE 485 calculator's load rows as project load steps.
 *
 * Calculator rows may overlap; project steps are sequential (projectStepsToCalculatorLoads,
 * calculator-hydrate.ts, lays them end to end). So: one step per duty-cycle period, cut at
 * every row start and end as the engine cuts them (engine-ieee485.ts buildDutyCyclePeriods),
 * carrying the summed DC-equivalent kW of the rows active in it. Rehydrated at any voltage V,
 * a step draws loadKw·1000/V — what the engine drew for those rows at V. Pure.
 *
 * EBATT-962 Sprint 4: buildDutyCycleProjectSteps turns absolute duty-cycle rows (an extraction
 * card's period schedule) into the same sequential profile without touching the calculator.
 */
import type { LoadStep as CalculatorLoad } from '../../../generated/types';
import type { LoadStep } from './types';

/** Steps for the project, or why the rows cannot be held as a sequential profile. */
export type CalculatorLoadsMapping =
  | { ok: true; steps: LoadStep[] }
  | { ok: false; reason: 'idle'; fromMinutes: number; toMinutes: number }
  | { ok: false; reason: 'invalid' };

/** The kW of a DC row drawing what convertLoadToDCCurrent (engine-ieee485.ts:270-279) draws for `load`. */
function dcEquivalentKw(load: CalculatorLoad): number {
  return load.type === 'dc' ? load.power : (load.power * load.powerFactor) / load.inverterEfficiency;
}

const rowOk = (l: CalculatorLoad): boolean =>
  Number.isFinite(l.startTime) && Number.isFinite(l.endTime) && l.startTime >= 0 && l.endTime > l.startTime;

/** The rows as sequential steps; `idle` names the first period no row covers (a step's loadKw must be > 0). */
export function calculatorLoadsToProjectSteps(loads: readonly CalculatorLoad[]): CalculatorLoadsMapping {
  if (loads.length === 0 || !loads.every(rowOk)) return { ok: false, reason: 'invalid' };
  const times = [...new Set([0, ...loads.flatMap((l) => [l.startTime, l.endTime])])].sort((a, b) => a - b);
  const steps: LoadStep[] = [];
  for (let i = 0; i < times.length - 1; i++) {
    const [from, to] = [times[i], times[i + 1]];
    const active = loads.filter((l) => from >= l.startTime && from < l.endTime);
    const loadKw = active.reduce((sum, l) => sum + dcEquivalentKw(l), 0);
    if (!Number.isFinite(loadKw)) return { ok: false, reason: 'invalid' };
    if (loadKw <= 0) return { ok: false, reason: 'idle', fromMinutes: from, toMinutes: to };
    // The engine's period label (engine-ieee485.ts:322), joined.
    const label = active.map((l) => l.description.trim() || `Load ${l.id}`).join(' + ');
    steps.push({ durationMinutes: to - from, loadKw, label });
  }
  return { ok: true, steps };
}

/** One duty-cycle row: a load active from `startMinute` for `durationMinutes`. */
export interface DutyCycleRowInput {
  label: string;
  loadKw: number;
  startMinute: number;
  durationMinutes: number;
}

/** A calculator row with every field the engine's cut-and-sum reads (the shape projectStepsToCalculatorLoads emits). */
function calculatorRow(description: string, power: number, startTime: number, endTime: number, id: number): CalculatorLoad {
  return {
    id, type: 'dc', power, current: 0, startTime, endTime,
    duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 0.92, description,
  };
}

const rowInputOk = (r: DutyCycleRowInput): boolean =>
  Number.isFinite(r.loadKw) && r.loadKw > 0
  && Number.isFinite(r.startMinute) && r.startMinute >= 0
  && Number.isFinite(r.durationMinutes) && r.durationMinutes > 0;

/** Absolute rows → the engine's cut-and-sum → the project's sequential steps (SPEC §4.6). */
export function buildDutyCycleProjectSteps(input: {
  continuousLoadKw?: number | null;
  autonomyMinutes?: number | null;
  rows: readonly DutyCycleRowInput[];
}): CalculatorLoadsMapping {
  const { continuousLoadKw: continuous, autonomyMinutes: autonomy } = input;
  const rows: CalculatorLoad[] = [];
  if (continuous != null && autonomy != null) {
    if (!Number.isFinite(continuous) || continuous <= 0 || !Number.isFinite(autonomy) || autonomy <= 0) {
      return { ok: false, reason: 'invalid' };
    }
    rows.push(calculatorRow('Total continuous load', continuous, 0, autonomy, rows.length + 1));
  }
  for (const row of input.rows) {
    if (!rowInputOk(row)) return { ok: false, reason: 'invalid' };
    if (autonomy != null && row.startMinute + row.durationMinutes > autonomy + 1e-9) {
      return { ok: false, reason: 'invalid' };
    }
    rows.push(calculatorRow(row.label, row.loadKw, row.startMinute, row.startMinute + row.durationMinutes, rows.length + 1));
  }
  if (rows.length === 0) return { ok: false, reason: 'invalid' };
  return calculatorLoadsToProjectSteps(rows);
}
