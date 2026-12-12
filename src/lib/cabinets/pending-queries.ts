/**
 * D1 CRUD functions for the pending_cabinets table.
 * Extracted from queries.ts to stay within 300-line gate.
 * EBATT-058 Sprint 4.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { syncProductFromSource } from "@/lib/products/registry-writer";
import type { CabinetCsvRow } from "./csv-import";

/**
 * Row shape matching the pending_cabinets D1 table (migration 0018).
 * Defined independently — pending_cabinets lacks sort_order, created_at,
 * and internal_*_mm columns that exist in cabinets.
 */
export interface PendingCabinetRow {
  id: string;
  name: string;
  category: string;
  width_mm: number;
  height_mm: number;
  depth_mm: number;
  wall_thickness_mm: number;
  door_type: string;
  nema_rating: string | null;
  description: string | null;
  compartments: number;
  divider_thickness_mm: number;
  ip_rating: string | null;
  weight_capacity_per_shelf_kg: number | null;
  max_total_load_kg: number | null;
  mounting_type: string;
  plinth_height_mm: number;
  top_vent_height_mm: number;
  electronics_height_mm: number;
  door_config: string;
  manufacturer_id: number | null;
  submitted_by: string;
  submitted_at: string;
  status: "pending_approval" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
}

/**
 * Insert a validated CSV row into pending_cabinets.
 * Stores manufacturer profile ID for correct manufacturer_id on approval.
 */
export async function insertPendingCabinet(
  db: D1Database,
  row: CabinetCsvRow,
  submittedBy: string,
  manufacturerId: number,
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO pending_cabinets (
        id, name, category, width_mm, height_mm, depth_mm,
        wall_thickness_mm, door_type, nema_rating, description,
        compartments, divider_thickness_mm, ip_rating,
        weight_capacity_per_shelf_kg, max_total_load_kg,
        mounting_type, plinth_height_mm, top_vent_height_mm,
        electronics_height_mm, door_config, submitted_by, manufacturer_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      row.name,
      row.category,
      row.width_mm,
      row.height_mm,
      row.depth_mm,
      row.wall_thickness_mm,
      row.door_type,
      row.nema_rating || null,
      row.description || null,
      row.compartments,
      row.divider_thickness_mm,
      row.ip_rating || null,
      row.weight_capacity_per_shelf_kg ?? null,
      row.max_total_load_kg ?? null,
      row.mounting_type,
      row.plinth_height_mm,
      row.top_vent_height_mm,
      row.electronics_height_mm,
      row.door_config,
      submittedBy,
      manufacturerId,
    )
    .run();
  return id;
}

/**
 * List pending cabinets, optionally filtered by status.
 */
export async function listPendingCabinets(
  db: D1Database,
  status?: PendingCabinetRow["status"],
): Promise<PendingCabinetRow[]> {
  if (status) {
    const result = await db
      .prepare(
        "SELECT * FROM pending_cabinets WHERE status = ? ORDER BY submitted_at DESC",
      )
      .bind(status)
      .all<PendingCabinetRow>();
    return (result.results as PendingCabinetRow[]) ?? [];
  }
  const result = await db
    .prepare("SELECT * FROM pending_cabinets ORDER BY submitted_at DESC")
    .all<PendingCabinetRow>();
  return (result.results as PendingCabinetRow[]) ?? [];
}

/**
 * Generate a URL-friendly slug for a cabinet ID.
 */
export function generateCabinetSlug(category: string, name: string): string {
  const sanitized = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const suffix = crypto.randomUUID().slice(0, 6);
  return `cab-${category}-${sanitized}-${suffix}`;
}

/**
 * Approve a pending cabinet: copy to live cabinets table, update status.
 * Uses sequential operations with idempotency guard (Fallback B from plan).
 * manufacturer_id comes from the pending row (profile ID, stored at upload time).
 */
export async function approveCabinet(
  db: D1Database,
  pendingId: string,
  reviewedBy: string,
): Promise<{ cabinetId: string }> {
  const pending = await db
    .prepare("SELECT * FROM pending_cabinets WHERE id = ?")
    .bind(pendingId)
    .first<PendingCabinetRow>();

  if (!pending) {
    throw new Error(`Pending cabinet ${pendingId} not found`);
  }
  if (pending.status === "approved") {
    throw new Error(`Pending cabinet ${pendingId} is already approved`);
  }
  if (pending.status === "rejected") {
    throw new Error(`Pending cabinet ${pendingId} was already rejected`);
  }

  const cabinetId = generateCabinetSlug(pending.category, pending.name);

  const maxSort = await db
    .prepare("SELECT MAX(sort_order) as max_sort FROM cabinets")
    .first<{ max_sort: number | null }>();
  const sortOrder = (maxSort?.max_sort ?? 0) + 1;

  await db
    .prepare(
      `INSERT INTO cabinets (
        id, name, category, width_mm, height_mm, depth_mm,
        wall_thickness_mm, door_type, nema_rating, description, sort_order,
        compartments, divider_thickness_mm, ip_rating,
        weight_capacity_per_shelf_kg, max_total_load_kg,
        mounting_type, plinth_height_mm, top_vent_height_mm,
        electronics_height_mm, door_config, manufacturer_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      cabinetId,
      pending.name,
      pending.category,
      pending.width_mm,
      pending.height_mm,
      pending.depth_mm,
      pending.wall_thickness_mm,
      pending.door_type,
      pending.nema_rating,
      pending.description,
      sortOrder,
      pending.compartments,
      pending.divider_thickness_mm,
      pending.ip_rating,
      pending.weight_capacity_per_shelf_kg,
      pending.max_total_load_kg,
      pending.mounting_type,
      pending.plinth_height_mm,
      pending.top_vent_height_mm,
      pending.electronics_height_mm,
      pending.door_config,
      pending.manufacturer_id,
    )
    .run();

  await db
    .prepare(
      `UPDATE pending_cabinets
       SET status = 'approved', reviewed_by = ?, reviewed_at = datetime('now')
       WHERE id = ? AND status = 'pending_approval'`,
    )
    .bind(reviewedBy, pendingId)
    .run();

  await syncProductFromSource(db, "cabinets", cabinetId);
  return { cabinetId };
}

/**
 * Reject a pending cabinet with a reason.
 */
export async function rejectCabinet(
  db: D1Database,
  pendingId: string,
  reviewedBy: string,
  reason: string,
): Promise<void> {
  const pending = await db
    .prepare("SELECT status FROM pending_cabinets WHERE id = ?")
    .bind(pendingId)
    .first<{ status: string }>();

  if (!pending) {
    throw new Error(`Pending cabinet ${pendingId} not found`);
  }
  if (pending.status !== "pending_approval") {
    throw new Error(`Pending cabinet ${pendingId} has status '${pending.status}', cannot reject`);
  }

  await db
    .prepare(
      `UPDATE pending_cabinets
       SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), rejection_reason = ?
       WHERE id = ? AND status = 'pending_approval'`,
    )
    .bind(reviewedBy, reason, pendingId)
    .run();
}
