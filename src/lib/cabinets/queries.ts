/**
 * D1 CRUD functions for the cabinets table (live catalog).
 * EBATT-010 Sprint 5, extended EBATT-058 Sprint 2.
 * Pending cabinet functions: see ./pending-queries.ts
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { syncProductFromSource } from "@/lib/products/registry-writer";
import type { CabinetCategory, CabinetReviewStatus, CabinetRow } from "./types";
import type { CabinetCsvRow } from "./csv-import";
import { generateCabinetSlug } from "./pending-queries";

/** false = enclosed only (default, preserves every existing caller), true = racks only. */
export type OpenFrameFilter = boolean | "all";

/** `SELECT *` row plus migration 0102's internal pointer. */
type CabinetReadRow = CabinetRow & { last_review_id?: number | null };

/**
 * Strip migration 0102's internal `last_review_id` pointer (EBATT-711) before a row reaches a
 * caller. The cabinets list and search routes serve these rows as JSON, so the pointer must not
 * ride along (the components read has the same strip in rowToComponentInput).
 */
function toCabinetRow({ last_review_id: _lastReviewId, ...row }: CabinetReadRow): CabinetRow {
  return row;
}

/**
 * List cabinets, optionally filtered by category and open-frame status.
 * Defaults to enclosed-only (is_open_frame = 0); pass "all" to include racks.
 * Ordered by sort_order ascending.
 */
export async function listCabinets(
  db: D1Database,
  category?: CabinetCategory,
  openFrame: OpenFrameFilter = false,
): Promise<CabinetRow[]> {
  const conditions: string[] = [];
  const bindings: (string | number)[] = [];
  if (category) {
    conditions.push("category = ?");
    bindings.push(category);
  }
  if (openFrame !== "all") {
    conditions.push("is_open_frame = ?");
    bindings.push(openFrame ? 1 : 0);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await db
    .prepare(`SELECT * FROM cabinets ${where} ORDER BY sort_order ASC`)
    .bind(...bindings)
    .all<CabinetReadRow>();
  return ((result.results as CabinetReadRow[]) ?? []).map(toCabinetRow);
}

/**
 * Get a single cabinet by ID.
 */
export async function getCabinetById(
  db: D1Database,
  id: string,
): Promise<CabinetRow | null> {
  const row = await db
    .prepare("SELECT * FROM cabinets WHERE id = ?")
    .bind(id)
    .first<CabinetReadRow>();
  return row ? toCabinetRow(row) : null;
}

/** Search parameters for cabinet filtering. */
export interface CabinetSearchParams {
  query?: string;
  category?: CabinetCategory;
  mounting_type?: string;
  min_width_mm?: number;
  max_width_mm?: number;
  min_height_mm?: number;
  max_height_mm?: number;
  is_open_frame?: OpenFrameFilter; // defaulted to false inside searchCabinets
  review_status?: CabinetReviewStatus;
}

/**
 * Search cabinets with text query and optional filters.
 * Text search matches name, description, nema_rating, and ip_rating.
 */
export async function searchCabinets(
  db: D1Database,
  params: CabinetSearchParams,
): Promise<CabinetRow[]> {
  const conditions: string[] = [];
  const bindings: (string | number)[] = [];

  if (params.category) {
    conditions.push("category = ?");
    bindings.push(params.category);
  }

  if (params.mounting_type) {
    conditions.push("mounting_type = ?");
    bindings.push(params.mounting_type);
  }

  if (params.min_width_mm !== undefined) {
    conditions.push("width_mm >= ?");
    bindings.push(params.min_width_mm);
  }

  if (params.max_width_mm !== undefined) {
    conditions.push("width_mm <= ?");
    bindings.push(params.max_width_mm);
  }

  if (params.min_height_mm !== undefined) {
    conditions.push("height_mm >= ?");
    bindings.push(params.min_height_mm);
  }

  if (params.max_height_mm !== undefined) {
    conditions.push("height_mm <= ?");
    bindings.push(params.max_height_mm);
  }

  if (params.query) {
    conditions.push(
      "(name LIKE ? OR description LIKE ? OR nema_rating LIKE ? OR ip_rating LIKE ?)",
    );
    const like = `%${params.query}%`;
    bindings.push(like, like, like, like);
  }

  const openFrame: OpenFrameFilter = params.is_open_frame ?? false;
  if (openFrame !== "all") {
    conditions.push("is_open_frame = ?");
    bindings.push(openFrame ? 1 : 0);
  }

  if (params.review_status) {
    conditions.push("review_status = ?");
    bindings.push(params.review_status);
  }

  const where = conditions.length > 0
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const sql = `SELECT * FROM cabinets ${where} ORDER BY sort_order ASC`;
  const result = await db.prepare(sql).bind(...bindings).all<CabinetReadRow>();
  return ((result.results as CabinetReadRow[]) ?? []).map(toCabinetRow);
}

export interface CabinetUpsertResult {
  id: string;
  created: boolean;
}

/**
 * Insert or update a catalog cabinet by exact name match.
 * On name hit: UPDATE the 26 CSV-writable columns (id/sort_order/created_at/
 * manufacturer_id/internal_*_mm untouched). On miss: generate a slug id and
 * append at MAX(sort_order)+1 (same two-step id/sort pattern as approveCabinet).
 * Never writes manufacturer_id, created_at, or internal_*_mm. review_status is
 * never written here (EBATT-704, OD-36): a new cabinet takes the 0061 DDL
 * default 'unreviewed', and an import that changes no attested value keeps the
 * stored status. From EBATT-711 an import that changes an attested value
 * returns a reviewed row to 'unreviewed' (migration 0102, trigger (e)).
 */
export async function upsertCabinetByName(
  db: D1Database,
  row: CabinetCsvRow,
): Promise<CabinetUpsertResult> {
  const existing = await db
    .prepare("SELECT id FROM cabinets WHERE name = ?")
    .bind(row.name)
    .first<{ id: string }>();

  if (existing) {
    await db.prepare(
      `UPDATE cabinets SET
        category = ?, width_mm = ?, height_mm = ?, depth_mm = ?,
        wall_thickness_mm = ?, door_type = ?, nema_rating = ?, description = ?,
        compartments = ?, divider_thickness_mm = ?, ip_rating = ?,
        weight_capacity_per_shelf_kg = ?, max_total_load_kg = ?, mounting_type = ?,
        plinth_height_mm = ?, top_vent_height_mm = ?, electronics_height_mm = ?,
        door_config = ?, is_open_frame = ?, tier_count = ?, tier_spacing_mm = ?,
        tier_depth_positions = ?, seismic_rating = ?, max_load_per_tier_kg = ?,
        frame_material = ?, frame_weight_kg = ?
       WHERE id = ?`,
    ).bind(
      row.category, row.width_mm, row.height_mm, row.depth_mm,
      row.wall_thickness_mm, row.door_type, row.nema_rating || null, row.description || null,
      row.compartments, row.divider_thickness_mm, row.ip_rating || null,
      row.weight_capacity_per_shelf_kg ?? null, row.max_total_load_kg ?? null, row.mounting_type,
      row.plinth_height_mm, row.top_vent_height_mm, row.electronics_height_mm,
      row.door_config,
      row.is_open_frame, row.tier_count ?? null, row.tier_spacing_mm ?? null,
      row.tier_depth_positions ?? null, row.seismic_rating || null, row.max_load_per_tier_kg ?? null,
      row.frame_material || null, row.frame_weight_kg ?? null,
      existing.id,
    ).run();
    await syncProductFromSource(db, "cabinets", existing.id);
    return { id: existing.id, created: false };
  }

  const maxSort = await db
    .prepare("SELECT MAX(sort_order) as max_sort FROM cabinets")
    .first<{ max_sort: number | null }>();
  const sortOrder = (maxSort?.max_sort ?? 0) + 1;
  const id = generateCabinetSlug(row.category, row.name);

  await db.prepare(
    `INSERT INTO cabinets (
      id, name, category, width_mm, height_mm, depth_mm, wall_thickness_mm,
      door_type, nema_rating, description, sort_order, compartments,
      divider_thickness_mm, ip_rating, weight_capacity_per_shelf_kg,
      max_total_load_kg, mounting_type, plinth_height_mm, top_vent_height_mm,
      electronics_height_mm, door_config, is_open_frame, tier_count,
      tier_spacing_mm, tier_depth_positions, seismic_rating,
      max_load_per_tier_kg, frame_material, frame_weight_kg
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, row.name, row.category, row.width_mm, row.height_mm, row.depth_mm,
    row.wall_thickness_mm, row.door_type, row.nema_rating || null, row.description || null,
    sortOrder, row.compartments, row.divider_thickness_mm, row.ip_rating || null,
    row.weight_capacity_per_shelf_kg ?? null, row.max_total_load_kg ?? null, row.mounting_type,
    row.plinth_height_mm, row.top_vent_height_mm, row.electronics_height_mm, row.door_config,
    row.is_open_frame, row.tier_count ?? null, row.tier_spacing_mm ?? null,
    row.tier_depth_positions ?? null, row.seismic_rating || null, row.max_load_per_tier_kg ?? null,
    row.frame_material || null, row.frame_weight_kg ?? null,
  ).run();
  await syncProductFromSource(db, "cabinets", id);
  return { id, created: true };
}
