/**
 * EBATT-684 Sprint 4 (spec §4.8 cases 1–4): resolveDcProductRefs. A recorder D1 pins the SQL text
 * and binds; a real-SQLite block runs both statements on the migrations' own DDL, so a syntax error
 * or a wrong NULL predicate fails here rather than at the Sprint 6 probe.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { EscalationRow } from "@/lib/project-context/dc-origin";
import { resolveDcProductRefs } from "../product-refs";

type Row = Record<string, unknown>;

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

/** Answers each prepare() with the next queued result set (or rejection). */
function createRecorderDb(queue: Array<Row[] | Error>): { db: D1Database; prepared: RecordedStatement[] } {
  const prepared: RecordedStatement[] = [];
  const db = {
    prepare(sql: string) {
      const record: RecordedStatement = { sql, binds: [] };
      prepared.push(record);
      const next = queue.shift() ?? [];
      const stmt = {
        bind(...args: unknown[]) {
          record.binds = args;
          return stmt;
        },
        async all() {
          if (next instanceof Error) throw next;
          return { results: next, success: true, meta: {} };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, prepared };
}

const row = (overrides: Partial<EscalationRow> = {}): EscalationRow => ({
  id: 684001,
  version: 2,
  publisherOrgId: "org_kereru",
  manufacturerId: 7,
  chargerModel: "241122.105",
  batteryModel: "SBS 190F",
  ...overrides,
});

const CHARGER_ROW = { id: "eltek-flatpack-s-48-1000-he", voltage_dc: 48 };
const BATTERY_ROW = {
  id: 42,
  model_name: "SBS 190F",
  chemistry: "VRLA",
  nominal_voltage: 12,
  nominal_capacity_ah: 190,
  length_mm: 560,
  width_mm: 125,
  height_mm: 316,
  manufacturer_name: "EnerSys",
};

describe("EBATT-684 resolveDcProductRefs (recorder D1)", () => {
  it("1: should return a charger ref only for exactly one row, and skip the query for a null model", async () => {
    const one = createRecorderDb([[CHARGER_ROW], []]);
    expect((await resolveDcProductRefs(one.db, row())).charger).toEqual({
      componentId: "eltek-flatpack-s-48-1000-he",
      voltageDc: 48,
    });
    const two = createRecorderDb([[CHARGER_ROW, { id: "other", voltage_dc: 48 }], []]);
    expect((await resolveDcProductRefs(two.db, row())).charger).toBeNull();
    const zero = createRecorderDb([[], []]);
    expect((await resolveDcProductRefs(zero.db, row())).charger).toBeNull();
    const none = createRecorderDb([[BATTERY_ROW]]);
    const refs = await resolveDcProductRefs(none.db, row({ chargerModel: null }));
    expect(refs.charger).toBeNull();
    expect(none.prepared).toHaveLength(1);
    expect(none.prepared[0].sql).toContain("FROM batteries");
  });

  it("2: should bind [model, manufacturerId] (null when unknown) to the global rectifier query", async () => {
    const withMfr = createRecorderDb([[], []]);
    await resolveDcProductRefs(withMfr.db, row());
    expect(withMfr.prepared[0].binds).toEqual(["241122.105", 7]);
    const sql = withMfr.prepared[0].sql;
    expect(sql).toContain("tenant_id IS NULL");
    expect(sql).toContain("component_type = 'rectifier_module'");
    expect(sql).toContain("(?2 IS NULL OR manufacturer_id = ?2)");
    expect(sql).toContain("LIMIT 2");
    const noMfr = createRecorderDb([[], []]);
    await resolveDcProductRefs(noMfr.db, row({ manufacturerId: null }));
    expect(noMfr.prepared[0].binds).toEqual(["241122.105", null]);
  });

  it("3: should map one active ebatt battery row, and return null for two", async () => {
    const one = createRecorderDb([[], [BATTERY_ROW]]);
    expect((await resolveDcProductRefs(one.db, row())).battery).toEqual({
      batteryId: "42",
      model: "SBS 190F",
      manufacturer: "EnerSys",
      chemistry: "VRLA",
      nominalVoltageV: 12,
      capacityAh: 190,
      widthMm: 125,
      depthMm: 560,
      heightMm: 316,
    });
    expect(one.prepared[1].binds).toEqual(["SBS 190F"]);
    const sql = one.prepared[1].sql;
    expect(sql).toContain("deactivated_at IS NULL");
    expect(sql).toContain("tenant_id = 'ebatt'");
    expect(sql).toContain("JOIN manufacturers");
    expect(sql).toContain("LIMIT 2");
    const two = createRecorderDb([[], [BATTERY_ROW, { ...BATTERY_ROW, id: 43 }]]);
    expect((await resolveDcProductRefs(two.db, row())).battery).toBeNull();
    const skipped = createRecorderDb([[]]);
    expect((await resolveDcProductRefs(skipped.db, row({ batteryModel: null }))).battery).toBeNull();
    expect(skipped.prepared).toHaveLength(1);
  });

  it("4: should propagate a D1 error rather than return empty refs", async () => {
    const failing = createRecorderDb([new Error("D1_ERROR: no such table")]);
    await expect(resolveDcProductRefs(failing.db, row())).rejects.toThrow("no such table");
    const batteryFailing = createRecorderDb([[], new Error("D1_ERROR: battery read")]);
    await expect(resolveDcProductRefs(batteryFailing.db, row())).rejects.toThrow("battery read");
  });
});

const migration = (file: string): string => readFileSync(join(process.cwd(), "migrations", file), "utf-8");

/** The `CREATE TABLE …` block starting at `marker`, through its terminator. */
function extractDdl(file: string, marker: string): string {
  const source = migration(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/** D1Database over a node:sqlite handle; only prepare/bind/all are exercised. */
function sqliteD1(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        args = values;
        return statement;
      },
      all: async () => ({ results: widened.all(...args).map((r) => ({ ...r })), success: true, meta: {} }),
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

describe("EBATT-684 resolveDcProductRefs (real SQLite, migration DDL)", () => {
  let handle: SqliteDb;
  let d1: D1Database;

  beforeEach(() => {
    handle = openSqlite(":memory:");
    handle.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
    handle.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE batteries ("));
    handle.exec("ALTER TABLE batteries ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt'");
    handle.exec("ALTER TABLE batteries ADD COLUMN deactivated_at INTEGER");
    handle.exec(extractDdl("0079_power-components.sql", "CREATE TABLE power_components ("));
    handle.exec(`INSERT INTO manufacturers (id, name) VALUES (7, 'Eltek'), (8, 'EnerSys'), (9, 'Other')`);
    const pc = `INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name,
      voltage_dc, source_citation, data_vintage) VALUES`;
    handle.exec(`${pc} ('eltek-flatpack-s-48-1000-he', 'rectifier_module', NULL, 7, '241122.105',
      'Flatpack S 48/1000 HE rectifier module', 48, 'test', '2026')`);
    handle.exec(`${pc} ('tenant-copy', 'rectifier_module', 'org_x', 7, '241122.105', 'Tenant copy', 48, 'test', '2026')`);
    handle.exec(`${pc} ('dup-a', 'rectifier_module', NULL, 7, 'DUP-1', 'A', 48, 'test', '2026'),
      ('dup-b', 'rectifier_module', NULL, 9, 'DUP-1', 'B', 48, 'test', '2026')`);
    const bat = `INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count,
      nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id, deactivated_at) VALUES`;
    handle.exec(`${bat} (42, 8, 'SBS 190F', 'VRLA', 12, 6, 190, 560, 125, 316, 'ebatt', NULL),
      (43, 8, 'GONE-1', 'VRLA', 12, 6, 100, 300, 100, 200, 'ebatt', 1700000000),
      (44, 8, 'TENANT-1', 'VRLA', 12, 6, 100, 300, 100, 200, 'org_x', NULL)`);
    d1 = sqliteD1(handle);
  });

  afterEach(() => handle.close());

  it("should resolve the global 0080-shaped rectifier and the active ebatt battery", async () => {
    const refs = await resolveDcProductRefs(d1, row());
    expect(refs.charger).toEqual({ componentId: "eltek-flatpack-s-48-1000-he", voltageDc: 48 });
    expect(refs.battery).toMatchObject({ batteryId: "42", manufacturer: "EnerSys", depthMm: 560 });
  });

  it("should drop the manufacturer filter when manufacturerId is null, and null an ambiguous model", async () => {
    expect((await resolveDcProductRefs(d1, row({ manufacturerId: null }))).charger?.componentId).toBe(
      "eltek-flatpack-s-48-1000-he",
    );
    expect((await resolveDcProductRefs(d1, row({ manufacturerId: null, chargerModel: "DUP-1" }))).charger).toBeNull();
    expect((await resolveDcProductRefs(d1, row({ chargerModel: "DUP-1" }))).charger?.componentId).toBe("dup-a");
    expect((await resolveDcProductRefs(d1, row({ manufacturerId: 9 }))).charger).toBeNull();
  });

  it("should not resolve a deactivated or tenant-scoped battery", async () => {
    expect((await resolveDcProductRefs(d1, row({ batteryModel: "GONE-1" }))).battery).toBeNull();
    expect((await resolveDcProductRefs(d1, row({ batteryModel: "TENANT-1" }))).battery).toBeNull();
  });
});
