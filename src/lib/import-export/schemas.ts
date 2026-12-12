/**
 * Zod schemas for battery data import/export (EBATT-009).
 * Validates CSV row data before D1 insertion.
 */
import { z } from "zod";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";

/** Coerce a string to a positive number, or return undefined if empty/missing. */
const optionalPositiveNumber = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === "" ? undefined : Number(v)))
  .pipe(z.number().positive().optional());

/** Coerce a string to a positive integer, or return undefined if empty/missing. */
const optionalPositiveInt = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === "" ? undefined : Number(v)))
  .pipe(z.number().int().positive().optional());

/** DV-3 ranges (named, not magic numbers): rate in hours, end voltage per cell, reference °C. */
export const RATING_BASIS_LIMITS = {
  capacity_rate_hours: { min: 0, max: 1000, exclusiveMin: true },
  end_cell_voltage: { min: 0.8, max: 3.0, exclusiveMin: false },
  capacity_ref_temp_c: { min: -40, max: 60, exclusiveMin: false },
} as const;
export const RATING_BASIS_HEADERS = ["capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"] as const;

/** A basis cell: column absent -> undefined (stored value kept); empty cell -> null (cleared). */
function ratingBasisCell(name: keyof typeof RATING_BASIS_LIMITS) {
  const limit = RATING_BASIS_LIMITS[name];
  return z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v.trim() === "" ? null : Number(v)))
    .pipe(
      z.number().finite()
        .refine((n) => (limit.exclusiveMin ? n > limit.min : n >= limit.min) && n <= limit.max,
          `${name} must be ${limit.exclusiveMin ? "above" : "at least"} ${limit.min} and at most ${limit.max}`)
        .nullable()
        .optional(),
    );
}

/**
 * Schema for a single battery CSV row.
 * All values arrive as strings from CSV parsing; coerced to proper types.
 */
export const batteryImportRowSchema = z.object({
  manufacturer: z
    .string()
    .min(1, "manufacturer is required")
    .transform((v) => v.trim()),
  model_name: z
    .string()
    .min(1, "model_name is required")
    .transform((v) => v.trim()),
  chemistry: z
    .string()
    .min(1, "chemistry is required")
    .transform((v) => v.trim())
    .pipe(z.enum(BATTERY_CHEMISTRIES)),
  nominal_voltage: z
    .string()
    .min(1, "nominal_voltage is required")
    .transform(Number)
    .pipe(z.number().positive("nominal_voltage must be positive")),
  cell_count: z
    .string()
    .min(1, "cell_count is required")
    .transform(Number)
    .pipe(z.number().int().positive("cell_count must be a positive integer")),
  nominal_capacity_ah: z
    .string()
    .min(1, "nominal_capacity_ah is required")
    .transform(Number)
    .pipe(z.number().positive("nominal_capacity_ah must be positive")),
  product_range: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined)),
  weight_kg: optionalPositiveNumber,
  length_mm: z
    .string()
    .min(1, "length_mm is required")
    .transform(Number)
    .pipe(z.number().int().positive("length_mm must be a positive integer")),
  width_mm: z
    .string()
    .min(1, "width_mm is required")
    .transform(Number)
    .pipe(z.number().int().positive("width_mm must be a positive integer")),
  height_mm: z
    .string()
    .min(1, "height_mm is required")
    .transform(Number)
    .pipe(z.number().int().positive("height_mm must be a positive integer")),
  design_life_years: optionalPositiveInt,
  capacity_rate_hours: ratingBasisCell("capacity_rate_hours"),
  end_cell_voltage: ratingBasisCell("end_cell_voltage"),
  capacity_ref_temp_c: ratingBasisCell("capacity_ref_temp_c"),
}).superRefine((row, ctx) => {
  const values = [row.capacity_rate_hours, row.end_cell_voltage, row.capacity_ref_temp_c];
  if (!values.some((value) => typeof value === "number")) return;
  RATING_BASIS_HEADERS.forEach((name, index) => {
    if (typeof values[index] !== "number") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [name],
        message: "a rating basis states all three of rate, end voltage and temperature",
      });
    }
  });
});

export type BatteryImportRow = z.infer<typeof batteryImportRowSchema>;

/**
 * Schema for a single discharge rate CSV row.
 */
export const dischargeRateImportRowSchema = z.object({
  model_name: z
    .string()
    .min(1, "model_name is required")
    .transform((v) => v.trim()),
  end_voltage_vpc: z
    .string()
    .min(1, "end_voltage_vpc is required")
    .transform(Number)
    .pipe(
      z
        .number()
        .min(0, "end_voltage_vpc must be >= 0")
        .max(5, "end_voltage_vpc must be <= 5"),
    ),
  duration_minutes: z
    .string()
    .min(1, "duration_minutes is required")
    .transform(Number)
    .pipe(z.number().int().positive("duration_minutes must be positive")),
  amps: z
    .string()
    .min(1, "amps is required")
    .transform(Number)
    .pipe(z.number().positive("amps must be positive")),
});

export type DischargeRateImportRow = z.infer<
  typeof dischargeRateImportRowSchema
>;

/**
 * Required CSV header sets, shared by the import engine and the import route.
 *
 * They live here rather than in import-engine.ts because the route needs them
 * to tell an operator they picked the WRONG import type (#947), and the route's
 * tests mock the whole engine module.
 */
export const REQUIRED_BATTERY_HEADERS = [
  "manufacturer",
  "model_name",
  "chemistry",
  "nominal_voltage",
  "cell_count",
  "nominal_capacity_ah",
  "length_mm",
  "width_mm",
  "height_mm",
] as const;

export const REQUIRED_DISCHARGE_HEADERS = [
  "model_name",
  "end_voltage_vpc",
  "duration_minutes",
  "amps",
] as const;

/** The basis headers the file carries, minus the ones it lacks; empty when all three or none (A9). */
export function missingRatingBasisHeaders(headers: readonly string[]): string[] {
  const present = RATING_BASIS_HEADERS.filter((h) => headers.includes(h));
  if (present.length === 0 || present.length === RATING_BASIS_HEADERS.length) return [];
  return RATING_BASIS_HEADERS.filter((h) => !headers.includes(h));
}

/** Per-row error detail in the import result. */
export interface ImportRowError {
  row: number;
  field?: string;
  message: string;
  value?: string;
}

/** Structured result from an import operation. */
export interface ImportResult {
  type: "batteries" | "discharge_rates";
  totalRows: number;
  imported: number;
  updated: number;
  skipped: number;
  errors: ImportRowError[];
  /** Validation result from EBATT-033 rule engine (present when validation is enabled). */
  validationResult?: {
    valid: boolean;
    totalRules: number;
    passed: number;
    failed: number;
    warnings: number;
    issueCount: number;
    executionTimeMs: number;
  };
}

/** Options for import functions. */
export interface ImportOptions {
  /** Skip EBATT-033 validation rules. Default: true (validation opt-in for backward compat). Set to false to enable. */
  skipValidation?: boolean;
}
