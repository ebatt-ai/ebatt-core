/**
 * EBATT-853 Sprint 1 — migration 0113 adds the two flow columns to `interview_messages`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts). 0100 and 0101 run
 * first and a message row is seeded, then 0113 applies, so the additive change is measured against
 * an existing row. Proves: additive only, the two columns are last, in SPEC order, TEXT nullable
 * with no default, and the pre-existing row's values are unchanged. Does NOT prove production
 * state: the operator applies 0113 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0113_interview-message-flow.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

let db: SqliteDb;
let before: Row[];
let beforeRow: Row;

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(interview_messages)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(read("0100_interview-capture-core.sql"));
  db.exec(read("0101_interview-capture-transcript-artefacts.sql"));
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
      VALUES ('icoh-853', 'invited', 'A4', 'RA synthetic cohort', 'u-1');
    INSERT INTO interview_respondents (id, cohort_id, source)
      VALUES ('irsp-853', 'icoh-853', 'operator_entry');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
      VALUES ('ires-853', 'irsp-853', 'A4', 'A4@2', 'in_progress');
    INSERT INTO interview_messages (id, response_id, seq, role, content, model_id, tool_calls_json)
      VALUES ('imsg-853', 'ires-853', 1, 'respondent', 'stored before 0113', 'model-x', '[{"toolName":"t"}]');
  `);
  before = tableInfo();
  beforeRow = rows("SELECT * FROM interview_messages WHERE id = 'imsg-853'")[0];
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-853 Sprint 1 — migration 0113 interview message flow", () => {
  it("M1: should be the only 0113 file and add two columns, additively", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0113"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE interview_messages ADD COLUMN question_id TEXT; " +
        "ALTER TABLE interview_messages ADD COLUMN kind TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|REFERENCES|CHECK)\b/i);
  });

  it("M2: should append the two columns last, in SPEC order, as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 2);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(-2).map((column) => column.name)).toEqual(["question_id", "kind"]);
    for (const column of after.slice(-2)) {
      expect(column.type).toBe("TEXT");
      expect(column.notnull).toBe(0);
      expect(column.dflt_value).toBeNull();
    }
  });

  it("M3: should leave a pre-existing message row's values unchanged and the new columns NULL", () => {
    const afterRow = rows("SELECT * FROM interview_messages WHERE id = 'imsg-853'")[0];
    const { question_id, kind, ...unchanged } = afterRow;
    expect(unchanged).toEqual(beforeRow);
    expect({ question_id, kind }).toEqual({ question_id: null, kind: null });
  });
});
