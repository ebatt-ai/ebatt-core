/**
 * power_components CSV import/export (EBATT-580 Sprint 4; cabinets
 * import-export.ts precedent). Import: parse (csv-import.ts) → per-row write
 * scope (canWriteComponent, EBATT-570 D5) → upsertComponent; the batch never
 * aborts on a row error. Export: the caller's writable rows (spec D3) in the
 * canonical form of spec §2.3, so export → import → export is byte-equal.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { neutraliseFormulaCell, parseComponentCsv, type ComponentCsvRowError } from "./csv-import";
import { canWriteComponent, listComponents, upsertComponent, type ComponentListFilter } from "./queries";
import { COMPONENT_CSV_COLUMNS, type PowerComponentInput } from "./types";

/** Spec D5 / §7: ≤ 3 D1 queries per row (+2 per new manufacturer) keeps one import well inside a single invocation. */
export const MAX_IMPORT_ROWS = 200;

/** Shape read by CsvImportExportButtons (imported/updated/totalRows/errors). */
export interface ComponentImportResult {
  type: "components";
  totalRows: number;
  imported: number;
  updated: number;
  skipped: number;
  errors: ComponentCsvRowError[];
  /** Written rows whose review_status cell held a value other than 'unreviewed'. The import never
   *  writes review_status (OD-36, DV-7): the value is accepted, ignored, and counted here. */
  ignoredReviewStatus: number;
}

/** Parse, scope-check and upsert each row; a file-level error (row 0) writes nothing. */
export async function importComponents(db: D1Database, callerTenantId: string, csvText: string): Promise<ComponentImportResult> {
  const { valid, errors, totalRows, headerError } = parseComponentCsv(csvText);
  const fileError = headerError
    ?? (totalRows > MAX_IMPORT_ROWS ? `${totalRows} rows exceeds the ${MAX_IMPORT_ROWS}-row import limit; split the file` : null);
  if (fileError !== null) {
    const field = headerError !== null ? "headers" : "rows";
    return { type: "components", totalRows, imported: 0, updated: 0, skipped: totalRows, errors: [{ row: 0, id: null, field, message: fileError }], ignoredReviewStatus: 0 };
  }
  let imported = 0;
  let updated = 0;
  let ignoredReviewStatus = 0;
  const all: ComponentCsvRowError[] = [...errors];
  for (const { row, component } of valid) {
    const id = component.id;
    if (!canWriteComponent(component.tenant_id, callerTenantId)) {
      all.push({ row, id, field: "tenant_id", message: "outside your tenant's write scope" });
      continue;
    }
    try {
      const outcome = await upsertComponent(db, component);
      if (outcome === "created") imported += 1;
      else if (outcome === "updated") updated += 1;
      else { all.push({ row, id, field: "id", message: "id is already used by a row in another catalogue scope" }); continue; }
      if (component.review_status !== "unreviewed") ignoredReviewStatus += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown database error";
      all.push({
        row, id, field: "db",
        message: message.includes("UNIQUE constraint failed") ? "manufacturer + model_number is already used by another row in this scope" : message,
      });
    }
  }
  all.sort((a, b) => a.row - b.row); // stable: per-row order preserved
  return { type: "components", totalRows, imported, updated, skipped: totalRows - imported - updated, errors: all, ignoredReviewStatus };
}

const CSV_SPECIAL = /[",\r\n]/;

/** One canonical cell (spec §2.3). A string cell that could start a spreadsheet formula gets a
 *  leading `'` (#1342); csvRecordToInput strips it, so the round trip stays byte-equal. */
function csvCell(c: PowerComponentInput, column: (typeof COMPONENT_CSV_COLUMNS)[number]): string {
  const value = column === "manufacturer" ? c.manufacturer_name : c[column];
  if (value === null || value === undefined) return ""; // EBATT-625: an omitted rating exports as ""
  const text = Array.isArray(value) ? JSON.stringify(value)
    : typeof value === "string" ? neutraliseFormulaCell(value) : String(value);
  return CSV_SPECIAL.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Header + one LF-terminated line per row, in the order given. */
export function componentsToCsv(components: readonly PowerComponentInput[]): string {
  const lines = components.map((c) => COMPONENT_CSV_COLUMNS.map((col) => csvCell(c, col)).join(","));
  return `${[COMPONENT_CSV_COLUMNS.join(","), ...lines].join("\n")}\n`;
}

/** Spec D3: visible rows the caller may write, in listComponents order (type, id). */
export async function exportComponentsCsv(db: D1Database, callerTenantId: string, filter: ComponentListFilter): Promise<string> {
  const rows = await listComponents(db, callerTenantId, filter);
  return componentsToCsv(rows.filter((c) => canWriteComponent(c.tenant_id, callerTenantId)));
}
