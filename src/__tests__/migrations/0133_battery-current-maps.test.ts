/**
 * EBATT-965 Sprint 1 (SPEC §5 Sprint 1 tests 1–7): every migration in `migrations/` applies in
 * code-unit filename order on a fresh in-memory database, each inside BEGIN / COMMIT the way
 * wrangler applies one migration, and the current-map store lands additively: one STRICT
 * `battery_current_maps` table with a three-column primary key, FK cascade and six CHECKs, plus the
 * shared `validateCurrentMapWrite` contract. The migration is located by its
 * `_battery-current-maps.sql` suffix, never by number (SPEC Amendment 1). Fixtures are fictional
 * only (SPEC Amendment 6 / OD-53 g).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { expectAbort } from "../../../src/lib/catalogue-review/__tests__/review-sqlite-harness";
import {
  CurrentMapValidationError,
  MAX_CURRENT_MAP_CELLS,
  currentMapCellKey,
  validateCurrentMapWrite,
  type CurrentMapCell,
  type CurrentMapWrite,
} from "../../../src/lib/batteries/current-map-schemas";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const MIGRATION_SUFFIX = /^\d{4}_battery-current-maps\.sql$/;

/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const migrationFile = files.find((file) => MIGRATION_SUFFIX.test(file));

function rows(db: SqliteDb, sql: string, ...args: unknown[]): Row[] {
  const statement = db.prepare(sql) as unknown as { all: (...values: unknown[]) => Row[] };
  return statement.all(...args).map((row) => ({ ...row }));
}

function scalar(db: SqliteDb, sql: string, ...args: unknown[]): unknown {
  const row = rows(db, sql, ...args)[0];
  return row ? Object.values(row)[0] : undefined;
}

function count(db: SqliteDb, sql: string, ...args: unknown[]): number {
  return Number(scalar(db, sql, ...args));
}

function run(db: SqliteDb, sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

/** A fictional base battery row with every NOT NULL column (no real product name). */
function insertBattery(db: SqliteDb, id: number, chemistry = "LiFePO4"): void {
  run(
    db,
    `INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
       nominal_capacity_ah, length_mm, width_mm, height_mm)
     VALUES (?, (SELECT MIN(id) FROM manufacturers), ?, ?, 51.2, 16, 230, 400, 200, 250)`,
    id,
    `EBATT-965-${id}`,
    chemistry,
  );
}

const MAP_COLUMNS = [
  "battery_id",
  "temperature_c",
  "state_of_charge_pct",
  "continuous_a",
  "short_time_a",
  "short_time_seconds",
] as const;

function insertMapRow(
  db: SqliteDb,
  batteryId: number,
  overrides: Partial<Record<(typeof MAP_COLUMNS)[number], number | null>> = {},
): void {
  const value = {
    battery_id: batteryId,
    temperature_c: 25,
    state_of_charge_pct: 50,
    continuous_a: 100,
    short_time_a: null,
    short_time_seconds: null,
    ...overrides,
  };
  run(
    db,
    `INSERT INTO battery_current_maps
       (battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds)
     VALUES (?, ?, ?, ?, ?, ?)`,
    value.battery_id,
    value.temperature_c,
    value.state_of_charge_pct,
    value.continuous_a,
    value.short_time_a,
    value.short_time_seconds,
  );
}

describe("battery current maps migration (EBATT-965)", () => {
  let db: SqliteDb;
  const applied: string[] = [];

  beforeAll(() => {
    db = openSqlite(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    for (const file of files) {
      const sql = readFileSync(join(dir, file), "utf-8");
      db.exec("BEGIN");
      try {
        db.exec(sql);
        db.exec("COMMIT");
        applied.push(file);
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // rollback failure is secondary to the migration error
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${file}: ${message}`);
      }
    }
  });

  afterAll(() => {
    db.close();
  });

  it("locates exactly one current-map migration by suffix", () => {
    expect(files.filter((file) => MIGRATION_SUFFIX.test(file))).toHaveLength(1);
    expect(migrationFile).toBeDefined();
  });

  it("applies every migration in code-unit filename order", () => {
    expect(applied).toEqual(files);
  });

  it("creates the STRICT table with the six columns and their affinities in order", () => {
    const info = rows(db, "PRAGMA table_info(battery_current_maps)");
    expect(info.map((row) => row.name)).toEqual([...MAP_COLUMNS]);
    expect(info.map((row) => row.type)).toEqual([
      "INTEGER",
      "REAL",
      "REAL",
      "REAL",
      "REAL",
      "INTEGER",
    ]);
    const ddl = String(
      scalar(db, "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'battery_current_maps'"),
    );
    expect(ddl).toContain("STRICT");
  });

  it("keys the table on (battery_id, temperature_c, state_of_charge_pct)", () => {
    const info = rows(db, "PRAGMA table_info(battery_current_maps)");
    const key = info
      .filter((row) => Number(row.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((row) => row.name);
    expect(key).toEqual(["battery_id", "temperature_c", "state_of_charge_pct"]);

    const batteryId = 9650101;
    insertBattery(db, batteryId);
    insertMapRow(db, batteryId);
    expectAbort(() => insertMapRow(db, batteryId), "UNIQUE constraint failed");
    expect(count(db, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", batteryId)).toBe(1);
  });

  it("cascades the map from a deleted battery and refuses an absent battery id", () => {
    const batteryId = 9650102;
    insertBattery(db, batteryId);
    insertMapRow(db, batteryId, { temperature_c: 0 });
    insertMapRow(db, batteryId, { temperature_c: 25 });

    run(db, "DELETE FROM batteries WHERE id = ?", batteryId);
    expect(count(db, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", batteryId)).toBe(0);

    expectAbort(() => insertMapRow(db, 9659999), "FOREIGN KEY constraint failed");
    expect(count(db, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", 9659999)).toBe(0);
  });

  it("refuses every out-of-range value and a half short-time pair", () => {
    const batteryId = 9650103;
    insertBattery(db, batteryId);

    const refused: Partial<Record<(typeof MAP_COLUMNS)[number], number | null>>[] = [
      { temperature_c: -61 },
      { temperature_c: 101 },
      { state_of_charge_pct: -1 },
      { state_of_charge_pct: 101 },
      { continuous_a: 0 },
      { short_time_a: 0, short_time_seconds: 10 },
      { short_time_a: 50, short_time_seconds: 0 },
      { short_time_a: 50 },
      { short_time_seconds: 10 },
    ];
    for (const overrides of refused) {
      expectAbort(() => insertMapRow(db, batteryId, overrides), "CHECK constraint failed");
    }
    expect(count(db, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", batteryId)).toBe(0);

    // The boundary values and a whole pair are accepted.
    insertMapRow(db, batteryId, { temperature_c: -60, state_of_charge_pct: 0 });
    insertMapRow(db, batteryId, { temperature_c: 100, state_of_charge_pct: 100 });
    insertMapRow(db, batteryId, { temperature_c: 25, short_time_a: 200, short_time_seconds: 10 });
    expect(count(db, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", batteryId)).toBe(3);
  });

  it("is additive only: one CREATE TABLE, no index, no row write, no seed", () => {
    if (!migrationFile) throw new Error("no *_battery-current-maps.sql migration found");
    const source = readFileSync(join(dir, migrationFile), "utf-8");
    const withoutComments = source
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");

    expect(withoutComments.match(/\bCREATE TABLE\b/g) ?? []).toHaveLength(1);
    expect(withoutComments).not.toMatch(/\bCREATE INDEX\b/i);

    const statements = withoutComments
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/^CREATE TABLE\b/);
    for (const statement of statements) {
      expect(statement).not.toMatch(/^(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    }
  });
});

describe("validateCurrentMapWrite (EBATT-965)", () => {
  const cell = (overrides: Partial<CurrentMapCell> = {}): CurrentMapCell => ({
    temperature_c: 25,
    state_of_charge_pct: 50,
    continuous_a: 100,
    short_time_a: null,
    short_time_seconds: null,
    ...overrides,
  });

  const writeOf = (cells: CurrentMapCell[]): CurrentMapWrite => ({ batteryId: 9650200, cells });

  function refused(write: CurrentMapWrite, fragment: string): void {
    let caught: unknown;
    try {
      validateCurrentMapWrite(write);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CurrentMapValidationError);
    expect((caught as Error).message).toContain(fragment);
  }

  it("returns a validated copy and never mutates its input", () => {
    const input = writeOf([
      cell({ temperature_c: 0, state_of_charge_pct: 20, short_time_a: 150, short_time_seconds: 10 }),
      cell({ temperature_c: 25, state_of_charge_pct: 80 }),
    ]);
    const before = JSON.stringify(input);

    const result = validateCurrentMapWrite(input);

    expect(result.batteryId).toBe(input.batteryId);
    expect(result.cells).toEqual(input.cells);
    expect(result.cells).not.toBe(input.cells);
    expect(result.cells[0]).not.toBe(input.cells[0]);
    expect(JSON.stringify(input)).toBe(before);
    expect(currentMapCellKey(result.cells[0])).toBe("0|20");
  });

  it("refuses an invalid battery id", () => {
    refused({ batteryId: 0, cells: [] }, "batteryId must be a positive integer");
    refused({ batteryId: 1.5, cells: [] }, "batteryId must be a positive integer");
  });

  it("refuses out-of-range and non-finite cell values, naming the cell", () => {
    refused(writeOf([cell({ temperature_c: -61 })]), "cell 1");
    refused(writeOf([cell({ temperature_c: 101 })]), "cell 1");
    refused(writeOf([cell({ state_of_charge_pct: -1 })]), "cell 1");
    refused(writeOf([cell({ state_of_charge_pct: 101 })]), "cell 1");
    refused(writeOf([cell({ continuous_a: 0 })]), "cell 1");
    refused(writeOf([cell({ temperature_c: Number.NaN })]), "cell 1");
    refused(writeOf([cell({ continuous_a: Number.POSITIVE_INFINITY })]), "cell 1");
    refused(writeOf([cell(), cell({ temperature_c: 101 })]), "cell 2");
  });

  it("refuses a half short-time pair, naming the cell", () => {
    refused(writeOf([cell({ short_time_a: 150 })]), "cell 1");
    refused(writeOf([cell({ short_time_seconds: 10 })]), "cell 1");
  });

  it("refuses a duplicate (temperature, state of charge) pair and names the key", () => {
    refused(
      writeOf([cell({ temperature_c: 0, state_of_charge_pct: 20 }), cell({ temperature_c: 0, state_of_charge_pct: 20 })]),
      "duplicate current-map cell: 0|20",
    );
  });

  it("refuses more than the cell cap", () => {
    const tooMany = Array.from({ length: MAX_CURRENT_MAP_CELLS + 1 }, () => cell());
    refused(writeOf(tooMany), `at most ${MAX_CURRENT_MAP_CELLS} cells`);
  });
});
