/**
 * Tests for EBATT-048-Sprint5: User battery dimension null-safety.
 * Covers dimension defaults, bridge null handling, and picker dimension flow.
 */
import { describe, it, expect } from "vitest";
import {
  getDefaultDimensions,
  hasMissingDimensions,
} from "@/lib/batteries/dimension-defaults";
import {
  mapUserBatteryToBatteryRow,
} from "@/lib/batteries/user-battery-bridge";
import { mapUserBatteryToPickerBattery } from "@/components/batteries/UserBatteryTab";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";

// --- Test fixtures ---

function makeUserBattery(overrides: Partial<UserBatteryRow> = {}): UserBatteryRow {
  return {
    id: "ub-uuid-dim-test",
    user_id: "user-123",
    model_name: "Test Battery 100Ah",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 100,
    manufacturer: "TestMfr",
    product_range: "Pro Series",
    cell_count: 6,
    weight_kg: 30,
    length_mm: 350,
    width_mm: 170,
    height_mm: 225,
    design_life_years: 10,
    source_extraction_id: "ext-1",
    datasheet_r2_key: null,
    created_at: 1700000000,
    updated_at: 1700000000,
    ...overrides,
  };
}

// --- getDefaultDimensions ---

describe("getDefaultDimensions", () => {
  it("returns VRLA defaults", () => {
    const dims = getDefaultDimensions("VRLA");
    expect(dims.length_mm).toBe(522);
    expect(dims.width_mm).toBe(238);
    expect(dims.height_mm).toBe(218);
  });

  it("returns VLA defaults", () => {
    const dims = getDefaultDimensions("VLA");
    expect(dims.length_mm).toBe(210);
    expect(dims.width_mm).toBe(175);
    expect(dims.height_mm).toBe(330);
  });

  it("returns LiFePO4 defaults", () => {
    const dims = getDefaultDimensions("LiFePO4");
    expect(dims.length_mm).toBe(280);
    expect(dims.width_mm).toBe(168);
    expect(dims.height_mm).toBe(210);
  });

  it("returns NiCd defaults", () => {
    const dims = getDefaultDimensions("NiCd");
    expect(dims.length_mm).toBe(350);
    expect(dims.width_mm).toBe(170);
    expect(dims.height_mm).toBe(250);
  });

  it("returns universal defaults for null chemistry", () => {
    const dims = getDefaultDimensions(null);
    expect(dims.length_mm).toBe(400);
    expect(dims.width_mm).toBe(200);
    expect(dims.height_mm).toBe(250);
  });

  it("all default dimensions are positive", () => {
    for (const chem of ["VRLA", "VLA", "LiFePO4", "NiCd", null] as const) {
      const dims = getDefaultDimensions(chem);
      expect(dims.length_mm).toBeGreaterThan(0);
      expect(dims.width_mm).toBeGreaterThan(0);
      expect(dims.height_mm).toBeGreaterThan(0);
    }
  });
});

// --- hasMissingDimensions ---

describe("hasMissingDimensions", () => {
  it("returns false when all dimensions are positive", () => {
    expect(hasMissingDimensions(350, 170, 225)).toBe(false);
  });

  it("returns true when length is null", () => {
    expect(hasMissingDimensions(null, 170, 225)).toBe(true);
  });

  it("returns true when width is null", () => {
    expect(hasMissingDimensions(350, null, 225)).toBe(true);
  });

  it("returns true when height is null", () => {
    expect(hasMissingDimensions(350, 170, null)).toBe(true);
  });

  it("returns true when all dimensions are null", () => {
    expect(hasMissingDimensions(null, null, null)).toBe(true);
  });

  it("returns true when any dimension is 0", () => {
    expect(hasMissingDimensions(0, 170, 225)).toBe(true);
  });

  it("returns true when any dimension is undefined", () => {
    expect(hasMissingDimensions(undefined, 170, 225)).toBe(true);
  });
});

// --- mapUserBatteryToBatteryRow dimension handling ---

describe("mapUserBatteryToBatteryRow dimension handling", () => {
  it("uses actual dimensions when all are present", () => {
    const ub = makeUserBattery({
      length_mm: 350,
      width_mm: 170,
      height_mm: 225,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    expect(result!.battery.dimensions).toEqual({
      length_mm: 350,
      width_mm: 170,
      height_mm: 225,
    });
    expect(result!.dimensionsEstimated).toBe(false);
  });

  it("uses VRLA chemistry defaults when all dimensions are null", () => {
    const ub = makeUserBattery({
      chemistry: "VRLA",
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    expect(result!.battery.dimensions).toEqual({
      length_mm: 522,
      width_mm: 238,
      height_mm: 218,
    });
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it("uses LiFePO4 chemistry defaults when dimensions are null", () => {
    const ub = makeUserBattery({
      chemistry: "LiFePO4",
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    expect(result!.battery.dimensions).toEqual({
      length_mm: 280,
      width_mm: 168,
      height_mm: 210,
    });
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it("uses partial defaults when some dimensions are null", () => {
    const ub = makeUserBattery({
      chemistry: "VRLA",
      length_mm: 400,
      width_mm: null,
      height_mm: 200,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    // length and height are from actual data, width from defaults
    expect(result!.battery.dimensions.length_mm).toBe(400);
    expect(result!.battery.dimensions.width_mm).toBe(238);
    expect(result!.battery.dimensions.height_mm).toBe(200);
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it("produces positive dimensions that pass spatial Zod .positive() validation", () => {
    const ub = makeUserBattery({
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    expect(result!.battery.dimensions.length_mm).toBeGreaterThan(0);
    expect(result!.battery.dimensions.width_mm).toBeGreaterThan(0);
    expect(result!.battery.dimensions.height_mm).toBeGreaterThan(0);
  });

  it("does not return 0 for any dimension (regression test for ?? 0 bug)", () => {
    const ub = makeUserBattery({
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToBatteryRow(ub);
    expect(result).not.toBeNull();
    expect(result!.battery.dimensions.length_mm).not.toBe(0);
    expect(result!.battery.dimensions.width_mm).not.toBe(0);
    expect(result!.battery.dimensions.height_mm).not.toBe(0);
  });
});

// --- mapUserBatteryToPickerBattery dimension handling ---

describe("mapUserBatteryToPickerBattery dimension handling", () => {
  it("uses actual dimensions and marks dimensionsEstimated false", () => {
    const ub = makeUserBattery({
      length_mm: 350,
      width_mm: 170,
      height_mm: 225,
    });
    const result = mapUserBatteryToPickerBattery(ub);
    expect(result.dimensions).toEqual({
      length_mm: 350,
      width_mm: 170,
      height_mm: 225,
    });
    expect(result.dimensionsEstimated).toBe(false);
  });

  it("uses defaults and marks dimensionsEstimated true when dimensions are null", () => {
    const ub = makeUserBattery({
      chemistry: "VRLA",
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToPickerBattery(ub);
    expect(result.dimensionsEstimated).toBe(true);
    expect(result.dimensions.length_mm).toBeGreaterThan(0);
    expect(result.dimensions.width_mm).toBeGreaterThan(0);
    expect(result.dimensions.height_mm).toBeGreaterThan(0);
  });

  it("produces positive dimensions for all chemistries with null dims", () => {
    for (const chem of ["VRLA", "VLA", "LiFePO4", "NiCd"]) {
      const ub = makeUserBattery({
        chemistry: chem,
        length_mm: null,
        width_mm: null,
        height_mm: null,
      });
      const result = mapUserBatteryToPickerBattery(ub);
      expect(result.dimensions.length_mm).toBeGreaterThan(0);
      expect(result.dimensions.width_mm).toBeGreaterThan(0);
      expect(result.dimensions.height_mm).toBeGreaterThan(0);
    }
  });

  it("does not return 0 for any dimension (regression test)", () => {
    const ub = makeUserBattery({
      length_mm: null,
      width_mm: null,
      height_mm: null,
    });
    const result = mapUserBatteryToPickerBattery(ub);
    expect(result.dimensions.length_mm).not.toBe(0);
    expect(result.dimensions.width_mm).not.toBe(0);
    expect(result.dimensions.height_mm).not.toBe(0);
  });
});

// --- BatteryPickerSection dimensionsEstimated flag propagation ---

describe("dimensionsEstimated flag propagation", () => {
  it("PickerBattery with dimensionsEstimated can be detected via in operator", () => {
    const ub = makeUserBattery({ length_mm: null, width_mm: null, height_mm: null });
    const picker = mapUserBatteryToPickerBattery(ub);
    expect("dimensionsEstimated" in picker).toBe(true);
    expect(picker.dimensionsEstimated).toBe(true);
  });

  it("PickerBattery with actual dimensions has dimensionsEstimated false", () => {
    const ub = makeUserBattery();
    const picker = mapUserBatteryToPickerBattery(ub);
    expect("dimensionsEstimated" in picker).toBe(true);
    expect(picker.dimensionsEstimated).toBe(false);
  });
});
