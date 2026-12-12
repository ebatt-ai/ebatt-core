/**
 * Zod validation schemas for user battery upload (EBATT-048).
 * Reuses extraction schemas from EBATT-038 where possible.
 * Chemistry is free-text TEXT (not enum) — user PDFs may have non-catalog chemistries.
 */
import { z } from "zod";

/** User battery extracted from PDF — chemistry as free-text (not catalog enum). */
export const userBatteryInputSchema = z.object({
  model_name: z.string().min(1),
  product_range: z.string().optional(),
  chemistry: z.string().min(1),
  nominal_voltage: z.number().positive(),
  cell_count: z.number().int().positive().optional(),
  nominal_capacity_ah: z.number().positive(),
  weight_kg: z.number().positive().optional(),
  length_mm: z.number().positive().optional(),
  width_mm: z.number().positive().optional(),
  height_mm: z.number().positive().optional(),
  design_life_years: z.number().int().positive().optional(),
});

export type UserBatteryInput = z.infer<typeof userBatteryInputSchema>;

/** Discharge rate for a user battery. */
export const userDischargeRateInputSchema = z.object({
  model_name: z.string().min(1),
  end_voltage_vpc: z.number().min(0).max(5),
  duration_minutes: z.number().int().positive(),
  amps: z.number().positive(),
});

export type UserDischargeRateInput = z.infer<typeof userDischargeRateInputSchema>;

/** Request body for POST /api/v1/user-batteries/confirm. */
export const confirmExtractionSchema = z.object({
  extractionId: z.string().min(1),
  manufacturer: z.string().optional(),
  batteries: z.array(userBatteryInputSchema).min(1, "At least one battery required"),
  dischargeRates: z.array(userDischargeRateInputSchema).default([]),
});

export type ConfirmExtractionInput = z.infer<typeof confirmExtractionSchema>;

/** D1 row shape for user_batteries table. */
export interface UserBatteryRow {
  id: string;
  user_id: string;
  source_extraction_id: string | null;
  manufacturer: string | null;
  model_name: string;
  product_range: string | null;
  chemistry: string;
  nominal_voltage: number;
  cell_count: number | null;
  nominal_capacity_ah: number;
  weight_kg: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  design_life_years: number | null;
  datasheet_r2_key: string | null;
  created_at: number;
  updated_at: number;
}

/** D1 row shape for user_datasheet_extractions table. */
export interface UserExtractionRow {
  id: string;
  user_id: string;
  filename: string;
  r2_key: string | null;
  status: string;
  extracted_data: string | null;
  created_at: number;
}

/** User extraction status values (matches D1 CHECK constraint). */
export const USER_EXTRACTION_STATUSES = [
  "pending",
  "extracting",
  "review",
  "confirmed",
  "rejected",
  "error",
] as const;
export type UserExtractionStatus = (typeof USER_EXTRACTION_STATUSES)[number];
