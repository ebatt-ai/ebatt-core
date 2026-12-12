/**
 * EBATT-664 (MT_P1A_S3R) Sprint 3: date-versioned market selection and half-up tax.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * shipped 0088 `markets` DDL and seed are applied to a fresh `:memory:` database, so a drifted copy
 * of the table or seed cannot hide a wrong result. The D1 adapter implements `first` as well as
 * `all`, because `resolveMarket` uses `.first`.
 *
 * Proves: UTC quote dates, the seeded AU/NZ rows, latest-`effective_from` selection, the exclusive
 * `effective_to` boundary, one row per market in `listMarkets`, and `taxOnMinor` rounding plus its
 * input rejection.
 * Does NOT prove: the route envelope, the create path or any runtime surface (spec §8.A, Sprint 7).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { listMarkets, quoteDate, resolveMarket, taxOnMinor } from "@/lib/quotes/markets";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

/** 0088's own `markets` DDL and seed, lifted from the migration file. */
function marketsSql(): { ddl: string; seed: string } {
  const files = readdirSync(dir).filter((f) => /^\d{4}_generic-quotes-markets\.sql$/.test(f));
  if (files.length !== 1) throw new Error(`expected 1 *generic-quotes-markets.sql, found ${files.length}`);
  const source = readFileSync(join(dir, files[0]), "utf-8");
  const marker = "CREATE TABLE markets (";
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${files[0]}`);
  const end = source.indexOf("\n) STRICT;", start);
  if (end < 0) throw new Error("markets DDL terminator not found");
  const ddl = source.slice(start, end + "\n) STRICT;".length);
  const seed = source.match(/INSERT INTO markets[\s\S]*?;/)?.[0];
  if (!seed) throw new Error("markets seed INSERT not found");
  return { ddl, seed };
}

interface Statement {
  bind(...values: unknown[]): Statement;
  all<T = Row>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }>;
  first<T = Row>(): Promise<T | null>;
}

/** The D1Database shape `markets.ts` uses; `first` reads the same prepared statement. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = values;
        return prepared;
      },
      all: async <T = Row>() => ({ results: statement.all(...args) as T[], success: true, meta: {} }),
      first: async <T = Row>() => (statement.all(...args) as T[])[0] ?? null,
    };
    return prepared;
  };
  return { prepare } as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

beforeEach(() => {
  handle = openSqlite(":memory:");
  const { ddl, seed } = marketsSql();
  handle.exec(ddl);
  handle.exec(seed);
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

function insertMarket(
  marketId: string,
  effectiveFrom: string,
  effectiveTo: string | null,
  currency: string,
  taxName: string,
  taxRateBp: number,
  displayTaxInclusive: number,
  sourceUrl: string,
): void {
  handle.exec(
    `INSERT INTO markets (market_id, effective_from, effective_to, currency, tax_name,
       tax_rate_bp, display_tax_inclusive, source_url)
     VALUES ('${marketId}', '${effectiveFrom}', ${effectiveTo === null ? "NULL" : `'${effectiveTo}'`},
             '${currency}', '${taxName}', ${taxRateBp}, ${displayTaxInclusive}, '${sourceUrl}')`,
  );
}

describe("quoteDate", () => {
  it("is the UTC calendar date, not the local one", () => {
    expect(quoteDate(new Date("2026-11-07T23:30:00Z"))).toBe("2026-11-07");
    expect(quoteDate(new Date("2026-11-07T00:30:00+10:00"))).toBe("2026-11-06");
  });
});

describe("resolveMarket", () => {
  it("returns the seeded AU and NZ rows with their statutory values", async () => {
    expect(await resolveMarket(db, "AU", "2026-11-07")).toEqual({
      marketId: "AU",
      currency: "AUD",
      taxName: "GST",
      taxRateBp: 1000,
      displayTaxInclusive: false,
      effectiveFrom: "2000-07-01",
      effectiveTo: null,
      sourceUrl: expect.stringContaining("legislation.gov.au"),
    });
    expect(await resolveMarket(db, "NZ", "2026-11-07")).toEqual({
      marketId: "NZ",
      currency: "NZD",
      taxName: "GST",
      taxRateBp: 1500,
      displayTaxInclusive: false,
      effectiveFrom: "2010-10-01",
      effectiveTo: null,
      sourceUrl: expect.stringContaining("legislation.govt.nz"),
    });
    expect(await resolveMarket(db, "US", "2026-11-07")).toBeNull();
  });

  it("picks the latest effective_from at or before the quote date", async () => {
    insertMarket("AU", "2026-01-01", null, "AUD", "GST", 1100, 0, "https://example.test/au-2026");

    const before = await resolveMarket(db, "AU", "2025-12-31");
    expect(before?.taxRateBp).toBe(1000);
    expect(before?.effectiveFrom).toBe("2000-07-01");

    const onOrAfter = await resolveMarket(db, "AU", "2026-01-01");
    expect(onOrAfter?.taxRateBp).toBe(1100);
    expect(onOrAfter?.effectiveFrom).toBe("2026-01-01");
  });

  it("treats effective_to as exclusive, on a market the seed does not have", async () => {
    insertMarket("US", "2020-01-01", "2026-11-07", "USD", "Sales Tax", 0, 0, "https://example.test/us");

    expect(await resolveMarket(db, "US", "2026-11-07")).toBeNull();
    expect(await resolveMarket(db, "US", "2026-11-06")).toEqual({
      marketId: "US",
      currency: "USD",
      taxName: "Sales Tax",
      taxRateBp: 0,
      displayTaxInclusive: false,
      effectiveFrom: "2020-01-01",
      effectiveTo: "2026-11-07",
      sourceUrl: "https://example.test/us",
    });
  });
});

describe("listMarkets", () => {
  it("returns exactly one row per market, ordered by market_id", async () => {
    expect((await listMarkets(db, "2026-11-07")).map((m) => m.marketId)).toEqual(["AU", "NZ"]);
  });

  it("returns only the row in force when a market has several versions", async () => {
    insertMarket("AU", "2026-01-01", null, "AUD", "GST", 1100, 0, "https://example.test/au-2026");

    const rows = await listMarkets(db, "2026-06-01");
    expect(rows.map((m) => m.marketId)).toEqual(["AU", "NZ"]);
    const au = rows.find((m) => m.marketId === "AU");
    expect(au?.taxRateBp).toBe(1100);
    expect(au?.effectiveFrom).toBe("2026-01-01");
  });
});

describe("taxOnMinor", () => {
  it("rounds half-up at quote level", () => {
    expect(taxOnMinor(250000, 1000)).toBe(25000);
    expect(taxOnMinor(9999, 1000)).toBe(1000);
    expect(taxOnMinor(1, 1500)).toBe(0);
    expect(taxOnMinor(0, 1500)).toBe(0);
    expect(taxOnMinor(1_000_000_000, 1500)).toBe(150_000_000);
  });

  it("rejects a non-integer, a negative base and a negative rate", () => {
    expect(() => taxOnMinor(2500.5, 1000)).toThrow(/integer minor units/);
    expect(() => taxOnMinor(-1, 1000)).toThrow(/non-negative base and rate/);
    expect(() => taxOnMinor(1000, -1)).toThrow(/non-negative base and rate/);
  });
});
