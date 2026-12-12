/**
 * EBATT-664 (MT_P1A_S3R) Sprint 1: migration 0088 creates `markets`, `quotes` and `quote_lines`,
 * seeds the two Phase 1A statutory rates and creates three indexes (ADR-048, ADR-052).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: STRICT
 * typing, the UNIQUE constraint and the NO ACTION foreign keys only show their real behaviour in a
 * real engine. Every parent table is built from the earlier migrations' own DDL, so a drifted copy
 * cannot hide a missing column.
 *
 * Proves: additive-only DDL, the seed rows and their statutory values, STRICT/no-REAL shape,
 * NO ACTION FK parents, UNIQUE (quote_id, line_no), child-first deletes and the plain-INSERT seed.
 * Does NOT prove: production row counts or runtime behaviour (spec §8.A, Sprint 7).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

const files = readdirSync(dir).filter((f) => /^\d{4}_generic-quotes-markets\.sql$/.test(f));
const sql = files.length === 1 ? read(files[0]) : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 2). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/** 0072's real `quote_requests` table plus 0087's two appended columns (the live shape). */
const quoteRequestsDdl = extractDdl(
  "0072_quote-requests-source-type-codification.sql",
  "CREATE TABLE quote_requests_new (",
).replace("quote_requests_new", "quote_requests");
const alters0087 = read("0087_rfq-invitations.sql").match(/ALTER TABLE quote_requests[^;]+;/g) ?? [];

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);
const tableSql = (name: string): string =>
  rows(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ${lit(name)}`)[0]?.sql as string;

/** Creates the real parent tables and fixtures, then applies 0088. */
function applyMigration(): void {
  db.exec(extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
    "users_new",
    "users",
  ));
  db.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations ("));
  db.exec(extractDdl("0027_project-contexts.sql", "CREATE TABLE IF NOT EXISTS project_contexts ("));
  db.exec("CREATE TABLE quote_responses (id TEXT PRIMARY KEY);");
  db.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);");
  db.exec(quoteRequestsDdl);
  for (const alter of alters0087) db.exec(alter);

  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type) VALUES
      ('u_seller', 'seller@example.com', 'example.com', 'business'),
      ('u_buyer', 'buyer@example.com', 'example.com', 'business');
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('org_seller', 'seller-co', 'business', 'Seller Co'),
      ('org_buyer', 'buyer-co', 'business', 'Buyer Co');
    INSERT INTO quote_requests (id, user_id, title, source_type)
      VALUES ('qr_1', 'u_buyer', 'Rack refurbishment', 'manual');
  `);

  db.exec(sql);
}

function insertQuote(id: string): void {
  db.exec(`
    INSERT INTO quotes (id, seller_org_id, buyer_org_id, rfq_id, currency, market_id,
                        tax_name, tax_rate_bp, created_by)
    VALUES (${lit(id)}, 'org_seller', 'org_buyer', 'qr_1', 'AUD', 'AU', 'GST', 1000, 'u_seller');
  `);
}

function insertLine(id: string, quoteId: string, lineNo: number, sourcedFrom: string | null): void {
  db.exec(`
    INSERT INTO quote_lines (id, quote_id, line_no, kind, description, supplier_org_id,
                             sourced_from_line_id, quantity, unit_price_minor, line_total_minor,
                             tax_rate_bp, snapshot_json)
    VALUES (${lit(id)}, ${lit(quoteId)}, ${lineNo}, 'product', 'Battery rack', 'org_seller',
            ${sourcedFrom === null ? "NULL" : lit(sourcedFrom)}, 2, 100000, 200000, 1000, '{}');
  `);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigration();
});

afterEach(() => {
  db.close();
});

describe("migration 0088: markets, quotes and quote_lines (EBATT-664)", () => {
  it("should exist exactly once with a four-digit prefix and the _generic-quotes-markets suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_generic-quotes-markets\.sql$/);
  });

  it("should be additive only: no DROP, no scratch table, no CHECK, no rebuild of an existing table", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat).not.toMatch(/ALTER TABLE \S+ RENAME/i);
    expect(flat).not.toMatch(
      /CREATE TABLE (users|organisations|project_contexts|quote_requests|quote_responses|tenants|memberships|rfq_invitations)\b/i,
    );
    expect(flat.match(/CREATE TABLE /g) ?? []).toHaveLength(3);
  });

  it("seeds exactly two markets with the sourced non-default AU/NZ rates", () => {
    expect(count("SELECT COUNT(*) AS n FROM markets")).toBe(2);

    // Value and existence asserted together: a fallback rate never proves a row exists.
    expect(
      rows(`SELECT market_id, currency, tax_name, tax_rate_bp, effective_from, effective_to,
                   source_url
              FROM markets WHERE market_id = 'AU'`),
    ).toEqual([
      {
        market_id: "AU",
        currency: "AUD",
        tax_name: "GST",
        tax_rate_bp: 1000,
        effective_from: "2000-07-01",
        effective_to: null,
        source_url: expect.stringContaining("legislation.gov.au"),
      },
    ]);
    expect(
      rows(`SELECT market_id, currency, tax_name, tax_rate_bp, effective_from, effective_to,
                   source_url
              FROM markets WHERE market_id = 'NZ'`),
    ).toEqual([
      {
        market_id: "NZ",
        currency: "NZD",
        tax_name: "GST",
        tax_rate_bp: 1500,
        effective_from: "2010-10-01",
        effective_to: null,
        source_url: expect.stringContaining("legislation.govt.nz"),
      },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM markets WHERE effective_to IS NOT NULL")).toBe(0);
  });

  it("creates quotes and quote_lines STRICT, with no REAL column and the three idx_gq indexes", () => {
    for (const table of ["quotes", "quote_lines"]) {
      expect(tableSql(table)).toContain(") STRICT");
      expect(rows(`PRAGMA table_info(${table})`).filter((c) => c.type === "REAL")).toHaveLength(0);
    }
    const indexes = rows("SELECT name FROM sqlite_master WHERE type = 'index'").map((r) => r.name);
    expect(indexes).toEqual(
      expect.arrayContaining(["idx_gq_seller", "idx_gq_buyer", "idx_gq_rfq"]),
    );
  });

  it("resolves every FK against the real parent tables and keeps all of them NO ACTION", () => {
    const quotesFks = rows("PRAGMA foreign_key_list(quotes)");
    const lineFks = rows("PRAGMA foreign_key_list(quote_lines)");
    expect(quotesFks.map((f) => f.table).sort()).toEqual([
      "organisations",
      "organisations",
      "project_contexts",
      "quote_requests",
      "users",
    ]);
    expect(lineFks.map((f) => f.table).sort()).toEqual([
      "organisations",
      "organisations",
      "quote_lines",
      "quotes",
    ]);
    // A2: no CASCADE, no SET NULL anywhere in 0088.
    for (const fk of [...quotesFks, ...lineFks]) expect(fk.on_delete).toBe("NO ACTION");

    expect(() =>
      db.exec(`
        INSERT INTO quotes (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp)
        VALUES ('q_bad_seller', 'org_missing', 'AUD', 'AU', 'GST', 1000);
      `),
    ).toThrow(/FOREIGN KEY/i);
    expect(() => insertLine("ql_bad_quote", "q_missing", 1, null)).toThrow(/FOREIGN KEY/i);

    insertQuote("q_parent");
    expect(() => db.exec("DELETE FROM quote_requests WHERE id = 'qr_1'")).toThrow(/FOREIGN KEY/i);
  });

  it("enforces UNIQUE line numbers, child-first deletes and same-quote sourcing (A2)", () => {
    insertQuote("q_lines");
    insertLine("ql_1", "q_lines", 1, null);
    expect(() => insertLine("ql_dup", "q_lines", 1, null)).toThrow(/UNIQUE/i);

    // A2 replacement for the spec's CASCADE test: the parent delete fails while lines exist.
    expect(() => db.exec("DELETE FROM quotes WHERE id = 'q_lines'")).toThrow(/FOREIGN KEY/i);
    insertLine("ql_2", "q_lines", 2, "ql_1");
    expect(count("SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id = 'q_lines'")).toBe(2);

    db.exec("DELETE FROM quote_lines WHERE quote_id = 'q_lines'");
    db.exec("DELETE FROM quotes WHERE id = 'q_lines'");
    expect(count("SELECT COUNT(*) AS n FROM quotes WHERE id = 'q_lines'")).toBe(0);
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("seeds with a plain INSERT, so a second application fails on the markets primary key", () => {
    expect(count("SELECT COUNT(*) AS n FROM markets")).toBe(2);
    const seed = sql.match(/INSERT INTO markets[\s\S]*?;/)?.[0];
    expect(seed, "migration has no INSERT INTO markets statement").toBeTruthy();
    expect(() => db.exec(seed!)).toThrow(/UNIQUE|PRIMARY KEY/i);
    expect(count("SELECT COUNT(*) AS n FROM markets")).toBe(2);
  });
});
