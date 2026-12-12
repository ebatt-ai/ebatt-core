/**
 * EBATT-874 Sprint 1 — migration 0118 adds `lead_releases` and the clause-7 release columns to
 * `quote_letters`. Real SQLite (Node 22 `node:sqlite`). 0117's real DDL runs first, a letter row is
 * seeded, then 0118 applies, so the additive change is measured against an existing row.
 * Does NOT prove production state: the operator applies 0118 remotely at the deploy gate.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const FILE = "0118_lead-releases.sql";

const LEAD_RELEASE_COLUMNS = [
  "id",
  "quote_id",
  "vendor_kind",
  "vendor_ref",
  "vendor_org_id",
  "buyer_name",
  "buyer_company",
  "buyer_email",
  "buyer_address",
  "buyer_phone",
  "consent_text_version",
  "agreed_by_name",
  "agreed_by_title",
  "agreed_at",
  "created_at",
];

const QUOTE_LETTER_ADDED = [
  "buyer_name",
  "buyer_company",
  "buyer_email",
  "buyer_address",
  "buyer_phone",
  "end_date",
  "vendor_agreed_at",
  "vendor_email_sent_at",
  "vendor_email_attempts",
  "vendor_email_last_attempt_at",
  "vendor_email_last_error",
  "vendor_reminder_claimed_at",
  "vendor_reminder_sent_at",
  "doc_register_id",
];

const INSERT_LETTER = `INSERT INTO quote_letters
  (id, quote_id, response_id, template_version, body_text, body_sha256,
   signatory_name, signatory_title, authority_confirmed, consent_text_version, authorised_at)
  VALUES ('letter-1', 'quote-1', 'resp-1', 'loi@1', 'loi-body', 'sha-body',
          'Ada Buyer', 'Procurement Lead', 1, 'loi-authority@1', '2026-12-03T10:00:00Z')`;

let sqlite: SqliteDb;

const rows = (query: string): Row[] => sqlite.prepare(query).all() as unknown as Row[];
const columns = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

function applyUpTo0117(): void {
  sqlite.exec(migrationSql("quote-letters"));
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-874 Sprint 1 — migration 0118 lead releases", () => {
  it("M1: should be the only 0118 file and add no CHECK or rebuild", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0118"))).toEqual([FILE]);
    const sql = migrationSql("lead-releases");
    const ddl = sql.replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(DROP|DELETE|INSERT|UPDATE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE lead_releases/);
    expect(ddl).toMatch(/\)\s*STRICT\s*;/);
  });

  it("M2: creates lead_releases with every clause-7 release column", () => {
    applyUpTo0117();
    sqlite.exec(migrationSql("lead-releases"));

    expect(columns("lead_releases").map((column) => column.name)).toEqual(LEAD_RELEASE_COLUMNS);
  });

  it("M3: the unique index rejects a second release for the same quote and vendor", () => {
    applyUpTo0117();
    sqlite.exec(migrationSql("lead-releases"));

    const insert = (id: string, kind: string, ref: string): void =>
      sqlite.exec(`INSERT INTO lead_releases
        (id, quote_id, vendor_kind, vendor_ref, buyer_name, buyer_company, buyer_email,
         consent_text_version, agreed_by_name, agreed_by_title, agreed_at)
        VALUES ('${id}', 'quote-1', '${kind}', '${ref}', 'Ada', 'Analytical Engines',
                'ada@example.com', 'loi-clause7@1', 'Sam Supplier', 'Director',
                '2026-12-03T11:00:00Z')`);

    insert("release-1", "manufacturer", "42");
    expect(() => insert("release-2", "manufacturer", "42")).toThrow(/UNIQUE/i);
    insert("release-3", "manufacturer", "43");
    insert("release-4", "org", "42");
    expect(rows("SELECT COUNT(*) AS n FROM lead_releases")[0].n).toBe(3);

    const indexes = rows("PRAGMA index_list(lead_releases)");
    const unique = indexes.find((row) => row.name === "idx_lead_releases_quote_vendor");
    expect(unique?.unique).toBe(1);
  });

  it("M4: appends the fourteen columns to quote_letters, leaving the original twelve first", () => {
    applyUpTo0117();
    const before = columns("quote_letters");
    sqlite.exec(migrationSql("lead-releases"));
    const after = columns("quote_letters");

    expect(before).toHaveLength(12);
    expect(after).toHaveLength(26);
    expect(after.slice(0, 12)).toEqual(before);
    expect(after.slice(12).map((column) => column.name)).toEqual(QUOTE_LETTER_ADDED);

    for (const column of after.slice(12)) {
      if (column.name === "vendor_email_attempts") {
        expect(column.type).toBe("INTEGER");
        expect(column.notnull).toBe(1);
        expect(column.dflt_value).toBe("0");
      } else {
        expect(column.type).toBe("TEXT");
        expect(column.notnull).toBe(0);
        expect(column.dflt_value).toBeNull();
      }
    }
  });

  it("M5: leaves a pre-existing letter row unchanged; new columns read NULL and 0 attempts", () => {
    applyUpTo0117();
    sqlite.exec(INSERT_LETTER);
    const beforeRow = rows("SELECT * FROM quote_letters WHERE id = 'letter-1'")[0];

    sqlite.exec(migrationSql("lead-releases"));

    const afterRow = rows("SELECT * FROM quote_letters WHERE id = 'letter-1'")[0];
    const added = Object.fromEntries(QUOTE_LETTER_ADDED.map((name) => [name, afterRow[name]]));
    const { ...unchanged } = afterRow;
    for (const name of QUOTE_LETTER_ADDED) delete unchanged[name];

    expect(unchanged).toEqual(beforeRow);
    expect(afterRow.vendor_email_attempts).toBe(0);
    for (const name of QUOTE_LETTER_ADDED.filter((n) => n !== "vendor_email_attempts")) {
      expect(added[name]).toBeNull();
    }
  });
});
