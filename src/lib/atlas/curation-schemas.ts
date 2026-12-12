/**
 * EBATT-315 Sprint 3 — Zod contracts for reviewer-entered Atlas curation.
 * Shapes are SPEC.md EBATT-315 §4 verbatim; they mirror migration 0066
 * `atlas_product_curation` / `atlas_product_discharge_rates` CHECK constraints.
 * Pure leaf contract — imports only zod.
 */
import { z } from "zod";

/** Core-catalog chemistries a promoted product may map to (mirrors batteries CHECK, 0003:21). */
export const MAPPED_CHEMISTRIES = ["VRLA", "LiFePO4", "NiCd", "VLA"] as const;
export type MappedChemistry = (typeof MAPPED_CHEMISTRIES)[number];

/** Reviewer-entered spec completion for one atlas product (overlay; atlas never writes it). */
export const curationUpsertSchema = z.object({
  cell_count: z.number().int().positive().optional(),
  length_mm: z.number().int().positive().optional(),
  width_mm: z.number().int().positive().optional(),
  height_mm: z.number().int().positive().optional(),
  weight_kg: z.number().positive().optional(),
  design_life_years: z.number().int().positive().optional(),
  product_range: z.string().min(1).max(200).optional(),
  corrected_nominal_voltage: z.number().positive().optional(),
  corrected_capacity_ah: z.number().positive().optional(),
  chemistry_mapped: z.enum(MAPPED_CHEMISTRIES).optional(),
  chemistry_confirmed: z.boolean().default(false),
  notes: z.string().max(2000).optional(),
});
export type CurationUpsert = z.infer<typeof curationUpsertSchema>;

export interface CurationRow extends CurationUpsert {
  atlas_product_id: string;
  updated_by: string;
  updated_at: string; // ISO-8601 (atlas overlay convention)
}

/**
 * One reviewer-entered discharge-rate row (mirrors discharge_rates shape, 0003:36-43).
 *
 * EBATT-408 §4.2 — `end_voltage_vpc` is `.min(0)`, NOT `.positive()`. 0 is the
 * documented no-per-cell-lithium-end-voltage sentinel (LITHIUM_EODV_SENTINEL),
 * so a blanket positivity bound would make genuine LiFePO4 data uncurateable.
 * Admissibility is chemistry-conditional and NOT expressible in Zod: the
 * authority is `EODV_POLICY` / `checkEodvForChemistry`
 * (src/lib/validation/rules/discharge-rules.ts), enforced by the PUT route,
 * which rejects 0 for VRLA/VLA/NiCd. Do not "restore" `.positive()` here — that
 * re-breaks the sentinel and does not tighten anything the route does not
 * already own. `duration_minutes`/`amps` stay `.positive()`: classifyDischarge-
 * Series' all-zero degenerate case (synthetic-discharge.ts:69-75) is
 * unreachable precisely because they do.
 */
export const productDischargeRateSchema = z.object({
  end_voltage_vpc: z.number().min(0),
  duration_minutes: z.number().int().positive(),
  amps: z.number().positive(),
});
/** Replace-semantics payload; bounded. */
export const productDischargeRatesPutSchema = z.object({
  rates: z.array(productDischargeRateSchema).max(200),
});
export type ProductDischargeRate = z.infer<typeof productDischargeRateSchema>;

/**
 * EBATT-492 — `entered_by` value stamped on machine pre-fill rows written over the
 * HMAC /kb path. The curated PUT path stamps `entered_by = userId` instead
 * (curation-queries.ts:205, in replaceProductDischargeRates' per-row INSERT bind),
 * so this literal is what distinguishes a machine row
 * from a reviewer row, and it is the sole input to the clobber guard. Authority for
 * the exact string: docs/ops/2026-09-12-atlas-resequence-runbook.md:123 and
 * ATLAS-026 §:31/:59/:106/:116. Never inline it — the writer and the guard must not drift.
 */
export const ATLAS_EXTRACTION_ENTERED_BY = "atlas-extraction";
