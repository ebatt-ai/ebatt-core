/**
 * D1 query functions for battery data (EBATT-022).
 * Raw SQL with parameter binding — no ORM.
 * EBATT-801: the row layer lives in `./read-rows`, the list/search reads in
 * `./catalogue-reads`; both are re-exported below so every importer keeps its path.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, DischargeRateMap, Manufacturer } from "./schemas";
import { visibleBatteryClause, type BatteryVisibility } from "./visibility";
import { mapBatteryRow, type BatteryDbRow, type DischargeRateDbRow } from "./read-rows";
import { LITHIUM_MODULE_SELECT } from "./lithium-module-schemas";

export { upsertBattery, setBatteryDeactivated } from "./catalogue-writer";
export type { BatteryUpsertParams, BatteryUpsertResult } from "./catalogue-writer";
export { getBatteries } from "./catalogue-reads";
export { searchBatteries } from "./catalogue-reads";

/**
 * Get a single battery by ID with all discharge rates.
 */
export async function getBatteryById(
  db: D1Database,
  visibility: BatteryVisibility,
  id: number,
): Promise<{ battery: BatteryRow; discharge_rates: DischargeRateMap } | null> {
  const scope = visibleBatteryClause(visibility);
  // EBATT-319 (§2 NORMATIVE): DO NOT filter by-id — saved references must keep
  // resolving. SELECT deactivated_at + derived has_discharge_data so the mapper
  // emits the `deactivated` / `has_discharge_data` flags for the by-id path.
  const batteryResult = await db
    .prepare(
      `SELECT b.id, m.name as manufacturer_name, b.model_name, b.product_range,
              b.chemistry, b.nominal_voltage, b.cell_count, b.nominal_capacity_ah,
              b.weight_kg, b.length_mm, b.width_mm, b.height_mm, b.design_life_years,
              b.review_status, b.capacity_rate_hours, b.end_cell_voltage, b.capacity_ref_temp_c,
              b.product_designation, b.capacity_tolerance_pct,
              ${LITHIUM_MODULE_SELECT},
              b.deactivated_at,
              (SELECT COUNT(*) FROM discharge_rates dr WHERE dr.battery_id = b.id) > 0 AS has_discharge_data
       FROM batteries b
       JOIN manufacturers m ON b.manufacturer_id = m.id
       WHERE ${scope.where} AND b.id = ?`,
    )
    .bind(...scope.binds, id)
    .first<BatteryDbRow>();

  if (!batteryResult) return null;

  const ratesResult = await db
    .prepare(
      `SELECT end_voltage_vpc, duration_minutes, amps
       FROM discharge_rates
       WHERE battery_id = ?
       ORDER BY end_voltage_vpc DESC, duration_minutes ASC`,
    )
    .bind(id)
    .all<DischargeRateDbRow>();

  // Group rates by end_voltage_vpc → { duration_minutes: amps }
  const dischargeRates: DischargeRateMap = {};
  for (const row of ratesResult.results ?? []) {
    const voltKey = String(row.end_voltage_vpc);
    if (!dischargeRates[voltKey]) {
      dischargeRates[voltKey] = {};
    }
    dischargeRates[voltKey][String(row.duration_minutes)] = row.amps;
  }

  return {
    battery: mapBatteryRow(batteryResult),
    discharge_rates: dischargeRates,
  };
}

/**
 * List all manufacturers.
 * AMENDED 2026-05-23: manufacturers are global (no tenant_id column).
 * The `tenantId` parameter is retained for API/caller stability but is
 * unused — kept here so callers don't need to change.
 */
export async function getManufacturers(
  db: D1Database,
  _tenantId: string,
): Promise<Manufacturer[]> {
  const result = await db
    .prepare(
      `SELECT id, name, country, website_url FROM manufacturers ORDER BY name ASC`,
    )
    .all<Manufacturer>();

  return result.results ?? [];
}

// --- Batch query functions (EBATT-032: Performance) ---

interface DischargeRateDbRowWithBattery extends DischargeRateDbRow {
  battery_id: number;
}

/**
 * Fetch discharge rates for multiple batteries in a single query.
 * Returns a Map of battery_id → DischargeRateMap.
 * Eliminates N+1 pattern in export route.
 */
export async function getBatchDischargeRates(
  db: D1Database,
  visibility: BatteryVisibility,
  batteryIds: number[],
): Promise<Map<number, DischargeRateMap>> {
  const result = new Map<number, DischargeRateMap>();
  if (batteryIds.length === 0) return result;
  const scope = visibleBatteryClause(visibility);

  // D1 caps bound parameters at 100; the visibility clause binds at most 2.
  const CHUNK_SIZE = 98;
  for (let i = 0; i < batteryIds.length; i += CHUNK_SIZE) {
    const chunk = batteryIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");

    const rows = await db
      .prepare(
        `SELECT dr.battery_id, dr.end_voltage_vpc, dr.duration_minutes, dr.amps
         FROM discharge_rates dr
         JOIN batteries b ON dr.battery_id = b.id
         WHERE ${scope.where} AND dr.battery_id IN (${placeholders})
         ORDER BY dr.battery_id, dr.end_voltage_vpc DESC, dr.duration_minutes ASC`,
      )
      .bind(...scope.binds, ...chunk)
      .all<DischargeRateDbRowWithBattery>();

    for (const row of rows.results ?? []) {
      let rateMap = result.get(row.battery_id);
      if (!rateMap) {
        rateMap = {};
        result.set(row.battery_id, rateMap);
      }
      const voltKey = String(row.end_voltage_vpc);
      if (!rateMap[voltKey]) {
        rateMap[voltKey] = {};
      }
      rateMap[voltKey][String(row.duration_minutes)] = row.amps;
    }
  }

  return result;
}

// --- Write functions (EBATT-009: Import) ---

interface ManufacturerUpsertParams {
  /**
   * Retained for API stability only — manufacturers became global reference
   * data on 2026-05-23 (EBATT-234 amendment, D1 remote API doesn't honor
   * PRAGMA foreign_keys = OFF). This field is accepted by the interface but
   * NOT written to the database. The first tenant to insert a given
   * manufacturer name owns the row; subsequent tenants reuse the same ID.
   */
  tenant_id: string;
  name: string;
  country?: string;
  website_url?: string;
}

/**
 * Insert or update a manufacturer by name. Globally scoped — no tenant.
 * Returns the manufacturer's ID.
 */
export async function upsertManufacturer(
  db: D1Database,
  params: ManufacturerUpsertParams,
): Promise<number> {
  const existing = await db
    .prepare(`SELECT id FROM manufacturers WHERE name = ?`)
    .bind(params.name)
    .first<{ id: number }>();

  if (existing) {
    if (params.country || params.website_url) {
      await db
        .prepare(
          `UPDATE manufacturers SET country = COALESCE(?, country), website_url = COALESCE(?, website_url) WHERE id = ?`,
        )
        .bind(params.country ?? null, params.website_url ?? null, existing.id)
        .run();
    }
    return existing.id;
  }

  const result = await db
    .prepare(
      `INSERT INTO manufacturers (name, country, website_url) VALUES (?, ?, ?)`,
    )
    .bind(params.name, params.country ?? null, params.website_url ?? null)
    .run();

  return Number(result.meta.last_row_id);
}

/**
 * Look up a battery by (tenant_id, model_name) (case-sensitive).
 * Returns the battery ID, manufacturer_id, and a `deactivated` flag, or null.
 * Returns null if the row exists in a different tenant.
 * EBATT-319 (§2 NORMATIVE): DO NOT filter deactivated rows here — the
 * datasheet-approve / import paths must SEE a deactivated row to avoid silently
 * reviving it into a hidden battery. The flag is additive; existing callers that
 * destructure { id, manufacturer_id } are unaffected.
 */
export async function getBatteryByModelName(
  db: D1Database,
  tenantId: string,
  modelName: string,
): Promise<{
  id: number;
  manufacturer_id: number;
  deactivated: boolean;
  /**
   * EBATT-408 Sprint 5: the CATALOGUE chemistry vocabulary
   * (src/lib/batteries/schemas.ts) — NOT the Atlas 10-value enum and NOT the
   * calculation-table enum. Feeds DR-EVP-001/DR-EVP-002 via importDischargeRates.
   */
  chemistry: string;
} | null> {
  const row = await db
    .prepare(
      `SELECT id, manufacturer_id, deactivated_at, chemistry FROM batteries WHERE tenant_id = ? AND model_name = ?`,
    )
    .bind(tenantId, modelName)
    .first<{
      id: number;
      manufacturer_id: number;
      deactivated_at: number | null;
      chemistry: string;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    manufacturer_id: row.manufacturer_id,
    deactivated: row.deactivated_at != null,
    chemistry: row.chemistry,
  };
}
