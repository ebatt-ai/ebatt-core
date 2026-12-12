/**
 * power_components CSV row parsing (EBATT-580 Sprint 2, DSC-P1-S2): the one
 * cell → schema-input rule for the admin import AND the seed generator (moved
 * from scripts/generate-power-components-seed.ts so they cannot drift). Every
 * row passes componentCreateSchema or is reported by row, id and field.
 * Relative imports only: the generator loads this module under tsx (no `@/`).
 * #1342: a formula-leading cell is neutralised on export (`'` prefix) and
 * restored here. #1342 adds no write-time rejection (only trip_characteristic
 * keeps EBATT-625's NO_FORMULA_LEAD guard).
 */
import { parseCsv } from "../import-export/csv-parser";
import { componentCreateSchema, type ComponentCreate } from "./schemas";
import { COMPONENT_CSV_COLUMNS } from "./types";

/** row 0 = the file (headers / row limit); otherwise the 1-based data row. */
export interface ComponentCsvRowError {
  row: number;
  id: string | null;
  field: string;
  message: string;
}

export interface ComponentCsvParseResult {
  valid: { row: number; component: ComponentCreate }[];
  errors: ComponentCsvRowError[];
  totalRows: number;
  /** Non-null when the header is not exactly COMPONENT_CSV_COLUMNS (D4); nothing else is then validated. */
  headerError: string | null;
}

const NUMERIC_COLUMNS = new Set<string>([
  "u_height", "slot_width_units", "height_mm", "width_mm", "depth_mm", "weight", "heat_load_w",
  "voltage_dc", "current_a", "power_w", "input_phase", "efficiency_pct", "module_slots", "indicative_price",
  "breaking_capacity_ka", "poles", // EBATT-625 (0084)
]);

/** #1342: a spreadsheet evaluates a cell opening with =, +, -, @, TAB or CR as a formula. `'*` also
 *  matches a value that already opens with apostrophes before a trigger, so it round-trips. */
export const FORMULA_TRIGGER = /^'*[=+\-@\t\r]/;
/** What neutraliseFormulaCell produced: one or more apostrophes, then a trigger. */
export const NEUTRALISED_FORMULA = /^'+[=+\-@\t\r]/;

/** Export: prefix one `'` (the spreadsheet text-cell marker) when the text could start a formula. */
export function neutraliseFormulaCell(text: string): string {
  return FORMULA_TRIGGER.test(text) ? `'${text}` : text;
}

/** Import: the exact inverse of neutraliseFormulaCell — strips ONE leading `'` before a trigger. */
export function restoreFormulaCell(text: string): string {
  return NEUTRALISED_FORMULA.test(text) ? text.slice(1) : text;
}

/** CSV cell text → schema input. "" → null; malformed text passes through so
 *  Zod names it (NaN / "maybe" / non-JSON series are rejected, never coerced). */
export function csvRecordToInput(rec: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(rec)) {
    const v = restoreFormulaCell(raw.trim());
    if (v === "") out[key] = null;
    else if (NUMERIC_COLUMNS.has(key)) out[key] = Number(v);
    else if (key === "is_full_depth") out[key] = v === "true" || v === "1" ? true : v === "false" || v === "0" ? false : v;
    else if (key === "accepts_module_series") {
      try {
        out[key] = JSON.parse(v);
      } catch {
        // Not JSON: pass the raw text on so Zod rejects it with a named issue.
        out[key] = v;
      }
    } else out[key] = v;
  }
  return out;
}

const CSV_COLUMN_SET: ReadonlySet<string> = new Set(COMPONENT_CSV_COLUMNS);

/** Spec D4: exactly COMPONENT_CSV_COLUMNS, any order, each once. */
export function componentCsvHeaderError(headers: readonly string[]): string | null {
  const missing = COMPONENT_CSV_COLUMNS.filter((c) => !headers.includes(c));
  const unknown = headers.filter((h) => !CSV_COLUMN_SET.has(h));
  const repeated = headers.filter((h, i) => headers.indexOf(h) !== i);
  const problems = [
    missing.length > 0 ? `missing: ${missing.join(", ")}` : "",
    unknown.length > 0 ? `unknown: ${unknown.join(", ")}` : "",
    repeated.length > 0 ? `repeated: ${repeated.join(", ")}` : "",
  ].filter((p) => p !== "");
  return problems.length > 0 ? `Header must be the ${COMPONENT_CSV_COLUMNS.length} power_components CSV columns (${problems.join("; ")})` : null;
}

/** Per-row errors are collected (the batch never aborts); a repeated id is an error on its later rows. */
export function parseComponentCsv(csvText: string): ComponentCsvParseResult {
  const { headers, rows } = parseCsv(csvText);
  const headerError = componentCsvHeaderError(headers);
  const result: ComponentCsvParseResult = { valid: [], errors: [], totalRows: rows.length, headerError };
  if (headerError !== null) return result;
  const seen = new Set<string>();
  rows.forEach((rec, i) => {
    const row = i + 1;
    const id = rec.id?.trim() || null;
    const parsed = componentCreateSchema.safeParse(csvRecordToInput(rec));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        result.errors.push({ row, id, field: issue.path.join(".") || "row", message: issue.message });
      }
    } else if (seen.has(parsed.data.id)) {
      result.errors.push({ row, id, field: "id", message: "duplicate id in this file" });
    } else {
      seen.add(parsed.data.id);
      result.valid.push({ row, component: parsed.data });
    }
  });
  return result;
}
