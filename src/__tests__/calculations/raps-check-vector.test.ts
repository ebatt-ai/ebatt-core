/**
 * EBATT-941 Sprint 5 (spec §5 cases 8 and §8.A): the fictional check vector.
 *
 * A fictional case worked by hand against the clauses — no Appendix A figure,
 * no standard text. The real `sizeRaps` runs; only `server-only` is stubbed.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import type { RapsSizingInput } from "@/lib/calculations/shared/raps-types";

const DESIGN_MARGIN_NOTE =
  "No design margin applied (ADR-078: none by default; enter designMargin to add one).";

function fictionalBody(): RapsSizingInput {
  return {
    chemistry: "vrla",
    systemVoltage: 48,
    temperature: 25,
    dailyLoad: [
      { startMinute: 0, endMinute: 720, watts: 1000 },
      { startMinute: 720, endMinute: 1440, watts: 500 },
    ],
    daysOfAutonomy: 3,
    maxDepthOfDischarge: 0.7,
    dailyDepthOfDischargeLimit: 0.2,
    temperatureDerate: 0.9,
    surgeDemand: { watts: 6000, seconds: 5 },
    leadAcidShortTimeRating: { amps: 200, seconds: 10 },
    ratedAh100h: 400,
    cycleLife: {
      cycles: 1500,
      rateC: 0.5,
      temperatureC: 25,
      depthOfDischarge: 0.5,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
  };
}

describe("CYC-1 fictional check vector (spec §8.A)", () => {
  it("sizes 18,000 Wh to 1,785.714 / 2,083.333 Ah, 6 strings, 2,400 Ah, daily-depth and exceeded", () => {
    const result = sizeRaps(fictionalBody());

    expect(result.dailyEnergyWh).toBe(18000);
    expect(result.checks.energyStorage.requiredAh.toFixed(3)).toBe("1785.714");
    expect(result.checks.dailyDepth.requiredAh.toFixed(3)).toBe("2083.333");
    expect(result.parallelStrings).toBe(6);
    expect(result.installedAh).toBe(2400);
    expect(result.headlineAh).toBe(2400);
    expect(result.governedBy).toBe("daily-depth");
    expect(result.cycleLife.status).toBe("exceeded");
    expect(result.cycleLife.sizedDailyDepth.toFixed(5)).toBe("0.15625");
  });

  it("discloses the default design margin by value and the first working line", () => {
    const result = sizeRaps(fictionalBody());

    expect(result.factors.designMargin).toEqual({ value: 0, source: "default" });
    expect(result.working.designMarginNote).toBe(DESIGN_MARGIN_NOTE);
  });
});
