/**
 * EBATT-798 Sprint 1: the RFQ notification recipient read (`loadRfqNotificationTargets`).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * production migrations 0003, 0009, 0011, 0041, 0086 and 0087 are applied to stub `users` and
 * `tenants` tables, and the module runs through a small in-test D1 adapter. The SQL is the thing
 * under test, so a mocked D1 that merely returns fixture rows would prove nothing.
 *
 * Proves: both recipient arms (active manufacturer_users; invited org owner/admin), the exclusions
 * (suspended/pending/deleted logins; member/viewer members), cross-arm de-duplication, lower-casing,
 * title/delivery-country passthrough, the empty and missing-RFQ results, that no buyer address is
 * read, and that a closed handle's error propagates.
 * Does NOT prove: the route wiring or a send (Sprints 2-3), or production D1 state (spec §9).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  loadRfqNotificationTargets,
  type RfqNotificationTargets,
} from "@/lib/quotes/rfq-recipients";
import type { ProjectScope, ProjectScopeInput } from "@/lib/data/project-scope";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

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

/** A D1Database-shaped adapter (the shape used by src/__tests__/quotes/site-routing.test.ts). */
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

  return {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> =>
      statements.map((statement) => {
        statement.execute();
        return { results: [], success: true, meta: {} };
      }),
  } as unknown as D1Database;
}

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

/** The migrations whose tables the read touches, in filename order. */
const MIGRATIONS = [
  "battery-tables",
  "quote-engine",
  "manufacturer-auth-tokens",
  "manufacturer-users-account-status-pending",
  "organisations-memberships",
  "rfq-invitations",
  // EBATT-866: the snapshot read selects buyer_name/buyer_company from quote_requests.
  "quote-buyer-identity",
];

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

const MFR = 798001;
const RFQ = "rfq798-main";
const INVITED_ORG = "org_ebatt798";
const BUYER = "u798buyer";

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();

/** Stub tables 0086 needs; every other table comes from the real migrations. */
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
  `);
}

function applyMigrations(): void {
  for (const suffix of MIGRATIONS) {
    // 0003 and 0009 turn foreign_keys back ON at their own top, and 0041 drops a table its
    // children reference; OFF before each file is what makes the sequence apply in one pass.
    handle.exec("PRAGMA foreign_keys = OFF");
    handle.exec(migration(suffix));
  }
  handle.exec("PRAGMA foreign_keys = ON");
}

function seedUser(id: string, email: string): void {
  handle.exec(`INSERT INTO users (id, email) VALUES (${lit(id)}, ${lit(email)});`);
}

function seedManufacturerUser(id: string, email: string, status = "active"): void {
  handle.exec(`INSERT INTO manufacturer_users (id, manufacturer_id, email, account_status)
    VALUES (${lit(id)}, ${MFR}, ${lit(email)}, ${lit(status)});`);
}

function seedRfq(
  id = RFQ,
  fields: {
    title?: string;
    deliveryCountry?: string | null;
    userId?: string;
    orgId?: string | null;
    buyerName?: string | null;
    buyerCompany?: string | null;
  } = {},
): void {
  const title = fields.title ?? "EBATT-798 RFQ";
  const country = fields.deliveryCountry === undefined ? "NZ" : fields.deliveryCountry;
  const countrySql = country === null ? "NULL" : lit(country);
  const orgSql = fields.orgId === undefined || fields.orgId === null ? "NULL" : lit(fields.orgId);
  const buyerNameSql =
    fields.buyerName === undefined || fields.buyerName === null ? "NULL" : lit(fields.buyerName);
  const buyerCompanySql =
    fields.buyerCompany === undefined || fields.buyerCompany === null
      ? "NULL"
      : lit(fields.buyerCompany);
  handle.exec(`INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status, delivery_country, org_id, buyer_name, buyer_company)
    VALUES (${lit(id)}, ${lit(fields.userId ?? BUYER)}, ${lit(title)}, 'manual', 1, 'draft', ${countrySql}, ${orgSql}, ${buyerNameSql}, ${buyerCompanySql});`);
}

function matchManufacturer(rfqId = RFQ): void {
  handle.exec(`INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id)
    VALUES (${lit(rfqId)}, ${MFR});`);
}

function seedInvitation(orgId = INVITED_ORG, rfqId = RFQ): void {
  handle.exec(`INSERT INTO organisations (id, slug, kind, name)
    VALUES (${lit(orgId)}, ${lit(`slug-${orgId}`)}, 'business', ${lit(`Org ${orgId}`)});`);
  handle.exec(`INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
    VALUES (${lit(`inv798-${orgId}`)}, ${lit(rfqId)}, ${lit(orgId)}, 'site_owner');`);
}

function seedMember(id: string, email: string, role: string, orgId = INVITED_ORG): void {
  seedUser(id, email);
  handle.exec(`INSERT INTO memberships (user_id, org_id, role, source)
    VALUES (${lit(id)}, ${lit(orgId)}, ${lit(role)}, 'operator');`);
}

const emails = (targets: RfqNotificationTargets | null): string[] =>
  (targets?.recipients ?? []).map((r) => r.email).sort();

/** Every case reads with the buyer's creator scope unless it names another scope. */
const load = (rfqId: string, scope: ProjectScopeInput = BUYER) =>
  loadRfqNotificationTargets(db, rfqId, scope);

const orgScopeOf = (orgId: string, userId: string): ProjectScope => ({
  kind: "org",
  userId,
  orgId,
  projectAccess: "all",
  role: "owner",
});

beforeEach(() => {
  handle = openSqlite(":memory:");
  createStubs();
  applyMigrations();
  handle.exec(`INSERT INTO manufacturers (id, name, country) VALUES (${MFR}, 'EBATT-798 vendor', 'NZ');`);
  seedRfq();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-798 Sprint 1 — loadRfqNotificationTargets", () => {
  it("1: returns every active manufacturer_users address, lower-cased, with its manufacturer id", async () => {
    seedManufacturerUser("mu798a", "Vendor.One@EBATT798.INVALID");
    seedManufacturerUser("mu798b", "vendor.two@ebatt798.invalid");
    matchManufacturer();

    const targets = await load(RFQ);

    expect(targets?.recipients).toHaveLength(2);
    expect(emails(targets)).toEqual(["vendor.one@ebatt798.invalid", "vendor.two@ebatt798.invalid"]);
    for (const recipient of targets?.recipients ?? []) {
      expect(recipient.manufacturerId).toBe(MFR);
    }
  });

  it("2: excludes suspended, pending and deleted manufacturer_users rows", async () => {
    seedManufacturerUser("mu798active", "active@ebatt798.invalid", "active");
    seedManufacturerUser("mu798suspended", "suspended@ebatt798.invalid", "suspended");
    seedManufacturerUser("mu798pending", "pending@ebatt798.invalid", "pending");
    seedManufacturerUser("mu798deleted", "deleted@ebatt798.invalid", "deleted");
    matchManufacturer();

    expect(emails(await load(RFQ))).toEqual([
      "active@ebatt798.invalid",
    ]);
  });

  it("3: returns owner and admin of an invited org with a null manufacturer id, not member/viewer", async () => {
    seedInvitation();
    seedMember("u798owner", "owner@ebatt798.invalid", "owner");
    seedMember("u798admin", "admin@ebatt798.invalid", "admin");
    seedMember("u798member", "member@ebatt798.invalid", "member");
    seedMember("u798viewer", "viewer@ebatt798.invalid", "viewer");

    const targets = await load(RFQ);

    expect(emails(targets)).toEqual(["admin@ebatt798.invalid", "owner@ebatt798.invalid"]);
    for (const recipient of targets?.recipients ?? []) {
      expect(recipient.manufacturerId).toBeNull();
    }
  });

  it("4: de-duplicates an address in both arms, keeping the non-null manufacturer id", async () => {
    seedInvitation();
    seedMember("u798shared", "Shared@ebatt798.invalid", "owner");
    seedManufacturerUser("mu798shared", "shared@EBATT798.INVALID");
    matchManufacturer();

    const targets = await load(RFQ);

    expect(targets?.recipients).toEqual([
      { email: "shared@ebatt798.invalid", manufacturerId: MFR },
    ]);
  });

  it("4b: keeps the non-null id when the null arm arrives first (UNION ALL order is not guaranteed)", async () => {
    // A D1 stub, because the real UNION ALL happens to return the manufacturer arm first: the
    // override branch at rfq-recipients.ts (`seen === null && row.manufacturer_id !== null`) is
    // only reachable when the invited-org row is seen first. A keep-first implementation fails here.
    const stub = {
      prepare: (query: string) => {
        const isRecipient = query.includes("UNION ALL");
        const statement = {
          bind: () => statement,
          first: async () =>
            isRecipient ? null : { title: "Ordered", delivery_country: "NZ" },
          all: async () => ({
            results: isRecipient
              ? [
                  { email: "shared@ebatt798.invalid", manufacturer_id: null },
                  { email: "shared@ebatt798.invalid", manufacturer_id: MFR },
                ]
              : [],
            success: true,
            meta: {},
          }),
        };
        return statement;
      },
    } as unknown as D1Database;

    const targets = await loadRfqNotificationTargets(stub, RFQ, BUYER);

    expect(targets?.recipients).toEqual([
      { email: "shared@ebatt798.invalid", manufacturerId: MFR },
    ]);
  });

  it("4c: returns null when the RFQ belongs to another organisation", async () => {
    // quote_requests.org_id comes from 0087; the scope's kernel clause must gate on it.
    seedInvitation();
    seedRfq("rfq798-org", { orgId: INVITED_ORG });
    matchManufacturer("rfq798-org");
    seedManufacturerUser("mu798org", "vendor@ebatt798.invalid");
    seedUser("u798both", "both@ebatt798.invalid");
    handle.exec(`INSERT INTO organisations (id, slug, kind, name)
      VALUES ('org_ebatt798other', 'slug-other', 'business', 'Other');`);
    for (const orgId of [INVITED_ORG, "org_ebatt798other"]) {
      handle.exec(`INSERT INTO memberships (user_id, org_id, role, project_access, source)
        VALUES ('u798both', ${lit(orgId)}, 'owner', 'all', 'operator');`);
    }

    const own = await load("rfq798-org", orgScopeOf(INVITED_ORG, "u798both"));
    const other = await load("rfq798-org", orgScopeOf("org_ebatt798other", "u798both"));

    expect(emails(own)).toEqual(["vendor@ebatt798.invalid"]);
    expect(other).toBeNull();
  });

  it("5: returns the stored title and a null deliveryCountry when the column is NULL", async () => {
    seedRfq("rfq798-nocountry", { title: "Spare cells", deliveryCountry: null });

    const targets = await load("rfq798-nocountry");

    expect(targets?.title).toBe("Spare cells");
    expect(targets?.deliveryCountry).toBeNull();
    expect(targets?.rfqId).toBe("rfq798-nocountry");
  });

  it("5b: returns the stored buyer name and company snapshot, never the buyer's address", async () => {
    seedUser(BUYER, "buyer866@ebatt866.invalid");
    seedRfq("rfq866-snapshot", {
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });

    const targets = await load("rfq866-snapshot");

    expect(targets?.buyerName).toBe("Ada Lovelace");
    expect(targets?.buyerCompany).toBe("Analytical Engines Ltd");
    expect(JSON.stringify(targets)).not.toContain("buyer866@ebatt866.invalid");
  });

  it("5c: a legacy row with no snapshot returns null/null", async () => {
    seedRfq("rfq866-legacy");

    const targets = await load("rfq866-legacy");

    expect(targets?.buyerName).toBeNull();
    expect(targets?.buyerCompany).toBeNull();
  });

  it("6: returns recipients: [] when the RFQ has neither a junction row nor an invitation", async () => {
    seedRfq("rfq798-lonely");

    const targets = await load("rfq798-lonely");

    expect(targets).not.toBeNull();
    expect(targets?.recipients).toEqual([]);
  });

  it("7: returns null for an id with no quote_requests row", async () => {
    expect(await load("rfq798-missing")).toBeNull();
  });

  it("8: reads the snapshot only — the buyer's users address never appears", async () => {
    seedUser(BUYER, "buyer798@ebatt798.invalid");
    seedRfq("rfq798-identity", {
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });
    seedInvitation(INVITED_ORG, "rfq798-identity");
    seedMember("u798owner", "owner@ebatt798.invalid", "owner");
    seedManufacturerUser("mu798a", "vendor@ebatt798.invalid");
    matchManufacturer("rfq798-identity");

    const targets = await load("rfq798-identity");

    expect(emails(targets)).toEqual(["owner@ebatt798.invalid", "vendor@ebatt798.invalid"]);
    expect(emails(targets)).not.toContain("buyer798@ebatt798.invalid");
    expect(targets?.buyerName).toBe("Ada Lovelace");
    expect(targets?.buyerCompany).toBe("Analytical Engines Ltd");
    expect(JSON.stringify(targets)).not.toContain("buyer798@ebatt798.invalid");
  });

  it("9: lets a closed-handle error propagate", async () => {
    const closed = openSqlite(":memory:");
    const closedDb = adapter(closed);
    closed.close();

    await expect(loadRfqNotificationTargets(closedDb, RFQ, BUYER)).rejects.toThrow();
  });
});

/** Guards the fixture above: the read must see the row the seeding helper wrote. */
it("seeded the RFQ row the cases read", () => {
  expect(rows(`SELECT title FROM quote_requests WHERE id = ${lit(RFQ)}`)).toHaveLength(1);
});
