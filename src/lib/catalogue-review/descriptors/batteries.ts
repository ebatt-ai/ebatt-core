/**
 * EBATT-715 Sprint 3 (mt-dv MT_DV_S6): the attested columns of `batteries` and its discharge table.
 * The 15 columns are pinned to the `batteries_review_lapse` WHEN clause of migration 0103 and to each
 * column's declared affinity by descriptor-drift.test.ts. Not attested: tenant_id, source_extraction_id,
 * source_page_number, source_atlas_product_id, deactivated_at, created_at, updated_at.
 */
import type { AttestedSet, ReviewableTableDescriptor } from "../types";

/** The datasheet's constant-current table (migration 0003:36-43), compared as a set. */
export const DISCHARGE_RATES_SET: AttestedSet = {
  key: "discharge_rates",
  table: "discharge_rates",
  parentColumn: "battery_id",
  columns: [
    { column: "end_voltage_vpc", label: "End voltage", unit: "V per cell", kind: "number" },
    { column: "duration_minutes", label: "Duration", unit: "min", kind: "number" },
    { column: "amps", label: "Discharge current", unit: "A", kind: "number" },
  ],
  keyColumnCount: 2,
  maxRows: 500,
};

export const BATTERIES_DESCRIPTOR: ReviewableTableDescriptor = {
  table: "batteries",
  label: "Batteries",
  productIdPrefix: "prd_bat_",
  nameColumn: "model_name",
  integerIds: true,
  columns: [
    { column: "manufacturer_id", label: "Manufacturer", unit: null, kind: "number" },
    { column: "model_name", label: "Model", unit: null, kind: "text" },
    { column: "product_range", label: "Product range", unit: null, kind: "text" },
    { column: "chemistry", label: "Chemistry", unit: null, kind: "text" },
    { column: "nominal_voltage", label: "Nominal voltage", unit: "V", kind: "number" },
    { column: "cell_count", label: "Cells", unit: null, kind: "number" },
    { column: "nominal_capacity_ah", label: "Nominal capacity", unit: "Ah", kind: "number" },
    { column: "weight_kg", label: "Weight", unit: "kg", kind: "number" },
    { column: "length_mm", label: "Length", unit: "mm", kind: "number" },
    { column: "width_mm", label: "Width", unit: "mm", kind: "number" },
    { column: "height_mm", label: "Height", unit: "mm", kind: "number" },
    { column: "design_life_years", label: "Design life", unit: "years", kind: "number" },
    { column: "capacity_rate_hours", label: "Capacity rating rate", unit: "h", kind: "number" },
    { column: "end_cell_voltage", label: "Capacity end-of-discharge voltage", unit: "V per cell", kind: "number" },
    { column: "capacity_ref_temp_c", label: "Capacity reference temperature", unit: "°C", kind: "number" },
  ],
  sets: [DISCHARGE_RATES_SET],
};
