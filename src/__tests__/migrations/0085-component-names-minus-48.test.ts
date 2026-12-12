/**
 * EBATT-BUGFIX-1657 (ebatt#1657): migration 0085 rewrites "negative 48 VDC" to "-48 VDC" in the
 * name of global power_components rows only.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the spec
 * asks that every other column and row stays byte-identical, which only a real database shows.
 * Applies 0079 and 0080 as written, adds one tenant-owned row carrying the old text, then 0085.
 * NOT Runtime Acceptance: RA-1657a (scripts/verify-ebatt-bugfix-1657-minus-48.ts) runs on a preview.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (name: string): string => readFileSync(join(dir, name), "utf-8");
const files = readdirSync(dir).filter((f) => /^\d{4}_component-names-minus-48\.sql$/.test(f));
const sql = files.length === 1 ? read(files[0]) : "";
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The five 0080 rows whose name says "negative 48 VDC" (literal copies of their ids). */
const AFFECTED_IDS = [
  "eltek-dist-1u-19in-12way-mcb-dual",
  "eltek-dist-1u-19in-12way-mcb-dual-lvld",
  "eltek-dist-1u-19in-12way-mcb-single",
  "eltek-dist-1u-19in-12way-mcb-single-lvld",
  "eltek-dist-1u-19in-22way-mcb",
];
const TENANT_ROW_ID = "t-neg48";
const SNAPSHOT = "SELECT * FROM power_components ORDER BY id";

let db: SqliteDb;
let before: Row[];

const byId = (rows: Row[]): Map<string, Row> => new Map(rows.map((r) => [String(r.id), r]));
const withoutName = (r: Row): Row => ({ ...r, name: undefined });

beforeEach(() => {
  db = openSqlite(":memory:");
  // Minimal stub: the real manufacturers table is built across 0003/0009/0045 and later ALTERs,
  // but 0079 only references manufacturers(id) and 0080 only writes/reads id, name, vendor_type.
  db.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, vendor_type TEXT);");
  db.exec(read("0079_power-components.sql"));
  db.exec(read("0080_power-components-seed.sql"));
  db.exec(
    "INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name, source_citation, data_vintage) " +
    `VALUES ('${TENANT_ROW_ID}', 'dc_distribution', 'tenant-x', (SELECT id FROM manufacturers WHERE name = 'Eltek'), 'T-1', ` +
    "'1U test, negative 48 VDC, tenant copy', 'tenant citation', 'test');",
  );
  before = db.prepare(SNAPSHOT).all();
});

afterEach(() => {
  db.close();
});

describe("migration 0085: global component names say -48 VDC (EBATT-BUGFIX-1657)", () => {
  it("should exist exactly once under migrations/", () => {
    expect(files).toHaveLength(1);
  });

  it("should leave no global row whose name contains 'negative 48'", () => {
    db.exec(sql);
    const [count] = db.prepare(
      "SELECT COUNT(*) AS n FROM power_components WHERE tenant_id IS NULL AND name LIKE '%negative 48%'",
    ).all();
    expect(count.n).toBe(0);
  });

  it("should rename exactly the five seeded Eltek distribution rows to '-48 VDC'", () => {
    db.exec(sql);
    const old = byId(before);
    const changed = db.prepare(SNAPSHOT).all()
      .filter((r) => r.name !== old.get(String(r.id))?.name)
      .map((r) => String(r.id));
    expect(changed).toEqual(AFFECTED_IDS);
    const after = byId(db.prepare(SNAPSHOT).all());
    for (const id of AFFECTED_IDS) {
      const prev = String(old.get(id)?.name);
      expect(prev).toContain("negative 48 VDC");
      expect(after.get(id)?.name).toBe(prev.replace("negative 48 VDC", "-48 VDC"));
    }
    expect(after.get("eltek-dist-1u-19in-12way-mcb-dual")?.name).toBe(
      '1U 19" MCB distribution, -48 VDC, 12-way MCB, dual feed (A: 6 positions, B: 6 positions)',
    );
  });

  it("should keep every other column and every other row byte-identical", () => {
    db.exec(sql);
    const after = db.prepare(SNAPSHOT).all();
    expect(after).toHaveLength(before.length);
    after.forEach((row, i) => {
      if (AFFECTED_IDS.includes(String(row.id))) expect(withoutName(row)).toStrictEqual(withoutName(before[i]));
      else expect(row).toStrictEqual(before[i]);
    });
    const rows = byId(after);
    for (const id of AFFECTED_IDS) {
      expect(String(rows.get(id)?.source_citation)).toContain("(Negative 48VDC)");
      expect(rows.get(id)?.voltage_dc).toBe(48);
    }
  });

  it("should leave a tenant-owned row carrying the old text untouched", () => {
    db.exec(sql);
    const prev = byId(before).get(TENANT_ROW_ID);
    expect(prev?.name).toBe("1U test, negative 48 VDC, tenant copy");
    expect(byId(db.prepare(SNAPSHOT).all()).get(TENANT_ROW_ID)).toStrictEqual(prev);
  });

  it("should be idempotent", () => {
    db.exec(sql);
    const first = db.prepare(SNAPSHOT).all();
    db.exec(sql);
    expect(db.prepare(SNAPSHOT).all()).toStrictEqual(first);
  });

  it("should only UPDATE name on global rows", () => {
    expect(flat).toBe(
      "UPDATE power_components SET name = replace(name, 'negative 48 VDC', '-48 VDC') " +
      "WHERE tenant_id IS NULL AND name LIKE '%negative 48 VDC%';",
    );
    expect(flat.match(/\bUPDATE\b/gi)).toHaveLength(1);
    expect(flat).not.toMatch(/\b(ALTER|DROP|DELETE|INSERT|CREATE)\b/i);
    expect(flat).not.toMatch(/source_citation|voltage_dc/);
  });

  it("should record the frozen-path approval in the header", () => {
    expect(sql).toContain("frozen path");
    expect(sql).toContain("operator approves");
  });
});
