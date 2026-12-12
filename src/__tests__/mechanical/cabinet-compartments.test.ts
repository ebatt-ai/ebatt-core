import { describe, it, expect } from "vitest";
import { computeLayout, type LayoutInput } from "../../lib/3d/layout-calculator";
import {
  computeMaxBatteries,
  cabinetRowToTemplate,
  type CabinetTemplate,
  DEFAULT_CLEARANCES,
} from "../../lib/3d/cabinet-templates";
import type { CabinetRow } from "../../lib/cabinets/types";

/**
 * EBATT-058 Sprint 1 — compartment and weight constraint tests.
 * Spec §5.1 test cases 1-11.
 */

const STANDARD_CABINET: CabinetTemplate = {
  name: "Floor Standing Medium",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 3,
};

const STANDARD_BATTERY = { width: 100, height: 200, depth: 150 };

function makeInput(overrides: Partial<LayoutInput> = {}): LayoutInput {
  return {
    cabinet: STANDARD_CABINET,
    battery: STANDARD_BATTERY,
    totalBatteryCount: 100,
    ...overrides,
  };
}

describe("EBATT-058: compartments", () => {
  it("compartments=1 produces identical results to pre-EBATT-058 behavior", () => {
    const withoutCompartments = computeLayout(makeInput());
    const withCompartments = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, compartments: 1 },
      }),
    );
    expect(withCompartments.blocksPerCabinet).toBe(
      withoutCompartments.blocksPerCabinet,
    );
    expect(withCompartments.cabinetsRequired).toBe(
      withoutCompartments.cabinetsRequired,
    );
    expect(withCompartments.systemData.layout.compartments_per_cabinet).toBe(1);
  });

  it("compartments=2 multiplies per-compartment capacity by 2", () => {
    // Use a cabinet where per-compartment width fits exactly: 220mm per comp
    // Battery 100mm + gap 10mm → 2 blocks fit in 220mm (210 used)
    // Single compartment at 440mm inner → 4 blocks. Each half → 2 blocks × 2 = 4.
    const wideEnough: CabinetTemplate = {
      ...STANDARD_CABINET,
      width: 446, // inner = 446 - 6 = 440
      compartments: 2,
    };
    const result = computeLayout(
      makeInput({
        cabinet: wideEnough,
        clearances: { side: 0 },
        totalBatteryCount: 1000,
      }),
    );
    // perCompartmentWidth = 440/2 = 220; blocks = floor((220+10)/110) = 2
    // depth blocks = 3, shelves = 5 → per-compartment = 2*3*5 = 30
    // total = 30 * 2 = 60
    expect(result.blocksPerCabinet).toBe(60);
    expect(result.systemData.layout.compartments_per_cabinet).toBe(2);

    // Verify against single compartment: same cabinet, 1 compartment
    const singleComp = computeLayout(
      makeInput({
        cabinet: { ...wideEnough, compartments: 1 },
        clearances: { side: 0 },
        totalBatteryCount: 1000,
      }),
    );
    // Single: full 440mm → floor((440+10)/110) = 4, total = 4*3*5 = 60
    // In this case 2×30 = 60 = same as 1×60 (even split)
    expect(singleComp.blocksPerCabinet).toBe(60);
  });

  it("per-compartment width: 2-compartment with 10mm divider reduces available width", () => {
    const withDivider = computeLayout(
      makeInput({
        cabinet: {
          ...STANDARD_CABINET,
          compartments: 2,
          dividerThicknessMm: 10,
        },
        totalBatteryCount: 1000,
      }),
    );
    const withoutDivider = computeLayout(
      makeInput({
        cabinet: {
          ...STANDARD_CABINET,
          compartments: 2,
          dividerThicknessMm: 0,
        },
        totalBatteryCount: 1000,
      }),
    );
    // Divider reduces per-compartment width, so capacity should be <= without divider
    expect(withDivider.blocksPerCabinet).toBeLessThanOrEqual(
      withoutDivider.blocksPerCabinet,
    );
  });

  it("computeMaxBatteries multiplies per-compartment capacity by compartments", () => {
    // 3-compartment cabinet: verify total = perComp × 3
    // Use 330mm inner width (3 comps × 110mm each), side=0
    const cab: CabinetTemplate = {
      ...STANDARD_CABINET,
      width: 336, // inner = 336 - 6 = 330
      compartments: 3,
    };
    const zeroClearances = { ...DEFAULT_CLEARANCES, side: 0 };
    const result = computeMaxBatteries(cab, STANDARD_BATTERY, zeroClearances);
    // perCompartmentWidth = 330/3 = 110; blocks = floor((110+10)/110) = 1
    // depth = 3, shelves = 5 → per-comp = 15, total = 15 × 3 = 45
    expect(result).toBe(45);

    // Single compartment same width → blocks = floor((330+10)/110) = 3
    // total = 3*3*5 = 45 — same (even split)
    const singleResult = computeMaxBatteries(
      { ...cab, compartments: 1 },
      STANDARD_BATTERY,
      zeroClearances,
    );
    expect(singleResult).toBe(45);
  });

  it("compartments with nonzero side clearances deduct clearances per compartment", () => {
    // With side clearances, each compartment loses 2×side from its width
    // This means 2 compartments lose 4×side total (vs 2×side for single)
    const singleResult = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, compartments: 1 },
        totalBatteryCount: 1000,
      }),
    );
    const doubleResult = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, compartments: 2 },
        totalBatteryCount: 1000,
      }),
    );
    // Double compartments with side clearances should have <= 2× single capacity
    // due to per-compartment clearance overhead
    expect(doubleResult.blocksPerCabinet).toBeLessThanOrEqual(
      singleResult.blocksPerCabinet * 2,
    );
    expect(doubleResult.blocksPerCabinet).toBeGreaterThan(0);
  });
});

describe("EBATT-058: weight constraints", () => {
  it("caps blocksPerShelf when shelf weight is binding constraint", () => {
    // Physical fit: many blocks fit, but shelf rated 200kg with 25kg batteries → max 8
    const result = computeLayout(
      makeInput({
        cabinet: {
          ...STANDARD_CABINET,
          weightCapacityPerShelfKg: 200,
        },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    // Weight-limited: floor(200/25) = 8 blocks per shelf
    expect(result.systemData.layout.max_blocks_per_shelf).toBeLessThanOrEqual(
      8,
    );
  });

  it("ignores weight constraint when battery.weight_kg is undefined", () => {
    const withWeight = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, weightCapacityPerShelfKg: 200 },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    const withoutWeight = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, weightCapacityPerShelfKg: 200 },
        battery: { ...STANDARD_BATTERY },
        totalBatteryCount: 1000,
      }),
    );
    // Without battery weight, weight constraint is skipped → more capacity
    expect(withoutWeight.blocksPerCabinet).toBeGreaterThanOrEqual(
      withWeight.blocksPerCabinet,
    );
  });

  it("ignores weight constraint when weightCapacityPerShelfKg is undefined", () => {
    const withCap = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, weightCapacityPerShelfKg: 200 },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    const withoutCap = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    expect(withoutCap.blocksPerCabinet).toBeGreaterThanOrEqual(
      withCap.blocksPerCabinet,
    );
  });

  it("max_total_load_kg caps total batteries per cabinet", () => {
    // 36 blocks fit physically, each 25kg = 900kg, but cabinet rated 800kg → 32
    const result = computeLayout(
      makeInput({
        cabinet: {
          ...STANDARD_CABINET,
          maxTotalLoadKg: 800,
        },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    // floor(800/25) = 32 max from weight
    expect(result.blocksPerCabinet).toBeLessThanOrEqual(32);
  });

  it("max_total_load_kg ignored when battery.weight_kg is undefined", () => {
    const withWeight = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, maxTotalLoadKg: 800 },
        battery: { ...STANDARD_BATTERY, weight_kg: 25 },
        totalBatteryCount: 1000,
      }),
    );
    const withoutWeight = computeLayout(
      makeInput({
        cabinet: { ...STANDARD_CABINET, maxTotalLoadKg: 800 },
        battery: { ...STANDARD_BATTERY },
        totalBatteryCount: 1000,
      }),
    );
    expect(withoutWeight.blocksPerCabinet).toBeGreaterThanOrEqual(
      withWeight.blocksPerCabinet,
    );
  });
});

describe("EBATT-058: cabinetRowToTemplate mapping", () => {
  it("maps all new CabinetRow fields to CabinetTemplate", () => {
    const row: CabinetRow = {
      id: "test-cab-1",
      name: "Test Cabinet",
      category: "substation",
      width_mm: 1000,
      height_mm: 2200,
      depth_mm: 800,
      wall_thickness_mm: 3,
      door_type: "double",
      nema_rating: "4X",
      description: "Test",
      sort_order: 1,
      created_at: "2026-01-01",
      compartments: 2,
      divider_thickness_mm: 10,
      manufacturer_id: "mfr-1",
      ip_rating: "IP54",
      weight_capacity_per_shelf_kg: 250,
      max_total_load_kg: 1500,
      internal_width_mm: null,
      internal_depth_mm: null,
      internal_height_mm: null,
      plinth_height_mm: 50,
      top_vent_height_mm: 30,
      electronics_height_mm: 134,
      door_config: "double_front",
      mounting_type: "floor_standing",
      is_open_frame: 0,
      tier_count: null,
      tier_spacing_mm: null,
      tier_depth_positions: null,
      seismic_rating: null,
      max_load_per_tier_kg: null,
      frame_material: null,
      frame_weight_kg: null,
      review_status: "unreviewed" as const,
    };

    const template = cabinetRowToTemplate(row);

    expect(template.name).toBe("Test Cabinet");
    expect(template.type).toBe("floor_standing");
    expect(template.width).toBe(1000);
    expect(template.height).toBe(2200);
    expect(template.depth).toBe(800);
    expect(template.wall_thickness).toBe(3);
    expect(template.compartments).toBe(2);
    expect(template.dividerThicknessMm).toBe(10);
    expect(template.weightCapacityPerShelfKg).toBe(250);
    expect(template.maxTotalLoadKg).toBe(1500);
    expect(template.plinthHeightMm).toBe(50);
    expect(template.topVentHeightMm).toBe(30);
    expect(template.electronicsHeightMm).toBe(134);
  });
});
