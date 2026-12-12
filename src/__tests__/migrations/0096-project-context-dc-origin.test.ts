/**
 * EBATT-684 Sprint 1 (ADR-055 decision 2): migration 0096 adds the project's DC origin pair,
 * `dc_origin_standard_system_id` and `dc_origin_standard_system_version`, to project_contexts.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON`. The table is 0027's DDL, which executes standalone.
 *
 * Proves: additive-only SQL (M1), the column shape (M2), existing rows untouched and NULL (M3,
 * snapshot, not meta.changes), the columns are writable (M4), no foreign key (M5).
 * Does NOT prove: production state (the operator applies 0096 remotely; probe tier-escalation,
 * Sprint 6).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0096_project-context-dc-origin.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
const NEW_COLUMNS = ["dc_origin_standard_system_id", "dc_origin_standard_system_version"];

let db: SqliteDb;
let before: Row[];
const rows = (query: string): Row[] => db.prepare(query).all();
const snapshot = (): Row[] => rows("SELECT * FROM project_contexts ORDER BY id");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("0027_project-contexts.sql"));
  db.exec("INSERT INTO project_contexts (id, user_id, name) VALUES ('p-a', 'u-1', 'A'), ('p-b', 'u-1', 'B')");
  before = snapshot();
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-684 Sprint 1 — migration 0096 project DC origin", () => {
  it("M1: should be the only 0096 file and add exactly two nullable INTEGER columns", () => {
    expect(readdirSync(dir).filter((f) => f.startsWith("0096"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE project_contexts ADD COLUMN dc_origin_standard_system_id INTEGER; " +
        "ALTER TABLE project_contexts ADD COLUMN dc_origin_standard_system_version INTEGER;",
    );
    expect(flat).not.toMatch(/\b(DROP|REFERENCES|NOT NULL|DEFAULT|CHECK)\b/i);
  });

  it("M2: should give both columns type INTEGER, nullable, no default", () => {
    const info = rows("PRAGMA table_info(project_contexts)").filter((c) => NEW_COLUMNS.includes(String(c.name)));
    expect(info.map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value }))).toEqual([
      { name: NEW_COLUMNS[0], type: "INTEGER", notnull: 0, dflt_value: null },
      { name: NEW_COLUMNS[1], type: "INTEGER", notnull: 0, dflt_value: null },
    ]);
  });

  it("M3: should leave existing rows unchanged with a NULL origin pair", () => {
    const after = snapshot();
    expect(after).toHaveLength(2);
    after.forEach((row, i) => {
      const { dc_origin_standard_system_id, dc_origin_standard_system_version, ...rest } = row;
      expect(dc_origin_standard_system_id).toBeNull();
      expect(dc_origin_standard_system_version).toBeNull();
      expect(rest).toEqual(before[i]);
    });
  });

  it("M4: should store a written pair on one row only", () => {
    db.exec(
      "UPDATE project_contexts SET dc_origin_standard_system_id = 684001, " +
        "dc_origin_standard_system_version = 2 WHERE id = 'p-a'",
    );
    expect(rows(`SELECT id, ${NEW_COLUMNS.join(", ")} FROM project_contexts ORDER BY id`)).toEqual([
      { id: "p-a", dc_origin_standard_system_id: 684001, dc_origin_standard_system_version: 2 },
      { id: "p-b", dc_origin_standard_system_id: null, dc_origin_standard_system_version: null },
    ]);
  });

  it("M5: should create no foreign key", () => {
    expect(rows("PRAGMA foreign_key_list(project_contexts)")).toEqual([]);
  });
});
