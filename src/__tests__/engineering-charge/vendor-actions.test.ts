/**
 * EBATT-901 Sprint 1: the vendor's offer and waiver library (tests 1–10); EBATT-905 Sprint 2 adds
 * `deliverCharge` (tests 7–11).
 *
 * The actions run for real against an in-memory database built from migration 0126 over stub
 * parents, the real `quotes`/`quote_lines` DDL and the `markets` DDL extracted from migration 0088,
 * and a real AU market row.
 * Unlike the quote-view/store adapters, this one executes each `batch()` statement through
 * node:sqlite's `run()` so the zero-change split that `settle` classifies can be asserted (T1).
 * Only `loadRfqForSeller` is mocked (A8); `readChargeById`, `resolveMarket` and
 * `normalizeCountryCode` stay real. Does NOT prove production D1 state or Runtime Acceptance (the
 * probe ships in sprint 2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { RfqForSeller } from "@/lib/quotes/quote-create";
import { CHARGE_TRANSITIONS } from "@/lib/engineering-charge/transitions";
import { isEngineeringChargeWriter } from "@/lib/engineering-charge/types";
import { deliverCharge, offerCharge, waiveCharge } from "@/lib/engineering-charge/vendor-actions";

const mocks = vi.hoisted(() => ({ loadRfqForSeller: vi.fn(), scheduleChargeNotice: vi.fn() }));

vi.mock("@/lib/quotes/quote-create", () => ({ loadRfqForSeller: mocks.loadRfqForSeller }));
vi.mock("@/lib/engineering-charge/notify", () => ({ scheduleChargeNotice: mocks.scheduleChargeNotice }));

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

/** A D1Database-shaped adapter; `run()` and every batch statement report engine change counts. */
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
    // D1 runs a batch atomically; stop at the first throw and roll it back (T1, T10).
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
const LATER = new Date(NOW.getTime() + 60_000);
const RFQ: RfqForSeller = {
  id: "rfq_1",
  title: "Firm price",
  status: "submitted",
  deliveryCountry: "AU",
  deliveryRegion: null,
  quantity: 1,
  requirementsText: null,
  requiredByDate: null,
  projectId: null,
  buyerName: "Jo Buyer",
  buyerCompany: "Acme Ltd",
  sellerOrgId: "org_v",
  buyerOrgId: "org_b",
  invited: true,
  matchedVendor: false,
};

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sqlVal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : lit(value);

function actor(role: string | null, orgId = "org_v"): ActorContext {
  return { org: { id: orgId }, membershipRole: role } as unknown as ActorContext;
}

interface ChargeSeed {
  id?: string;
  vendorOrgId?: string;
  buyerOrgId?: string;
  status?: string;
  amountMinor?: number | null;
  currency?: string | null;
  vendorTerms?: string | null;
  waiverBasis?: string | null;
  waiverNote?: string | null;
  receivedAmountMinor?: number | null;
  receivedCurrency?: string | null;
}

function seedCharge(seed: ChargeSeed = {}): string {
  const id = seed.id ?? "ec_1";
  const at = NOW.toISOString();
  db.exec(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     amount_minor, currency, vendor_terms, waiver_basis, waiver_note,
     received_amount_minor, received_currency, received_at, created_at, updated_at)
    VALUES (${lit(id)}, 'rfq_1', 'site_1', ${lit(seed.vendorOrgId ?? "org_v")},
      ${lit(seed.buyerOrgId ?? "org_b")}, 'user_b', ${lit(seed.status ?? "requested")},
      ${sqlVal(seed.amountMinor ?? null)}, ${sqlVal(seed.currency ?? null)},
      ${sqlVal(seed.vendorTerms ?? null)}, ${sqlVal(seed.waiverBasis ?? null)},
      ${sqlVal(seed.waiverNote ?? null)},
      ${sqlVal(seed.receivedAmountMinor ?? null)}, ${sqlVal(seed.receivedCurrency ?? null)},
      ${seed.receivedAmountMinor == null ? "NULL" : lit(at)}, ${lit(at)}, ${lit(at)})`);
  return id;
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

/** The minimal NOT-NULL quote columns; every other column keeps its DDL default. */
function seedQuote(id: string, status = "issued", sellerOrgId = "org_v"): void {
  db.exec(`INSERT INTO quotes
    (id, seller_org_id, rfq_id, status, currency, market_id, tax_name, tax_rate_bp)
    VALUES (${lit(id)}, ${lit(sellerOrgId)}, 'rfq_1', ${lit(status)}, 'AUD', 'AU', 'GST', 1000)`);
}

/** The minimal NOT-NULL quote-line columns; snapshot_json stays a frozen copy of the values. */
function seedLine(seed: LineSeed): void {
  db.exec(`INSERT INTO quote_lines
    (id, quote_id, line_no, kind, description, supplier_org_id, quantity,
     unit_price_minor, line_total_minor, tax_rate_bp, snapshot_json)
    VALUES (${lit(`ql_${seed.quoteId}_${seed.lineNo}`)}, ${lit(seed.quoteId)}, ${seed.lineNo},
      ${lit(seed.kind ?? "product")}, ${lit(seed.description)}, 'org_v', ${seed.quantity},
      ${seed.unitPriceMinor}, ${seed.lineTotalMinor}, 1000, '{}')`);
}

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all();
const charge = (): Row => rows("SELECT * FROM engineering_charges")[0];
const events = (): Row[] => rows("SELECT * FROM engineering_charge_events ORDER BY rowid");

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(quotesDdl);
  db.exec(quoteLinesDdl);
  db.exec(chargeSql);
  db.exec(marketsDdl);
  db.exec(`
    INSERT INTO quote_requests (id, buyer_name, buyer_company) VALUES ('rfq_1', 'Jo Buyer', 'Acme Ltd');
    INSERT INTO tenants (id, display_name) VALUES ('site_1', 'Volt Site');
    INSERT INTO organisations (id) VALUES ('org_v'), ('org_b'), ('org_other');
    INSERT INTO users (id) VALUES ('user_admin'), ('user_member'), ('user_viewer'), ('user_b');
    INSERT INTO markets
      (market_id, effective_from, effective_to, currency, tax_name, tax_rate_bp,
       display_tax_inclusive, source_url)
    VALUES ('AU', '2000-07-01', NULL, 'AUD', 'GST', 1000, 0,
      'https://www.legislation.gov.au/C2004A00446/latest');
  `);
  d1 = adapter(db);
  mocks.loadRfqForSeller.mockReset();
  mocks.loadRfqForSeller.mockResolvedValue(RFQ);
  mocks.scheduleChargeNotice.mockReset();
});

afterEach(() => {
  db.close();
});

describe("EBATT-901 Sprint 1 — vendor offer/waive library", () => {
  it("1: offer from requested writes state, amount, currency and terms and one offer event", async () => {
    const id = seedCharge({ status: "requested", waiverBasis: "relationship", waiverNote: "stale" });
    const result = await offerCharge(
      d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 123456, currency: "AUD", vendorTerms: "Net 30" }, NOW,
    );
    expect(result.ok).toBe(true);

    const row = charge();
    expect(row.status).toBe("offered");
    expect(row.amount_minor).toBe(123456);
    expect(row.currency).toBe("AUD");
    expect(row.vendor_terms).toBe("Net 30");
    expect(row.waiver_basis).toBeNull();
    expect(row.waiver_note).toBeNull();
    expect(row.updated_at).toBe(NOW.toISOString());

    const event = events();
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({
      charge_id: id,
      event: "offer",
      actor_side: "vendor",
      actor_user_id: "user_admin",
      amount_minor: 123456,
      currency: "AUD",
      notice_status: null,
    });
    expect(event[0].at).toBe(NOW.toISOString());
  });

  it("2: a re-offer from offered replaces the amount, adds an event and FROM equals the transition table", async () => {
    const id = seedCharge({ status: "requested" });
    await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW);
    const second = await offerCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, amountMinor: 2000, currency: "AUD", vendorTerms: "two" }, LATER);
    expect(second.ok).toBe(true);
    expect(charge().amount_minor).toBe(2000);
    expect(events()).toHaveLength(2);

    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/vendor-actions.ts"), "utf-8",
    );
    const { literals, unterminatedTemplateLine } = extractStringLiterals(source);
    expect(unterminatedTemplateLine).toBeNull();
    const fromLiteral = literals.find(({ text }) => /^\('[a-z_]+',\s*'[a-z_]+'\)$/.test(text));
    expect(fromLiteral?.text).toBeDefined();
    const statuses = [...(fromLiteral?.text.matchAll(/'([a-z_]+)'/g) ?? [])].map((m) => m[1]);
    expect(statuses).toEqual([...CHARGE_TRANSITIONS.offer.from]);
    expect(statuses).toEqual([...CHARGE_TRANSITIONS.waive.from]);
  });

  it("3: offer from accepted or waived is illegal_state and writes nothing", async () => {
    const id = seedCharge({ status: "accepted", amountMinor: 500, currency: "AUD" });
    const fromAccepted = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 900, currency: "AUD", vendorTerms: null }, NOW);
    expect(fromAccepted).toEqual({ ok: false, reason: "illegal_state" });
    expect(charge().status).toBe("accepted");
    expect(events()).toHaveLength(0);

    db.exec("UPDATE engineering_charges SET status = 'waived'");
    const fromWaived = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 900, currency: "AUD", vendorTerms: null }, LATER);
    expect(fromWaived).toEqual({ ok: false, reason: "illegal_state" });
    expect(events()).toHaveLength(0);
  });

  it("4: waive from requested and from offered sets waived, clears money and never reads the RFQ", async () => {
    const id = seedCharge({ status: "requested" });
    const first = await waiveCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, basis: "relationship", note: "private basis" }, NOW);
    expect(first.ok).toBe(true);
    expect(mocks.loadRfqForSeller).not.toHaveBeenCalled();

    let row = charge();
    expect(row.status).toBe("waived");
    expect(row.amount_minor).toBeNull();
    expect(row.currency).toBeNull();
    expect(row.vendor_terms).toBeNull();
    expect(row.waiver_basis).toBe("relationship");
    expect(row.waiver_note).toBe("private basis");
    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({
      event: "waive", actor_side: "vendor", actor_user_id: "user_admin", amount_minor: null,
    });

    db.exec("DELETE FROM engineering_charge_events");
    db.exec("UPDATE engineering_charges SET status = 'offered', amount_minor = 500, currency = 'AUD'");
    const second = await waiveCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, basis: "other", note: null }, LATER);
    expect(second.ok).toBe(true);
    row = charge();
    expect(row.status).toBe("waived");
    expect(row.amount_minor).toBeNull();
    expect(row.currency).toBeNull();
    expect(row.waiver_basis).toBe("other");
    expect(row.waiver_note).toBeNull();
    expect(events()).toHaveLength(1);
    expect(mocks.loadRfqForSeller).not.toHaveBeenCalled();
  });

  it("5: waive from accepted is illegal_state and writes nothing", async () => {
    const id = seedCharge({ status: "accepted", amountMinor: 500, currency: "AUD" });
    const result = await waiveCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, basis: null, note: null }, NOW);
    expect(result).toEqual({ ok: false, reason: "illegal_state" });
    expect(charge().status).toBe("accepted");
    expect(charge().amount_minor).toBe(500);
    expect(events()).toHaveLength(0);
  });

  it("6: the offer currency must equal a resolved market's currency", async () => {
    const id = seedCharge({ status: "requested" });

    const mismatch = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "NZD", vendorTerms: null }, NOW);
    expect(mismatch).toEqual({
      ok: false, reason: "offer_currency_mismatch", expectedCurrency: "AUD",
    });
    expect(charge().status).toBe("requested");
    expect(events()).toHaveLength(0);

    const match = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW);
    expect(match.ok).toBe(true);
    expect(events()).toHaveLength(1);

    db.exec("DELETE FROM engineering_charge_events");
    db.exec("UPDATE engineering_charges SET status = 'requested', amount_minor = NULL, currency = NULL");
    mocks.loadRfqForSeller.mockResolvedValueOnce({ ...RFQ, deliveryCountry: null });
    const noCountry = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "EUR", vendorTerms: null }, LATER);
    expect(noCountry.ok).toBe(true);
    expect(charge().currency).toBe("EUR");
  });

  it("7: a buyer-side caller, a foreign org and an unknown id are not_found with no event", async () => {
    const id = seedCharge({ status: "requested" });
    const input = { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null };

    expect(await offerCharge(d1, actor("owner", "org_b"), "user_b", input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await offerCharge(d1, actor("owner", "org_other"), "user_b", input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await offerCharge(d1, actor("owner"), "user_b",
      { ...input, chargeId: "ec_unknown" }, NOW)).toEqual({ ok: false, reason: "not_found" });
    expect(events()).toHaveLength(0);
  });

  it("8: member and viewer are forbidden; only owner and admin are writers", async () => {
    const id = seedCharge({ status: "requested" });
    const input = { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null };

    expect(await offerCharge(d1, actor("member"), "user_member", input, NOW)).toEqual({
      ok: false, reason: "forbidden",
    });
    expect(await offerCharge(d1, actor("viewer"), "user_viewer", input, NOW)).toEqual({
      ok: false, reason: "forbidden",
    });
    expect(charge().status).toBe("requested");
    expect(events()).toHaveLength(0);

    expect(isEngineeringChargeWriter("owner")).toBe(true);
    expect(isEngineeringChargeWriter("admin")).toBe(true);
    for (const role of [null, undefined, "", "member", "viewer"]) {
      expect(isEngineeringChargeWriter(role)).toBe(false);
    }
  });

  it("9: an RFQ no longer readable by the seller maps to illegal_state", async () => {
    const id = seedCharge({ status: "requested" });
    mocks.loadRfqForSeller.mockResolvedValueOnce({ kind: "rfq_not_found" });
    const result = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW);
    expect(result).toEqual({ ok: false, reason: "illegal_state" });
    expect(events()).toHaveLength(0);
  });

  it("10: a thrown D1 error propagates and rolls the batch back; every caller literal names vendor_org_id", async () => {
    const id = seedCharge({ status: "requested" });
    await expect(offerCharge(d1, actor("owner"), "ghost_user",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW)).rejects.toThrow();
    expect(charge().status).toBe("requested");
    expect(events()).toHaveLength(0);

    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/vendor-actions.ts"), "utf-8",
    );
    const { literals } = extractStringLiterals(source);
    const chargeLiterals = literals.filter(({ text }) =>
      /\b(?:FROM|UPDATE)\s+engineering_charges\b/.test(text),
    );
    expect(chargeLiterals).toHaveLength(11);
    for (const { text, line } of chargeLiterals) {
      const isEventInsert = /^\s*INSERT INTO engineering_charge_events/.test(text);
      if (isEventInsert) continue;
      expect(text, `line ${line} names no vendor predicate`).toContain("vendor_org_id");
    }
    for (const { text, line } of literals) {
      expect(text, `line ${line} names quote_requests`).not.toContain("quote_requests");
    }
  });

  it("12: offer and waive schedule one notice each; forbidden, illegal and mismatched writes none", async () => {
    const id = seedCharge({ status: "requested" });

    const offered = await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 123456, currency: "AUD", vendorTerms: null }, NOW);
    expect(offered.ok).toBe(true);
    const offerEvent = events().find((event) => event.event === "offer");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(id, offerEvent?.id, "offer");

    mocks.scheduleChargeNotice.mockClear();
    const waived = await waiveCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, basis: "other", note: null }, LATER);
    expect(waived.ok).toBe(true);
    const waiveEvent = events().find((event) => event.event === "waive");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(id, waiveEvent?.id, "waive");

    mocks.scheduleChargeNotice.mockClear();
    expect(await offerCharge(d1, actor("member"), "user_member",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW))
      .toEqual({ ok: false, reason: "forbidden" });
    expect(await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "AUD", vendorTerms: null }, NOW))
      .toEqual({ ok: false, reason: "illegal_state" });
    db.exec("UPDATE engineering_charges SET status = 'requested', amount_minor = NULL, currency = NULL");
    expect(await offerCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, amountMinor: 1000, currency: "NZD", vendorTerms: null }, NOW))
      .toEqual({ ok: false, reason: "offer_currency_mismatch", expectedCurrency: "AUD" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();
  });
});

const AMOUNT = 123456;
const CREDIT_LINE = "Engineering charge credit";

describe("EBATT-905 Sprint 2 — deliverCharge", () => {
  it("7: received + matching quote writes the delivery and both events", async () => {
    const id = seedCharge({
      status: "received", receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });
    seedQuote("q_ok");
    seedLine({
      quoteId: "q_ok", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    seedLine({
      quoteId: "q_ok", lineNo: 2, kind: "rebate", description: CREDIT_LINE,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });

    const result = await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_ok" }, NOW);
    expect(result.ok).toBe(true);

    const row = charge();
    expect(row.status).toBe("delivered");
    expect(row.delivered_quote_id).toBe("q_ok");
    expect(row.credited_amount_minor).toBe(AMOUNT);
    expect(row.credited_currency).toBe("AUD");
    expect(row.updated_at).toBe(NOW.toISOString());

    const event = events();
    expect(event).toHaveLength(2);
    expect(event.find((e) => e.event === "deliver")).toMatchObject({
      charge_id: id, actor_side: "vendor", actor_user_id: "user_admin",
      amount_minor: AMOUNT, currency: "AUD", notice_status: null, at: NOW.toISOString(),
    });
    expect(event.find((e) => e.event === "credited")).toMatchObject({
      charge_id: id, actor_side: "vendor", actor_user_id: "user_admin",
      amount_minor: AMOUNT, currency: "AUD",
    });
  });

  it("8: waived + clean quote writes a null credit and only the deliver event", async () => {
    const id = seedCharge({ status: "waived" });
    seedQuote("q_waived");
    seedLine({
      quoteId: "q_waived", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });

    const result = await deliverCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, quoteId: "q_waived" }, NOW);
    expect(result.ok).toBe(true);

    const row = charge();
    expect(row.status).toBe("delivered");
    expect(row.credited_amount_minor).toBeNull();
    expect(row.credited_currency).toBeNull();
    const event = events();
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({ event: "deliver", amount_minor: null, currency: null });
    expect(event.some((e) => e.event === "credited")).toBe(false);
  });

  it("9: requested, offered, accepted and a second delivery are illegal_state", async () => {
    const id = seedCharge({ status: "requested" });
    seedQuote("q_ok");
    seedLine({
      quoteId: "q_ok", lineNo: 1, kind: "rebate", description: CREDIT_LINE,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });
    const input = { chargeId: id, quoteId: "q_ok" };
    for (const status of ["requested", "offered", "accepted"]) {
      db.exec(`UPDATE engineering_charges SET status = '${status}'`);
      expect(await deliverCharge(d1, actor("admin"), "user_admin", input, NOW)).toEqual({
        ok: false, reason: "illegal_state",
      });
    }
    expect(charge().status).toBe("accepted");
    expect(events()).toHaveLength(0);

    db.exec(`UPDATE engineering_charges SET status = 'received',
      received_amount_minor = ${AMOUNT}, received_currency = 'AUD'`);
    const first = await deliverCharge(d1, actor("admin"), "user_admin", input, NOW);
    expect(first.ok).toBe(true);
    expect(events()).toHaveLength(2);
    const second = await deliverCharge(d1, actor("admin"), "user_admin", input, NOW);
    expect(second).toEqual({ ok: false, reason: "illegal_state" });
    expect(events()).toHaveLength(2);
  });

  it("10: non-writers, foreign or unknown callers and quote failures refuse without a write", async () => {
    const id = seedCharge({
      status: "received", receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });
    const input = { chargeId: id, quoteId: "q_ok" };

    expect(await deliverCharge(d1, actor("member"), "user_member", input, NOW)).toEqual({
      ok: false, reason: "forbidden",
    });
    expect(await deliverCharge(d1, actor("owner", "org_b"), "user_b", input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await deliverCharge(d1, actor("owner", "org_other"), "user_b", input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await deliverCharge(d1, actor("owner"), "user_admin",
      { chargeId: "ec_unknown", quoteId: "q_ok" }, NOW)).toEqual({ ok: false, reason: "not_found" });
    expect(events()).toHaveLength(0);

    expect(await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_missing" }, NOW)).toEqual({
      ok: false, reason: "quote_not_found",
    });

    seedQuote("q_no_credit");
    seedLine({
      quoteId: "q_no_credit", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    expect(await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_no_credit" }, NOW)).toEqual({
      ok: false, reason: "credit_missing",
    });

    seedQuote("q_with_credit");
    seedLine({
      quoteId: "q_with_credit", lineNo: 1, kind: "rebate", description: CREDIT_LINE,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });
    db.exec("UPDATE engineering_charges SET status = 'waived', received_amount_minor = NULL, received_currency = NULL");
    expect(await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_with_credit" }, NOW)).toEqual({
      ok: false, reason: "credit_present",
    });

    expect(charge().status).toBe("waived");
    expect(charge().delivered_quote_id).toBeNull();
    expect(events()).toHaveLength(0);
  });

  it("11: the delivery SQL is guarded and pinned to the transition table; the census is 11", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/vendor-actions.ts"), "utf-8",
    );
    const { literals } = extractStringLiterals(source);
    const chargeLiterals = literals.filter(({ text }) =>
      /\b(?:FROM|UPDATE)\s+engineering_charges\b/.test(text),
    );
    expect(chargeLiterals).toHaveLength(11);

    const deliverUpdate = chargeLiterals.find(
      ({ text }) => /^\s*UPDATE engineering_charges/.test(text) && text.includes("delivered_quote_id"),
    );
    expect(deliverUpdate?.text).toContain("vendor_org_id");
    expect(deliverUpdate?.text).toContain("status IN ${FROM_DELIVER}");

    const fromStatusLists = literals
      .filter(({ text }) => /^\('[a-z_]+',\s*'[a-z_]+'\)$/.test(text))
      .map(({ text }) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    expect(fromStatusLists).toContainEqual([...CHARGE_TRANSITIONS.deliver.from]);

    const deliverEvent = chargeLiterals.find(
      ({ text }) => /^\s*INSERT INTO engineering_charge_events/.test(text) && text.includes("'deliver'"),
    );
    expect(deliverEvent?.text).toContain("c.id = ?2");
    expect(deliverEvent?.text).toContain("c.updated_at = ?6");
    const creditedEvent = chargeLiterals.find(
      ({ text }) => /^\s*INSERT INTO engineering_charge_events/.test(text) && text.includes("'credited'"),
    );
    expect(creditedEvent?.text).toContain("c.id = ?2");
    expect(creditedEvent?.text).toContain("c.updated_at = ?4");

    for (const { text, line } of literals) {
      expect(text, `line ${line} names quote_requests`).not.toContain("quote_requests");
    }
  });

  it("15: deliver schedules deliver and, only with a credit, credited; a refusal schedules neither", async () => {
    const id = seedCharge({
      status: "received", receivedAmountMinor: AMOUNT, receivedCurrency: "AUD",
    });
    seedQuote("q_ok");
    seedLine({
      quoteId: "q_ok", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    seedLine({
      quoteId: "q_ok", lineNo: 2, kind: "rebate", description: CREDIT_LINE,
      quantity: 1, unitPriceMinor: -AMOUNT, lineTotalMinor: -AMOUNT,
    });

    mocks.scheduleChargeNotice.mockClear();
    const first = await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_ok" }, NOW);
    expect(first.ok).toBe(true);
    const deliverEvent = events().find((event) => event.event === "deliver");
    const creditedEvent = events().find((event) => event.event === "credited");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(2);
    expect(mocks.scheduleChargeNotice).toHaveBeenNthCalledWith(1, id, deliverEvent?.id, "deliver");
    expect(mocks.scheduleChargeNotice).toHaveBeenNthCalledWith(2, id, creditedEvent?.id, "credited");

    mocks.scheduleChargeNotice.mockClear();
    expect(await deliverCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, quoteId: "q_ok" }, NOW)).toEqual({ ok: false, reason: "illegal_state" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();

    // The no-credit branch: a waived charge with a clean quote schedules deliver only.
    db.exec(`UPDATE engineering_charges SET status = 'waived', received_amount_minor = NULL,
      received_currency = NULL, delivered_quote_id = NULL, credited_amount_minor = NULL,
      credited_currency = NULL`);
    seedQuote("q_waived");
    seedLine({
      quoteId: "q_waived", lineNo: 1, description: "Battery rack", quantity: 1,
      unitPriceMinor: 500000, lineTotalMinor: 500000,
    });
    mocks.scheduleChargeNotice.mockClear();
    const second = await deliverCharge(d1, actor("owner"), "user_admin",
      { chargeId: id, quoteId: "q_waived" }, LATER);
    expect(second.ok).toBe(true);
    const deliverEvents = events().filter((event) => event.event === "deliver");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(
      id, deliverEvents[deliverEvents.length - 1]?.id, "deliver",
    );
  });
});
