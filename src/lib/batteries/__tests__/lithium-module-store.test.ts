/**
 * EBATT-940 Sprint 2 (SPEC §5 Sprint 2 tests 1–10): the validated writer and the read shape over
 * the real migrated schema. Every migration in `migrations/` is applied to one in-memory SQLite
 * database in code-unit filename order (the `0130-lithium-catalogue-store.test.ts` loop), the
 * handle is wrapped in the D1 adapter the interview tests use, and the real writer/validator run
 * against it — no mock of the unit under test.
 *
 * State is asserted by `SELECT`, never by `meta.changes`: the Sprint 1 lapse trigger can change row
 * counts, so the stored values and the module-row count are the evidence.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSqliteD1 } from "@/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { mapBatteryRow, lithiumModuleOf, type BatteryDbRow } from "@/lib/batteries/read-rows";
import { batteryRowSchema } from "@/lib/batteries/schemas";
import {
  LITHIUM_MODULE_COLUMNS,
  LithiumModuleValidationError,
  validateLithiumModuleWrite,
  type BatteryModuleTableRow,
  type LithiumModuleFill,
} from "@/lib/batteries/lithium-module-schemas";
import {
  lithiumModuleWriteSql,
  writeLithiumModule,
  LithiumModuleWriteError,
} from "@/lib/batteries/lithium-module-writer";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const COLUMNS_SELECT = LITHIUM_MODULE_COLUMNS.join(", ");

function run(db: SqliteDb, sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function count(db: SqliteDb, sql: string, ...args: unknown[]): number {
  const row = rowsOf(db, sql, ...args)[0];
  return row ? Number(Object.values(row)[0]) : 0;
}

/** A base battery row with every NOT NULL column; no lithium value is set. */
function insertBattery(db: SqliteDb, id: number, chemistry = "LiFePO4"): void {
  run(
    db,
    `INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
       nominal_capacity_ah, length_mm, width_mm, height_mm)
     VALUES (?, (SELECT MIN(id) FROM manufacturers), ?, ?, 48, 16, 230, 400, 200, 250)`,
    id,
    `EBATT-940-${id}`,
    chemistry,
  );
}

/** The datatest fixture's fill (SPEC §2.1's fictional product); every figure is printed. */
function fullFill(overrides: Partial<LithiumModuleFill> = {}): LithiumModuleFill {
  return {
    cells_in_series: 16,
    module_low_voltage_disconnect_v: 43.2,
    charge_voltage_v: 58.4,
    bms_discharge_cutoff_a: 100,
    short_time_peak_w: 4800,
    short_time_peak_w_seconds: 10,
    short_time_peak_a: 230,
    short_time_peak_a_seconds: 10,
    charge_current_limit_a: 80,
    charge_temp_min_c: 0,
    charge_temp_max_c: 45,
    discharge_temp_min_c: -10,
    discharge_temp_max_c: 55,
    cycle_life_cycles: 6000,
    cycle_life_rate_c: 0.5,
    cycle_life_temp_c: 25,
    cycle_life_depth_pct: 80,
    cycle_life_end_soh_pct: 80,
    calendar_life_years: 10,
    ...overrides,
  };
}

/** All 19 keys present with NULL: the "datasheet prints nothing" shape. */
function emptyFill(overrides: Partial<LithiumModuleFill> = {}): LithiumModuleFill {
  const base = {} as LithiumModuleFill;
  for (const column of LITHIUM_MODULE_COLUMNS) base[column] = null;
  return { ...base, ...overrides };
}

function tableRows(): BatteryModuleTableRow[] {
  return [
    { kind: "CP", end_voltage_v: 46, duration_minutes: 120, value: 2400, temperature_c: 25, life_basis: "BOL" },
    { kind: "CC", end_voltage_v: 44, duration_minutes: 120, value: 120, temperature_c: 10, life_basis: "EOL" },
  ];
}

const BASE_DB_ROW: BatteryDbRow = {
  id: 9402999,
  manufacturer_name: "RA940 Labs",
  model_name: "RA940-LFP-230",
  product_range: null,
  chemistry: "LiFePO4",
  nominal_voltage: 48,
  cell_count: 16,
  nominal_capacity_ah: 230,
  weight_kg: 30,
  length_mm: 400,
  width_mm: 200,
  height_mm: 250,
  design_life_years: 10,
};

/** The 19 names hard-coded in SPEC §6 / migration order, to pin the emitted UPDATE and its binds. */
const EXPECTED_COLUMNS = [
  "cells_in_series",
  "module_low_voltage_disconnect_v",
  "charge_voltage_v",
  "bms_discharge_cutoff_a",
  "short_time_peak_w",
  "short_time_peak_w_seconds",
  "short_time_peak_a",
  "short_time_peak_a_seconds",
  "charge_current_limit_a",
  "charge_temp_min_c",
  "charge_temp_max_c",
  "discharge_temp_min_c",
  "discharge_temp_max_c",
  "cycle_life_cycles",
  "cycle_life_rate_c",
  "cycle_life_temp_c",
  "cycle_life_depth_pct",
  "cycle_life_end_soh_pct",
  "calendar_life_years",
] as const;

describe("lithium module store (EBATT-940 Sprint 2)", () => {
  let sqlite: SqliteDb;
  let db: D1Database;
  let seq = 0;
  let batteryId: number;

  beforeAll(() => {
    sqlite = openSqlite(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    for (const file of files) {
      const sql = readFileSync(join(dir, file), "utf-8");
      sqlite.exec("BEGIN");
      try {
        sqlite.exec(sql);
        sqlite.exec("COMMIT");
      } catch (error) {
        try {
          sqlite.exec("ROLLBACK");
        } catch {
          // rollback failure is secondary to the migration error
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${file}: ${message}`);
      }
    }
    ({ db } = createSqliteD1(sqlite));
  });

  afterAll(() => {
    sqlite.close();
  });

  beforeEach(() => {
    seq += 1;
    batteryId = 9402000 + seq;
    insertBattery(sqlite, batteryId);
  });

  function storedColumns(id: number): Row {
    return rowsOf(sqlite, `SELECT ${COLUMNS_SELECT} FROM batteries WHERE id = ?`, id)[0];
  }

  function moduleRowCount(id: number): number {
    return count(sqlite, "SELECT COUNT(*) FROM battery_module_tables WHERE battery_id = ?", id);
  }

  it("1. a full write stores all 19 values and both table rows", async () => {
    const fill = fullFill();
    const result = await writeLithiumModule(db, { batteryId, fill, tables: tableRows() });
    expect(result).toEqual({ tableRows: 2 });

    const stored = storedColumns(batteryId);
    for (const column of LITHIUM_MODULE_COLUMNS) {
      expect(stored[column], column).toBe(fill[column]);
    }
    expect(moduleRowCount(batteryId)).toBe(2);
    const rows = rowsOf(
      sqlite,
      `SELECT kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis
       FROM battery_module_tables WHERE battery_id = ? ORDER BY kind`,
      batteryId,
    );
    expect(rows.map((row) => row.kind)).toEqual(["CC", "CP"]);
    expect(rows[1].value).toBe(2400);
  });

  it("2. writing the same object twice leaves the same values and row count (replace)", async () => {
    const write = { batteryId, fill: fullFill(), tables: tableRows() };
    await writeLithiumModule(db, write);
    await writeLithiumModule(db, write);
    const stored = storedColumns(batteryId);
    for (const column of LITHIUM_MODULE_COLUMNS) {
      expect(stored[column], column).toBe(write.fill[column]);
    }
    expect(moduleRowCount(batteryId)).toBe(2);
  });

  it("3. a partial write stores the other 17 columns as NULL", async () => {
    const fill = emptyFill({ cells_in_series: 16, bms_discharge_cutoff_a: 100 });
    await writeLithiumModule(db, { batteryId, fill, tables: [] });
    const stored = storedColumns(batteryId);
    expect(stored.cells_in_series).toBe(16);
    expect(stored.bms_discharge_cutoff_a).toBe(100);
    for (const column of LITHIUM_MODULE_COLUMNS) {
      if (column === "cells_in_series" || column === "bms_discharge_cutoff_a") continue;
      expect(stored[column], column).toBeNull();
    }
    expect(moduleRowCount(batteryId)).toBe(0);
  });

  it("4. inverted temperature windows throw; equality is accepted", () => {
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ charge_temp_min_c: 50, charge_temp_max_c: 45 }),
        tables: [],
      }),
    ).toThrow(/charge_temp_min_c/);
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ discharge_temp_min_c: 60, discharge_temp_max_c: 55 }),
        tables: [],
      }),
    ).toThrow(/discharge_temp_min_c/);
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ charge_temp_min_c: 45, charge_temp_max_c: 45 }),
        tables: [],
      }),
    ).not.toThrow();
  });

  it("5. a lone short-time pair throws; both pairs set is accepted", () => {
    expect(() =>
      validateLithiumModuleWrite({ batteryId, fill: fullFill({ short_time_peak_w_seconds: null }), tables: [] }),
    ).toThrow(/short_time_peak_w/);
    expect(() =>
      validateLithiumModuleWrite({ batteryId, fill: fullFill({ short_time_peak_a: null }), tables: [] }),
    ).toThrow(/short_time_peak_a/);
    expect(() => validateLithiumModuleWrite({ batteryId, fill: fullFill(), tables: [] })).not.toThrow();
  });

  it("6. one or four cycle-life fields throw; all five is accepted", () => {
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: emptyFill({ cycle_life_cycles: 6000 }),
        tables: [],
      }),
    ).toThrow(/cycle-life/);
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ cycle_life_end_soh_pct: null }),
        tables: [],
      }),
    ).toThrow(/cycle-life/);
    expect(() => validateLithiumModuleWrite({ batteryId, fill: fullFill(), tables: [] })).not.toThrow();
  });

  it("7. a duplicate table key and a negative quantity are refused before any write", async () => {
    const duplicate = {
      batteryId,
      fill: fullFill(),
      tables: [tableRows()[0], tableRows()[0]],
    };
    expect(() => lithiumModuleWriteSql(duplicate)).toThrow(LithiumModuleValidationError);
    await expect(writeLithiumModule(db, duplicate)).rejects.toThrow();
    expect(moduleRowCount(batteryId)).toBe(0);
    expect(storedColumns(batteryId).cells_in_series).toBeNull();

    // A negative duration is refused by the table-row Zod schema.
    expect(() =>
      lithiumModuleWriteSql({
        batteryId,
        fill: fullFill(),
        tables: [{ ...tableRows()[0], duration_minutes: -1 }],
      }),
    ).toThrow();
    // A negative voltage / current / percentage is refused by the fill schema.
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ module_low_voltage_disconnect_v: -1 }),
        tables: [],
      }),
    ).toThrow(LithiumModuleValidationError);
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ charge_current_limit_a: -1 }),
        tables: [],
      }),
    ).toThrow(LithiumModuleValidationError);
    expect(() =>
      validateLithiumModuleWrite({
        batteryId,
        fill: fullFill({ cycle_life_depth_pct: -5 }),
        tables: [],
      }),
    ).toThrow(LithiumModuleValidationError);
  });

  it("8. a VRLA battery and an absent id are refused and write nothing", async () => {
    const vrlaId = batteryId + 5000;
    insertBattery(sqlite, vrlaId, "VRLA");
    const write = { batteryId: vrlaId, fill: fullFill(), tables: tableRows() };
    await expect(writeLithiumModule(db, write)).rejects.toThrow(LithiumModuleWriteError);

    const vrla = storedColumns(vrlaId);
    for (const column of LITHIUM_MODULE_COLUMNS) {
      expect(vrla[column], column).toBeNull();
    }
    expect(moduleRowCount(vrlaId)).toBe(0);

    const absent = 999999999;
    await expect(
      writeLithiumModule(db, { batteryId: absent, fill: fullFill(), tables: tableRows() }),
    ).rejects.toThrow(LithiumModuleWriteError);
    expect(count(sqlite, "SELECT COUNT(*) FROM batteries WHERE id = ?", absent)).toBe(0);
    expect(moduleRowCount(absent)).toBe(0);
  });

  it("9. lithiumModuleOf omits an all-NULL block and the mapper output parses both shapes", () => {
    expect(lithiumModuleOf({})).toBeUndefined();
    expect(lithiumModuleOf(emptyFill())).toBeUndefined();

    const block = lithiumModuleOf({ cells_in_series: 16, bms_discharge_cutoff_a: 100 });
    expect(block).toBeDefined();
    expect(block?.cells_in_series).toBe(16);
    expect(block?.bms_discharge_cutoff_a).toBe(100);
    for (const column of LITHIUM_MODULE_COLUMNS) {
      expect(block, column).toHaveProperty(column);
    }
    expect(block?.calendar_life_years).toBeNull();

    const oldShape = mapBatteryRow(BASE_DB_ROW);
    expect(Object.prototype.hasOwnProperty.call(oldShape, "lithium_module")).toBe(false);
    expect(batteryRowSchema.safeParse(oldShape).success).toBe(true);

    const withLithium = mapBatteryRow({ ...BASE_DB_ROW, cells_in_series: 16, bms_discharge_cutoff_a: 100 });
    expect(withLithium.lithium_module?.cells_in_series).toBe(16);
    expect(batteryRowSchema.safeParse(withLithium).success).toBe(true);
  });

  it("10. emits UPDATE (19 columns in order), DELETE, then one INSERT per row", () => {
    const statements = lithiumModuleWriteSql({ batteryId, fill: fullFill(), tables: tableRows() });
    expect(statements).toHaveLength(4);

    const assignments = EXPECTED_COLUMNS.map((column) => `${column} = ?`).join(", ");
    expect(statements[0].sql).toBe(
      `UPDATE batteries SET ${assignments}, updated_at = unixepoch() WHERE id = ?`,
    );
    expect(statements[0].binds).toHaveLength(20);
    expect(statements[0].binds[19]).toBe(batteryId);

    expect(statements[1].sql).toBe("DELETE FROM battery_module_tables WHERE battery_id = ?");
    expect(statements[1].binds).toEqual([batteryId]);

    for (const statement of statements.slice(2)) {
      expect(statement.sql.startsWith("INSERT INTO battery_module_tables")).toBe(true);
      expect(statement.binds).toHaveLength(7);
    }
  });
});
