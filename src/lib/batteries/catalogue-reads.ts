/**
 * D1 list/search reads for the battery catalogue (EBATT-801).
 * Moved verbatim out of `queries.ts` so the read surface fits one module.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  BatteryListQuery,
  BatteryRow,
  BatterySearchQuery,
  Pagination,
} from "./schemas";
import { visibleBatteryClause, type BatteryVisibility } from "./visibility";
import { buildPagination, mapBatteryRow, type BatteryDbRow, type CountRow } from "./read-rows";
import { LITHIUM_MODULE_SELECT } from "./lithium-module-schemas";

// --- Query functions ---

/**
 * List batteries with filtering, sorting, and pagination.
 */
export async function getBatteries(
  db: D1Database,
  visibility: BatteryVisibility,
  query: BatteryListQuery,
): Promise<{ batteries: BatteryRow[]; pagination: Pagination }> {
  const scope = visibleBatteryClause(visibility);
  const conditions: string[] = [scope.where];
  const params: unknown[] = [...scope.binds];

  // EBATT-319 (§2 NORMATIVE): the list surface excludes deactivated batteries.
  // `IS NULL` carries no bound param; flows into both the count and data queries
  // via the shared whereClause.
  conditions.push("b.deactivated_at IS NULL");

  if (query.chemistry) {
    conditions.push("b.chemistry = ?");
    params.push(query.chemistry);
  }
  if (query.manufacturer) {
    conditions.push("m.name = ?");
    params.push(query.manufacturer);
  }
  if (query.min_capacity !== undefined) {
    conditions.push("b.nominal_capacity_ah >= ?");
    params.push(query.min_capacity);
  }
  if (query.max_capacity !== undefined) {
    conditions.push("b.nominal_capacity_ah <= ?");
    params.push(query.max_capacity);
  }
  if (query.voltage !== undefined) {
    conditions.push("b.nominal_voltage = ?");
    params.push(query.voltage);
  }

  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  // Validate sort field against allowed list (already validated by Zod, but defence-in-depth)
  const sortColumn = `b.${query.sort}`;
  const sortOrder = query.order === "desc" ? "DESC" : "ASC";
  const offset = (query.page - 1) * query.limit;

  // Count query
  const countResult = await db
    .prepare(
      `SELECT COUNT(*) as count FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id ${whereClause}`,
    )
    .bind(...params)
    .first<CountRow>();

  const total = countResult?.count ?? 0;

  // Data query — EBATT-319: derived has_discharge_data (never stored) on the
  // data SELECT only (not the count query).
  // EBATT-BUGFIX-1194: the b.id tie-break makes LIMIT/OFFSET paging stable across tied sort keys.
  const dataResult = await db
    .prepare(
      `SELECT b.id, m.name as manufacturer_name, b.model_name, b.product_range,
              b.chemistry, b.nominal_voltage, b.cell_count, b.nominal_capacity_ah,
              b.weight_kg, b.length_mm, b.width_mm, b.height_mm, b.design_life_years,
              b.review_status, b.capacity_rate_hours, b.end_cell_voltage, b.capacity_ref_temp_c,
              b.product_designation, b.capacity_tolerance_pct,
              ${LITHIUM_MODULE_SELECT},
              (SELECT COUNT(*) FROM discharge_rates dr WHERE dr.battery_id = b.id) > 0 AS has_discharge_data
       FROM batteries b
       JOIN manufacturers m ON b.manufacturer_id = m.id
       ${whereClause}
       ORDER BY ${sortColumn} ${sortOrder}, b.id ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, query.limit, offset)
    .all<BatteryDbRow>();

  const batteries = (dataResult.results ?? []).map(mapBatteryRow);

  return {
    batteries,
    pagination: buildPagination(query.page, query.limit, total),
  };
}

/**
 * Multi-criteria battery search with optional text matching.
 */
export async function searchBatteries(
  db: D1Database,
  visibility: BatteryVisibility,
  query: BatterySearchQuery,
): Promise<{ batteries: BatteryRow[]; pagination: Pagination }> {
  // Tenant scope lives on the battery side only: the visibility clause on b.tenant_id is the real guard.
  // manufacturers is global reference data with no tenant_id column (migration 0043),
  // so there is no m.tenant_id to filter on — the manufacturers JOIN below is kept
  // solely for m.name. Filtering m.tenant_id raises D1_ERROR: no such column (#290).
  const scope = visibleBatteryClause(visibility);
  const conditions: string[] = [scope.where];
  const params: unknown[] = [...scope.binds];

  // EBATT-319 (§2 NORMATIVE): the search surface excludes deactivated batteries.
  conditions.push("b.deactivated_at IS NULL");

  if (query.query) {
    conditions.push("(b.model_name LIKE ? OR b.product_range LIKE ? OR m.name LIKE ?)");
    const like = `%${query.query}%`;
    params.push(like, like, like);
  }
  if (query.chemistry) {
    conditions.push("b.chemistry = ?");
    params.push(query.chemistry);
  }
  if (query.min_capacity !== undefined) {
    conditions.push("b.nominal_capacity_ah >= ?");
    params.push(query.min_capacity);
  }
  if (query.max_capacity !== undefined) {
    conditions.push("b.nominal_capacity_ah <= ?");
    params.push(query.max_capacity);
  }
  if (query.min_voltage !== undefined) {
    conditions.push("b.nominal_voltage >= ?");
    params.push(query.min_voltage);
  }
  if (query.max_voltage !== undefined) {
    conditions.push("b.nominal_voltage <= ?");
    params.push(query.max_voltage);
  }
  if (query.min_weight !== undefined) {
    conditions.push("b.weight_kg >= ?");
    params.push(query.min_weight);
  }
  if (query.max_weight !== undefined) {
    conditions.push("b.weight_kg <= ?");
    params.push(query.max_weight);
  }

  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const offset = (query.page - 1) * query.limit;

  const countResult = await db
    .prepare(
      `SELECT COUNT(*) as count FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id ${whereClause}`,
    )
    .bind(...params)
    .first<CountRow>();

  const total = countResult?.count ?? 0;

  const dataResult = await db
    .prepare(
      `SELECT b.id, m.name as manufacturer_name, b.model_name, b.product_range,
              b.chemistry, b.nominal_voltage, b.cell_count, b.nominal_capacity_ah,
              b.weight_kg, b.length_mm, b.width_mm, b.height_mm, b.design_life_years,
              b.review_status, b.capacity_rate_hours, b.end_cell_voltage, b.capacity_ref_temp_c,
              b.product_designation, b.capacity_tolerance_pct,
              ${LITHIUM_MODULE_SELECT},
              (SELECT COUNT(*) FROM discharge_rates dr WHERE dr.battery_id = b.id) > 0 AS has_discharge_data
       FROM batteries b
       JOIN manufacturers m ON b.manufacturer_id = m.id
       ${whereClause}
       ORDER BY b.model_name ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, query.limit, offset)
    .all<BatteryDbRow>();

  return {
    batteries: (dataResult.results ?? []).map(mapBatteryRow),
    pagination: buildPagination(query.page, query.limit, total),
  };
}
