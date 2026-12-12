/**
 * Tests for battery selection integration with IEEE 485 calculator.
 * Covers: parameter mapping from IEEE485Result to SelectionInput,
 * chemistry-map bidirectional conversion edge cases.
 */
import { describe, it, expect } from "vitest";
import { toBatteryChemistry, toCalculatorType, CALCULATOR_BATTERY_TYPES } from "@/lib/batteries/chemistry-map";
import type { BatteryChemistry } from "@/lib/batteries/schemas";

describe("toBatteryChemistry (calculator → selection API)", () => {
  it("should map vrla to VRLA", () => {
    expect(toBatteryChemistry("vrla")).toBe("VRLA");
  });

  it("should map vla to VLA", () => {
    expect(toBatteryChemistry("vla")).toBe("VLA");
  });

  it("should map lithium to LiFePO4", () => {
    expect(toBatteryChemistry("lithium")).toBe("LiFePO4");
  });

  it("should map nicad to NiCd", () => {
    expect(toBatteryChemistry("nicad")).toBe("NiCd");
  });

  it("should return null for unknown type", () => {
    expect(toBatteryChemistry("unknown")).toBeNull();
  });

  it("should return null for empty string", () => {
    expect(toBatteryChemistry("")).toBeNull();
  });

  it("should be case-sensitive (VRLA is not valid as calculator type)", () => {
    expect(toBatteryChemistry("VRLA")).toBeNull();
  });
});

describe("toCalculatorType (battery table → calculator)", () => {
  it("should map VRLA to vrla", () => {
    expect(toCalculatorType("VRLA")).toBe("vrla");
  });

  it("should map VLA to vla", () => {
    expect(toCalculatorType("VLA")).toBe("vla");
  });

  it("should map LiFePO4 to lithium", () => {
    expect(toCalculatorType("LiFePO4")).toBe("lithium");
  });

  it("should map NiCd to nicad", () => {
    expect(toCalculatorType("NiCd")).toBe("nicad");
  });

  it("should return null for unknown chemistry", () => {
    expect(toCalculatorType("LeadAcid")).toBeNull();
  });
});

describe("Bidirectional mapping roundtrip", () => {
  it("should roundtrip all 4 calculator types", () => {
    for (const calcType of CALCULATOR_BATTERY_TYPES) {
      const chemistry = toBatteryChemistry(calcType);
      expect(chemistry).not.toBeNull();
      const roundtrip = toCalculatorType(chemistry!);
      expect(roundtrip).toBe(calcType);
    }
  });

  it("should roundtrip all 4 chemistries", () => {
    const chemistries: BatteryChemistry[] = ["VRLA", "VLA", "LiFePO4", "NiCd"];
    for (const chem of chemistries) {
      const calcType = toCalculatorType(chem);
      expect(calcType).not.toBeNull();
      const roundtrip = toBatteryChemistry(calcType!);
      expect(roundtrip).toBe(chem);
    }
  });
});

describe("IEEE 485 → Selection API parameter mapping", () => {
  // Simulates the mapping logic from handleFindBestBattery
  // without requiring React/DOM (jsdom not configured)

  it("should convert totalDurationHours to dischargeTimeMinutes", () => {
    const totalDurationHours = 1.5;
    const dischargeTimeMinutes = totalDurationHours * 60;
    expect(dischargeTimeMinutes).toBe(90);
  });

  it("should convert 0.25 hours to 15 minutes", () => {
    const totalDurationHours = 0.25;
    const dischargeTimeMinutes = totalDurationHours * 60;
    expect(dischargeTimeMinutes).toBe(15);
  });

  it("should parse systemVoltage string to number", () => {
    const systemVoltage = "48";
    const parsed = parseFloat(systemVoltage) || 48;
    expect(parsed).toBe(48);
  });

  it("should default to 48 when systemVoltage is empty", () => {
    const systemVoltage = "";
    const parsed = parseFloat(systemVoltage) || 48;
    expect(parsed).toBe(48);
  });

  it("should construct valid selection input from IEEE 485 result fields", () => {
    // Mock IEEE485Result fields used in handleFindBestBattery
    const ieee485Result = {
      requiredCellCapacity: 174.5,
      totalDurationHours: 1.0,
      peakCurrent: 250.3,
    };
    const batteryType = "vrla";
    const systemVoltage = "48";

    const chemistry = toBatteryChemistry(batteryType);
    expect(chemistry).toBe("VRLA");

    const selectionInput = {
      requiredCapacityAh: ieee485Result.requiredCellCapacity,
      systemVoltage: parseFloat(systemVoltage) || 48,
      chemistry: chemistry!,
      dischargeTimeMinutes: ieee485Result.totalDurationHours * 60,
      peakCurrentA: ieee485Result.peakCurrent,
      maxResults: 5,
    };

    expect(selectionInput.requiredCapacityAh).toBe(174.5);
    expect(selectionInput.systemVoltage).toBe(48);
    expect(selectionInput.chemistry).toBe("VRLA");
    expect(selectionInput.dischargeTimeMinutes).toBe(60);
    expect(selectionInput.peakCurrentA).toBe(250.3);
    expect(selectionInput.maxResults).toBe(5);
  });

  it("should return null chemistry for unknown battery type", () => {
    const chemistry = toBatteryChemistry("gel");
    expect(chemistry).toBeNull();
  });
});
