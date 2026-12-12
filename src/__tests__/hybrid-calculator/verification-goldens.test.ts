/**
 * EBATT-685 Sprint 6 — committed goldens for five fixed-seed simulation bodies (G1–G5).
 *
 * The bodies live in fixtures/hybrid-verify-cases.json and are shared with the runtime
 * probe scripts/verify-hybrid-verify-ext.ts. The goldens are generated, never
 * hand-written: UPDATE_HYBRID_GOLDENS=1 npx vitest run <this file> rewrites
 * fixtures/hybrid-verify-goldens.json (refused when CI is set).
 *
 * Re-pinned after #1939 (EBATT-694) — old → new:
 *   G1  energyUnsupplied 101.7174515235456 → 90 kWh; lossOfLoadHours 153 → 150;
 *       minSocPct 28.567202754145654 → 28.606494052647808
 *   G2  energyUnsupplied 164.87534626038732 → 147.6 kWh; lossOfLoadHours 248 → 246;
 *       minSocPct 28.521913264167775 → 28.572045498854003
 *   G3  minSocPct 52.148543151652426 → 54.541115994069756 %  (energyUnsupplied 438 and lossOfLoadHours 2190 unchanged)
 *   G4  unchanged (0 / 0 / 28.65806778443776)
 *   G5  energyUnsupplied 35074.68830999836 → 33321.28447498793 kWh (lossOfLoadHours 8756 and minSocPct 25.876793899569833 unchanged)
 *
 * Re-pinned after #1940 (EBATT-762), SoC floor enforced within the hour — old → new
 * (every moved value: "#1940 in-hour floor cap"; months 1-based):
 *   G1  minSocPct 28.606494052647808 → 29.999999999999993; lossOfLoadHours 150 → 178;
 *       energyUnsupplied 90 → 90.41215740074506 kWh (up); monthlyUnmetKwh May 2.4 → 2.88771348132832,
 *       Jun 24 → 24.048283214872665, Jul 43.8 → 43.552719612575785, Aug 19.8 → 19.92344109196828
 *   G2  minSocPct 28.572045498854003 → 29.999999999999993; lossOfLoadHours 246 → 285;
 *       energyUnsupplied 147.6 → 147.65157057048776 kWh (up); monthlyUnmetKwh May 13.2 → 13.293267450388065,
 *       Jun 48.6 → 48.81862360527418, Jul 66.6 → 66.57358065250527, Aug 19.2 → 18.966098862320248
 *   G3  unchanged (minSocPct 54.541115994069756 never nears the 30 % floor, so the cap does not bind)
 *   G4  minSocPct 28.65806778443776 → 29.999999999999993; lossOfLoadHours 0 → 5;
 *       energyUnsupplied 0 → 0.9264848671338266 kWh (up); monthlyUnmetKwh May 0 → 0.5621464552476299,
 *       Jun 0 → 0.071116458469641, Jul 0 → 0.29322195341655577
 *   G5  minSocPct 25.876793899569833 → 30; energyUnsupplied 33321.28447498793 → 33322.3950422321 kWh (up);
 *       monthlyUnmetKwh Jan 2890.780589561074 → 2891.983906217848, Oct 2331.13417803051 → 2331.041428617901
 *       (lossOfLoadHours 8756 unchanged)
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { createSimulationSchema } from '../../lib/hybrid-calculator/schemas';
import { runSimulation } from '../../lib/hybrid-calculator/engine/chron-sim';
import type { SimulationInput, SimulationSummary } from '../../lib/hybrid-calculator/engine/types';

vi.mock('server-only', () => ({}));

const REL_TOL = 1e-6;
const FIXTURES = join(process.cwd(), 'src/__tests__/hybrid-calculator/fixtures');
const CASES_PATH = join(FIXTURES, 'hybrid-verify-cases.json');
const GOLDENS_PATH = join(FIXTURES, 'hybrid-verify-goldens.json');
const CASE_NAMES = ['G1', 'G2', 'G3', 'G4', 'G5'];
/** Hours per year with the 17–23 window unserved when the inverter is below the window load. */
const WINDOW_HOURS_PER_YEAR = 2190;
const UNMET_EPSILON_KWH = 0.01;
const PERCENT = 100;
/** SOC_FLOOR_EPSILON_PCT in engine/soc-floor.ts: a capped hour may end a few 1e-12 % below socMin. */
const FLOOR_TOL_PCT = 1e-9;

interface GoldenCase {
  minSocPct?: number;
  lossOfLoadHours: number;
  monthlyUnmetKwh: number[];
  monthlyDemandKwh: number[];
  totalEnergyDemand: number;
  energyUnsupplied: number;
}

interface GoldenFile {
  generatedBy: string;
  relativeTolerance: number;
  cases: Record<string, GoldenCase>;
}

function closeTo(actual: number, golden: number): boolean {
  return Math.abs(actual - golden) <= REL_TOL * Math.max(1, Math.abs(golden));
}

function diffAgainstGolden(summary: Record<string, unknown>, golden: GoldenCase): string[] {
  const out: string[] = [];
  if (summary.lossOfLoadHours !== golden.lossOfLoadHours) out.push('lossOfLoadHours');
  if (golden.minSocPct !== undefined
    && !(typeof summary.minSocPct === 'number' && closeTo(summary.minSocPct, golden.minSocPct))) {
    out.push('minSocPct');
  }
  for (const key of ['monthlyUnmetKwh', 'monthlyDemandKwh'] as const) {
    const arr = summary[key];
    if (!Array.isArray(arr) || arr.length !== 12
      || arr.some((v, m) => typeof v !== 'number' || !closeTo(v, golden[key][m]))) out.push(key);
  }
  for (const key of ['totalEnergyDemand', 'energyUnsupplied'] as const) {
    const v = summary[key];
    if (typeof v !== 'number' || !closeTo(v, golden[key])) out.push(key);
  }
  return out;
}

/** Mirrors the engine-input literal in src/app/api/v1/hybrid/simulations/route.ts. */
function buildInput(body: Record<string, unknown>): SimulationInput {
  const parsed = createSimulationSchema.safeParse(body);
  if (!parsed.success) throw new Error(`fixture failed schema: ${JSON.stringify(parsed.error.issues)}`);
  const data = parsed.data;
  if (data.seed === undefined) throw new Error('every EBATT-685 fixture must set a seed');
  return {
    system: {
      topology: data.topology as 1 | 2 | 3 | 4,
      controlMode: data.controlMode as 1 | 2 | 3 | 4,
      latitude: data.latitude,
    },
    load: data.load,
    pv: data.pv,
    battery: data.battery,
    generator: data.generator,
    inverter: data.inverter,
    seed: data.seed,
  };
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

const cases = JSON.parse(readFileSync(CASES_PATH, 'utf8')) as Record<string, Record<string, unknown>>;
const outputs = Object.fromEntries(
  Object.entries(cases).map(([name, body]) => [name, runSimulation(buildInput(body))]),
) as Record<string, { summary: SimulationSummary }>;
const generated = Object.fromEntries(
  Object.entries(outputs).map(([name, out]) => [name, {
    ...(typeof out.summary.minSocPct === 'number' ? { minSocPct: out.summary.minSocPct } : {}),
    lossOfLoadHours: out.summary.lossOfLoadHours,
    monthlyUnmetKwh: out.summary.monthlyUnmetKwh,
    monthlyDemandKwh: out.summary.monthlyDemandKwh,
    totalEnergyDemand: out.summary.totalEnergyDemand,
    energyUnsupplied: out.summary.energyUnsupplied,
  }]),
) as Record<string, GoldenCase>;

describe('EBATT-685 verification goldens', () => {
  it('should match the committed goldens for G1..G5 (or regenerate them on request)', () => {
    expect(Object.keys(cases).sort()).toEqual(CASE_NAMES);
    if (process.env.UPDATE_HYBRID_GOLDENS === '1') {
      if (process.env.CI) throw new Error('UPDATE_HYBRID_GOLDENS must not run in CI');
      const file: GoldenFile = {
        generatedBy: 'EBATT-685 verification-goldens.test.ts (UPDATE_HYBRID_GOLDENS=1)',
        relativeTolerance: REL_TOL,
        cases: generated,
      };
      writeFileSync(GOLDENS_PATH, JSON.stringify(file, null, 2) + '\n');
    }
    const committed = JSON.parse(readFileSync(GOLDENS_PATH, 'utf8')) as GoldenFile;
    expect(Object.keys(committed.cases).sort()).toEqual(CASE_NAMES);
    for (const name of CASE_NAMES) {
      const summary = outputs[name].summary as unknown as Record<string, unknown>;
      expect({ name, diff: diffAgainstGolden(summary, committed.cases[name]) }).toEqual({ name, diff: [] });
    }
  });

  it('should make the monthly unmet and demand sums equal the annual totals', () => {
    for (const name of CASE_NAMES) {
      const g = generated[name];
      expect(g.monthlyUnmetKwh).toHaveLength(12);
      expect(g.monthlyDemandKwh).toHaveLength(12);
      expect(closeTo(sum(g.monthlyUnmetKwh), g.energyUnsupplied)).toBe(true);
      expect(closeTo(sum(g.monthlyDemandKwh), g.totalEnergyDemand)).toBe(true);
    }
  });

  it('should give G1 at least one month with unmet load, one without, and a minSocPct inside (0, 100)', () => {
    const g1 = generated.G1;
    expect(g1.monthlyUnmetKwh.some((v) => v > UNMET_EPSILON_KWH)).toBe(true);
    expect(g1.monthlyUnmetKwh.some((v) => v === 0)).toBe(true);
    expect(typeof g1.minSocPct).toBe('number');
    expect(g1.minSocPct).toBeGreaterThan(0);
    expect(g1.minSocPct).toBeLessThan(100);
  });

  it('should honour the seed: G2 differs from G1 in at least one month', () => {
    expect(generated.G2.monthlyUnmetKwh.some((v, m) => v !== generated.G1.monthlyUnmetKwh[m])).toBe(true);
  });

  it('should leave the whole window unserved under the 400 W inverter limit (G3)', () => {
    expect(generated.G3.lossOfLoadHours).toBeGreaterThanOrEqual(WINDOW_HOURS_PER_YEAR);
    expect(generated.G3.lossOfLoadHours).toBeGreaterThan(generated.G1.lossOfLoadHours);
  });

  it('should keep minSocPct at or above socMin in every case with a battery (#1940)', () => {
    for (const name of CASE_NAMES) {
      const battery = cases[name].battery as { socMin: number } | undefined;
      if (!battery) continue;
      expect({ name, minSocPct: outputs[name].summary.minSocPct }).toEqual({ name, minSocPct: expect.any(Number) });
      expect(outputs[name].summary.minSocPct).toBeGreaterThanOrEqual(battery.socMin * PERCENT - FLOOR_TOL_PCT);
    }
  });

  it('should report a perturbed or missing field as a golden mismatch', () => {
    const g1 = generated.G1;
    const perturbed = [...g1.monthlyUnmetKwh];
    perturbed[0] += UNMET_EPSILON_KWH;
    expect(diffAgainstGolden({ ...g1, monthlyUnmetKwh: perturbed }, g1)).toContain('monthlyUnmetKwh');
    const missing: Record<string, unknown> = { ...g1 };
    delete missing.lossOfLoadHours;
    expect(diffAgainstGolden(missing, g1)).toContain('lossOfLoadHours');
  });
});
