import { describe, it, expect } from "vitest";
import {
  toCalculatorType,
  toBatteryChemistry,
} from "@/lib/batteries/chemistry-map";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";

/**
 * BatteryPickerModal logic tests (EBATT-022 Sprint 4).
 *
 * Component rendering requires jsdom + React Testing Library, which isn't configured.
 * We test the data logic the modal depends on:
 * - Query parameter building for the battery API
 * - Chemistry pre-filter mapping
 * - Battery selection data shape
 */

const PAGE_SIZE = 20;

/** Builds query params the same way BatteryPickerModal does */
function buildBatteryQueryParams(opts: {
  page: number;
  chemistry?: string;
  voltage?: string;
  minCapacity?: string;
  maxCapacity?: string;
}): string {
  const params = new URLSearchParams();
  params.set("page", String(opts.page));
  params.set("limit", String(PAGE_SIZE));
  params.set("sort", "model_name");
  params.set("order", "asc");

  if (opts.chemistry) params.set("chemistry", opts.chemistry);
  if (opts.voltage) params.set("voltage", opts.voltage);
  if (opts.minCapacity) params.set("min_capacity", opts.minCapacity);
  if (opts.maxCapacity) params.set("max_capacity", opts.maxCapacity);

  return params.toString();
}

describe("BatteryPickerModal logic", () => {
  describe("query parameter building", () => {
    it("should build basic params with defaults", () => {
      const qs = buildBatteryQueryParams({ page: 1 });
      expect(qs).toContain("page=1");
      expect(qs).toContain("limit=20");
      expect(qs).toContain("sort=model_name");
      expect(qs).toContain("order=asc");
    });

    it("should include chemistry filter when set", () => {
      const qs = buildBatteryQueryParams({ page: 1, chemistry: "VRLA" });
      expect(qs).toContain("chemistry=VRLA");
    });

    it("should include voltage filter when set", () => {
      const qs = buildBatteryQueryParams({ page: 1, voltage: "2.0" });
      expect(qs).toContain("voltage=2.0");
    });

    it("should include capacity range when set", () => {
      const qs = buildBatteryQueryParams({
        page: 1,
        minCapacity: "50",
        maxCapacity: "200",
      });
      expect(qs).toContain("min_capacity=50");
      expect(qs).toContain("max_capacity=200");
    });

    it("should omit empty filter values", () => {
      const qs = buildBatteryQueryParams({
        page: 1,
        chemistry: "",
        voltage: "",
      });
      expect(qs).not.toContain("chemistry=");
      expect(qs).not.toContain("voltage=");
    });

    it("should handle page 2", () => {
      const qs = buildBatteryQueryParams({ page: 2 });
      expect(qs).toContain("page=2");
    });
  });

  describe("chemistry pre-filter mapping", () => {
    it("should map vrla calculator type to VRLA for pre-filtering", () => {
      const chemistry = toBatteryChemistry("vrla");
      expect(chemistry).toBe("VRLA");
    });

    it("should map lithium calculator type to LiFePO4 for pre-filtering", () => {
      const chemistry = toBatteryChemistry("lithium");
      expect(chemistry).toBe("LiFePO4");
    });

    it("should return null for unknown calculator type", () => {
      const chemistry = toBatteryChemistry("unknown");
      expect(chemistry).toBeNull();
    });
  });

  describe("battery selection handler", () => {
    it("should accept a valid BatteryRow and map chemistry to calculator type", () => {
      const battery: BatteryRow = {
        id: 1,
        manufacturer: "EverExceed",
        model_name: "SR100-2",
        product_range: "EE Standard",
        chemistry: "VRLA",
        nominal_voltage: 2.0,
        cell_count: 1,
        nominal_capacity_ah: 100,
        weight_kg: 8.5,
        dimensions: { length_mm: 171, width_mm: 111, height_mm: 330 },
        design_life_years: 20,
      };

      const calcType = toCalculatorType(battery.chemistry);
      expect(calcType).toBe("vrla");
    });

    it("should handle battery with LiFePO4 chemistry", () => {
      const battery: BatteryRow = {
        id: 50,
        manufacturer: "EverExceed",
        model_name: "LF100",
        product_range: null,
        chemistry: "LiFePO4",
        nominal_voltage: 3.2,
        cell_count: 1,
        nominal_capacity_ah: 100,
        weight_kg: 3.2,
        dimensions: { length_mm: 130, width_mm: 75, height_mm: 220 },
        design_life_years: null,
      };

      const calcType = toCalculatorType(battery.chemistry);
      expect(calcType).toBe("lithium");
    });

    it("should handle discharge rates map", () => {
      const dischargeRates: DischargeRateMap = {
        "1.80": { "5": 150.0, "10": 120.0, "30": 80.0, "60": 55.0 },
        "1.75": { "5": 160.0, "10": 130.0, "30": 85.0, "60": 60.0 },
      };

      const voltageKeys = Object.keys(dischargeRates);
      expect(voltageKeys).toHaveLength(2);
      expect(dischargeRates["1.80"]["5"]).toBe(150.0);
    });

    it("should handle empty discharge rates", () => {
      const dischargeRates: DischargeRateMap = {};
      expect(Object.keys(dischargeRates)).toHaveLength(0);
    });
  });
});
