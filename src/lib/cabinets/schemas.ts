/**
 * Zod schemas for cabinet API validation.
 * EBATT-010 Sprint 5.
 */
import { z } from "zod";

/** "true" = open racks only, "false" = enclosed only (the default), "all" = both. */
export const openFrameFilterSchema = z.enum(["true", "false", "all"]);

export const listCabinetsQuerySchema = z.object({
  category: z
    .enum(["telecom", "substation", "outdoor", "rack_mount"])
    .optional(),
  is_open_frame: openFrameFilterSchema.optional(),
});

export type ListCabinetsQuery = z.infer<typeof listCabinetsQuerySchema>;

export const searchCabinetsQuerySchema = z.object({
  query: z.string().max(100).optional(),
  category: z
    .enum(["telecom", "substation", "outdoor", "rack_mount"])
    .optional(),
  mounting_type: z
    .enum(["floor_standing", "wall_mount", "rack_mount"])
    .optional(),
  min_width_mm: z.coerce.number().int().min(0).optional(),
  max_width_mm: z.coerce.number().int().min(0).optional(),
  min_height_mm: z.coerce.number().int().min(0).optional(),
  max_height_mm: z.coerce.number().int().min(0).optional(),
  is_open_frame: openFrameFilterSchema.optional(),
  review_status: z.enum(["unreviewed", "verified", "flagged"]).optional(),
});

export type SearchCabinetsQuery = z.infer<typeof searchCabinetsQuerySchema>;
