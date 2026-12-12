/**
 * EBATT-851 Sprint 1 — migration 0112 adds the three copy-outcome columns to `interview_responses`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts). 0100 runs first and a
 * response row is seeded, then 0112 applies, so the additive change is measured against an existing
 * row. Proves: additive only, the three columns are last, in SPEC order, TEXT nullable with no
 * default, and the pre-existing values are unchanged. Does NOT prove production state: the operator
 * applies 0112 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0112_interview-copy-email-outcome.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

let db: SqliteDb;
let before: Row[];
let beforeRow: Row;

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(interview_responses)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("0100_interview-capture-core.sql"));
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
      VALUES ('icoh-1', 'invited', 'A4', 'RA synthetic cohort', 'u-1');
    INSERT INTO interview_respondents (id, cohort_id, source)
      VALUES ('irsp-1', 'icoh-1', 'operator_entry');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
      VALUES ('ires-1', 'irsp-1', 'A4', 'A4@2', 'complete');
  `);
  before = tableInfo();
  beforeRow = rows("SELECT * FROM interview_responses WHERE id = 'ires-1'")[0];
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-851 Sprint 1 — migration 0112 interview copy-email outcome", () => {
  it("M1: should be the only 0112 file and add three columns, additively", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0112"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE interview_responses ADD COLUMN copy_email_status TEXT; " +
        "ALTER TABLE interview_responses ADD COLUMN copy_email_address TEXT; " +
        "ALTER TABLE interview_responses ADD COLUMN copy_email_at TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|REFERENCES|CHECK)\b/i);
  });

  it("M2: should append the three columns last, in SPEC order, as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 3);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(-3).map((column) => column.name)).toEqual([
      "copy_email_status", "copy_email_address", "copy_email_at",
    ]);
    for (const column of after.slice(-3)) {
      expect(column.type).toBe("TEXT");
      expect(column.notnull).toBe(0);
      expect(column.dflt_value).toBeNull();
    }
  });

  it("M3: should leave a pre-existing response row's values unchanged and the new columns NULL", () => {
    const afterRow = rows("SELECT * FROM interview_responses WHERE id = 'ires-1'")[0];
    const { copy_email_status, copy_email_address, copy_email_at, ...unchanged } = afterRow;
    expect(unchanged).toEqual(beforeRow);
    expect({ copy_email_status, copy_email_address, copy_email_at }).toEqual({
      copy_email_status: null, copy_email_address: null, copy_email_at: null,
    });
  });
});
