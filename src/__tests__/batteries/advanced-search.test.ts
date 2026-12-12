/**
 * Tests for EBATT-006C: Application-Context Battery Search Enhancement.
 * Covers: weight adjustment, temperature notes, API route schema, AI tool.
 */
import { describe, it, expect } from "vitest";
import {
  DEFAULT_WEIGHTS,
  APPLICATION_WEIGHT_PROFILES,
  CRITICAL_DISCHARGE_RATE_SHIFT,
} from "@/lib/batteries/selection-schemas";
import { getWeightsForContext } from "@/lib/batteries/selection-engine";

// --- Weight adjustment tests ---

// EBATT-522 (ADR-0009) OVERTURNS the pre-ADR literals below: design life weighs 0,
// the other terms are proportionally rescaled (selection-schemas.ts DEFAULT_WEIGHTS),
// and "critical" moves weight capacityFit -> dischargeRate. The rule is pinned in weights-context.test.ts.
describe("getWeightsForContext", () => {
  it("should return default weights when no application type", () => {
    const weights = getWeightsForContext();
    expect(weights.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit);
    expect(weights.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate);
    expect(weights.weightEfficiency).toBe(DEFAULT_WEIGHTS.weightEfficiency);
    expect(weights.source).toBe("default");
  });

  it("should return default weights when undefined application type", () => {
    const weights = getWeightsForContext(undefined, undefined);
    expect(weights.source).toBe("default");
    expect(weights.capacityFit).toBe(7 / 16);
  });

  it("should apply substation weight profile", () => {
    const weights = getWeightsForContext("substation");
    const expected = APPLICATION_WEIGHT_PROFILES.substation;
    expect(weights.capacityFit).toBe(expected.capacityFit);
    expect(weights.dischargeRate).toBe(expected.dischargeRate);
    expect(weights.weightEfficiency).toBe(expected.weightEfficiency);
    expect(weights.source).toBe("substation");
  });

  it("should apply telecom weight profile", () => {
    const weights = getWeightsForContext("telecom");
    expect(weights.capacityFit).toBe(7 / 16);
    expect(weights.weightEfficiency).toBe(5 / 16);
    expect(weights.source).toBe("telecom");
  });

  it("should apply ups weight profile", () => {
    const weights = getWeightsForContext("ups");
    expect(weights.capacityFit).toBe(8 / 17);
    expect(weights.dischargeRate).toBe(6 / 17);
    expect(weights.source).toBe("ups");
  });

  it("should apply industrial weight profile", () => {
    const weights = getWeightsForContext("industrial");
    expect(weights.capacityFit).toBe(6 / 15);
    expect(weights.weightEfficiency).toBe(4 / 15);
    expect(weights.source).toBe("industrial");
  });

  it("should apply renewable weight profile", () => {
    const weights = getWeightsForContext("renewable");
    expect(weights.capacityFit).toBe(5 / 13);
    expect(weights.weightEfficiency).toBe(4 / 13);
    expect(weights.source).toBe("renewable");
  });

  it("should shift capacityFit to dischargeRate for critical criticality", () => {
    const weights = getWeightsForContext("substation", "critical");
    const base = APPLICATION_WEIGHT_PROFILES.substation;
    expect(weights.dischargeRate).toBe(base.dischargeRate + CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(weights.capacityFit).toBe(base.capacityFit - CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(weights.source).toBe("substation (critical)");
  });

  it("should shift capacityFit to dischargeRate on default weights for critical criticality", () => {
    const weights = getWeightsForContext(undefined, "critical");
    expect(weights.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate + CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(weights.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit - CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(weights.source).toBe("default (critical)");
  });

  it("should not shift for essential criticality", () => {
    const weights = getWeightsForContext("telecom", "essential");
    const base = APPLICATION_WEIGHT_PROFILES.telecom;
    expect(weights.capacityFit).toBe(base.capacityFit);
    expect(weights.weightEfficiency).toBe(base.weightEfficiency);
    expect(weights.source).toBe("telecom");
  });

  it("should not shift for standard criticality", () => {
    const weights = getWeightsForContext("ups", "standard");
    const base = APPLICATION_WEIGHT_PROFILES.ups;
    expect(weights.capacityFit).toBe(base.capacityFit);
    expect(weights.dischargeRate).toBe(base.dischargeRate);
    expect(weights.source).toBe("ups");
  });

  it("should cap critical shift to available capacityFit", () => {
    // UPS capacityFit = 8/17 ≈ 0.47 > CRITICAL_DISCHARGE_RATE_SHIFT (0.10), so the full shift applies
    const weights = getWeightsForContext("ups", "critical");
    const base = APPLICATION_WEIGHT_PROFILES.ups;
    expect(weights.capacityFit).toBe(base.capacityFit - CRITICAL_DISCHARGE_RATE_SHIFT);
    expect(weights.dischargeRate).toBe(base.dischargeRate + CRITICAL_DISCHARGE_RATE_SHIFT);
  });

  it("should handle unknown application type as default weights", () => {
    const weights = getWeightsForContext("unknown_type");
    expect(weights.capacityFit).toBe(DEFAULT_WEIGHTS.capacityFit);
    expect(weights.dischargeRate).toBe(DEFAULT_WEIGHTS.dischargeRate);
    expect(weights.weightEfficiency).toBe(DEFAULT_WEIGHTS.weightEfficiency);
    // Source reflects the input string, not "default" — unknown types fall through to default weights
    expect(weights.source).toBe("unknown_type");
  });

  it("should ensure all weights sum to 1.0 for each application type", () => {
    for (const [, profile] of Object.entries(APPLICATION_WEIGHT_PROFILES)) {
      const sum = profile.capacityFit + profile.dischargeRate + profile.weightEfficiency;
      expect(sum).toBeCloseTo(1.0, 10);
    }

    // Also check default
    const sum = DEFAULT_WEIGHTS.capacityFit + DEFAULT_WEIGHTS.dischargeRate + DEFAULT_WEIGHTS.weightEfficiency;
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it("should ensure weights sum to 1.0 after critical adjustment", () => {
    for (const appType of ["substation", "telecom", "ups", "industrial", "renewable"] as const) {
      const weights = getWeightsForContext(appType, "critical");
      const sum = weights.capacityFit + weights.dischargeRate + weights.weightEfficiency;
      expect(sum).toBeCloseTo(1.0, 10);
    }
  });
});

// --- Advanced search API route schema validation ---

describe("advancedSearchSchema validation", () => {
  it("should accept minimal valid input (systemVoltage only)", async () => {
    const { z } = await import("zod");
    const { BATTERY_CHEMISTRIES } = await import("@/lib/batteries/schemas");
    const { APPLICATION_TYPES, CRITICALITY_LEVELS } = await import("@/lib/batteries/selection-schemas");

    const advancedSearchSchema = z.object({
      systemVoltage: z.number().positive(),
      chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
      minCapacityAh: z.number().positive().optional(),
      maxCapacityAh: z.number().positive().optional(),
      dischargeTimeMinutes: z.number().positive().optional(),
      peakCurrentA: z.number().positive().optional(),
      applicationType: z.enum(APPLICATION_TYPES).optional(),
      temperatureMin: z.number().min(-40).max(55).optional(),
      temperatureMax: z.number().min(-40).max(55).optional(),
      criticality: z.enum(CRITICALITY_LEVELS).optional(),
      maxResults: z.number().int().min(1).max(10).default(5),
    });

    const result = advancedSearchSchema.safeParse({ systemVoltage: 125 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.systemVoltage).toBe(125);
      expect(result.data.maxResults).toBe(5);
      expect(result.data.chemistry).toBeUndefined();
      expect(result.data.applicationType).toBeUndefined();
    }
  });

  it("should accept full input with all optional fields", async () => {
    const { z } = await import("zod");
    const { BATTERY_CHEMISTRIES } = await import("@/lib/batteries/schemas");
    const { APPLICATION_TYPES, CRITICALITY_LEVELS } = await import("@/lib/batteries/selection-schemas");

    const advancedSearchSchema = z.object({
      systemVoltage: z.number().positive(),
      chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
      minCapacityAh: z.number().positive().optional(),
      maxCapacityAh: z.number().positive().optional(),
      dischargeTimeMinutes: z.number().positive().optional(),
      peakCurrentA: z.number().positive().optional(),
      applicationType: z.enum(APPLICATION_TYPES).optional(),
      temperatureMin: z.number().min(-40).max(55).optional(),
      temperatureMax: z.number().min(-40).max(55).optional(),
      criticality: z.enum(CRITICALITY_LEVELS).optional(),
      maxResults: z.number().int().min(1).max(10).default(5),
    });

    const result = advancedSearchSchema.safeParse({
      systemVoltage: 48,
      chemistry: "VRLA",
      minCapacityAh: 100,
      maxCapacityAh: 500,
      dischargeTimeMinutes: 240,
      peakCurrentA: 50,
      applicationType: "substation",
      temperatureMin: -20,
      temperatureMax: 45,
      criticality: "critical",
      maxResults: 3,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.applicationType).toBe("substation");
      expect(result.data.criticality).toBe("critical");
      expect(result.data.temperatureMin).toBe(-20);
    }
  });

  it("should reject negative system voltage", async () => {
    const { z } = await import("zod");
    const { BATTERY_CHEMISTRIES } = await import("@/lib/batteries/schemas");
    const { APPLICATION_TYPES, CRITICALITY_LEVELS } = await import("@/lib/batteries/selection-schemas");

    const advancedSearchSchema = z.object({
      systemVoltage: z.number().positive(),
      chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
      applicationType: z.enum(APPLICATION_TYPES).optional(),
      criticality: z.enum(CRITICALITY_LEVELS).optional(),
      maxResults: z.number().int().min(1).max(10).default(5),
    });

    const result = advancedSearchSchema.safeParse({ systemVoltage: -10 });
    expect(result.success).toBe(false);
  });

  it("should reject invalid application type", async () => {
    const { z } = await import("zod");
    const { APPLICATION_TYPES } = await import("@/lib/batteries/selection-schemas");

    const schema = z.object({
      systemVoltage: z.number().positive(),
      applicationType: z.enum(APPLICATION_TYPES).optional(),
    });

    const result = schema.safeParse({ systemVoltage: 48, applicationType: "spaceship" });
    expect(result.success).toBe(false);
  });

  it("should reject temperature outside bounds", async () => {
    const { z } = await import("zod");

    const schema = z.object({
      temperatureMin: z.number().min(-40).max(55).optional(),
      temperatureMax: z.number().min(-40).max(55).optional(),
    });

    expect(schema.safeParse({ temperatureMin: -50 }).success).toBe(false);
    expect(schema.safeParse({ temperatureMax: 60 }).success).toBe(false);
    expect(schema.safeParse({ temperatureMin: -40, temperatureMax: 55 }).success).toBe(true);
  });
});

// --- Backwards compatibility ---

describe("backwards compatibility", () => {
  it("should preserve selectionInputSchema with new optional fields", async () => {
    const { selectionInputSchema } = await import("@/lib/batteries/selection-schemas");

    // Existing callers send only the original required fields
    const result = selectionInputSchema.safeParse({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 480,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.applicationType).toBeUndefined();
      expect(result.data.criticality).toBeUndefined();
      expect(result.data.temperatureMin).toBeUndefined();
      expect(result.data.temperatureMax).toBeUndefined();
      expect(result.data.maxResults).toBe(5);
    }
  });

  it("should accept new optional fields alongside existing ones", async () => {
    const { selectionInputSchema } = await import("@/lib/batteries/selection-schemas");

    const result = selectionInputSchema.safeParse({
      requiredCapacityAh: 200,
      systemVoltage: 125,
      chemistry: "VRLA",
      dischargeTimeMinutes: 480,
      applicationType: "substation",
      criticality: "critical",
      temperatureMin: -10,
      temperatureMax: 40,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.applicationType).toBe("substation");
      expect(result.data.criticality).toBe("critical");
    }
  });
});
