/**
 * Tests for battery, discharge rate, and import validation rules (EBATT-033 Phase 2).
 */
import { describe, it, expect } from "vitest";
import { BATTERY_RULES } from "@/lib/validation/rules/battery-rules";
import {
  DISCHARGE_RULES,
  checkEodvForChemistry,
  checkSingleModelMonotonicity,
  EODV_POLICY,
  LITHIUM_EODV_SENTINEL,
} from "@/lib/validation/rules/discharge-rules";
import { IMPORT_RULES } from "@/lib/validation/rules/import-rules";
import { getAllRules, getRulesForCategory } from "@/lib/validation/rules";
import {
  approvedDischargeRateSchema,
  extractedDischargeRateSchema,
} from "@/lib/import-export/extraction-schemas";
import type { ValidationIssue } from "@/lib/validation/types";

// --- Helpers ---

function findRule(rules: typeof BATTERY_RULES, id: string) {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error(`Rule ${id} not found`);
  return rule;
}

/** All rules in this test file are synchronous — cast to array for indexing. */
function runRule(
  rules: typeof BATTERY_RULES,
  id: string,
  data: Record<string, unknown>[],
  context?: { existingModels?: Set<string>; existingManufacturers?: string[] },
): ValidationIssue[] {
  return findRule(rules, id).validate(data, context) as ValidationIssue[];
}

// --- Battery Rules ---

describe("Battery rules", () => {
  describe("BT-CHEM-001: Valid chemistry type", () => {
    it("should pass for valid chemistries", () => {
      const data = [
        { chemistry: "VRLA" },
        { chemistry: "LiFePO4" },
        { chemistry: "NiCd" },
        { chemistry: "VLA" },
      ];
      expect(runRule(BATTERY_RULES, "BT-CHEM-001", data)).toHaveLength(0);
    });

    it("should fail for unknown chemistry", () => {
      const data = [{ chemistry: "AGM" }];
      const issues = runRule(BATTERY_RULES, "BT-CHEM-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].ruleId).toBe("BT-CHEM-001");
      expect(issues[0].severity).toBe("error");
      expect(issues[0].message).toContain("AGM");
    });

    it("should skip rows without chemistry", () => {
      const data = [{ model_name: "Test" }];
      expect(runRule(BATTERY_RULES, "BT-CHEM-001", data)).toHaveLength(0);
    });
  });

  describe("BT-VOLT-001: Voltage within chemistry range", () => {
    it("should pass for valid VRLA voltage", () => {
      const data = [{ chemistry: "VRLA", nominal_voltage: 12 }];
      expect(runRule(BATTERY_RULES, "BT-VOLT-001", data)).toHaveLength(0);
    });

    it("should warn for VRLA voltage outside range", () => {
      const data = [{ chemistry: "VRLA", nominal_voltage: 50 }];
      const issues = runRule(BATTERY_RULES, "BT-VOLT-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
      expect(issues[0].message).toContain("50V");
    });

    it("should error for negative voltage", () => {
      const data = [{ chemistry: "VRLA", nominal_voltage: -2 }];
      const issues = runRule(BATTERY_RULES, "BT-VOLT-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });

    it("should pass for valid LiFePO4 voltage", () => {
      const data = [{ chemistry: "LiFePO4", nominal_voltage: 3.2 }];
      expect(runRule(BATTERY_RULES, "BT-VOLT-001", data)).toHaveLength(0);
    });
  });

  describe("BT-VOLT-002: Cell count matches voltage", () => {
    it("should pass for matching cell count and voltage", () => {
      const data = [
        { chemistry: "VRLA", nominal_voltage: 12, cell_count: 6 },
      ];
      expect(runRule(BATTERY_RULES, "BT-VOLT-002", data)).toHaveLength(0);
    });

    it("should warn for mismatched cell count and voltage", () => {
      const data = [
        { chemistry: "VRLA", nominal_voltage: 12, cell_count: 3 },
      ];
      const issues = runRule(BATTERY_RULES, "BT-VOLT-002", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
      expect(issues[0].message).toContain("Cell count");
    });
  });

  describe("BT-CAP-001: Capacity within plausible range", () => {
    it("should pass for valid VRLA capacity", () => {
      const data = [{ chemistry: "VRLA", nominal_capacity_ah: 200 }];
      expect(runRule(BATTERY_RULES, "BT-CAP-001", data)).toHaveLength(0);
    });

    it("should error for negative capacity", () => {
      const data = [{ chemistry: "VRLA", nominal_capacity_ah: -10 }];
      const issues = runRule(BATTERY_RULES, "BT-CAP-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });

    it("should warn for VRLA capacity exceeding range", () => {
      const data = [{ chemistry: "VRLA", nominal_capacity_ah: 15000 }];
      const issues = runRule(BATTERY_RULES, "BT-CAP-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("BT-DIM-001: Dimensions plausible", () => {
    it("should pass for valid dimensions", () => {
      const data = [{ length_mm: 350, width_mm: 170, height_mm: 200 }];
      expect(runRule(BATTERY_RULES, "BT-DIM-001", data)).toHaveLength(0);
    });

    it("should error for dimensions too small", () => {
      const data = [{ length_mm: 2 }];
      const issues = runRule(BATTERY_RULES, "BT-DIM-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].field).toBe("length_mm");
    });

    it("should error for dimensions too large", () => {
      const data = [{ height_mm: 8000 }];
      const issues = runRule(BATTERY_RULES, "BT-DIM-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].field).toBe("height_mm");
    });
  });

  describe("BT-DIM-002: Volume vs capacity plausibility", () => {
    it("should pass for reasonable volume/capacity ratio", () => {
      // 350x170x200mm = 11900cm3, 200Ah -> 0.0168 Ah/cm3 — within bounds
      const data = [
        {
          length_mm: 350,
          width_mm: 170,
          height_mm: 200,
          nominal_capacity_ah: 200,
        },
      ];
      expect(runRule(BATTERY_RULES, "BT-DIM-002", data)).toHaveLength(0);
    });

    it("should warn for extreme volume/capacity ratio", () => {
      // 10x10x10mm = 1cm3, 10000Ah -> 10000 Ah/cm3 — way too high
      const data = [
        {
          length_mm: 10,
          width_mm: 10,
          height_mm: 10,
          nominal_capacity_ah: 10000,
        },
      ];
      const issues = runRule(BATTERY_RULES, "BT-DIM-002", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("BT-WGT-001: Weight plausibility", () => {
    it("should pass for reasonable weight/capacity ratio", () => {
      const data = [
        { chemistry: "VRLA", weight_kg: 60, nominal_capacity_ah: 200 },
      ];
      expect(runRule(BATTERY_RULES, "BT-WGT-001", data)).toHaveLength(0);
    });

    it("should warn for implausible weight", () => {
      const data = [
        { chemistry: "VRLA", weight_kg: 0.1, nominal_capacity_ah: 200 },
      ];
      const issues = runRule(BATTERY_RULES, "BT-WGT-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("BT-LIFE-001: Design life within range", () => {
    it("should pass for valid VRLA design life", () => {
      const data = [{ chemistry: "VRLA", design_life_years: 10 }];
      expect(runRule(BATTERY_RULES, "BT-LIFE-001", data)).toHaveLength(0);
    });

    it("should warn for VRLA design life beyond range", () => {
      const data = [{ chemistry: "VRLA", design_life_years: 40 }];
      const issues = runRule(BATTERY_RULES, "BT-LIFE-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("BT-DUP-001: Duplicate detection", () => {
    it("should warn when model exists in database", () => {
      const data = [{ model_name: "EX-12V100" }];
      const ctx = { existingModels: new Set(["EX-12V100"]) };
      const issues = runRule(BATTERY_RULES, "BT-DUP-001", data, ctx);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
      expect(issues[0].message).toContain("already exists");
    });

    it("should skip when no context provided", () => {
      const data = [{ model_name: "EX-12V100" }];
      expect(runRule(BATTERY_RULES, "BT-DUP-001", data)).toHaveLength(0);
    });

    it("should pass for new model", () => {
      const data = [{ model_name: "NEW-MODEL" }];
      const ctx = { existingModels: new Set(["EX-12V100"]) };
      expect(runRule(BATTERY_RULES, "BT-DUP-001", data, ctx)).toHaveLength(0);
    });
  });
});

// --- Discharge Rate Rules ---

describe("Discharge rate rules", () => {
  describe("DR-EVP-001: End voltage within chemistry range", () => {
    it("should pass for valid VRLA end voltage", () => {
      const data = [{ chemistry: "VRLA", end_voltage_vpc: 1.75 }];
      expect(runRule(DISCHARGE_RULES, "DR-EVP-001", data)).toHaveLength(0);
    });

    it("should error for VRLA end voltage out of range", () => {
      const data = [{ chemistry: "VRLA", end_voltage_vpc: 0.5 }];
      const issues = runRule(DISCHARGE_RULES, "DR-EVP-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });
  });

  describe("DR-EVP-002: End voltage below nominal", () => {
    it("should pass for end voltage below nominal", () => {
      const data = [{ chemistry: "VRLA", end_voltage_vpc: 1.75 }];
      expect(runRule(DISCHARGE_RULES, "DR-EVP-002", data)).toHaveLength(0);
    });

    it("should error for end voltage above nominal", () => {
      const data = [{ chemistry: "VRLA", end_voltage_vpc: 2.1 }];
      const issues = runRule(DISCHARGE_RULES, "DR-EVP-002", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });

    // EBATT-408 Sprint 5: a sentinel chemistry records no per-cell end voltage,
    // so "below nominal" is not a meaningful comparison. DR-EVP-001 owns the
    // sentinel's admissibility; comparing here would emit two messages for one
    // defect.
    it("should skip sentinel chemistries instead of comparing to a nominal", () => {
      const data = [{ chemistry: "LiFePO4", end_voltage_vpc: 0 }];
      expect(runRule(DISCHARGE_RULES, "DR-EVP-002", data)).toHaveLength(0);
    });
  });

  // EBATT-408 Sprint 5 — the chemistry-conditional EODV policy. The VALUES
  // asserted here are the ruling in docs/architecture-status/EBATT-408.md
  // §"Question 2", derived from Sprint 1's 2813-row production capture.
  describe("EBATT-408: checkEodvForChemistry / EODV_POLICY", () => {
    it("rejects the 0 sentinel for VRLA", () => {
      const failure = checkEodvForChemistry("VRLA", 0);
      expect(failure).not.toBeNull();
      expect(failure).toContain("VRLA");
    });

    it("admits the 0 sentinel for LiFePO4", () => {
      // The observable form of the Question 2 ruling: rows at 0 are exactly and
      // only LiFePO4 (n=242), and LiFePO4 rows sit exactly and only at 0.
      expect(checkEodvForChemistry("LiFePO4", LITHIUM_EODV_SENTINEL)).toBeNull();
      expect(checkEodvForChemistry("LiFePO4", 0)).toBeNull();
    });

    it("rejects a per-cell LiFePO4 end voltage — the reversal of the old 2.40-3.20 range", () => {
      // The former END_VOLTAGE_RANGES.LiFePO4 = { min: 2.40, max: 3.20 }
      // PERMITTED this value. It is now rejected.
      expect(checkEodvForChemistry("LiFePO4", 2.5)).not.toBeNull();
    });

    it("admits an unknown chemistry", () => {
      // The guard catches a wrong value for a KNOWN chemistry; it does not
      // police the chemistry enum, which the batteries.chemistry CHECK
      // constraint already does.
      expect(checkEodvForChemistry("SomeNewChem", 1.75)).toBeNull();
      expect(checkEodvForChemistry("", 1.75)).toBeNull();
    });

    it("keeps the non-lead-acid per-cell entries through the fold", () => {
      expect(checkEodvForChemistry("NiCd", 1.0)).toBeNull();
      expect(checkEodvForChemistry("NiCd", 1.5)).not.toBeNull();
      expect(EODV_POLICY.NiCd).toEqual({
        kind: "per-cell",
        min: 0.80,
        max: 1.15, // ADR-019 (a.4)
        nominalCellVoltage: 1.2,
      });
    });

    it("ADR-019 (a.2): admits the vendor 2C5 cut-off at 0.80 V/cell", () => {
      // EverExceed's NiCd operating manual Table 2 specifies >= 0.8 V/cell as the
      // cut-off for a 2 C5 (~10 minute) discharge. The former 0.85 floor rejected
      // that as an invalid datasheet value, which was wrong. Asserting the
      // boundary in BOTH directions so the widening cannot silently drift back
      // and so it cannot be widened further without this failing.
      expect(checkEodvForChemistry("NiCd", 0.80)).toBeNull();
      expect(checkEodvForChemistry("NiCd", 0.79)).not.toBeNull();
    });

    it("ADR-019 (a.4): admits the EBL Range 1.14 V/cell final voltage", () => {
      // EverExceed's "Pocket Plate EBL Range" datasheet publishes complete
      // discharge tables headed "Final voltage: 1.14 V/cell" — two of its eight
      // tables, ~1,450 current values. The former max of 1.10 REJECTED all of it:
      //   checkEodvForChemistry("NiCd", 1.14)
      //     -> "End voltage 1.14V/cell outside NiCd range (0.8-1.1V/cell)"
      //
      // That ceiling was never measured against NiCd data. It comes from
      // EBATT-408's production capture, which contained ZERO NiCd rows — it was
      // derived from the absence of the data it excluded. Ruling (a.4) widens it
      // to 1.15 by the same reasoning ruling (a.2) used for the floor.
      expect(checkEodvForChemistry("NiCd", 1.14)).toBeNull();

      // The other three published EBL final voltages, so the whole datasheet set
      // is covered rather than just the one that was broken.
      expect(checkEodvForChemistry("NiCd", 1.10)).toBeNull();
      expect(checkEodvForChemistry("NiCd", 1.05)).toBeNull();
      expect(checkEodvForChemistry("NiCd", 1.0)).toBeNull();

      // BOTH directions at the new boundary, so 1.15 can neither drift back down
      // (re-breaking 1.14 ingest) nor creep toward the 1.2 V/cell nominal, at or
      // above which a "discharge" is not a discharge.
      expect(checkEodvForChemistry("NiCd", 1.15)).toBeNull();
      expect(checkEodvForChemistry("NiCd", 1.16)).not.toBeNull();
      expect(EODV_POLICY.NiCd).toEqual({
        kind: "per-cell",
        min: 0.8,
        max: 1.15,
        nominalCellVoltage: 1.2,
      });
    });

    it("ADR-019 (a.3): keeps 1.90 V/cell importable for lead-acid, though we hold no such rows yet", () => {
      // OWNER RULING, ADR-019 addendum (a.3), 2026-08-25: "some manufacturers
      // publish discharge data for 1.90 volts per cell, so make accommodations
      // for that, even though we may not have any data yet."
      //
      // The production capture in docs/references/CATALOGUE-COVERAGE-AUDIT.md §3
      // holds ZERO discharge_rates rows at 1.90 — only 0, 1.67, 1.75, 1.80, 1.85.
      // That absence is our catalogue's, not the engineering's, and it must never
      // become a reason to narrow this bound: doing so would silently make a
      // manufacturer's 1.90 V/cell datasheet unimportable, with no test failing.
      //
      // This is the INGEST half of the accommodation. The calculator half — that
      // 1.90 stays an adjudicated duty class and so never trips ADR-019 (d)'s
      // "atypical / NOT FINAL" warning — is pinned alongside LEAD_ACID_EODV_CLASSES.
      expect(checkEodvForChemistry("VRLA", 1.9)).toBeNull();
      expect(checkEodvForChemistry("VLA", 1.9)).toBeNull();

      // Assert the bound in BOTH directions, so it can neither narrow (breaking
      // 1.90 ingest) nor widen past nominal (2.0 V/cell is not a discharge).
      expect(checkEodvForChemistry("VRLA", 2.0)).toBeNull();
      expect(checkEodvForChemistry("VRLA", 2.01)).not.toBeNull();
      expect(checkEodvForChemistry("VRLA", 1.6)).toBeNull();
      expect(checkEodvForChemistry("VRLA", 1.59)).not.toBeNull();

      // The values themselves, so a refactor cannot move them unnoticed.
      expect(EODV_POLICY.VRLA).toEqual({
        kind: "per-cell",
        min: 1.6,
        max: 2.0,
        nominalCellVoltage: 2.0,
      });
      expect(EODV_POLICY.VLA).toEqual(EODV_POLICY.VRLA);
    });

    it("DR-EVP-001 admits the LiFePO4 sentinel", () => {
      const data = [{ chemistry: "LiFePO4", end_voltage_vpc: 0 }];
      expect(runRule(DISCHARGE_RULES, "DR-EVP-001", data)).toHaveLength(0);
    });

    it("DR-EVP-001 is silent when the row carries no chemistry at all", () => {
      // No regression for callers that supply none — EODV_POLICY[""] is
      // undefined, so the rule returns nothing.
      const data = [{ end_voltage_vpc: 0 }];
      expect(runRule(DISCHARGE_RULES, "DR-EVP-001", data)).toHaveLength(0);
    });

    it("DR-EVP-001 rejects VRLA at 0 with the issue shape import-engine back-maps on", () => {
      const data = [{ chemistry: "VRLA", end_voltage_vpc: 0 }];
      const issues = runRule(DISCHARGE_RULES, "DR-EVP-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
      expect(issues[0].field).toBe("end_voltage_vpc");
      expect(issues[0].row).toBe(1);
      expect(issues[0].value).toBe(0);
    });
  });

  describe("DR-AMP-001: Discharge amps within C-rate bounds", () => {
    it("should pass for reasonable discharge rate", () => {
      const data = [{ amps: 500, nominal_capacity_ah: 200 }];
      expect(runRule(DISCHARGE_RULES, "DR-AMP-001", data)).toHaveLength(0);
    });

    it("should warn for excessive C-rate", () => {
      // 5000A from 200Ah = 25C — exceeds 10C limit
      const data = [{ amps: 5000, nominal_capacity_ah: 200 }];
      const issues = runRule(DISCHARGE_RULES, "DR-AMP-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("DR-DUR-001: Duration within standard range", () => {
    it("should pass for valid duration", () => {
      const data = [{ duration_minutes: 60 }];
      expect(runRule(DISCHARGE_RULES, "DR-DUR-001", data)).toHaveLength(0);
    });

    it("should error for duration exceeding range", () => {
      const data = [{ duration_minutes: 600 }];
      const issues = runRule(DISCHARGE_RULES, "DR-DUR-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });

    it("should error for zero duration", () => {
      const data = [{ duration_minutes: 0 }];
      const issues = runRule(DISCHARGE_RULES, "DR-DUR-001", data);
      expect(issues).toHaveLength(1);
    });
  });

  describe("DR-MON-001: Discharge rate monotonicity", () => {
    it("should pass for monotonic discharge data", () => {
      const data = [
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
      ];
      expect(runRule(DISCHARGE_RULES, "DR-MON-001", data)).toHaveLength(0);
    });

    // EBATT-491 — severity is "error", not "warning": the rule is enforcing on
    // the CSV import path as of this spec, and import-engine.ts:326 skips any
    // issue that is not critical/error.
    it("should error for non-monotonic discharge data", () => {
      const data = [
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 300 },
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 500 },
      ];
      const issues = runRule(DISCHARGE_RULES, "DR-MON-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
      expect(issues[0].message).toContain("Non-monotonic");
    });

    it("should check monotonicity per group (model + end_voltage)", () => {
      const data = [
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
        { model_name: "A", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
        { model_name: "B", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 200 },
        { model_name: "B", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 250 },
      ];
      const issues = runRule(DISCHARGE_RULES, "DR-MON-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].message).toContain("B");
    });
  });

  // EBATT-491 §4.3 — the shared leaf the curated Atlas path calls in Sprint 2.
  // Covered directly here because the export lands a sprint before its only
  // production caller does.
  describe("checkSingleModelMonotonicity", () => {
    it("should return null for a clean single-model series", () => {
      expect(
        checkSingleModelMonotonicity("CLEAN-1", [
          { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
          { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
          { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
        ]),
      ).toBeNull();
    });

    it("should name the rule id and the caller-supplied model on a duration-axis violation", () => {
      const message = checkSingleModelMonotonicity("OPZS-DEF", [
        { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 300 },
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 500 },
      ]);
      expect(message).not.toBeNull();
      expect(message).toContain("DR-MON-001");
      // The signature takes a model name precisely so it reaches the
      // operator-facing message; the curated path has no model_name column.
      expect(message).toContain("OPZS-DEF");
    });
  });

  describe("DR-REF-001: Battery reference exists", () => {
    it("should pass when model exists in context", () => {
      const data = [{ model_name: "EX-12V100" }];
      const ctx = { existingModels: new Set(["EX-12V100"]) };
      expect(runRule(DISCHARGE_RULES, "DR-REF-001", data, ctx)).toHaveLength(0);
    });

    it("should error when model does not exist", () => {
      const data = [{ model_name: "NONEXISTENT" }];
      const ctx = { existingModels: new Set(["EX-12V100"]) };
      const issues = runRule(DISCHARGE_RULES, "DR-REF-001", data, ctx);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });

    it("should skip when no context", () => {
      const data = [{ model_name: "ANYTHING" }];
      expect(runRule(DISCHARGE_RULES, "DR-REF-001", data)).toHaveLength(0);
    });
  });

  // EBATT-408 / #702 — synthetic C/t fill-in detection.
  describe("DR-SYN-001: Discharge series is measured, not C/t fill-in", () => {
    it("should error for a synthetic C/t series (delivered Ah constant)", () => {
      // amps = 100Ah / (duration / 60) — delivered Ah is exactly 100 at every
      // duration, the signature the rule exists to catch.
      const data = [
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 200 },
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 240, amps: 25 },
      ];
      const issues = runRule(DISCHARGE_RULES, "DR-SYN-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].ruleId).toBe("DR-SYN-001");
      expect(issues[0].severity).toBe("error");
      expect(issues[0].message).toContain("SYN-100");
      // Row is the group's FIRST row (1-based), which the import-engine
      // enforcement step back-maps onto the model name.
      expect(issues[0].row).toBe(1);
    });

    it("should pass for a measured VRLA series (delivered Ah rises)", () => {
      // 250Ah / 300Ah / 340Ah delivered — real cells give up more charge at
      // lower rates. DR-MON-001 cannot tell this apart from the case above.
      const data = [
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
      ];
      expect(runRule(DISCHARGE_RULES, "DR-SYN-001", data)).toHaveLength(0);
    });

    it("should pass for a two-point series (verdict unknown)", () => {
      // Constant delivered Ah, but too few points to call it fabrication.
      const data = [
        { model_name: "SHORT", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { model_name: "SHORT", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
      ];
      expect(runRule(DISCHARGE_RULES, "DR-SYN-001", data)).toHaveLength(0);
    });

    it("should pass for a non-monotone spread series (verdict unknown)", () => {
      // Delivered Ah 350 / 300 / 340 — spreads, but does not rise.
      const data = [
        { model_name: "ODD", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 700 },
        { model_name: "ODD", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
        { model_name: "ODD", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
      ];
      expect(runRule(DISCHARGE_RULES, "DR-SYN-001", data)).toHaveLength(0);
    });

    it("should flag only the synthetic model when both appear in one upload", () => {
      const data = [
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 200 },
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 30, amps: 500 },
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 300 },
        { model_name: "VRLA-A", end_voltage_vpc: 1.75, duration_minutes: 120, amps: 170 },
      ];
      const issues = runRule(DISCHARGE_RULES, "DR-SYN-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].message).toContain("SYN-100");
    });

    it("should skip rows missing any required field", () => {
      const data = [
        { model_name: "SYN-100", end_voltage_vpc: 1.75, duration_minutes: 30 },
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
      ];
      expect(runRule(DISCHARGE_RULES, "DR-SYN-001", data)).toHaveLength(0);
    });
  });
});

// --- AI extraction bounds at the approve/write boundary (EBATT-408 §4.4) ---

describe("approvedDischargeRateSchema bounds", () => {
  const base = { model_name: "T1", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 50 };

  it("should accept a well-formed extracted rate", () => {
    expect(approvedDischargeRateSchema.safeParse(base).success).toBe(true);
  });

  it("should reject out-of-bounds values that were previously unbounded", () => {
    const rejected = [
      { ...base, end_voltage_vpc: -1 },
      { ...base, end_voltage_vpc: 12 },
      { ...base, duration_minutes: 0 },
      { ...base, amps: -5 },
    ];
    for (const candidate of rejected) {
      expect(approvedDischargeRateSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("should leave the generateObject() schema unbounded (bv-012 regression)", () => {
    // extractedDatasheetSchema is sent to Anthropic as output_format.schema,
    // which rejects minimum/maximum. If a later change moves these bounds back
    // onto extractedDischargeRateSchema, live PDF extraction breaks while every
    // mock stays green — so pin the absence of bounds here.
    expect(
      extractedDischargeRateSchema.safeParse({ ...base, end_voltage_vpc: 5.1 }).success,
    ).toBe(true);
    expect(
      extractedDischargeRateSchema.safeParse({ ...base, amps: 0 }).success,
    ).toBe(true);
  });
});

// --- Import Rules ---

describe("Import rules", () => {
  describe("IM-HDR-001: Required headers present", () => {
    it("should pass with all battery headers", () => {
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
      expect(runRule(IMPORT_RULES, "IM-HDR-001", data)).toHaveLength(0);
    });

    it("should detect missing battery headers", () => {
      const data = [{ manufacturer: "Test", model_name: "T1", chemistry: "VRLA" }];
      const issues = runRule(IMPORT_RULES, "IM-HDR-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("critical");
      expect(issues[0].message).toContain("Missing required battery headers");
    });

    it("should pass with all discharge rate headers", () => {
      const data = [
        {
          model_name: "T1",
          end_voltage_vpc: "1.75",
          duration_minutes: "60",
          amps: "300",
        },
      ];
      expect(runRule(IMPORT_RULES, "IM-HDR-001", data)).toHaveLength(0);
    });
  });

  describe("IM-ROW-001: Row count within limits", () => {
    it("should pass for normal row count", () => {
      const data = [{ test: "1" }, { test: "2" }];
      expect(runRule(IMPORT_RULES, "IM-ROW-001", data)).toHaveLength(0);
    });

    it("should error for empty data", () => {
      const issues = runRule(IMPORT_RULES, "IM-ROW-001", []);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("error");
    });
  });

  describe("IM-ENC-001: Valid UTF-8 encoding", () => {
    it("should pass for normal strings", () => {
      const data = [{ name: "EverExceed" }];
      expect(runRule(IMPORT_RULES, "IM-ENC-001", data)).toHaveLength(0);
    });

    it("should warn for replacement character", () => {
      const data = [{ name: "Bad\uFFFDChar" }];
      const issues = runRule(IMPORT_RULES, "IM-ENC-001", data);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("warning");
    });
  });

  describe("IM-FMT-001: Numeric fields are valid numbers", () => {
    it("should pass for valid numbers", () => {
      const data = [{ nominal_voltage: "12.5", cell_count: "6" }];
      expect(runRule(IMPORT_RULES, "IM-FMT-001", data)).toHaveLength(0);
    });

    it("should error for non-numeric values", () => {
      const data = [{ nominal_voltage: "N/A", cell_count: "#REF!" }];
      const issues = runRule(IMPORT_RULES, "IM-FMT-001", data);
      expect(issues).toHaveLength(2);
      expect(issues[0].severity).toBe("error");
      expect(issues[0].value).toBe("N/A");
    });

    it("should skip empty/missing values", () => {
      const data = [{ nominal_voltage: "", cell_count: undefined }];
      expect(runRule(IMPORT_RULES, "IM-FMT-001", data)).toHaveLength(0);
    });
  });

  describe("IM-MFG-001: Manufacturer name standardization", () => {
    it("should warn for case mismatch", () => {
      const data = [{ manufacturer: "everexceed" }];
      const ctx = { existingManufacturers: ["EverExceed"] };
      const issues = runRule(IMPORT_RULES, "IM-MFG-001", data, ctx);
      expect(issues).toHaveLength(1);
      expect(issues[0].severity).toBe("info");
      expect(issues[0].message).toContain("EverExceed");
    });

    it("should pass for exact match", () => {
      const data = [{ manufacturer: "EverExceed" }];
      const ctx = { existingManufacturers: ["EverExceed"] };
      expect(runRule(IMPORT_RULES, "IM-MFG-001", data, ctx)).toHaveLength(0);
    });

    it("should skip when no context", () => {
      const data = [{ manufacturer: "Test" }];
      expect(runRule(IMPORT_RULES, "IM-MFG-001", data)).toHaveLength(0);
    });
  });
});

// --- Rule Registry ---

describe("Rule registry", () => {
  it("should return all rules", () => {
    const all = getAllRules();
    expect(all.length).toBe(22); // EBATT-408: +DR-SYN-001; EBATT-444: +DR-MON-002
  });

  it("should filter by category", () => {
    const battery = getRulesForCategory("battery");
    expect(battery.length).toBe(9);
    expect(battery.every((r) => r.category === "battery")).toBe(true);

    const discharge = getRulesForCategory("discharge_rate");
    expect(discharge.length).toBe(8); // EBATT-408: +DR-SYN-001; EBATT-444: +DR-MON-002

    const imp = getRulesForCategory("import");
    expect(imp.length).toBe(5);
  });

  it("should have unique rule IDs", () => {
    const all = getAllRules();
    const ids = all.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
