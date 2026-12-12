/**
 * EBATT-870 Sprint 3: `loadLetterContext` over real SQLite.
 *
 * The production migrations 0003, 0009, 0086, 0087, 0088, 0108 and 0116 are applied to stub
 * `users`, `tenants`, `offers` and `project_contexts` tables and the loader runs through the shared
 * D1 adapter, so the SQL and the authorisation are the things under test. 0087 is applied for
 * `quote_requests.org_id`. The `offers` stub exists only because 0108 also alters that table, and
 * `project_contexts` only because 0088 references it; nothing in this spec reads either.
 *
 * Proves: legacy ownership/state/response checks, the stored buyer snapshot and manufacturer name,
 * goods/total/lead time/incoterm on both paths, the generic buyer/seller/stranger checks, firmness
 * refusal, the linked-RFQ project/delivery read and the documented fallbacks.
 * Does NOT prove: route wiring (Sprint 4) or runtime behaviour against workerd D1 (Sprint 6).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import {
  loadLetterContext,
  type LetterLoadAuth,
} from "@/lib/quotes/letter-data";
import type { LetterContext } from "@/lib/quotes/letter-of-intent";

const MIGRATIONS = [
  "battery-tables",
  "quote-engine",
  "organisations-memberships",
  "rfq-invitations",
  "generic-quotes-markets",
  "quote-incoterm-origin",
  "quote-buyer-identity",
] as const;

const RFQ_ID = "rfq-870-main";
const OTHER_RFQ_ID = "rfq-870-other";
const RESP_ID = "resp-870-main";
const OTHER_RESP_ID = "resp-870-other";
const MFR_ID = 870001;
const BUYER_ORG = "org_ebatt870_buyer";
const SELLER_ORG = "org_ebatt870_seller";
const BUYER_USER = "u870buyer";
const OWNER_USER = "u870owner";
const BUYER_EMAIL = "buyer@ebatt870.invalid";
const OWNER_EMAIL = "owner@ebatt870.invalid";
const SUBMITTED_AT = Math.floor(Date.UTC(2026, 10, 15, 9, 30) / 1000);
const NOW = new Date("2026-12-03T12:00:00Z");

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const nullable = (value: string | null): string => (value === null ? "NULL" : lit(value));
const nullableNumber = (value: number | null): string => (value === null ? "NULL" : String(value));

let handle: SqliteDb;
let db: D1Database;

/** Stub tables 0086, 0088 and 0108 need; every other table comes from the real migrations. */
function createStubs(): void {
  handle.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user'
    );

    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);

    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');

    CREATE TABLE offers (id TEXT PRIMARY KEY);

    -- 0088 declares quotes.project_id REFERENCES project_contexts(id); the column is NULL here.
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
  `);
}

function applyMigrations(): void {
  for (const suffix of MIGRATIONS) {
    // 0003 and 0009 turn foreign_keys back ON at their own top; OFF before each file is what makes
    // the sequence apply in one pass (the rfq-notification-targets.test.ts pattern).
    handle.exec("PRAGMA foreign_keys = OFF");
    handle.exec(migrationSql(suffix));
  }
  handle.exec("PRAGMA foreign_keys = ON");
}

function seedOrganisations(): void {
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name) VALUES
      (${lit(BUYER_ORG)}, 'ebatt870-buyer', 'business', 'EBATT-870 Buyer Org'),
      (${lit(SELLER_ORG)}, 'ebatt870-seller', 'business', 'EBATT-870 Supplier Org');
  `);
}

function seedManufacturer(): void {
  handle.exec(`
    INSERT INTO manufacturers (id, name, country) VALUES (${MFR_ID}, 'EBATT-870 vendor', 'NZ');
  `);
}

interface LegacyQuoteSeed {
  id?: string;
  userId?: string;
  title?: string | null;
  status?: string;
  deliveryCity?: string | null;
  deliveryCountry?: string | null;
  buyerName?: string | null;
  buyerCompany?: string | null;
}

function seedLegacyQuote(seed: LegacyQuoteSeed = {}): void {
  handle.exec(`
    INSERT INTO quote_requests
      (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
       buyer_name, buyer_company)
    VALUES (${lit(seed.id ?? RFQ_ID)}, ${lit(seed.userId ?? OWNER_USER)},
            ${nullable(seed.title === undefined ? "Battery purchase" : seed.title)}, 'manual', 1,
            ${lit(seed.status ?? "sent")}, ${nullable(seed.deliveryCity === undefined ? "Auckland" : seed.deliveryCity)},
            ${nullable(seed.deliveryCountry === undefined ? "NZ" : seed.deliveryCountry)},
            ${nullable(seed.buyerName === undefined ? "Ada Buyer" : seed.buyerName)},
            ${nullable(seed.buyerCompany === undefined ? "EBATT-870 buyer" : seed.buyerCompany)});
  `);
}

interface LegacyResponseSeed {
  id?: string;
  quoteId?: string;
  manufacturerId?: number;
  model?: string;
  quantity?: number;
  unitPrice?: number;
  totalPrice?: number | null;
  leadTimeDays?: number;
  incoterm?: string | null;
  status?: string;
  submittedAt?: number | null;
}

function seedLegacyResponse(seed: LegacyResponseSeed = {}): void {
  handle.exec(`
    INSERT INTO quote_responses
      (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
       offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
       unit_price_currency, total_price_amount, quantity_offered, lead_time_days, incoterm,
       status, submitted_at)
    VALUES (${lit(seed.id ?? RESP_ID)}, ${lit(seed.quoteId ?? RFQ_ID)},
            ${seed.manufacturerId ?? MFR_ID}, '{}', ${lit(seed.model ?? "EBATT-870 Model")},
            'LiFePO4', 100, 48, ${seed.unitPrice ?? 1250.5}, 'NZD',
            ${nullableNumber(seed.totalPrice === undefined ? 5002 : seed.totalPrice)},
            ${seed.quantity ?? 4}, ${seed.leadTimeDays ?? 21},
            ${nullable(seed.incoterm === undefined ? "DAP" : seed.incoterm)},
            ${lit(seed.status ?? "submitted")},
            ${nullableNumber(seed.submittedAt === undefined ? SUBMITTED_AT : seed.submittedAt)});
  `);
}

interface GenericQuoteSeed {
  id: string;
  rfqId?: string | null;
  status?: string;
  validUntil?: string | null;
  taxResolved?: number;
  totalMinor?: number;
  currency?: string;
  issuedAt?: string | null;
}

function seedGenericQuote(seed: GenericQuoteSeed): void {
  const rfqId = seed.rfqId ?? null;
  handle.exec(`
    INSERT INTO quotes
      (id, seller_org_id, buyer_org_id, rfq_id, version, status, firmness, valid_until, currency,
       market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
       issued_at)
    VALUES (${lit(seed.id)}, ${lit(SELLER_ORG)}, ${lit(BUYER_ORG)},
            ${rfqId === null ? "NULL" : lit(rfqId)}, 1, ${lit(seed.status ?? "issued")},
            'firm', ${nullable(seed.validUntil === undefined ? "2099-12-31" : seed.validUntil)},
            ${lit(seed.currency ?? "AUD")}, 'AU', 'GST', 1000, ${seed.taxResolved ?? 1},
            ${seed.totalMinor ?? 123456}, 0, ${seed.totalMinor ?? 123456},
            ${nullable(seed.issuedAt === undefined ? "2026-11-20 08:15:00" : seed.issuedAt)});
  `);
}

interface GenericLineSeed {
  quantity?: number;
  unitPriceMinor?: number;
  lineTotalMinor?: number;
  leadTimeDays?: number | null;
  confirmation?: string;
  engineCheck?: string | null;
}

function seedGenericLine(quoteId: string, lineNo: number, seed: GenericLineSeed = {}): void {
  const quantity = seed.quantity ?? 1;
  const unitPriceMinor = seed.unitPriceMinor ?? 40000;
  const lineTotalMinor = seed.lineTotalMinor ?? quantity * unitPriceMinor;
  handle.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
       line_total_minor, tax_rate_bp, taxable, lead_time_days, confirmation, engine_check,
       snapshot_json)
    VALUES (${lit(`ql_${quoteId}_${lineNo}`)}, ${lit(quoteId)}, ${lineNo},
            'product', ${lit(`Line ${lineNo}`)}, ${lit(SELLER_ORG)}, ${quantity},
            ${unitPriceMinor}, ${lineTotalMinor}, 1000, 1,
            ${nullableNumber(seed.leadTimeDays === undefined ? 14 : seed.leadTimeDays)},
            ${lit(seed.confirmation ?? "confirmed")},
            ${nullable(seed.engineCheck ?? null)}, '{}');
  `);
}

function seedLinkedRfq(): void {
  handle.exec(`
    INSERT INTO quote_requests
      (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
       buyer_name, buyer_company, org_id)
    VALUES (${lit(RFQ_ID)}, ${lit(BUYER_USER)}, 'EBATT-870 linked project', 'manual', 1, 'sent',
            'Hamilton', 'NZ', 'Ada Buyer', 'EBATT-870 buyer', ${lit(BUYER_ORG)});
  `);
}

function actor(orgId: string, name: string): ActorContext {
  return {
    org: { id: orgId, slug: orgId, kind: "business", name },
    membershipRole: "owner",
    projectAccess: "all",
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const buyerAuth = (): LetterLoadAuth => ({
  userId: OWNER_USER,
  email: BUYER_EMAIL,
  actor: actor(BUYER_ORG, "EBATT-870 Buyer Org"),
});

function unwrap(result: Awaited<ReturnType<typeof loadLetterContext>>): LetterContext {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
  return result.context;
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  createStubs();
  applyMigrations();
  seedOrganisations();
  seedManufacturer();
  db = createSqliteD1(handle).db;
});

afterEach(() => {
  handle.close();
});

describe("EBATT-870 Sprint 3 — loadLetterContext", () => {
  it("1: returns the stored legacy snapshot, manufacturer, goods and dates", async () => {
    seedLegacyQuote();
    seedLegacyResponse();

    const ctx = unwrap(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW));

    expect(ctx).toEqual({
      quoteId: RFQ_ID,
      responseId: RESP_ID,
      buyerNameDefault: "Ada Buyer",
      buyerCompany: "EBATT-870 buyer",
      buyerEmail: BUYER_EMAIL,
      supplierCompany: "EBATT-870 vendor",
      projectTitle: "Battery purchase",
      deliveryTo: "Auckland, NZ",
      quoteReference: RESP_ID,
      quoteDate: "2026-11-15",
      letterDate: "2026-12-03",
      currency: "NZD",
      goods: [
        {
          description: "EBATT-870 Model",
          quantity: 4,
          unitPrice: 1250.5,
          lineTotal: 5002,
        },
      ],
      total: 5002,
      leadTimeDays: 21,
      incoterm: "DAP",
    });
  });

  it("2: refuses a legacy RFQ owned by another user with not_owner", async () => {
    seedLegacyQuote({ userId: "u870else" });
    seedLegacyResponse();

    expect(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "not_owner",
    });
  });

  it("3: returns not_found for an absent legacy RFQ id", async () => {
    expect(await loadLetterContext(db, "rfq-870-missing", RESP_ID, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("4: refuses a completed legacy RFQ with invalid_state", async () => {
    seedLegacyQuote({ status: "completed" });
    seedLegacyResponse();

    expect(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("5: returns response_not_found when the legacy response id is null", async () => {
    seedLegacyQuote();

    expect(await loadLetterContext(db, RFQ_ID, null, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "response_not_found",
    });
  });

  it("6: refuses a foreign or non-submitted legacy response", async () => {
    seedLegacyQuote();
    seedLegacyQuote({ id: OTHER_RFQ_ID });
    seedLegacyResponse({ quoteId: OTHER_RFQ_ID });
    seedLegacyResponse({ id: OTHER_RESP_ID, status: "under_review" });

    expect(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "response_not_found",
    });
    expect(await loadLetterContext(db, RFQ_ID, OTHER_RESP_ID, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it('7: renders "to be agreed" for a null buyer snapshot and never reads users.email', async () => {
    handle.exec(`INSERT INTO users (id, email) VALUES (${lit(OWNER_USER)}, ${lit(OWNER_EMAIL)});`);
    seedLegacyQuote({ buyerName: null, buyerCompany: null });
    seedLegacyResponse();

    const ctx = unwrap(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW));

    expect(ctx.buyerNameDefault).toBe("to be agreed");
    expect(ctx.buyerCompany).toBe("to be agreed");
    expect(JSON.stringify(ctx)).not.toContain(OWNER_EMAIL);
  });

  it("8: falls back to unit price x quantity when the stored total is null", async () => {
    seedLegacyQuote();
    seedLegacyResponse({ quantity: 3, unitPrice: 99.5, totalPrice: null });

    const ctx = unwrap(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW));

    expect(ctx.total).toBe(298.5);
    expect(ctx.goods[0].lineTotal).toBe(298.5);
  });

  it("9: formats delivery from stored city/country or falls back to to be agreed", async () => {
    seedLegacyQuote({ id: RFQ_ID, deliveryCity: "", deliveryCountry: "" });
    seedLegacyResponse({ id: RESP_ID });
    seedLegacyQuote({ id: OTHER_RFQ_ID, deliveryCity: "Wellington", deliveryCountry: "NZ" });
    seedLegacyResponse({ id: OTHER_RESP_ID, quoteId: OTHER_RFQ_ID });

    const empty = unwrap(await loadLetterContext(db, RFQ_ID, RESP_ID, buyerAuth(), NOW));
    const filled = unwrap(await loadLetterContext(db, OTHER_RFQ_ID, OTHER_RESP_ID, buyerAuth(), NOW));

    expect(empty.deliveryTo).toBe("to be agreed");
    expect(filled.deliveryTo).toBe("Wellington, NZ");
  });

  it("10: reads a q_ quote for its buyer from organisations and quote_lines", async () => {
    seedGenericQuote({ id: "q_870buyer" });
    seedGenericLine("q_870buyer", 1, { quantity: 2, unitPriceMinor: 40000, leadTimeDays: 14 });
    seedGenericLine("q_870buyer", 2, {
      quantity: 1,
      unitPriceMinor: 43456,
      leadTimeDays: 7,
    });

    const ctx = unwrap(await loadLetterContext(db, "q_870buyer", null, buyerAuth(), NOW));

    expect(ctx).toEqual({
      quoteId: "q_870buyer",
      responseId: null,
      buyerNameDefault: "to be agreed",
      buyerCompany: "EBATT-870 Buyer Org",
      buyerEmail: BUYER_EMAIL,
      supplierCompany: "EBATT-870 Supplier Org",
      projectTitle: "Battery purchase",
      deliveryTo: "to be agreed",
      quoteReference: "q_870buyer",
      quoteDate: "2026-11-20",
      letterDate: "2026-12-03",
      currency: "AUD",
      goods: [
        { description: "Line 1", quantity: 2, unitPrice: 400, lineTotal: 800 },
        { description: "Line 2", quantity: 1, unitPrice: 434.56, lineTotal: 434.56 },
      ],
      total: 1_234.56,
      leadTimeDays: 14,
      incoterm: null,
    });
  });

  it("11: refuses a q_ quote for its seller, a stranger and an undefined actor", async () => {
    seedGenericQuote({ id: "q_870seller" });
    seedGenericLine("q_870seller", 1);

    const sellerAuth: LetterLoadAuth = {
      userId: "u870seller",
      email: "seller@ebatt870.invalid",
      actor: actor(SELLER_ORG, "EBATT-870 Supplier Org"),
    };
    const strangerAuth: LetterLoadAuth = {
      userId: "u870other",
      email: "other@ebatt870.invalid",
      actor: actor("org_ebatt870_stranger", "Stranger Org"),
    };
    const noActorAuth: LetterLoadAuth = { userId: "u870noactor", email: "no@ebatt870.invalid" };

    expect(await loadLetterContext(db, "q_870seller", null, sellerAuth, NOW)).toEqual({
      ok: false,
      error: "not_buyer",
    });
    expect(await loadLetterContext(db, "q_870seller", null, strangerAuth, NOW)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await loadLetterContext(db, "q_870seller", null, noActorAuth, NOW)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("12: refuses an issued but indicative q_ quote with invalid_state", async () => {
    seedGenericQuote({ id: "q_870unconfirmed" });
    seedGenericLine("q_870unconfirmed", 1, { confirmation: "indicative" });
    seedGenericQuote({ id: "q_870expired", validUntil: "2020-01-01" });
    seedGenericLine("q_870expired", 1);

    expect(await loadLetterContext(db, "q_870unconfirmed", null, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "invalid_state",
    });
    expect(await loadLetterContext(db, "q_870expired", null, buyerAuth(), NOW)).toEqual({
      ok: false,
      error: "invalid_state",
    });
  });

  it("13: reads project title and delivery from the linked RFQ, or the documented defaults", async () => {
    seedLinkedRfq();
    seedGenericQuote({ id: "q_870linked", rfqId: RFQ_ID });
    seedGenericLine("q_870linked", 1);
    seedGenericQuote({ id: "q_870unlinked" });
    seedGenericLine("q_870unlinked", 1);

    const linked = unwrap(await loadLetterContext(db, "q_870linked", null, buyerAuth(), NOW));
    const unlinked = unwrap(await loadLetterContext(db, "q_870unlinked", null, buyerAuth(), NOW));

    expect(linked.projectTitle).toBe("EBATT-870 linked project");
    expect(linked.deliveryTo).toBe("Hamilton, NZ");
    expect(unlinked.projectTitle).toBe("Battery purchase");
    expect(unlinked.deliveryTo).toBe("to be agreed");
  });
});
