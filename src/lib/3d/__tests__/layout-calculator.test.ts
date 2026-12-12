import { describe, it, expect } from "vitest";
import { computeLayout, type LayoutInput } from "../layout-calculator";
import processBatterySystemData from "../process-battery-system";

describe("computeLayout", () => {
  // Optimal fixture: 4 x ST-1255 in 600x600x400mm wall-mount cabinet
  // Battery: 137W x 213H x 228D mm
  // Clearances: rear=25, side=25, above_terminals=85, between_blocks=5, shelf_thickness=35
  const optimalInput: LayoutInput = {
    cabinet: {
      name: "Wall Mount Small",
      type: "wall_mount",
      width: 600,
      height: 600,
      depth: 400,
      wall_thickness: 3,
    },
    battery: { width: 137, height: 213, depth: 228, name: "ST-1255" },
    clearances: {
      rear: 25,
      side: 25,
      above_terminals: 85,
      between_blocks: 5,
      shelf_thickness: 35,
      between_cabinets: 10,
    },
    totalBatteryCount: 4,
  };

  it("should compute max blocks width with wall thickness and inter-block gap", () => {
    const result = computeLayout(optimalInput);
    // innerWidth = 600 - 2*3 = 594, availableWidth = 594 - 2*25 = 544
    // floor((544 + 5) / (137 + 5)) = floor(549/142) = 3
    expect(result.systemData.layout.max_num_blocks_width).toBe(3);
  });

  it("should compute max blocks depth with wall thickness and inter-block gap", () => {
    const result = computeLayout(optimalInput);
    // innerDepth = 400 - 3 = 397, availableDepth = 397 - 25 = 372
    // floor((372 + 5) / (228 + 5)) = floor(377/233) = 1
    expect(result.systemData.layout.max_num_blocks_depth).toBe(1);
  });

  it("should compute max shelves per compartment (floor-only formula)", () => {
    const result = computeLayout(optimalInput);
    // tierHeight = 213 + 85 + 35 = 333mm
    // innerHeight = 600 - 2*3 = 594, availableHeight = 594 (no plinth/vent)
    // maxShelves = floor(594 / 333) = 1
    expect(result.systemData.layout.max_shelves_per_compartment).toBe(1);
  });

  it("should compute blocks_per_cabinet for 4 batteries in wall mount", () => {
    const result = computeLayout(optimalInput);
    // 3 blocks/shelf × 1 shelf = 3, min(3, 4 total) = 3
    expect(result.blocksPerCabinet).toBe(3);
  });

  it("should require 2 cabinets for 4 batteries (3 fit per cabinet)", () => {
    const result = computeLayout(optimalInput);
    expect(result.cabinetsRequired).toBe(2);
    expect(result.systemData.layout.total_cabinets).toBe(1);
  });

  it("should match available_width_per_shelf (inner dims minus clearances)", () => {
    const result = computeLayout(optimalInput);
    // innerWidth = 600 - 2*3 = 594, availableWidth = 594 - 2*25 = 544
    expect(result.systemData.layout.available_width_per_shelf).toBe(544);
  });

  it("should produce processable data (no errors when processed)", () => {
    const result = computeLayout(optimalInput);
    const processed = processBatterySystemData(result.systemData);
    expect(processed.cabinet.width).toBeCloseTo(0.6, 3);
    expect(processed.battery.width).toBeCloseTo(0.137, 3);
    expect(processed.layout.shelf_spacing).toBeCloseTo(0.333, 3);
  });

  it("should compute selected_shelves_per_compartment for 4 batteries", () => {
    const result = computeLayout(optimalInput);
    // 3 batteries fit per shelf, 4 requested → ceil(3/3) = 1 shelf for this cabinet
    expect(result.systemData.layout.selected_shelves_per_compartment).toBe(1);
  });

  it("should handle battery too large for any arrangement (0 blocks)", () => {
    const input: LayoutInput = {
      cabinet: {
        name: "Wall Mount Small",
        type: "wall_mount",
        width: 600,
        height: 600,
        depth: 400,
        wall_thickness: 3,
      },
      battery: { width: 800, height: 800, depth: 800 },
      totalBatteryCount: 1,
    };
    const result = computeLayout(input);
    expect(result.systemData.layout.max_num_blocks_width).toBe(0);
    expect(result.blocksPerCabinet).toBe(0);
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should compute multiple cabinets for many batteries", () => {
    const input: LayoutInput = {
      ...optimalInput,
      totalBatteryCount: 20,
    };
    const result = computeLayout(input);
    expect(result.cabinetsRequired).toBeGreaterThan(1);
  });

  it("should handle single battery", () => {
    const input: LayoutInput = {
      ...optimalInput,
      totalBatteryCount: 1,
    };
    const result = computeLayout(input);
    expect(result.systemData.layout.selected_num_blocks_width).toBe(1);
    expect(result.blocksPerCabinet).toBe(1);
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should use default clearances when none specified", () => {
    const input: LayoutInput = {
      cabinet: optimalInput.cabinet,
      battery: optimalInput.battery,
      totalBatteryCount: 4,
    };
    const result = computeLayout(input);
    expect(result.systemData.clearances.rear).toBe(25);
    expect(result.systemData.clearances.side).toBe(25);
    expect(result.systemData.clearances.above_terminals).toBe(180);
  });

  it("should set cabinet dimensions in output", () => {
    const result = computeLayout(optimalInput);
    expect(result.systemData.cabinet.width).toBe(600);
    expect(result.systemData.cabinet.height).toBe(600);
    expect(result.systemData.cabinet.depth).toBe(400);
  });

  it("should set battery dimensions in output", () => {
    const result = computeLayout(optimalInput);
    expect(result.systemData.battery.width).toBe(137);
    expect(result.systemData.battery.height).toBe(213);
    expect(result.systemData.battery.depth).toBe(228);
  });

  it("should produce valid rendering fields for processed data", () => {
    const result = computeLayout(optimalInput);
    const processed = processBatterySystemData(result.systemData);
    expect(processed.rendering.shelf_color).toBe("#161434");
    expect(processed.rendering.battery_color).toBe("#134333");
    expect(processed.rendering.cabinet_x_offset).toBeGreaterThan(0);
    expect(processed.rendering.cabinet_y_offset).toBeGreaterThan(0);
  });

  it("should work with floor-standing medium cabinet", () => {
    const input: LayoutInput = {
      cabinet: {
        name: "Floor Standing Medium",
        type: "floor_standing",
        width: 800,
        height: 2000,
        depth: 600,
        wall_thickness: 3,
      },
      battery: { width: 137, height: 213, depth: 228 },
      totalBatteryCount: 20,
    };
    const result = computeLayout(input);
    expect(result.systemData.layout.max_num_blocks_width).toBeGreaterThan(0);
    expect(result.systemData.layout.max_shelves_per_compartment).toBeGreaterThan(0);
    expect(result.blocksPerCabinet).toBeGreaterThan(0);
  });

  it("should always return layoutVersion 2", () => {
    const result = computeLayout(optimalInput);
    expect(result.layoutVersion).toBe(2);
  });

  it("should set isChargerCabinet false when no electronics", () => {
    const result = computeLayout(optimalInput);
    expect(result.isChargerCabinet).toBe(false);
  });

  it("should set isChargerCabinet true when electronicsHeightMm > 0", () => {
    const result = computeLayout({ ...optimalInput, electronicsHeightMm: 134 });
    expect(result.isChargerCabinet).toBe(true);
  });

  it("should populate inner dimensions in output", () => {
    const result = computeLayout(optimalInput);
    // innerWidth = 600 - 2*3 = 594
    // innerDepth = 400 - 3 = 397
    // innerHeight = 600 - 2*3 = 594
    expect(result.systemData.cabinet.inner_width).toBe(594);
    expect(result.systemData.cabinet.inner_depth).toBe(397);
    expect(result.systemData.cabinet.inner_height).toBe(594);
    expect(result.systemData.cabinet.wall_thickness).toBe(3);
  });

  it("should clamp to 0 shelves when available height is negative", () => {
    const result = computeLayout({
      ...optimalInput,
      plinthHeightMm: 500,
      topVentHeightMm: 500,
    });
    expect(result.systemData.layout.max_shelves_per_compartment).toBe(0);
    expect(result.blocksPerCabinet).toBe(0);
    expect(result.cabinetsRequired).toBe(1);
  });
});

describe("computeLayout golden test vector (EBATT-056 §2.4)", () => {
  // MR2-600-MAX in 800×800×2100 cabinet
  const goldenInput: LayoutInput = {
    cabinet: {
      name: "Custom 800x800x2100",
      type: "floor_standing",
      width: 800,
      height: 2100,
      depth: 800,
      wall_thickness: 3,
    },
    battery: { width: 225, height: 365, depth: 181, name: "MR2-600-MAX" },
    clearances: {
      rear: 50,
      side: 50,
      above_terminals: 150,
      between_blocks: 5,
      shelf_thickness: 35,
      between_cabinets: 10,
    },
    totalBatteryCount: 24,
    plinthHeightMm: 100,
    topVentHeightMm: 55,
  };

  it("should compute 3 wide × 4 deep = 12 blocks per shelf", () => {
    const result = computeLayout(goldenInput);
    // innerWidth = 800 - 6 = 794, availableWidth = 794 - 100 = 694
    // floor((694 + 5) / (225 + 5)) = floor(699/230) = 3
    expect(result.systemData.layout.max_num_blocks_width).toBe(3);
    // innerDepth = 800 - 3 = 797, availableDepth = 797 - 50 = 747
    // floor((747 + 5) / (181 + 5)) = floor(752/186) = 4
    expect(result.systemData.layout.max_num_blocks_depth).toBe(4);
    expect(result.systemData.layout.max_blocks_per_shelf).toBe(12);
  });

  it("should compute 3 shelves for battery cabinet (plinth+vent=155mm)", () => {
    const result = computeLayout(goldenInput);
    // innerHeight = 2100 - 6 = 2094
    // availableHeight = 2094 - 100 - 55 = 1939
    // tierHeight = 365 + 150 + 35 = 550
    // maxShelves = floor(1939 / 550) = 3
    expect(result.systemData.layout.max_shelves_per_compartment).toBe(3);
  });

  it("should fit all 24 batteries in 1 cabinet (36 capacity)", () => {
    const result = computeLayout(goldenInput);
    // 12 blocks/shelf × 3 shelves = 36, min(36, 24) = 24
    expect(result.blocksPerCabinet).toBe(24);
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should compute 3 shelves for charger cabinet (electronics=134mm)", () => {
    const chargerInput: LayoutInput = {
      ...goldenInput,
      electronicsHeightMm: 134,
    };
    const result = computeLayout(chargerInput);
    // availableHeight = 2094 - 100 - 55 - 134 = 1805
    // maxShelves = floor(1805 / 550) = 3
    expect(result.systemData.layout.max_shelves_per_compartment).toBe(3);
    expect(result.isChargerCabinet).toBe(true);
    expect(result.blocksPerCabinet).toBe(24);
    expect(result.cabinetsRequired).toBe(1);
  });

  it("should populate correct inner dimensions", () => {
    const result = computeLayout(goldenInput);
    expect(result.systemData.cabinet.inner_width).toBe(794);
    expect(result.systemData.cabinet.inner_depth).toBe(797);
    expect(result.systemData.cabinet.inner_height).toBe(2094);
  });

  it("should populate correct available dimensions", () => {
    const result = computeLayout(goldenInput);
    expect(result.systemData.layout.available_width_per_shelf).toBe(694);
    expect(result.systemData.layout.available_depth_per_shelf).toBe(747);
  });

  it("should account for inter-block gaps in remaining space", () => {
    const result = computeLayout(goldenInput);
    // 3 batteries × 225 + 2 gaps × 5 = 675 + 10 = 685
    // remaining = 694 - 685 = 9
    expect(result.systemData.layout.remaining_width_per_shelf).toBe(9);
    // 4 batteries × 181 + 3 gaps × 5 = 724 + 15 = 739
    // remaining = 747 - 739 = 8
    expect(result.systemData.layout.remaining_depth_per_shelf).toBe(8);
  });

  it("should produce processable data matching meter conversion", () => {
    const result = computeLayout(goldenInput);
    const processed = processBatterySystemData(result.systemData);
    expect(processed.cabinet.width).toBeCloseTo(0.8, 3);
    expect(processed.cabinet.height).toBeCloseTo(2.1, 3);
    expect(processed.battery.width).toBeCloseTo(0.225, 3);
    expect(processed.layout.shelf_spacing).toBeCloseTo(0.55, 3);
  });
});
