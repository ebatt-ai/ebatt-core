import { describe, it, expect, vi } from "vitest";
import { listCabinets, getCabinetById } from "@/lib/cabinets/queries";
import type { CabinetRow } from "@/lib/cabinets/types";

/** Default values for EBATT-058 + EBATT-297 fields. */
const CABINET_ROW_DEFAULTS = {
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
  door_config: "single_front" as const,
  mounting_type: "floor_standing" as const,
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

const mockCabinets: CabinetRow[] = [
  {
    id: "cab-telecom-compact",
    name: "Compact Wall-Mount",
    category: "telecom",
    width_mm: 600,
    height_mm: 600,
    depth_mm: 400,
    wall_thickness_mm: 3,
    door_type: "single",
    nema_rating: "3R",
    description: "Small wall-mount",
    sort_order: 1,
    created_at: "2026-01-01",
    ...CABINET_ROW_DEFAULTS,
    mounting_type: "wall_mount",
  },
  {
    id: "cab-sub-standard",
    name: "Standard Utility",
    category: "substation",
    width_mm: 800,
    height_mm: 2000,
    depth_mm: 600,
    wall_thickness_mm: 3,
    door_type: "double",
    nema_rating: null,
    description: null,
    sort_order: 6,
    created_at: "2026-01-01",
    ...CABINET_ROW_DEFAULTS,
    door_config: "double_front",
  },
];

function createMockDB(results: CabinetRow[] = mockCabinets) {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    all: vi.fn().mockResolvedValue({ results, success: true, meta: {} }),
    first: vi.fn().mockResolvedValue(results[0] ?? null),
  };
  return {
    db: { prepare: vi.fn().mockReturnValue(stmt) } as never,
    stmt,
  };
}

describe("listCabinets", () => {
  it("should list all cabinets without filter", async () => {
    const { db } = createMockDB();
    const result = await listCabinets(db);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("cab-telecom-compact");
  });

  it("should filter by category", async () => {
    const telecomOnly = mockCabinets.filter((c) => c.category === "telecom");
    const { db, stmt } = createMockDB();
    stmt.all.mockResolvedValue({ results: telecomOnly, success: true, meta: {} });
    const result = await listCabinets(db, "telecom");
    expect(stmt.bind).toHaveBeenCalledWith("telecom", 0);
    expect(result).toHaveLength(1);
  });

  it("should return empty array when no results", async () => {
    const { db, stmt } = createMockDB();
    stmt.all.mockResolvedValue({ results: undefined, success: true, meta: {} });
    const result = await listCabinets(db);
    expect(result).toEqual([]);
  });
});

describe("getCabinetById", () => {
  it("should return cabinet by id", async () => {
    const { db } = createMockDB();
    const result = await getCabinetById(db, "cab-telecom-compact");
    expect(result).not.toBeNull();
    expect(result?.name).toBe("Compact Wall-Mount");
  });

  it("should return null for non-existent id", async () => {
    const { db, stmt } = createMockDB();
    stmt.first.mockResolvedValue(null);
    const result = await getCabinetById(db, "nonexistent");
    expect(result).toBeNull();
  });
});
