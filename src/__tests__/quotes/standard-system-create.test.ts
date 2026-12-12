/**
 * EBATT-679 (MT-C1-S4B) Sprint 1: `createQuoteRequest` stores the standard-system pair only from
 * its server-resolved 4th argument, and PATCH cannot change it.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock of the
 * code under test: 0072's real `quote_requests` DDL plus migrations 0086, 0087, 0093 and 0094, so
 * the `quote_requests_default_org` trigger is live exactly as on D1. Setup copied from
 * rfq-org-scope.test.ts (not imported, so neither file's fixtures move with the other).
 *
 * Proves: no 4th argument stores NULL/NULL; `{ id, version }` stores and returns that pair
 * without disturbing the EBATT-681 org stamp; a `standardSystemId` inside `data` is never stored;
 * `updateQuoteRequest` and `updateQuoteRequestSchema` leave the pair alone.
 * Sprint 2: `resolvePublishedStandardSystem` against real 0063 + 0090 `dc_systems` rows — only a
 * published row of an active publisher resolves, and the version is the row's own (A9).
 * Does NOT prove: the route wiring (standard-system-route.test.ts) or production D1 state.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { D1Database } from "@/lib/cloudflare-types";
import { projectScope, type ProjectScope } from "@/lib/data/project-scope";
import {
  createQuoteRequest,
  updateQuoteRequest,
  type QuoteRequestRow,
} from "@/lib/quotes/queries";
import {
  updateQuoteRequestSchema,
  type CreateQuoteRequest,
  type UpdateQuoteRequest,
} from "@/lib/quotes/schemas";
import { resolvePublishedStandardSystem } from "@/lib/quotes/standard-system";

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

const U_A = "u_a";
const U_B = "u_b";
const U_D = "u_d";
const U_V = "u_v";
const U_C = "u_c";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/** An ActorContext literal for a business-org member. */
function actor(orgId: string): ActorContext {
  return {
    org: { id: orgId, slug: orgId, kind: "business", name: orgId },
    membershipRole: "member",
    projectAccess: "team",
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const SCOPE_A_ORG = (): ProjectScope => projectScope({ userId: U_A, actor: actor("org_kereru") });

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

/** A D1Database-shaped adapter over the real in-memory SQLite handle. */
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

const rows = (query: string): Row[] => handle.prepare(query).all();

/** Stub tables the migrations need, plus the real 0072 quote_requests DDL. */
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

    -- Post-0091 shape: the 0093 trigger reads project_contexts.org_id.
    CREATE TABLE project_contexts (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      org_id TEXT REFERENCES organisations(id),
      project_code TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );

    -- Pre-0093 shape: the migration adds org_id to both.
    CREATE TABLE hybrid_simulations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_context_id TEXT,
      input_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    CREATE TABLE user_batteries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power'), ('ethospower', 'EthosPower');

    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES
      ('${U_A}', 'a@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_B}', 'b@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_D}', 'd@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_V}', 'v@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_C}', 'c@example.test', 1, 'active', 'ebatt', 'user');
  `);
  handle.exec(quoteRequestsDdl);
  handle.exec(`
    CREATE TABLE quote_request_manufacturers (
      quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      sent_at INTEGER,
      viewed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      decline_reason TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (quote_request_id, manufacturer_id)
    ) STRICT;
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec(migration("rfq-invitations"));
  // A third org for the other-org scope (0086 seeds only the operator and the customer org).
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name)
      VALUES ('org_ra681_other', 'ra681-other', 'business', 'RA681 Other');
  `);
  handle.exec(migration("org-owned-rfqs-sims-batteries"));
  handle.exec(migration("quote-requests-standard-system"));
  // Sprint 2 resolver: the real catalogue table and its publisher columns, plus a suspended org.
  handle.exec(readFileSync(join(dir, "0063_dc-systems-catalog.sql"), "utf-8"));
  handle.exec(migration("dc-systems-publisher-owned"));
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name, status)
      VALUES ('org_suspended_pub', 'suspended-pub', 'business', 'Suspended Publisher', 'suspended');
  `);

  // The two Kereru Power memberships the tests vary; 0086 gave every user a personal owner/all org.
  handle.exec(`
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${U_A}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_B}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_D}', 'org_kereru', 'member', 'own', 0, 'signup'),
      ('${U_V}', 'org_kereru', 'viewer', 'team', 0, 'signup'),
      ('${U_C}', 'org_ra681_other', 'owner', 'all', 1, 'signup');
  `);
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  createStubs();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

const DATA: CreateQuoteRequest = {
  title: "ra679-standard-system",
  sourceType: "dcsc_configurator",
  quantity: 1,
  urgency: "standard",
};
const REF = { id: 42, version: 3 };

/** The stored pair and org, read straight from the table. */
function stored(id: string): Row | undefined {
  return rows(
    `SELECT standard_system_id, standard_system_version, org_id FROM quote_requests WHERE id = ${lit(id)}`,
  )[0];
}

describe("EBATT-679 Sprint 1 — createQuoteRequest standard-system pair", () => {
  it("5: no 4th argument stores and returns NULL/NULL for both caller shapes", async () => {
    const created: QuoteRequestRow[] = [
      await createQuoteRequest(db, U_A, DATA),
      await createQuoteRequest(db, SCOPE_A_ORG(), DATA),
    ];
    for (const quote of created) {
      expect(quote.standardSystemId).toBeNull();
      expect(quote.standardSystemVersion).toBeNull();
      expect(stored(quote.id)).toMatchObject({ standard_system_id: null, standard_system_version: null });
    }
  });

  it("6: { id, version } is stored and returned; the org stamp is undisturbed", async () => {
    const orgCreated = await createQuoteRequest(db, SCOPE_A_ORG(), DATA, REF);
    expect(orgCreated).toMatchObject({ standardSystemId: 42, standardSystemVersion: 3, orgId: "org_kereru" });
    expect(stored(orgCreated.id)).toEqual({
      standard_system_id: 42,
      standard_system_version: 3,
      org_id: "org_kereru",
    });

    const stringCreated = await createQuoteRequest(db, U_A, DATA, REF);
    expect(stringCreated).toMatchObject({ standardSystemId: 42, standardSystemVersion: 3 });
    expect(stored(stringCreated.id)).toEqual({
      standard_system_id: 42,
      standard_system_version: 3,
      org_id: `org_u_${U_A}`,
    });
  });

  it("7: a standardSystemId inside data is never stored", async () => {
    const quote = await createQuoteRequest(db, SCOPE_A_ORG(), { ...DATA, standardSystemId: 42 });
    expect(quote.standardSystemId).toBeNull();
    expect(stored(quote.id)).toMatchObject({ standard_system_id: null, standard_system_version: null });
  });

  it("8: PATCH cannot change the pair", async () => {
    const quote = await createQuoteRequest(db, SCOPE_A_ORG(), DATA, REF);
    const result = await updateQuoteRequest(db, quote.id, SCOPE_A_ORG(), {
      title: "x",
      standardSystemId: 99,
    } as UpdateQuoteRequest);
    expect(result.error).toBeNull();
    expect(stored(quote.id)).toMatchObject({ standard_system_id: 42, standard_system_version: 3 });

    const parsed = updateQuoteRequestSchema.parse({ standardSystemId: 5 });
    expect("standardSystemId" in parsed).toBe(false);
  });
});

/** A dc_systems row with 0063's NOT NULL columns and 0090's publisher/version/status. */
function insertSystem(
  id: number,
  { publisher, version, status }: { publisher: string; version: number; status: string },
): void {
  handle.exec(`
    INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
      charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
      charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
      battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
      charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
      country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
      publisher_org_id, system_code, version, status)
    VALUES (${id}, 48, 100, 500, 2100, 600, 600, 'C', 2100, 600, 600, 'B', 3, 3, 32, 'Eltek',
      'Singapore', '1.342051, 103.942513', 1000.00, 'USD', '2019-2020',
      ${lit(publisher)}, ${lit(`RA679-${id}`)}, ${version}, ${lit(status)});
  `);
}

describe("EBATT-679 Sprint 2 — resolvePublishedStandardSystem", () => {
  it("1: a published row of an active publisher resolves to its own id and version", async () => {
    insertSystem(6790, { publisher: "org_kereru", version: 2, status: "published" });
    expect(await resolvePublishedStandardSystem(db, 6790)).toEqual({ id: 6790, version: 2 });
  });

  it("2: withdrawn, superseded and pending_review rows resolve to null", async () => {
    const hidden = ["withdrawn", "superseded", "pending_review"];
    for (const [i, status] of hidden.entries()) {
      insertSystem(6791 + i, { publisher: "org_kereru", version: 1, status });
      expect(await resolvePublishedStandardSystem(db, 6791 + i)).toBeNull();
    }
  });

  it("3: an unknown id resolves to null", async () => {
    expect(await resolvePublishedStandardSystem(db, 679999)).toBeNull();
  });

  it("4: a published row whose publisher organisation is suspended resolves to null", async () => {
    insertSystem(6795, { publisher: "org_suspended_pub", version: 1, status: "published" });
    expect(await resolvePublishedStandardSystem(db, 6795)).toBeNull();
  });
});
