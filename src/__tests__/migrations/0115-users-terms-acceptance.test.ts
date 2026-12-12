/**
 * EBATT-871 Sprint 1 — migration 0115 records terms acceptance on `users`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts). The base table is
 * sliced from 0038a_users-role-expert-rebuild.sql (the last `users` rebuild) rather than copied by
 * hand, so a future rebuild is measured against the real shape. A pre-existing row is seeded, then
 * 0115 applies. Proves: additive only, both columns last, TEXT nullable with no default, a
 * pre-existing row keeps its values and reads both new columns NULL, and a new row stores both
 * values verbatim. Does NOT prove production state: the operator applies 0115 remotely at the
 * deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const FILE = "0115_users-terms-acceptance.sql";

const sql = read(FILE);
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The last `users` rebuild's real `CREATE TABLE users_new (...), renamed to `users`. */
const m38a = read("0038a_users-role-expert-rebuild.sql");
const ddlStart = m38a.indexOf("CREATE TABLE users_new (");
const ddlEnd = m38a.indexOf("\n);", ddlStart) + 3;
const usersDdl = m38a.slice(ddlStart, ddlEnd).replace("users_new", "users");

let db: SqliteDb;
let before: Row[];
let beforeRow: Row;

const rows = (query: string): Row[] => db.prepare(query).all() as unknown as Row[];
const tableInfo = (): Row[] => rows("PRAGMA table_info(users)");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(usersDdl);
  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type)
      VALUES ('u-1', 'old@example.com', 'example.com', 'business');
  `);
  before = tableInfo();
  beforeRow = rows("SELECT * FROM users WHERE id = 'u-1'")[0];
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-871 Sprint 1 — migration 0115 users terms acceptance", () => {
  it("M1: should be the only 0115 file and add two columns, additively", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0115"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE users ADD COLUMN terms_version TEXT; " +
        "ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|DELETE|INSERT|UPDATE|CHECK|DEFAULT|REFERENCES)\b/i);
  });

  it("M2: should append the two columns last, in SPEC order, as nullable TEXT with no default", () => {
    const after = tableInfo();
    expect(after).toHaveLength(before.length + 2);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(-2).map((column) => column.name)).toEqual([
      "terms_version",
      "terms_accepted_at",
    ]);
    for (const column of after.slice(-2)) {
      expect(column.type).toBe("TEXT");
      expect(column.notnull).toBe(0);
      expect(column.dflt_value).toBeNull();
    }
  });

  it("M3: should leave a pre-existing row's values unchanged and the new columns NULL", () => {
    const afterRow = rows("SELECT * FROM users WHERE id = 'u-1'")[0];
    const { terms_version, terms_accepted_at, ...unchanged } = afterRow;
    expect(unchanged).toEqual(beforeRow);
    expect(terms_version).toBeNull();
    expect(terms_accepted_at).toBeNull();
  });

  it("M4: should store a new row's terms version and acceptance time verbatim", () => {
    const acceptedAt = "2026-12-03T09:30:00.000Z";
    db.exec(`
      INSERT INTO users
        (id, email, email_domain, domain_type, terms_version, terms_accepted_at)
        VALUES ('u-2', 'new@example.com', 'example.com', 'business', 'terms@1', '${acceptedAt}');
    `);
    const row = rows(
      "SELECT terms_version, terms_accepted_at FROM users WHERE id = 'u-2'",
    )[0];
    expect(row.terms_version).toBe("terms@1");
    expect(row.terms_accepted_at).toBe(acceptedAt);
  });
});
