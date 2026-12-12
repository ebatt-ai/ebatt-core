/**
 * EBATT-804 — IEEE 485 Table 1 capacity-basis conversion.
 * Cross-checks the module's two factors against the committed table
 * (`temperature-correction-table.ts`), which is server-only, so `server-only`
 * is mocked here (precedent: `ieee485-temperature-table.test.ts`).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  TEMPERATURE_CORRECTION_TABLE,
} from "@/lib/calculations/server/tables/temperature-correction-table";
import {
  REFERENCE_TEMPERATURE_CELSIUS,
  MAX_REFERENCE_BASIS_FACTOR,
  referenceBasisFactor,
  capacityAtReferenceBasis,
  rateMapAtReferenceBasis,
} from "@/lib/batteries/capacity-basis";
import type { DischargeRateMap } from "@/lib/batteries/schemas";

describe("EBATT-804 capacity basis — Table 1 factors", () => {
  it("converts a 20 °C VLA rating and leaves 25 °C, null and untabulated temperatures alone", () => {
    expect(capacityAtReferenceBasis(168, 20, "VLA")).toBeCloseTo(177.408, 6);
    expect(capacityAtReferenceBasis(168, 25, "VLA")).toBe(168);
    expect(capacityAtReferenceBasis(168, null, "VLA")).toBe(168);
    expect(capacityAtReferenceBasis(168, undefined, "VLA")).toBe(168);
    // Only 20 °C and 25 °C are tabulated; never interpolate a factor Table 1 does not print.
    expect(capacityAtReferenceBasis(168, 22, "VLA")).toBe(168);
  });

  it("is scoped to VLA: a VRLA or NiCd row at 20 °C is unchanged", () => {
    expect(referenceBasisFactor(20, "VRLA")).toBe(1);
    expect(referenceBasisFactor(20, "NiCd")).toBe(1);
    expect(capacityAtReferenceBasis(168, 20, "VRLA")).toBe(168);
    expect(capacityAtReferenceBasis(168, 20, "NiCd")).toBe(168);
    expect(referenceBasisFactor(20, null)).toBe(1);
  });

  it("scales every ampacity in the map at 20 °C and returns the same map at 25 °C", () => {
    const rates: DischargeRateMap = {
      "1.8": { "30": 107, "60": 100 },
      "1.75": { "480": 19.3 },
    };
    const converted = rateMapAtReferenceBasis(rates, 20, "VLA");
    expect(converted["1.8"]["30"]).toBeCloseTo(112.992, 6);
    expect(converted["1.8"]["60"]).toBeCloseTo(105.6, 6);
    expect(converted["1.75"]["480"]).toBeCloseTo(20.3808, 6);
    // A new map: the published one is not mutated.
    expect(rates["1.8"]["30"]).toBe(107);
    expect(converted).not.toBe(rates);

    // Factor 1 returns the same reference, so the served row's map is reused.
    expect(rateMapAtReferenceBasis(rates, 25, "VLA")).toBe(rates);
    expect(rateMapAtReferenceBasis(rates, 20, "VRLA")).toBe(rates);
    expect(rateMapAtReferenceBasis(rates, null, "VLA")).toBe(rates);
  });

  it("matches the committed Table 1 rows it transcribes, and MAX is their largest factor", () => {
    const row = (celsius: number): number => {
      const found = TEMPERATURE_CORRECTION_TABLE.find((r) => r.celsius === celsius);
      if (found === undefined) throw new Error(`Table 1 has no ${celsius} °C row`);
      return found.factor;
    };
    expect(referenceBasisFactor(20, "VLA")).toBe(row(20));
    expect(referenceBasisFactor(25, "VLA")).toBe(row(25));
    expect(REFERENCE_TEMPERATURE_CELSIUS).toBe(25);
    expect(MAX_REFERENCE_BASIS_FACTOR).toBe(Math.max(row(20), row(25)));
    expect(MAX_REFERENCE_BASIS_FACTOR).toBe(1.056);
  });
});
