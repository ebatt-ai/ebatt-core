/**
 * Cabinet CSV import/export library (EBATT-295 Sprint 2).
 * Mirrors the battery import/export pipeline (EBATT-022) but built on the
 * existing EBATT-058 cabinet validator (cabinetCsvRowSchema / parseCabinetCsv).
 * Dormant until Sprint 4 wires it into the admin import/export routes.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { CabinetRow } from "./types";
import { parseCabinetCsv, type CsvRowError } from "./csv-import";
import { upsertCabinetByName } from "./queries";

/** Minimum headers a cabinet CSV must carry (all other columns Zod-default). */
export const REQUIRED_CABINET_HEADERS = [
  "name", "category", "width_mm", "height_mm", "depth_mm",
] as const;

/**
 * Export column order: `id` first (reference only — import strips it via the
 * non-strict cabinetCsvRowSchema), then the 28 cabinetCsvRowSchema fields in
 * schema order. This order is the round-trip invariant (Sprint 3 test 8).
 */
export const CABINET_EXPORT_HEADERS = [
  "id", "name", "category", "width_mm", "height_mm", "depth_mm",
  "wall_thickness_mm", "door_type", "nema_rating", "description",
  "compartments", "divider_thickness_mm", "ip_rating",
  "weight_capacity_per_shelf_kg", "max_total_load_kg", "mounting_type",
  "plinth_height_mm", "top_vent_height_mm", "electronics_height_mm",
  "door_config",
  "is_open_frame", "tier_count", "tier_spacing_mm", "tier_depth_positions",
  "seismic_rating", "max_load_per_tier_kg", "frame_material", "frame_weight_kg",
  "review_status",
] as const;

export interface CabinetImportResult {
  type: "cabinets";
  totalRows: number;
  imported: number;
  updated: number;
  skipped: number;
  errors: CsvRowError[];
  /** Written rows whose review_status cell held a value other than 'unreviewed'. The import never
   *  writes review_status (OD-36, DV-7): the value is accepted, ignored, and counted here. */
  ignoredReviewStatus: number;
}

/**
 * Parse + validate + upsert a cabinet CSV. Enforces REQUIRED_CABINET_HEADERS
 * first (missing → early return, nothing written). Per-row errors are
 * collected; the batch never aborts on the first error (mirrors
 * importBatteryRows, import-engine.ts L53-57).
 */
export async function importCabinets(
  db: D1Database,
  csvText: string,
): Promise<CabinetImportResult> {
  const { valid, errors, totalRows, headers } = parseCabinetCsv(csvText);

  const missing = REQUIRED_CABINET_HEADERS.filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    return {
      type: "cabinets", totalRows, imported: 0, updated: 0, skipped: totalRows,
      errors: [{ row: 0, field: "headers", message: `Missing required headers: ${missing.join(", ")}` }],
      ignoredReviewStatus: 0,
    };
  }

  let imported = 0;
  let updated = 0;
  let ignoredReviewStatus = 0;
  const upsertErrors: CsvRowError[] = [...errors];
  for (let i = 0; i < valid.length; i++) {
    try {
      const result = await upsertCabinetByName(db, valid[i]);
      if (result.created) imported++;
      else updated++;
      if (valid[i].review_status !== "unreviewed") ignoredReviewStatus += 1;
    } catch (err) {
      upsertErrors.push({
        row: i + 1,
        field: "db",
        message: err instanceof Error ? err.message : "Unknown database error",
      });
    }
  }

  return {
    type: "cabinets", totalRows, imported, updated,
    skipped: totalRows - imported - updated, errors: upsertErrors, ignoredReviewStatus,
  };
}

/**
 * RFC-4180 field escaping: quote-wrap when the stringified value contains a
 * comma, double-quote, or newline, doubling `"` → `""`. null/undefined → "".
 * Module-private mirror of the battery export route's escapeCsvField
 * (batteries/export/route.ts L47-54).
 */
function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize cabinet rows to CSV in CABINET_EXPORT_HEADERS order. The header
 * order is what makes export → edit → import round-trip safe (Sprint 3 test 8).
 */
export function cabinetsToCsv(rows: CabinetRow[]): string {
  const headerLine = CABINET_EXPORT_HEADERS.join(",");
  const lines = rows.map((row) =>
    CABINET_EXPORT_HEADERS.map((header) => escapeCsvField(row[header])).join(","),
  );
  return [headerLine, ...lines].join("\n");
}
