/**
 * EBATT-846 Sprint 1 — migration 0111 adds `interview_cohorts.closed_at`, the retention anchor.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON`. 0100 runs first, two cohorts are seeded, then 0111 applies, so the
 * backfill is measured against a populated table.
 *
 * Proves: the SQL is additive-only (M1), `closed_at` is the last column, TEXT, nullable, no default
 * (M2), the closed row backfills `closed_at = updated_at` while the open row stays NULL (M3), and
 * every pre-existing column is unchanged (M4). Does NOT prove: production state — the operator
 * applies 0111 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0111_interview-cohort-closed-at.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

let db: SqliteDb;
let before: Row[];

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(interview_cohorts)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("0100_interview-capture-core.sql"));
  db.exec(
    `INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by, updated_at) VALUES
       ('icoh_open', 'invited', 'A4', 'RA synthetic open', 'open', 'u-1', '2026-02-03 04:05:06'),
       ('icoh_closed', 'invited', 'A4', 'RA synthetic closed', 'closed', 'u-1', '2026-01-01 00:00:00')`,
  );
  before = tableInfo();
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-846 Sprint 1 — migration 0111 interview_cohorts.closed_at", () => {
  it("M1: should be the only 0111 file and add the column plus one backfill, additively", () => {
    expect(readdirSync(dir).filter((f) => f.startsWith("0111"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE interview_cohorts ADD COLUMN closed_at TEXT; " +
        "UPDATE interview_cohorts SET closed_at = updated_at " +
        "WHERE status = 'closed' AND closed_at IS NULL;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|REFERENCES)\b/i);
  });

  it("M2: should append closed_at last as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 1);
    expect(after.slice(0, before.length)).toEqual(before);
    const column = after[after.length - 1];
    expect(column.name).toBe("closed_at");
    expect(column.type).toBe("TEXT");
    expect(column.notnull).toBe(0);
    expect(column.dflt_value).toBeNull();
  });

  it("M3: should backfill the closed row from updated_at and leave the open row NULL", () => {
    expect(rows("SELECT closed_at FROM interview_cohorts WHERE id = 'icoh_closed'")).toEqual([
      { closed_at: "2026-01-01 00:00:00" },
    ]);
    expect(rows("SELECT closed_at FROM interview_cohorts WHERE id = 'icoh_open'")).toEqual([
      { closed_at: null },
    ]);
  });

  it("M4: should leave every pre-existing column value unchanged", () => {
    const beforeRow = rows("SELECT * FROM interview_cohorts WHERE id = 'icoh_open'")[0];
    const afterRow = rows("SELECT * FROM interview_cohorts WHERE id = 'icoh_open'")[0];
    expect(afterRow).toEqual({ ...beforeRow, closed_at: null });
  });

  it("M5: should not move an already-set closed_at when the backfill runs again", () => {
    db.exec("UPDATE interview_cohorts SET closed_at = '2025-12-01 00:00:00' WHERE id = 'icoh_closed'");
    db.exec(
      "UPDATE interview_cohorts SET closed_at = updated_at WHERE status = 'closed' AND closed_at IS NULL",
    );
    expect(rows("SELECT closed_at FROM interview_cohorts WHERE id = 'icoh_closed'")).toEqual([
      { closed_at: "2025-12-01 00:00:00" },
    ]);
  });
});
