/**
 * EBATT-711 Sprint 2 (spec §4.3): the attested columns of `power_components`.
 *
 * The 25 columns are the engineering values a datasheet states, in spec order. The drift test pins
 * this set to the `power_components_review_lapse` WHEN clause of migration 0102 (the columns whose
 * change lapses a review) and pins each `kind` to the column's declared SQLite affinity. MT_DV_S5's
 * console renders `label` and `unit`; it must not need to edit this file.
 */
import type { ReviewableTableDescriptor } from "../types";

export const POWER_COMPONENTS_DESCRIPTOR: ReviewableTableDescriptor = {
  table: "power_components",
  label: "Power components",
  productIdPrefix: "prd_pc_",
  nameColumn: "name",
  columns: [
    { column: "manufacturer_id", label: "Manufacturer", unit: null, kind: "number" },
    { column: "model_number", label: "Model number", unit: null, kind: "text" },
    { column: "component_type", label: "Component type", unit: null, kind: "text" },
    { column: "series", label: "Series", unit: null, kind: "text" },
    { column: "u_height", label: "Rack height", unit: "U", kind: "number" },
    { column: "is_full_depth", label: "Full depth (1 = yes)", unit: null, kind: "number" },
    { column: "airflow", label: "Airflow", unit: null, kind: "text" },
    { column: "slot_width_units", label: "Slot width", unit: "slots", kind: "number" },
    { column: "height_mm", label: "Height", unit: "mm", kind: "number" },
    { column: "width_mm", label: "Width", unit: "mm", kind: "number" },
    { column: "depth_mm", label: "Depth", unit: "mm", kind: "number" },
    { column: "weight", label: "Weight (unit in weight_unit)", unit: null, kind: "number" },
    { column: "weight_unit", label: "Weight unit", unit: null, kind: "text" },
    { column: "heat_load_w", label: "Heat load", unit: "W", kind: "number" },
    { column: "voltage_dc", label: "DC voltage", unit: "V", kind: "number" },
    { column: "current_a", label: "Current", unit: "A", kind: "number" },
    { column: "power_w", label: "Power", unit: "W", kind: "number" },
    { column: "input_phase", label: "Input phases", unit: null, kind: "number" },
    { column: "efficiency_pct", label: "Efficiency", unit: "%", kind: "number" },
    { column: "module_slots", label: "Module slots", unit: null, kind: "number" },
    { column: "accepts_module_series", label: "Accepted module series (JSON)", unit: null, kind: "text" },
    { column: "controller_provision", label: "Controller provision", unit: null, kind: "text" },
    { column: "breaking_capacity_ka", label: "Breaking capacity", unit: "kA", kind: "number" },
    { column: "poles", label: "Poles", unit: null, kind: "number" },
    { column: "trip_characteristic", label: "Trip characteristic", unit: null, kind: "text" },
  ],
};
