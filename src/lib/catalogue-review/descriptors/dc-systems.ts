/**
 * EBATT-725 Sprint 4 (mt-dv MT_DV_S9): the attested columns of `dc_systems`. The 23 columns are
 * pinned to the `dc_systems_review_lapse` WHEN clause of migration 0105 and to each column's
 * declared affinity by descriptor-drift.test.ts. Not attested: vendor_description,
 * country_of_origin, origin_lat_lng, total_price, currency_type, price_minor, market_countries,
 * data_vintage, publisher_org_id, system_code, version, status, published_at, superseded_by,
 * created_at, row_version.
 */
import type { ReviewableTableDescriptor } from "../types";

export const DC_SYSTEMS_DESCRIPTOR: ReviewableTableDescriptor = {
  table: "dc_systems",
  label: "DC standard systems",
  productIdPrefix: "prd_dcs_",
  nameColumn: "system_code",
  integerIds: true,
  columns: [
    { column: "manufacturer_id", label: "Manufacturer", unit: null, kind: "number" },
    { column: "battery_voltage", label: "Battery voltage", unit: "V", kind: "number" },
    { column: "charger_amps", label: "Charger current", unit: "A", kind: "number" },
    { column: "battery_capacity_amp_hours", label: "Battery capacity", unit: "Ah", kind: "number" },
    { column: "charger_enclosure_height_mm", label: "Charger enclosure height", unit: "mm", kind: "number" },
    { column: "charger_enclosure_width_mm", label: "Charger enclosure width", unit: "mm", kind: "number" },
    { column: "charger_enclosure_depth_mm", label: "Charger enclosure depth", unit: "mm", kind: "number" },
    { column: "charger_enclosure_description", label: "Charger enclosure", unit: null, kind: "text" },
    { column: "battery_enclosure_height_mm", label: "Battery enclosure height", unit: "mm", kind: "number" },
    { column: "battery_enclosure_width_mm", label: "Battery enclosure width", unit: "mm", kind: "number" },
    { column: "battery_enclosure_depth_mm", label: "Battery enclosure depth", unit: "mm", kind: "number" },
    { column: "battery_enclosure_description", label: "Battery enclosure", unit: null, kind: "text" },
    { column: "charger_input_supply", label: "Charger input phases", unit: null, kind: "number" },
    { column: "charger_input_mcb_poles_count", label: "Charger input MCB poles", unit: null, kind: "number" },
    { column: "charger_input_mcb_poles_rating", label: "Charger input MCB rating", unit: "A", kind: "number" },
    { column: "weight_kg", label: "Weight", unit: "kg", kind: "number" },
    { column: "heat_output_w", label: "Heat output", unit: "W", kind: "number" },
    { column: "battery_chemistry", label: "Battery chemistry", unit: null, kind: "text" },
    { column: "battery_model", label: "Battery model", unit: null, kind: "text" },
    { column: "charger_model", label: "Charger model", unit: null, kind: "text" },
    { column: "capacity_rate_hours", label: "Capacity rating rate", unit: "h", kind: "number" },
    { column: "end_cell_voltage", label: "Capacity end-of-discharge voltage", unit: "V per cell", kind: "number" },
    { column: "capacity_ref_temp_c", label: "Capacity reference temperature", unit: "°C", kind: "number" },
  ],
};
