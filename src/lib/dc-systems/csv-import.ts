/**
 * Operator-custodian dc_systems CSV parsing (EBATT-717 Sprint 4, spec §5;
 * replaces the EBATT-304 dual-format parser). One name-keyed format only: the
 * export's own column vocabulary plus the `system_code` the import matches rows
 * on, which is required and must be unique within the file. A file without that
 * column — including the retired ethos 18-column positional format (D5) — is
 * refused before any write: there is no id-based or positional semantics left
 * to import (the import diffs on the code; nothing is deleted). Client-safe
 * plain plumbing, no `server-only` (cabinets/csv-import.ts precedent). Sole
 * runtime caller: importDcSystems (EBATT-717 Sprint 4), which diffs the parsed
 * rows against the custodian state. Ordering note: the empty-string→undefined
 * cleanup MUST precede safeParse — z.coerce.number() turns "" into 0, which
 * would silently pass the min-0 battery-dimension bounds for a genuinely
 * missing cell (plan D6). A parsed row's review_status is validated, then
 * forced to 'unreviewed' and counted when the file said otherwise (EBATT-704:
 * OD-36/DV-7 — an import never sets a review status).
 */
import { z } from "zod";
import { parseCsv } from "@/lib/import-export/csv-parser";
import { DC_SYSTEM_REVIEW_STATUSES, parseOriginLatLng } from "./types";
import type { DcSystemReviewStatus } from "./types";
import { DC_SUPPORTED_CURRENCIES, dataVintageSchema } from "./schemas";
import {
  missingRatingBasisFields,
  RATING_BASIS_FIELDS,
  ratingBasisCsvFields,
} from "./rating-basis";
import type { CustodianRow } from "./custodian-diff";

/** Native column order transcribed from docs/dc-systems/systems.csv line 1
 *  (id first, origin_lat_lng LAST — NOT the DcSystemRow field order) plus the
 *  two optional FR-402 gate columns. `id` is accepted and ignored (spec §4.3;
 *  §6: imports let SQLite assign ids — z.object strips unknown keys).
 *  Detection is name-based (headers CONTAINS "battery_voltage"), so native
 *  column order never matters at parse time; this constant is contract
 *  documentation and a test anchor. */
export const DC_SYSTEM_NATIVE_HEADERS: readonly string[] = [
  "id", "battery_voltage", "charger_amps", "battery_capacity_amp_hours",
  "charger_enclosure_height_mm", "charger_enclosure_width_mm",
  "charger_enclosure_depth_mm", "charger_enclosure_description",
  "battery_enclosure_height_mm", "battery_enclosure_width_mm",
  "battery_enclosure_depth_mm", "battery_enclosure_description",
  "charger_input_supply", "charger_input_mcb_poles_count",
  "charger_input_mcb_poles_rating", "vendor_description", "country_of_origin",
  "total_price", "currency_type", "origin_lat_lng",
  "review_status", "data_vintage",
];

/** The code the custodian import matches rows on (EBATT-717); also the publisher SKU pattern. */
export const DC_SYSTEM_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const NO_SYSTEM_CODE_MESSAGE =
  "no system_code column: the import matches rows on system_code. Export the custodian catalogue " +
  "first (GET /api/v1/dc-systems/export), edit that file and import it";

/** A parsed custodian CSV row: the validated 21 columns plus the code the
 *  import diffs on. Sprint 4 makes the shape the diff's own CustodianRow type,
 *  which is inferred from custodianCsvRowObject below. */
export type DcSystemCsvRow = CustodianRow;

/** §4.3 bounds from the §2.1 catalog audit; z.coerce.number() throughout
 *  (CSV values arrive as strings). Charger enclosure dims min 1; battery
 *  enclosure dims min 0 (the catalog's 207 zero-dim battery rows, §2.1).
 *  Exported as an object so publisher-rows.ts can derive from it (EBATT-671);
 *  `custodianCsvRowObject` below extends it with the code the import matches on.
 *  The three OD-39 basis columns come from `ratingBasisCsvFields` (EBATT-725) so
 *  the custodian and publisher vocabularies stay one. */
export const dcSystemCsvRowObject = z.object({
    battery_voltage: z.coerce.number().int().min(1).max(1_000),
    charger_amps: z.coerce.number().int().min(1).max(100_000),
    battery_capacity_amp_hours: z.coerce.number().int().min(1).max(1_000_000),
    charger_enclosure_height_mm: z.coerce.number().int().min(1).max(100_000),
    charger_enclosure_width_mm: z.coerce.number().int().min(1).max(100_000),
    charger_enclosure_depth_mm: z.coerce.number().int().min(1).max(100_000),
    charger_enclosure_description: z.string().max(128),
    battery_enclosure_height_mm: z.coerce.number().int().min(0).max(100_000),
    battery_enclosure_width_mm: z.coerce.number().int().min(0).max(100_000),
    battery_enclosure_depth_mm: z.coerce.number().int().min(0).max(100_000),
    battery_enclosure_description: z.string().max(128),
    charger_input_supply: z.coerce.number().int().min(1).max(3),
    charger_input_mcb_poles_count: z.coerce.number().int().min(1).max(4),
    charger_input_mcb_poles_rating: z.coerce.number().int().min(1).max(1_000),
    vendor_description: z.string().max(256),
    country_of_origin: z.string().max(128),
    origin_lat_lng: z.string().max(40).refine((v) => parseOriginLatLng(v) !== null, {
      message: 'origin_lat_lng must be a "lat, lng" decimal pair',
    }),
    total_price: z.coerce.number().positive().max(100_000_000),
    // §2.4 invariant: extend DC_SUPPORTED_CURRENCIES together with
    // INDICATIVE_USD_PER_UNIT (tables.ts) — never one without the other.
    currency_type: z.enum(DC_SUPPORTED_CURRENCIES),
    review_status: z
      .enum(DC_SYSTEM_REVIEW_STATUSES as [DcSystemReviewStatus, ...DcSystemReviewStatus[]])
      .default("unreviewed"),
    data_vintage: dataVintageSchema,
    ...ratingBasisCsvFields,
});

/** The one format the import accepts (S11): the validated columns plus the code
 *  the diff matches on. `dcSystemCsvRowObject` itself stays unedited because
 *  publisher-rows.ts and sprint 3's suite derive from it (V24/A4).
 *  The export carries no annotation because its output is `CustodianRow`
 *  (`DcSystemCsvRow`) by construction (`custodian-diff.ts:13` infers it from the
 *  same object); the zod-3-only three-argument `ZodType` annotation was removed
 *  for zod 4 (EBATT-744). */
const custodianCsvRowObject = dcSystemCsvRowObject.extend({
  system_code: z.string().regex(DC_SYSTEM_CODE_PATTERN),
});

export const dcSystemCsvRowSchema = custodianCsvRowObject;

/** Parse outcome. `format: "unknown"` occurs ONLY together with a file-level
 *  error entry ({ row: 0, field: "file" }) and zero valid rows — empty file,
 *  duplicate header texts, a missing system_code column, or a missing
 *  battery_voltage column. totalRows counts the data rows parseCsv saw,
 *  whether or not any were processed. */
export interface DcSystemCsvParseResult {
  valid: DcSystemCsvRow[];
  errors: { row: number; field: string; message: string }[];
  totalRows: number;
  format: "native" | "unknown";
  /** Rows whose file cell said something other than 'unreviewed'. The import never
   *  writes the cell (OD-36, DV-7): it is validated, forced to 'unreviewed', and counted. */
  ignoredReviewStatus: number;
}

function fileLevelError(message: string, totalRows: number): DcSystemCsvParseResult {
  return {
    valid: [],
    errors: [{ row: 0, field: "file", message }],
    totalRows,
    format: "unknown",
    ignoredReviewStatus: 0,
  };
}

/** Parse + validate the custodian CSV. Duplicate header texts are rejected
 *  first (plan D3 — parseCsv key collisions would silently mis-map name-keyed
 *  lookups), then a missing system_code column, then a missing
 *  battery_voltage column; each is one file-level error and zero valid rows. */
export function parseDcSystemCsv(
  csvText: string,
  options: { defaultDataVintage?: string },
): DcSystemCsvParseResult {
  const { headers, rows } = parseCsv(csvText);
  if (headers.length === 0) return fileLevelError("empty CSV: no header row", 0);
  const seen = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) {
      return fileLevelError(`duplicate header "${header}": columns would mis-map`, rows.length);
    }
    seen.add(header);
  }
  if (!headers.includes("system_code")) {
    return fileLevelError(NO_SYSTEM_CODE_MESSAGE, rows.length);
  }
  if (!headers.includes("battery_voltage")) {
    return fileLevelError("unrecognized format: no battery_voltage header", rows.length);
  }

  const valid: DcSystemCsvRow[] = [];
  const errors: DcSystemCsvParseResult["errors"] = [];
  const codes = new Map<string, number>();
  let ignoredReviewStatus = 0;
  for (let i = 0; i < rows.length; i++) {
    const record = rows[i];
    // ""→undefined BEFORE safeParse (plan D6): z.coerce turns "" into 0.
    const cleaned: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(record)) {
      cleaned[key] = value === "" ? undefined : value;
    }
    if (cleaned.data_vintage === undefined) {
      cleaned.data_vintage = options.defaultDataVintage; // plan D5: per-call
    }
    const result = dcSystemCsvRowSchema.safeParse(cleaned);
    if (result.success) {
      // OD-39: a basis is stated whole or not at all; a partial one could never be compared.
      const missingBasis = missingRatingBasisFields(result.data);
      if (missingBasis.length > 0 && missingBasis.length < RATING_BASIS_FIELDS.length) {
        errors.push({
          row: i + 1,
          field: missingBasis.join(","),
          message: `state all three rating-basis columns or none: missing ${missingBasis.join(", ")}`,
        });
        continue;
      }
      // OD-36 / DV-7 (EBATT-704): the import never sets a review status. The cell is
      // validated above (so `maybe` stays a row error), then ignored and counted.
      if (result.data.review_status !== "unreviewed") ignoredReviewStatus += 1;
      // The code is the diff key, so a duplicate is a row error and the file is refused whole.
      const firstRow = codes.get(result.data.system_code);
      if (firstRow !== undefined) {
        errors.push({
          row: i + 1,
          field: "system_code",
          message: `duplicate system_code (first on row ${firstRow})`,
        });
        continue;
      }
      codes.set(result.data.system_code, i + 1);
      valid.push({ ...result.data, review_status: "unreviewed" });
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
  return { valid, errors, totalRows: rows.length, format: "native", ignoredReviewStatus };
}
