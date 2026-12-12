import { describe, it, expect } from "vitest";
import convertSystemToMeters from "../convert-to-meters";
import { type BatterySystemData } from "../battery-system-schema";

function makeTestData(): BatterySystemData {
  return {
    project: {
      name: "Test",
      description: "Test",
      version: 1,
      created: "2024-01-01",
      edited: "2024-01-01",
    },
    cabinet: {
      cabinet_type: "Test",
      depth: 400,
      width: 600,
      height: 600,
      wall_thickness: 3,
      lowest_shelf_height: -280,
      inner_width: 594,
      inner_depth: 397,
      inner_height: 594,
    },
    charger_cabinet: {
      charger_cabinet_has_blocks: false,
      charger_cabinet_max_battery_shelves: 0,
      charger_cabinet_actual_battery_shelves: 0,
      battery_cabinet_shelves: 2,
    },
    battery: { name: "ST-1255", depth: 228, width: 137, height: 213 },
    clearances: {
      rear: 25,
      side: 25,
      above_terminals: 85,
      between_blocks: 5,
      shelf_thickness: 35,
      between_cabinets: 10,
    },
    layout: {
      max_num_blocks_depth: 1,
      max_num_blocks_width: 4,
      max_shelves_per_compartment: 2,
      max_blocks_per_shelf: 4,
      max_blocks_per_compartment: 8,
      compartments_per_cabinet: 1,
      available_depth_per_shelf: 375,
      available_width_per_shelf: 544,
      selected_num_blocks_depth: 1,
      selected_num_blocks_width: 2,
      selected_shelves_per_compartment: 2,
      remaining_depth_per_shelf: 147,
      remaining_width_per_shelf: 276,
      blocks_per_cabinet: 4,
      shelves_required: 2,
      shelves_containing_blocks: 2,
      balance_of_shelves: 0,
      total_blocks_in_all_cabinets: 4,
      num_additional_cabinets: 1,
      total_cabinets: 1,
      all_cabinets_depth: 400,
      all_cabinets_width: 600,
      all_cabinets_height: 600,
      total_blocks_in_system: 4,
      total_blocks_in_system_if_equal_arrangement: 4,
      balance_of_blocks: 0,
      total_system_depth: 400,
      total_system_width: 600,
      total_system_height: 600,
      total_system_width_with_gaps: 600,
      shelf_spacing: 333,
      max_allowable_shelf_height: 200,
      first_battery_position_width: 93.5,
      first_battery_position_height: -280,
      battery_height_spacing: 350.5,
      first_battery_position_depth: 0,
      max_battery_position_width: 100,
      battery_width_spacing: 1,
    },
    rendering: {
      cabinet_x_offset: 298.5,
      cabinet_y_offset: 298.5,
      cabinet_z_offset: 198.5,
      start_x: 0,
      shelf_color: "#161434",
      shelf_error_color: "#761414",
      battery_color: "#134333",
      battery_error_color: "#a34333",
    },
  };
}

describe("convertSystemToMeters", () => {
  it("should convert cabinet dimensions from mm to meters", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.cabinet.width).toBeCloseTo(0.6, 3);
    expect(result.cabinet.height).toBeCloseTo(0.6, 3);
    expect(result.cabinet.depth).toBeCloseTo(0.4, 3);
    expect(result.cabinet.inner_width).toBeCloseTo(0.594, 3);
    expect(result.cabinet.wall_thickness).toBeCloseTo(0.003, 4);
  });

  it("should convert battery dimensions from mm to meters", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.battery.width).toBeCloseTo(0.137, 3);
    expect(result.battery.height).toBeCloseTo(0.213, 3);
    expect(result.battery.depth).toBeCloseTo(0.228, 3);
  });

  it("should convert clearance values from mm to meters", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.clearances.rear).toBeCloseTo(0.025, 3);
    expect(result.clearances.side).toBeCloseTo(0.025, 3);
    expect(result.clearances.above_terminals).toBeCloseTo(0.085, 3);
    expect(result.clearances.shelf_thickness).toBeCloseTo(0.035, 3);
    expect(result.clearances.between_cabinets).toBeCloseTo(0.01, 3);
  });

  it("should convert layout fields from mm to meters", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.layout.total_system_width).toBeCloseTo(0.6, 3);
    expect(result.layout.shelf_spacing).toBeCloseTo(0.333, 3);
    expect(result.layout.total_system_width_with_gaps).toBeCloseTo(0.6, 3);
  });

  it("should convert rendering offsets from mm to meters", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.rendering.cabinet_x_offset).toBeCloseTo(0.2985, 4);
    expect(result.rendering.cabinet_y_offset).toBeCloseTo(0.2985, 4);
    expect(result.rendering.cabinet_z_offset).toBeCloseTo(0.1985, 4);
  });

  it("should not modify the original data (structuredClone)", () => {
    const original = makeTestData();
    convertSystemToMeters(original);
    expect(original.cabinet.width).toBe(600);
    expect(original.battery.height).toBe(213);
  });

  it("should preserve non-numeric fields unchanged", () => {
    const result = convertSystemToMeters(makeTestData());
    expect(result.project.name).toBe("Test");
    expect(result.battery.name).toBe("ST-1255");
    expect(result.rendering.shelf_color).toBe("#161434");
    expect(result.rendering.battery_color).toBe("#134333");
  });
});
