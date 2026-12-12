/**
 * EBATT-866 Sprint 1 — the stored-only buyer identity reader.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts): 0072's real
 * `quote_requests` DDL plus migration 0116, then `readPublicBuyerIdentity` runs through a small
 * in-test D1 adapter. Proves: the stored snapshot is returned exactly, a legacy/missing row reads
 * null/null without throwing, and the module's SQL reads only the two snapshot columns — never
 * `users`, `email`, `phone`, `address` or `organisations`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { readPublicBuyerIdentity } from "@/lib/quotes/buyer-identity";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const m72 = read("0072_quote-requests-source-type-codification.sql");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

/** A minimal D1Database-shaped adapter over the real SQLite handle. */
function adapter(handle: SqliteDb): D1Database {
  return {
    prepare: (query: string) => {
      const statement = handle.prepare(query) as unknown as {
        all: (...args: unknown[]) => Row[];
      };
      let args: unknown[] = [];
      const prepared = {
        bind: (...values: unknown[]) => {
          args = values;
          return prepared;
        },
        first: async () => statement.all(...args)[0] ?? null,
        all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
        run: async () => ({ results: [], success: true, meta: {} }),
      };
      return prepared;
    },
  } as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  handle.exec(`
    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
  `);
  handle.exec(quoteRequestsDdl);
  handle.exec(read("0116_quote-buyer-identity.sql"));
  handle.exec(`
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status, buyer_name, buyer_company)
      VALUES
        ('qr-buyer', 'u-1', 'Buyer RFQ', 'manual', 1, 'submitted', 'Ada Lovelace', 'Analytical Engines Ltd'),
        ('qr-legacy', 'u-1', 'Legacy RFQ', 'manual', 1, 'submitted', NULL, NULL);
  `);
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-866 — readPublicBuyerIdentity", () => {
  it("R1: returns the stored snapshot exactly", async () => {
    await expect(readPublicBuyerIdentity(db, "qr-buyer")).resolves.toEqual({
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });
  });

  it("R2: returns null/null for a legacy row and for a missing id, without throwing", async () => {
    await expect(readPublicBuyerIdentity(db, "qr-legacy")).resolves.toEqual({
      buyerName: null,
      buyerCompany: null,
    });
    await expect(readPublicBuyerIdentity(db, "qr-does-not-exist")).resolves.toEqual({
      buyerName: null,
      buyerCompany: null,
    });
  });

  it("R3: the module's SQL reads only the two snapshot columns", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/quotes/buyer-identity.ts"), "utf-8");
    const match = /const BUYER_IDENTITY_SQL = `([^`]+)`/.exec(source);
    expect(match).not.toBeNull();
    const sql = match![1].replace(/\s+/g, " ").trim();
    expect(sql).toBe("SELECT buyer_name, buyer_company FROM quote_requests WHERE id = ?1");
    expect(sql).not.toMatch(/\b(users|email|phone|address|organisations)\b/i);
  });
});
