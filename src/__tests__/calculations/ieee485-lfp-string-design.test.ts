/**
 * EBATT-942 Sprint 2 — the engine carries the advisory cell-count check and the
 * new inputs never change the sizing (SPEC §5 S2 cases 1-4).
 *
 * The engine and the bridge both `import "server-only"`, which throws outside a
 * react-server condition. MUST precede the subject imports.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

const DESIGN_MARGIN = 1.15;

/** One DC load. `power` is KILOWATTS (the engine multiplies by 1000). */
function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

function sizeLithium(
  loads: LoadStep[],
  options: {
    systemVoltage?: number;
    temperature?: number;
    voltageInputs?: RawVoltageWindowFields;
    query?: LithiumSizingQuery;
  } = {},
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "lithium",
    options.temperature ?? 25,
    DESIGN_MARGIN,
    options.systemVoltage ?? 48,
    undefined,
    options.voltageInputs,
    undefined,
    "no-model",
    undefined,
    options.query,
  );
  expect(r, "engine returned null for lithium").not.toBeNull();
  return r!;
}

/** The block without the EBATT-942 field, for the advisory deep-equal. */
function withoutStringDesign(block: IEEE485LithiumSizing): Omit<IEEE485LithiumSizing, "stringDesign"> {
  const copy = { ...block };
  delete copy.stringDesign;
  return copy;
}

/** The #3076 case: one 0.4992 kW DC load over 0-480 min at 48 V, 15 cells. */
const case3076 = (): LoadStep[] => [dcLoad(1, 0.4992, 0, 480)];
const RA_FLOAT = { floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 };

describe("EBATT-942 engine — stringDesign wiring and the advisory proof", () => {
  it("should leave rated Ah, headline, governed check, racks and steps identical with and without the new inputs", () => {
    const without = sizeLithium(case3076(), { query: { cellsInSeries: 15 } });
    const withLimits = sizeLithium(case3076(), { query: { cellsInSeries: 15, ...RA_FLOAT } });
    const a = without.lithiumSizing!;
    const b = withLimits.lithiumSizing!;

    expect(withoutStringDesign(b)).toEqual(withoutStringDesign(a));
    expect(a.stringDesign).toBeDefined();
    expect(b.stringDesign).toBeDefined();
  });

  it("should report the RA case: a 54 V float over 15 cells is high at 3.60 V/cell and recommends 16", () => {
    const result = sizeLithium(case3076(), { query: { cellsInSeries: 15, ...RA_FLOAT } });
    const design = result.lithiumSizing!.stringDesign!;

    expect(design.checks.map((check) => check.id)).toEqual(["float", "charge-max", "cutoff"]);
    const float = design.checks.find((check) => check.id === "float")!;
    expect(float.status).toBe("high");
    expect(float.actualVpc).toBe(3.6);
    expect(design.options).toEqual({ minCells: 16, maxCells: 16 });
    expect(design.recommendedCells).toBe(16);
  });

  it("should mark all three checks not-checked and keep the result warnings unchanged when no limits are entered", () => {
    const without = sizeLithium(case3076(), { query: { cellsInSeries: 15 } });
    const design = without.lithiumSizing!.stringDesign!;

    expect(design.checks.map((check) => check.status)).toEqual([
      "not-checked",
      "not-checked",
      "not-checked",
    ]);
    expect(design.options).toBeNull();
    expect(design.recommendedCells).toBeNull();
    expect(design.warnings).toEqual([]);
    expect(without.warnings).toEqual(
      sizeLithium(case3076(), { query: { cellsInSeries: 15 } }).warnings,
    );
  });

  it("should reach the charge-maximum check from the root maxChargeVoltage", () => {
    const result = sizeLithium(case3076(), {
      voltageInputs: { maxChargeVoltage: 58.4 },
      query: { cellsInSeries: 16, cellChargeMaxV: 3.6 },
    });
    const charge = result.lithiumSizing!.stringDesign!.checks.find(
      (check) => check.id === "charge-max",
    )!;
    expect(charge.status).toBe("high");
    expect(charge.actualVpc).toBe(3.65);
  });

  it("should reach the cut-off check from the root minOperatingVoltage", () => {
    const result = sizeLithium(case3076(), {
      voltageInputs: { minOperatingVoltage: 44 },
      query: { cellsInSeries: 15, cellCutoffV: 3.0 },
    });
    const cutoff = result.lithiumSizing!.stringDesign!.checks.find(
      (check) => check.id === "cutoff",
    )!;
    expect(cutoff.status).toBe("low");
    expect(cutoff.actualVpc).toBe(2.933);
  });
});
