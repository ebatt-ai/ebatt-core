/**
 * Tests for EBATT-048 Sprint 3: Battery picker integration.
 * Covers: PickerBattery type mapping, UserBatteryTab helpers,
 * discharge rate conversion, and CatalogBatteryTab source tagging.
 */
import { describe, it, expect } from "vitest";
import type { BatteryRow, PickerBattery } from "@/lib/batteries/schemas";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";
import {
  mapUserBatteryToPickerBattery,
  mapUserDischargeRatesToMap,
} from "@/components/batteries/UserBatteryTab";

// --- Test fixtures ---

const FULL_USER_BATTERY: UserBatteryRow = {
  id: "abc-123-def",
  user_id: "user-1",
  source_extraction_id: "ext-1",
  manufacturer: "TestCorp",
  model_name: "TC-100",
  product_range: "Pro Series",
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  weight_kg: 32.5,
  length_mm: 350,
  width_mm: 175,
  height_mm: 190,
  design_life_years: 15,
  datasheet_r2_key: "user-datasheets/user-1/file.pdf",
  created_at: 1709800000,
  updated_at: 1709800000,
};

const MINIMAL_USER_BATTERY: UserBatteryRow = {
  id: "min-456",
  user_id: "user-2",
  source_extraction_id: null,
  manufacturer: null,
  model_name: "BasicCell",
  product_range: null,
  chemistry: "LiFePO4",
  nominal_voltage: 3.2,
  cell_count: null,
  nominal_capacity_ah: 50,
  weight_kg: null,
  length_mm: null,
  width_mm: null,
  height_mm: null,
  design_life_years: null,
  datasheet_r2_key: null,
  created_at: 1709800000,
  updated_at: 1709800000,
};

const CATALOG_BATTERY: BatteryRow = {
  id: 42,
  manufacturer: "EverExceed",
  model_name: "EX-200",
  product_range: null,
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 200,
  weight_kg: 58,
  dimensions: {
    length_mm: 520,
    width_mm: 240,
    height_mm: 220,
  },
  design_life_years: 20,
};

// --- mapUserBatteryToPickerBattery tests ---

describe("mapUserBatteryToPickerBattery", () => {
  it("maps all fields correctly for a fully populated battery", () => {
    const result = mapUserBatteryToPickerBattery(FULL_USER_BATTERY);

    expect(result.id).toBe("abc-123-def");
    expect(result.source).toBe("user");
    expect(result.manufacturer).toBe("TestCorp");
    expect(result.model_name).toBe("TC-100");
    expect(result.product_range).toBe("Pro Series");
    expect(result.chemistry).toBe("VRLA");
    expect(result.nominal_voltage).toBe(12);
    expect(result.cell_count).toBe(6);
    expect(result.nominal_capacity_ah).toBe(100);
    expect(result.weight_kg).toBe(32.5);
    expect(result.dimensions).toEqual({
      length_mm: 350,
      width_mm: 175,
      height_mm: 190,
    });
    expect(result.design_life_years).toBe(15);
  });

  it("handles null dimensions with chemistry-based defaults (not 0)", () => {
    const result = mapUserBatteryToPickerBattery(MINIMAL_USER_BATTERY);

    // Sprint 5 fix: LiFePO4 defaults instead of 0
    expect(result.dimensions).toEqual({
      length_mm: 280,
      width_mm: 168,
      height_mm: 210,
    });
    expect(result.dimensionsEstimated).toBe(true);
  });

  it("defaults null manufacturer to 'Unknown'", () => {
    const result = mapUserBatteryToPickerBattery(MINIMAL_USER_BATTERY);
    expect(result.manufacturer).toBe("Unknown");
  });

  it("defaults null cell_count to 0", () => {
    const result = mapUserBatteryToPickerBattery(MINIMAL_USER_BATTERY);
    expect(result.cell_count).toBe(0);
  });

  it("passes through null weight_kg and design_life_years", () => {
    const result = mapUserBatteryToPickerBattery(MINIMAL_USER_BATTERY);
    expect(result.weight_kg).toBeNull();
    expect(result.design_life_years).toBeNull();
  });

  it("preserves string id from user battery", () => {
    const result = mapUserBatteryToPickerBattery(FULL_USER_BATTERY);
    expect(typeof result.id).toBe("string");
    expect(result.id).toBe("abc-123-def");
  });

  it("sets source to 'user'", () => {
    const result = mapUserBatteryToPickerBattery(FULL_USER_BATTERY);
    expect(result.source).toBe("user");
  });
});

// --- mapUserDischargeRatesToMap tests ---

describe("mapUserDischargeRatesToMap", () => {
  it("converts flat array to nested map correctly", () => {
    const rates = [
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 45 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 30 },
      { end_voltage_vpc: 1.80, duration_minutes: 60, amps: 42 },
    ];

    const result = mapUserDischargeRatesToMap(rates);

    expect(result["1.75"]["60"]).toBe(45);
    expect(result["1.75"]["120"]).toBe(30);
    expect(result["1.8"]["60"]).toBe(42);
  });

  it("returns empty object for empty array", () => {
    const result = mapUserDischargeRatesToMap([]);
    expect(result).toEqual({});
  });

  it("groups by end_voltage_vpc correctly", () => {
    const rates = [
      { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 60 },
      { end_voltage_vpc: 1.80, duration_minutes: 30, amps: 55 },
      { end_voltage_vpc: 1.85, duration_minutes: 30, amps: 50 },
    ];

    const result = mapUserDischargeRatesToMap(rates);

    expect(Object.keys(result)).toHaveLength(3);
    expect(result["1.75"]).toBeDefined();
    expect(result["1.8"]).toBeDefined();
    expect(result["1.85"]).toBeDefined();
  });

  it("handles multiple durations for same voltage", () => {
    const rates = [
      { end_voltage_vpc: 1.75, duration_minutes: 10, amps: 100 },
      { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 60 },
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 40 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 25 },
      { end_voltage_vpc: 1.75, duration_minutes: 480, amps: 8 },
    ];

    const result = mapUserDischargeRatesToMap(rates);

    expect(Object.keys(result)).toHaveLength(1);
    expect(Object.keys(result["1.75"])).toHaveLength(5);
    expect(result["1.75"]["10"]).toBe(100);
    expect(result["1.75"]["480"]).toBe(8);
  });
});

// --- PickerBattery type compatibility tests ---

describe("PickerBattery type", () => {
  it("catalog battery maps to PickerBattery with source 'catalog'", () => {
    const picker: PickerBattery = {
      ...CATALOG_BATTERY,
      source: "catalog",
    };

    expect(picker.source).toBe("catalog");
    expect(picker.id).toBe(42);
    expect(typeof picker.id).toBe("number");
    expect(picker.chemistry).toBe("VRLA");
    expect(picker.dimensions.width_mm).toBe(240);
  });

  it("user battery maps to PickerBattery with source 'user'", () => {
    const picker = mapUserBatteryToPickerBattery(FULL_USER_BATTERY);

    expect(picker.source).toBe("user");
    expect(picker.id).toBe("abc-123-def");
    expect(typeof picker.id).toBe("string");
    expect(picker.chemistry).toBe("VRLA");
    expect(picker.dimensions.width_mm).toBe(175);
  });

  it("PickerBattery with number id and string id both valid", () => {
    const catalogPicker: PickerBattery = {
      ...CATALOG_BATTERY,
      source: "catalog",
    };
    const userPicker = mapUserBatteryToPickerBattery(FULL_USER_BATTERY);

    // Both should have the id field accessible
    expect(catalogPicker.id).toBe(42);
    expect(userPicker.id).toBe("abc-123-def");

    // Both should have dimensions
    expect(catalogPicker.dimensions.length_mm).toBe(520);
    expect(userPicker.dimensions.length_mm).toBe(350);
  });
});

// --- CatalogBatteryTab source tagging test ---

describe("CatalogBatteryTab source tagging", () => {
  it("catalog battery gets source 'catalog' when spread with source", () => {
    // Simulates what CatalogBatteryTab.handleRowClick does
    const catalogPicker: PickerBattery = {
      ...CATALOG_BATTERY,
      source: "catalog" as const,
    };

    expect(catalogPicker.source).toBe("catalog");
    expect(catalogPicker.id).toBe(42);
    expect(catalogPicker.manufacturer).toBe("EverExceed");
  });
});

// --- Edge cases ---

describe("Edge cases", () => {
  it("free-text chemistry is preserved as-is", () => {
    const customChemistry: UserBatteryRow = {
      ...FULL_USER_BATTERY,
      chemistry: "Li-ion NMC",
    };
    const result = mapUserBatteryToPickerBattery(customChemistry);
    // Chemistry is cast to BatteryChemistry but the actual value is preserved
    expect(result.chemistry).toBe("Li-ion NMC");
  });

  it("partial dimensions (some null, some set) use defaults for missing", () => {
    const partialDims: UserBatteryRow = {
      ...FULL_USER_BATTERY,
      length_mm: 300,
      width_mm: null,
      height_mm: 200,
    };
    const result = mapUserBatteryToPickerBattery(partialDims);
    // Sprint 5 fix: null width uses VRLA default (238) instead of 0
    expect(result.dimensions).toEqual({
      length_mm: 300,
      width_mm: 238,
      height_mm: 200,
    });
    expect(result.dimensionsEstimated).toBe(true);
  });
});
