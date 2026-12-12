/**
 * Tests for getWeightsForContext() — application-context-aware weight resolution.
 * Covers: default weights, all application types, criticality shift, edge cases,
 * and the EBATT-522 (ADR-0009) proportional-rescale rule.
 */
import { describe, it, expect } from "vitest";
import { getWeightsForContext } from "@/lib/batteries/selection-engine";
import {
  DEFAULT_WEIGHTS,
  APPLICATION_WEIGHT_PROFILES,
  APPLICATION_TYPES,
  CRITICALITY_LEVELS,
  CRITICAL_DISCHARGE_RATE_SHIFT,
  type ApplicationType,
  type ScoringWeights,
} from "@/lib/batteries/selection-schemas";

// Mock queries (transitive dependency of selection-engine)
import { vi } from "vitest";
vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: vi.fn(),
  getBatteryById: vi.fn(),
}));

// HISTORY, not configuration: the pre-ADR-0009 profiles as they stood on
// fe56aa35 (selection-schemas.ts:12-17, :152-156). Oracle for the EBATT-522
// proportional-rescale rule. Never import these into production code.
/** HISTORY shape: the four-term weights ADR-0009 retired. */
type PreAdrWeights = ScoringWeights & { designLife: number };
const PRE_ADR_0009: Record<"default" | ApplicationType, PreAdrWeights> = {
  default:    { capacityFit: 0.35, dischargeRate: 0.25, weightEfficiency: 0.20, designLife: 0.20 },
  substation: { capacityFit: 0.30, dischargeRate: 0.30, weightEfficiency: 0.10, designLife: 0.30 },
  telecom:    { capacityFit: 0.35, dischargeRate: 0.20, weightEfficiency: 0.25, designLife: 0.20 },
  ups:        { capacityFit: 0.40, dischargeRate: 0.30, weightEfficiency: 0.15, designLife: 0.15 },
  industrial: { capacityFit: 0.30, dischargeRate: 0.25, weightEfficiency: 0.20, designLife: 0.25 },
  renewable:  { capacityFit: 0.25, dischargeRate: 0.20, weightEfficiency: 0.20, designLife: 0.35 },
};
const CONTEXTS = [undefined, ...APPLICATION_TYPES].flatMap((a) =>
  [undefined, ...CRITICALITY_LEVELS].map((c) => [a, c] as const),
); // 6 × 4 = 24

describe("getWeightsForContext", () => {
  it("should return default weights when no application type provided", () => {
    const result = getWeightsForContext();
    expect(result.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit);
    expect(result.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate);
    expect(result.weightEfficiency).toBe(DEFAULT_WEIGHTS.weightEfficiency);
    expect(result.source).toBe("default");
  });

  it("should return default weights for undefined application type", () => {
    const result = getWeightsForContext(undefined, undefined);
    expect(result.source).toBe("default");
  });

  it("should return substation weights", () => {
    const result = getWeightsForContext("substation");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.substation.capacityFit);
    expect(result.dischargeRate).toBe(APPLICATION_WEIGHT_PROFILES.substation.dischargeRate);
    expect(result.weightEfficiency).toBe(APPLICATION_WEIGHT_PROFILES.substation.weightEfficiency);
    expect(result.source).toBe("substation");
  });

  it("should return telecom weights", () => {
    const result = getWeightsForContext("telecom");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.telecom.capacityFit);
    expect(result.weightEfficiency).toBe(APPLICATION_WEIGHT_PROFILES.telecom.weightEfficiency);
    expect(result.source).toBe("telecom");
  });

  it("should return ups weights", () => {
    const result = getWeightsForContext("ups");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.ups.capacityFit);
    expect(result.source).toBe("ups");
  });

  it("should return industrial weights", () => {
    const result = getWeightsForContext("industrial");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.industrial.capacityFit);
    expect(result.source).toBe("industrial");
  });

  it("should return renewable weights", () => {
    const result = getWeightsForContext("renewable");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.renewable.capacityFit);
    expect(result.dischargeRate).toBe(APPLICATION_WEIGHT_PROFILES.renewable.dischargeRate);
    expect(result.weightEfficiency).toBe(APPLICATION_WEIGHT_PROFILES.renewable.weightEfficiency);
    expect(result.source).toBe("renewable");
  });

  it("OVERTURNS the design-life boost (ADR-0009, CRITICAL_DESIGN_LIFE_BOOST deleted): critical shifts capacityFit → dischargeRate on default weights", () => {
    const result = getWeightsForContext(undefined, "critical");
    expect(result.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit - CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(result.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate + CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(result.weightEfficiency).toBe(DEFAULT_WEIGHTS.weightEfficiency);
    expect(result.source).toBe("default (critical)");
  });

  it("OVERTURNS the substation collapse (ADR-0009 §Context): weightEfficiency survives critical", () => {
    const result = getWeightsForContext("substation", "critical");
    const base = APPLICATION_WEIGHT_PROFILES.substation;
    const shift = Math.min(CRITICAL_DISCHARGE_RATE_SHIFT, base.capacityFit);
    expect(result.weightEfficiency).toBe(base.weightEfficiency);
    expect(result.weightEfficiency).toBeGreaterThan(0);
    expect(result.capacityFit).toBe(base.capacityFit - shift);
    expect(result.dischargeRate).toBe(base.dischargeRate + shift);
    expect(result.source).toBe("substation (critical)");
  });

  it("should not apply criticality boost for essential level", () => {
    const result = getWeightsForContext("substation", "essential");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.substation.capacityFit);
    expect(result.dischargeRate).toBe(APPLICATION_WEIGHT_PROFILES.substation.dischargeRate);
    expect(result.source).toBe("substation");
  });

  it("should not apply criticality boost for standard level", () => {
    const result = getWeightsForContext("telecom", "standard");
    expect(result.capacityFit).toBe(APPLICATION_WEIGHT_PROFILES.telecom.capacityFit);
    expect(result.dischargeRate).toBe(APPLICATION_WEIGHT_PROFILES.telecom.dischargeRate);
    expect(result.source).toBe("telecom");
  });

  it("should fall back to default weights for unknown application type", () => {
    const result = getWeightsForContext("unknown_type");
    expect(result.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit);
    expect(result.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate);
    // Source reflects the input string — unknown types fall through to default weights
    expect(result.source).toBe("unknown_type");
  });

  it("should keep all weights summing to approximately 1.0", () => {
    for (const appType of ["substation", "telecom", "ups", "industrial", "renewable", undefined]) {
      for (const crit of ["critical", "essential", "standard", undefined]) {
        const result = getWeightsForContext(appType, crit);
        const sum = result.capacityFit + result.dischargeRate + result.weightEfficiency;
        expect(sum).toBeCloseTo(1.0, 5);
      }
    }
  });

  // ADR-0009 / EBATT-524 (plan P05) OVERTURNS "design life carries zero weight in every context": the key itself is gone.
  it("should carry no design-life weight key in any of the 24 contexts", () => {
    expect(CONTEXTS).toHaveLength(24);
    for (const [a, c] of CONTEXTS) {
      expect(Object.keys(getWeightsForContext(a, c)).sort()).toEqual(["capacityFit", "dischargeRate", "source", "weightEfficiency"]);
    }
    expect(Object.keys(DEFAULT_WEIGHTS).sort()).toEqual(["capacityFit", "dischargeRate", "weightEfficiency"]);
    expect(Object.keys(APPLICATION_WEIGHT_PROFILES)).toHaveLength(5);
    for (const profile of Object.values(APPLICATION_WEIGHT_PROFILES)) {
      expect(Object.keys(profile).sort()).toEqual(["capacityFit", "dischargeRate", "weightEfficiency"]);
    }
  });

  it("the rescale rule: each surviving weight is pre / (1 − pre.designLife)", () => {
    const keys = Object.keys(PRE_ADR_0009) as ("default" | ApplicationType)[];
    expect(keys).toHaveLength(6);
    for (const key of keys) {
      const pre = PRE_ADR_0009[key];
      const post = key === "default" ? DEFAULT_WEIGHTS : APPLICATION_WEIGHT_PROFILES[key];
      const scale = 1 - pre.designLife;
      expect(post.capacityFit).toBeCloseTo(pre.capacityFit / scale, 12);
      expect(post.dischargeRate).toBeCloseTo(pre.dischargeRate / scale, 12);
      expect(post.weightEfficiency).toBeCloseTo(pre.weightEfficiency / scale, 12);
    }
  });

  it("no weight is negative and weightEfficiency is never zeroed", () => {
    for (const [a, c] of CONTEXTS) {
      const w = getWeightsForContext(a, c);
      expect(w.capacityFit).toBeGreaterThanOrEqual(0);
      expect(w.dischargeRate).toBeGreaterThanOrEqual(0);
      expect(w.weightEfficiency).toBeGreaterThanOrEqual(0);
      expect(w.weightEfficiency).toBeGreaterThan(0);
    }
  });

  it("critical changes only capacityFit and dischargeRate", () => {
    for (const appType of [undefined, ...APPLICATION_TYPES]) {
      const plain = getWeightsForContext(appType);
      const critical = getWeightsForContext(appType, "critical");
      expect(critical.weightEfficiency).toBe(plain.weightEfficiency);
      expect(Object.keys(critical).sort()).toEqual(Object.keys(plain).sort());
    }
  });

  it("should not mutate DEFAULT_WEIGHTS or APPLICATION_WEIGHT_PROFILES when applying criticality", () => {
    const beforeDefaultCf = DEFAULT_WEIGHTS.capacityFit;
    const beforeDefaultDr = DEFAULT_WEIGHTS.dischargeRate;
    const beforeSubCf = APPLICATION_WEIGHT_PROFILES.substation.capacityFit;
    const beforeSubDr = APPLICATION_WEIGHT_PROFILES.substation.dischargeRate;
    getWeightsForContext(undefined, "critical");
    expect(DEFAULT_WEIGHTS.capacityFit).toBe(beforeDefaultCf);
    expect(DEFAULT_WEIGHTS.dischargeRate).toBe(beforeDefaultDr);
    getWeightsForContext("substation", "critical");
    expect(APPLICATION_WEIGHT_PROFILES.substation.capacityFit).toBe(beforeSubCf);
    expect(APPLICATION_WEIGHT_PROFILES.substation.dischargeRate).toBe(beforeSubDr);
  });
});
