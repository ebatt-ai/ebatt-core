/**
 * EBATT-938 Sprint 5: the declared cell chemistry rule (spec §4.4, §5 Sprint 5).
 * A declared LFP/LiFePO4 chemistry is normalised and disclosed with source
 * "entered"; any other chemistry is refused. Absent chemistry writes no factor
 * and the sized figures do not move.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { resolveCellChemistry } from "@/lib/calculations/server/lithium/operating-limits";
import { sizeLithiumStandby } from "@/lib/calculations/server/lithium/capacity-sizing";
import {
  LithiumSizingInputError,
  type LithiumSizingFactors,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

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

const ENTERED_LFP = { value: "LFP", source: "entered" } as const;

describe("resolveCellChemistry", () => {
  it("should default an absent chemistry to LFP, source default", () => {
    expect(resolveCellChemistry(makeInput())).toEqual({ value: "LFP", source: "default" });
  });

  it("should normalise LFP, lower/space-padded lfp and LiFePO4 to an entered LFP factor", () => {
    expect(resolveCellChemistry(makeInput({ cellChemistry: "LFP" }))).toEqual(ENTERED_LFP);
    expect(resolveCellChemistry(makeInput({ cellChemistry: " lfp " }))).toEqual(ENTERED_LFP);
    expect(resolveCellChemistry(makeInput({ cellChemistry: "LiFePO4" }))).toEqual(ENTERED_LFP);
  });

  it("should refuse NMC with the exact LFP-only message", () => {
    expect(() => resolveCellChemistry(makeInput({ cellChemistry: "NMC" }))).toThrow(
      LithiumSizingInputError,
    );
    expect(() => resolveCellChemistry(makeInput({ cellChemistry: "NMC" }))).toThrow(
      'Cell chemistry "NMC" is not sized by LFP-2: this method sizes LFP only',
    );
  });

  it("should refuse LTO as well", () => {
    expect(() => resolveCellChemistry(makeInput({ cellChemistry: "LTO" }))).toThrow(
      LithiumSizingInputError,
    );
  });
});

describe("sizeLithiumStandby — cell chemistry composition", () => {
  it("should write the entered LFP factor without moving the sized figure", () => {
    const withChemistry = sizeLithiumStandby(makeInput({ cellChemistry: "LFP" }));
    const without = sizeLithiumStandby(makeInput());
    expect(withChemistry.factors.cellChemistry).toEqual(ENTERED_LFP);
    expect(withChemistry.ratedAhOneDecimal).toBe(without.ratedAhOneDecimal);
  });

  it("should normalise LiFePO4 to the same entered factor", () => {
    const result = sizeLithiumStandby(makeInput({ cellChemistry: "LiFePO4" }));
    expect(result.factors.cellChemistry).toEqual(ENTERED_LFP);
  });

  it("should refuse NMC before composing a result", () => {
    expect(() => sizeLithiumStandby(makeInput({ cellChemistry: "NMC" }))).toThrow(
      LithiumSizingInputError,
    );
  });

  it("should compose the default LFP factor when none is declared without moving the figure", () => {
    const result = sizeLithiumStandby(makeInput());
    expect(result.factors.cellChemistry).toEqual({ value: "LFP", source: "default" });
    expect(result.ratedAhOneDecimal).toBe(
      sizeLithiumStandby(makeInput({ cellChemistry: "LFP" })).ratedAhOneDecimal,
    );
  });
});
