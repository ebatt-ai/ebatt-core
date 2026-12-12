/**
 * EBATT-669 (MT-P1B-S1) Sprint 1: the session-scoped acting-org read (`loadActorFacts` /
 * `loadActorContext` with a session id) and the switch write (`setActingOrg`) over real SQLite.
 *
 * Applies migration 0086 (organisations/memberships/grants), seeds the fictional tenant's owner
 * org, membership and grants (EBATT-960: they are operator data now), then 0089 (org_invitations
 * plus `user_sessions.acting_org_id`) to the Sprint 1 stub tables, including the 0001
 * `user_sessions` shape, so the ALTER is exercised. Reads through a small in-test D1 adapter with
 * `bind/all/first/run`, because the query is a LEFT JOIN with a scalar subquery and only a real
 * engine shows the row set.
 *
 * Proves: the stored acting org is returned only for the caller's own session; another user's
 * session id and an unset column both select nothing; the sessionless result keeps today's shape;
 * the rule re-validates the stored org against held memberships (02 I2); and `setActingOrg` writes
 * only a held, active membership of the caller's session.
 * Does NOT prove: Runtime Acceptance (spec §8.A, legs RA-669a–x, scheduled from Sprint 2).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { loadActorFacts, setActingOrg } from "@/lib/orgs/queries";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const readMigration = (pattern: RegExp): string => {
  const files = readdirSync(dir).filter((f) => pattern.test(f));
  return files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
};
const sql0086 = readMigration(/^\d{4}_organisations-memberships\.sql$/);
const sql0089 = readMigration(/^\d{4}_org-invitations\.sql$/);

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const KR_STAFF = "u-kr-staff";
const OTHER = "u-other";
const VENDOR_ORG = "org_m_vendor";
const REMOVED_ORG = "org_m_removed";

const S_PB = "s-pb";
const S_OTHER = "s-other";
const S_NULL = "s-null";
const S_STALE = "s-stale";

let db: SqliteDb;

/** A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all/first/run). */
function d1(handle: SqliteDb): D1Database {
  const adapter = {
    prepare(query: string) {
      const stmt = handle.prepare(query);
      // scripts/lib/local-d1-sqlite.ts types SqliteStatement with only all(), and no parameters;
      // the real node:sqlite binds positionally and StatementSync.run returns { changes }, so widen
      // locally rather than editing that module (plan trap 2).
      const widened = stmt as unknown as {
        all: (...args: unknown[]) => Row[];
        run: (...args: unknown[]) => { changes: number | bigint };
      };
      let args: unknown[] = [];
      const statement = {
        bind: (...values: unknown[]) => ((args = values), statement),
        all: async () => ({ results: widened.all(...args), success: true, meta: {} }),
        first: async () => widened.all(...args)[0] ?? null,
        run: async () => {
          const { changes } = widened.run(...args);
          const n = Number(changes);
          return {
            success: true,
            meta: { changes: n, duration: 0, size_after: 0, rows_read: 0, rows_written: n, last_row_id: 0 },
          };
        },
      };
      return statement;
    },
  };
  return adapter as unknown as D1Database;
}

function createFixtures(): void {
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

    CREATE TABLE user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
      user_agent TEXT,
      ip_address TEXT,
      is_active BOOLEAN DEFAULT TRUE,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt'
    );
  `);

  db.exec(
    `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) ` +
      `VALUES (${lit(KR_STAFF)}, 'staff@kereru.example', 1, 'active', 'ebatt', 'user');`,
  );
  db.exec(
    `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) ` +
      `VALUES (${lit(OTHER)}, 'other@example.test', 1, 'active', 'ebatt', 'user');`,
  );

  db.exec(sql0086);
  db.exec(sql0089);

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

  // A second, non-site business org the staff user holds (the switch target).
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES (${lit(VENDOR_ORG)}, 'vendor', 'business', 'Vendor');`);
  db.exec(
    `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) ` +
      `VALUES (${lit(KR_STAFF)}, ${lit(VENDOR_ORG)}, 'admin', 'team', 1, 'operator');`,
  );

  const sessions: ReadonlyArray<[string, string, string | null]> = [
    [S_PB, KR_STAFF, VENDOR_ORG],
    [S_OTHER, OTHER, null],
    [S_NULL, KR_STAFF, null],
    // A stored org the user no longer holds (removed since the choice was saved).
    [S_STALE, KR_STAFF, REMOVED_ORG],
  ];
  for (const [id, userId, actingOrgId] of sessions) {
    db.exec(
      `INSERT INTO user_sessions (id, user_id, expires_at, acting_org_id) ` +
        `VALUES (${lit(id)}, ${lit(userId)}, '2030-01-01T00:00:00Z', ` +
        `${actingOrgId === null ? "NULL" : lit(actingOrgId)});`,
    );
  }
}

const storedActingOrg = (sessionId: string): unknown =>
  db.prepare(`SELECT acting_org_id FROM user_sessions WHERE id = ${lit(sessionId)}`).all()[0]?.acting_org_id;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createFixtures();
});

afterEach(() => {
  db.close();
});

describe("loadActorFacts with a session id (EBATT-669 Sprint 1)", () => {
  it("should return the stored acting org for the caller's own session", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "kereru", S_PB);

    expect(facts.actingOrgId).toBe(VENDOR_ORG);
    expect(facts.memberships.map((m) => m.org.id).sort()).toEqual(
      [VENDOR_ORG, "org_kereru", `org_u_${KR_STAFF}`].sort(),
    );
  });

  it("should return null for another user's session id", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "kereru", S_OTHER);

    expect(facts.actingOrgId).toBeNull();
  });

  it("should return null when the session has no stored acting org", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "kereru", S_NULL);

    expect(facts.actingOrgId).toBeNull();
  });

  it("should keep today's exact shape when no session id is given", async () => {
    const facts = await loadActorFacts(d1(db), KR_STAFF, "kereru");

    expect("actingOrgId" in facts).toBe(false);
    expect(facts.siteOwnerOrgId).toBe("org_kereru");
    expect(facts.memberships.map((m) => m.org.id).sort()).toEqual(
      [VENDOR_ORG, "org_kereru", `org_u_${KR_STAFF}`].sort(),
    );
  });
});

describe("loadActorContext with a session id (EBATT-669 Sprint 1)", () => {
  it("should act as the stored org when the caller still holds it", async () => {
    const actor = await loadActorContext(d1(db), KR_STAFF, "kereru", S_PB);

    expect(actor.org?.id).toBe(VENDOR_ORG);
    expect(actor.membershipRole).toBe("admin");
    expect(actor.projectAccess).toBe("team");
  });

  it("should fall back to the site-owner rule when the stored org's membership is gone (02 I2)", async () => {
    const actor = await loadActorContext(d1(db), KR_STAFF, "kereru", S_STALE);

    expect(actor.org?.id).toBe("org_kereru");
    expect(actor.membershipRole).toBe("member");
  });
});

describe("setActingOrg (EBATT-669 Sprint 1)", () => {
  it("should store a held, active membership org and report true", async () => {
    expect(await setActingOrg(d1(db), S_NULL, KR_STAFF, VENDOR_ORG)).toBe(true);
    expect(storedActingOrg(S_NULL)).toBe(VENDOR_ORG);
  });

  it("should refuse an org the caller does not hold and leave the value unchanged", async () => {
    expect(await setActingOrg(d1(db), S_PB, KR_STAFF, "org_ebatt")).toBe(false);
    expect(storedActingOrg(S_PB)).toBe(VENDOR_ORG);
  });

  it("should refuse a suspended org and leave the value unchanged", async () => {
    db.exec(`UPDATE organisations SET status = 'suspended' WHERE id = ${lit(VENDOR_ORG)};`);

    expect(await setActingOrg(d1(db), S_PB, KR_STAFF, VENDOR_ORG)).toBe(false);
    expect(storedActingOrg(S_PB)).toBe(VENDOR_ORG);
  });

  it("should clear the choice when orgId is null and report true", async () => {
    expect(await setActingOrg(d1(db), S_PB, KR_STAFF, null)).toBe(true);
    expect(storedActingOrg(S_PB)).toBeNull();
  });

  it("should refuse another user's session id and leave it unchanged", async () => {
    expect(await setActingOrg(d1(db), S_OTHER, KR_STAFF, VENDOR_ORG)).toBe(false);
    expect(storedActingOrg(S_OTHER)).toBeNull();
  });
});
