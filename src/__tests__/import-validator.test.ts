/**
 * Tests for import validation orchestrator (EBATT-033 Phase 3).
 */
import { describe, it, expect, vi } from "vitest";
import { validateImportData } from "@/lib/validation/import-validator";

// Mock D1 database
function createMockDb(
  models: string[] = [],
  manufacturers: string[] = [],
) {
  return {
    prepare: vi.fn().mockImplementation((sql: string) => ({
      all: vi.fn().mockResolvedValue({
        results: sql.includes("batteries")
          ? models.map((m) => ({ model_name: m }))
          : manufacturers.map((m) => ({ name: m })),
      }),
    })),
  } as any;
}

describe("validateImportData", () => {
  describe("battery imports", () => {
    it("should pass for valid battery data", async () => {
      const data = [
        {
          manufacturer: "EverExceed",
          model_name: "EX-12V100",
          chemistry: "VRLA",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries");

      expect(result.valid).toBe(true);
      expect(result.totalRules).toBeGreaterThan(0);
      expect(result.passed).toBeGreaterThan(0);
    });

    it("should detect invalid chemistry", async () => {
      const data = [
        {
          manufacturer: "Test",
          model_name: "T1",
          chemistry: "INVALID",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries");

      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.ruleId === "BT-CHEM-001")).toBe(true);
    });

    it("should detect duplicate when D1 context provided", async () => {
      const db = createMockDb(["EX-12V100"], ["EverExceed"]);
      const data = [
        {
          manufacturer: "EverExceed",
          model_name: "EX-12V100",
          chemistry: "VRLA",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries", db);

      const dupIssue = result.issues.find((i) => i.ruleId === "BT-DUP-001");
      expect(dupIssue).toBeDefined();
      expect(dupIssue!.severity).toBe("warning");
    });

    it("should run import + battery rules", async () => {
      const data = [
        {
          manufacturer: "Test",
          model_name: "T1",
          chemistry: "VRLA",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries");

      // Should have both import and battery rules
      const categories = new Set(result.ruleResults.map((r) => {
        // Find the rule category from rule ID prefix
        if (r.ruleId.startsWith("BT-")) return "battery";
        if (r.ruleId.startsWith("IM-")) return "import";
        return "other";
      }));
      expect(categories.has("battery")).toBe(true);
      expect(categories.has("import")).toBe(true);
    });
  });

  describe("discharge rate imports", () => {
    it("should pass for valid discharge rate data", async () => {
      const data = [
        {
          model_name: "EX-12V100",
          end_voltage_vpc: "1.75",
          duration_minutes: "60",
          amps: "300",
        },
      ];

      const result = await validateImportData(data, "discharge_rates");

      expect(result.totalRules).toBeGreaterThan(0);
    });

    it("should detect invalid duration", async () => {
      const data = [
        {
          model_name: "EX-12V100",
          end_voltage_vpc: "1.75",
          duration_minutes: "600",
          amps: "300",
        },
      ];

      const result = await validateImportData(data, "discharge_rates");

      expect(result.issues.some((i) => i.ruleId === "DR-DUR-001")).toBe(true);
    });

    it("should detect missing battery reference with D1 context", async () => {
      const db = createMockDb(["OTHER-MODEL"]);
      const data = [
        {
          model_name: "NONEXISTENT",
          end_voltage_vpc: "1.75",
          duration_minutes: "60",
          amps: "300",
        },
      ];

      const result = await validateImportData(data, "discharge_rates", db);

      const refIssue = result.issues.find((i) => i.ruleId === "DR-REF-001");
      expect(refIssue).toBeDefined();
      expect(refIssue!.severity).toBe("error");
    });
  });

  describe("graceful degradation", () => {
    it("should work without D1 database", async () => {
      const data = [
        {
          manufacturer: "Test",
          model_name: "T1",
          chemistry: "VRLA",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries");
      expect(result.totalRules).toBeGreaterThan(0);
    });

    it("should handle D1 errors gracefully", async () => {
      const db = {
        prepare: vi.fn().mockImplementation(() => ({
          all: vi.fn().mockRejectedValue(new Error("D1 unavailable")),
        })),
      } as any;

      const data = [
        {
          manufacturer: "Test",
          model_name: "T1",
          chemistry: "VRLA",
          nominal_voltage: "12",
          cell_count: "6",
          nominal_capacity_ah: "100",
          length_mm: "350",
          width_mm: "170",
          height_mm: "200",
        },
      ];

      const result = await validateImportData(data, "batteries", db);
      // Should still produce results — D1-dependent rules skip
      expect(result.totalRules).toBeGreaterThan(0);
    });
  });
});
