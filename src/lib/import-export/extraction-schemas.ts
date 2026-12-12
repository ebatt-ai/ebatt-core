/**
 * Zod schemas for AI datasheet extraction (EBATT-038).
 * Validates AI extraction output and approve-request payloads.
 * Field names match existing batteryImportRowSchema / dischargeRateImportRowSchema
 * from EBATT-009 so extraction output feeds directly into import-engine.
 */
import { z } from "zod";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";

/** Schema for a single battery extracted by AI from a PDF datasheet. */
export const extractedBatterySchema = z.object({
  model_name: z.string().min(1),
  product_range: z.string().optional(),
  chemistry: z.enum(BATTERY_CHEMISTRIES),
  nominal_voltage: z.number(),
  cell_count: z.number().int(),
  nominal_capacity_ah: z.number(),
  weight_kg: z.number().optional(),
  length_mm: z.number().int(),
  width_mm: z.number().int(),
  height_mm: z.number().int(),
  design_life_years: z.number().int().optional(),
  source_page: z.number().int().optional(),
  extraction_notes: z.string().optional(),
});

export type ExtractedBatteryInput = z.infer<typeof extractedBatterySchema>;

/**
 * Schema for a single discharge rate extracted by AI from a PDF datasheet.
 *
 * The numeric fields are DELIBERATELY UNBOUNDED and must stay that way: this
 * schema is nested in `extractedDatasheetSchema`, which is handed straight to
 * `generateObject()` (`src/lib/ai/tools/datasheet-tools.ts:127`), and the
 * Anthropic API rejects `minimum`/`maximum`/`exclusiveMinimum` in
 * `output_format.schema` — that was bug bv-012, fixed in 50395122 by removing
 * exactly these constraints. Re-adding them here passes every vitest mock and
 * breaks live PDF extraction.
 *
 * EBATT-408 §4.4's bounds live on `approvedDischargeRateSchema` below, at the
 * approve/write boundary, which never reaches the model.
 */
export const extractedDischargeRateSchema = z.object({
  model_name: z.string().min(1),
  end_voltage_vpc: z.number(),
  duration_minutes: z.number().int(),
  amps: z.number(),
  source_page: z.number().int().optional(),
});

export type ExtractedDischargeRateInput = z.infer<typeof extractedDischargeRateSchema>;

/**
 * EBATT-408 §4.4 — the same shape with the three previously-unbounded fields
 * bounded, applied where an extracted rate is written into the catalogue.
 *
 * Before this, the approve endpoint accepted a negative or absurd rate straight
 * from an AI extraction (or from a hand-edited approve payload) with no numeric
 * check at all, while the CSV path rejected the same values. Bounds are copied
 * from `dischargeRateImportRowSchema` so the two ingest paths agree. `.min(0)`
 * still admits the LiFePO4 sentinel deliberately — the chemistry-conditional
 * rejection is Sprint 5's job, not the schema's.
 */
export const approvedDischargeRateSchema = extractedDischargeRateSchema.extend({
  end_voltage_vpc: z.number().min(0).max(5),
  duration_minutes: z.number().int().positive(),
  amps: z.number().positive(),
});

/** Full AI extraction output schema — used as generateObject() output schema. */
export const extractedDatasheetSchema = z.object({
  manufacturer: z.object({
    name: z.string().min(1),
    country: z.string().optional(),
    website_url: z.string().url().optional(),
  }),
  batteries: z.array(extractedBatterySchema),
  dischargeRates: z.array(extractedDischargeRateSchema),
  confidence: z.number(),
  warnings: z.array(z.string()),
  pageCount: z.number().int().optional(),
});

export type ExtractedDatasheet = z.infer<typeof extractedDatasheetSchema>;

/** Schema for the approve endpoint request body. */
export const approveExtractionSchema = z.object({
  batteries: z.array(extractedBatterySchema).min(1, "At least one battery required"),
  // EBATT-408 §4.4: bounded variant — this is a request body, not a
  // generateObject() output schema, so the bv-012 constraint does not apply.
  dischargeRates: z.array(approvedDischargeRateSchema),
});

export type ApproveExtractionInput = z.infer<typeof approveExtractionSchema>;

/** Extraction status enum values (matches D1 CHECK constraint). */
export const EXTRACTION_STATUSES = [
  "pending",
  "extracting",
  "review",
  "approved",
  "rejected",
  "failed",
] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];
