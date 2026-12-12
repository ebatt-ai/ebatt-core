/**
 * EBATT-656 (MT-P1A-S1B) Sprint 1: `resolveActorContext` and `loadActorContext`.
 *
 * The pure rule is asserted on literal `ActorFacts`; the D1 composition applies migration 0086
 * to the Sprint 1 stub tables (the pattern `src/__tests__/orgs/actor-facts.test.ts:36-120` uses),
 * seeds the fictional tenant's owner org/membership/grants (EBATT-960: operator data now), and
 * reads through a small in-test adapter, because only a real engine shows the LEFT JOIN row set
 * the rule consumes.
 *
 * Proves: the site-owner membership wins only when held (test 1), the personal org is the
 * fallback and `isOperatorStaff` follows any org_ebatt membership (test 2), and the real-SQLite
 * composition returns org_kereru with C1/C2/C3/C5/C6, never a suspended org, and `null` for an
 * unknown site (test 3). Does NOT prove Runtime Acceptance (probe legs RA-656a–c).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { loadActorContext, resolveActorContext } from "@/lib/orgs/actor-context";
import type { ActorFacts, MembershipFact } from "@/lib/orgs/types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_organisations-memberships\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const KR_STAFF = "u-kr-staff";
const SUSPENDED = "u-suspended";
const AFTER_MIGRATION = "u-after";

let db: SqliteDb;

/** A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all). */
function d1(handle: SqliteDb): D1Database {
  const adapter = {
    prepare(query: string) {
      const stmt = handle.prepare(query);
      const widened = stmt as unknown as { all: (...args: unknown[]) => Row[] };
      let args: unknown[] = [];
      const statement = {
        bind: (...values: unknown[]) => ((args = values), statement),
        all: async () => ({ results: widened.all(...args), success: true, meta: {} }),
        first: async () => widened.all(...args)[0] ?? null,
      };
      return statement;
    },
  };
  return adapter as unknown as D1Database;
}

function createStubs(): void {
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('ethospower', 'ethosPower'), ('kereru', 'Kereru Power');

    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user'
    );

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      profile_status TEXT NOT NULL DEFAULT 'pending'
    ) STRICT;
  `);

  for (const [id, email] of [
    [KR_STAFF, "staff@kereru.example"],
    [SUSPENDED, "suspended@example.test"],
  ] as const) {
    db.exec(
      `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) ` +
        `VALUES (${lit(id)}, ${lit(email)}, 1, 'active', 'ebatt', 'user');`,
    );
  }

  db.exec(sql);

  // EBATT-960: the fictional tenant's owner org, membership and grants are operator data now.
  db.exec(`
    INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');
    UPDATE tenants SET owner_org_id = 'org_kereru' WHERE id = 'kereru';
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
      VALUES (${lit(KR_STAFF)}, 'org_kereru', 'member', 'own', 0, 'operator');
    INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
      ('org_kereru', 'C1', 'active', 'test'),
      ('org_kereru', 'C2', 'active', 'test'),
      ('org_kereru', 'C3', 'active', 'test'),
      ('org_kereru', 'C5', 'active', 'test'),
      ('org_kereru', 'C6', 'active', 'test');
  `);

  // A user created after the migration: no personal org and no membership.
  db.exec(
    `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) ` +
      `VALUES (${lit(AFTER_MIGRATION)}, 'after@example.test', 1, 'active', 'ebatt', 'user');`,
  );

  // The suspended-org case: the user's only membership belongs to a suspended organisation.
  db.exec(`UPDATE organisations SET status = 'suspended' WHERE id = 'org_u_${SUSPENDED}';`);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createStubs();
});

afterEach(() => {
  db.close();
});

const personal = (userId: string): MembershipFact => ({
  org: { id: `org_u_${userId}`, slug: `u-${userId}`, kind: "personal", name: "Personal workspace" },
  role: "owner",
  projectAccess: "all",
  canSeeCost: true,
  capabilities: [],
});

const kereru = (role: MembershipFact["role"] = "member"): MembershipFact => ({
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  role,
  projectAccess: "own",
  canSeeCost: false,
  capabilities: ["C1", "C2", "C3", "C5", "C6"],
});

describe("resolveActorContext (EBATT-656 Sprint 1)", () => {
  it("should act as the site's owner org, with that membership's role, access, cost and capabilities", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      memberships: [personal("u-1"), kereru("admin")],
    };

    expect(resolveActorContext(facts)).toEqual({
      org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
      membershipRole: "admin",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: ["C1", "C2", "C3", "C5", "C6"],
      isOperatorStaff: false,
    });
  });

  it("should fall back to the personal org when the caller does not belong to the site's owner org", () => {
    const operator: MembershipFact = {
      org: { id: "org_ebatt", slug: "ebatt", kind: "operator", name: "eBatt.ai" },
      role: "member",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: [],
    };
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      memberships: [personal("u-2"), operator],
    };

    const actor = resolveActorContext(facts);
    expect(actor.org).toEqual({ id: "org_u_u-2", slug: "u-u-2", kind: "personal", name: "Personal workspace" });
    expect(actor.membershipRole).toBe("owner");
    expect(actor.canSeeCost).toBe(true);
    expect(actor.isOperatorStaff).toBe(true);
  });

  it("should return an empty actor (null/false/[]) when the caller holds no membership", () => {
    expect(resolveActorContext({ siteOwnerOrgId: null, memberships: [] })).toEqual({
      org: null,
      membershipRole: null,
      projectAccess: null,
      canSeeCost: false,
      capabilities: [],
      isOperatorStaff: false,
    });
  });

  it("should not select a site owner org the caller only knows by id", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      memberships: [personal("u-3")],
    };
    expect(resolveActorContext(facts).org?.id).toBe("org_u_u-3");
  });
});

const vendor = (): MembershipFact => ({
  org: { id: "org_m_vendor", slug: "vendor", kind: "business", name: "Vendor" },
  role: "admin",
  projectAccess: "team",
  canSeeCost: true,
  capabilities: ["C2"],
});

describe("resolveActorContext with a stored acting org (EBATT-669 Sprint 1)", () => {
  it("should act as the stored choice over the site's owner org when the caller holds it", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      actingOrgId: "org_m_vendor",
      memberships: [personal("u-4"), kereru("member"), vendor()],
    };

    expect(resolveActorContext(facts)).toEqual({
      org: { id: "org_m_vendor", slug: "vendor", kind: "business", name: "Vendor" },
      membershipRole: "admin",
      projectAccess: "team",
      canSeeCost: true,
      capabilities: ["C2"],
      isOperatorStaff: false,
    });
  });

  it("should ignore a stored choice the caller no longer holds and use the site's owner org", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      actingOrgId: "org_m_removed",
      memberships: [personal("u-5"), kereru("member")],
    };

    expect(resolveActorContext(facts).org?.id).toBe("org_kereru");
  });

  it("should ignore a stored choice the caller no longer holds and fall back to the personal org", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      actingOrgId: "org_m_foreign",
      memberships: [personal("u-6")],
    };

    expect(resolveActorContext(facts).org?.id).toBe("org_u_u-6");
  });

  it("should keep the existing rule when the stored choice is null", () => {
    const facts: ActorFacts = {
      siteOwnerOrgId: "org_kereru",
      actingOrgId: null,
      memberships: [personal("u-7"), kereru("member")],
    };

    expect(resolveActorContext(facts).org?.id).toBe("org_kereru");
  });
});

describe("loadActorContext over real SQLite (EBATT-656 Sprint 1)", () => {
  it("should compose the Kereru member's acting org and its five active capabilities", async () => {
    const actor = await loadActorContext(d1(db), KR_STAFF, "kereru");

    expect(actor).toEqual({
      org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
      membershipRole: "member",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: ["C1", "C2", "C3", "C5", "C6"],
      isOperatorStaff: false,
    });
  });

  it("should never act as a suspended organisation", async () => {
    const actor = await loadActorContext(d1(db), SUSPENDED, "kereru");
    expect(actor.org).toBeNull();
    expect(actor.membershipRole).toBeNull();
  });

  it("should return an empty actor for an unknown site", async () => {
    expect(await loadActorContext(d1(db), KR_STAFF, "nowhere")).toEqual({
      org: null,
      membershipRole: null,
      projectAccess: null,
      canSeeCost: false,
      capabilities: [],
      isOperatorStaff: false,
    });
  });
});
