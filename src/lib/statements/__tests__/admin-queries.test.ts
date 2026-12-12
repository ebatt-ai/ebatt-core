/**
 * EBATT-884 Sprint 5 — the operator statement report against real SQLite.
 *
 * The parent DDL is taken from its own migration, exactly as the shipped lines.test.ts does, plus
 * the organisations table and the vendor-statements migration. The report is a read model, so the
 * assertions cover grouping, counting, accept order and B1 (no email, no vendor id).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../../../__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { adminStatementReport, redactEmails } from "@/lib/statements/admin-queries";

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

let sqlite: SqliteDb;
let db: D1Database;

function applyParentsAndMigration(): void {
  sqlite.exec(extractDdl("0086_organisations-memberships.sql", "CREATE TABLE organisations ("));
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes ("));
  sqlite.exec(extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quote_lines ("));
  sqlite.exec(extractDdl("0117_quote-letters.sql", "CREATE TABLE quote_letters ("));
  sqlite.exec(extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses ("));
  sqlite.exec(extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers ("));
  sqlite.exec("ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);");
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("engineering-charges"));
}

function insertGenericQuote(
  id: string,
  sellerOrgId: string,
  status: string,
  updatedAt: string,
  totalMinor = 100,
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

interface ChargeInput {
  id: string;
  rfqId: string;
  vendorOrgId: string;
  status: string;
  receivedAmountMinor?: number | null;
  receivedCurrency?: string | null;
  receivedAt?: string | null;
  deliveredQuoteId?: string | null;
  creditedAmountMinor?: number | null;
  creditedCurrency?: string | null;
  waiverBasis?: string | null;
  waiverNote?: string | null;
}

const nullable = (value: string | null | undefined): string =>
  value === undefined || value === null ? "NULL" : lit(value);
const nullableInt = (value: number | null | undefined): string =>
  value === undefined || value === null ? "NULL" : String(value);

/** One `engineering_charges` row; FKs are off, so the buyer/site ids are fixture strings. */
function insertCharge(input: ChargeInput): void {
  sqlite.exec(`
    INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
       received_amount_minor, received_currency, received_at, delivered_quote_id,
       credited_amount_minor, credited_currency, waiver_basis, waiver_note)
    VALUES
      (${lit(input.id)}, ${lit(input.rfqId)}, 'site_ledger', ${lit(input.vendorOrgId)},
       'org_u_user1', 'user_buyer', ${lit(input.status)},
       ${nullableInt(input.receivedAmountMinor)}, ${nullable(input.receivedCurrency)},
       ${nullable(input.receivedAt)}, ${nullable(input.deliveredQuoteId)},
       ${nullableInt(input.creditedAmountMinor)}, ${nullable(input.creditedCurrency)},
       ${nullable(input.waiverBasis)}, ${nullable(input.waiverNote)});
  `);
}

function insertLegacyResponse(input: {
  id: string;
  quoteRequestId: string;
  manufacturerId: number;
  reviewedAt: number;
}): void {
  sqlite.exec(`
    INSERT INTO quote_responses
      (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
       offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
       unit_price_currency, total_price_amount, quantity_offered, lead_time_days, status,
       reviewed_at)
    VALUES
      (${lit(input.id)}, ${lit(input.quoteRequestId)}, ${input.manufacturerId}, '{}', 'Model',
       'LiFePO4', 100, 48, 100, 'AUD', 1234.5, 1, 30, 'accepted', ${input.reviewedAt});
  `);
}

function seed(): void {
  sqlite.exec(`
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('org_case', 'case', 'business', 'Alpha One'),
      ('org_order', 'order', 'business', 'Beta Order'),
      ('org_ledger', 'ledger', 'business', 'Ledger Vendor'),
      ('org_u_user1', 'personal', 'personal', 'Personal workspace');
    INSERT INTO manufacturers (id, name, org_id) VALUES
      (1, 'Mfr One', 'org_case'),
      (2, 'Mfr Two', NULL),
      (3, 'Mfr Three', 'org_u_user1'),
      (4, 'Mfr Order', 'org_order');
  `);

  insertGenericQuote("q_case", "org_case", "accepted", "2026-11-10 08:00:00");
  insertGenericQuote("q_order", "org_order", "accepted", "2026-11-20 08:00:00");
  insertGenericQuote("q_oct", "org_case", "accepted", "2026-10-10 08:00:00");
  insertGenericQuote("q_unknown", "org_unknown", "accepted", "2026-11-15 08:00:00");

  insertLegacyResponse({ id: "qr_case", quoteRequestId: "req_case", manufacturerId: 1, reviewedAt: epoch("2026-11-05T00:00:00Z") });
  insertLegacyResponse({ id: "qr_order", quoteRequestId: "req_order", manufacturerId: 4, reviewedAt: epoch("2026-11-06T00:00:00Z") });
  insertLegacyResponse({ id: "qr_mfr2", quoteRequestId: "req_mfr2", manufacturerId: 2, reviewedAt: epoch("2026-11-06T00:00:00Z") });
  insertLegacyResponse({ id: "qr_personal", quoteRequestId: "req_personal", manufacturerId: 3, reviewedAt: epoch("2026-11-07T00:00:00Z") });

  sqlite.exec(`
    INSERT INTO statement_line_verdicts
      (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period, verdict,
       reason, order_value_minor, currency, decided_by, decided_at)
    VALUES
      ('v1', 'generic', 'q_case', 'org', 'org_case', 'org_case', '2026-11', 'confirmed',
       NULL, 100, 'AUD', 'u_1', '2026-12-01T00:00:00Z'),
      ('v2', 'legacy', 'req_case', 'org', 'org_case', 'org_case', '2026-11', 'challenged',
       'Legacy first', 123450, 'AUD', 'u_2', '2026-12-02T00:00:00Z'),
      ('v3', 'generic', 'q_order', 'org', 'org_order', 'org_order', '2026-11', 'challenged',
       'Generic later', 100, 'AUD', 'u_3', '2026-12-02T00:00:00Z'),
      ('v4', 'legacy', 'req_order', 'org', 'org_order', 'org_order', '2026-11', 'challenged',
       'Legacy earlier', 123450, 'AUD', 'u_4', '2026-12-02T00:00:00Z'),
      ('v5', 'legacy', 'req_mfr2', 'manufacturer', '2', NULL, '2026-11', 'challenged',
       'Contact someone@example.com', 123450, 'AUD', 'u_5', '2026-12-02T00:00:00Z'),
      ('v6', 'legacy', 'req_personal', 'org', 'org_u_user1', 'org_u_user1', '2026-11', 'confirmed',
       NULL, 123450, 'AUD', 'u_6', '2026-12-02T00:00:00Z');
  `);
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec("PRAGMA foreign_keys = OFF");
  applyParentsAndMigration();
  seed();
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

const byLabel = async (period = "2026-11") =>
  new Map((await adminStatementReport(db, period)).map((v) => [v.vendorLabel, v]));

describe("adminStatementReport against real SQLite", () => {
  it("groups a vendor's generic and legacy lines into one entry with counts and rate", async () => {
    const alpha = (await byLabel()).get("Alpha One");
    expect(alpha).toMatchObject({
      lines: 2,
      confirmed: 1,
      challenged: 1,
      unanswered: 0,
      confirmRate: 0.5,
      reasons: ["Legacy first"],
    });
  });

  it("orders a vendor's challenge reasons by accept time across quote kinds", async () => {
    expect((await byLabel()).get("Beta Order")?.reasons).toEqual([
      "Legacy earlier",
      "Generic later",
    ]);
  });

  it("limits the report to the requested month and returns [] for an empty month", async () => {
    const october = await adminStatementReport(db, "2026-10");
    expect(october).toHaveLength(1);
    expect(october[0]).toMatchObject({ vendorLabel: "Alpha One", lines: 1, unanswered: 1 });
    expect(await adminStatementReport(db, "2025-01")).toEqual([]);
  });

  it("labels an org by name, a manufacturer by its own name, and a missing org as Vendor", async () => {
    const vendors = await byLabel();
    expect(vendors.has("Alpha One")).toBe(true);
    expect(vendors.has("Mfr Two")).toBe(true);
    expect(vendors.has("Vendor")).toBe(true);
  });

  it("redacts email-shaped reasons without altering the stored reason (B1)", async () => {
    const report = await adminStatementReport(db, "2026-11");
    expect(JSON.stringify(report)).not.toContain("@");
    expect((await byLabel()).get("Mfr Two")?.reasons).toEqual(["Contact [email removed]"]);
    expect(redactEmails("a@b.co and c@d.io")).toBe("[email removed] and [email removed]");
    const stored = sqlite.prepare("SELECT reason FROM statement_line_verdicts WHERE id = 'v5'").all();
    expect(stored[0].reason).toBe("Contact someone@example.com");
  });

  it("carries no vendor id or org_u_ id and gives unique opaque keys in label order (B1)", async () => {
    const report = await adminStatementReport(db, "2026-11");
    expect(JSON.stringify(report)).not.toContain("org_u_");
    for (const entry of report) {
      expect(entry).not.toHaveProperty("vendorRef");
      expect(entry).not.toHaveProperty("vendorOrgId");
    }
    expect(report.map((v) => v.vendorKey)).toEqual(["0", "1", "2", "3", "4"]);
    expect(new Set(report.map((v) => v.vendorKey)).size).toBe(report.length);
  });

  it("lists each challenge reason once, in accept order", async () => {
    const reasons = (await byLabel()).get("Beta Order")?.reasons ?? [];
    expect(reasons).toEqual(["Legacy earlier", "Generic later"]);
    expect(new Set(reasons).size).toBe(reasons.length);
  });

  it("returns exactly the operator fields and nothing else", async () => {
    const expected = [
      "vendorKey", "vendorLabel", "lines", "confirmed", "challenged", "unanswered",
      "confirmRate", "reasons", "entries", "totals",
    ];
    for (const entry of await adminStatementReport(db, "2026-11")) {
      expect(Object.keys(entry).sort()).toEqual([...expected].sort());
    }
  });

  it("carries each vendor's pre-credit order, charge receipt, credit and per-currency totals (test 6)", async () => {
    insertGenericQuote("q_ledger_aud", "org_ledger", "accepted", "2026-11-10 08:00:00", 100000, "AUD");
    insertCharge({
      id: "ec_ledger_credit", rfqId: "req_ledger_credit", vendorOrgId: "org_ledger",
      status: "delivered", receivedAmountMinor: 30000, receivedCurrency: "AUD",
      receivedAt: "2026-11-05T00:00:00.000Z", deliveredQuoteId: "q_ledger_aud",
      creditedAmountMinor: 30000, creditedCurrency: "AUD",
    });

    const ledger = (await byLabel()).get("Ledger Vendor");
    expect(ledger?.entries.find((entry) => entry.kind === "order")).toMatchObject({
      kind: "order", quoteRef: "q_ledger_aud", amountMinor: 130000, currency: "AUD", feeMinor: 0,
    });
    expect(ledger?.entries.find((entry) => entry.kind === "charge_received"))
      .toMatchObject({ kind: "charge_received", amountMinor: 30000, currency: "AUD", feeMinor: 0 });
    expect(ledger?.entries.find((entry) => entry.kind === "charge_credited"))
      .toMatchObject({ kind: "charge_credited", amountMinor: -30000, currency: "AUD", quoteRef: "q_ledger_aud" });
    expect(ledger?.totals).toEqual([{ currency: "AUD", netMinor: 130000 }]);
    expect(ledger).toMatchObject({ lines: 1, confirmed: 0, challenged: 0, unanswered: 1, confirmRate: 0 });
  });

  it("omits a waived charge, keeps a charge with no order as its receipt, and totals two currencies apart (test 7)", async () => {
    insertGenericQuote("q_ledger_aud", "org_ledger", "accepted", "2026-11-10 08:00:00", 100000, "AUD");
    insertGenericQuote("q_ledger_nzd", "org_ledger", "accepted", "2026-11-11 08:00:00", 200000, "NZD");
    insertCharge({
      id: "ec_ledger_credit", rfqId: "req_ledger_credit", vendorOrgId: "org_ledger",
      status: "delivered", receivedAmountMinor: 30000, receivedCurrency: "AUD",
      receivedAt: "2026-11-05T00:00:00.000Z", deliveredQuoteId: "q_ledger_aud",
      creditedAmountMinor: 30000, creditedCurrency: "AUD",
    });
    insertCharge({
      id: "ec_ledger_only", rfqId: "req_ledger_only", vendorOrgId: "org_ledger",
      status: "received", receivedAmountMinor: 50000, receivedCurrency: "NZD",
      receivedAt: "2026-11-06T00:00:00.000Z",
    });
    insertCharge({
      id: "ec_ledger_waived", rfqId: "req_ledger_waived", vendorOrgId: "org_ledger",
      status: "waived", waiverBasis: "relationship", waiverNote: "waiver marker ra907",
    });

    const ledger = (await byLabel()).get("Ledger Vendor");
    const chargeIds = (ledger?.entries ?? [])
      .filter((entry) => "chargeId" in entry)
      .map((entry) => (entry as { chargeId: string }).chargeId);
    expect(chargeIds).not.toContain("ec_ledger_waived");
    expect(chargeIds.filter((id) => id === "ec_ledger_only")).toHaveLength(1);
    expect(ledger?.totals).toEqual([
      { currency: "AUD", netMinor: 130000 },
      { currency: "NZD", netMinor: 250000 },
    ]);
  });

  it("keeps the operator JSON free of private fields and carries no waiver note (test 8)", async () => {
    insertCharge({
      id: "ec_marker", rfqId: "req_marker", vendorOrgId: "org_case", status: "waived",
      waiverBasis: "relationship", waiverNote: "waiver marker ra907",
    });
    const report = await adminStatementReport(db, "2026-11");
    const json = JSON.stringify(report);
    expect(json).not.toContain("@");
    expect(json).not.toContain("org_u_");
    expect(json).not.toContain("waiver marker ra907");
    expect(json).not.toContain("waiverBasis");
    expect(json).not.toContain("waiverNote");
  });
});
