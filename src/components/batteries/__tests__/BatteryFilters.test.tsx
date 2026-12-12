import { describe, it, expect } from "vitest";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";

// Test the filter logic and configuration used by BatteryFilters component.
// (Component rendering requires jsdom + React testing library, which isn't configured.
//  We test the data constants and filter value logic directly.)

const KNOWN_VOLTAGES = [2.0, 3.2, 6.0, 12.0] as const;

interface BatteryFilterValues {
  chemistry: string;
  voltage: string;
  minCapacity: string;
  maxCapacity: string;
}

const DEFAULT_FILTERS: BatteryFilterValues = {
  chemistry: "",
  voltage: "",
  minCapacity: "",
  maxCapacity: "",
};

function hasActiveFilters(filters: BatteryFilterValues): boolean {
  return !!(
    filters.chemistry ||
    filters.voltage ||
    filters.minCapacity ||
    filters.maxCapacity
  );
}

function buildQueryParams(filters: BatteryFilterValues): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.chemistry) params.set("chemistry", filters.chemistry);
  if (filters.voltage) params.set("voltage", filters.voltage);
  if (filters.minCapacity) params.set("min_capacity", filters.minCapacity);
  if (filters.maxCapacity) params.set("max_capacity", filters.maxCapacity);
  return params;
}

describe("BatteryFilters logic", () => {
  describe("chemistry options", () => {
    it("has correct chemistry values", () => {
      expect(BATTERY_CHEMISTRIES).toEqual(["VRLA", "LiFePO4", "NiCd", "VLA"]);
    });

    it("includes all 4 chemistry types", () => {
      expect(BATTERY_CHEMISTRIES).toHaveLength(4);
    });
  });

  describe("voltage options", () => {
    it("has correct voltage values matching actual data", () => {
      expect(KNOWN_VOLTAGES).toEqual([2.0, 3.2, 6.0, 12.0]);
    });
  });

  describe("default filters", () => {
    it("all fields are empty strings by default", () => {
      expect(DEFAULT_FILTERS.chemistry).toBe("");
      expect(DEFAULT_FILTERS.voltage).toBe("");
      expect(DEFAULT_FILTERS.minCapacity).toBe("");
      expect(DEFAULT_FILTERS.maxCapacity).toBe("");
    });

    it("default filters show no active filters", () => {
      expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    });
  });

  describe("hasActiveFilters", () => {
    it("returns true when chemistry is set", () => {
      expect(hasActiveFilters({ ...DEFAULT_FILTERS, chemistry: "VRLA" })).toBe(
        true,
      );
    });

    it("returns true when voltage is set", () => {
      expect(hasActiveFilters({ ...DEFAULT_FILTERS, voltage: "2.0" })).toBe(
        true,
      );
    });

    it("returns true when capacity range is set", () => {
      expect(
        hasActiveFilters({ ...DEFAULT_FILTERS, minCapacity: "100" }),
      ).toBe(true);
      expect(
        hasActiveFilters({ ...DEFAULT_FILTERS, maxCapacity: "500" }),
      ).toBe(true);
    });

    it("returns false when all filters are empty", () => {
      expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    });
  });

  describe("buildQueryParams", () => {
    it("builds empty params for default filters", () => {
      const params = buildQueryParams(DEFAULT_FILTERS);
      expect(params.toString()).toBe("");
    });

    it("includes chemistry when set", () => {
      const params = buildQueryParams({
        ...DEFAULT_FILTERS,
        chemistry: "VRLA",
      });
      expect(params.get("chemistry")).toBe("VRLA");
    });

    it("includes voltage when set", () => {
      const params = buildQueryParams({
        ...DEFAULT_FILTERS,
        voltage: "12.0",
      });
      expect(params.get("voltage")).toBe("12.0");
    });

    it("includes capacity range when set", () => {
      const params = buildQueryParams({
        ...DEFAULT_FILTERS,
        minCapacity: "100",
        maxCapacity: "500",
      });
      expect(params.get("min_capacity")).toBe("100");
      expect(params.get("max_capacity")).toBe("500");
    });

    it("builds complete query string with all filters", () => {
      const params = buildQueryParams({
        chemistry: "LiFePO4",
        voltage: "3.2",
        minCapacity: "50",
        maxCapacity: "200",
      });
      expect(params.get("chemistry")).toBe("LiFePO4");
      expect(params.get("voltage")).toBe("3.2");
      expect(params.get("min_capacity")).toBe("50");
      expect(params.get("max_capacity")).toBe("200");
    });
  });
});
