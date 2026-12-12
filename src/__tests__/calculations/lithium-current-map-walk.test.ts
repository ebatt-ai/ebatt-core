/**
 * EBATT-977 Sprint 2 — the current map's growth walk (SPEC §5 S2).
 *
 * `evaluateCurrentMap` returns the smallest rated Ah, at or above the size the
 * earlier checks reached, at which every covered step fits. No caller is wired
 * in this sprint; these tests pin the walk's arithmetic and its sentences.
 */
import { describe, expect, it, vi } from "vitest";

// The module `import "server-only"`, which throws outside a react-server
// condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import {
  evaluateCurrentMap,
  limitAt,
  requiredModules,
  selectCell,
  selectTemperatureRow,
  type CurrentMapEvaluation,
} from "@/lib/calculations/server/lithium/current-map";
import {
  LithiumSizingInputError,
  type LithiumLoadStep,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type { LithiumCurrentMapCell } from "@/lib/calculations/shared/ieee485-lithium-result";

function cell(
  temperature_c: number,
  state_of_charge_pct: number,
  continuous_a: number,
  short_time_a: number | null = null,
  short_time_seconds: number | null = null,
): LithiumCurrentMapCell {
  return { temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds };
}

function step(startTime: number, endTime: number, amperes: number): LithiumLoadStep {
  return { startTime, endTime, amperes };
}

function evaluation(
  overrides: Partial<CurrentMapEvaluation> & Pick<CurrentMapEvaluation, "map" | "steps">,
): CurrentMapEvaluation {
  return {
    moduleAh: 100,
    currentSteps: overrides.steps,
    designTemperatureC: 0,
    startingCharge: 1,
    endOfLifeFraction: 0.8,
    coldFraction: 1,
    designMargin: 0.1,
    ratedAhSoFar: 100,
    recoverySeconds: null,
    ...overrides,
  };
}

/** The §8.A duty cycle: 90 Ah then 10 Ah, as the route sees it. */
const WALK_STEPS = [step(0, 540, 10), step(540, 550, 60)];
const WALK_RATED_AH = (90 + 10) * 1.1 / (0.95 * 0.8);

describe("evaluateCurrentMap", () => {
  it("should grow to the §8.A smallest fitting size and name the governing step", () => {
    const result = evaluateCurrentMap(
      evaluation({
        map: [cell(0, 20, 30), cell(0, 80, 100)],
        steps: WALK_STEPS,
        ratedAhSoFar: WALK_RATED_AH,
      }),
    );

    expect(result).not.toBeNull();
    const check = result!;
    expect(check.status).toBe("applied");
    expect(check.requiredAh).toBeCloseTo(300, 6);
    expect(check.modulesRequired).toBe(3);
    expect(check.governed).toBe(true);
    expect(check.governing).not.toBeNull();
    expect(check.governing!.stepIndex).toBe(1);
    expect(check.governing!.requiredAmperes).toBeCloseTo(66, 6);
    expect(check.governing!.stateOfChargePct).toBe(20);
    expect(check.governing!.limitA).toBe(30);
    expect(check.governing!.limitBasis).toBe("continuous");
    expect(check.steps.map((entry) => entry.stateOfChargePct)).toEqual([80, 20]);
    expect(check.steps[1].moduleCurrentA).toBeCloseTo(20, 6);
  });

  it("should report a partial map when a step finds no cell and not grow", () => {
    const result = evaluateCurrentMap(
      evaluation({
        map: [cell(0, 80, 100)],
        steps: WALK_STEPS,
        ratedAhSoFar: WALK_RATED_AH,
      }),
    );

    expect(result).not.toBeNull();
    const check = result!;
    expect(check.status).toBe("partial");
    expect(check.governed).toBe(false);
    expect(check.governing).toBeNull();
    expect(check.requiredAh).toBeCloseTo(WALK_RATED_AH, 6);
    expect(check.steps[1].limitA).toBeNull();
    expect(check.steps[1].stateOfChargePct).toBeNull();
    expect(check.messages[0]).toContain("covers 1 of 2 steps");
  });

  it("should return the smallest size rather than the first row's limit", () => {
    const result = evaluateCurrentMap(
      evaluation({
        map: [cell(0, 20, 10), cell(0, 50, 100)],
        steps: WALK_STEPS,
        ratedAhSoFar: WALK_RATED_AH,
      }),
    );

    expect(result).not.toBeNull();
    const check = result!;
    expect(check.requiredAh).toBeCloseTo(300, 6);
    expect(check.requiredAh).not.toBeCloseTo(700, 6);
    expect(check.modulesRequired).toBe(3);
  });

  it("should size in the module's Ah, not the entered rack size", () => {
    const result = evaluateCurrentMap(
      evaluation({
        map: [cell(0, 0, 140)],
        steps: [step(0, 10, 700)],
        ratedAhSoFar: 770,
        moduleAh: 280,
      }),
    );

    expect(result).not.toBeNull();
    const check = result!;
    expect(check.requiredAh).toBeCloseTo(1680, 6);
    expect(check.modulesRequired).toBe(6);
    expect(check.governed).toBe(true);
  });

  it("should match a plain first-fit oracle over a seeded table", () => {
    const rng = mulberry32(0x977);
    for (let caseIndex = 0; caseIndex < 240; caseIndex += 1) {
      const built = seededCase(rng, caseIndex);
      const expected = oracle(built);
      const actual = evaluateCurrentMap(built);
      if (actual === null) {
        throw new Error(`case ${caseIndex}: expected a block, got null`);
      }
      const mismatch =
        Math.abs(actual.requiredAh - expected.requiredAh) > 1e-6 ||
        actual.modulesRequired !== expected.modulesRequired ||
        actual.governed !== expected.governed;
      if (mismatch) {
        throw new Error(
          `case ${caseIndex} disagrees with the oracle: ${JSON.stringify({
            expected,
            actual: {
              requiredAh: actual.requiredAh,
              modulesRequired: actual.modulesRequired,
              governed: actual.governed,
            },
            evaluation: built,
          })}`,
        );
      }
    }
  });

  it("should handle an empty map, a permissive map, a zero module and immutable inputs", () => {
    expect(
      evaluateCurrentMap(evaluation({ map: [], steps: [step(0, 60, 10)] })),
    ).toBeNull();

    const permissive = evaluateCurrentMap(
      evaluation({
        map: [cell(0, 0, 500)],
        steps: [step(0, 60, 10)],
        ratedAhSoFar: 400,
        moduleAh: 100,
      }),
    );
    expect(permissive).not.toBeNull();
    expect(permissive!.requiredAh).toBeCloseTo(400, 6);
    expect(permissive!.governed).toBe(false);

    expect(() =>
      evaluateCurrentMap(
        evaluation({
          map: [cell(0, 0, 100)],
          steps: [step(0, 60, 10)],
          moduleAh: 0,
        }),
      ),
    ).toThrow(LithiumSizingInputError);

    const map = [cell(0, 20, 30), cell(0, 80, 100)];
    const steps = WALK_STEPS;
    const currentSteps = [step(0, 540, 10), step(540, 550, 60)];
    const mapBefore = structuredClone(map);
    const stepsBefore = structuredClone(steps);
    const currentStepsBefore = structuredClone(currentSteps);
    evaluateCurrentMap(
      evaluation({ map, steps, currentSteps, ratedAhSoFar: WALK_RATED_AH }),
    );
    expect(map).toEqual(mapBefore);
    expect(steps).toEqual(stepsBefore);
    expect(currentSteps).toEqual(currentStepsBefore);
  });

  it("should refuse a design temperature below the coldest map row", () => {
    expect(() =>
      evaluateCurrentMap(
        evaluation({
          map: [cell(25, 20, 30)],
          steps: [step(0, 60, 10)],
          designTemperatureC: 0,
        }),
      ),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      evaluateCurrentMap(
        evaluation({
          map: [cell(25, 20, 30)],
          steps: [step(0, 60, 10)],
          designTemperatureC: 0,
        }),
      ),
    ).toThrow("coldest current-map row 25 °C");
  });
});

/**
 * The walk's independent oracle: the modules in service, then one module at a
 * time, recomputing each step's state of charge on the candidate size. It reuses
 * the S1 lookups (pinned by `lithium-current-map.test.ts`) but not the walk.
 */
function oracle(evaluationInput: CurrentMapEvaluation): {
  requiredAh: number;
  modulesRequired: number;
  governed: boolean;
} {
  const row = selectTemperatureRow(
    evaluationInput.map,
    evaluationInput.designTemperatureC,
  );
  const inService = Math.max(
    1,
    Math.ceil(evaluationInput.ratedAhSoFar / evaluationInput.moduleAh - 1e-9),
  );
  if (fitsAt(evaluationInput, row, evaluationInput.ratedAhSoFar, inService)) {
    return {
      requiredAh: evaluationInput.ratedAhSoFar,
      modulesRequired: inService,
      governed: false,
    };
  }
  for (let modules = inService; modules <= 100_000; modules += 1) {
    const ratedAh = modules * evaluationInput.moduleAh;
    if (ratedAh <= evaluationInput.ratedAhSoFar + 1e-9) continue;
    if (fitsAt(evaluationInput, row, ratedAh, modules)) {
      return { requiredAh: ratedAh, modulesRequired: modules, governed: true };
    }
  }
  throw new Error("oracle did not converge");
}

function fitsAt(
  evaluationInput: CurrentMapEvaluation,
  row: ReturnType<typeof selectTemperatureRow>,
  ratedAh: number,
  inService: number,
): boolean {
  const basisAh =
    ratedAh * evaluationInput.endOfLifeFraction * evaluationInput.coldFraction;
  let cumulativeAh = 0;
  for (let stepIndex = 0; stepIndex < evaluationInput.steps.length; stepIndex += 1) {
    const loadStep = evaluationInput.steps[stepIndex];
    const removedBefore = cumulativeAh;
    cumulativeAh +=
      ((loadStep.endTime - loadStep.startTime) * loadStep.amperes) / 60;
    const startStateOfCharge =
      basisAh > 0 ? evaluationInput.startingCharge - removedBefore / basisAh : 0;
    const { amperes } = evaluationInput.currentSteps[stepIndex];
    const selected = selectCell(row.cells, startStateOfCharge);
    if (selected === null) continue;
    const limit = limitAt(
      selected,
      evaluationInput.currentSteps,
      amperes,
      evaluationInput.recoverySeconds,
    );
    if (requiredModules(amperes, limit.limitA, evaluationInput.designMargin) > inService) {
      return false;
    }
  }
  return true;
}

/** mulberry32 — a tiny deterministic PRNG, so the table is fixed with no `Math.random`. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function seededCase(rng: () => number, caseIndex: number): CurrentMapEvaluation {
  const moduleAh = randomInt(rng, 50, 300);
  const ratedAhSoFar = randomInt(rng, 50, 1500);
  const startingCharge = 0.5 + rng() * 0.5;
  const endOfLifeFraction = 0.5 + rng() * 0.5;
  const coldFraction = 0.5 + rng() * 0.5;
  const designMargin = rng() * 0.3;
  const rowCount = randomInt(rng, 1, 4);

  const pool = Array.from({ length: 101 }, (_, index) => index);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  const statesOfCharge = pool.slice(0, rowCount).sort((a, b) => a - b);
  // Every third case forces a falling continuous limit as state of charge rises.
  const descending = caseIndex % 3 === 0;
  const descendingBase = randomInt(rng, 60, 200);
  const descendingStep = Math.floor((descendingBase - 5) / Math.max(1, rowCount - 1));
  const map = statesOfCharge.map((stateOfCharge, index) => {
    const continuousA = descending
      ? Math.max(5, descendingBase - index * descendingStep)
      : randomInt(rng, 5, 200);
    const pulsed = rng() < 0.34;
    return cell(
      0,
      stateOfCharge,
      continuousA,
      pulsed ? randomInt(rng, 20, 400) : null,
      pulsed ? randomInt(rng, 5, 60) : null,
    );
  });

  const stepCount = randomInt(rng, 1, 6);
  const steps: LithiumLoadStep[] = [];
  let cursor = 0;
  for (let index = 0; index < stepCount; index += 1) {
    const duration = randomInt(rng, 5, 100);
    steps.push(step(cursor, cursor + duration, randomInt(rng, 1, 800)));
    cursor += duration;
  }

  return evaluation({
    map,
    steps,
    currentSteps: steps.map((entry) => step(entry.startTime, entry.endTime, entry.amperes)),
    moduleAh,
    ratedAhSoFar,
    startingCharge,
    endOfLifeFraction,
    coldFraction,
    designMargin,
    designTemperatureC: 0,
    recoverySeconds: null,
  });
}
