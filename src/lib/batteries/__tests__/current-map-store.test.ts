/**
 * EBATT-965 Sprint 2 (SPEC §5 Sprint 2 cases 1–7, plan §17.5): the validated writer and the reader
 * over the real migrated schema. Every migration in `migrations/` is applied to one in-memory
 * SQLite database in code-unit filename order (the `lithium-module-store.test.ts` harness), the
 * handle is wrapped in the D1 adapter the interview tests use, and the real writer/reader run
 * against it — no mock of the unit under test.
 *
 * State is asserted by `SELECT`, never by `meta.changes`. Fixtures are fictional (`EBATT-965-<n>`);
 * no real manufacturer, product name or current-limit figure enters the repo (Amendment 6).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSqliteD1 } from "@/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import {
  CurrentMapValidationError,
  type CurrentMapCell,
} from "@/lib/batteries/current-map-schemas";
import {
  currentMapWriteSql,
  writeCurrentMap,
  CurrentMapWriteError,
} from "@/lib/batteries/current-map-writer";
import { getBatteryCurrentMap } from "@/lib/batteries/current-map-read";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const INSERT_SQL =
  "INSERT INTO battery_current_maps (battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds) VALUES (?, ?, ?, ?, ?, ?)";

function run(db: SqliteDb, sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function count(db: SqliteDb, sql: string, ...args: unknown[]): number {
  const row = rowsOf(db, sql, ...args)[0];
  return row ? Number(Object.values(row)[0]) : 0;
}

/** A base battery row with every NOT NULL column; the model name is fictional. */
function insertBattery(db: SqliteDb, id: number, chemistry = "LiFePO4"): void {
  run(
    db,
    `INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
       nominal_capacity_ah, length_mm, width_mm, height_mm)
     VALUES (?, (SELECT MIN(id) FROM manufacturers), ?, ?, 48, 16, 230, 400, 200, 250)`,
    id,
    `EBATT-965-${id}`,
    chemistry,
  );
}

/** One printed cell; the short-time pair is absent unless an override sets it. */
function cell(overrides: Partial<CurrentMapCell> = {}): CurrentMapCell {
  return {
    temperature_c: 25,
    state_of_charge_pct: 80,
    continuous_a: 120,
    short_time_a: null,
    short_time_seconds: null,
    ...overrides,
  };
}

/** Four cells already in the reader's order: temperature ASC, then state of charge ASC. */
const FOUR_CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: null, short_time_seconds: null },
];

/** Resolves to the rejection reason (the error), failing the test if the promise resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected the call to reject");
    },
    (error: unknown) => error,
  );
}

describe("current map store (EBATT-965 Sprint 2)", () => {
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
    batteryId = 9652000 + seq;
    insertBattery(sqlite, batteryId);
  });

  function mapCount(id: number): number {
    return count(sqlite, "SELECT COUNT(*) FROM battery_current_maps WHERE battery_id = ?", id);
  }

  function mapRows(id: number): Row[] {
    return rowsOf(
      sqlite,
      `SELECT temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds
       FROM battery_current_maps WHERE battery_id = ?
       ORDER BY temperature_c ASC, state_of_charge_pct ASC`,
      id,
    );
  }

  it("1. currentMapWriteSql emits one DELETE then one INSERT per cell, binds in column order", () => {
    const statements = currentMapWriteSql({ batteryId, cells: FOUR_CELLS });
    expect(statements).toHaveLength(5);
    expect(statements[0]).toEqual({
      sql: "DELETE FROM battery_current_maps WHERE battery_id = ?",
      binds: [batteryId],
    });
    statements.slice(1).forEach((statement, index) => {
      const value = FOUR_CELLS[index];
      expect(statement.sql).toBe(INSERT_SQL);
      expect(statement.binds).toEqual([
        batteryId,
        value.temperature_c,
        value.state_of_charge_pct,
        value.continuous_a,
        value.short_time_a,
        value.short_time_seconds,
      ]);
    });
    // An absent pulse is a SQL NULL bind, never an omitted column.
    expect(statements[2].binds[4]).toBeNull();
    expect(statements[2].binds[5]).toBeNull();
  });

  it("2. writeCurrentMap stores four cells and the reader returns them temperature ASC then SoC ASC", async () => {
    const result = await writeCurrentMap(db, { batteryId, cells: [...FOUR_CELLS].reverse() });
    expect(result).toEqual({ cells: 4 });
    expect(await getBatteryCurrentMap(db, batteryId)).toEqual(FOUR_CELLS);
    expect(mapCount(batteryId)).toBe(4);
  });

  it("3. a second write replaces the first; the omitted cell is gone", async () => {
    await writeCurrentMap(db, { batteryId, cells: FOUR_CELLS });
    const replacement = [FOUR_CELLS[0], FOUR_CELLS[3]];
    const result = await writeCurrentMap(db, { batteryId, cells: replacement });
    expect(result).toEqual({ cells: 2 });
    expect(await getBatteryCurrentMap(db, batteryId)).toEqual(replacement);
    expect(mapCount(batteryId)).toBe(2);
  });

  it("4. an empty write clears the map and the reader returns []", async () => {
    await writeCurrentMap(db, { batteryId, cells: FOUR_CELLS });
    expect(await writeCurrentMap(db, { batteryId, cells: [] })).toEqual({ cells: 0 });
    expect(await getBatteryCurrentMap(db, batteryId)).toEqual([]);
    expect(mapCount(batteryId)).toBe(0);
  });

  it("5. a missing battery throws reason missing and writes nothing", async () => {
    const absent = batteryId + 900000;
    const error = await rejection(writeCurrentMap(db, { batteryId: absent, cells: FOUR_CELLS }));
    expect(error).toBeInstanceOf(CurrentMapWriteError);
    expect((error as CurrentMapWriteError).reason).toBe("missing");
    expect(mapCount(absent)).toBe(0);
  });

  it("6. a VRLA battery throws reason chemistry and its directly inserted rows survive", async () => {
    const vrlaId = batteryId + 5000;
    insertBattery(sqlite, vrlaId, "VRLA");
    // The writer would refuse; the fixture bypasses it so the refusal can be shown to write nothing.
    run(sqlite, INSERT_SQL, vrlaId, 0, 20, 60, null, null);
    run(sqlite, INSERT_SQL, vrlaId, 25, 80, 120, null, null);
    expect(mapCount(vrlaId)).toBe(2);

    const error = await rejection(writeCurrentMap(db, { batteryId: vrlaId, cells: FOUR_CELLS }));
    expect(error).toBeInstanceOf(CurrentMapWriteError);
    expect((error as CurrentMapWriteError).reason).toBe("chemistry");
    expect((error as Error).message).toContain("VRLA");
    expect(mapCount(vrlaId)).toBe(2);
  });

  const seed = cell({ temperature_c: 10, state_of_charge_pct: 50, continuous_a: 90 });

  const INVALID_WRITES: ReadonlyArray<readonly [string, CurrentMapCell[]]> = [
    ["state of charge -1", [cell({ state_of_charge_pct: -1 })]],
    ["state of charge 101", [cell({ state_of_charge_pct: 101 })]],
    ["temperature -61", [cell({ temperature_c: -61 })]],
    ["temperature 101", [cell({ temperature_c: 101 })]],
    ["continuous_a 0", [cell({ continuous_a: 0 })]],
    ["continuous_a NaN", [cell({ continuous_a: Number.NaN })]],
    ["continuous_a Infinity", [cell({ continuous_a: Number.POSITIVE_INFINITY })]],
    ["a lone short_time_a", [cell({ short_time_a: 150, short_time_seconds: null })]],
    ["a lone short_time_seconds", [cell({ short_time_a: null, short_time_seconds: 10 })]],
    [
      "a duplicate (temperature, state of charge) pair",
      [cell({ temperature_c: 5, state_of_charge_pct: 40 }), cell({ temperature_c: 5, state_of_charge_pct: 40 })],
    ],
    [
      "a 501-cell write",
      Array.from({ length: 501 }, (_, index) => cell({ temperature_c: index % 100, state_of_charge_pct: index % 100 })),
    ],
  ];

  it.each(INVALID_WRITES)(
    "7. a validation refusal (%s) leaves the stored cell untouched",
    async (_label, cells) => {
      await writeCurrentMap(db, { batteryId, cells: [seed] });
      const error = await rejection(writeCurrentMap(db, { batteryId, cells }));
      expect(error).toBeInstanceOf(CurrentMapValidationError);
      expect(mapCount(batteryId)).toBe(1);
      expect(mapRows(batteryId)).toEqual([seed]);
    },
  );
});
