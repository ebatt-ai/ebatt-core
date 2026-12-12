/**
 * Cabinet CSV import: parse + validate manufacturer-submitted CSV data.
 * EBATT-058 Sprint 4. Reuses parseCsv() from src/lib/import-export/csv-parser.ts.
 * Extended EBATT-297 Sprint 4: rack fields + review_status with a cross-field gate.
 */
import { z } from "zod";
import { parseCsv } from "@/lib/import-export/csv-parser";
import { CABINET_REVIEW_STATUSES, parseTierDepthPositions } from "./types";
import type { CabinetCategory, CabinetDoorType, CabinetMountingType, CabinetDoorConfig } from "./types";

const CABINET_CATEGORIES: CabinetCategory[] = ["telecom", "substation", "outdoor", "rack_mount"];
const DOOR_TYPES: CabinetDoorType[] = ["single", "double", "front_access"];
const MOUNTING_TYPES: CabinetMountingType[] = ["floor_standing", "wall_mount", "rack_mount"];
const DOOR_CONFIGS: CabinetDoorConfig[] = ["single_front", "double_front", "front_rear", "front_access"];

/** Zod schema for a single CSV row after parsing. */
export const cabinetCsvRowSchema = z.object({
  name: z.string().min(1, "name is required").max(200),
  category: z.enum(CABINET_CATEGORIES as [string, ...string[]], {
    message: `category must be one of: ${CABINET_CATEGORIES.join(", ")}`,
  }) as z.ZodType<CabinetCategory>,
  width_mm: z.coerce.number().int().min(100, "width_mm must be >= 100").max(5000),
  height_mm: z.coerce.number().int().min(100, "height_mm must be >= 100").max(5000),
  depth_mm: z.coerce.number().int().min(100, "depth_mm must be >= 100").max(5000),
  wall_thickness_mm: z.coerce.number().int().min(0).max(50).default(3),
  door_type: z.enum(DOOR_TYPES as [string, ...string[]]).default("single") as z.ZodType<CabinetDoorType>,
  nema_rating: z.string().max(10).optional().default(""),
  description: z.string().max(500).optional().default(""),
  compartments: z.coerce.number().int().min(1).max(20).default(1),
  divider_thickness_mm: z.coerce.number().int().min(0).max(50).default(0),
  ip_rating: z.string().max(10).optional().default(""),
  weight_capacity_per_shelf_kg: z.coerce.number().min(0).optional(),
  max_total_load_kg: z.coerce.number().min(0).optional(),
  mounting_type: z.enum(MOUNTING_TYPES as [string, ...string[]]).default("floor_standing") as z.ZodType<CabinetMountingType>,
  plinth_height_mm: z.coerce.number().int().min(0).max(500).default(0),
  top_vent_height_mm: z.coerce.number().int().min(0).max(500).default(0),
  electronics_height_mm: z.coerce.number().int().min(0).max(500).default(0),
  door_config: z.enum(DOOR_CONFIGS as [string, ...string[]]).default("single_front") as z.ZodType<CabinetDoorConfig>,
  is_open_frame: z.coerce.number().int().min(0).max(1).default(0),
  tier_count: z.coerce.number().int().min(1).max(6).optional(),
  tier_spacing_mm: z.coerce.number().int().min(100).max(1000).optional(),
  tier_depth_positions: z.string().max(50).optional(),
  seismic_rating: z.string().max(50).optional().default(""),
  max_load_per_tier_kg: z.coerce.number().min(0).optional(),
  frame_material: z.string().max(100).optional().default(""),
  frame_weight_kg: z.coerce.number().min(0).optional(),
  review_status: z.enum(CABINET_REVIEW_STATUSES).default("unreviewed"),
}).superRefine((row, ctx) => {
  if (row.is_open_frame === 1) {
    for (const field of ["tier_count", "tier_spacing_mm", "max_load_per_tier_kg"] as const) {
      if (row[field] === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} is required when is_open_frame=1`,
        });
      }
    }
    if (
      row.tier_depth_positions !== undefined &&
      parseTierDepthPositions({
        tier_depth_positions: row.tier_depth_positions,
        tier_count: row.tier_count ?? null,
      }) === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tier_depth_positions"],
        message: "tier_depth_positions must be a JSON array of 1–2s with length === tier_count",
      });
    }
  } else {
    // seismic_rating/frame_material default to "" (never undefined post-parse)
    // and are deliberately absent from this reject list.
    for (const field of ["tier_count", "tier_spacing_mm", "tier_depth_positions", "max_load_per_tier_kg", "frame_weight_kg"] as const) {
      if (row[field] !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} is only valid when is_open_frame=1`,
        });
      }
    }
  }
});

export type CabinetCsvRow = z.infer<typeof cabinetCsvRowSchema>;

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

export interface CsvImportResult {
  valid: CabinetCsvRow[];
  errors: CsvRowError[];
  totalRows: number;
  /** Header row as parsed by parseCsv — lets importCabinets enforce REQUIRED_CABINET_HEADERS. */
  headers: string[];
}

/**
 * Parse and validate a cabinet CSV string.
 * Returns validated rows and per-row errors.
 */
export function parseCabinetCsv(csvText: string): CsvImportResult {
  const { headers, rows } = parseCsv(csvText);
  const valid: CabinetCsvRow[] = [];
  const errors: CsvRowError[] = [];

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    // Convert empty strings to undefined so Zod defaults apply
    const cleaned: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(raw)) {
      cleaned[key] = value === "" ? undefined : value;
    }

    const result = cabinetCsvRowSchema.safeParse(cleaned);
    if (result.success) {
      valid.push(result.data);
    } else {
      for (const issue of result.error.issues) {
        errors.push({
          row: i + 1,
          field: issue.path.join(".") || "unknown",
          message: issue.message,
        });
      }
    }
  }

  return { valid, errors, totalRows: rows.length, headers };
}
