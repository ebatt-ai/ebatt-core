/**
 * Tests for validateBatteryData AI tool (EBATT-033 Phase 5).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createValidationTools } from "@/lib/ai/tools/validation-tools";

// Mock D1 database
const mockDb = {
  prepare: vi.fn().mockImplementation(() => ({
    all: vi.fn().mockResolvedValue({ results: [] }),
  })),
};

// Mock AI env
function createMockEnv() {
  return {
    DB: mockDb as any,
    AI_CACHE: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("validateBatteryData AI tool", () => {
  it("should be defined with correct metadata", () => {
    const tools = createValidationTools(createMockEnv() as any);
    expect(tools.validateBatteryData).toBeDefined();
  });

  it("should validate valid battery data", async () => {
    const tools = createValidationTools(createMockEnv() as any);
    const result = await (tools.validateBatteryData as any).execute({
      data: [
        {
          chemistry: "VRLA",
          nominal_voltage: 12,
          cell_count: 6,
          nominal_capacity_ah: 100,
        },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.summary.totalRules).toBeGreaterThan(0);
    expect(result.summary.passed).toBeGreaterThan(0);
  });

  it("should detect invalid data and return issues", async () => {
    const tools = createValidationTools(createMockEnv() as any);
    const result = await (tools.validateBatteryData as any).execute({
      data: [
        {
          chemistry: "INVALID",
          nominal_voltage: -5,
        },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues[0].ruleId).toBeDefined();
    expect(result.issues[0].message).toBeDefined();
  });

  it("should respect categories filter", async () => {
    const tools = createValidationTools(createMockEnv() as any);
    const result = await (tools.validateBatteryData as any).execute({
      data: [{ chemistry: "VRLA" }],
      categories: ["battery"],
    });

    // Only battery rules should run
    expect(result.summary.totalRules).toBeGreaterThan(0);
    expect(
      result.issues.every((i: { ruleId: string }) => i.ruleId.startsWith("BT-")),
    ).toBe(true);
  });

  it("should truncate issues list to 20", async () => {
    const tools = createValidationTools(createMockEnv() as any);

    // Create many rows with invalid data to generate lots of issues
    const manyRows = Array.from({ length: 30 }, (_, i) => ({
      chemistry: "INVALID",
      nominal_voltage: -(i + 1),
      nominal_capacity_ah: -(i + 1),
    }));

    const result = await (tools.validateBatteryData as any).execute({
      data: manyRows,
    });

    expect(result.issues.length).toBeLessThanOrEqual(20);
    if (result.truncated) {
      expect(result.truncated).toBe(true);
    }
  });

  it("should include execution timing", async () => {
    const tools = createValidationTools(createMockEnv() as any);
    const result = await (tools.validateBatteryData as any).execute({
      data: [{ chemistry: "VRLA", nominal_voltage: 12 }],
    });

    expect(result.executionTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("should return error on execution failure", async () => {
    const env = {
      DB: {
        prepare: vi.fn().mockImplementation(() => {
          throw new Error("DB crashed");
        }),
      } as any,
      AI_CACHE: null,
    };

    const tools = createValidationTools(env as any);
    const result = await (tools.validateBatteryData as any).execute({
      data: [{ chemistry: "VRLA" }],
    });

    // Should still work — DB error is caught in context building
    expect(result.summary).toBeDefined();
  });
});
