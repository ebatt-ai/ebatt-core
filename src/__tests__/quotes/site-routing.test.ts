/**
 * EBATT-659 (MT-P1A-S2) Sprint 3: the submit write path over real SQLite.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock of the
 * code under test: migration 0086 then 0087 are applied to stub tables, and `submitQuoteRequest`
 * runs through a small in-test D1 adapter. The adapter's `batch` is a real
 * BEGIN / COMMIT / ROLLBACK transaction, so test 6 (the UNIQUE backstop rolls the status flip back)
 * means what it says.
 *
 * Proves: an owner-routed submit writes exactly one stored `site_owner` invitation and no
 * manufacturer junction row; a platform submit keeps the junction rows; the buyer org and site are
 * stored; a legacy caller without attribution leaves the stored columns alone; the routing read
 * fails closed (no platform fallback) and follows A4's active-org inner join; ownership is unchanged.
 * Does NOT prove: the route wiring (Sprint 3's match/submit route tests and §8.A RA-659a–e/i) or
 * production D1 state (spec §9).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  NO_PUBLISHER,
  PLATFORM_ROUTING,
  loadRfqRoutingDecision,
  loadSiteOwnerFacts,
  loadStandardSystemPublisher,
  type RfqRoutingBlock,
} from "@/lib/quotes/routing";
import { submitQuoteRequest } from "@/lib/quotes/queries";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = readFileSync(join(dir, "0072_quote-requests-source-type-codification.sql"), "utf-8");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

const U_CUSTOMER = "u_customer";
const U_EBATT = "u_ebatt";
const U_PB_MEMBER = "u_pb_member";
const CUSTOMER_DRAFT = "qr_customer_draft";
const EBATT_DRAFT = "qr_ebatt_draft";
const PREFILLED_DRAFT = "qr_prefilled_draft";
const VENDOR_NAME = "RA659-Vendor";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const personalOrgId = (userId: string): string => `org_u_${userId}`;

const KERERU_BLOCK: RfqRoutingBlock = {
  mode: "owner_only",
  inviteeOrgId: "org_kereru",
  reason: "site_owner",
  siteOwnerName: "Kereru Power",
  publisherName: null,
};
const PLATFORM_BLOCK: RfqRoutingBlock = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
  siteOwnerName: null,
  publisherName: null,
};

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

/** A D1Database-shaped adapter; `batch` runs its statements inside one real transaction. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        statement.all(...args);
        return { results: [], success: true, meta: {} };
      },
      execute: () => statement.all(...args),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          statement.execute();
          return { results: [], success: true, meta: {} };
        });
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

let handle: SqliteDb;
let db: D1Database;
let vendorId = 0;

const rows = (query: string): Row[] => handle.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Stub tables the two migrations need, plus the real 0072 quote_requests DDL. */
function createStubs(): void {
  handle.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user',
      first_name TEXT,
      last_name TEXT,
      company_name TEXT
    );

    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT,
      vendor_type TEXT NOT NULL DEFAULT 'battery'
        CHECK (vendor_type IN ('battery', 'dc_system', 'both'))
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      regions_served TEXT NOT NULL DEFAULT '[]',
      chemistries_offered TEXT NOT NULL DEFAULT '[]',
      min_order_value_usd INTEGER,
      typical_lead_time_days INTEGER,
      accepts_rfq INTEGER NOT NULL DEFAULT 1,
      max_capacity_ah REAL,
      min_capacity_ah REAL,
      voltage_ranges TEXT DEFAULT '[]',
      certifications TEXT DEFAULT '[]',
      profile_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (profile_status IN ('pending', 'active', 'suspended')),
      notes TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      updated_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);

    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power'), ('ethospower', 'EthosPower');

    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role,
      first_name, last_name, company_name) VALUES
      ('${U_CUSTOMER}', 'customer@example.test', 0, 'active', 'kereru', 'user',
        'Ada', 'Lovelace', 'Analytical Engines Ltd'),
      ('${U_EBATT}', 'ebatt@example.test', 1, 'active', 'ebatt', 'user',
        'Grace', 'Hopper', 'Naval Systems'),
      ('${U_PB_MEMBER}', 'member@kereru.example', 1, 'active', 'kereru', 'user',
        NULL, NULL, NULL);
  `);
  handle.exec(quoteRequestsDdl);
  handle.exec(migration("quote-buyer-identity"));
  // 0009's junction table (the platform-path write target).
  handle.exec(`
    CREATE TABLE quote_request_manufacturers (
      quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      sent_at INTEGER,
      viewed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'viewed', 'responded', 'declined', 'expired')),
      decline_reason TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (quote_request_id, manufacturer_id)
    ) STRICT;
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec("UPDATE tenants SET owner_org_id = 'org_kereru' WHERE id = 'kereru';");
  handle.exec(`INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
    ('org_kereru','C1','active','test'),
    ('org_kereru','C2','active','test'),
    ('org_kereru','C3','active','test'),
    ('org_kereru','C5','active','test'),
    ('org_kereru','C6','active','test');`);
  handle.exec(migration("rfq-invitations"));
  // EBATT-679 Sprint 3: the real catalogue table and the stored standard-system pair.
  handle.exec(readFileSync(join(dir, "0063_dc-systems-catalog.sql"), "utf-8"));
  handle.exec(migration("dc-systems-publisher-owned"));
  handle.exec(migration("dc-systems-row-version"));
  handle.exec(migration("quote-requests-standard-system"));
  // 0090 seeds Eaton as an eligible dc_system vendor; the cases below count their matches exactly.
  handle.exec(`DELETE FROM manufacturers WHERE name = 'Eaton';`);
}

function seedVendor(): void {
  handle.exec(`INSERT INTO manufacturers (name, country) VALUES (${lit(VENDOR_NAME)}, 'NZ');`);
  const id = Number(rows(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`)[0]?.id);
  if (!Number.isInteger(id)) throw new Error(`could not read back the id of ${VENDOR_NAME}`);
  vendorId = id;
  handle.exec(`INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status)
    VALUES (${id}, 1, 'active');`);
}

/** Drafts are inserted directly so each test controls status, org_id and site_id. */
function seedDrafts(): void {
  handle.exec(`
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status)
      VALUES (${lit(CUSTOMER_DRAFT)}, '${U_CUSTOMER}', 'Customer RFQ', 'manual', 1, 'draft');
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status)
      VALUES (${lit(EBATT_DRAFT)}, '${U_EBATT}', 'Ebatt RFQ', 'manual', 1, 'draft');
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status, org_id, site_id)
      VALUES (${lit(PREFILLED_DRAFT)}, '${U_CUSTOMER}', 'Prefilled RFQ', 'manual', 1, 'draft',
              'org_u_${U_CUSTOMER}', 'kereru');
  `);
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  createStubs();
  seedVendor();
  seedDrafts();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-659 Sprint 3 — submit write path routing", () => {
  it("1: owner-routed submit stores one site_owner invitation and no junction rows", async () => {
    const outcome = await submitQuoteRequest(
      db,
      CUSTOMER_DRAFT,
      U_CUSTOMER,
      undefined,
      "kereru",
      { orgId: personalOrgId(U_CUSTOMER), routing: KERERU_BLOCK },
    );

    expect(outcome.error).toBeNull();
    const result = outcome.result!;
    expect(result.invitationsCreated).toBe(1);
    expect(result.routingMode).toBe("owner_only");
    expect(result.manufacturersMatched).toBe(0);
    expect(result.matchResults.matches).toEqual([]);
    expect(result.routing.siteOwnerName).toBe("Kereru Power");

    const invitations = rows(
      `SELECT invitee_org_id, role, reason, status, sla_deadline
         FROM rfq_invitations WHERE rfq_id = ${lit(CUSTOMER_DRAFT)}`,
    );
    expect(invitations).toHaveLength(1);
    expect(invitations[0].invitee_org_id).toBe("org_kereru");
    expect(invitations[0].role).toBe("prime");
    expect(invitations[0].reason).toBe("site_owner");
    expect(invitations[0].status).toBe("pending");

    const quote = rows(
      `SELECT status, org_id, site_id, expires_at, buyer_name, buyer_company
         FROM quote_requests WHERE id = ${lit(CUSTOMER_DRAFT)}`,
    )[0];
    expect(quote.status).toBe("submitted");
    expect(quote.org_id).toBe(personalOrgId(U_CUSTOMER));
    expect(quote.site_id).toBe("kereru");
    expect(quote.buyer_name).toBe("Ada Lovelace");
    expect(quote.buyer_company).toBe("Analytical Engines Ltd");
    expect(Number(invitations[0].sla_deadline)).toBe(Number(quote.expires_at));

    // A3: the active vendor is never considered, so no junction row exists at all.
    expect(count(
      `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${lit(CUSTOMER_DRAFT)}`,
    )).toBe(0);
    expect(result.quote.orgId).toBe(personalOrgId(U_CUSTOMER));
    expect(result.quote.siteId).toBe("kereru");
    expect(result.quote.buyerName).toBe("Ada Lovelace");
    expect(result.quote.buyerCompany).toBe("Analytical Engines Ltd");
  });

  it("2: platform attribution writes the vendor junction row and no invitation", async () => {
    const outcome = await submitQuoteRequest(
      db,
      EBATT_DRAFT,
      U_EBATT,
      undefined,
      "ebatt",
      { orgId: personalOrgId(U_EBATT), routing: PLATFORM_BLOCK },
    );

    expect(outcome.error).toBeNull();
    const result = outcome.result!;
    expect(result.invitationsCreated).toBe(0);
    expect(result.routingMode).toBe("platform");
    expect(result.routing.siteOwnerName).toBeNull();
    expect(result.manufacturersMatched).toBe(1);

    const junction = rows(
      `SELECT manufacturer_id FROM quote_request_manufacturers
        WHERE quote_request_id = ${lit(EBATT_DRAFT)}`,
    );
    expect(junction).toHaveLength(1);
    expect(Number(junction[0].manufacturer_id)).toBe(vendorId);
    expect(count(
      `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id = ${lit(EBATT_DRAFT)}`,
    )).toBe(0);

    const quote = rows(
      `SELECT org_id, site_id, buyer_name, buyer_company
         FROM quote_requests WHERE id = ${lit(EBATT_DRAFT)}`,
    )[0];
    expect(quote.org_id).toBe(personalOrgId(U_EBATT));
    expect(quote.site_id).toBe("ebatt");
    expect(quote.buyer_name).toBe("Grace Hopper");
    expect(quote.buyer_company).toBe("Naval Systems");
    expect(result.quote.buyerName).toBe("Grace Hopper");
    expect(result.quote.buyerCompany).toBe("Naval Systems");
  });

  it("3: a legacy caller without attribution leaves the stored org and site alone", async () => {
    const outcome = await submitQuoteRequest(db, PREFILLED_DRAFT, U_CUSTOMER);

    expect(outcome.error).toBeNull();
    expect(outcome.result!.routingMode).toBe("platform");
    expect(outcome.result!.invitationsCreated).toBe(0);
    expect(count(
      `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id = ${lit(PREFILLED_DRAFT)}`,
    )).toBe(0);
    expect(count(
      `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${lit(PREFILLED_DRAFT)}`,
    )).toBe(1);

    const quote = rows(
      `SELECT org_id, site_id FROM quote_requests WHERE id = ${lit(PREFILLED_DRAFT)}`,
    )[0];
    expect(quote.org_id).toBe(personalOrgId(U_CUSTOMER));
    expect(quote.site_id).toBe("kereru");
  });

  it("4a: a failing routing read rejects instead of falling back to platform", async () => {
    const failing = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error("D1 unavailable");
          },
        }),
      }),
    } as unknown as D1Database;

    await expect(loadRfqRoutingDecision(failing, "kereru")).rejects.toThrow("D1 unavailable");
  });

  it("4b: a suspended owner, an unknown site and a NULL owner all read as platform", async () => {
    handle.exec(`UPDATE organisations SET status = 'suspended' WHERE id = 'org_kereru';`);
    expect(await loadSiteOwnerFacts(db, "kereru")).toEqual({
      orgId: null,
      orgName: null,
      capabilities: [],
    });
    expect(await loadRfqRoutingDecision(db, "kereru")).toEqual(PLATFORM_ROUTING);

    expect(await loadSiteOwnerFacts(db, "nope")).toEqual({
      orgId: null,
      orgName: null,
      capabilities: [],
    });
    // ethospower has no owner org (migration 0086 leaves owner_org_id NULL).
    expect(await loadSiteOwnerFacts(db, "ethospower")).toEqual({
      orgId: null,
      orgName: null,
      capabilities: [],
    });
  });

  it("4d: the healthy read returns the owner name and its active capabilities", async () => {
    expect(await loadSiteOwnerFacts(db, "kereru")).toEqual({
      orgId: "org_kereru",
      orgName: "Kereru Power",
      capabilities: ["C1", "C2", "C3", "C5", "C6"],
    });
    expect(await loadRfqRoutingDecision(db, "kereru")).toEqual({
      mode: "owner_only",
      inviteeOrgId: "org_kereru",
      reason: "site_owner",
    });
  });

  it("5: ownership is unchanged — another user cannot submit the draft", async () => {
    const outcome = await submitQuoteRequest(
      db,
      CUSTOMER_DRAFT,
      U_EBATT,
      undefined,
      "ebatt",
      { orgId: personalOrgId(U_EBATT), routing: PLATFORM_BLOCK },
    );

    expect(outcome.error).toBe("not_found");
    expect(count(
      `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id = ${lit(CUSTOMER_DRAFT)}`,
    )).toBe(0);
    expect(count(
      `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${lit(CUSTOMER_DRAFT)}`,
    )).toBe(0);
    expect(
      rows(`SELECT status FROM quote_requests WHERE id = ${lit(CUSTOMER_DRAFT)}`)[0].status,
    ).toBe("draft");
  });

  it("6: a UNIQUE collision rolls the status flip back with the invitation", async () => {
    handle.exec(`INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
      VALUES ('inv_existing', ${lit(CUSTOMER_DRAFT)}, 'org_kereru', 'prime', 'site_owner', 'pending');`);

    await expect(
      submitQuoteRequest(db, CUSTOMER_DRAFT, U_CUSTOMER, undefined, "kereru", {
        orgId: personalOrgId(U_CUSTOMER),
        routing: KERERU_BLOCK,
      }),
    ).rejects.toThrow();

    expect(
      rows(`SELECT status FROM quote_requests WHERE id = ${lit(CUSTOMER_DRAFT)}`)[0].status,
    ).toBe("draft");
    expect(count(
      `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${lit(CUSTOMER_DRAFT)}`,
    )).toBe(0);
    const invitations = rows(
      `SELECT id FROM rfq_invitations WHERE rfq_id = ${lit(CUSTOMER_DRAFT)}`,
    );
    expect(invitations).toHaveLength(1);
    expect(invitations[0].id).toBe("inv_existing");
  });
});

// --- EBATT-679 Sprint 3: publisher_routed submit over real SQLite ---

const DC_VENDOR_NAME = "RA679-Vendor";
const PB_SYSTEM = 679001;
const CUSTODIAN_SYSTEM = 679003;
const OTHER_PUBLISHER_SYSTEM = 679004;
const REUSED_SYSTEM = 679005;
const OTHER_ORG = "org_ra679_other";
/** 2025-10-09; every seeded catalogue row is older except the re-use falsifier's. */
const RFQ_CREATED_AT = 1760000000;
const OLD_ROW = "2020-01-01 00:00:00";
const PUB_PB = "qr_pub_pb";
const PUB_OWNER = "qr_pub_owner";
const PUB_CUST = "qr_pub_cust";
const PUB_REUSE = "qr_pub_reuse";

let dcVendorId = 0;

interface DcSystemSeed {
  id: number;
  publisherOrgId: string;
  version: number;
  status: string;
  /** dc_systems.created_at TEXT; seeded explicitly so the A12 guard is deterministic. */
  createdAt: string;
}

function insertDcSystem(seed: DcSystemSeed): void {
  handle.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage, created_at,
      publisher_org_id, version, status, system_code, manufacturer_id, market_countries)
    VALUES (${seed.id}, 48, 100, 500, 2100, 600, 600, 'C', 2100, 600, 600, 'B', 3, 3, 32, 'RA679',
      'Singapore', '1.342051, 103.942513', 1000.00, 'USD', '2019-2020', ${lit(seed.createdAt)},
      ${lit(seed.publisherOrgId)}, ${seed.version}, ${lit(seed.status)}, NULL, NULL, NULL);
  `);
}

/** Replace the catalogue row at `id` (what an operator re-import does to a custodian id). */
function replaceDcSystem(seed: DcSystemSeed): void {
  handle.exec(`DELETE FROM dc_systems WHERE id = ${seed.id};`);
  insertDcSystem(seed);
}

function seedPublisherFixtures(): void {
  handle.exec(`INSERT INTO manufacturers (name, country, vendor_type)
    VALUES (${lit(DC_VENDOR_NAME)}, 'NZ', 'dc_system');`);
  dcVendorId = Number(rows(`SELECT id FROM manufacturers WHERE name = ${lit(DC_VENDOR_NAME)}`)[0]?.id);
  if (!Number.isInteger(dcVendorId)) throw new Error(`could not read back ${DC_VENDOR_NAME}`);
  handle.exec(`INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status)
    VALUES (${dcVendorId}, 1, 'active');`);
  handle.exec(`INSERT INTO organisations (id, slug, kind, name)
    VALUES (${lit(OTHER_ORG)}, 'ra679-other', 'business', 'RA679 Other');`);

  insertDcSystem({ id: PB_SYSTEM, publisherOrgId: "org_kereru", version: 2, status: "published", createdAt: OLD_ROW });
  insertDcSystem({ id: CUSTODIAN_SYSTEM, publisherOrgId: "org_ebatt", version: 1, status: "published", createdAt: OLD_ROW });
  insertDcSystem({ id: OTHER_PUBLISHER_SYSTEM, publisherOrgId: OTHER_ORG, version: 1, status: "published", createdAt: OLD_ROW });
  insertDcSystem({ id: REUSED_SYSTEM, publisherOrgId: "org_ebatt", version: 1, status: "published", createdAt: OLD_ROW });

  const drafts: Array<[string, number, number]> = [
    [PUB_PB, PB_SYSTEM, 2],
    [PUB_OWNER, OTHER_PUBLISHER_SYSTEM, 1],
    [PUB_CUST, CUSTODIAN_SYSTEM, 1],
    [PUB_REUSE, REUSED_SYSTEM, 1],
  ];
  for (const [id, systemId, version] of drafts) {
    handle.exec(`INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status,
        created_at, standard_system_id, standard_system_version)
      VALUES (${lit(id)}, '${U_EBATT}', 'Publisher RFQ', 'dcsc_configurator', 1, 'draft',
        ${RFQ_CREATED_AT}, ${systemId}, ${version});`);
  }
}

async function submitOnPlatform(quoteId: string) {
  const outcome = await submitQuoteRequest(db, quoteId, U_EBATT, undefined, "ebatt", {
    orgId: personalOrgId(U_EBATT),
    routing: PLATFORM_BLOCK,
  });
  expect(outcome.error).toBeNull();
  return outcome.result!;
}

const invitationsFor = (quoteId: string): Row[] =>
  rows(`SELECT invitee_org_id, role, reason, status, sla_deadline
          FROM rfq_invitations WHERE rfq_id = ${lit(quoteId)}`);
const junctionFor = (quoteId: string): Row[] =>
  rows(`SELECT manufacturer_id FROM quote_request_manufacturers
         WHERE quote_request_id = ${lit(quoteId)}`);

describe("EBATT-679 Sprint 3 — publisher_routed submit", () => {
  beforeEach(() => {
    seedPublisherFixtures();
  });

  it("1: a platform site and a Kereru Power row invite Kereru Power only, with no platform matching", async () => {
    const result = await submitOnPlatform(PUB_PB);

    expect(result.routingMode).toBe("publisher_routed");
    expect(result.invitationsCreated).toBe(1);
    expect(result.manufacturersMatched).toBe(0);
    expect(result.matchResults.matches).toEqual([]);
    expect(result.matchResults.filtersSummary).toContain("Kereru Power");
    expect(result.routing).toEqual({
      mode: "publisher_routed",
      inviteeOrgId: "org_kereru",
      reason: "selected_publisher",
      siteOwnerName: null,
      publisherName: "Kereru Power",
    });

    const invitations = invitationsFor(PUB_PB);
    expect(invitations).toHaveLength(1);
    expect(invitations[0].invitee_org_id).toBe("org_kereru");
    expect(invitations[0].role).toBe("prime");
    expect(invitations[0].reason).toBe("selected_publisher");
    expect(invitations[0].status).toBe("pending");
    const quote = rows(`SELECT status, expires_at FROM quote_requests WHERE id = ${lit(PUB_PB)}`)[0];
    expect(quote.status).toBe("submitted");
    expect(Number(invitations[0].sla_deadline)).toBe(Number(quote.expires_at));
    // The eligible dc_system vendor exists, yet no junction row is written.
    expect(junctionFor(PUB_PB)).toHaveLength(0);
  });

  it("2: an owner-routed site still wins over the selected publisher (ADR-047 rule 4)", async () => {
    const outcome = await submitQuoteRequest(db, PUB_OWNER, U_EBATT, undefined, "kereru", {
      orgId: personalOrgId(U_EBATT),
      routing: KERERU_BLOCK,
    });
    expect(outcome.error).toBeNull();
    const result = outcome.result!;

    expect(result.routingMode).toBe("owner_only");
    expect(result.routing.publisherName).toBeNull();
    const invitations = invitationsFor(PUB_OWNER);
    expect(invitations).toHaveLength(1);
    // The row belongs to OTHER_ORG: a publisher-first bug would invite that org instead.
    expect(invitations[0].invitee_org_id).toBe("org_kereru");
    expect(invitations[0].reason).toBe("site_owner");
    expect(junctionFor(PUB_OWNER)).toHaveLength(0);
  });

  it("3: a custodian row keeps platform matching and writes no invitation", async () => {
    const result = await submitOnPlatform(PUB_CUST);

    expect(result.routingMode).toBe("platform");
    expect(result.invitationsCreated).toBe(0);
    expect(result.routing.publisherName).toBeNull();
    expect(invitationsFor(PUB_CUST)).toHaveLength(0);
    const junction = junctionFor(PUB_CUST);
    expect(junction).toHaveLength(1);
    expect(Number(junction[0].manufacturer_id)).toBe(dcVendorId);
  });

  it("4: an RFQ with NULL standard-system columns keeps today's platform shape plus a null publisher", async () => {
    const result = await submitOnPlatform(EBATT_DRAFT);

    expect(result.routingMode).toBe("platform");
    expect(result.routing).toEqual({ ...PLATFORM_BLOCK, publisherName: null });
    expect(result.invitationsCreated).toBe(0);
    expect(invitationsFor(EBATT_DRAFT)).toHaveLength(0);
    expect(junctionFor(EBATT_DRAFT)).toHaveLength(1);
  });

  it("5: A12 — an id re-used by a row created after the RFQ does not route to its publisher", async () => {
    replaceDcSystem({
      id: REUSED_SYSTEM,
      publisherOrgId: "org_kereru",
      version: 1,
      status: "published",
      createdAt: "2026-01-01 00:00:00",
    });

    const result = await submitOnPlatform(PUB_REUSE);

    expect(result.routingMode).toBe("platform");
    expect(result.invitationsCreated).toBe(0);
    expect(invitationsFor(PUB_REUSE)).toHaveLength(0);
    expect(junctionFor(PUB_REUSE)).toHaveLength(1);
  });

  it("6: A12 control — the same row created before the RFQ does route to its publisher", async () => {
    replaceDcSystem({
      id: REUSED_SYSTEM,
      publisherOrgId: "org_kereru",
      version: 1,
      status: "published",
      createdAt: "2025-01-01 00:00:00",
    });

    const result = await submitOnPlatform(PUB_REUSE);

    expect(result.routingMode).toBe("publisher_routed");
    const invitations = invitationsFor(PUB_REUSE);
    expect(invitations).toHaveLength(1);
    expect(invitations[0].invitee_org_id).toBe("org_kereru");
    expect(invitations[0].reason).toBe("selected_publisher");
  });

  it("7: a version mismatch between the stored pair and the row keeps platform routing", async () => {
    replaceDcSystem({
      id: REUSED_SYSTEM,
      publisherOrgId: "org_kereru",
      version: 2,
      status: "published",
      createdAt: "2025-01-01 00:00:00",
    });

    const result = await submitOnPlatform(PUB_REUSE);

    expect(result.routingMode).toBe("platform");
    expect(invitationsFor(PUB_REUSE)).toHaveLength(0);
  });

  it("8: loadStandardSystemPublisher reads the active publisher and nothing else", async () => {
    expect(
      await loadStandardSystemPublisher(db, { id: PB_SYSTEM, version: 2, rfqCreatedAt: RFQ_CREATED_AT }),
    ).toEqual({ orgId: "org_kereru", orgName: "Kereru Power" });
    expect(
      await loadStandardSystemPublisher(db, { id: 999999, version: 1, rfqCreatedAt: RFQ_CREATED_AT }),
    ).toEqual(NO_PUBLISHER);

    handle.exec(`UPDATE organisations SET status = 'suspended' WHERE id = ${lit(OTHER_ORG)};`);
    expect(
      await loadStandardSystemPublisher(db, {
        id: OTHER_PUBLISHER_SYSTEM,
        version: 1,
        rfqCreatedAt: RFQ_CREATED_AT,
      }),
    ).toEqual(NO_PUBLISHER);
  });
});

// --- EBATT-684 Sprint 5: a derived design (equipment_rack) keeps platform matching and adds the
// origin system's publisher as one derived_from_publisher invitation ---

const DER_PB = "qr_der_pb";
const DER_CUST = "qr_der_cust";

/** equipment_rack drafts naming the same pairs; the EBATT-679 drafts are left untouched. */
function seedDerivedFixtures(): void {
  const drafts: Array<[string, number, number]> = [
    [DER_PB, PB_SYSTEM, 2],
    [DER_CUST, CUSTODIAN_SYSTEM, 1],
  ];
  for (const [id, systemId, version] of drafts) {
    handle.exec(`INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status,
        created_at, standard_system_id, standard_system_version)
      VALUES (${lit(id)}, '${U_EBATT}', 'Derived RFQ', 'equipment_rack', 1, 'draft',
        ${RFQ_CREATED_AT}, ${systemId}, ${version});`);
  }
}

describe("EBATT-684 Sprint 5 — derived_from_publisher submit", () => {
  beforeEach(() => {
    seedPublisherFixtures();
    seedDerivedFixtures();
  });

  it("5: a derived design on a platform site keeps matching and invites the origin publisher", async () => {
    const result = await submitOnPlatform(DER_PB);

    expect(result.routingMode).toBe("platform");
    expect(result.invitationsCreated).toBe(1);
    expect(result.routing).toEqual({ ...PLATFORM_BLOCK, publisherName: null, derivedPublisherName: "Kereru Power" });
    expect(result.matchResults.matches.length).toBeGreaterThan(0);

    const junction = junctionFor(DER_PB);
    expect(junction.map((r) => Number(r.manufacturer_id))).toContain(dcVendorId);
    const invitations = invitationsFor(DER_PB);
    expect(invitations).toHaveLength(1);
    expect(invitations[0].invitee_org_id).toBe("org_kereru");
    expect(invitations[0].role).toBe("prime");
    expect(invitations[0].reason).toBe("derived_from_publisher");
    expect(invitations[0].status).toBe("pending");
    const quote = rows(
      `SELECT status, expires_at, buyer_name, buyer_company
         FROM quote_requests WHERE id = ${lit(DER_PB)}`,
    )[0];
    expect(quote.status).toBe("submitted");
    expect(quote.buyer_name).toBe("Grace Hopper");
    expect(quote.buyer_company).toBe("Naval Systems");
    expect(result.quote.buyerName).toBe("Grace Hopper");
    expect(result.quote.buyerCompany).toBe("Naval Systems");
    expect(Number(invitations[0].sla_deadline)).toBe(Number(quote.expires_at));
  });

  it("6: a derived design from a custodian row writes junction rows and no invitation", async () => {
    const result = await submitOnPlatform(DER_CUST);

    expect(result.routingMode).toBe("platform");
    expect(result.invitationsCreated).toBe(0);
    expect(result.routing).not.toHaveProperty("derivedPublisherName");
    expect(invitationsFor(DER_CUST)).toHaveLength(0);
    expect(junctionFor(DER_CUST)).toHaveLength(1);
  });

  it("7: the dcsc_configurator Kereru Power draft is still publisher_routed with the EBATT-679 block", async () => {
    const result = await submitOnPlatform(PUB_PB);

    expect(result.routingMode).toBe("publisher_routed");
    expect(result.routing).toEqual({
      mode: "publisher_routed",
      inviteeOrgId: "org_kereru",
      reason: "selected_publisher",
      siteOwnerName: null,
      publisherName: "Kereru Power",
    });
    expect(result.routing).not.toHaveProperty("derivedPublisherName");
    const invitations = invitationsFor(PUB_PB);
    expect(invitations).toHaveLength(1);
    expect(invitations[0].reason).toBe("selected_publisher");
    expect(junctionFor(PUB_PB)).toHaveLength(0);
  });

  it("8: an owner-routed site wins over a derived design: one site_owner invitation only", async () => {
    const outcome = await submitQuoteRequest(db, DER_PB, U_EBATT, undefined, "kereru", {
      orgId: personalOrgId(U_EBATT),
      routing: KERERU_BLOCK,
    });
    expect(outcome.error).toBeNull();
    const result = outcome.result!;

    expect(result.routingMode).toBe("owner_only");
    expect(result.invitationsCreated).toBe(1);
    expect(result.routing).not.toHaveProperty("derivedPublisherName");
    const invitations = invitationsFor(DER_PB);
    expect(invitations).toHaveLength(1);
    expect(invitations[0].reason).toBe("site_owner");
    expect(junctionFor(DER_PB)).toHaveLength(0);
  });
});
