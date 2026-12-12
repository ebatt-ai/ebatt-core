/**
 * Zod validation schemas for battery data (EBATT-022).
 * Used by API routes for request validation and response typing.
 */
import { z } from "zod";
import { REVIEW_STATUSES } from "@/lib/catalogue-review/types";
import { lithiumModuleFillSchema } from "./lithium-module-schemas";

// --- Enum constants ---

export const BATTERY_CHEMISTRIES = ["VRLA", "LiFePO4", "NiCd", "VLA"] as const;
export type BatteryChemistry = (typeof BATTERY_CHEMISTRIES)[number];

export const SORT_FIELDS = [
  "model_name",
  "nominal_capacity_ah",
  "nominal_voltage",
  "weight_kg",
  "chemistry",
] as const;

export const SORT_ORDERS = ["asc", "desc"] as const;

// --- Request schemas ---

export const batteryListQuerySchema = z.object({
  chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
  manufacturer: z.string().optional(),
  min_capacity: z.coerce.number().positive().optional(),
  max_capacity: z.coerce.number().positive().optional(),
  voltage: z.coerce.number().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  sort: z.enum(SORT_FIELDS).default("model_name"),
  order: z.enum(SORT_ORDERS).default("asc"),
});

export type BatteryListQuery = z.infer<typeof batteryListQuerySchema>;

export const batterySearchSchema = z.object({
  query: z.string().min(1).max(200).optional(),
  chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
  min_capacity: z.number().positive().optional(),
  max_capacity: z.number().positive().optional(),
  min_voltage: z.number().positive().optional(),
  max_voltage: z.number().positive().optional(),
  min_weight: z.number().positive().optional(),
  max_weight: z.number().positive().optional(),
  end_voltage_vpc: z.number().min(0).max(2).optional(),
  min_duration_minutes: z.number().int().positive().optional(),
  page: z.number().int().min(1).default(1),
  limit: z.number().int().min(1).max(100).default(50),
});

export type BatterySearchQuery = z.infer<typeof batterySearchSchema>;

// --- Response schemas ---

/** DV-3: the basis of the nominal Ah figure; present on the payload only when all three are stored. */
export const ratingBasisSchema = z.object({
  capacity_rate_hours: z.number(),
  end_cell_voltage: z.number(),
  capacity_ref_temp_c: z.number(),
});

export type RatingBasis = z.infer<typeof ratingBasisSchema>;

/** A write of the three basis columns; null clears one. Partial bases are refused at the import boundary. */
export interface RatingBasisWrite {
  capacity_rate_hours: number | null;
  end_cell_voltage: number | null;
  capacity_ref_temp_c: number | null;
}

export const batteryRowSchema = z.object({
  id: z.number().int().positive(),
  manufacturer: z.string(),
  model_name: z.string(),
  product_range: z.string().nullable(),
  chemistry: z.enum(BATTERY_CHEMISTRIES),
  nominal_voltage: z.number(),
  cell_count: z.number().int(),
  nominal_capacity_ah: z.number(),
  weight_kg: z.number().nullable(),
  dimensions: z.object({
    length_mm: z.number().int(),
    width_mm: z.number().int(),
    height_mm: z.number().int(),
  }),
  design_life_years: z.number().int().nullable(),
  // EBATT-319: derived flags surfaced as OPTIONAL additions to the closed
  // contract. Old-shape (KV-cached) results and every existing consumer keep
  // parsing because these are `.optional()` and never required.
  has_discharge_data: z.boolean().optional(),
  deactivated: z.boolean().optional(),
  // EBATT-715 (OD-36, DV-3): optional so KV-cached old-shape results keep parsing.
  review_status: z.enum(REVIEW_STATUSES).optional(),
  rating_basis: ratingBasisSchema.nullable().optional(),
  /** EBATT-801: the manufacturer's printed designation; omitted where the source records none. */
  product_designation: z.string().optional(),
  /** EBATT-801: the datasheet's stated capacity tolerance in percent (5 = ±5 %). */
  capacity_tolerance_pct: z.number().optional(),
  /** EBATT-940: present only when at least one of the 19 lithium columns is non-NULL. */
  lithium_module: lithiumModuleFillSchema.optional(),
});

export type BatteryRow = z.infer<typeof batteryRowSchema>;

/** Unified battery type for the picker modal — covers both catalog and user batteries. */
export interface PickerBattery extends Omit<BatteryRow, 'id'> {
  id: number | string;
  source: 'catalog' | 'user';
}

export const paginationSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().min(0),
  total_pages: z.number().int().min(0),
});

export type Pagination = z.infer<typeof paginationSchema>;

/** Discharge rates grouped by end_voltage_vpc, keyed by duration_minutes */
export type DischargeRateMap = Record<string, Record<string, number>>;

export const manufacturerSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  country: z.string().nullable(),
  website_url: z.string().nullable(),
});

export type Manufacturer = z.infer<typeof manufacturerSchema>;
