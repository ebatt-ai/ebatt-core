/**
 * Publisher DC system row contract (EBATT-671 Sprint 2, spec §4.3): the Zod
 * shape a publishing org may upload, the CSV range parser and the single-row
 * form parser. Derived from the custodian CSV object (csv-import.ts) so the
 * two vocabularies cannot drift; review_status and data_vintage are stripped
 * because ebatt sets both (per upload / per row policy). Client-safe, no
 * `server-only` (MT_C1_S3's form reuses the schema). The empty-string and
 * null → undefined cleanup MUST precede safeParse (csv-import.ts ordering
 * rule): z.coerce.number() turns "" into 0.
 */
import { z } from "zod";
import { NO_FORMULA_LEAD } from "@/lib/components/schemas";
import { parseCsv } from "@/lib/import-export/csv-parser";
import { dcSystemCsvRowObject } from "./csv-import";

/** Upper bound per upload; bounds the D1 batch (spec §7). */
export const PUBLISHER_UPLOAD_MAX_ROWS = 500;
const SYSTEM_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ISO_ALPHA2_PATTERN = /^[A-Z]{2}$/;
const OPTIONAL_TEXT_MAX = 128;
const MARKET_COUNTRIES_MAX = 512;
const WEIGHT_KG_MAX = 100_000;
const HEAT_OUTPUT_W_MAX = 1_000_000;
/** Set per upload or by ebatt, never per row (spec §2). */
const FORBIDDEN_COLUMNS = ["data_vintage", "review_status"] as const;
const REQUIRED_HEADERS = ["system_code", "battery_voltage"] as const;
const FORMULA_LEAD_MESSAGE =
  "must not start with =, +, -, @, tab or CR: a spreadsheet would read it as a formula";

/** A free-text field: length-bounded and never formula-leading (A5). */
const safeText = (max: number) =>
  z.string().max(max).regex(NO_FORMULA_LEAD, FORMULA_LEAD_MESSAGE);

/** "AU; nz" → ["AU","NZ"] (upper-cased, de-duplicated, sorted). */
const marketCountriesSchema = z
  .string()
  .max(MARKET_COUNTRIES_MAX)
  .transform((v) => [
    ...new Set(v.split(";").map((c) => c.trim().toUpperCase()).filter((c) => c !== "")),
  ].sort())
  .refine((codes) => codes.every((c) => ISO_ALPHA2_PATTERN.test(c)), {
    message: "market_countries must be ISO 3166-1 alpha-2 codes separated by ';'",
  });

export const publisherDcSystemRowSchema = dcSystemCsvRowObject
  .omit({ review_status: true, data_vintage: true })
  .extend({
    system_code: z.string().regex(SYSTEM_CODE_PATTERN),
    // A5 formula guard on every free-text field a publisher can set.
    charger_enclosure_description: safeText(128),
    battery_enclosure_description: safeText(128),
    vendor_description: safeText(256),
    country_of_origin: safeText(128),
    battery_chemistry: safeText(OPTIONAL_TEXT_MAX).optional(),
    battery_model: safeText(OPTIONAL_TEXT_MAX).optional(),
    charger_model: safeText(OPTIONAL_TEXT_MAX).optional(),
    weight_kg: z.coerce.number().positive().max(WEIGHT_KG_MAX).optional(),
    heat_output_w: z.coerce.number().positive().max(HEAT_OUTPUT_W_MAX).optional(),
    market_countries: marketCountriesSchema.optional(),
  });
export type PublisherDcSystemRow = z.infer<typeof publisherDcSystemRowSchema>;

/** The ordered field list the diff compares (schema order, no Object.keys). */
export const PUBLISHER_ROW_FIELDS: readonly (keyof PublisherDcSystemRow)[] =
  publisherDcSystemRowSchema.keyof().options;

export interface PublisherRowParseResult {
  rows: PublisherDcSystemRow[];
  /** row is 1-based; row 0 = file-level. */
  errors: { row: number; field: string; message: string }[];
  totalRows: number;
}

/** One storage rule for market_countries, shared with the diff and Sprint 3's
 *  write: NULL when absent or empty, JSON text otherwise (spec §4.3 drift 2). */
export function marketCountriesToDb(codes: readonly string[] | undefined): string | null {
  if (codes === undefined || codes.length === 0) return null;
  return JSON.stringify(codes);
}

function fileError(message: string, totalRows: number): PublisherRowParseResult {
  return { rows: [], errors: [{ row: 0, field: "file", message }], totalRows };
}

function forbiddenColumnMessage(column: string): string {
  const reason = column === "data_vintage" ? "data_vintage is set per upload" : "review_status is set by ebatt";
  return `column "${column}" is not allowed: ${reason}`;
}

/** Clean "" and null → undefined, validate, then refuse a duplicate system_code. */
function validateRecords(
  records: readonly Record<string, unknown>[],
): Pick<PublisherRowParseResult, "rows" | "errors"> {
  const rows: PublisherDcSystemRow[] = [];
  const errors: PublisherRowParseResult["errors"] = [];
  const firstRowByCode = new Map<string, number>();
  for (let i = 0; i < records.length; i++) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(records[i])) {
      cleaned[key] = value === "" || value === null ? undefined : value;
    }
    const result = publisherDcSystemRowSchema.safeParse(cleaned);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push({ row: i + 1, field: issue.path.join(".") || "unknown", message: issue.message });
      }
      continue;
    }
    const firstRow = firstRowByCode.get(result.data.system_code);
    if (firstRow !== undefined) {
      errors.push({
        row: i + 1,
        field: "system_code",
        message: `duplicate system_code "${result.data.system_code}" (first on row ${firstRow})`,
      });
      continue;
    }
    firstRowByCode.set(result.data.system_code, i + 1);
    rows.push(result.data);
  }
  return { rows, errors };
}

/** File-level CSV checks; null when the file may proceed to row validation. */
function checkCsvHeaders(
  headers: readonly string[],
  totalRows: number,
): PublisherRowParseResult | null {
  if (headers.length === 0) return fileError("empty CSV: no header row", totalRows);
  const seen = new Set<string>();
  for (const header of headers) {
    if (seen.has(header)) return fileError(`duplicate header "${header}": columns would mis-map`, totalRows);
    seen.add(header);
  }
  for (const required of REQUIRED_HEADERS) {
    if (!seen.has(required)) return fileError(`missing required column "${required}"`, totalRows);
  }
  for (const forbidden of FORBIDDEN_COLUMNS) {
    if (seen.has(forbidden)) return fileError(forbiddenColumnMessage(forbidden), totalRows);
  }
  return null;
}

/** CSV range upload: native, name-keyed headers only (no ethos-18), must
 *  include system_code and battery_voltage, no duplicate headers, none of
 *  FORBIDDEN_COLUMNS, ≤ PUBLISHER_UPLOAD_MAX_ROWS rows, unique system_code. */
export function parsePublisherDcSystemCsv(csvText: string): PublisherRowParseResult {
  const { headers, rows } = parseCsv(csvText);
  const headerError = checkCsvHeaders(headers, rows.length);
  if (headerError !== null) return headerError;
  if (rows.length > PUBLISHER_UPLOAD_MAX_ROWS) {
    return fileError(
      `too many rows: ${rows.length} (PUBLISHER_UPLOAD_MAX_ROWS is ${PUBLISHER_UPLOAD_MAX_ROWS})`,
      rows.length,
    );
  }
  return { ...validateRecords(rows), totalRows: rows.length };
}

/** Single-row form post: `row` must be a plain object of the same snake_case
 *  fields (strings or numbers). Name-keyed, never positional. */
export function parsePublisherDcSystemRow(row: unknown): PublisherRowParseResult {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return fileError("row must be an object of snake_case fields", 1);
  }
  const record = row as Record<string, unknown>;
  for (const forbidden of FORBIDDEN_COLUMNS) {
    if (forbidden in record) return fileError(forbiddenColumnMessage(forbidden), 1);
  }
  const errors: PublisherRowParseResult["errors"] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value !== null && typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) {
      errors.push({ row: 1, field: key, message: "must be a string or a number" });
    }
  }
  if (errors.length > 0) return { rows: [], errors, totalRows: 1 };
  return { ...validateRecords([record]), totalRows: 1 };
}
