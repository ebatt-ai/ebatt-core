/**
 * EBATT-313 Sprint 1 — door/plinth/vent catalog data threading (spec §4.1).
 * Pins CabinetRow → CabinetTemplate → computeLayout → processBatterySystemData
 * → convertSystemToMeters.
 */
import { describe, it, expect } from "vitest";
import { BatterySystemSchema } from "../battery-system-schema";
import { CABINET_TEMPLATES, cabinetRowToTemplate } from "../cabinet-templates";
import { computeLayout } from "../layout-calculator";
import processBatterySystemData from "../process-battery-system";
import { data as optimal } from "../fixtures/optimal";
import type { CabinetRow, CabinetDoorConfig } from "@/lib/cabinets/types";

// Base D1 row — mirrors the mockRow shape in cabinet-templates.test.ts.
const baseRow: CabinetRow = {
  id: "cab-telecom-medium", name: "Medium Outdoor 20U", category: "telecom",
  width_mm: 800, height_mm: 2000, depth_mm: 600, wall_thickness_mm: 3,
  door_type: "single", nema_rating: "3R", description: "Medium outdoor telecom rack",
  sort_order: 3, created_at: "2026-01-01", compartments: 1, divider_thickness_mm: 0,
  manufacturer_id: null, ip_rating: null, weight_capacity_per_shelf_kg: null,
  max_total_load_kg: null, internal_width_mm: null, internal_depth_mm: null,
  internal_height_mm: null, plinth_height_mm: 0, top_vent_height_mm: 0,
  electronics_height_mm: 0, door_config: "single_front", mounting_type: "floor_standing",
  is_open_frame: 0, tier_count: null, tier_spacing_mm: null, tier_depth_positions: null,
  seismic_rating: null, max_load_per_tier_kg: null, frame_material: null,
  frame_weight_kg: null, review_status: "unreviewed" as const,
};

const battery = { width: 200, height: 200, depth: 200 };

describe("detail threading (EBATT-313 Sprint 1)", () => {
  it("should carry door_config through cabinetRowToTemplate for all four enum values", () => {
    const configs: CabinetDoorConfig[] = ["single_front", "double_front", "front_rear", "front_access"];
    for (const doorConfig of configs) {
      const template = cabinetRowToTemplate({ ...baseRow, door_config: doorConfig });
      expect(template.doorConfig).toBe(doorConfig);
    }
    for (const builtIn of CABINET_TEMPLATES) {
      expect(builtIn.doorConfig).toBeUndefined();
    }
  });

  it("should round-trip door/plinth/vent from template to meters-domain scene data", () => {
    const result = computeLayout({
      cabinet: {
        ...CABINET_TEMPLATES[1], // Floor Standing Medium
        doorConfig: "double_front", plinthHeightMm: 100, topVentHeightMm: 50,
      },
      battery,
      totalBatteryCount: 12,
    });
    expect(result.systemData.cabinet.door_config).toBe("double_front");
    expect(result.systemData.cabinet.plinth_height).toBe(100);
    expect(result.systemData.cabinet.top_vent_height).toBe(50);
    const processed = processBatterySystemData(result.systemData);
    expect(processed.cabinet.door_config).toBe("double_front");
    expect(processed.cabinet.plinth_height).toBe(0.1);
    expect(processed.cabinet.top_vent_height).toBe(0.05);
  });

  it("should emit 0/0/undefined for bare built-in templates and keep them finite through processing", () => {
    // D1: bare templates emit the ?? 0 defaults, not undefined (normative
    // emission code; renderer contract "absent or 0 → nothing rendered").
    const result = computeLayout({ cabinet: CABINET_TEMPLATES[1], battery, totalBatteryCount: 4 });
    expect(result.systemData.cabinet.door_config).toBeUndefined();
    expect(result.systemData.cabinet.plinth_height).toBe(0);
    expect(result.systemData.cabinet.top_vent_height).toBe(0);
    const processed = processBatterySystemData(result.systemData);
    expect(processed.cabinet.door_config).toBeUndefined();
    expect(processed.cabinet.plinth_height).toBe(0);
    expect(processed.cabinet.top_vent_height).toBe(0);
    expect(Number.isFinite(processed.cabinet.plinth_height)).toBe(true);
    expect(Number.isFinite(processed.cabinet.top_vent_height)).toBe(true);
  });

  it("should ride legacy fixtures through processing with all three fields absent", () => {
    const processed = processBatterySystemData(structuredClone(optimal));
    expect(processed.cabinet.door_config).toBeUndefined();
    expect(processed.cabinet.plinth_height).toBeUndefined();
    expect(processed.cabinet.top_vent_height).toBeUndefined();
    expect("plinth_height" in processed.cabinet).toBe(false);
    expect("top_vent_height" in processed.cabinet).toBe(false);
  });

  it("should parse scene data with and without the new fields, rejecting bad enum values", () => {
    expect(BatterySystemSchema.safeParse(optimal).success).toBe(true);
    const withFields = {
      ...optimal,
      cabinet: { ...optimal.cabinet, door_config: "front_rear", plinth_height: 0.1, top_vent_height: 0.05 },
    };
    expect(BatterySystemSchema.safeParse(withFields).success).toBe(true);
    const badEnum = { ...optimal, cabinet: { ...optimal.cabinet, door_config: "sliding" } };
    expect(BatterySystemSchema.safeParse(badEnum).success).toBe(false);
  });

  it("should pin schema enum parity with CabinetDoorConfig (D3 tripwire)", () => {
    const options = BatterySystemSchema.shape.cabinet.shape.door_config.unwrap().options;
    expect([...options].sort()).toEqual(["double_front", "front_access", "front_rear", "single_front"]);
    // Compile-time bidirectional assignability: enum drift in either
    // cabinets/types.ts or the schema fails tsc, not just vitest.
    const schemaIsSubsetOfType: readonly CabinetDoorConfig[] = options;
    type SchemaOption = (typeof options)[number];
    const typeIsSubsetOfSchema: readonly SchemaOption[] = [] as readonly CabinetDoorConfig[];
    expect(schemaIsSubsetOfType).toHaveLength(4);
    expect(typeIsSubsetOfSchema).toHaveLength(0);
  });
});
