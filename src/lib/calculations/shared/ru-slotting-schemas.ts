/**
 * Zod body schema for POST /api/v1/equipment-racks/optimize (EBATT-582).
 * Strict objects: an unknown key is a 400, never silently dropped. Every limit is a
 * design judgement (owner review at the Sprint 4 gate).
 */
import { z } from "zod";
import { EQUIPMENT_RACK_PROFILE_IDS } from "./equipment-rack-profiles";
import { ELEVATION_TEMPLATE_IDS, REDUNDANCIES } from "./ru-slotting-types";

export const RU_SLOTTING_LIMITS = {
  /** (judgement) 20 explicit + 2 derived ids stays under MAX_IDS_PER_LOOKUP (90). */
  MAX_EXPLICIT_ENTRIES: 20,
  MAX_QUANTITY: 10,            // (judgement)
  MAX_RECTIFICATION_KW: 200,   // (judgement)
  MAX_VOLTAGE_DC: 400,         // (judgement)
  MAX_EYE_LEVEL_M: 2.5,        // (judgement)
  MAX_CANDIDATES: 20,          // (judgement)
} as const;
const L = RU_SLOTTING_LIMITS;
const componentId = z.string().trim().min(1).max(120);

export const ruSlottingBodySchema = z.object({
  profileIds: z.array(z.enum(EQUIPMENT_RACK_PROFILE_IDS)).min(1).optional(),
  demand: z.object({
    explicit: z.array(z.object({
      componentId, quantity: z.number().int().min(1).max(L.MAX_QUANTITY),
    }).strict()).max(L.MAX_EXPLICIT_ENTRIES).default([]),
    derived: z.object({
      rectificationKw: z.number().positive().max(L.MAX_RECTIFICATION_KW),
      voltageDc: z.number().int().positive().max(L.MAX_VOLTAGE_DC),
      redundancy: z.enum(REDUNDANCIES),
      moduleComponentId: componentId,
      subrackComponentId: componentId,
    }).strict().optional(),
  }).strict()
    .refine((d) => d.explicit.length > 0 || d.derived !== undefined,
      { message: "demand needs explicit entries or a derived block", path: ["explicit"] })
    .refine((d) => new Set(d.explicit.map((e) => e.componentId)).size === d.explicit.length,
      { message: "duplicate componentId in explicit", path: ["explicit"] }),
  rules: z.object({
    templateIds: z.array(z.enum(ELEVATION_TEMPLATE_IDS)).min(1).optional(),
    meterEyeLevelM: z.number().positive().max(L.MAX_EYE_LEVEL_M).optional(),
  }).strict().optional(),
  maxCandidates: z.number().int().min(1).max(L.MAX_CANDIDATES).optional(),
}).strict();
export type RuSlottingBody = z.infer<typeof ruSlottingBodySchema>;

/** Distinct component ids a body references, byte-sorted (the route's D1 lookup list). */
export function ruSlottingComponentIds(body: RuSlottingBody): string[] {
  const { explicit, derived } = body.demand;
  const ids = explicit.map((e) => e.componentId);
  if (derived) ids.push(derived.moduleComponentId, derived.subrackComponentId);
  return [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
