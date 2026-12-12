/**
 * EBATT-965 (SPEC §4.8): parse the operator's outside-repo current-map CSV and render the exact
 * statements the shipped writer would run. Pure: no I/O, no console output, no credential. A blank
 * or "N/A" short-time pair means "no pulse"; a missing required cell is a refused row.
 */
import { parseCsv } from "../../src/lib/import-export/csv-parser";
import {
  validateCurrentMapWrite,
  type CurrentMapCell,
  type CurrentMapWrite,
} from "../../src/lib/batteries/current-map-schemas";
import { currentMapWriteSql } from "../../src/lib/batteries/current-map-writer";
import { sqlInt, sqlLit } from "./probe-sql";

export const CURRENT_MAP_IMPORT_HEADERS = [
  "battery_id",
  "temperature_c",
  "state_of_charge_pct",
  "continuous_a",
  "short_time_a",
  "short_time_seconds",
] as const;

export interface ResolvedBattery {
  id: number;
  chemistry: string;
}
export class CurrentMapImportError extends Error {}

type Row = Record<string, string | undefined>;
const absent = (value: string | undefined): boolean =>
  value === undefined || value.trim() === "" || value.trim().toUpperCase() === "N/A";
const label = (id: number): string => `battery ${id}`;

function requiredNumber(row: Row, header: string, where: string): number {
  if (absent(row[header])) throw new CurrentMapImportError(`${where}: ${header} is required`);
  const value = Number(row[header]);
  if (!Number.isFinite(value)) throw new CurrentMapImportError(`${where}: ${header} is not a number: "${row[header]}"`);
  return value;
}

function optionalNumber(row: Row, header: string, where: string): number | null {
  if (absent(row[header])) return null;
  const value = Number(row[header]);
  if (!Number.isFinite(value)) throw new CurrentMapImportError(`${where}: ${header} is not a number: "${row[header]}"`);
  return value;
}

function cellOf(row: Row, where: string): CurrentMapCell {
  return {
    temperature_c: requiredNumber(row, "temperature_c", where),
    state_of_charge_pct: requiredNumber(row, "state_of_charge_pct", where),
    continuous_a: requiredNumber(row, "continuous_a", where),
    short_time_a: optionalNumber(row, "short_time_a", where),
    short_time_seconds: optionalNumber(row, "short_time_seconds", where),
  };
}

/** One CurrentMapWrite per battery, validated as the writer would validate it. */
export function parseCurrentMapCsv(csvText: string): CurrentMapWrite[] {
  const { headers, rows } = parseCsv(csvText);
  const lacking = CURRENT_MAP_IMPORT_HEADERS.filter((header) => !headers.includes(header));
  if (lacking.length > 0) throw new CurrentMapImportError(`missing CSV header(s): ${lacking.join(", ")}`);
  const grouped = new Map<number, CurrentMapCell[]>();
  const errors: string[] = [];
  rows.forEach((raw, index) => {
    const where = `row ${index + 2}`;
    try {
      const batteryId = requiredNumber(raw as Row, "battery_id", where);
      if (!Number.isInteger(batteryId) || batteryId <= 0) throw new CurrentMapImportError(`${where}: battery_id must be a positive integer`);
      grouped.set(batteryId, [...(grouped.get(batteryId) ?? []), cellOf(raw as Row, where)]);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  });
  const writes: CurrentMapWrite[] = [];
  for (const [batteryId, cells] of grouped) {
    try {
      writes.push(validateCurrentMapWrite({ batteryId, cells }));
    } catch (error) {
      errors.push(`${label(batteryId)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (errors.length > 0) throw new CurrentMapImportError(errors.join("\n"));
  return writes.sort((a, b) => a.batteryId - b.batteryId);
}

/** The CSV's ids against the resolved rows; refuses an unknown battery and a non-LiFePO4 product. */
export function resolveCurrentMapWrites(
  writes: readonly CurrentMapWrite[],
  resolved: ReadonlyMap<number, ResolvedBattery>,
): CurrentMapWrite[] {
  const errors: string[] = [];
  for (const write of writes) {
    const battery = resolved.get(write.batteryId);
    if (battery === undefined) errors.push(`${label(write.batteryId)}: no matching battery in the catalogue`);
    else if (battery.chemistry !== "LiFePO4") errors.push(`${label(write.batteryId)}: chemistry is ${battery.chemistry}, expected LiFePO4`);
  }
  if (errors.length > 0) throw new CurrentMapImportError(errors.join("\n"));
  return [...writes];
}

/** A read-only SELECT for the CLI, restricted to the CSV's ids. */
export function selectBatteryIdsSql(writes: readonly CurrentMapWrite[]): string {
  const ids = [...new Set(writes.map((write) => write.batteryId))];
  return `SELECT id, chemistry FROM batteries WHERE id IN (${ids.map(sqlInt).join(", ") || "NULL"}) ORDER BY id`;
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value !== "number") return sqlLit(value);
  if (!Number.isFinite(value)) throw new CurrentMapImportError(`non-finite number in a statement: ${String(value)}`);
  return String(value);
}

/** The same statements `currentMapWriteSql` produces, rendered with SQL literals, for `--file`. */
export function renderCurrentMapImportSql(writes: readonly CurrentMapWrite[]): string {
  const lines = [
    "-- Generated by scripts/import-current-maps.ts from an operator CSV outside this repo.",
    "-- Do not commit the CSV. Apply with: npx wrangler d1 execute DB --remote --config wrangler.jsonc --file <this file>",
  ];
  for (const write of writes) {
    for (const { sql, binds } of currentMapWriteSql(write)) {
      let index = 0;
      const rendered = sql.replace(/\?/g, () => sqlLiteral(binds[index++] ?? null));
      if (index !== binds.length) throw new CurrentMapImportError(`bind count mismatch on ${label(write.batteryId)}`);
      lines.push(`${rendered};`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
