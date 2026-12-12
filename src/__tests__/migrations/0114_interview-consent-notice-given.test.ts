/**
 * EBATT-852 Sprint 1 — migration 0114 adds the notice-given columns to `interview_consents`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts). 0100 runs first and a
 * consent row is seeded, then 0114 applies, so the additive change is measured against an existing
 * row. Proves: additive only, the two columns are last, in SPEC order, TEXT nullable with no
 * default, a pre-existing row keeps its values and reads NULL, and a self row differs from an
 * operator row. Does NOT prove production state: the operator applies 0114 remotely at the deploy
 * gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0114_interview-consent-notice-given.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

let db: SqliteDb;
let before: Row[];
let beforeRow: Row;

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(interview_consents)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("0100_interview-capture-core.sql"));
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
      VALUES ('icoh-1', 'invited', 'A4', 'RA synthetic cohort', 'u-1');
    INSERT INTO interview_respondents (id, cohort_id, source)
      VALUES ('irsp-1', 'icoh-1', 'operator_entry');
    INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
      VALUES ('icons-1', 'irsp-1', 'consent@1', '["form"]', 'self');
  `);
  before = tableInfo();
  beforeRow = rows("SELECT * FROM interview_consents WHERE id = 'icons-1'")[0];
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-852 Sprint 1 — migration 0114 interview consent notice-given", () => {
  it("M1: should be the only 0114 file and add two columns, additively", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0114"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE interview_consents ADD COLUMN notice_given_method TEXT; " +
        "ALTER TABLE interview_consents ADD COLUMN notice_given_at TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|REFERENCES|CHECK)\b/i);
  });

  it("M2: should append the two columns last, in SPEC order, as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 2);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(-2).map((column) => column.name)).toEqual([
      "notice_given_method", "notice_given_at",
    ]);
    for (const column of after.slice(-2)) {
      expect(column.type).toBe("TEXT");
      expect(column.notnull).toBe(0);
      expect(column.dflt_value).toBeNull();
    }
  });

  it("M3: should leave a pre-existing consent row's values unchanged and the new columns NULL", () => {
    const afterRow = rows("SELECT * FROM interview_consents WHERE id = 'icons-1'")[0];
    const { notice_given_method, notice_given_at, ...unchanged } = afterRow;
    expect(unchanged).toEqual(beforeRow);
    expect({ notice_given_method, notice_given_at }).toEqual({
      notice_given_method: null, notice_given_at: null,
    });
  });

  it("M4: should store the method and date on an operator row and leave a self row NULL", () => {
    db.exec(`
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, recorded_by,
         notice_given_method, notice_given_at)
      VALUES ('icons-self', 'irsp-1', 'consent@2', '["form"]', 'self', NULL, NULL, NULL);
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, recorded_by,
         notice_given_method, notice_given_at)
      VALUES ('icons-operator', 'irsp-1', 'consent@2-live', '[]', 'operator_attested', 'u-1',
              'read_aloud', '2026-12-01');
    `);
    const self = rows("SELECT * FROM interview_consents WHERE id = 'icons-self'")[0];
    const operator = rows("SELECT * FROM interview_consents WHERE id = 'icons-operator'")[0];
    expect({ self: self.notice_given_method, selfDate: self.notice_given_at }).toEqual({
      self: null, selfDate: null,
    });
    expect({
      method: operator.notice_given_method,
      date: operator.notice_given_at,
      consent: operator.method,
    }).toEqual({ method: "read_aloud", date: "2026-12-01", consent: "operator_attested" });
  });
});
