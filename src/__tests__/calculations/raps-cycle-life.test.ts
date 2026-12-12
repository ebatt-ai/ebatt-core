/**
 * EBATT-941 Sprint 4 (spec §5 case 10): cycle life reports not-checked,
 * not-covered, exceeded and ok, with deterministic details and the exceeded
 * warning on the public result.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { checkCycleLife } from "@/lib/calculations/server/raps/cycle-life";
import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import type {
  RapsCycleLifeInput,
  RapsSizingInput,
} from "@/lib/calculations/shared/raps-types";

const INSTALLED_AH = 2400;
const DAILY_ENERGY_WH = 18000;
const SYSTEM_VOLTAGE = 48;

function cycleLife(overrides: Partial<RapsCycleLifeInput> = {}): RapsCycleLifeInput {
  return {
    cycles: 1500,
    rateC: 0.5,
    temperatureC: 25,
    depthOfDischarge: 0.5,
    endOfHealthFraction: 0.8,
    ...overrides,
  };
}

function body(overrides: Partial<RapsSizingInput> = {}): RapsSizingInput {
  return {
    chemistry: "vrla",
    systemVoltage: SYSTEM_VOLTAGE,
    temperature: 25,
    dailyLoad: [],
    dailyDepthOfDischargeLimit: 0.2,
    ...overrides,
  };
}

function check(overrides: Partial<RapsSizingInput> = {}) {
  return checkCycleLife(
    body(overrides),
    INSTALLED_AH,
    DAILY_ENERGY_WH,
    SYSTEM_VOLTAGE,
  );
}

describe("checkCycleLife (ADR-078 ruling 5)", () => {
  it("reports not-checked when no cycle-life rating is entered", () => {
    const result = check();
    expect(result.status).toBe("not-checked");
    expect(result.detail).toBe("cycle life: not checked");
    expect(result.requiredCycles).toBeNull();
    expect(result.rating).toBeNull();
    expect(result.sizedDailyDepth).toBe(0.15625);
  });

  it("reports not-checked when the design life is absent", () => {
    const result = check({ cycleLife: cycleLife() });
    expect(result.status).toBe("not-checked");
    expect(result.detail).toBe("cycle life: design life not entered");
    expect(result.requiredCycles).toBeNull();
    expect(result.rating).toEqual(cycleLife());
  });

  it("reports not-covered when the rating depth is below the sized daily depth", () => {
    const result = check({
      cycleLife: cycleLife({ depthOfDischarge: 0.1 }),
      designLifeYears: 10,
    });
    expect(result.status).toBe("not-covered");
    expect(result.sizedDailyDepth).toBe(0.15625);
    expect(result.detail).toBe(
      "cycle life: rating depth 0.10 is below the sized daily depth 0.16; not checked",
    );
    expect(result.requiredCycles).toBeNull();
  });

  it("reports exceeded when 10 years at 365 cycles a year beat a 1,500-cycle rating", () => {
    const result = check({ cycleLife: cycleLife(), designLifeYears: 10 });
    expect(result.status).toBe("exceeded");
    expect(result.requiredCycles).toBe(3650);
    expect(result.detail).toBe(
      "cycle life: design life 10 years requires 3650 cycles; the 1500-cycle rating at depth 0.50 does not cover it",
    );
  });

  it("reports ok when the 6,000-cycle rating covers 3,650 required cycles", () => {
    const result = check({ cycleLife: cycleLife({ cycles: 6000 }), designLifeYears: 10 });
    expect(result.status).toBe("ok");
    expect(result.requiredCycles).toBe(3650);
    expect(result.detail).toContain("covers it");
  });

  it("adds the exact exceeded warning to the public result", () => {
    const result = sizeRaps(
      body({
        dailyLoad: [
          { startMinute: 0, endMinute: 720, watts: 1000 },
          { startMinute: 720, endMinute: 1440, watts: 500 },
        ],
        daysOfAutonomy: 3,
        maxDepthOfDischarge: 0.7,
        temperatureDerate: 0.9,
        ratedAh100h: 400,
        cycleLife: cycleLife(),
        designLifeYears: 10,
      }),
    );
    expect(result.cycleLife.status).toBe("exceeded");
    expect(result.warnings).toContain(
      "cycle life: design life 10 years (3650 cycles) exceeds the 1500-cycle rating",
    );
  });
});
