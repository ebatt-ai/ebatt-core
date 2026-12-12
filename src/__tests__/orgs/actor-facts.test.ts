/**
 * EBATT-651 (MT-P1A-S1) Sprint 4: `loadActorFacts` and `isOperatorStaff` over real SQLite.
 *
 * Applies migration 0086 (Sprint 1) to the Sprint 1 stub tables, seeds the fictional tenant's
 * owner org/membership/grants (EBATT-960: operator data now), and reads through a small in-test
 * D1 adapter, because the query is a LEFT JOIN over tenants / memberships / organisations /
 * capability_grants and only a real engine shows the row set.
 *
 * Proves: the owner org of the site and the user's active-org memberships with their active
 * grants, the LEFT JOIN row for a memberless user, the suspended-org and unknown-site cases,
 * the least-privileged fallback for unknown stored values, and the operator-staff predicate.
 * Does NOT prove: production counts (spec §9) or Runtime Acceptance (probe legs a–e).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { isOperatorStaff, loadActorFacts } from "@/lib/orgs/queries";
import type { ActorFacts } from "@/lib/orgs/types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_organisations-memberships\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const KR_STAFF = "u-kr-staff";
const AFTER_MIGRATION = "u-after";
const SUSPENDED = "u-suspended";
const CORRUPT = "u-corrupt";

let db: SqliteDb;

/** A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all/first). */
function d1(handle: SqliteDb): D1Database {
  const adapter = {
    prepare(query: string) {
      const stmt = handle.prepare(query);
      // scripts/lib/local-d1-sqlite.ts types SqliteStatement.all() with no parameters; the real
      // node:sqlite .all() accepts positional args, so widen locally rather than editing it.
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

  const users: ReadonlyArray<[string, string]> = [
    [KR_STAFF, "staff@kereru.example"],
    [SUSPENDED, "suspended@example.test"],
    [CORRUPT, "corrupt@example.test"],
  ];
  for (const [id, email] of users) {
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

  // A user created after the migration: no personal org and no membership (0086 ran already).
  db.exec(
    `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) ` +
      `VALUES (${lit(AFTER_MIGRATION)}, 'after@example.test', 1, 'active', 'ebatt', 'user');`,
  );

  // The suspended-org case: the user's only membership belongs to a suspended organisation.
  db.exec(`UPDATE organisations SET status = 'suspended' WHERE id = 'org_u_${SUSPENDED}';`);

  // Unknown stored vocabulary values and a C9 grant, all inside an active organisation.
  db.exec(`
    INSERT INTO organisations (id, slug, kind, name) VALUES ('org_mystery', 'mystery', 'mystery', 'Mystery');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
      VALUES (${lit(CORRUPT)}, 'org_mystery', 'god', 'x', 0, 'operator');
    INSERT INTO capability_grants (org_id, capability, status, granted_by)
      VALUES ('org_mystery', 'C9', 'active', 'test');
  `);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createStubs();
});

afterEach(() => {
  db.close();
});

describe("loadActorFacts (EBATT-651 Sprint 4)", () => {
  it("should return the site owner org and the member's active-org memberships with active grants", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "kereru");

    expect(facts.siteOwnerOrgId).toBe("org_kereru");
    expect(facts.memberships.map((m) => m.org.id).sort()).toEqual(["org_kereru", `org_u_${KR_STAFF}`]);

    const kereru = facts.memberships.find((m) => m.org.id === "org_kereru");
    expect(kereru).toEqual({
      org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
      role: "member",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: ["C1", "C2", "C3", "C5", "C6"],
    });

    const personal = facts.memberships.find((m) => m.org.id === `org_u_${KR_STAFF}`);
    expect(personal?.org.kind).toBe("personal");
    expect(personal?.capabilities).toEqual([]);
  });

  it("should return an empty membership list and the site owner org for a user with no memberships", async () => {
    const facts = await loadActorFacts(d1(db), AFTER_MIGRATION, "kereru");

    expect(facts).toEqual({ memberships: [], siteOwnerOrgId: "org_kereru" });
  });

  it("should drop a membership of a suspended org", async () => {
    const facts = await loadActorFacts(d1(db), SUSPENDED, "kereru");

    expect(facts.memberships).toEqual([]);
    expect(facts.siteOwnerOrgId).toBe("org_kereru");
  });

  it("should return no owner org for an unknown site", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "nowhere");

    expect(facts).toEqual({ memberships: [], siteOwnerOrgId: null });
  });

  it("should map unknown stored values to the least-privileged value and drop an unknown capability", async () => {
    const facts = await loadActorFacts(d1(db), CORRUPT, "kereru");

    const mystery = facts.memberships.find((m) => m.org.id === "org_mystery");
    expect(mystery).toEqual({
      org: { id: "org_mystery", slug: "mystery", kind: "business", name: "Mystery" },
      role: "viewer",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: [],
    });
  });
});

describe("isOperatorStaff (EBATT-651 Sprint 4)", () => {
  const fact = (id: string, kind: "business" | "personal" | "operator"): ActorFacts => ({
    siteOwnerOrgId: "org_kereru",
    memberships: [{
      org: { id, slug: id, kind, name: id },
      role: "member",
      projectAccess: "own",
      canSeeCost: false,
      capabilities: [],
    }],
  });

  it("should be true for an org_ebatt membership", () => {
    expect(isOperatorStaff(fact("org_ebatt", "operator"))).toBe(true);
  });

  it("should be false for a different org whose kind is operator", () => {
    expect(isOperatorStaff(fact("org_other", "operator"))).toBe(false);
  });

  it("should be false for org_ebatt whose stored kind reads as business", () => {
    expect(isOperatorStaff(fact("org_ebatt", "business"))).toBe(false);
  });
});
