/**
 * EBATT-940 Sprint 3 (SPEC §4.4): parse the operator's outside-repo lithium-module CSV and render
 * the exact statements the shipped writer (`lithiumModuleWriteSql`) would run. Pure: no I/O, no
 * console output, no credential. The CLI owns the wrangler calls and the reports; this module is the
 * contract the test and the Sprint 4 probe exercise. A blank or `N/A` cell means "not printed".
 */
import { ZodError } from "zod";
import { parseCsv } from "../../src/lib/import-export/csv-parser";
import { LITHIUM_MODULE_COLUMNS, validateLithiumModuleWrite, type BatteryModuleTableRow, type LithiumModuleFill, type LithiumModuleWrite } from "../../src/lib/batteries/lithium-module-schemas";
import { lithiumModuleWriteSql } from "../../src/lib/batteries/lithium-module-writer";
import { sqlLit } from "./probe-sql";

export interface LithiumImportProduct { manufacturer: string; modelName: string; fill: LithiumModuleFill; tables: readonly BatteryModuleTableRow[]; }
export interface ResolvedBattery { id: number; chemistry: string; }
export class LithiumImportError extends Error {}

/** The 28 CSV columns of SPEC §4.4, lower-case: `parseCsv` lower-cases the file's header. */
export const LITHIUM_IMPORT_HEADERS = ["record_type", "manufacturer", "model_name", "kind", "end_voltage_v", "duration_minutes", "value", "temperature_c", "life_basis", ...LITHIUM_MODULE_COLUMNS] as const;
const TABLE_HEADERS = ["kind", "end_voltage_v", "duration_minutes", "value", "temperature_c", "life_basis"] as const;
const NUMERIC_TABLE_HEADERS = ["value", "end_voltage_v", "duration_minutes", "temperature_c"] as const;

type Row = Record<string, string | undefined>;
interface Group { manufacturer: string; modelName: string; fill?: LithiumModuleFill; tables: BatteryModuleTableRow[]; }

const missing = (value: string | undefined): boolean => value === undefined || value.trim() === "" || value.trim().toUpperCase() === "N/A";
const messageOf = (error: unknown): string => error instanceof ZodError
  ? error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")
  : error instanceof Error ? error.message : String(error);
const label = (group: { manufacturer: string; modelName: string }): string => `${group.manufacturer} / ${group.modelName}`;

function textCell(row: Row, header: string, where: string): string {
  if (missing(row[header])) throw new LithiumImportError(`${where}: ${header} is required`);
  return (row[header] as string).trim();
}

function numberCell(row: Row, header: string, where: string): number | null {
  if (missing(row[header])) return null;
  const value = Number(row[header]);
  if (!Number.isFinite(value)) throw new LithiumImportError(`${where}: ${header} is not a number: "${row[header]}"`);
  return value;
}

function identityOf(row: Row, where: string): { recordType: "module" | "table"; manufacturer: string; modelName: string } {
  const recordType = (row.record_type ?? "").trim().toLowerCase();
  if (recordType !== "module" && recordType !== "table") throw new LithiumImportError(`${where}: record_type must be module or table, got "${row.record_type ?? ""}"`);
  return { recordType, manufacturer: textCell(row, "manufacturer", where), modelName: textCell(row, "model_name", where) };
}

function moduleRow(group: Group, row: Row, where: string): void {
  const offending = TABLE_HEADERS.filter((header) => !missing(row[header]));
  if (offending.length > 0) throw new LithiumImportError(`${where}: module row sets table column(s): ${offending.join(", ")}`);
  if (group.fill !== undefined) throw new LithiumImportError(`${where}: second module row for ${label(group)}`);
  const fill = {} as LithiumModuleFill;
  for (const column of LITHIUM_MODULE_COLUMNS) fill[column] = numberCell(row, column, where);
  group.fill = fill;
}

/** A `table` row: a printed `N/A` numeric cell skips the row; a missing kind/life basis is an error. */
function tableRow(group: Group, row: Row, where: string): void {
  const offending = LITHIUM_MODULE_COLUMNS.filter((header) => !missing(row[header]));
  if (offending.length > 0) throw new LithiumImportError(`${where}: table row sets fill column(s): ${offending.join(", ")}`);
  const kind = textCell(row, "kind", where) as BatteryModuleTableRow["kind"];
  const life_basis = textCell(row, "life_basis", where) as BatteryModuleTableRow["life_basis"];
  if (NUMERIC_TABLE_HEADERS.some((header) => missing(row[header]))) return;
  group.tables.push({ kind, life_basis, end_voltage_v: numberCell(row, "end_voltage_v", where) as number,
    duration_minutes: numberCell(row, "duration_minutes", where) as number, value: numberCell(row, "value", where) as number,
    temperature_c: numberCell(row, "temperature_c", where) as number });
}

/** Walk the rows into product groups; every row error is collected so one run reports them all. */
function collectGroups(rows: readonly Record<string, string>[]): { groups: Map<string, Group>; errors: string[] } {
  const groups = new Map<string, Group>(), errors: string[] = [];
  rows.forEach((raw, index) => {
    const row = raw as Row, where = `row ${index + 2}`;
    try {
      const { recordType, manufacturer, modelName } = identityOf(row, where);
      const key = productKey(manufacturer, modelName), group = groups.get(key) ?? { manufacturer, modelName, tables: [] };
      groups.set(key, group);
      if (recordType === "module") moduleRow(group, row, where); else tableRow(group, row, where);
    } catch (error) {
      errors.push(messageOf(error));
    }
  });
  return { groups, errors };
}

function productOf(group: Group): LithiumImportProduct {
  if (group.fill === undefined) throw new LithiumImportError(`${label(group)}: no module row`);
  try {
    const valid = validateLithiumModuleWrite({ batteryId: 1, fill: group.fill, tables: group.tables });
    return { manufacturer: group.manufacturer, modelName: group.modelName, fill: valid.fill, tables: valid.tables };
  } catch (error) {
    throw new LithiumImportError(`${label(group)}: ${messageOf(error)}`);
  }
}

/** "manufacturer\u0000modelName": the join key between the CSV and the resolved rows. */
export function productKey(manufacturer: string, modelName: string): string {
  return `${manufacturer}\u0000${modelName}`;
}

/**
 * Parse and validate one CSV. Exactly one `module` row per product; `table` rows may appear before
 * or after it. A blank/`N/A` numeric table cell skips that row; a missing kind/life basis is an
 * error, as is a table row that sets a fill column or a module row that sets a table column.
 */
export function parseLithiumCsv(csvText: string): LithiumImportProduct[] {
  const { headers, rows } = parseCsv(csvText);
  const lacking = LITHIUM_IMPORT_HEADERS.filter((header) => !headers.includes(header));
  if (lacking.length > 0) throw new LithiumImportError(`missing CSV header(s): ${lacking.join(", ")}`);
  const { groups, errors } = collectGroups(rows), products: LithiumImportProduct[] = [];
  for (const group of groups.values()) {
    try { products.push(productOf(group)); } catch (error) { errors.push(messageOf(error)); }
  }
  if (errors.length > 0) throw new LithiumImportError(errors.join("\n"));
  return products.sort((a, b) => a.manufacturer < b.manufacturer ? -1 : a.manufacturer > b.manufacturer ? 1
    : a.modelName < b.modelName ? -1 : a.modelName > b.modelName ? 1 : 0);
}

/** The CSV products against the resolved battery rows; refuses unknown products and non-LiFePO4. */
export function resolveLithiumWrites(
  products: readonly LithiumImportProduct[],
  resolved: ReadonlyMap<string, ResolvedBattery>,
): LithiumModuleWrite[] {
  const writes: LithiumModuleWrite[] = [], errors: string[] = [];
  for (const product of products) {
    const battery = resolved.get(productKey(product.manufacturer, product.modelName));
    if (battery === undefined) errors.push(`${label(product)}: no matching battery in the catalogue`);
    else if (battery.chemistry !== "LiFePO4") errors.push(`${label(product)}: chemistry is ${battery.chemistry}, expected LiFePO4`);
    else writes.push({ batteryId: battery.id, fill: product.fill, tables: product.tables });
  }
  if (errors.length > 0) throw new LithiumImportError(errors.join("\n"));
  return writes;
}

/** A read-only `SELECT` for the CLI, restricted to the products in the CSV (each once). */
export function selectBatteryIdsSql(products: readonly LithiumImportProduct[]): string {
  const seen = new Set<string>(), terms: string[] = [];
  for (const product of products) {
    const key = productKey(product.manufacturer, product.modelName);
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(`(m.name = ${sqlLit(product.manufacturer)} AND b.model_name = ${sqlLit(product.modelName)})`);
  }
  return "SELECT b.id, m.name AS manufacturer_name, b.model_name, b.chemistry FROM batteries b "
    + `JOIN manufacturers m ON b.manufacturer_id = m.id WHERE ${terms.length > 0 ? terms.join(" OR ") : "0"} `
    + "ORDER BY m.name, b.model_name";
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value !== "number") return sqlLit(value);
  if (!Number.isFinite(value)) throw new LithiumImportError(`non-finite number in a statement: ${String(value)}`);
  return String(value);
}

/** The same statements `lithiumModuleWriteSql` produces, rendered with SQL literals, for `--file`. */
export function renderLithiumImportSql(writes: readonly LithiumModuleWrite[]): string {
  const lines = [
    "-- Generated by scripts/import-lithium-modules.ts from an operator CSV outside this repo.",
    "-- Do not commit the CSV. Apply with: npx wrangler d1 execute DB --remote --config wrangler.jsonc --file <this file>",
  ];
  for (const write of writes) {
    for (const { sql, binds } of lithiumModuleWriteSql(write)) {
      let index = 0;
      const rendered = sql.replace(/\?/g, () => sqlLiteral(binds[index++] ?? null));
      if (index !== binds.length) throw new LithiumImportError(`bind count mismatch: ${sql}`);
      lines.push(`${rendered};`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}