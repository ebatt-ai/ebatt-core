/**
 * EBATT-651 (MT-P1A-S1) Sprint 4: `getSession` re-checks site admission on every site-scoped
 * lookup (ADR-044 rule 6), and `getCurrentUser`'s multi-cookie walk treats a refused row as a miss.
 *
 * Fake D1 with three statement kinds: the session SELECT (`first`), the actor-facts query (`all`,
 * keyed by the bound user id) and the last-accessed UPDATE (`run`, recorded). Proves the home-site
 * path runs no facts query, a refused cross-site row issues no UPDATE, admitted cross-site rows are
 * returned, a read failure propagates, and the tenant-less path is unchanged.
 *
 * Does NOT prove: the SQL itself (actor-facts.test.ts, real SQLite) or the rule's cases
 * (site-admission.test.ts).
 */
import { describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { getCurrentUser, getSession } from "@/lib/auth/session";

type Row = Record<string, unknown>;

const NAME = SESSION_CONFIG.COOKIE_NAME;

function sessionRow(sessionId: string, userId: string, tenant: string, home: string): Row {
  return {
    session_id: sessionId, user_id: userId, session_tenant_id: tenant,
    expires_at: "2099-01-01T00:00:00Z", last_accessed: "2026-11-07T00:00:00Z",
    user_agent: "probe", ip_address: "127.0.0.1", is_active: 1,
    email: `${userId}@example.test`, email_verified: 1, email_domain: "example.test",
    domain_type: "business", signup_date: "2026-01-01", last_login: "2026-11-01",
    company_name: "RA", first_name: "RA", last_name: "Fixture",
    account_status: "active", role: "user", user_tenant_id: home,
  };
}

const HOME = sessionRow("sess-home", "u-home", "ebatt", "ebatt");
const CROSS_REFUSED = sessionRow("sess-ref", "u-ref", "kereru", "ebatt");
const CROSS_MEMBER = sessionRow("sess-pb", "u-pb", "kereru", "ebatt");
const CROSS_OPERATOR = sessionRow("sess-op", "u-op", "ethospower", "ebatt");

const SESSIONS: Record<string, Row> = {
  [HOME.session_id as string]: HOME,
  [CROSS_REFUSED.session_id as string]: CROSS_REFUSED,
  [CROSS_MEMBER.session_id as string]: CROSS_MEMBER,
  [CROSS_OPERATOR.session_id as string]: CROSS_OPERATOR,
};

const kereruFact = (): Row => ({
  site_owner_org_id: "org_kereru", org_id: "org_kereru", slug: "kereru", kind: "business",
  name: "Kereru Power", role: "member", project_access: "own", can_see_cost: 0, capabilities: "C1,C2",
});
const operatorFact = (): Row => ({
  site_owner_org_id: null, org_id: "org_ebatt", slug: "ebatt", kind: "operator",
  name: "eBatt.ai", role: "member", project_access: "own", can_see_cost: 0, capabilities: null,
});
const leftJoinFact = (): Row => ({
  site_owner_org_id: "org_kereru", org_id: null, slug: null, kind: null, name: null,
  role: null, project_access: null, can_see_cost: null, capabilities: null,
});

interface Fake {
  db: D1Database;
  prepared: string[];
  writes: { sql: string; args: unknown[] }[];
}

/** A fake D1 that answers the session SELECT, the facts query and the UPDATE separately. */
function createDB(rejectFacts = false): Fake {
  const prepared: string[] = [];
  const writes: { sql: string; args: unknown[] }[] = [];
  const prepare = vi.fn((sql: string) => {
    prepared.push(sql);
    let args: unknown[] = [];
    const stmt = {
      bind: (...values: unknown[]) => ((args = values), stmt),
      first: async () => {
        if (!sql.includes("FROM user_sessions s")) return null;
        const row = SESSIONS[args[0] as string];
        if (!row) return null;
        if (args.length > 1 && row.session_tenant_id !== args[1]) return null;
        return row;
      },
      all: async () => {
        if (rejectFacts) throw new Error("facts query failed");
        const userId = args[0] as string;
        const rows = userId === "u-pb" ? [kereruFact()]
          : userId === "u-op" ? [operatorFact()]
            : [leftJoinFact()];
        return { results: rows, success: true, meta: {} };
      },
      run: async () => {
        writes.push({ sql, args });
        return { success: true, changes: 1 };
      },
    };
    return stmt;
  });
  return { db: { prepare } as unknown as D1Database, prepared, writes };
}

const factsQueries = (fake: Fake): string[] => fake.prepared.filter((sql) => sql.includes("FROM tenants t"));
const updates = (fake: Fake): string[] => fake.writes.filter((w) => w.sql.includes("UPDATE user_sessions")).map((w) => w.sql);

describe("getSession site admission (EBATT-651 Sprint 4)", () => {
  it("should run no facts query for a home-site row", async () => {
    const fake = createDB();
    const result = await getSession("sess-home", { DB: fake.db }, "ebatt");

    expect(result).not.toBeNull();
    expect(factsQueries(fake)).toEqual([]);
  });

  it("should return null for a cross-site row with no qualifying membership and issue no UPDATE", async () => {
    const fake = createDB();
    const result = await getSession("sess-ref", { DB: fake.db }, "kereru");

    expect(result).toBeNull();
    expect(factsQueries(fake)).toHaveLength(1);
    expect(updates(fake)).toEqual([]);
  });

  it("should return a cross-site org_kereru member's row on kereru", async () => {
    const fake = createDB();
    const result = await getSession("sess-pb", { DB: fake.db }, "kereru");

    expect(result?.session.id).toBe("sess-pb");
    expect(result?.tenantId).toBe("kereru");
    expect(result?.homeTenantId).toBe("ebatt");
    expect(updates(fake)).toHaveLength(1);
  });

  it("should return an org_ebatt member's row on ethospower", async () => {
    const fake = createDB();
    const result = await getSession("sess-op", { DB: fake.db }, "ethospower");

    expect(result?.session.id).toBe("sess-op");
    expect(result?.tenantId).toBe("ethospower");
  });

  it("should propagate a facts-query failure", async () => {
    const fake = createDB(true);
    await expect(getSession("sess-pb", { DB: fake.db }, "kereru")).rejects.toThrow("facts query failed");
  });

  it("should run no facts query without expectedTenantId (unchanged path)", async () => {
    const fake = createDB();
    const result = await getSession("sess-pb", { DB: fake.db });

    expect(result?.session.id).toBe("sess-pb");
    expect(result?.tenantId).toBe("kereru");
    expect(factsQueries(fake)).toEqual([]);
  });
});

describe("getCurrentUser multi-cookie walk (EBATT-651 Sprint 4)", () => {
  const request = (cookie: string): Request => ({ headers: new Headers({ Cookie: cookie }) }) as unknown as Request;
  const both = `${NAME}=sess-ref; ${NAME}=sess-pb`;
  const reversed = `${NAME}=sess-pb; ${NAME}=sess-ref`;

  it("should skip a refused cross-site cookie and return the admitted one", async () => {
    const fake = createDB();
    expect((await getCurrentUser(request(both), { DB: fake.db }, "kereru"))?.session.id).toBe("sess-pb");
  });

  it("should return the same identity when the cookie order is reversed", async () => {
    const fake = createDB();
    expect((await getCurrentUser(request(reversed), { DB: fake.db }, "kereru"))?.session.id).toBe("sess-pb");
  });
});
