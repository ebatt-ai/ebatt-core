/**
 * Tests for ventilation design Zod schemas (EBATT-021 Phase 1).
 * Covers: valid inputs, boundary values, invalid ranges, optional fields.
 */
import { describe, it, expect } from "vitest";
import { ventilationDesignInputSchema } from "@/lib/ventilation/schemas";

describe("ventilationDesignInputSchema", () => {
  const validInput = {
    hydrogenProductionRate: 0.005,
    ventilationFlow: 2.5,
    roomHeight: 3,
    temperatureCelsius: 20,
    altitudeMeters: 0,
  };

  it("should accept valid input with all required fields", () => {
    const result = ventilationDesignInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it("should accept valid input with optional heightDifference", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      heightDifference: 2.5,
    });
    expect(result.success).toBe(true);
  });

  it("should accept input without heightDifference", () => {
    const result = ventilationDesignInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.heightDifference).toBeUndefined();
    }
  });

  // Boundary values — hydrogenProductionRate
  it("should accept minimum hydrogen production rate", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: 0.0001,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum hydrogen production rate", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: 10,
    });
    expect(result.success).toBe(true);
  });

  it("should reject zero hydrogen production rate", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject hydrogen production rate above max", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      hydrogenProductionRate: 10.01,
    });
    expect(result.success).toBe(false);
  });

  // Boundary values — ventilationFlow
  it("should accept minimum ventilation flow", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      ventilationFlow: 0.01,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum ventilation flow", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      ventilationFlow: 10000,
    });
    expect(result.success).toBe(true);
  });

  it("should reject zero ventilation flow", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      ventilationFlow: 0,
    });
    expect(result.success).toBe(false);
  });

  // Boundary values — roomHeight
  it("should accept minimum room height", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      roomHeight: 1,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum room height", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      roomHeight: 20,
    });
    expect(result.success).toBe(true);
  });

  it("should reject room height below minimum", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      roomHeight: 0.5,
    });
    expect(result.success).toBe(false);
  });

  // Boundary values — temperatureCelsius
  it("should accept minimum temperature", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      temperatureCelsius: -40,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum temperature", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      temperatureCelsius: 60,
    });
    expect(result.success).toBe(true);
  });

  it("should reject temperature below minimum", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      temperatureCelsius: -41,
    });
    expect(result.success).toBe(false);
  });

  // Boundary values — altitudeMeters
  it("should accept minimum altitude (below sea level)", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      altitudeMeters: -200,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum altitude", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      altitudeMeters: 3000,
    });
    expect(result.success).toBe(true);
  });

  it("should reject altitude below minimum", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      altitudeMeters: -201,
    });
    expect(result.success).toBe(false);
  });

  it("should reject altitude above maximum", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      altitudeMeters: 3001,
    });
    expect(result.success).toBe(false);
  });

  // Boundary values — heightDifference
  it("should accept minimum heightDifference", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      heightDifference: 0.1,
    });
    expect(result.success).toBe(true);
  });

  it("should accept maximum heightDifference", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      heightDifference: 10,
    });
    expect(result.success).toBe(true);
  });

  it("should reject heightDifference below minimum", () => {
    const result = ventilationDesignInputSchema.safeParse({
      ...validInput,
      heightDifference: 0.05,
    });
    expect(result.success).toBe(false);
  });

  // Missing fields
  it("should reject missing hydrogenProductionRate", () => {
    const { hydrogenProductionRate, ...rest } = validInput;
    const result = ventilationDesignInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject missing ventilationFlow", () => {
    const { ventilationFlow, ...rest } = validInput;
    const result = ventilationDesignInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject missing roomHeight", () => {
    const { roomHeight, ...rest } = validInput;
    const result = ventilationDesignInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject missing temperatureCelsius", () => {
    const { temperatureCelsius, ...rest } = validInput;
    const result = ventilationDesignInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("should reject missing altitudeMeters", () => {
    const { altitudeMeters, ...rest } = validInput;
    const result = ventilationDesignInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});
