import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { dailyEnergyWh } from "@/lib/calculations/server/raps/daily-load";
import {
  sizeDailyDepth,
  sizeEnergyStorage,
  type CapacityCheckInput,
} from "@/lib/calculations/server/raps/energy-storage";
import { RapsSizingInputError } from "@/lib/calculations/shared/raps-types";

function makeInput(overrides: Partial<CapacityCheckInput> = {}): CapacityCheckInput {
  return {
    dailyEnergyWh: 12_000,
    daysOfAutonomy: 3,
    systemVoltage: 48,
    designMargin: 0,
    depthFraction: 0.5,
    temperatureFactor: 1,
    generator: false,
    ...overrides,
  };
}

describe("dailyEnergyWh", () => {
  it("should sum a 500 W continuous day to 12,000 Wh", () => {
    expect(dailyEnergyWh([{ startMinute: 0, endMinute: 1440, watts: 500 }])).toBe(12_000);
  });

  it("should sum a two-step day to 18,000 Wh", () => {
    expect(
      dailyEnergyWh([
        { startMinute: 0, endMinute: 720, watts: 1_000 },
        { startMinute: 720, endMinute: 1440, watts: 500 },
      ]),
    ).toBe(18_000);
  });

  it("should accept an unsorted profile without mutating the caller's array", () => {
    const steps = [
      { startMinute: 720, endMinute: 1440, watts: 500 },
      { startMinute: 0, endMinute: 720, watts: 1_000 },
    ];
    expect(dailyEnergyWh(steps)).toBe(18_000);
    expect(steps[0].startMinute).toBe(720);
  });

  it("should throw RapsSizingInputError on a non-positive step", () => {
    expect(() => dailyEnergyWh([{ startMinute: 0, endMinute: 60, watts: 0 }])).toThrow(
      RapsSizingInputError,
    );
  });

  it("should throw RapsSizingInputError on overlapping steps", () => {
    expect(() =>
      dailyEnergyWh([
        { startMinute: 0, endMinute: 720, watts: 1_000 },
        { startMinute: 600, endMinute: 1440, watts: 500 },
      ]),
    ).toThrow(RapsSizingInputError);
  });
});

describe("sizeEnergyStorage", () => {
  it("should size 12,000 Wh / 3 d / 48 V / 0.5 / 1.00 at 1,500 Ah (3.4.7.3 + 3.4.7.6)", () => {
    const check = sizeEnergyStorage(makeInput());
    expect(check.requiredAh).toBeCloseTo(1_500, 9);
    expect(check.clause).toBe("3.4.7.3");
    expect(check.clauses).toEqual(["3.4.7.3", "3.4.7.6"]);
    expect(check.detail).toBe(
      "12000.0 Wh x 3 d x 1.00 / (48 V x 0.50 x 1.00) = 1500.0 Ah",
    );
  });

  it("should size 1,875 Ah at a 0.8 temperature factor", () => {
    expect(sizeEnergyStorage(makeInput({ temperatureFactor: 0.8 })).requiredAh).toBeCloseTo(
      1_875,
      9,
    );
  });

  it("should add clause 3.4.7.7 when a generator is present", () => {
    const check = sizeEnergyStorage(makeInput({ generator: true }));
    expect(check.clause).toBe("3.4.7.3");
    expect(check.clauses).toEqual(["3.4.7.3", "3.4.7.6", "3.4.7.7"]);
  });

  it("should throw RapsSizingInputError on a zero depth fraction", () => {
    expect(() => sizeEnergyStorage(makeInput({ depthFraction: 0 }))).toThrow(
      RapsSizingInputError,
    );
  });
});

describe("sizeDailyDepth", () => {
  it("should size 12,000 Wh / 48 V / 0.2 / 1.00 at 1,250 Ah (3.4.7.5)", () => {
    const check = sizeDailyDepth(makeInput({ depthFraction: 0.2 }));
    expect(check.requiredAh).toBeCloseTo(1_250, 9);
    expect(check.clause).toBe("3.4.7.5");
    expect(check.clauses).toEqual(["3.4.7.5"]);
    expect(check.detail).toBe("12000.0 Wh x 1.00 / (48 V x 0.20 x 1.00) = 1250.0 Ah");
  });

  it("should throw RapsSizingInputError on a zero depth fraction", () => {
    expect(() => sizeDailyDepth(makeInput({ depthFraction: 0 }))).toThrow(
      RapsSizingInputError,
    );
  });
});
