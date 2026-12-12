/**
 * EBATT-938 Sprint 3 — current rating by temperature (ADR-077 amendment rule 1).
 *
 * The resolver selects the row at the highest temperature at or below the design
 * temperature (no interpolation), refuses a table beside an entered single
 * rating and malformed rows, and the composed result discloses the applied row.
 */
import { describe, it, expect, vi } from "vitest";

// The engine, the bridge and the new modules `import "server-only"`, which
// throws outside a react-server condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  COLD_PROVISIONAL_THRESHOLD_C,
  PROVISIONAL_NO_COLD,
  PROVISIONAL_NO_CURRENT_DERATE,
  roundToOneDecimal,
  sizeLithiumStandby,
} from "@/lib/calculations/server/lithium/capacity-sizing";
import { resolveCurrentRating } from "@/lib/calculations/server/lithium/current-rating";
import {
  LithiumSizingInputError,
  type LithiumSizingFactors,
  type LithiumSizingInput,
  type LithiumTemperatureRating,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

/** ADR-077 defaults from SPEC §4.4. */
const DEFAULT_FACTORS: LithiumSizingFactors = {
  designMargin: { value: 0.1, source: "default" },
  usableFraction: { value: 0.95, source: "default" },
  coldCapacityFraction: { value: null, source: "default" },
  endOfLifeFraction: { value: 0.8, source: "default" },
  continuousC: { value: 1, source: "default" },
  shortTimeTiers: { value: [], source: "default" },
  recoverySeconds: { value: null, source: "default" },
  lowChargeContinuousC: { value: null, source: "default" },
  rackAh: { value: 100, source: "default" },
};

const TABLE: readonly LithiumTemperatureRating[] = [
  { temperatureC: 0, continuousC: 0.5 },
  { temperatureC: 25, continuousC: 1 },
];

function makeInput(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingInput {
  return {
    steps: [{ startTime: 0, endTime: 60, amperes: 10 }],
    cellsInSeries: 15,
    systemVoltage: 48,
    temperatureC: 25,
    factors: { ...DEFAULT_FACTORS },
    ...overrides,
  };
}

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

const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

describe("resolveCurrentRating", () => {
  it("returns the LFP-1 factor and writes no table factor when no table is sent", () => {
    expect(resolveCurrentRating(makeInput())).toEqual({
      continuousC: 1,
      source: "default",
      table: null,
      appliedAtC: null,
    });

    const result = sizeLithiumStandby(makeInput());
    expect(result.factors.currentRatingByTemperature).toBeUndefined();
    expect(result.factors.currentRatingAppliedAtC).toBeUndefined();
  });

  it("applies the 0 °C row at 10 °C, writes the factors and discloses the applied row", () => {
    const input = makeInput({ temperatureC: 10, currentRatingByTemperature: TABLE });
    expect(resolveCurrentRating(input)).toEqual({
      continuousC: 0.5,
      source: "entered",
      table: TABLE,
      appliedAtC: 0,
    });

    const result = sizeLithiumStandby(input);
    expect(result.factors.continuousC).toEqual({ value: 0.5, source: "entered" });
    expect(result.factors.currentRatingAppliedAtC).toEqual({ value: 0, source: "entered" });
    expect(result.factors.currentRatingByTemperature).toEqual({ value: TABLE, source: "entered" });
    expect(result.working.current).toContain("/ 0.5 C");
  });

  it("selects at or below the design temperature with no interpolation", () => {
    const at25 = resolveCurrentRating(makeInput({ temperatureC: 25, currentRatingByTemperature: TABLE }));
    expect(at25.continuousC).toBe(1);
    expect(at25.appliedAtC).toBe(25);

    const at0 = resolveCurrentRating(makeInput({ temperatureC: 0, currentRatingByTemperature: TABLE }));
    expect(at0.continuousC).toBe(0.5);
    expect(at0.appliedAtC).toBe(0);

    const at10 = resolveCurrentRating(makeInput({ temperatureC: 10, currentRatingByTemperature: TABLE }));
    expect(at10.continuousC).toBe(0.5);
    expect(at10.appliedAtC).toBe(0);
  });

  it("refuses a design temperature below the coldest row, naming both temperatures", () => {
    expect(() =>
      sizeLithiumStandby(makeInput({ temperatureC: -5, currentRatingByTemperature: TABLE })),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      sizeLithiumStandby(makeInput({ temperatureC: -5, currentRatingByTemperature: TABLE })),
    ).toThrow(/below the coldest current-rating row 0 °C/);
  });

  it("refuses a table beside an entered continuousC, duplicates, too many rows and non-positive ratings", () => {
    const entered: LithiumSizingFactors = {
      ...DEFAULT_FACTORS,
      continuousC: { value: 1, source: "entered" },
    };
    expect(() =>
      sizeLithiumStandby(makeInput({ currentRatingByTemperature: TABLE, factors: entered })),
    ).toThrow(/not both/);

    expect(() =>
      resolveCurrentRating(
        makeInput({
          currentRatingByTemperature: [
            { temperatureC: 0, continuousC: 0.5 },
            { temperatureC: 0, continuousC: 1 },
          ],
        }),
      ),
    ).toThrow(/repeats 0 °C/);

    const sevenRows: LithiumTemperatureRating[] = Array.from({ length: 7 }, (_, i) => ({
      temperatureC: i,
      continuousC: 1,
    }));
    expect(() =>
      resolveCurrentRating(makeInput({ currentRatingByTemperature: sevenRows })),
    ).toThrow(/at most 6 rows/);

    expect(() =>
      resolveCurrentRating(makeInput({ currentRatingByTemperature: [{ temperatureC: 0, continuousC: 0 }] })),
    ).toThrow(/positive C rating/);
  });

  it("suppresses the below-20 °C default-rating stamp when a table applies", () => {
    const result = sizeLithiumStandby(makeInput({ temperatureC: 10, currentRatingByTemperature: TABLE }));
    expect(result.provisional).toBe(PROVISIONAL_NO_COLD);
    expect(result.provisional).not.toContain(PROVISIONAL_NO_CURRENT_DERATE);
  });
});

describe("the moved result-assembly exports still resolve from capacity-sizing", () => {
  it("re-exports the provisional constants and roundToOneDecimal", () => {
    expect(COLD_PROVISIONAL_THRESHOLD_C).toBe(20);
    expect(PROVISIONAL_NO_COLD).toBe("no cold derate applied");
    expect(PROVISIONAL_NO_CURRENT_DERATE).toBe("current rating not derated for temperature");
    expect(roundToOneDecimal(1.234)).toBe(1.2);
  });
});

describe("engine-bridge pass-through", () => {
  it("forwards currentRatingByTemperature into the sizing result", () => {
    const result: IEEE485Result | null = calculateIEEE485BatterySize(
      ROW6,
      "lithium",
      10,
      1.15,
      48,
      undefined,
      undefined,
      undefined,
      "no-model",
      undefined,
      { currentRatingByTemperature: TABLE },
    );
    expect(result).not.toBeNull();
    const block = result!.lithiumSizing!;
    expect(block.factors.continuousC).toEqual({ value: 0.5, source: "entered" });
    expect(block.factors.currentRatingAppliedAtC).toEqual({ value: 0, source: "entered" });
  });
});
