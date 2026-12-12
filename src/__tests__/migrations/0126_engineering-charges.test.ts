/**
 * EBATT-894 Sprint 1: migration 0126 adds the three engineering-charge tables, four indexes and
 * one partial unique index. Additive only: no CHECK (the 0081 house rule), no DROP, no ALTER,
 * no UPDATE, no INSERT and no backfill.
 *
 * Real SQLite (`openSqlite(":memory:")`) with one-column stub parents (the 0125 test's composition
 * style), then 0126. `node:sqlite` enables foreign keys by default, so the partial-index inserts
 * turn enforcement off for that one test; `PRAGMA foreign_key_list` works either way. Does NOT
 * prove production state (the operator applies 0126 remotely).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { OPEN_CHARGE_STATUSES } from "@/lib/engineering-charge/types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql = migration("engineering-charges");
/** Comment-stripped SQL, for the "additive only" assertions. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const STUB_PARENTS = [
  "CREATE TABLE quote_requests (id TEXT PRIMARY KEY)",
  "CREATE TABLE tenants (id TEXT PRIMARY KEY)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY)",
  "CREATE TABLE quotes (id TEXT PRIMARY KEY)",
];

const CHARGE_COLUMNS = [
  "id", "rfq_id", "site_id", "vendor_org_id", "buyer_org_id", "buyer_user_id", "status",
  "buyer_note", "amount_minor", "currency", "vendor_terms", "waiver_basis", "waiver_note",
  "accepted_amount_minor", "accepted_currency", "accepted_wording_version", "accepted_at",
  "buyer_contact_email", "contact_consent_version", "received_amount_minor", "received_currency",
  "received_at", "delivered_quote_id", "credited_amount_minor", "credited_currency", "closed_note",
  "created_at", "updated_at",
];

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all();

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-894 — migration 0126 engineering-charge tables", () => {
  it("1: engineering_charges lists exactly the 28 EngineeringChargeRow columns in order", () => {
    const names = rows("PRAGMA table_info(engineering_charges)").map((row) => String(row.name));
    expect(names).toEqual(CHARGE_COLUMNS);
  });

  it("2: all three tables are STRICT, and the SQL is additive only", () => {
    for (const table of ["engineering_charges", "engineering_charge_events", "engineering_charge_defaults"]) {
      const master = rows(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`)[0];
      expect(String(master?.sql ?? "").trim().endsWith("STRICT")).toBe(true);
    }
    for (const forbidden of [/\bCHECK\b/i, /\bDROP\b/i, /\bALTER\b/i, /\bUPDATE\b/i, /\bINSERT\b/i]) {
      expect(flat).not.toMatch(forbidden);
    }
  });

  it("3: no column of the three tables names a fee, commission, stripe, payment or invoice (R1)", () => {
    for (const table of ["engineering_charges", "engineering_charge_events", "engineering_charge_defaults"]) {
      const names = rows(`PRAGMA table_info(${table})`).map((row) => String(row.name));
      for (const name of names) expect(name).not.toMatch(/fee|commission|stripe|payment|invoice/i);
    }
  });

  it("4: the partial unique index refuses a second open row and permits closed rows", () => {
    // Stub parents are not seeded; turn enforcement off so only the unique index is exercised.
    db.exec("PRAGMA foreign_keys = OFF");
    const insert = (id: string, status: string): void => {
      db.exec(
        `INSERT INTO engineering_charges
           (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status)
         VALUES ('${id}', 'rfq_1', 'site_1', 'org_v', 'org_b', 'user_b', '${status}')`,
      );
    };
    insert("ec_1", "requested");
    expect(() => insert("ec_2", "requested")).toThrow(/UNIQUE constraint failed/);
    insert("ec_3", "declined");
    insert("ec_4", "withdrawn");
    insert("ec_5", "withdrawn");
    const count = rows("SELECT count(*) AS n FROM engineering_charges")[0];
    expect(Number(count?.n)).toBe(4);
  });

  it("5: foreign keys name their parent tables", () => {
    const chargeParents = new Set(
      rows("PRAGMA foreign_key_list(engineering_charges)").map((row) => String(row.table)),
    );
    expect(chargeParents).toEqual(new Set(["quote_requests", "tenants", "organisations", "users", "quotes"]));
    const eventParents = new Set(
      rows("PRAGMA foreign_key_list(engineering_charge_events)").map((row) => String(row.table)),
    );
    expect(eventParents).toEqual(new Set(["engineering_charges", "users"]));
  });

  it("6: idx_engineering_charges_open covers exactly OPEN_CHARGE_STATUSES", () => {
    const list = sql.match(/WHERE\s+status\s+IN\s*\(([^)]*)\)/i);
    if (!list) throw new Error("WHERE status IN (…) not found");
    const statuses = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(new Set(statuses)).toEqual(new Set(OPEN_CHARGE_STATUSES));
  });
});
