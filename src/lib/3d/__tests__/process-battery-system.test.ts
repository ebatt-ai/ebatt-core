import { describe, it, expect } from "vitest";
import processBatterySystemData from "../process-battery-system";
import { data as optimal } from "../fixtures/optimal";
import { data as subOptimal } from "../fixtures/sub-optimal";
import { data as unworkable } from "../fixtures/unworkable";

describe("processBatterySystemData", () => {
  it("should compute shelf_spacing from shelf_thickness + above_terminals + battery height", () => {
    const result = processBatterySystemData(optimal);
    // shelf_spacing = (35 + 85 + 213) / 1000 = 0.333
    expect(result.layout.shelf_spacing).toBeCloseTo(0.333, 3);
  });

  it("should compute inner dimensions with default wall_thickness of 3mm", () => {
    const result = processBatterySystemData(optimal);
    // wall_thickness defaults to 3mm when 0
    // inner_width = (600 - 2 * 3) / 1000 = 0.594
    expect(result.cabinet.inner_width).toBeCloseTo(0.594, 3);
    // inner_depth = (400 - 3) / 1000 = 0.397
    expect(result.cabinet.inner_depth).toBeCloseTo(0.397, 3);
  });

  it("should compute total_system_width_with_gaps for single cabinet", () => {
    const result = processBatterySystemData(optimal);
    // Single cabinet: total_system_width + between_cabinets * 0 = 600mm / 1000
    expect(result.layout.total_system_width_with_gaps).toBeCloseTo(0.6, 3);
  });

  it("should return values in meters (converted from mm)", () => {
    const result = processBatterySystemData(optimal);
    // Original: cabinet.width = 600mm → should be 0.6m
    expect(result.cabinet.width).toBeCloseTo(0.6, 3);
    // Original: battery.height = 213mm → should be 0.213m
    expect(result.battery.height).toBeCloseTo(0.213, 3);
  });

  it("should set rendering colors", () => {
    const result = processBatterySystemData(optimal);
    expect(result.rendering.shelf_color).toBe("#161434");
    expect(result.rendering.battery_color).toBe("#134333");
    expect(result.rendering.shelf_error_color).toBe("#761414");
    expect(result.rendering.battery_error_color).toBe("#a34333");
  });

  it("should process sub-optimal fixture without errors", () => {
    const result = processBatterySystemData(subOptimal);
    expect(result.cabinet.width).toBeCloseTo(0.6, 3);
    expect(result.layout.selected_num_blocks_width).toBe(4);
  });

  it("should process unworkable fixture without errors", () => {
    const result = processBatterySystemData(unworkable);
    expect(result.layout.remaining_depth_per_shelf).toBeLessThan(0);
    expect(result.layout.remaining_width_per_shelf).toBeLessThan(0);
  });

  it("should compute start_x to center the system", () => {
    const result = processBatterySystemData(optimal);
    // start_x = (-total_system_width_with_gaps / 2 + cabinet.width / 2) / 1000
    // = (-600 / 2 + 600 / 2) / 1000 = 0 for single cabinet
    expect(result.rendering.start_x).toBeCloseTo(0, 3);
  });
});
