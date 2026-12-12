/**
 * EBATT-866 Sprint 1 — migration 0116 adds the buyer's public identity snapshot to `quote_requests`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts). 0072's real
 * `quote_requests` DDL runs first and a row is seeded, then 0116 applies, so the additive change is
 * measured against an existing row. Proves: additive only, the two columns are last, TEXT nullable
 * with no default, and a pre-existing row keeps its values and reads both new columns NULL.
 * Does NOT prove production state: the operator applies 0116 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0116_quote-buyer-identity.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = read("0072_quote-requests-source-type-codification.sql");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

let db: SqliteDb;
let before: Row[];
let beforeRow: Row;

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(quote_requests)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
  `);
  db.exec(quoteRequestsDdl);
  db.exec(`
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status)
      VALUES ('qr-1', 'u-1', 'RA synthetic RFQ', 'manual', 1, 'draft');
  `);
  before = tableInfo();
  beforeRow = rows("SELECT * FROM quote_requests WHERE id = 'qr-1'")[0];
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-866 Sprint 1 — migration 0116 quote buyer identity", () => {
  it("M1: should be the only 0116 file and add two columns, additively", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0116"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE quote_requests ADD COLUMN buyer_name TEXT; " +
        "ALTER TABLE quote_requests ADD COLUMN buyer_company TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|CHECK|DEFAULT)\b/i);
  });

  it("M2: should append the two columns last, in SPEC order, as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 2);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(-2).map((column) => column.name)).toEqual([
      "buyer_name",
      "buyer_company",
    ]);
    for (const column of after.slice(-2)) {
      expect(column.type).toBe("TEXT");
      expect(column.notnull).toBe(0);
      expect(column.dflt_value).toBeNull();
    }
  });

  it("M3: should leave a pre-existing RFQ row's values unchanged and the new columns NULL", () => {
    const afterRow = rows("SELECT * FROM quote_requests WHERE id = 'qr-1'")[0];
    const { buyer_name, buyer_company, ...unchanged } = afterRow;
    expect(unchanged).toEqual(beforeRow);
    expect(buyer_name).toBeNull();
    expect(buyer_company).toBeNull();
  });
});
