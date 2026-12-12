import { describe, it, expect } from "vitest";
import {
  toCalculatorType,
  toBatteryChemistry,
  CALCULATOR_BATTERY_TYPES,
} from "../chemistry-map";
import { BATTERY_CHEMISTRIES } from "../schemas";

describe("chemistry-map", () => {
  describe("toCalculatorType", () => {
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
      expect(toCalculatorType("unknown")).toBeNull();
      expect(toCalculatorType("")).toBeNull();
    });
  });

  describe("toBatteryChemistry", () => {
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

    it("should return null for unknown calculator type", () => {
      expect(toBatteryChemistry("unknown")).toBeNull();
      expect(toBatteryChemistry("")).toBeNull();
    });
  });

  describe("round-trip consistency", () => {
    it("should round-trip all calculator types through both maps", () => {
      for (const calcType of CALCULATOR_BATTERY_TYPES) {
        const chemistry = toBatteryChemistry(calcType);
        expect(chemistry).not.toBeNull();
        const roundTripped = toCalculatorType(chemistry!);
        expect(roundTripped).toBe(calcType);
      }
    });

    it("should round-trip all battery chemistries through both maps", () => {
      for (const chemistry of BATTERY_CHEMISTRIES) {
        const calcType = toCalculatorType(chemistry);
        expect(calcType).not.toBeNull();
        const roundTripped = toBatteryChemistry(calcType!);
        expect(roundTripped).toBe(chemistry);
      }
    });
  });

  describe("coverage", () => {
    it("should cover all 4 battery chemistries", () => {
      expect(BATTERY_CHEMISTRIES).toHaveLength(4);
      for (const chem of BATTERY_CHEMISTRIES) {
        expect(toCalculatorType(chem)).not.toBeNull();
      }
    });

    it("should cover all 4 calculator battery types", () => {
      expect(CALCULATOR_BATTERY_TYPES).toHaveLength(4);
      for (const calcType of CALCULATOR_BATTERY_TYPES) {
        expect(toBatteryChemistry(calcType)).not.toBeNull();
      }
    });
  });
});
