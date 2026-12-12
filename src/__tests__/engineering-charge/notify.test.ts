/**
 * EBATT-906 Sprint 1: the engineering-charge email notices (spec §8 cases 1–10).
 *
 * `runChargeNotice` and `scheduleChargeNotice` run for real against an in-memory database built
 * from migration 0126 over stub parents, with the real `resolveTenantById`/buyer-identity reads.
 * Only `globalThis.fetch` is spied (the `comm.ts`/`resend.test.ts` pattern), so the sender still
 * builds its request. Does NOT prove production D1, real Resend delivery or the HTTP routes (the
 * §8.A probe does that against a preview).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  runChargeNotice, scheduleChargeNotice,
  type ChargeNoticeJob, type NoticeEnv,
} from "@/lib/engineering-charge/notify";
import type { EngineeringChargeEvent } from "@/lib/engineering-charge/types";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes?: number } };

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter over the SQLite handle; `counter` counts every prepare() call. */
function adapter(handle: SqliteDb, counter?: { reads: number }): D1Database {
  const prepare = (query: string): Statement => {
    if (counter !== undefined) counter.reads += 1;
    const stmt = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const statement: Statement = {
      bind: (...values: unknown[]) => {
        args = values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        const info = stmt.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
    };
    return statement;
  };
  return { prepare, batch: async () => [] } as unknown as D1Database;
}

const chargeSql = readFileSync(
  join(process.cwd(), "migrations/0126_engineering-charges.sql"), "utf-8",
);
/** The columns `resolveTenantById`/`rowToTenantConfig` read, from migrations 0004 and 0125. */
const STUB_PARENTS = [
  `CREATE TABLE quote_requests (id TEXT PRIMARY KEY, org_id TEXT, title TEXT,
     buyer_name TEXT, buyer_company TEXT)`,
  `CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, domain TEXT, display_name TEXT,
     from_email TEXT, reply_to_email TEXT, cors_origin TEXT, cookie_domain TEXT,
     stripe_product_prefix TEXT, source_site TEXT, is_active INTEGER, logo_url TEXT,
     primary_color_hex TEXT, product_name TEXT, catalog_scope TEXT, site_settings TEXT)`,
  "CREATE TABLE tenant_domains (tenant_id TEXT, host TEXT)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT)",
  "CREATE TABLE memberships (user_id TEXT, org_id TEXT, role TEXT)",
  "CREATE TABLE quotes (id TEXT PRIMARY KEY)",
];

const TENANT_ID = "site_1";
const DOMAIN = "volt-site.test";
const DISPLAY_NAME = "Volt Site";
const FROM_EMAIL = "Volt Site <charge@volt-site.test>";
const BUYER_EMAIL = "buyer@ra.example";
const BUYER_NAME = "Jo Buyer";
const RFQ_TITLE = "Battery rack design";
const EVENT_ID = "ev_notice_1";

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sqlVal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : lit(value);

interface ChargeSeed {
  id?: string;
  rfqId?: string;
  siteId?: string;
  vendorOrgId?: string;
  buyerOrgId?: string;
  buyerUserId?: string;
  status?: string;
  amountMinor?: number | null;
  currency?: string | null;
  acceptedAmountMinor?: number | null;
  acceptedCurrency?: string | null;
  deliveredQuoteId?: string | null;
  buyerContactEmail?: string | null;
  waiverBasis?: string | null;
  waiverNote?: string | null;
}

let db: SqliteDb;
let d1: D1Database;
let readCounter: { reads: number };

const rows = (query: string): Row[] => db.prepare(query).all();

function seedTenant(overrides: Partial<{ id: string; domain: string; isActive: number }> = {}): void {
  const id = overrides.id ?? TENANT_ID;
  db.exec(`INSERT INTO tenants
    (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
     stripe_product_prefix, source_site, is_active, product_name, catalog_scope, site_settings)
    VALUES (${lit(id)}, 'Volt', ${lit(overrides.domain ?? DOMAIN)}, ${lit(DISPLAY_NAME)},
      ${lit(FROM_EMAIL)}, 'reply@volt-site.test', ${lit(`https://${DOMAIN}`)}, ${lit(DOMAIN)},
      'volt', ${lit(DOMAIN)}, ${overrides.isActive ?? 1}, 'Volt Product', 'tenant_plus_global', NULL)`);
}

function seedRfq(id = "rfq_1", orgId = "org_b"): void {
  db.exec(`INSERT INTO quote_requests (id, org_id, title, buyer_name, buyer_company)
    VALUES (${lit(id)}, ${lit(orgId)}, ${lit(RFQ_TITLE)}, ${lit(BUYER_NAME)}, 'Acme Ltd')`);
}

function seedCharge(seed: ChargeSeed = {}): string {
  const id = seed.id ?? "ec_1";
  db.exec(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     amount_minor, currency, accepted_amount_minor, accepted_currency, delivered_quote_id,
     buyer_contact_email, waiver_basis, waiver_note)
    VALUES (${lit(id)}, ${lit(seed.rfqId ?? "rfq_1")}, ${lit(seed.siteId ?? TENANT_ID)},
      ${lit(seed.vendorOrgId ?? "org_v")}, ${lit(seed.buyerOrgId ?? "org_b")},
      ${lit(seed.buyerUserId ?? "user_b")}, ${lit(seed.status ?? "requested")},
      ${sqlVal(seed.amountMinor ?? null)}, ${sqlVal(seed.currency ?? null)},
      ${sqlVal(seed.acceptedAmountMinor ?? null)}, ${sqlVal(seed.acceptedCurrency ?? null)},
      ${sqlVal(seed.deliveredQuoteId ?? null)}, ${sqlVal(seed.buyerContactEmail ?? null)},
      ${sqlVal(seed.waiverBasis ?? null)}, ${sqlVal(seed.waiverNote ?? null)})`);
  return id;
}

function seedEvent(chargeId: string, event: EngineeringChargeEvent, id = EVENT_ID): string {
  db.exec(`INSERT INTO engineering_charge_events
    (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
    VALUES (${lit(id)}, ${lit(chargeId)}, ${lit(event)}, 'buyer', 'user_b', NULL, NULL, NULL,
      '2026-12-05T06:00:00.000Z')`);
  return id;
}

const eventRow = (id: string): Row | undefined =>
  rows(`SELECT * FROM engineering_charge_events WHERE id = ${lit(id)}`)[0];

let fetchSpy: MockInstance<typeof globalThis.fetch>;
let warnSpy: MockInstance<typeof console.warn>;

function spyFetch(status = 200): MockInstance<typeof globalThis.fetch> {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
  return fetchSpy;
}

interface Sent {
  url: string;
  from: unknown;
  to: unknown;
  subject: string;
  text: string;
  idempotencyKey: string | undefined;
}

function sent(): Sent[] {
  return fetchSpy.mock.calls.map(([url, init]) => {
    const requestInit = init as RequestInit;
    const body = JSON.parse(String(requestInit.body)) as Record<string, unknown>;
    const headers = requestInit.headers as Record<string, string>;
    return {
      url: String(url),
      from: body.from,
      to: body.to,
      subject: String(body.subject),
      text: String(body.text),
      idempotencyKey: headers["Idempotency-Key"],
    };
  });
}

const env = (key: string | undefined): NoticeEnv => ({ DB: d1, RESEND_API_KEY: key });
const job = (chargeId: string, eventId: string, event: EngineeringChargeEvent): ChargeNoticeJob =>
  ({ chargeId, eventId, event });

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(chargeSql);
  readCounter = { reads: 0 };
  d1 = adapter(db, readCounter);
  seedTenant();
  db.exec(`
    INSERT INTO organisations (id) VALUES ('org_v'), ('org_b'), ('org_other');
    INSERT INTO users (id, email) VALUES
      ('user_b', ${lit(BUYER_EMAIL)}),
      ('user_owner', 'owner@ra.example'),
      ('user_admin', 'ADMIN@ra.example'),
      ('user_member', 'member@ra.example'),
      ('user_viewer', 'viewer@ra.example');
    INSERT INTO memberships (user_id, org_id, role) VALUES
      ('user_owner', 'org_v', 'owner'),
      ('user_admin', 'org_v', 'admin'),
      ('user_member', 'org_v', 'member'),
      ('user_viewer', 'org_v', 'viewer');
    INSERT INTO quotes (id) VALUES ('q_delivered');
  `);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("EBATT-906 — runChargeNotice templates, recipients and links", () => {
  it("1: request sends E-1 to the vendor owner and admin only, lower-cased and de-duplicated", async () => {
    seedRfq();
    const chargeId = seedCharge();
    const eventId = seedEvent(chargeId, "request");
    spyFetch(200);

    const status = await runChargeNotice(env("test-key"), job(chargeId, eventId, "request"));
    expect(status).toBe("sent");

    const messages = sent();
    expect(messages).toHaveLength(2);
    expect(messages.map((m) => m.to).sort()).toEqual(["admin@ra.example", "owner@ra.example"]);
    const link = `https://${DOMAIN}/seller/rfqs/rfq_1/quote`;
    for (const message of messages) {
      expect(message.from).toBe(FROM_EMAIL);
      expect(message.subject).toBe("A buyer asked for a firm price");
      expect(message.text).toBe(
        `${BUYER_NAME} asked ${DISPLAY_NAME} for a firm price on “${RFQ_TITLE}”. `
        + `Set your engineering charge or waive it: ${link}`,
      );
      expect(message.text).not.toContain("member@");
      expect(message.text).not.toContain("viewer@");
    }
    expect(eventRow(eventId)?.notice_status).toBe("sent");
  });

  it("2: offer sends E-2 to the buyer only with the formatted amount and RFQ link", async () => {
    seedRfq();
    const chargeId = seedCharge({ amountMinor: 123456, currency: "AUD" });
    const eventId = seedEvent(chargeId, "offer");
    spyFetch(200);

    expect(await runChargeNotice(env("test-key"), job(chargeId, eventId, "offer"))).toBe("sent");
    const messages = sent();
    expect(messages).toHaveLength(1);
    expect(messages[0].to).toBe(BUYER_EMAIL);
    expect(messages[0].subject).toBe(`${DISPLAY_NAME} sent its engineering charge`);
    expect(messages[0].text).toBe(
      `${DISPLAY_NAME} has set an engineering charge of A$1,234.56 for a firm price on `
      + `“${RFQ_TITLE}”. Review it before you accept: https://${DOMAIN}/quotes/rfq_1`,
    );
  });

  it("3: waive sends E-3, close sends E-6 and deliver sends E-5 with the quote link", async () => {
    seedRfq("rfq_waive");
    seedRfq("rfq_close");
    seedRfq("rfq_deliver");
    const waive = seedCharge({ id: "ec_waive", rfqId: "rfq_waive" });
    const close = seedCharge({ id: "ec_close", rfqId: "rfq_close" });
    const deliver = seedCharge({ id: "ec_deliver", rfqId: "rfq_deliver", deliveredQuoteId: "q_delivered" });

    spyFetch(200);
    expect(await runChargeNotice(env("test-key"), job(waive, seedEvent(waive, "waive", "ev_waive"), "waive"))).toBe("sent");
    expect(sent()[0].subject).toBe(`${DISPLAY_NAME} waived its engineering charge`);
    expect(sent()[0].text).toBe(
      `${DISPLAY_NAME} waived its engineering charge for “${RFQ_TITLE}”. https://${DOMAIN}/quotes/rfq_waive`,
    );

    fetchSpy.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    expect(await runChargeNotice(env("test-key"), job(close, seedEvent(close, "close", "ev_close"), "close"))).toBe("sent");
    expect(sent()[0].subject).toBe(`${DISPLAY_NAME} closed your request`);
    expect(sent()[0].text).toBe(
      `${DISPLAY_NAME} closed your request for “${RFQ_TITLE}”. https://${DOMAIN}/quotes/rfq_close`,
    );

    fetchSpy.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    expect(await runChargeNotice(env("test-key"), job(deliver, seedEvent(deliver, "deliver", "ev_deliver"), "deliver"))).toBe("sent");
    expect(sent()[0].subject).toBe(`${DISPLAY_NAME} issued your firm quote`);
    expect(sent()[0].text).toBe(
      `${DISPLAY_NAME} issued its firm quote for “${RFQ_TITLE}”. https://${DOMAIN}/quotes/q_delivered`,
    );
  });

  it("4: accept sends E-4 with the accepted amount; decline with the last offered amount", async () => {
    seedRfq("rfq_accept");
    seedRfq("rfq_decline");
    const accept = seedCharge({
      id: "ec_accept", rfqId: "rfq_accept", amountMinor: 500000, currency: "AUD",
      acceptedAmountMinor: 123456, acceptedCurrency: "AUD",
    });
    const decline = seedCharge({ id: "ec_decline", rfqId: "rfq_decline", amountMinor: 654321, currency: "AUD" });

    spyFetch(200);
    expect(await runChargeNotice(env("test-key"), job(accept, seedEvent(accept, "accept", "ev_accept"), "accept"))).toBe("sent");
    expect(sent()[0].subject).toBe("The buyer accepted your charge");
    expect(sent()[0].text).toBe(
      `The buyer accepted A$1,234.56 for “${RFQ_TITLE}”. https://${DOMAIN}/seller/rfqs/rfq_accept/quote`,
    );

    fetchSpy.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    expect(await runChargeNotice(env("test-key"), job(decline, seedEvent(decline, "decline", "ev_decline"), "decline"))).toBe("sent");
    expect(sent()[0].subject).toBe("The buyer declined your charge");
    expect(sent()[0].text).toBe(
      `The buyer declined A$6,543.21 for “${RFQ_TITLE}”. https://${DOMAIN}/seller/rfqs/rfq_decline/quote`,
    );
  });

  it("5: receive, withdraw and credited send nothing and write skipped/no_notice", async () => {
    seedRfq("rfq_none");
    const chargeId = seedCharge({ id: "ec_none", rfqId: "rfq_none" });
    spyFetch(200);

    const cases: EngineeringChargeEvent[] = ["receive", "withdraw", "credited"];
    for (const [index, event] of cases.entries()) {
      const eventId = seedEvent(chargeId, event, `ev_none_${index}`);
      expect(await runChargeNotice(env("test-key"), job(chargeId, eventId, event))).toBe("skipped");
      expect(eventRow(eventId)?.notice_status).toBe("skipped");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    const lines = warnSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.event).toBe("engineering_charge_notice");
      expect(line.status).toBe("skipped");
      expect(line.reason).toBe("no_notice");
    }
  });

  it("6: status branches — fetch 500 failed; no key, no recipient and no context skipped; sibling untouched", async () => {
    seedRfq("rfq_branch");
    seedRfq("rfq_notitle");
    seedRfq("rfq_baddomain");
    seedRfq("rfq_notenant");
    const chargeId = seedCharge({ id: "ec_branch", rfqId: "rfq_branch", amountMinor: 1000, currency: "AUD" });
    const sibling = seedEvent(chargeId, "offer", "ev_sibling");
    const target = seedEvent(chargeId, "offer", "ev_target");

    spyFetch(500);
    expect(await runChargeNotice(env("test-key"), job(chargeId, target, "offer"))).toBe("failed");
    expect(eventRow(target)?.notice_status).toBe("failed");
    expect(eventRow(sibling)?.notice_status).toBeNull();

    expect(await runChargeNotice(env(undefined), job(chargeId, target, "offer"))).toBe("skipped");
    expect(eventRow(target)?.notice_status).toBe("skipped");

    db.exec("UPDATE memberships SET role = 'member' WHERE user_id IN ('user_owner', 'user_admin')");
    expect(await runChargeNotice(env("test-key"), job(chargeId, target, "request"))).toBe("skipped");

    // A charge whose buyer org does not own the RFQ reads no title: no_context.
    const noTitle = seedCharge({ id: "ec_notitle", rfqId: "rfq_notitle", buyerOrgId: "org_other" });
    expect(await runChargeNotice(env("test-key"), job(noTitle, seedEvent(noTitle, "offer", "ev_notitle"), "offer")))
      .toBe("skipped");

    // An invalid tenant domain yields no origin.
    db.exec("UPDATE tenants SET domain = 'bad host' WHERE id = 'site_1'");
    const badDomain = seedCharge({ id: "ec_baddomain", rfqId: "rfq_baddomain", amountMinor: 1000, currency: "AUD" });
    expect(await runChargeNotice(env("test-key"), job(badDomain, seedEvent(badDomain, "offer", "ev_baddomain"), "offer")))
      .toBe("skipped");
    db.exec(`UPDATE tenants SET domain = ${lit(DOMAIN)} WHERE id = 'site_1'`);

    // A missing tenant row falls back to ebatt; its id differs from the charge's site.
    seedTenant({ id: "site_gone", domain: "gone.test", isActive: 0 });
    const noTenant = seedCharge({
      id: "ec_notenant", rfqId: "rfq_notenant", siteId: "site_gone",
      amountMinor: 1000, currency: "AUD", buyerOrgId: "org_b",
    });
    expect(await runChargeNotice(env("test-key"), job(noTenant, seedEvent(noTenant, "offer", "ev_notenant"), "offer")))
      .toBe("skipped");
  });

  it("7: privacy — no body carries the waiver fields, the buyer email or a user id", async () => {
    const secrets = ["relationship", "private waiver note", "buyer-contact@ra.example"];
    const events: EngineeringChargeEvent[] = ["request", "offer", "waive", "accept", "decline", "deliver", "close"];
    spyFetch(200);

    for (const [index, event] of events.entries()) {
      seedRfq(`rfq_priv_${index}`);
      const chargeId = seedCharge({
        id: `ec_priv_${index}`, rfqId: `rfq_priv_${index}`, amountMinor: 123456, currency: "AUD",
        acceptedAmountMinor: 123456, acceptedCurrency: "AUD", deliveredQuoteId: "q_delivered",
        buyerContactEmail: secrets[2], waiverBasis: secrets[0], waiverNote: secrets[1],
      });
      const eventId = seedEvent(chargeId, event, `ev_priv_${index}`);
      await runChargeNotice(env("test-key"), job(chargeId, eventId, event));
    }

    const messages = sent();
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      for (const secret of [...secrets, BUYER_EMAIL]) {
        expect(message.subject).not.toContain(secret);
        expect(message.text).not.toContain(secret);
      }
      expect(message.text).not.toContain("waiverBasis");
      expect(message.text).not.toContain("waiverNote");
      expect(message.text).not.toContain("buyerContactEmail");
    }
  });

  it("8: from is the tenant's from_email; each idempotency key names charge, event and index", async () => {
    seedRfq();
    const chargeId = seedCharge();
    const eventId = seedEvent(chargeId, "request");
    spyFetch(200);

    expect(await runChargeNotice(env("test-key"), job(chargeId, eventId, "request"))).toBe("sent");
    const messages = sent();
    expect(messages).toHaveLength(2);
    messages.forEach((message, index) => {
      expect(message.from).toBe(FROM_EMAIL);
      expect(message.url).toBe("https://api.resend.com/emails");
      expect(message.idempotencyKey).toBe(`engineering-charge/${chargeId}/${eventId}/${index}`);
    });
  });

  it("9: a notice never changes the charge; only the event's notice_status differs", async () => {
    seedRfq();
    const chargeId = seedCharge({
      amountMinor: 123456, currency: "AUD", acceptedAmountMinor: 123456,
      acceptedCurrency: "AUD", buyerContactEmail: BUYER_EMAIL,
    });
    const eventId = seedEvent(chargeId, "accept");
    spyFetch(200);

    const before = JSON.stringify(rows(`SELECT * FROM engineering_charges WHERE id = ${lit(chargeId)}`));
    const eventsBefore = rows(`SELECT * FROM engineering_charge_events`).length;
    expect(await runChargeNotice(env("test-key"), job(chargeId, eventId, "accept"))).toBe("sent");
    const after = JSON.stringify(rows(`SELECT * FROM engineering_charges WHERE id = ${lit(chargeId)}`));

    expect(after).toBe(before);
    expect(rows(`SELECT * FROM engineering_charge_events`).length).toBe(eventsBefore);
    expect(eventRow(eventId)?.notice_status).toBe("sent");
  });

  it("10: scheduleChargeNotice without a Cloudflare context does not throw and reads no D1", () => {
    Reflect.deleteProperty(globalThis, Symbol.for("__cloudflare-context__"));
    const before = readCounter.reads;
    expect(() => scheduleChargeNotice("ec_1", EVENT_ID, "request")).not.toThrow();
    expect(readCounter.reads).toBe(before);
  });
});
