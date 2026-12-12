/**
 * EBATT-715 Sprint 2 (mt-dv MT_DV_S6): the battery catalogue writers that keep `products` in step.
 * Moved from queries.ts (re-exported there). Each write runs in one db.batch with the brand and
 * product statements, so the product copies the row's review_status, which migration 0103's
 * products guard requires. An UPDATE that changes an attested value of a reviewed battery is
 * lapsed by the 0103 trigger in the same batch; the product statement then copies 'unreviewed'.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { buildBatteryRegistryStatements, productSyncStatements } from "@/lib/products/registry-writer";
import type { RatingBasisWrite } from "./schemas";

export interface BatteryUpsertParams {
  tenant_id: string;
  manufacturer_id: number;
  model_name: string;
  product_range?: string;
  chemistry: string;
  nominal_voltage: number;
  cell_count: number;
  nominal_capacity_ah: number;
  weight_kg?: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  design_life_years?: number;
  /** Written only when given (an import whose file has the three columns); absent leaves the stored basis. */
  rating_basis?: RatingBasisWrite;
}

export interface BatteryUpsertResult {
  id: number;
  created: boolean;
}

const NO_BASIS: RatingBasisWrite = { capacity_rate_hours: null, end_cell_voltage: null, capacity_ref_temp_c: null };

/** The ten spec values both statements write, in column order. */
function specBinds(p: BatteryUpsertParams): (string | number | null)[] {
  return [p.product_range ?? null, p.chemistry, p.nominal_voltage, p.cell_count, p.nominal_capacity_ah,
    p.weight_kg ?? null, p.length_mm, p.width_mm, p.height_mm, p.design_life_years ?? null];
}

function basisBinds(b: RatingBasisWrite): (number | null)[] {
  return [b.capacity_rate_hours, b.end_cell_voltage, b.capacity_ref_temp_c];
}

function updateStatement(db: D1Database, id: number, p: BatteryUpsertParams): D1PreparedStatement {
  const basis = p.rating_basis === undefined ? "" : ", capacity_rate_hours = ?, end_cell_voltage = ?, capacity_ref_temp_c = ?";
  return db
    .prepare(
      `UPDATE batteries SET product_range = ?, chemistry = ?, nominal_voltage = ?, cell_count = ?, ` +
        `nominal_capacity_ah = ?, weight_kg = ?, length_mm = ?, width_mm = ?, height_mm = ?, ` +
        `design_life_years = ?${basis}, updated_at = unixepoch() WHERE id = ?`,
    )
    .bind(...specBinds(p), ...(p.rating_basis === undefined ? [] : basisBinds(p.rating_basis)), id);
}

function insertStatement(db: D1Database, p: BatteryUpsertParams): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO batteries (tenant_id, manufacturer_id, model_name, product_range, chemistry, ` +
        `nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, ` +
        `design_life_years, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c) ` +
        `VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(p.tenant_id, p.manufacturer_id, p.model_name, ...specBinds(p), ...basisBinds(p.rating_basis ?? NO_BASIS));
}

/**
 * Insert or update a battery by (tenant_id, manufacturer_id, model_name) and register its brand and
 * product in the same batch (the product by natural key, as the Atlas promotion batch does).
 * Returns the battery ID and whether it was newly created.
 */
export async function upsertBattery(db: D1Database, params: BatteryUpsertParams): Promise<BatteryUpsertResult> {
  // FK existence check only. Cross-tenant matching was removed 2026-05-23
  // (EBATT-234 amendment) — manufacturers are global; any tenant's battery
  // may reference any manufacturer.
  const mfrRow = await db.prepare("SELECT id FROM manufacturers WHERE id = ?").bind(params.manufacturer_id).first<{ id: number }>();
  if (!mfrRow) throw new Error(`upsertBattery: manufacturer ${params.manufacturer_id} not found`);
  const existing = await db
    .prepare("SELECT id FROM batteries WHERE tenant_id = ? AND manufacturer_id = ? AND model_name = ?")
    .bind(params.tenant_id, params.manufacturer_id, params.model_name)
    .first<{ id: number }>();
  const registry = buildBatteryRegistryStatements(db, params.manufacturer_id, params.model_name, []);
  if (existing) {
    await db.batch([updateStatement(db, existing.id, params), ...registry]);
    return { id: existing.id, created: false };
  }
  const results = await db.batch([insertStatement(db, params), ...registry]);
  // D1 types batch results as unknown; RETURNING id yields one `{ id: number }` row.
  const id = (results[0]?.results as { id: number }[] | undefined)?.[0]?.id;
  if (id === undefined) throw new Error(`upsertBattery: no id returned for ${params.model_name}`);
  return { id: Number(id), created: true };
}

/**
 * Set or clear a catalog battery's deactivated_at (EBATT-319 lifecycle) and refresh its product in
 * the same batch. `deactivated: true` stamps `unixepoch()`; `false` clears it to NULL.
 * BY-ID scope (super_admin is the global catalog admin; promoted catalog
 * batteries live under the global tenant). `changes === 0` signals "not found"
 * so the route can 404. Returns the resulting deactivated_at (null when cleared).
 */
export async function setBatteryDeactivated(
  db: D1Database,
  id: number,
  deactivated: boolean,
): Promise<{ changes: number; deactivated_at: number | null }> {
  // A fixed literal chosen by a boolean; no request value reaches the SQL text. `id` is bound.
  const setExpr = deactivated ? "unixepoch()" : "NULL";
  const results = await db.batch([
    db.prepare(`UPDATE batteries SET deactivated_at = ${setExpr} WHERE id = ? RETURNING deactivated_at`).bind(id),
    ...productSyncStatements(db, "batteries", String(id)),
  ]);
  const rows = (results[0]?.results ?? []) as { deactivated_at: number | null }[];
  return { changes: rows.length, deactivated_at: rows[0]?.deactivated_at ?? null };
}
