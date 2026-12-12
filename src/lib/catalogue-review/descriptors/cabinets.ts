/**
 * EBATT-711 Sprint 2 (spec §4.3, plan D3): the attested columns of `cabinets`.
 *
 * The 29 columns are the engineering values a datasheet states, in spec order. The drift test pins
 * this set to the `cabinets_review_lapse` WHEN clause of migration 0102 (the columns whose change
 * lapses a review) and pins each `kind` to the column's declared SQLite affinity — note that
 * `cabinets.manufacturer_id` is TEXT (migration 0017), unlike `power_components.manufacturer_id`.
 * MT_DV_S5's console renders `label` and `unit`; it must not need to edit this file.
 */
import type { ReviewableTableDescriptor } from "../types";

export const CABINETS_DESCRIPTOR: ReviewableTableDescriptor = {
  table: "cabinets",
  label: "Cabinets",
  productIdPrefix: "prd_cab_",
  nameColumn: "name",
  columns: [
    { column: "manufacturer_id", label: "Manufacturer", unit: null, kind: "text" },
    { column: "category", label: "Category", unit: null, kind: "text" },
    { column: "width_mm", label: "Width", unit: "mm", kind: "number" },
    { column: "height_mm", label: "Height", unit: "mm", kind: "number" },
    { column: "depth_mm", label: "Depth", unit: "mm", kind: "number" },
    { column: "wall_thickness_mm", label: "Wall thickness", unit: "mm", kind: "number" },
    { column: "door_type", label: "Door type", unit: null, kind: "text" },
    { column: "nema_rating", label: "NEMA rating", unit: null, kind: "text" },
    { column: "ip_rating", label: "IP rating", unit: null, kind: "text" },
    { column: "compartments", label: "Compartments", unit: null, kind: "number" },
    { column: "divider_thickness_mm", label: "Divider thickness", unit: "mm", kind: "number" },
    { column: "weight_capacity_per_shelf_kg", label: "Load per shelf", unit: "kg", kind: "number" },
    { column: "max_total_load_kg", label: "Max total load", unit: "kg", kind: "number" },
    { column: "internal_width_mm", label: "Internal width", unit: "mm", kind: "number" },
    { column: "internal_depth_mm", label: "Internal depth", unit: "mm", kind: "number" },
    { column: "internal_height_mm", label: "Internal height", unit: "mm", kind: "number" },
    { column: "plinth_height_mm", label: "Plinth height", unit: "mm", kind: "number" },
    { column: "top_vent_height_mm", label: "Top vent height", unit: "mm", kind: "number" },
    { column: "electronics_height_mm", label: "Electronics height", unit: "mm", kind: "number" },
    { column: "door_config", label: "Door configuration", unit: null, kind: "text" },
    { column: "mounting_type", label: "Mounting type", unit: null, kind: "text" },
    { column: "is_open_frame", label: "Open frame (1 = yes)", unit: null, kind: "number" },
    { column: "tier_count", label: "Tier count", unit: null, kind: "number" },
    { column: "tier_spacing_mm", label: "Tier spacing", unit: "mm", kind: "number" },
    { column: "tier_depth_positions", label: "Tier depth positions (JSON)", unit: null, kind: "text" },
    { column: "seismic_rating", label: "Seismic rating", unit: null, kind: "text" },
    { column: "max_load_per_tier_kg", label: "Max load per tier", unit: "kg", kind: "number" },
    { column: "frame_material", label: "Frame material", unit: null, kind: "text" },
    { column: "frame_weight_kg", label: "Frame weight", unit: "kg", kind: "number" },
  ],
};
