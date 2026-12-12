/**
 * EBATT-950 (UPS_FORM): the catalogue read behind the UPS picker. Lists only
 * products that carry at least one constant-power (CP) module-table row, so a
 * product with no CP table is never offered (its sizing would always refuse).
 * Read-only: `queries.ts`, `schemas.ts` and the existing batteries routes are
 * not edited (plan Shared files, FX-7).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { visibleBatteryClause, type BatteryVisibility } from "./visibility";

/** The most products one picker response carries. The CP-bearing set is operator-sized. */
export const UPS_ELIGIBLE_LIMIT = 200;

/** One pickable product. Catalogue-shaped snake_case, like `BatteryRow`. */
export interface UpsEligibleProduct {
  id: number;
  manufacturer_name: string;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  cells_in_series: number | null;
}

interface UpsEligibleDbRow {
  id: number;
  manufacturer_name: string;
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  cells_in_series: number | null;
}

/**
 * Visible, non-deactivated products with at least one CP row, ordered by
 * manufacturer and model. The EXISTS is on `kind = 'CP'` only: a product whose
 * rows are all CC or energy is not a UPS-sizing candidate.
 */
export async function listUpsEligibleProducts(
  db: D1Database,
  visibility: BatteryVisibility,
): Promise<UpsEligibleProduct[]> {
  const scope = visibleBatteryClause(visibility);
  const result = await db
    .prepare(
      `SELECT b.id, m.name AS manufacturer_name, b.model_name, b.chemistry,
              b.nominal_voltage, b.nominal_capacity_ah, b.cells_in_series
       FROM batteries b
       JOIN manufacturers m ON b.manufacturer_id = m.id
       WHERE ${scope.where} AND b.deactivated_at IS NULL
         AND EXISTS (
           SELECT 1 FROM battery_module_tables t
           WHERE t.battery_id = b.id AND t.kind = 'CP'
         )
       ORDER BY m.name ASC, b.model_name ASC, b.id ASC
       LIMIT ?`,
    )
    .bind(...scope.binds, UPS_ELIGIBLE_LIMIT)
    .all<UpsEligibleDbRow>();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    manufacturer_name: row.manufacturer_name,
    model_name: row.model_name,
    chemistry: row.chemistry,
    nominal_voltage: row.nominal_voltage,
    nominal_capacity_ah: row.nominal_capacity_ah,
    cells_in_series: row.cells_in_series ?? null,
  }));
}
