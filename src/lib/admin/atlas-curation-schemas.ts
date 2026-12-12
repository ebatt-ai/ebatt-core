/**
 * EBATT-241 Sprint 2 — Zod request validation for the atlas manufacturer-tier
 * curation admin endpoint.
 *
 * Mirrors the style of src/lib/admin/schemas.ts. tier accepts the engine's
 * 1..4 allowlist rank or null (clear the tier; the row persists). rationale is
 * an optional audit note bounded to keep the curation table lean.
 */
import { z } from "zod";
import { MIN_TIER, MAX_TIER } from "@/lib/atlas/manufacturer-curation-types";

export const setTierSchema = z.object({
  tier: z.number().int().min(MIN_TIER).max(MAX_TIER).nullable(),
  rationale: z.string().max(500).optional(),
});

export type SetTierInput = z.infer<typeof setTierSchema>;
