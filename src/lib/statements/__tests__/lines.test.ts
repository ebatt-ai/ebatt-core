/**
 * EBATT-884 Sprint 2 — statement lines for one vendor and period.
 *
 * Pure half: the value rule (total, else unit × quantity, else null), the fee-zero invariant,
 * the has-letter flag and the org/manufacturer identity mapping.
 *
 * Real-SQLite half: the generic and legacy reads and the stored verdicts, against the parent
 * tables' own DDL (0088 quotes, 0009 quote_responses, 0003/0086 manufacturers, 0117
 * quote_letters) plus migration 0121. Does NOT prove production data or a route: Sprint 3 adds
 * the request surface.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  legacyValueMinor,
  linesForVendor,
  mapGenericRow,
  mapLegacyRow,
  verdictsForVendor,
} from "@/lib/statements/lines";
import type { StatementVendor } from "@/lib/statements/types";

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

const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const ORG_VENDOR: StatementVendor = { kind: "org", ref: "org_seller", orgId: "org_seller" };
const MFR_VENDOR: StatementVendor = { kind: "manufacturer", ref: "2", orgId: null };

const genericRow = (overrides: Record<string, unknown> = {}) => ({
  id: "q_accept",
  seller_org_id: "org_seller",
  total_minor: 250000,
  currency: "AUD",
  updated_at: "2026-11-10 08:00:00",
  has_letter: 1,
  ...overrides,
});

const legacyRow = (overrides: Record<string, unknown> = {}) => ({
  quote_ref: "req_1",
  manufacturer_id: 1,
  total_price_amount: 1234.5,
  unit_price_amount: 100,
  quantity_offered: 2,
  unit_price_currency: "AUD",
  accepted_at: epoch("2026-11-05T00:00:00Z"),
  org_id: "org_seller",
  has_letter: 0,
  ...overrides,
});

let sqlite: SqliteDb;
let db: D1Database;

function applyParentsAndMigration(): void {
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes ("));
  sqlite.exec(extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses ("));
  sqlite.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
  sqlite.exec("ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);");
  sqlite.exec(extractDdl("0117_quote-letters.sql", "CREATE TABLE quote_letters ("));
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quote_lines ("));
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("engineering-charges"));
}

function insertGenericQuote(
  id: string,
  sellerOrgId: string,
  status: string,
  updatedAt: string,
  totalMinor: number,
): void {
  sqlite.exec(`
    INSERT INTO quotes
      (id, seller_org_id, currency, market_id, tax_name, tax_rate_bp, total_minor, status, updated_at)
    VALUES
      (${lit(id)}, ${lit(sellerOrgId)}, 'AUD', 'AU', 'GST', 1000, ${totalMinor},
       ${lit(status)}, ${lit(updatedAt)});
  `);
}

function insertLegacyResponse(input: {
  id: string;
  quoteRequestId: string;
  manufacturerId: number;
  total: number | null;
  unit: number;
  quantity: number;
  currency: string;
  status: string;
  reviewedAt: number | null;
}): void {
  sqlite.exec(`
    INSERT INTO quote_responses
      (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
       offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
       unit_price_currency, total_price_amount, quantity_offered, lead_time_days, status,
       reviewed_at)
    VALUES
      (${lit(input.id)}, ${lit(input.quoteRequestId)}, ${input.manufacturerId}, '{}', 'Model',
       'LiFePO4', 100, 48, ${input.unit}, ${lit(input.currency)},
       ${input.total === null ? "NULL" : input.total}, ${input.quantity}, 30, ${lit(input.status)},
       ${input.reviewedAt === null ? "NULL" : input.reviewedAt});
  `);
}

function insertLetter(id: string, quoteId: string, responseId: string | null): void {
  sqlite.exec(`
    INSERT INTO quote_letters
      (id, quote_id, response_id, template_version, body_text, body_sha256, signatory_name,
       signatory_title, consent_text_version, authorised_at)
    VALUES
      (${lit(id)}, ${lit(quoteId)}, ${responseId === null ? "NULL" : lit(responseId)}, 'v1',
       'body', 'sha', 'Signer', 'Director', 'v1', '2026-11-01T00:00:00Z');
  `);
}

/** A delivered charge naming `quoteId`; the pre-credit read adds back `creditedMinor`. */
function insertDeliveredCharge(quoteId: string, creditedMinor: number, currency = "AUD"): void {
  sqlite.exec(`
    INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
       received_amount_minor, received_currency, received_at, delivered_quote_id,
       credited_amount_minor, credited_currency)
    VALUES
      ('ec_${quoteId}', 'rfq_${quoteId}', 't_site', 'org_seller', 'org_buyer', 'u_buyer',
       'delivered', ${creditedMinor}, ${lit(currency)}, '2026-11-05T00:00:00.000Z',
       ${lit(quoteId)}, ${creditedMinor}, ${lit(currency)});
  `);
}

/** A rebate line of any description — the marker this read must never use. */
function insertRebateLine(quoteId: string): void {
  sqlite.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
       line_total_minor, tax_rate_bp, taxable, snapshot_json)
    VALUES
      ('ql_${quoteId}', ${lit(quoteId)}, 1, 'rebate', 'Hand-typed credit', 'org_seller',
       1, -50000, -50000, 1000, 0, '{}');
  `);
}

function seed(): void {
  sqlite.exec(`
    INSERT INTO manufacturers (id, name, org_id) VALUES
      (1, 'Manufacturer One', 'org_seller'),
      (2, 'Manufacturer Two', NULL);
  `);

  insertGenericQuote("q_accept", "org_seller", "accepted", "2026-11-10 08:00:00", 250000);
  insertGenericQuote("q_october", "org_seller", "accepted", "2026-10-10 08:00:00", 100000);
  insertGenericQuote("q_draft", "org_seller", "draft", "2026-11-12 08:00:00", 300000);
  insertGenericQuote("q_other_org", "org_other", "accepted", "2026-11-11 08:00:00", 400000);

  insertLegacyResponse({
    id: "qr_a",
    quoteRequestId: "req_1",
    manufacturerId: 1,
    total: 1234.5,
    unit: 100,
    quantity: 2,
    currency: "AUD",
    status: "accepted",
    reviewedAt: epoch("2026-11-05T00:00:00Z"),
  });
  insertLegacyResponse({
    id: "qr_b",
    quoteRequestId: "req_2",
    manufacturerId: 1,
    total: null,
    unit: 200,
    quantity: 1,
    currency: "NZD",
    status: "accepted",
    reviewedAt: epoch("2026-11-06T00:00:00Z"),
  });
  insertLegacyResponse({
    id: "qr_null_reviewed",
    quoteRequestId: "req_3",
    manufacturerId: 1,
    total: 50,
    unit: 50,
    quantity: 1,
    currency: "AUD",
    status: "accepted",
    reviewedAt: null,
  });
  insertLegacyResponse({
    id: "qr_other_month",
    quoteRequestId: "req_4",
    manufacturerId: 1,
    total: 60,
    unit: 60,
    quantity: 1,
    currency: "AUD",
    status: "accepted",
    reviewedAt: epoch("2026-10-05T00:00:00Z"),
  });
  insertLegacyResponse({
    id: "qr_other_vendor",
    quoteRequestId: "req_5",
    manufacturerId: 2,
    total: 70,
    unit: 70,
    quantity: 1,
    currency: "AUD",
    status: "accepted",
    reviewedAt: epoch("2026-11-07T00:00:00Z"),
  });
  insertLegacyResponse({
    id: "qr_not_accepted",
    quoteRequestId: "req_6",
    manufacturerId: 1,
    total: 80,
    unit: 80,
    quantity: 1,
    currency: "AUD",
    status: "submitted",
    reviewedAt: epoch("2026-11-08T00:00:00Z"),
  });

  insertLetter("l_generic", "q_accept", null);
  insertLetter("l_legacy", "req_1", "qr_a");

  sqlite.exec(`
    INSERT INTO statement_line_verdicts
      (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period, verdict,
       reason, order_value_minor, currency, decided_by, decided_at)
    VALUES
      ('v1', 'generic', 'q_accept', 'org', 'org_seller', 'org_seller', '2026-11', 'confirmed',
       NULL, 250000, 'AUD', 'u_1', '2026-12-01T00:00:00Z'),
      ('v2', 'legacy', 'req_1', 'org', 'org_seller', 'org_seller', '2026-11', 'challenged',
       'Wrong value', 123450, 'AUD', 'u_2', '2026-12-02T00:00:00Z'),
      ('v3', 'generic', 'q_october', 'org', 'org_seller', 'org_seller', '2026-10', 'confirmed',
       NULL, 100000, 'AUD', 'u_1', '2026-11-01T00:00:00Z'),
      ('v4', 'generic', 'q_other_org', 'org', 'org_other', 'org_other', '2026-11', 'confirmed',
       NULL, 400000, 'AUD', 'u_3', '2026-12-01T00:00:00Z');
  `);
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  // node:sqlite enables foreign keys by default; this suite proves the read SQL, whose parent
  // tables are created from their own DDL without their own FK parents (see the helper header).
  sqlite.exec("PRAGMA foreign_keys = OFF");
  applyParentsAndMigration();
  seed();
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("statement line value rule and mappers", () => {
  it("mapGenericRow keeps total_minor and normalises updated_at to ISO-8601 UTC", () => {
    const line = mapGenericRow(genericRow(), "2026-11");
    expect(line.quoteKind).toBe("generic");
    expect(line.quoteRef).toBe("q_accept");
    expect(line.orderValueMinor).toBe(250000);
    expect(line.acceptedAt).toBe("2026-11-10T08:00:00.000Z");
    expect(line.currency).toBe("AUD");
  });

  it("mapLegacyRow converts a REAL total once to integer minor units", () => {
    const line = mapLegacyRow(legacyRow(), "2026-11");
    expect(line.quoteKind).toBe("legacy");
    expect(line.orderValueMinor).toBe(123450);
    expect(line.acceptedAt).toBe("2026-11-05T00:00:00.000Z");
    expect(line.currency).toBe("AUD");
  });

  it("falls back to unit price × quantity when the total is null", () => {
    expect(
      legacyValueMinor({ total_price_amount: null, unit_price_amount: 100, quantity_offered: 2 }),
    ).toBe(20000);
  });

  it("returns null, never 0, when an unknown value has no usable fallback", () => {
    expect(
      legacyValueMinor({ total_price_amount: null, unit_price_amount: null, quantity_offered: 2 }),
    ).toBeNull();
    expect(
      legacyValueMinor({ total_price_amount: null, unit_price_amount: 100, quantity_offered: null }),
    ).toBeNull();
    expect(
      legacyValueMinor({ total_price_amount: null, unit_price_amount: Number.NaN, quantity_offered: 2 }),
    ).toBeNull();
    expect(
      legacyValueMinor({
        total_price_amount: null,
        unit_price_amount: Number.POSITIVE_INFINITY,
        quantity_offered: 2,
      }),
    ).toBeNull();
    expect(
      legacyValueMinor({ total_price_amount: Number.NaN, unit_price_amount: 100, quantity_offered: 2 }),
    ).toBe(20000);
  });

  it("records feeMinor as the constant 0 on every line", () => {
    for (const hasLetter of [0, 1]) {
      expect(mapGenericRow(genericRow({ has_letter: hasLetter }), "2026-11").feeMinor).toBe(0);
      expect(mapLegacyRow(legacyRow({ has_letter: hasLetter }), "2026-11").feeMinor).toBe(0);
    }
  });

  it("maps has_letter 1 to true and 0 to false for both kinds", () => {
    expect(mapGenericRow(genericRow({ has_letter: 1 }), "2026-11").hasLetter).toBe(true);
    expect(mapGenericRow(genericRow({ has_letter: 0 }), "2026-11").hasLetter).toBe(false);
    expect(mapLegacyRow(legacyRow({ has_letter: 1 }), "2026-11").hasLetter).toBe(true);
    expect(mapLegacyRow(legacyRow({ has_letter: 0 }), "2026-11").hasLetter).toBe(false);
  });

  it("maps a legacy manufacturer with an org to the org identity and without one to itself", () => {
    expect(mapLegacyRow(legacyRow({ org_id: "org_seller" }), "2026-11").vendor).toEqual({
      kind: "org",
      ref: "org_seller",
      orgId: "org_seller",
    });
    expect(mapLegacyRow(legacyRow({ org_id: null, manufacturer_id: 7 }), "2026-11").vendor).toEqual({
      kind: "manufacturer",
      ref: "7",
      orgId: null,
    });
  });
});

describe("linesForVendor and verdictsForVendor against real SQLite", () => {
  it("returns exactly the accepted generic and legacy lines for the period, sorted", async () => {
    const lines = await linesForVendor(db, ORG_VENDOR, "2026-11");

    expect(lines.map((line) => `${line.quoteKind}:${line.quoteRef}`)).toEqual([
      "legacy:req_1",
      "legacy:req_2",
      "generic:q_accept",
    ]);

    const byRef = new Map(lines.map((line) => [line.quoteRef, line]));
    expect(byRef.get("q_accept")).toMatchObject({
      quoteKind: "generic",
      currency: "AUD",
      acceptedAt: "2026-11-10T08:00:00.000Z",
      orderValueMinor: 250000,
      feeMinor: 0,
      hasLetter: true,
    });
    expect(byRef.get("req_1")).toMatchObject({
      quoteKind: "legacy",
      currency: "AUD",
      acceptedAt: "2026-11-05T00:00:00.000Z",
      orderValueMinor: 123450,
      feeMinor: 0,
      hasLetter: true,
    });
    expect(byRef.get("req_2")).toMatchObject({
      quoteKind: "legacy",
      currency: "NZD",
      orderValueMinor: 20000,
      hasLetter: false,
    });
  });

  it("excludes other months, non-accepted rows, a NULL reviewed_at and another org's quote", async () => {
    const refs = (await linesForVendor(db, ORG_VENDOR, "2026-11")).map((line) => line.quoteRef);

    expect(refs).not.toContain("q_october");
    expect(refs).not.toContain("q_draft");
    expect(refs).not.toContain("q_other_org");
    expect(refs).not.toContain("req_3");
    expect(refs).not.toContain("req_4");
    expect(refs).not.toContain("req_6");
  });

  it("returns only legacy lines for a manufacturer with no organisation", async () => {
    const lines = await linesForVendor(db, MFR_VENDOR, "2026-11");

    expect(lines.map((line) => line.quoteRef)).toEqual(["req_5"]);
    expect(lines[0]?.vendor).toEqual({ kind: "manufacturer", ref: "2", orgId: null });
  });

  it("returns the vendor's stored verdicts for the period, keyed by kind:ref", async () => {
    const verdicts = await verdictsForVendor(db, ORG_VENDOR, "2026-11");

    expect([...verdicts.keys()].sort()).toEqual(["generic:q_accept", "legacy:req_1"]);
    expect(verdicts.get("generic:q_accept")).toEqual({
      verdict: "confirmed",
      reason: null,
      decidedAt: "2026-12-01T00:00:00Z",
    });
    expect(verdicts.get("legacy:req_1")).toEqual({
      verdict: "challenged",
      reason: "Wrong value",
      decidedAt: "2026-12-02T00:00:00Z",
    });
  });
});

describe("pre-credit order value (EBATT-907)", () => {
  it("12: mapGenericRow adds the recorded credit back only when preCredit is set", () => {
    expect(mapGenericRow(genericRow(), "2026-11").orderValueMinor).toBe(250000);
    expect(mapGenericRow(genericRow({ credit_minor: -50000 }), "2026-11").orderValueMinor)
      .toBe(250000);
    expect(
      mapGenericRow(genericRow({ credit_minor: -50000 }), "2026-11", { preCredit: true })
        .orderValueMinor,
    ).toBe(300000);
    expect(mapGenericRow(genericRow(), "2026-11", { preCredit: true }).orderValueMinor)
      .toBe(250000);
  });

  it("13: real SQLite values the delivered quote at total + credit, and only when asked", async () => {
    insertDeliveredCharge("q_accept", 50000);
    insertGenericQuote("q_rebate", "org_seller", "accepted", "2026-11-12 08:00:00", 300000);
    insertRebateLine("q_rebate");

    const byRef = (lines: Awaited<ReturnType<typeof linesForVendor>>) =>
      new Map(lines.map((line) => [line.quoteRef, line]));

    const preCredit = byRef(await linesForVendor(db, ORG_VENDOR, "2026-11", { preCredit: true }));
    const shipped = byRef(await linesForVendor(db, ORG_VENDOR, "2026-11"));

    expect(preCredit.get("q_accept")?.orderValueMinor).toBe(300000);
    expect(shipped.get("q_accept")?.orderValueMinor).toBe(250000);
    expect(preCredit.get("q_rebate")?.orderValueMinor).toBe(300000);
    expect(shipped.get("q_rebate")?.orderValueMinor).toBe(300000);
  });

  it("14: leaves ordering, hasLetter, legacy values and verdict keys unchanged", async () => {
    insertDeliveredCharge("q_accept", 50000);
    insertGenericQuote("q_rebate", "org_seller", "accepted", "2026-11-12 08:00:00", 300000);
    insertRebateLine("q_rebate");

    const shipped = await linesForVendor(db, ORG_VENDOR, "2026-11");
    const preCredit = await linesForVendor(db, ORG_VENDOR, "2026-11", { preCredit: true });

    expect(preCredit.map((line) => line.quoteRef)).toEqual(shipped.map((line) => line.quoteRef));
    const shippedByRef = new Map(shipped.map((line) => [line.quoteRef, line]));
    for (const line of preCredit) {
      const original = shippedByRef.get(line.quoteRef);
      expect(line.acceptedAt).toBe(original?.acceptedAt);
      expect(line.currency).toBe(original?.currency);
      expect(line.hasLetter).toBe(original?.hasLetter);
      if (line.quoteRef !== "q_accept") {
        expect(line.orderValueMinor).toBe(original?.orderValueMinor);
      }
    }
    expect(preCredit.find((line) => line.quoteRef === "req_1")?.orderValueMinor).toBe(123450);

    const verdicts = await verdictsForVendor(db, ORG_VENDOR, "2026-11");
    expect([...verdicts.keys()].sort()).toEqual(["generic:q_accept", "legacy:req_1"]);
  });
});
