/**
 * EBATT-907 Sprint 1 — the statement ledger's charge reads and assembly.
 *
 * Real in-memory SQLite over the parent DDL (0088 quotes/quote_lines, 0009 quote_responses,
 * 0003/0086 manufacturers, 0117 quote_letters) plus migrations 0121 and 0126 and a stub
 * `tenants` table. Proves the gate, both charge reads, the pre-credit order value, per-currency
 * totals and the sort; the §8.A runtime probe is Sprint 2.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  chargeEntriesForVendor,
  statementEntriesEnabled,
  statementForVendor,
  totalsForEntries,
} from "@/lib/statements/charge-entries";
import type { StatementEntry, StatementVendor } from "@/lib/statements/types";

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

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

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

const VENDOR: StatementVendor = { kind: "org", ref: "org_seller", orgId: "org_seller" };

let sqlite: SqliteDb;
let db: D1Database;

function applyParentsAndMigration(): void {
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes ("));
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quote_lines ("));
  sqlite.exec(extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses ("));
  sqlite.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
  sqlite.exec("ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);");
  sqlite.exec(extractDdl("0117_quote-letters.sql", "CREATE TABLE quote_letters ("));
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("engineering-charges"));
  sqlite.exec(`CREATE TABLE tenants (
    id TEXT PRIMARY KEY, display_name TEXT, product_name TEXT, owner_org_id TEXT, site_settings TEXT
  )`);
}

function insertQuote(
  id: string,
  sellerOrgId: string,
  status: string,
  updatedAt: string,
  totalMinor: number,
  currency = "AUD",
): void {
  sqlite.exec(`
    INSERT INTO quotes
      (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp, total_minor, status, updated_at)
    VALUES
      (${lit(id)}, ${lit(sellerOrgId)}, ${lit(currency)}, 'AU', 'GST', 1000, ${totalMinor},
       ${lit(status)}, ${lit(updatedAt)});
  `);
}

function insertRebateLine(quoteId: string, description: string): void {
  sqlite.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
       line_total_minor, tax_rate_bp, taxable, snapshot_json)
    VALUES
      (${lit(`ql_${quoteId}`)}, ${lit(quoteId)}, 1, 'rebate', ${lit(description)}, 'org_seller',
       1, -123456, -123456, 1000, 0, '{}');
  `);
}

function insertCharge(input: {
  id: string;
  status: string;
  receivedMinor?: number | null;
  receivedCurrency?: string | null;
  receivedAt?: string | null;
  deliveredQuoteId?: string | null;
  creditedMinor?: number | null;
  creditedCurrency?: string | null;
  waiverBasis?: string | null;
}): void {
  const value = (v: number | string | null | undefined): string =>
    v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : lit(v);
  sqlite.exec(`
    INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
       received_amount_minor, received_currency, received_at, delivered_quote_id,
       credited_amount_minor, credited_currency, waiver_basis, waiver_note)
    VALUES
      (${lit(input.id)}, ${lit(`rfq_${input.id}`)}, 't_site', 'org_seller', 'org_buyer',
       'u_buyer', ${lit(input.status)}, ${value(input.receivedMinor)},
       ${value(input.receivedCurrency)}, ${value(input.receivedAt)},
       ${value(input.deliveredQuoteId)}, ${value(input.creditedMinor)},
       ${value(input.creditedCurrency)}, ${value(input.waiverBasis ?? null)},
       'waiver-note-marker');
  `);
}

function insertTenant(
  id: string, ownerOrgId: string, productName: string | null, settings: string | null,
): void {
  const value = (v: string | null): string => (v === null ? "NULL" : lit(v));
  sqlite.exec(`
    INSERT INTO tenants (id, display_name, product_name, owner_org_id, site_settings)
    VALUES (${lit(id)}, ${lit(id)}, ${value(productName)}, ${lit(ownerOrgId)}, ${value(settings)});
  `);
}

function insertVerdict(quoteKind: string, quoteRef: string, period: string): void {
  sqlite.exec(`
    INSERT INTO statement_line_verdicts
      (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period, verdict,
       reason, order_value_minor, currency, decided_by, decided_at)
    VALUES
      ('v_credit', ${lit(quoteKind)}, ${lit(quoteRef)}, 'org', 'org_seller', 'org_seller',
       ${lit(period)}, 'confirmed', NULL, 550000, 'AUD', 'u_seller', '2026-12-01T00:00:00Z');
  `);
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec("PRAGMA foreign_keys = OFF");
  applyParentsAndMigration();
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("chargeEntriesForVendor — receipts", () => {
  it("1: returns one receipt per charge received in the period and none otherwise", async () => {
    insertCharge({
      id: "ec_received", status: "received", receivedMinor: 123456,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
    });
    for (const status of ["offered", "waived", "accepted", "declined", "withdrawn", "vendor_closed"]) {
      insertCharge({ id: `ec_${status}`, status });
    }
    insertCharge({
      id: "ec_other_month", status: "received", receivedMinor: 999,
      receivedCurrency: "AUD", receivedAt: "2026-12-01T00:00:00.000Z",
    });

    const entries = await chargeEntriesForVendor(db, VENDOR, "2026-11");

    expect(entries).toEqual([
      {
        kind: "charge_received", chargeId: "ec_received", at: "2026-11-05T00:00:00.000Z",
        period: "2026-11", currency: "AUD", amountMinor: 123456, feeMinor: 0,
      },
    ]);
  });

  it("2: keeps the receipt after a received charge is later closed or delivered", async () => {
    insertCharge({
      id: "ec_closed", status: "closed", receivedMinor: 1000,
      receivedCurrency: "AUD", receivedAt: "2026-11-06T00:00:00.000Z",
    });
    insertCharge({
      id: "ec_delivered", status: "delivered", receivedMinor: 2000,
      receivedCurrency: "AUD", receivedAt: "2026-11-07T00:00:00.000Z",
    });

    const receipts = (await chargeEntriesForVendor(db, VENDOR, "2026-11"))
      .filter((entry) => entry.kind === "charge_received");

    expect(receipts.map((entry) => entry.amountMinor)).toEqual([1000, 2000]);
  });

  it("3: gives the receipt entry and no credit when the charge has no quote", async () => {
    insertCharge({
      id: "ec_no_quote", status: "received", receivedMinor: 500,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
    });

    const entries = await chargeEntriesForVendor(db, VENDOR, "2026-11");

    expect(entries.map((entry) => entry.kind)).toEqual(["charge_received"]);
  });
});

describe("chargeEntriesForVendor — credits", () => {
  it("4: returns a credit only for an accepted quote a delivered charge names", async () => {
    insertQuote("q_credit", "org_seller", "accepted", "2026-11-12 08:00:00", 426544);
    insertCharge({
      id: "ec_delivered", status: "delivered", receivedMinor: 123456,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
      deliveredQuoteId: "q_credit", creditedMinor: 123456, creditedCurrency: "AUD",
    });
    insertQuote("q_rebate", "org_seller", "accepted", "2026-11-13 08:00:00", 300000);
    insertRebateLine("q_rebate", "Engineering charge credit");
    insertQuote("q_other", "org_seller", "accepted", "2026-11-14 08:00:00", 200000);
    insertCharge({
      id: "ec_other_quote", status: "delivered", receivedMinor: 700,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
      deliveredQuoteId: "q_other", creditedMinor: null, creditedCurrency: null,
    });

    const credits = (await chargeEntriesForVendor(db, VENDOR, "2026-11"))
      .filter((entry) => entry.kind === "charge_credited");

    expect(credits).toEqual([
      {
        kind: "charge_credited", chargeId: "ec_delivered", quoteRef: "q_credit",
        at: "2026-11-12T08:00:00.000Z", period: "2026-11", currency: "AUD",
        amountMinor: -123456, feeMinor: 0,
      },
    ]);
  });

  it("5: puts the credit in the order's acceptance month, not the receipt's", async () => {
    insertQuote("q_dec", "org_seller", "accepted", "2026-12-03 08:00:00", 426544);
    insertCharge({
      id: "ec_split", status: "delivered", receivedMinor: 123456,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
      deliveredQuoteId: "q_dec", creditedMinor: 123456, creditedCurrency: "AUD",
    });

    const november = await chargeEntriesForVendor(db, VENDOR, "2026-11");
    const december = await chargeEntriesForVendor(db, VENDOR, "2026-12");

    expect(november.map((entry) => entry.kind)).toEqual(["charge_received"]);
    expect(december.map((entry) => entry.kind)).toEqual(["charge_credited"]);
  });
});

describe("totalsForEntries", () => {
  it("6: sums per currency, never across currencies, and skips null values", () => {
    const at = "2026-11-12T08:00:00.000Z";
    const entries: StatementEntry[] = [
      {
        kind: "charge_received", chargeId: "ec_1", at, period: "2026-11", currency: "AUD",
        amountMinor: 123456, feeMinor: 0,
      },
      {
        kind: "order", quoteKind: "generic", quoteRef: "q_1", at, period: "2026-11",
        currency: "AUD", amountMinor: 550000, feeMinor: 0, verdict: null,
      },
      {
        kind: "charge_credited", chargeId: "ec_1", quoteRef: "q_1", at, period: "2026-11",
        currency: "AUD", amountMinor: -123456, feeMinor: 0,
      },
      {
        kind: "order", quoteKind: "generic", quoteRef: "q_2", at, period: "2026-11",
        currency: "NZD", amountMinor: 20000, feeMinor: 0, verdict: null,
      },
      {
        kind: "order", quoteKind: "legacy", quoteRef: "req_1", at, period: "2026-11",
        currency: "AUD", amountMinor: null, feeMinor: 0, verdict: null,
      },
      {
        kind: "order", quoteKind: "legacy", quoteRef: "req_2", at, period: "2026-11",
        currency: "USD", amountMinor: null, feeMinor: 0, verdict: null,
      },
    ];

    expect(totalsForEntries(entries)).toEqual([
      { currency: "AUD", netMinor: 550000 },
      { currency: "NZD", netMinor: 20000 },
    ]);
  });
});

describe("statementEntriesEnabled", () => {
  it("7: reads only an owned branded tenant with engineeringCharge on", async () => {
    insertTenant("t_on", "org_seller", "RA EC 907", '{"engineeringCharge":true}');
    insertTenant("t_off", "org_seller", "Off Site", '{"engineeringCharge":false}');
    insertTenant("t_null_settings", "org_seller", "Null Settings", null);
    insertTenant("t_null_product", "org_seller", null, '{"engineeringCharge":true}');
    insertTenant("ebatt", "org_seller", "eBatt", '{"engineeringCharge":true}');
    insertTenant("t_other_org", "org_other", "Other", '{"engineeringCharge":true}');

    expect(await statementEntriesEnabled(db, VENDOR)).toBe(true);

    // The org owns only switched-off, unbranded or pinned tenants.
    sqlite.exec(`DELETE FROM tenants WHERE id = 't_on'`);
    expect(await statementEntriesEnabled(db, VENDOR)).toBe(false);

    expect(await statementEntriesEnabled(db, { kind: "org", ref: "org_none", orgId: "org_none" }))
      .toBe(false);
    expect(await statementEntriesEnabled(db, { kind: "manufacturer", ref: "2", orgId: null }))
      .toBe(false);
  });
});

describe("statementForVendor", () => {
  it("8: values an order before the recorded credit and keeps the stored verdict", async () => {
    insertQuote("q_credit", "org_seller", "accepted", "2026-11-12 08:00:00", 426544);
    insertCharge({
      id: "ec_delivered", status: "delivered", receivedMinor: 123456,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
      deliveredQuoteId: "q_credit", creditedMinor: 123456, creditedCurrency: "AUD",
    });
    insertQuote("q_plain", "org_seller", "accepted", "2026-11-13 08:00:00", 100000);
    insertVerdict("generic", "q_credit", "2026-11");

    const statement = await statementForVendor(db, VENDOR, "2026-11");
    const orders = statement.entries.filter((entry) => entry.kind === "order");

    expect(orders.find((entry) => entry.quoteRef === "q_credit")).toMatchObject({
      amountMinor: 550000,
      currency: "AUD",
      verdict: { verdict: "confirmed", reason: null, decidedAt: "2026-12-01T00:00:00Z" },
    });
    expect(orders.find((entry) => entry.quoteRef === "q_plain")?.amountMinor).toBe(100000);
    expect(statement.lines.find((line) => line.quoteRef === "q_credit")?.orderValueMinor)
      .toBe(550000);
  });

  it("8: keeps a legacy order whose value was never recorded as null", async () => {
    sqlite.exec(`INSERT INTO manufacturers (id, name, org_id) VALUES (1, 'Mfr', 'org_seller')`);
    // unit_price_amount and quantity_offered are NOT NULL; 9e999 stores as +Inf, so the mapper
    // takes its "never recorded" null branch (legacyValueMinor rejects a non-finite value).
    sqlite.exec(`
      INSERT INTO quote_responses
        (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
         offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
         unit_price_currency, total_price_amount, quantity_offered, lead_time_days, status,
         reviewed_at)
      VALUES ('qr_null', 'req_null', 1, '{}', 'Model', 'LiFePO4', 100, 48, 9e999, 'AUD', NULL, 2,
        30, 'accepted', ${epoch("2026-11-09T00:00:00Z")});
    `);

    const statement = await statementForVendor(db, VENDOR, "2026-11");
    const legacy = statement.entries.find(
      (entry) => entry.kind === "order" && entry.quoteRef === "req_null",
    );

    expect(legacy?.amountMinor).toBeNull();
    expect(statement.totals).toEqual([]);
  });

  it("9: sorts receipts before orders, then the credit at the acceptance instant", async () => {
    insertQuote("q_credit", "org_seller", "accepted", "2026-11-12 08:00:00", 426544);
    insertCharge({
      id: "ec_delivered", status: "delivered", receivedMinor: 123456,
      receivedCurrency: "AUD", receivedAt: "2026-11-05T00:00:00.000Z",
      deliveredQuoteId: "q_credit", creditedMinor: 123456, creditedCurrency: "AUD",
    });

    const entries = (await statementForVendor(db, VENDOR, "2026-11")).entries;

    expect(entries.map((entry) => entry.kind)).toEqual([
      "charge_received", "order", "charge_credited",
    ]);
    expect(entries[1]?.at).toBe("2026-11-12T08:00:00.000Z");
    expect(entries[2]?.at).toBe(entries[1]?.at);
    expect(entries.every((entry) => entry.at.endsWith("Z"))).toBe(true);
  });

  it("10: never surfaces the waiver basis, waiver note or an email address", async () => {
    insertCharge({
      id: "ec_waived", status: "waived", waiverBasis: "goodwill-basis-marker",
    });

    const entries = (await statementForVendor(db, VENDOR, "2026-11")).entries;
    const serialised = JSON.stringify(entries);

    expect(serialised).not.toContain("goodwill-basis-marker");
    expect(serialised).not.toContain("waiver-note-marker");
    expect(serialised).not.toContain("@");
  });

  it("10/11: the module's SQL binds the caller's org and never names a waiver or RFQ table", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/statements/charge-entries.ts"), "utf-8",
    );
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

    expect(code).not.toMatch(/waiver_basis|waiver_note/);
    expect(code).toMatch(/owner_org_id\s*=\s*\?1/);
    expect(code).toMatch(/vendor_org_id\s*=\s*\?1/);
    expect(code).not.toMatch(/quote_requests/);
  });
});
