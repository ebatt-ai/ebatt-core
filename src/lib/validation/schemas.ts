/**
 * Zod schemas for validation API (EBATT-033).
 * Used by POST /api/v1/validate/battery request/response validation.
 */
import { z } from "zod";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";

/**
 * Schema for a single battery data row to validate.
 * Accepts raw values (strings or numbers) since data may come from CSV.
 */
export const batteryValidationRowSchema = z.object({
  manufacturer: z.string().optional(),
  model_name: z.string().optional(),
  chemistry: z.string().optional(),
  nominal_voltage: z.union([z.string(), z.number()]).optional(),
  cell_count: z.union([z.string(), z.number()]).optional(),
  nominal_capacity_ah: z.union([z.string(), z.number()]).optional(),
  weight_kg: z.union([z.string(), z.number()]).optional(),
  length_mm: z.union([z.string(), z.number()]).optional(),
  width_mm: z.union([z.string(), z.number()]).optional(),
  height_mm: z.union([z.string(), z.number()]).optional(),
  design_life_years: z.union([z.string(), z.number()]).optional(),
  // Discharge rate fields (for discharge rate validation)
  end_voltage_vpc: z.union([z.string(), z.number()]).optional(),
  duration_minutes: z.union([z.string(), z.number()]).optional(),
  amps: z.union([z.string(), z.number()]).optional(),
});

/**
 * Schema for the validation API request body.
 */
export const validateBatteryDataSchema = z.object({
  data: z
    .array(batteryValidationRowSchema)
    .min(1, "At least one data row is required")
    .max(10000, "Maximum 10000 rows per request"),
  categories: z
    .array(z.enum(["battery", "discharge_rate", "import"]))
    .optional(),
  chemistry: z.enum(BATTERY_CHEMISTRIES).optional(),
});

export type ValidateBatteryDataInput = z.infer<
  typeof validateBatteryDataSchema
>;
