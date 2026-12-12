/**
 * EBATT-776 (PRD Z1): the client's one load-current formula and the seeded row.
 *
 * `withLoadCurrentsAt` is what the hook's voltage setter runs on every load, so
 * a project voltage set by hydration recomputes each `current`. These cases pin
 * the formula, the empty/unparseable fallback, that the input is never mutated,
 * and that the seed's literal `current` is its value at the fallback voltage.
 */
import { describe, it, expect } from "vitest";
import {
  FALLBACK_SYSTEM_VOLTAGE_V,
  SEEDED_DC_LOAD,
  loadCurrentAmps,
  withLoadCurrentsAt,
} from "@/lib/calculations/shared/load-current";
import type { LoadStep } from "@/lib/calculations/shared/types";

const SEED_DRIFT_TOLERANCE_A = 0.005;

function seededRows(): LoadStep[] {
  return [{ id: 1, ...SEEDED_DC_LOAD }];
}

describe("loadCurrentAmps", () => {
  it("should give kW × 1000 / V for a DC load", () => {
    expect(loadCurrentAmps(10, 125, "dc")).toBe(80);
  });

  it("should apply power factor and inverter efficiency for an AC load", () => {
    expect(loadCurrentAmps(10, 125, "ac", 0.8, 0.92)).toBeCloseTo(
      (10 * 0.8 * 1000) / (125 * 0.92),
      9,
    );
  });
});

describe("withLoadCurrentsAt", () => {
  it("should recompute current at the new voltage and leave the input unchanged", () => {
    const rows = seededRows();
    const before = structuredClone(rows);

    const out = withLoadCurrentsAt(rows, "125");

    expect(out).toHaveLength(1);
    expect(out[0].current).toBe(80);
    const { current: _outCurrent, ...outRest } = out[0];
    const { current: _inCurrent, ...inRest } = rows[0];
    expect(outRest).toEqual(inRest);
    expect(rows).toEqual(before);
    expect(out[0]).not.toBe(rows[0]);
  });

  it("should fall back to the default voltage for an empty or unparseable value", () => {
    const expected = loadCurrentAmps(SEEDED_DC_LOAD.power, FALLBACK_SYSTEM_VOLTAGE_V, "dc");
    expect(withLoadCurrentsAt(seededRows(), "")[0].current).toBe(expected);
    expect(withLoadCurrentsAt(seededRows(), "abc")[0].current).toBe(expected);
  });
});

describe("SEEDED_DC_LOAD", () => {
  it("should carry the current its power draws at the fallback voltage", () => {
    const derived = loadCurrentAmps(SEEDED_DC_LOAD.power, FALLBACK_SYSTEM_VOLTAGE_V, "dc");
    expect(Math.abs(SEEDED_DC_LOAD.current - derived)).toBeLessThan(SEED_DRIFT_TOLERANCE_A);
  });
});
