/**
 * Tests for substation design Zod schemas (EBATT-012 Sprint 1).
 * Covers: valid inputs, boundary values, invalid ranges, overrides.
 */
import { describe, it, expect } from 'vitest';
import { substationDesignInputSchema, voltageClassSchema, environmentSchema } from '@/lib/substation/schemas';

describe('voltageClassSchema', () => {
  it('should accept all valid voltage classes', () => {
    for (const vc of ['11kV', '33kV', '66kV', '132kV', '220kV', '500kV']) {
      expect(voltageClassSchema.safeParse(vc).success).toBe(true);
    }
  });

  it('should reject invalid voltage class', () => {
    expect(voltageClassSchema.safeParse('110kV').success).toBe(false);
    expect(voltageClassSchema.safeParse('').success).toBe(false);
    expect(voltageClassSchema.safeParse(132).success).toBe(false);
  });
});

describe('environmentSchema', () => {
  it('should accept valid environments', () => {
    for (const env of ['indoor', 'outdoor', 'controlled']) {
      expect(environmentSchema.safeParse(env).success).toBe(true);
    }
  });

  it('should reject invalid environment', () => {
    expect(environmentSchema.safeParse('underground').success).toBe(false);
  });
});

describe('substationDesignInputSchema', () => {
  const validInput = {
    voltageClass: '132kV',
    breakerCount: 20,
    backupTimeHours: 8,
  };

  it('should accept minimal valid input', () => {
    const result = substationDesignInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it('should accept full valid input with all optional fields', () => {
    const result = substationDesignInputSchema.safeParse({
      ...validInput,
      environment: 'outdoor',
      temperatureCelsius: 35,
      agingFactor: 1.3,
      designMargin: 1.15,
      dcSystemVoltageOverride: 110,
      continuousLoadOverrides: {
        protectionRelays: 5.0,
        scadaRtu: 3.0,
      },
      momentaryLoadOverrides: {
        tripCoilA: 15,
        closeCoilA: 60,
      },
    });
    expect(result.success).toBe(true);
  });

  // Breaker count boundaries
  it('should accept minimum breaker count (1)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, breakerCount: 1 });
    expect(result.success).toBe(true);
  });

  it('should accept maximum breaker count (100)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, breakerCount: 100 });
    expect(result.success).toBe(true);
  });

  it('should reject breaker count of 0', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, breakerCount: 0 });
    expect(result.success).toBe(false);
  });

  it('should reject breaker count above 100', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, breakerCount: 101 });
    expect(result.success).toBe(false);
  });

  it('should reject non-integer breaker count', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, breakerCount: 5.5 });
    expect(result.success).toBe(false);
  });

  // Backup time boundaries
  it('should accept minimum backup time (1 hour)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, backupTimeHours: 1 });
    expect(result.success).toBe(true);
  });

  it('should accept maximum backup time (24 hours)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, backupTimeHours: 24 });
    expect(result.success).toBe(true);
  });

  it('should reject backup time below 1 hour', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, backupTimeHours: 0.5 });
    expect(result.success).toBe(false);
  });

  it('should reject backup time above 24 hours', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, backupTimeHours: 25 });
    expect(result.success).toBe(false);
  });

  // Temperature boundaries
  it('should accept minimum temperature (-40°C)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, temperatureCelsius: -40 });
    expect(result.success).toBe(true);
  });

  it('should accept maximum temperature (60°C)', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, temperatureCelsius: 60 });
    expect(result.success).toBe(true);
  });

  it('should reject temperature below -40°C', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, temperatureCelsius: -41 });
    expect(result.success).toBe(false);
  });

  // Aging factor boundaries
  it('should reject aging factor below 1.0', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, agingFactor: 0.9 });
    expect(result.success).toBe(false);
  });

  it('should reject aging factor above 2.0', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, agingFactor: 2.1 });
    expect(result.success).toBe(false);
  });

  // Design margin boundaries
  it('should reject design margin below 1.0', () => {
    const result = substationDesignInputSchema.safeParse({ ...validInput, designMargin: 0.8 });
    expect(result.success).toBe(false);
  });

  // Override validation
  it('should reject unknown fields in continuous load overrides', () => {
    const result = substationDesignInputSchema.safeParse({
      ...validInput,
      continuousLoadOverrides: { unknownField: 5 },
    });
    expect(result.success).toBe(false);
  });

  it('should reject negative continuous load override', () => {
    const result = substationDesignInputSchema.safeParse({
      ...validInput,
      continuousLoadOverrides: { protectionRelays: -1 },
    });
    expect(result.success).toBe(false);
  });

  it('should accept zero for continuous load override', () => {
    const result = substationDesignInputSchema.safeParse({
      ...validInput,
      continuousLoadOverrides: { emergencyLighting: 0 },
    });
    expect(result.success).toBe(true);
  });
});
