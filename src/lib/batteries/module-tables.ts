/**
 * EBATT-940 Sprint 4 (SPEC §4.3): the reader for a battery's printed module tables. Both the detail
 * route and the later `UPS_LOOKUP` import these functions.
 *
 * The rows are stored exactly as the datasheet prints them (`battery_module_tables`, migration 0130):
 * a printed "N/A" cell is an absent row, never zero, and this reader never interpolates or applies a
 * tolerance. A stored `kind`/`life_basis` outside the CHECK vocabulary is a storage error and throws;
 * it is never coerced into the union.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  MODULE_TABLE_KINDS,
  MODULE_TABLE_LIFE_BASES,
  type BatteryModuleTableRow,
  type ModuleTableKind,
  type ModuleTableLifeBasis,
} from "./lithium-module-schemas";

/** The six stored columns, in the order the result row is read (battery_id is the filter). */
const MODULE_TABLE_COLUMNS =
  "kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis";

/** A raw `battery_module_tables` row before the `kind`/`life_basis` union check. */
interface ModuleTableDbRow {
  kind: string;
  end_voltage_v: number;
  duration_minutes: number;
  value: number;
  temperature_c: number;
  life_basis: string;
}

/** Validates the two vocabulary columns, then returns the typed row; never coerces an unknown value. */
function toBatteryModuleTableRow(row: ModuleTableDbRow): BatteryModuleTableRow {
  if (!(MODULE_TABLE_KINDS as readonly string[]).includes(row.kind)) {
    throw new Error(`battery_module_tables: unknown kind ${JSON.stringify(row.kind)}`);
  }
  if (!(MODULE_TABLE_LIFE_BASES as readonly string[]).includes(row.life_basis)) {
    throw new Error(`battery_module_tables: unknown life_basis ${JSON.stringify(row.life_basis)}`);
  }
  return {
    kind: row.kind as ModuleTableKind,
    end_voltage_v: row.end_voltage_v,
    duration_minutes: row.duration_minutes,
    value: row.value,
    temperature_c: row.temperature_c,
    life_basis: row.life_basis as ModuleTableLifeBasis,
  };
}

/** Every stored row for a battery, ordered kind, temperature, life basis, end voltage DESC, duration ASC. */
export async function getBatteryModuleTables(
  db: D1Database,
  batteryId: number,
): Promise<BatteryModuleTableRow[]> {
  const result = await db
    .prepare(
      `SELECT ${MODULE_TABLE_COLUMNS}
       FROM battery_module_tables
       WHERE battery_id = ?
       ORDER BY kind ASC, temperature_c ASC, life_basis ASC, end_voltage_v DESC, duration_minutes ASC`,
    )
    .bind(batteryId)
    .all<ModuleTableDbRow>();
  return (result.results ?? []).map(toBatteryModuleTableRow);
}

/**
 * One printed series: the rows for one kind at one temperature and life basis, ordered end voltage
 * DESC, duration ASC. An absent combination returns `[]`; the caller refuses, the reader does not invent.
 */
export async function getBatteryModuleTableSeries(
  db: D1Database,
  batteryId: number,
  kind: ModuleTableKind,
  temperatureC: number,
  lifeBasis: ModuleTableLifeBasis,
): Promise<BatteryModuleTableRow[]> {
  const result = await db
    .prepare(
      `SELECT ${MODULE_TABLE_COLUMNS}
       FROM battery_module_tables
       WHERE battery_id = ? AND kind = ? AND temperature_c = ? AND life_basis = ?
       ORDER BY end_voltage_v DESC, duration_minutes ASC`,
    )
    .bind(batteryId, kind, temperatureC, lifeBasis)
    .all<ModuleTableDbRow>();
  return (result.results ?? []).map(toBatteryModuleTableRow);
}
