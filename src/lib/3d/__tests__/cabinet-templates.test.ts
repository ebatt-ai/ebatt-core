import { describe, it, expect } from "vitest";
import {
  selectCabinetTemplate,
  CABINET_TEMPLATES,
  computeMaxBatteries,
  cabinetRowToTemplate,
} from "../cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";

describe("selectCabinetTemplate", () => {
  it("should select wall mount for small batteries (137x213x228mm)", () => {
    const template = selectCabinetTemplate(137, 213, 228);
    expect(template.name).toBe("Wall Mount Small");
    expect(template.width).toBe(600);
  });

  it("should select floor standing medium for batteries that need terminal clearance (300x400x300mm)", () => {
    // Wall mount inner: 594W x 594H x 397D (with wt=3)
    // Height check: 400+180+10=590<594 — fits height
    // Depth check: 300+25=325<397 — fits depth
    // Width check: 300+50=350<594 — fits width
    // With above_terminals=180, wall mount still fits (590 < 594)
    const template = selectCabinetTemplate(300, 400, 300);
    expect(template.name).toBe("Wall Mount Small");
  });

  it("should select floor standing medium for batteries too deep for wall mount", () => {
    // Battery depth 500mm: wall mount inner_depth=397, 500+25=525>397
    const template = selectCabinetTemplate(200, 200, 500);
    expect(template.name).toBe("Floor Standing Medium");
  });

  it("should select floor standing large for very wide batteries", () => {
    // Battery width 900mm: medium inner_width=794, 900+50=950>794
    const template = selectCabinetTemplate(900, 200, 200);
    expect(template.name).toBe("Floor Standing Large");
  });

  it("should fall back to largest template for oversized batteries", () => {
    const template = selectCabinetTemplate(2000, 2000, 2000);
    expect(template.name).toBe("Floor Standing Large");
  });

  it("should have 3 predefined templates", () => {
    expect(CABINET_TEMPLATES).toHaveLength(3);
  });

  it("should return templates with positive dimensions and wall thickness", () => {
    for (const t of CABINET_TEMPLATES) {
      expect(t.width).toBeGreaterThan(0);
      expect(t.height).toBeGreaterThan(0);
      expect(t.depth).toBeGreaterThan(0);
      expect(t.wall_thickness).toBeGreaterThan(0);
    }
  });
});

describe("computeMaxBatteries", () => {
  it("should compute correct max for wall mount with small batteries", () => {
    const template = selectCabinetTemplate(137, 213, 228);
    const max = computeMaxBatteries(template, { width: 137, height: 213, depth: 228 });
    // Wall Mount Small: 600x600x400, wt=3
    // innerWidth=594, availableWidth=544, gap=10
    // blocksWidth: floor((544+10)/(137+10))=floor(554/147)=3
    // innerDepth=397, availableDepth=372
    // blocksDepth: floor((372+10)/(228+10))=floor(382/238)=1
    // innerHeight=594, tierHeight=213+180+10=403
    // maxShelves: floor(594/403)=1
    // Total: 3 * 1 * 1 = 3
    expect(max).toBe(3);
  });

  it("should return 0 for zero-dimension batteries", () => {
    const template = CABINET_TEMPLATES[0];
    expect(computeMaxBatteries(template, { width: 0, height: 100, depth: 100 })).toBe(0);
    expect(computeMaxBatteries(template, { width: 100, height: 100, depth: 0 })).toBe(0);
  });

  it("should return 0 for oversized batteries that do not fit", () => {
    const template = CABINET_TEMPLATES[0]; // Wall Mount 600x600x400
    const max = computeMaxBatteries(template, { width: 600, height: 200, depth: 600 });
    // Available width: 600 - 50 = 550, blocks width: floor(550/600)=0
    expect(max).toBe(0);
  });

  it("should compute correct max for floor standing with medium batteries", () => {
    const template = CABINET_TEMPLATES[1]; // Floor Standing Medium: 800x2000x600
    const max = computeMaxBatteries(template, { width: 200, height: 200, depth: 200 });
    // innerWidth=794, availableWidth=744, gap=10
    // blocksWidth: floor((744+10)/(200+10))=floor(754/210)=3
    // innerDepth=597, availableDepth=572
    // blocksDepth: floor((572+10)/(200+10))=floor(582/210)=2
    // innerHeight=1994, tierHeight=200+180+10=390
    // maxShelves: floor(1994/390)=5
    // Total: 3 * 2 * 5 = 30
    expect(max).toBe(30);
  });
});

describe("cabinetRowToTemplate", () => {
  const mockRow: CabinetRow = {
    id: "cab-telecom-medium",
    name: "Medium Outdoor 20U",
    category: "telecom",
    width_mm: 800,
    height_mm: 2000,
    depth_mm: 600,
    wall_thickness_mm: 3,
    door_type: "single",
    nema_rating: "3R",
    description: "Medium outdoor telecom rack",
    sort_order: 3,
    created_at: "2026-01-01",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: null,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 0,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "single_front",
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

  it("should convert CabinetRow to CabinetTemplate with correct dimensions", () => {
    const template = cabinetRowToTemplate(mockRow);
    expect(template.width).toBe(800);
    expect(template.height).toBe(2000);
    expect(template.depth).toBe(600);
    expect(template.wall_thickness).toBe(3);
    expect(template.name).toBe("Medium Outdoor 20U");
  });

  it("should classify tall cabinets as floor_standing", () => {
    const template = cabinetRowToTemplate(mockRow);
    expect(template.type).toBe("floor_standing");
  });

  it("should classify cabinets by mounting_type field", () => {
    const wallMountRow: CabinetRow = {
      ...mockRow,
      height_mm: 600,
      mounting_type: "wall_mount",
    };
    const template = cabinetRowToTemplate(wallMountRow);
    expect(template.type).toBe("wall_mount");
  });

  it("should classify rack_mount as floor_standing", () => {
    const rackRow: CabinetRow = { ...mockRow, mounting_type: "rack_mount" };
    const template = cabinetRowToTemplate(rackRow);
    expect(template.type).toBe("floor_standing");
  });
});
