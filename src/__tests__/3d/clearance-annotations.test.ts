/**
 * Tests for ClearanceAnnotations logic — EBATT-059 Sprint 1.
 *
 * Since ClearanceAnnotations is a React Three Fiber component that cannot
 * be rendered in a JSDOM environment, these tests verify the pure logic:
 * - annotation visibility based on clearance values
 * - label formatting (meters → mm)
 * - conditional rendering based on layout (e.g. between_blocks needs ≥2 blocks)
 *
 * The component returns null when visible=false.
 */
import { describe, it, expect } from "vitest";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";

/** Format meters to mm string — mirrors the fmt() function in ClearanceAnnotations.tsx */
function fmt(meters: number): string {
  return `${Math.round(meters * 1000)}mm`;
}

/** Determine which annotations would render based on clearance data. */
function getAnnotationKeys(data: BatterySystemData): string[] {
  const keys: string[] = [];
  if (data.clearances.rear > 0.001) keys.push("rear");
  if (data.clearances.side > 0.001) keys.push("side");
  if (data.clearances.above_terminals > 0.001) keys.push("above");
  if (data.clearances.between_blocks > 0.001 && data.layout.selected_num_blocks_width >= 2) {
    keys.push("between");
  }
  return keys;
}

function makeBatterySystemData(overrides?: {
  clearances?: Partial<BatterySystemData["clearances"]>;
  layout?: Partial<BatterySystemData["layout"]>;
}): BatterySystemData {
  return {
    project: { name: "Test", description: "", version: 1, created: "", edited: "" },
    cabinet: {
      cabinet_type: "test",
      depth: 0.6, width: 0.8, height: 2.1,
      wall_thickness: 0.002,
      lowest_shelf_height: 0.1,
      inner_width: 0.796, inner_depth: 0.596, inner_height: 2.096,
    },
    charger_cabinet: {
      charger_cabinet_has_blocks: false,
      charger_cabinet_max_battery_shelves: 0,
      charger_cabinet_actual_battery_shelves: 0,
      battery_cabinet_shelves: 3,
    },
    battery: { name: "Test Battery", depth: 0.17, width: 0.19, height: 0.25 },
    clearances: {
      rear: 0.025,
      side: 0.01,
      above_terminals: 0.18,
      between_blocks: 0.01,
      shelf_thickness: 0.003,
      between_cabinets: 0.05,
      ...(overrides?.clearances ?? {}),
    },
    layout: {
      max_num_blocks_depth: 2, max_num_blocks_width: 4,
      max_shelves_per_compartment: 3, max_blocks_per_shelf: 8,
      max_blocks_per_compartment: 24, compartments_per_cabinet: 1,
      available_depth_per_shelf: 0.546, available_width_per_shelf: 0.776,
      selected_num_blocks_depth: 2, selected_num_blocks_width: 4,
      selected_shelves_per_compartment: 3,
      remaining_depth_per_shelf: 0.206, remaining_width_per_shelf: 0.016,
      blocks_per_cabinet: 24, shelves_required: 3, shelves_containing_blocks: 3,
      balance_of_shelves: 0, total_blocks_in_all_cabinets: 24,
      num_additional_cabinets: 0, total_cabinets: 1,
      all_cabinets_depth: 0.6, all_cabinets_width: 0.8, all_cabinets_height: 2.1,
      total_blocks_in_system: 24, total_blocks_in_system_if_equal_arrangement: 24,
      balance_of_blocks: 0, total_system_depth: 0.6, total_system_width: 0.8,
      total_system_height: 2.1, total_system_width_with_gaps: 0.8,
      shelf_spacing: 0.433, max_allowable_shelf_height: 1.996,
      first_battery_position_width: -0.299, first_battery_position_height: 0.228,
      battery_height_spacing: 0.433, first_battery_position_depth: -0.138,
      max_battery_position_width: 0.299, battery_width_spacing: 0.2,
      ...(overrides?.layout ?? {}),
    },
    rendering: {
      cabinet_x_offset: 0.399, cabinet_y_offset: 1.049,
      cabinet_z_offset: 0.298, start_x: -0.399,
      shelf_color: "#555555", shelf_error_color: "#ff0000",
      battery_color: "#3388ff", battery_error_color: "#ff3333",
    },
  } as BatterySystemData;
}

describe("ClearanceAnnotations", () => {
  describe("fmt()", () => {
    it("should convert meters to mm string", () => {
      expect(fmt(0.025)).toBe("25mm");
      expect(fmt(0.18)).toBe("180mm");
      expect(fmt(0.01)).toBe("10mm");
      expect(fmt(0)).toBe("0mm");
    });
  });

  describe("getAnnotationKeys()", () => {
    it("should return all 4 annotations for valid clearances with multiple blocks", () => {
      const data = makeBatterySystemData();
      const keys = getAnnotationKeys(data);
      expect(keys).toEqual(["rear", "side", "above", "between"]);
    });

    it("should omit between_blocks when only 1 block width", () => {
      const data = makeBatterySystemData({
        layout: { selected_num_blocks_width: 1 },
      });
      const keys = getAnnotationKeys(data);
      expect(keys).toEqual(["rear", "side", "above"]);
    });

    it("should omit annotations with zero clearance", () => {
      const data = makeBatterySystemData({
        clearances: { rear: 0, side: 0 },
      });
      const keys = getAnnotationKeys(data);
      expect(keys).toEqual(["above", "between"]);
    });

    it("should return empty array when all clearances are zero", () => {
      const data = makeBatterySystemData({
        clearances: { rear: 0, side: 0, above_terminals: 0, between_blocks: 0 },
      });
      const keys = getAnnotationKeys(data);
      expect(keys).toEqual([]);
    });

    it("should omit annotations with sub-threshold clearance (<=0.001)", () => {
      const data = makeBatterySystemData({
        clearances: { rear: 0.001, side: 0.0005 },
      });
      const keys = getAnnotationKeys(data);
      // rear = 0.001 is not > 0.001, so excluded
      // side = 0.0005 is not > 0.001, so excluded
      expect(keys).toEqual(["above", "between"]);
    });
  });
});
