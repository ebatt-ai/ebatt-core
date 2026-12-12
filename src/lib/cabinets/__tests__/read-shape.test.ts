/**
 * EBATT-711: migration 0102 adds an internal `last_review_id` pointer to `cabinets`, and the read
 * queries use `SELECT *`. The cabinets list, search and get routes serve those rows as JSON, so the
 * read mapping must strip the pointer (the component read does the same in rowToComponentInput).
 * D1 is a plain fake here: this pins the shape the caller receives, not D1 execution.
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { cabinetsToCsv } from "@/lib/cabinets/import-export";
import { getCabinetById, listCabinets, searchCabinets } from "@/lib/cabinets/queries";
import type { CabinetRow } from "@/lib/cabinets/types";

type ReadRow = CabinetRow & { last_review_id?: number | null };

const ROW: ReadRow = {
  id: "cab-a",
  name: "Cabinet A",
  category: "telecom",
  width_mm: 600,
  height_mm: 1800,
  depth_mm: 400,
  wall_thickness_mm: 2,
  door_type: "single",
  nema_rating: null,
  description: null,
  sort_order: 1,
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
  review_status: "unreviewed",
  last_review_id: 7,
};

function dbWith(rows: ReadRow[]): D1Database {
  const statement = {
    bind: () => statement,
    all: async () => ({ results: rows, success: true, meta: {} }),
    first: async () => rows[0] ?? null,
  };
  return { prepare: () => statement } as unknown as D1Database;
}

describe("cabinets reads strip the internal last_review_id pointer (EBATT-711)", () => {
  it("listCabinets should not serve last_review_id", async () => {
    const rows = await listCabinets(dbWith([ROW]), undefined, "all");
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("last_review_id");
    expect(rows[0].id).toBe("cab-a");
  });

  it("searchCabinets should not serve last_review_id", async () => {
    const rows = await searchCabinets(dbWith([ROW]), {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("last_review_id");
    expect(rows[0].id).toBe("cab-a");
  });

  it("getCabinetById should not serve last_review_id", async () => {
    const row = await getCabinetById(dbWith([ROW]), "cab-a");
    expect(row).not.toBeNull();
    expect(row).not.toHaveProperty("last_review_id");
    expect(row?.id).toBe("cab-a");
  });

  it("the CSV export keeps its explicit header list and never emits last_review_id", () => {
    expect(cabinetsToCsv([ROW])).not.toContain("last_review_id");
  });
});
