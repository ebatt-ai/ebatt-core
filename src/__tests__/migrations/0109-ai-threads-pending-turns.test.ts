/**
 * EBATT-792 Sprint 1 — migration 0109 adds `ai_threads.pending_turns` (owner ruling OD-2).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON` and stub parents for the FKs declared by 0050.
 *
 * Proves: additive-only SQL (M1), the column shape (M2), existing rows untouched at 0 with every
 * other column identical (M3), the column is writable (M4), and NULL is rejected (M5).
 * Does NOT prove: production state — the operator applies 0109 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0109_ai-threads-pending-turns.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

let db: SqliteDb;
let before: Row[];
const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const snapshot = (): Row[] => rows("SELECT * FROM ai_threads ORDER BY id");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE project_contexts (id TEXT PRIMARY KEY)");
  db.exec("INSERT INTO tenants (id) VALUES ('t-1')");
  db.exec("INSERT INTO users (id) VALUES ('u-1')");
  db.exec("INSERT INTO project_contexts (id) VALUES ('p-1')");
  db.exec(read("0050_ai-chat-history.sql"));
  db.exec(
    "INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, total_turns) " +
      "VALUES ('th-1', 't-1', 'u-1', 'p-1', 7)",
  );
  before = snapshot();
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-792 Sprint 1 — migration 0109 ai_threads.pending_turns", () => {
  it("M1: should be the only 0109 file and add exactly one column", () => {
    expect(readdirSync(dir).filter((f) => f.startsWith("0109"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE ai_threads ADD COLUMN pending_turns INTEGER NOT NULL DEFAULT 0;",
    );
    expect(flat).not.toMatch(/\b(DROP|INSERT|UPDATE|REFERENCES)\b/i);
  });

  it("M2: should give pending_turns type INTEGER, not null, default 0", () => {
    const info = rows("PRAGMA table_info(ai_threads)").filter((c) => c.name === "pending_turns");
    expect(info.map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value })))
      .toEqual([{ name: "pending_turns", type: "INTEGER", notnull: 1, dflt_value: "0" }]);
  });

  it("M3: should leave the pre-existing row at 0 with every other column unchanged", () => {
    const after = snapshot();
    expect(after).toHaveLength(1);
    const { pending_turns, ...rest } = after[0];
    expect(pending_turns).toBe(0);
    expect(rest).toEqual(before[0]);
  });

  it("M4: should accept an increment on the existing row", () => {
    db.exec("UPDATE ai_threads SET pending_turns = pending_turns + 1 WHERE id = 'th-1'");
    expect(rows("SELECT pending_turns FROM ai_threads WHERE id = 'th-1'")).toEqual([
      { pending_turns: 1 },
    ]);
  });

  it("M5: should reject an explicit NULL (archived, so the active-per-project index is not the error)", () => {
    // M-1 (Sprint 1 review): an 'active' second row would also throw on the unique
    // active-per-project index, so this case would pass without NOT NULL. Archived, only the
    // NULL constraint can fail.
    expect(() =>
      db.exec(
        "INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, pending_turns) " +
          "VALUES ('th-2', 't-1', 'u-1', 'p-1', 'archived', NULL)",
      ),
    ).toThrow(/NOT NULL constraint failed: ai_threads\.pending_turns/);
  });
});
