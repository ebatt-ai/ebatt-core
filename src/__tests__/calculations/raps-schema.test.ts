/**
 * EBATT-941 Sprint 1: the CYC-1 request contract (spec §4.2, §5 Sprint 1
 * cases 1–8). The schema alone does not size anything; it refuses bodies the
 * route and the module must reject before any arithmetic runs.
 */
import { describe, expect, it } from "vitest";
import {
  rapsInputSchema,
  type RapsInput,
} from "@/lib/calculations/shared/raps-schema";
import {
  RAPS_METHOD_VERSION,
  RAPS_STANDARD,
} from "@/lib/calculations/shared/raps-types";

const dailyLoad = [
  { startMinute: 0, endMinute: 720, watts: 1000 },
  { startMinute: 720, endMinute: 1440, watts: 500 },
];

const validLeadAcid = {
  chemistry: "vrla" as const,
  systemVoltage: 48,
  temperature: 25,
  dailyLoad,
  daysOfAutonomy: 3,
  maxDepthOfDischarge: 0.5,
  dailyDepthOfDischargeLimit: 0.2,
};

const validLithium = {
  chemistry: "lithium" as const,
  systemVoltage: 48,
  temperature: 10,
  dailyLoad,
  daysOfAutonomy: 3,
  dailyDepthOfDischargeLimit: 0.4,
};

function issuePaths(body: unknown): string[] {
  const result = rapsInputSchema.safeParse(body);
  expect(result.success).toBe(false);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("CYC-1 request schema (EBATT-941 Sprint 1)", () => {
  it("1. pins the method version and standard", () => {
    expect(RAPS_METHOD_VERSION).toBe("CYC-1");
    expect(RAPS_STANDARD).toBe("AS/NZS 4509.2:2010");
  });

  it("2. accepts lithium with daysOfAutonomy and leaves depth optional", () => {
    const parsed: RapsInput = rapsInputSchema.parse(validLithium);
    expect(parsed.maxDepthOfDischarge).toBeUndefined();
    expect(parsed.dailyDepthOfDischargeLimit).toBe(0.4);
  });

  it("3. refuses a non-vrla|vla|lithium chemistry at chemistry", () => {
    const paths = issuePaths({ ...validLeadAcid, chemistry: "nicad" });
    expect(paths).toContain("chemistry");
  });

  it("4. refuses lead-acid without depth and without generator points", () => {
    const body = { ...validLeadAcid, maxDepthOfDischarge: undefined };
    expect(issuePaths(body)).toContain("maxDepthOfDischarge");
  });

  it("5. refuses generator points beside direct autonomy limits", () => {
    const paths = issuePaths({
      ...validLeadAcid,
      generatorControlPoints: { startSoc: 0.4, stopSoc: 0.8, serviceIntervalDays: 30 },
    });
    expect(paths).toContain("generatorControlPoints");
  });

  it("6. refuses lead-acid-only keys on a lithium body", () => {
    expect(issuePaths({ ...validLithium, ratedAh100h: 400 })).toContain("ratedAh100h");
    expect(issuePaths({ ...validLithium, temperatureDerate: 0.9 })).toContain(
      "temperatureDerate",
    );
  });

  it("7. refuses overlapping daily steps and accepts a contiguous day", () => {
    expect(
      issuePaths({
        ...validLeadAcid,
        dailyLoad: [
          { startMinute: 0, endMinute: 720, watts: 1000 },
          { startMinute: 700, endMinute: 1440, watts: 500 },
        ],
      }),
    ).toContain("dailyLoad");
    expect(rapsInputSchema.safeParse(validLeadAcid).success).toBe(true);
  });

  it("8. accepts a surge without a short-time rating (reported later, not refused)", () => {
    const body = {
      ...validLeadAcid,
      ratedAh100h: 400,
      surgeDemand: { watts: 6000, seconds: 5 },
    };
    expect(rapsInputSchema.safeParse(body).success).toBe(true);
  });
});
