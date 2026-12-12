/**
 * Unit tests for cabinet-selector.ts — D1 cabinet ranking.
 * EBATT-055 Sprint 3.
 */
import { describe, it, expect } from "vitest";
import { rankCabinets, type CabinetScore } from "@/lib/mechanical/cabinet-selector";
import type { CabinetRow } from "@/lib/cabinets/types";

/** Helper to create a minimal CabinetRow for testing. */
function makeCabinetRow(
  overrides: Partial<CabinetRow> & { name: string; width_mm: number; height_mm: number; depth_mm: number },
): CabinetRow {
  return {
    id: overrides.id ?? overrides.name.toLowerCase().replace(/\s/g, "-"),
    category: overrides.category ?? "telecom",
    wall_thickness_mm: overrides.wall_thickness_mm ?? 3,
    door_type: overrides.door_type ?? "single",
    nema_rating: overrides.nema_rating ?? null,
    description: overrides.description ?? null,
    sort_order: overrides.sort_order ?? 1,
    created_at: overrides.created_at ?? "2026-01-01T00:00:00Z",
    compartments: overrides.compartments ?? 1,
    divider_thickness_mm: overrides.divider_thickness_mm ?? 0,
    manufacturer_id: overrides.manufacturer_id ?? null,
    ip_rating: overrides.ip_rating ?? null,
    weight_capacity_per_shelf_kg: overrides.weight_capacity_per_shelf_kg ?? null,
    max_total_load_kg: overrides.max_total_load_kg ?? null,
    internal_width_mm: overrides.internal_width_mm ?? null,
    internal_depth_mm: overrides.internal_depth_mm ?? null,
    internal_height_mm: overrides.internal_height_mm ?? null,
    plinth_height_mm: overrides.plinth_height_mm ?? 0,
    top_vent_height_mm: overrides.top_vent_height_mm ?? 0,
    electronics_height_mm: overrides.electronics_height_mm ?? 0,
    door_config: overrides.door_config ?? "single_front",
    mounting_type: overrides.mounting_type ?? "floor_standing",
    is_open_frame: overrides.is_open_frame ?? 0,
    tier_count: overrides.tier_count ?? null,
    tier_spacing_mm: overrides.tier_spacing_mm ?? null,
    tier_depth_positions: overrides.tier_depth_positions ?? null,
    seismic_rating: overrides.seismic_rating ?? null,
    max_load_per_tier_kg: overrides.max_load_per_tier_kg ?? null,
    frame_material: overrides.frame_material ?? null,
    frame_weight_kg: overrides.frame_weight_kg ?? null,
    review_status: overrides.review_status ?? "unreviewed",
    ...overrides,
  };
}

const SMALL_BATTERY = { width: 100, height: 200, depth: 150 };
const LARGE_BATTERY = { width: 500, height: 600, depth: 400 };

const SMALL_CABINET = makeCabinetRow({
  name: "Small",
  width_mm: 600,
  height_mm: 600,
  depth_mm: 400,
  category: "telecom",
});

const MEDIUM_CABINET = makeCabinetRow({
  name: "Medium",
  width_mm: 800,
  height_mm: 2000,
  depth_mm: 600,
  category: "substation",
});

const LARGE_CABINET = makeCabinetRow({
  name: "Large",
  width_mm: 1000,
  height_mm: 2200,
  depth_mm: 800,
  category: "outdoor",
});

describe("rankCabinets", () => {
  it("should return results sorted by composite score descending", () => {
    const results = rankCabinets(
      [SMALL_CABINET, MEDIUM_CABINET, LARGE_CABINET],
      SMALL_BATTERY,
      10,
    );

    expect(results.length).toBeGreaterThan(0);
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].composite).toBeGreaterThanOrEqual(
        results[i].composite,
      );
    }
  });

  it("should exclude cabinets that cannot hold any battery", () => {
    const tinyCabinet = makeCabinetRow({
      name: "Tiny",
      width_mm: 50,
      height_mm: 50,
      depth_mm: 50,
    });

    const results = rankCabinets(
      [tinyCabinet, MEDIUM_CABINET],
      SMALL_BATTERY,
      4,
    );

    expect(results.length).toBe(1);
    expect(results[0].cabinet.name).toBe("Medium");
  });

  it("should apply category match bonus when preferredCategory matches", () => {
    const results = rankCabinets(
      [SMALL_CABINET, MEDIUM_CABINET],
      SMALL_BATTERY,
      4,
      "telecom",
    );

    const telecomResult = results.find((r) => r.cabinet.category === "telecom");
    const substationResult = results.find(
      (r) => r.cabinet.category === "substation",
    );

    expect(telecomResult).toBeDefined();
    expect(substationResult).toBeDefined();
    expect(telecomResult!.categoryScore).toBe(1);
    expect(substationResult!.categoryScore).toBe(0);
  });

  it("should return empty array for empty input", () => {
    expect(rankCabinets([], SMALL_BATTERY, 10)).toEqual([]);
  });

  it("should return empty array when all cabinets too small", () => {
    const tinyCabinet = makeCabinetRow({
      name: "Tiny",
      width_mm: 50,
      height_mm: 50,
      depth_mm: 50,
    });

    expect(rankCabinets([tinyCabinet], SMALL_BATTERY, 4)).toEqual([]);
  });

  it("should return empty array when totalBatteryCount is 0", () => {
    expect(rankCabinets([MEDIUM_CABINET], SMALL_BATTERY, 0)).toEqual([]);
  });

  it("should return single result with correct scores for single cabinet", () => {
    const results = rankCabinets([MEDIUM_CABINET], SMALL_BATTERY, 4);

    expect(results.length).toBe(1);
    const r = results[0];
    expect(r.fitScore).toBe(1); // only candidate, normalised to max
    expect(r.countScore).toBe(1); // only candidate, normalised to max
    expect(r.categoryScore).toBe(0); // no preferred category
    expect(r.composite).toBeCloseTo(0.5 * 1 + 0.3 * 1 + 0.2 * 0);
    expect(r.batteriesPerCabinet).toBeGreaterThan(0);
    expect(r.cabinetsRequired).toBeGreaterThan(0);
  });

  it("should compute higher fitScore for cabinets with more capacity", () => {
    const results = rankCabinets(
      [SMALL_CABINET, LARGE_CABINET],
      SMALL_BATTERY,
      10,
    );

    // Large cabinet should have higher capacity → fitScore = 1
    const largeResult = results.find((r) => r.cabinet.name === "Large");
    const smallResult = results.find((r) => r.cabinet.name === "Small");

    expect(largeResult).toBeDefined();
    expect(smallResult).toBeDefined();
    expect(largeResult!.fitScore).toBeGreaterThan(smallResult!.fitScore);
  });

  it("should compute higher countScore for cabinets requiring fewer units", () => {
    const results = rankCabinets(
      [SMALL_CABINET, LARGE_CABINET],
      SMALL_BATTERY,
      20,
    );

    const largeResult = results.find((r) => r.cabinet.name === "Large");
    const smallResult = results.find((r) => r.cabinet.name === "Small");

    expect(largeResult).toBeDefined();
    expect(smallResult).toBeDefined();
    expect(largeResult!.countScore).toBeGreaterThanOrEqual(
      smallResult!.countScore,
    );
  });

  it("should populate cabinetsRequired correctly", () => {
    const results = rankCabinets([MEDIUM_CABINET], SMALL_BATTERY, 100);

    expect(results.length).toBe(1);
    expect(results[0].cabinetsRequired).toBe(
      Math.ceil(100 / results[0].batteriesPerCabinet),
    );
  });

  it("should include template field matching cabinetRowToTemplate output", () => {
    const results = rankCabinets([MEDIUM_CABINET], SMALL_BATTERY, 4);

    expect(results[0].template.name).toBe("Medium");
    expect(results[0].template.width).toBe(800);
    expect(results[0].template.height).toBe(2000);
    expect(results[0].template.depth).toBe(600);
  });
});
