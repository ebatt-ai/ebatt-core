/**
 * EBATT-905: the engineering charge's credit line on a from-RFQ quote (sprint 1, spec §5 tests 1–7)
 * and the delivery check (sprint 2, spec §5 tests 1–6 plus A2(a) and the statements pin).
 *
 * Both helpers run for real against an in-memory database built from migration 0126 over stub
 * parents, the `markets` DDL and the real `quotes`/`quote_lines` DDL extracted from migration 0088.
 * The helpers are read-only: every case proves a returned value, a mapped refusal or the identity
 * return. It does not prove the route wiring, the real quote write or production D1 state.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { CreateQuoteFromRfqInput } from "@/lib/quotes/quote-schemas";
import { CREDIT_LINE_DESCRIPTION } from "@/lib/engineering-charge/copy";
import {
  CREDIT_LINE_LIMIT_MESSAGE,
  checkDeliveryQuote,
  withEngineeringCredit,
} from "@/lib/engineering-charge/credit";
import type { EngineeringChargeRow } from "@/lib/engineering-charge/types";
import { mapGenericRow } from "@/lib/statements/lines";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes?: number } };

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): number;
}

/** A D1Database-shaped adapter; the helper only reads, but batch keeps the file ready for Sprint 2. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const stmt = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const statement: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        const info = stmt.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
      execute: () => Number(stmt.run(...args).changes),
    };
    return statement;
  };
  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => ({
          results: [],
          success: true,
          meta: { changes: statement.execute() },
        }));
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return db as unknown as D1Database;
}

const migrationsDir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(migrationsDir, file), "utf-8");
const migration = (suffix: string): string => {
  const files = readdirSync(migrationsDir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
};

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

const chargeSql = migration("engineering-charges");
const marketsDdl = extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE markets (");
const quotesDdl = extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quotes (");
const quoteLinesDdl = extractDdl("0088_generic-quotes-markets.sql", "CREATE TABLE quote_lines (");
const STUB_PARENTS = [
  "CREATE TABLE quote_requests (id TEXT PRIMARY KEY, buyer_name TEXT, buyer_company TEXT)",
  "CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY)",
  // quotes.project_id references this parent; every seeded quote leaves it NULL.
  "CREATE TABLE project_contexts (id TEXT PRIMARY KEY)",
];

const NOW = new Date("2026-12-05T06:00:00.000Z");
const SELLER = "org_ra905_vendor";
const AMOUNT = 123456;

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sqlVal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : lit(value);

interface ChargeSeed {
  id: string;
  rfqId: string;
  vendorOrgId?: string;
  status?: string;
  receivedAmountMinor?: number | null;
  receivedCurrency?: string | null;
  creditedAmountMinor?: number | null;
  creditedCurrency?: string | null;
}

let db: SqliteDb;
let d1: D1Database;

/** One charge with its FK parent; each case uses its own RFQ so the partial unique index never collides. */
function seedCharge(seed: ChargeSeed): void {
  const at = NOW.toISOString();
  ensureRfq(seed.rfqId);
  db.exec(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     received_amount_minor, received_currency, received_at,
     credited_amount_minor, credited_currency, created_at, updated_at)
    VALUES (${lit(seed.id)}, ${lit(seed.rfqId)}, 'site_1', ${lit(seed.vendorOrgId ?? SELLER)},
      'org_b', 'user_b', ${lit(seed.status ?? "received")},
      ${sqlVal(seed.receivedAmountMinor ?? null)}, ${sqlVal(seed.receivedCurrency ?? null)},
      ${seed.receivedAmountMinor == null ? "NULL" : lit(at)},
      ${sqlVal(seed.creditedAmountMinor ?? null)}, ${sqlVal(seed.creditedCurrency ?? null)},
      ${lit(at)}, ${lit(at)})`);
}

function ensureRfq(rfqId: string): void {
  db.exec(`INSERT OR IGNORE INTO quote_requests (id, buyer_name, buyer_company)
    VALUES (${lit(rfqId)}, 'Jo Buyer', 'Acme Ltd')`);
}

interface QuoteSeed {
  id: string;
  sellerOrgId?: string;
  rfqId?: string;
  status?: string;
  currency?: string;
}

/** The minimal NOT-NULL quote columns; every other column keeps its DDL default. */
function seedQuote(seed: QuoteSeed): void {
  ensureRfq(seed.rfqId ?? "rfq_1");
  db.exec(`INSERT INTO quotes
    (id, seller_org_id, rfq_id, status, currency, market_id, tax_name, tax_rate_bp)
    VALUES (${lit(seed.id)}, ${lit(seed.sellerOrgId ?? SELLER)}, ${lit(seed.rfqId ?? "rfq_1")},
      ${lit(seed.status ?? "issued")}, ${lit(seed.currency ?? "AUD")}, 'AU', 'GST', 1000)`);
}

interface LineSeed {
  quoteId: string;
  lineNo: number;
  kind?: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

/** The minimal NOT-NULL quote-line columns; snapshot_json stays a frozen copy of the values. */
function seedLine(seed: LineSeed): void {
  db.exec(`INSERT INTO quote_lines
    (id, quote_id, line_no, kind, description, supplier_org_id, quantity,
     unit_price_minor, line_total_minor, tax_rate_bp, snapshot_json)
    VALUES (${lit(`ql_${seed.quoteId}_${seed.lineNo}`)}, ${lit(seed.quoteId)}, ${seed.lineNo},
      ${lit(seed.kind ?? "product")}, ${lit(seed.description)}, ${lit(SELLER)}, ${seed.quantity},
      ${seed.unitPriceMinor}, ${seed.lineTotalMinor}, 1000, '{}')`);
}

/** The charge columns `checkDeliveryQuote` reads, on a complete row. */
function chargeRow(overrides: Partial<EngineeringChargeRow> = {}): EngineeringChargeRow {
  return {
    id: "ec_delivery", rfq_id: "rfq_delivery", site_id: "site_1", vendor_org_id: SELLER,
    buyer_org_id: "org_b", buyer_user_id: "user_b", status: "received",
    buyer_note: null, amount_minor: AMOUNT, currency: "AUD", vendor_terms: null,
    waiver_basis: null, waiver_note: null, accepted_amount_minor: AMOUNT,
    accepted_currency: "AUD", accepted_wording_version: null, accepted_at: null,
    buyer_contact_email: null, contact_consent_version: null,
    received_amount_minor: AMOUNT, received_currency: "AUD", received_at: null,
    delivered_quote_id: null, credited_amount_minor: null, credited_currency: null,
    closed_note: null, created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
    ...overrides,
  };
}

function lineInput(
  quantity: number,
  unitPriceMinor: number,
  extra: Partial<CreateQuoteFromRfqInput["lines"][number]> = {},
): CreateQuoteFromRfqInput["lines"][number] {
  return { kind: "product", description: "Battery rack", quantity, unitPriceMinor, ...extra };
}

function input(
  rfqId: string,
  overrides: Partial<CreateQuoteFromRfqInput> = {},
): CreateQuoteFromRfqInput {
  return {
    rfqId,
    marketId: "AU",
    validUntil: "2030-01-31",
    lines: [lineInput(1, 500000)],
    ...overrides,
  };
}

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(quotesDdl);
  db.exec(quoteLinesDdl);
  db.exec(chargeSql);
  db.exec(marketsDdl);
  db.exec(`
    INSERT INTO markets
      (market_id, effective_from, effective_to, currency, tax_name, tax_rate_bp,
       display_tax_inclusive, source_url)
    VALUES ('AU', '2000-07-01', NULL, 'AUD', 'GST', 1000, 0,
      'https://www.legislation.gov.au/C2004A00446/latest'),
      ('NZ', '2010-10-01', NULL, 'NZD', 'GST', 1500, 0,
      'https://www.legislation.govt.nz/act/public/1985/0141/latest/DLM81026.html');
    INSERT INTO tenants (id, display_name) VALUES ('site_1', 'Volt Site');
    INSERT INTO organisations (id) VALUES ('${SELLER}'), ('org_b'), ('org_other');
    INSERT INTO users (id) VALUES ('user_b');
  `);
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("EBATT-905 withEngineeringCredit — the credit line", () => {
  it("should append exactly one rebate line of minus the receipt and leave the rest unchanged", async () => {
    seedCharge({
      id: "ec_received", rfqId: "rfq_received", status: "received",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });
    const original = input("rfq_received", {
      lines: [lineInput(2, 100000), lineInput(1, 50000)],
    });

    const result = await withEngineeringCredit(d1, original, SELLER, NOW);

    expect(result).toEqual({
      ok: true,
      credit: { amountMinor: AMOUNT, currency: "AUD" },
      input: {
        ...original,
        lines: [
          ...original.lines,
          {
            kind: "rebate",
            description: CREDIT_LINE_DESCRIPTION,
            quantity: 1,
            unitPriceMinor: -AMOUNT,
          },
        ],
      },
    });
    // The original object is not mutated; only one line was appended.
    expect(original.lines).toHaveLength(2);
    if (result.ok) {
      expect(result.input.lines.slice(0, 2)).toEqual(original.lines);
      expect(result.input.lines).toHaveLength(3);
    }
  });

  it("should return the input by reference for every status without an open receipt", async () => {
    const statuses = ["requested", "offered", "accepted", "waived", "declined", "withdrawn", "vendor_closed"];
    for (const status of statuses) {
      const rfqId = `rfq_${status}`;
      seedCharge({
        id: `ec_${status}`, rfqId, status,
        receivedAmountMinor: status === "waived" ? null : AMOUNT,
        receivedCurrency: status === "waived" ? null : "AUD",
      });
      const original = input(rfqId);

      const result = await withEngineeringCredit(d1, original, SELLER, NOW);

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.input).toBe(original);
        expect(result.credit).toBeNull();
      }
    }
  });

  it("should read a credited delivered charge and ignore a waived delivery with no credit", async () => {
    seedCharge({
      id: "ec_delivered_credit", rfqId: "rfq_delivered_credit", status: "delivered",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
      creditedAmountMinor: AMOUNT, creditedCurrency: "AUD",
    });
    seedCharge({
      id: "ec_delivered_waived", rfqId: "rfq_delivered_waived", status: "delivered",
      receivedAmountMinor: null, receivedCurrency: null,
      creditedAmountMinor: null, creditedCurrency: null,
    });

    const credited = await withEngineeringCredit(d1, input("rfq_delivered_credit"), SELLER, NOW);
    expect(credited.ok).toBe(true);
    if (credited.ok) {
      expect(credited.credit).toEqual({ amountMinor: AMOUNT, currency: "AUD" });
      expect(credited.input.lines).toHaveLength(2);
    }

    const waived = input("rfq_delivered_waived");
    const identity = await withEngineeringCredit(d1, waived, SELLER, NOW);
    expect(identity.ok).toBe(true);
    if (identity.ok) {
      expect(identity.input).toBe(waived);
      expect(identity.credit).toBeNull();
    }
  });

  it("should refuse a receipt currency that differs from the selected market", async () => {
    seedCharge({
      id: "ec_aud", rfqId: "rfq_aud", status: "received",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });

    const result = await withEngineeringCredit(
      d1, input("rfq_aud", { marketId: "NZ" }), SELLER, NOW,
    );

    expect(result).toEqual({
      ok: false,
      reason: "credit_currency_mismatch",
      expectedCurrency: "AUD",
    });
  });

  it("should allow 49 own lines and refuse the 50th own line", async () => {
    seedCharge({
      id: "ec_lines", rfqId: "rfq_lines", status: "received",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });

    const atLimit = input("rfq_lines", {
      lines: Array.from({ length: 49 }, () => lineInput(1, 1000)),
    });
    const allowed = await withEngineeringCredit(d1, atLimit, SELLER, NOW);
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.input.lines).toHaveLength(50);

    const overLimit = input("rfq_lines", {
      lines: Array.from({ length: 50 }, () => lineInput(1, 1000)),
    });
    expect(await withEngineeringCredit(d1, overLimit, SELLER, NOW)).toEqual({
      ok: false,
      reason: "credit_line_limit",
    });
    expect(CREDIT_LINE_LIMIT_MESSAGE).toContain("49");
  });

  it("should refuse a body that already carries the credit line, even at a different amount", async () => {
    seedCharge({
      id: "ec_duplicate", rfqId: "rfq_duplicate", status: "received",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });
    const body = input("rfq_duplicate", {
      lines: [
        lineInput(1, 500000),
        lineInput(1, -1000, { kind: "rebate", description: CREDIT_LINE_DESCRIPTION }),
      ],
    });

    expect(await withEngineeringCredit(d1, body, SELLER, NOW)).toEqual({
      ok: false,
      reason: "credit_duplicate",
    });
  });

  it("should return the input by reference with no source, unknown market, foreign org or empty org", async () => {
    seedCharge({
      id: "ec_sources", rfqId: "rfq_sources", status: "received",
      receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });

    const unknownMarket = input("rfq_sources", { marketId: "US" });
    const noMarket = await withEngineeringCredit(d1, unknownMarket, SELLER, NOW);
    expect(noMarket.ok).toBe(true);
    if (noMarket.ok) expect(noMarket.input).toBe(unknownMarket);

    const foreign = input("rfq_sources");
    const foreignResult = await withEngineeringCredit(d1, foreign, "org_other", NOW);
    expect(foreignResult.ok).toBe(true);
    if (foreignResult.ok) expect(foreignResult.input).toBe(foreign);

    const empty = input("rfq_sources");
    const emptyResult = await withEngineeringCredit(d1, empty, "", NOW);
    expect(emptyResult.ok).toBe(true);
    if (emptyResult.ok) expect(emptyResult.input).toBe(empty);
  });
});

describe("EBATT-905 checkDeliveryQuote — the delivery check", () => {
  it("1: should accept an issued quote of this seller and RFQ with exactly one exact S-22 line", async () => {
    seedQuote({ id: "q_ok", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_ok", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    seedLine({
      quoteId: "q_ok", lineNo: 2, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });

    expect(await checkDeliveryQuote(d1, chargeRow(), "q_ok")).toEqual({
      ok: true, credit: { amountMinor: AMOUNT, currency: "AUD" },
    });
  });

  it("2: should refuse a draft quote, another RFQ and another seller", async () => {
    seedQuote({ id: "q_draft", rfqId: "rfq_delivery", status: "draft" });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_draft")).toEqual({
      ok: false, reason: "illegal_state",
    });

    seedQuote({ id: "q_other_rfq", rfqId: "rfq_other" });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_other_rfq")).toEqual({
      ok: false, reason: "illegal_state",
    });

    seedQuote({ id: "q_other_seller", rfqId: "rfq_delivery", sellerOrgId: "org_other" });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_other_seller")).toEqual({
      ok: false, reason: "quote_not_found",
    });
  });

  it("A2(a): should keep delivery at issued, so an accepted quote is illegal_state", async () => {
    seedQuote({ id: "q_accepted", rfqId: "rfq_delivery", status: "accepted" });
    seedLine({
      quoteId: "q_accepted", lineNo: 1, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });

    expect(await checkDeliveryQuote(d1, chargeRow(), "q_accepted")).toEqual({
      ok: false, reason: "illegal_state",
    });
  });

  it("3: should refuse no line, two lines, a different quantity, price or line total", async () => {
    seedQuote({ id: "q_none", rfqId: "rfq_delivery" });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_none")).toEqual({
      ok: false, reason: "credit_missing",
    });

    seedQuote({ id: "q_two", rfqId: "rfq_delivery" });
    for (const lineNo of [1, 2]) {
      seedLine({
        quoteId: "q_two", lineNo, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
        quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
      });
    }
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_two")).toEqual({
      ok: false, reason: "credit_missing",
    });

    seedQuote({ id: "q_quantity", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_quantity", lineNo: 1, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 2, unitPriceMinor: -AMOUNT, lineTotalMinor: -2 * AMOUNT,
    });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_quantity")).toEqual({
      ok: false, reason: "credit_missing",
    });

    seedQuote({ id: "q_price", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_price", lineNo: 1, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 1, unitPriceMinor: -1000, lineTotalMinor: -1000,
    });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_price")).toEqual({
      ok: false, reason: "credit_missing",
    });

    seedQuote({ id: "q_total", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_total", lineNo: 1, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT + 1,
    });
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_total")).toEqual({
      ok: false, reason: "credit_missing",
    });
  });

  it("4: should report the receipt currency when the quote's currency differs", async () => {
    seedQuote({ id: "q_nzd", rfqId: "rfq_delivery", currency: "NZD" });
    seedLine({
      quoteId: "q_nzd", lineNo: 1, kind: "rebate", description: CREDIT_LINE_DESCRIPTION,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });

    expect(await checkDeliveryQuote(d1, chargeRow(), "q_nzd")).toEqual({
      ok: false, reason: "credit_missing", expectedCurrency: "AUD",
    });
  });

  it("5: should deliver a waived charge only when the quote carries no S-22 line", async () => {
    seedQuote({ id: "q_waived_clean", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_waived_clean", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    expect(await checkDeliveryQuote(
      d1,
      chargeRow({ status: "waived", received_amount_minor: null, received_currency: null }),
      "q_waived_clean",
    )).toEqual({ ok: true, credit: null });

    seedQuote({ id: "q_waived_credit", rfqId: "rfq_delivery" });
    seedLine({
      quoteId: "q_waived_credit", lineNo: 1, kind: "rebate",
      description: CREDIT_LINE_DESCRIPTION, quantity: 1,
      unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });
    expect(await checkDeliveryQuote(
      d1,
      chargeRow({ status: "waived", received_amount_minor: null, received_currency: null }),
      "q_waived_credit",
    )).toEqual({ ok: false, reason: "credit_present" });
  });

  it("6: should refuse a missing quote and a received charge with no receipt", async () => {
    expect(await checkDeliveryQuote(d1, chargeRow(), "q_missing")).toEqual({
      ok: false, reason: "quote_not_found",
    });

    seedQuote({ id: "q_null_receipt", rfqId: "rfq_delivery" });
    expect(await checkDeliveryQuote(
      d1,
      chargeRow({ received_amount_minor: null, received_currency: null }),
      "q_null_receipt",
    )).toEqual({ ok: false, reason: "credit_missing" });
  });
});

describe("EBATT-905 statements pin", () => {
  it("19: mapGenericRow values an accepted quote at its net total_minor; statements are not edited", () => {
    const line = mapGenericRow({
      id: "q_net",
      seller_org_id: SELLER,
      total_minor: 426544,
      currency: "AUD",
      updated_at: NOW.toISOString(),
      has_letter: 0,
    }, "2026-12");

    expect(line.orderValueMinor).toBe(426544);
    expect(line.currency).toBe("AUD");
  });
});
