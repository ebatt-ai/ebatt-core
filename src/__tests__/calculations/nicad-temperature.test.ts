/**
 * EBATT-964 Sprint 2 — pin the NiCd derating resolvers against the spec.
 *
 * The table is retyped here independently (never imported from the module and compared to itself),
 * so an accidental edit to `derating-data.ts` or the interpolation fails loudly.
 */
import { describe, expect, it, vi } from "vitest";

// The module carries `import 'server-only'`, which throws outside a react-server condition.
// MUST precede the module import.
vi.mock("server-only", () => ({}));

import {
  DERATING_TEMPERATURES_C,
} from "@/lib/calculations/server/nicad/derating-data";
import {
  nicadPerformanceFactor,
  resolveNicadDerating,
} from "@/lib/calculations/server/nicad/temperature";
import {
  NicadSizingInputError,
  type NicadPocketPlateType,
} from "@/lib/calculations/shared/nicad-method";

/** SPEC 2.3, retyped: plate, minutes, then one factor per DERATING_TEMPERATURES_C entry. */
const SPEC_TABLE: Readonly<Record<NicadPocketPlateType, readonly (readonly number[])[]>> = {
  L: [
    [60, 0.5, 0.58, 0.66, 0.73, 0.8, 0.86, 0.92, 0.96, 1.0],
    [300, 0.67, 0.74, 0.8, 0.85, 0.9, 0.94, 0.98, 1.0, 1.0],
  ],
  M: [
    [15, 0.5, 0.57, 0.64, 0.71, 0.77, 0.83, 0.89, 0.95, 1.0],
    [60, 0.58, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0],
    [300, 0.74, 0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 1.0, 1.0],
  ],
  H: [
    [1, 0.49, 0.55, 0.62, 0.68, 0.75, 0.81, 0.88, 0.94, 1.0],
    [30, 0.59, 0.65, 0.71, 0.77, 0.83, 0.88, 0.94, 0.99, 1.0],
    [300, 0.79, 0.84, 0.89, 0.93, 0.96, 0.98, 0.99, 1.0, 1.0],
  ],
};

const PLATES: readonly NicadPocketPlateType[] = ["L", "M", "H"];
const ALL_PLATES: readonly (NicadPocketPlateType | "unknown")[] = ["L", "M", "H", "unknown"];
const FASTEST_MINUTES: Readonly<Record<NicadPocketPlateType, number>> = { L: 60, M: 15, H: 1 };
const TIME_GRID = [0.5, 1, 5, 15, 30, 60, 90, 120, 300, 480, 600] as const;

const COLD_MESSAGE =
  "NiCd sizing below -20 °C needs a special electrolyte and the battery manufacturer's own data; " +
  "eBatt does not size it.";
const SINTERED_MESSAGE =
  "No published temperature derating is held for sintered plate NiCd cells; below 20 °C use the " +
  "battery manufacturer's own data.";

describe("nicadPerformanceFactor (EBATT-964 Sprint 2)", () => {
  it("returns every spec 2.3 cell exactly", () => {
    for (const plate of PLATES) {
      for (const [minutes, ...factors] of SPEC_TABLE[plate]) {
        factors.forEach((factor, index) => {
          expect(
            nicadPerformanceFactor(plate, DERATING_TEMPERATURES_C[index], minutes),
            `${plate} at ${DERATING_TEMPERATURES_C[index]}`,
          ).toBe(factor);
        });
      }
    }
  });

  it("interpolates linearly in temperature: L, -12.5 °C, 60 min = 0.62", () => {
    expect(nicadPerformanceFactor("L", -12.5, 60)).toBeCloseTo(0.62, 10);
  });

  it("interpolates linearly in the logarithm of time: L, 0 °C, 90 min", () => {
    expect(nicadPerformanceFactor("L", 0, 90)).toBeCloseTo(0.825193, 6);
  });

  it("holds the last curve above its last published time: L, 0 °C, 480 min = 300 min value", () => {
    expect(nicadPerformanceFactor("L", 0, 480)).toBe(
      nicadPerformanceFactor("L", 0, 300),
    );
    expect(nicadPerformanceFactor("L", 0, 480)).toBe(0.9);
  });

  it("uses the lowest published factor below the fastest curve: L, 0 °C, 5 min = 0.77", () => {
    expect(nicadPerformanceFactor("L", 0, 5)).toBe(0.77);
    const derating = resolveNicadDerating(0, "L");
    expect(derating?.beyondFastestCurve(5)).toBe(true);
    expect(derating?.beyondFastestCurve(60)).toBe(false);
  });

  it("has no jump at a plate type's fastest-curve boundary", () => {
    for (const plate of PLATES) {
      const boundary = FASTEST_MINUTES[plate];
      for (const temperatureC of DERATING_TEMPERATURES_C) {
        const below = nicadPerformanceFactor(plate, temperatureC, boundary - 0.001);
        const above = nicadPerformanceFactor(plate, temperatureC, boundary + 0.001);
        expect(
          Math.abs(above - below),
          `${plate} at ${temperatureC} °C, around ${boundary} min`,
        ).toBeLessThan(0.011);
      }
    }
  });

  it("never credits unknown with more than L, M or H", () => {
    for (const temperatureC of DERATING_TEMPERATURES_C) {
      for (const minutes of TIME_GRID) {
        const unknown = nicadPerformanceFactor("unknown", temperatureC, minutes);
        for (const plate of PLATES) {
          expect(
            unknown,
            `unknown above ${plate} at ${temperatureC} °C / ${minutes} min`,
          ).toBeLessThanOrEqual(nicadPerformanceFactor(plate, temperatureC, minutes));
        }
      }
    }
  });

  it("never falls as time grows, for every plate type and temperature", () => {
    for (const plate of ALL_PLATES) {
      for (const temperatureC of DERATING_TEMPERATURES_C) {
        let previous = nicadPerformanceFactor(plate, temperatureC, TIME_GRID[0]);
        for (const minutes of TIME_GRID.slice(1)) {
          const current = nicadPerformanceFactor(plate, temperatureC, minutes);
          expect(
            current,
            `${plate} at ${temperatureC} °C fell at ${minutes} min`,
          ).toBeGreaterThanOrEqual(previous);
          previous = current;
        }
      }
    }
  });

  it("keeps Tt at or above 1 everywhere and 2.00 at L, -20 °C, 60 min", () => {
    for (const plate of PLATES) {
      const derating = resolveNicadDerating(-10, plate);
      expect(derating).toBeDefined();
      for (const temperatureC of DERATING_TEMPERATURES_C) {
        const at = resolveNicadDerating(temperatureC, plate);
        if (at === undefined) continue;
        for (const minutes of TIME_GRID) {
          expect(
            at.resolveTt(minutes),
            `${plate} Tt at ${temperatureC} °C / ${minutes} min`,
          ).toBeGreaterThanOrEqual(1);
        }
      }
    }
    expect(resolveNicadDerating(-20, "L")?.resolveTt(60)).toBeCloseTo(2.0, 10);
  });
});

describe("resolveNicadDerating (EBATT-964 Sprint 2)", () => {
  it("returns undefined at and above 20 °C", () => {
    expect(resolveNicadDerating(20, "L")).toBeUndefined();
    expect(resolveNicadDerating(25, "M")).toBeUndefined();
    expect(resolveNicadDerating(60, "H")).toBeUndefined();
    expect(resolveNicadDerating(20, "sintered")).toBeUndefined();
  });

  it("sizes at -20 °C", () => {
    expect(resolveNicadDerating(-20, "L")).toBeDefined();
  });

  it("refuses a non-finite temperature, below -20 °C, and sintered below 20 °C", () => {
    expect(() => resolveNicadDerating(-20.1, "L")).toThrow(NicadSizingInputError);
    expect(() => resolveNicadDerating(Number.NaN, "L")).toThrow(NicadSizingInputError);
    expect(() => resolveNicadDerating(19.9, "sintered")).toThrow(NicadSizingInputError);
  });

  it("states the two refusals exactly", () => {
    expect(() => resolveNicadDerating(-25, "L")).toThrow(COLD_MESSAGE);
    expect(() => resolveNicadDerating(19.9, "sintered")).toThrow(SINTERED_MESSAGE);
  });

  it("reports the unknown plate's fastest curve as the 1-minute curve", () => {
    const derating = resolveNicadDerating(0, "unknown");
    expect(derating?.plate).toBe("unknown");
    expect(derating?.beyondFastestCurve(0.5)).toBe(true);
    expect(derating?.beyondFastestCurve(1)).toBe(false);
  });
});
