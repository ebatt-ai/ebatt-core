/**
 * EBATT-912 Sprint 3 — the engine's early lithium branch and the LFP-1 bridge.
 *
 * The engine stops sizing lithium by the IEEE 485 section method: it returns
 * before the walk, builds two duty-cycle period lists, and composes the neutral
 * result around `lithiumSizing` (SPEC §4.3-§4.5, §5 Sprint 3 cases 7-12).
 */
import { describe, it, expect, vi } from "vitest";

// The engine and the bridge both `import "server-only"`, which throws outside a
// react-server condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { LithiumSizingInputError } from "@/lib/calculations/shared/lithium-sizing-types";
import type {
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";
import type { RawVoltageWindowFields } from "@/lib/calculations/shared/voltage-window-inputs";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): LoadStep {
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

const ROW1: LoadStep[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const ROW2: LoadStep[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];
const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

function sizeLithium(
  loads: LoadStep[],
  systemVoltage: number,
  options: {
    temperature?: number;
    designMargin?: number;
    agingFactor?: number;
    voltageInputs?: RawVoltageWindowFields;
    query?: LithiumSizingQuery;
  } = {},
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "lithium",
    options.temperature ?? 25,
    options.designMargin ?? 1.15,
    systemVoltage,
    options.agingFactor,
    options.voltageInputs,
    undefined,
    "no-model",
    undefined,
    options.query,
  );
  expect(r, `engine returned null for lithium @ ${systemVoltage} V`).not.toBeNull();
  return r!;
}

describe("engine lithium branch — neutral periods and the block", () => {
  it("returns every period with neutral section fields and preserved duty-cycle fields", () => {
    const r = sizeLithium(ROW6, 115.2, { designMargin: 1.15 });
    expect(r.periods).toHaveLength(2);
    for (const period of r.periods) {
      expect(period.Kt).toBe(1);
      expect(period.timeToEnd).toBe(0);
      expect(period.cellSizeContribution).toBe(0);
      expect(period.cumulativeCellSize).toBe(0);
      expect(period.ktFloorApplied).toBe(false);
      expect(period.ktLongEndClampApplied).toBe(false);
    }
    expect(r.periods[0].startTime).toBe(0);
    expect(r.periods[0].endTime).toBe(60);
    expect(r.periods[0].loadAtEnd).toBeCloseTo(10, 10);
    expect(r.periods[1].loadAtEnd).toBeCloseTo(300, 10);
    expect(r.worstCasePeriod).toBe(0);
    expect(r.worstCaseKtPeriod).toBe(0);
  });

  it("builds the ampere-hour list at cells x 3.2 V and the current list at min operating voltage", () => {
    const r = sizeLithium(ROW1, 48, {
      designMargin: 1.15,
      voltageInputs: { minOperatingVoltage: 44 },
    });
    const block = r.lithiumSizing!;
    expect(block.ampereHourVoltage).toBe(48);
    expect(block.currentCheckVoltage).toBe(44);
    expect(block.steps).toHaveLength(2);
    expect(block.currentSteps).toHaveLength(2);
    expect(block.steps[0].amperes).toBeCloseTo(2000 / 48, 10);
    expect(block.currentSteps[0].amperes).toBeCloseTo(2000 / 44, 10);
    expect(block.steps[1].amperes).toBeCloseTo(120 / 48, 10);
    expect(block.currentSteps[1].amperes).toBeCloseTo(120 / 44, 10);
    block.steps.forEach((step, index) => {
      expect(block.currentSteps[index].startTime).toBe(step.startTime);
      expect(block.currentSteps[index].endTime).toBe(step.endTime);
    });
  });

  it("uses the ampere-hour voltage for the current check when no minimum is entered", () => {
    const r = sizeLithium(ROW1, 48);
    const block = r.lithiumSizing!;
    expect(block.currentCheckVoltage).toBe(block.ampereHourVoltage);
    expect(block.voltageNote).toBe(
      "Bus voltage under the last load: not checked.",
    );
  });
});

describe("engine lithium branch — the voltage disclosure (SPEC §4.5)", () => {
  it("names the current-check bus when the minimum is above 3.00 V per cell", () => {
    const r = sizeLithium(ROW1, 48, {
      designMargin: 1.15,
      voltageInputs: { minOperatingVoltage: 48 },
    });
    const block = r.lithiumSizing!;
    expect(block.currentCheckVoltage).toBe(48);
    expect(block.voltageNote).toContain("Current check at 48.00 V bus");
    expect(block.voltageNote).toContain("3.20 V per cell");
    const warning = r.warnings.find((w) => w.includes("3.20 V per cell"));
    expect(warning).toBeDefined();
    expect(warning).toContain("95% usable figure may not be reachable");
  });

  it("emits no usable-figure warning at 44 V minimum (2.93 V per cell)", () => {
    const r = sizeLithium(ROW1, 48, {
      designMargin: 1.15,
      voltageInputs: { minOperatingVoltage: 44 },
    });
    expect(r.warnings).toEqual([]);
  });
});

describe("engine lithium branch — aging, end-of-life and cold (SPEC §5 cases 9-10)", () => {
  it("maps an aging override to endOfLifeFraction 1 / override, source entered", () => {
    const r = sizeLithium(ROW2, 115.2, { agingFactor: 1.25 });
    expect(r.lithiumSizing!.factors.endOfLifeFraction).toEqual({
      value: 0.8,
      source: "entered",
    });
  });

  it("uses an entered endOfLifeFraction and lets it win over the aging override", () => {
    const entered = sizeLithium(ROW2, 115.2, {
      query: { endOfLifeFraction: 0.7 },
    });
    expect(entered.lithiumSizing!.factors.endOfLifeFraction).toEqual({
      value: 0.7,
      source: "entered",
    });
    const both = sizeLithium(ROW2, 115.2, {
      agingFactor: 1.25,
      query: { endOfLifeFraction: 0.7 },
    });
    expect(both.lithiumSizing!.factors.endOfLifeFraction).toEqual({
      value: 0.7,
      source: "entered",
    });
  });

  it("normalises an absent cold figure to 1.00 below 20 °C with both provisional stamps", () => {
    const r = sizeLithium(ROW2, 115.2, { temperature: 5, designMargin: 1.1 });
    const block = r.lithiumSizing!;
    expect(r.requiredCellCapacity).toBe(235);
    expect(block.provisional).toBe(
      "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
    expect(block.factors.coldCapacityFraction).toEqual({
      value: 1,
      source: "default",
    });
  });

  it("applies an entered 70 % cold fraction with the current-derate stamp", () => {
    const r = sizeLithium(ROW2, 115.2, {
      temperature: 5,
      designMargin: 1.1,
      query: { coldCapacityFraction: 0.7 },
    });
    expect(r.requiredCellCapacity).toBe(335);
    expect(r.lithiumSizing!.provisional).toBe("current rating not derated for temperature; continuous current rating not entered; 1 C assumed");
    expect(r.lithiumSizing!.factors.coldCapacityFraction).toEqual({
      value: 0.7,
      source: "entered",
    });
  });

  it("applies an entered 100 % cold fraction with the current-derate stamp and source entered", () => {
    const r = sizeLithium(ROW2, 115.2, {
      temperature: 5,
      designMargin: 1.1,
      query: { coldCapacityFraction: 1 },
    });
    expect(r.requiredCellCapacity).toBe(235);
    expect(r.lithiumSizing!.provisional).toBe("current rating not derated for temperature; continuous current rating not entered; 1 C assumed");
    expect(r.lithiumSizing!.factors.coldCapacityFraction).toEqual({
      value: 1,
      source: "entered",
    });
  });
});

describe("engine lithium branch — cell count (SPEC §5 case 11)", () => {
  it("defaults to the system voltage at 3.2 V per cell", () => {
    expect(sizeLithium(ROW1, 48).cellsInSeries).toBe(15);
    expect(sizeLithium(ROW2, 115.2).cellsInSeries).toBe(36);
  });

  it("takes an entered 16-cell count at 51.2 V and sizes 453 Ah", () => {
    const r = sizeLithium(ROW1, 51.2, {
      designMargin: 1.1,
      query: { cellsInSeries: 16 },
    });
    const block = r.lithiumSizing!;
    expect(r.cellsInSeries).toBe(16);
    expect(block.cellsInSeries).toBe(16);
    expect(block.ratedAhOneDecimal).toBe(452.4);
    expect(r.requiredCellCapacity).toBe(453);
  });
});

describe("engine lithium branch — refusals and non-lithium isolation", () => {
  it("throws LithiumSizingInputError when the current-check bus is non-positive", () => {
    expect(() =>
      sizeLithium(ROW1, 48, {
        voltageInputs: { minOperatingVoltage: 3, cableVoltageDrop: 3 },
      }),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      sizeLithium(ROW1, 48, {
        voltageInputs: { minOperatingVoltage: 3, cableVoltageDrop: 3 },
      }),
    ).toThrow(/minOperatingVoltage less cableVoltageDrop must be positive/);
  });

  it("leaves a VRLA result at its 28 keys with no lithiumSizing key", () => {
    const r = calculateIEEE485BatterySize(
      [dcLoad(1, 0.5, 0, 480)],
      "vrla",
      25,
      1.15,
      48,
    );
    expect(r).not.toBeNull();
    expect(Object.keys(r!)).toHaveLength(28);
    expect("lithiumSizing" in r!).toBe(false);
  });
});
