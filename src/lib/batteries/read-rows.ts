/**
 * D1 row types and row mapping for battery reads (EBATT-801).
 * Moved verbatim out of `queries.ts` so the read surface fits one module.
 */
import { REVIEW_STATUSES } from "@/lib/catalogue-review/types";
import { LITHIUM_MODULE_COLUMNS, type LithiumModuleFields } from "./lithium-module-schemas";
import type { BatteryRow, Pagination } from "./schemas";

// --- Raw D1 row types ---

export interface BatteryDbRow {
  id: number;
  manufacturer_name: string;
  model_name: string;
  product_range: string | null;
  chemistry: string;
  nominal_voltage: number;
  cell_count: number;
  nominal_capacity_ah: number;
  weight_kg: number | null;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  design_life_years: number | null;
  // EBATT-319: optional derived columns, present only when the SELECT provides
  // them. `has_discharge_data` is a correlated COUNT subquery cast to 0|1 (never
  // stored); `deactivated_at` is SELECTed only on the by-id / by-model paths.
  has_discharge_data?: number;
  deactivated_at?: number | null;
  // EBATT-715: present only when the SELECT provides them (the three read SELECTs do).
  review_status?: string;
  capacity_rate_hours?: number | null;
  end_cell_voltage?: number | null;
  capacity_ref_temp_c?: number | null;
  // EBATT-801: present only when the SELECT provides them (the three data SELECTs do).
  product_designation?: string | null;
  capacity_tolerance_pct?: number | null;
  // EBATT-940: present only when the SELECT provides the 19 lithium columns (Sprint 4 adds them;
  // every value is NULL for a battery with no lithium store). Published via lithiumModuleOf.
  cells_in_series?: number | null;
  module_low_voltage_disconnect_v?: number | null;
  charge_voltage_v?: number | null;
  bms_discharge_cutoff_a?: number | null;
  short_time_peak_w?: number | null;
  short_time_peak_w_seconds?: number | null;
  short_time_peak_a?: number | null;
  short_time_peak_a_seconds?: number | null;
  charge_current_limit_a?: number | null;
  charge_temp_min_c?: number | null;
  charge_temp_max_c?: number | null;
  discharge_temp_min_c?: number | null;
  discharge_temp_max_c?: number | null;
  cycle_life_cycles?: number | null;
  cycle_life_rate_c?: number | null;
  cycle_life_temp_c?: number | null;
  cycle_life_depth_pct?: number | null;
  cycle_life_end_soh_pct?: number | null;
  calendar_life_years?: number | null;
}

export interface DischargeRateDbRow {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

export interface CountRow {
  count: number;
}

// --- Helpers ---

/** EBATT-715: a stored status outside the review vocabulary is omitted, never shown. */
export function isReviewStatus(value: string): value is (typeof REVIEW_STATUSES)[number] {
  return REVIEW_STATUSES.some((status) => status === value);
}

/**
 * EBATT-940: the optional `lithium_module` block. Returns `undefined` when every one of the 19
 * columns is NULL/absent, so old-shape KV payloads and rows whose SELECT does not provide the
 * columns keep parsing with no new key. Otherwise returns every column, absent cells as null.
 */
export function lithiumModuleOf(row: Partial<LithiumModuleFields>): LithiumModuleFields | undefined {
  if (LITHIUM_MODULE_COLUMNS.every((column) => row[column] == null)) return undefined;
  const result = {} as LithiumModuleFields;
  for (const column of LITHIUM_MODULE_COLUMNS) {
    result[column] = row[column] ?? null;
  }
  return result;
}

export function mapBatteryRow(row: BatteryDbRow): BatteryRow {
  const mapped: BatteryRow = {
    id: row.id,
    manufacturer: row.manufacturer_name,
    model_name: row.model_name,
    product_range: row.product_range,
    chemistry: row.chemistry as BatteryRow["chemistry"],
    nominal_voltage: row.nominal_voltage,
    cell_count: row.cell_count,
    nominal_capacity_ah: row.nominal_capacity_ah,
    weight_kg: row.weight_kg,
    dimensions: {
      length_mm: row.length_mm,
      width_mm: row.width_mm,
      height_mm: row.height_mm,
    },
    design_life_years: row.design_life_years,
  };
  // EBATT-319: populate the optional flags ONLY when the SELECT provided the
  // underlying columns, so list rows that don't SELECT them stay badge-free and
  // KV-cached old-shape results are unaffected.
  if (row.has_discharge_data !== undefined) {
    mapped.has_discharge_data = Boolean(row.has_discharge_data);
  }
  if (row.deactivated_at !== undefined && row.deactivated_at !== null) {
    mapped.deactivated = true;
  }
  // EBATT-715: only when the SELECT provided the columns (old-shape callers stay unchanged).
  if (row.review_status !== undefined && isReviewStatus(row.review_status)) {
    mapped.review_status = row.review_status;
  }
  if (row.capacity_rate_hours !== undefined) {
    const { capacity_rate_hours: rate, end_cell_voltage: volts, capacity_ref_temp_c: temp } = row;
    mapped.rating_basis =
      rate != null && volts != null && temp != null
        ? { capacity_rate_hours: rate, end_cell_voltage: volts, capacity_ref_temp_c: temp }
        : null;
  }
  // EBATT-801: the DB's NULL is omitted, never published as null.
  if (row.product_designation != null) {
    mapped.product_designation = row.product_designation;
  }
  if (row.capacity_tolerance_pct != null) {
    mapped.capacity_tolerance_pct = row.capacity_tolerance_pct;
  }
  // EBATT-940: published only when at least one of the 19 columns is stored.
  const lithium = lithiumModuleOf(row);
  if (lithium !== undefined) {
    mapped.lithium_module = lithium;
  }
  return mapped;
}

export function buildPagination(page: number, limit: number, total: number): Pagination {
  return {
    page,
    limit,
    total,
    total_pages: Math.ceil(total / limit),
  };
}
