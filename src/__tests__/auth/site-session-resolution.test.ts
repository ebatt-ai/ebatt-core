/**
 * EBATT-618 Sprint 2: with two same-name session cookies (ebatt.ai-domain and
 * kereru.example-domain), every tenant-scoped read picks the session valid
 * for the site. Real session.ts and route handlers over a fake D1; tenant
 * resolution mocked by Host.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";
import { SESSION_CONFIG } from "@/lib/auth/types";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
}));

const tenantFixture = (id: string, domain: string) => ({
  id, name: id, domain, displayName: id, fromEmail: `noreply@${domain}`,
  replyToEmail: `noreply@${domain}`, corsOrigin: `https://${domain}`,
  cookieDomain: domain, stripeProductPrefix: id, sourceSite: domain,
});
const EBATT = tenantFixture("ebatt", "ebatt.ai");
const KERERU = tenantFixture("kereru", "kereru.example");

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: async (req: Request) =>
    req.headers.get("Host") === KERERU.domain ? KERERU : EBATT,
}));

import { extractSessionId, extractSessionIds, getCurrentUser } from "@/lib/auth/session";
import { GET as check } from "@/app/api/auth/check/route";
import { POST as logout } from "@/app/api/auth/logout/route";

const NAME = SESSION_CONFIG.COOKIE_NAME;
const A = "a".repeat(64); // ebatt-tenant session (plain user)
const B = "b".repeat(64); // kereru-tenant session (admin)
const C = "c".repeat(64); // second kereru-tenant session for the same user (#1925)
const SESSIONS: Record<string, { tenant: string; email: string }> = {
  [A]: { tenant: "ebatt", email: "plain@example.test" },
  [B]: { tenant: "kereru", email: "admin@example.test" },
  [C]: { tenant: "kereru", email: "admin@example.test" },
};
const CF_CTX = Symbol.for("__cloudflare-context__");

let selects: unknown[][];
let writes: { sql: string; args: unknown[] }[];
/** EBATT-651: whether session B's user still holds an org_kereru membership. */
let memberOfKereru = true;

function sessionRow(id: string): Record<string, unknown> {
  const s = SESSIONS[id];
  return {
    session_id: id, user_id: `u-${s.tenant}`, session_tenant_id: s.tenant,
    expires_at: "2099-01-01T00:00:00Z", last_accessed: "2026-10-06T00:00:00Z",
    is_active: 1, email: s.email, email_verified: 1, account_status: "active",
    role: "user", user_tenant_id: "ebatt",
  };
}

/** EBATT-651 actor-facts rows for the cross-site session B; the LEFT JOIN row otherwise. */
function factsRows(userId: unknown): Record<string, unknown>[] {
  const leftJoin = {
    site_owner_org_id: "org_kereru", org_id: null, slug: null, kind: null, name: null,
    role: null, project_access: null, can_see_cost: null, capabilities: null,
  };
  if (userId !== "u-kereru" || !memberOfKereru) return [leftJoin];
  return [{
    ...leftJoin, org_id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power",
    role: "member", project_access: "own", can_see_cost: 0, capabilities: "C1,C2",
  }];
}

const DB = {
  prepare: (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...a: unknown[]) => ((args = a), stmt),
      first: async () => {
        selects.push(args);
        const s = SESSIONS[args[0] as string];
        if (!s || (args.length > 1 && s.tenant !== args[1])) return null;
        return sessionRow(args[0] as string);
      },
      all: async () => ({ results: factsRows(args[0]), success: true, meta: {} }),
      run: async () => (writes.push({ sql, args }), { success: true }),
    };
    return stmt;
  },
};
const env = { DB } as never;

function req(cookie: string | null, host = KERERU.domain): Request {
  const headers = new Headers({ Host: host });
  if (cookie !== null) headers.set("Cookie", cookie);
  return { headers } as unknown as Request;
}
const both = [`${NAME}=${A}; ${NAME}=${B}`, `${NAME}=${B}; ${NAME}=${A}`];

type Res = { body: { authenticated?: boolean; user?: { email: string } }; status: number; headers: Headers };
const runCheck = async (r: Request): Promise<Res> => (await check(r as NextRequest)) as unknown as Res;
const runLogout = async (r: Request): Promise<Res> => (await logout(r as NextRequest)) as unknown as Res;
const destroyed = (): unknown[] =>
  writes.filter((w) => w.sql.includes("is_active = FALSE")).map((w) => w.args[0]);

beforeEach(() => {
  selects = [];
  writes = [];
  memberOfKereru = true;
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
});
afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("extractSessionIds", () => {
  it("should return every session cookie in header order", () => {
    expect(extractSessionIds(req(both[0]))).toEqual([A, B]);
    expect(extractSessionIds(req(both[1]))).toEqual([B, A]);
  });

  it("should de-duplicate and skip empty values and other cookies", () => {
    expect(extractSessionIds(req(`${NAME}=${A}; ${NAME}=${A}; ${NAME}=${B}`))).toEqual([A, B]);
    expect(extractSessionIds(req(`${NAME}=${A}; ${NAME}=; =x; other=1; ${NAME}=${B}`))).toEqual([A, B]);
    expect(extractSessionIds(req(null))).toEqual([]);
  });

  it("should return at most 5 distinct values", () => {
    const seven = ["1", "2", "3", "4", "5", "6", "7"].map((v) => `${NAME}=${v}`).join("; ");
    expect(extractSessionIds(req(seven))).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("should leave extractSessionId last-wins", () => {
    expect(extractSessionId(req(both[0]))).toBe(B);
  });
});

describe("getCurrentUser", () => {
  it.each(both)("should resolve the site tenant's session in either order (%s)", async (cookie) => {
    expect((await getCurrentUser(req(cookie), env, "kereru"))?.session.id).toBe(B);
    expect((await getCurrentUser(req(cookie), env, "ebatt"))?.session.id).toBe(A);
  });

  it("should keep the no-tenant path: one unscoped lookup of the last cookie", async () => {
    const hit = await getCurrentUser(req(both[0]), env);
    expect(hit?.session.id).toBe(B);
    expect(selects).toEqual([[B]]);
  });

  it("should read a valid fourth session cookie (#1925)", async () => {
    const cookie = [1, 2, 3].map((n) => `${NAME}=x${n}`).join("; ") + `; ${NAME}=${B}`;
    expect((await getCurrentUser(req(cookie), env, "kereru"))?.session.id).toBe(B);
  });

  it("should stop at five cookies, so a valid sixth is not read (#1925)", async () => {
    const cookie = [1, 2, 3, 4, 5].map((n) => `${NAME}=x${n}`).join("; ") + `; ${NAME}=${B}`;
    expect(await getCurrentUser(req(cookie), env, "kereru")).toBeNull();
  });
});

describe("GET /api/auth/check", () => {
  it("should report signed out on Kereru Power with only an ebatt session", async () => {
    const res = await runCheck(req(`${NAME}=${A}`));
    expect(res.status).toBe(200);
    expect(res.body.authenticated).toBe(false);
  });

  it.each(both)("should report the Kereru Power identity on Kereru Power with both cookies (%s)", async (cookie) => {
    const res = await runCheck(req(cookie));
    expect(res.body.authenticated).toBe(true);
    expect(res.body.user?.email).toBe("admin@example.test");
  });

  it("should still report an ebatt session signed in on ebatt.ai", async () => {
    const res = await runCheck(req(`${NAME}=${A}`, EBATT.domain));
    expect(res.body.authenticated).toBe(true);
    expect(res.body.user?.email).toBe("plain@example.test");
  });
});

describe("POST /api/auth/logout", () => {
  it.each(both)("should destroy only the Kereru Power session on Kereru Power (%s)", async (cookie) => {
    const res = await runLogout(req(cookie));
    expect(res.status).toBe(200);
    expect(destroyed()).toEqual([B]);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.filter((c) => !c.includes("Domain="))).toHaveLength(1);
    expect(cookies.filter((c) => c.includes("Domain=kereru.example"))).toHaveLength(1);
    for (const c of cookies) expect(c).toContain("Max-Age=0");
  });

  it("should not end the ebatt session when it is the only cookie on Kereru Power", async () => {
    const res = await runLogout(req(`${NAME}=${A}`));
    expect(destroyed()).toEqual([]);
    expect(res.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");
  });

  it("should end every Kereru Power session presented, leaving the ebatt session alone (#1925)", async () => {
    const res = await runLogout(req(`${NAME}=${A}; ${NAME}=${B}; ${NAME}=${C}`));
    expect(res.status).toBe(200);
    expect(destroyed()).toEqual([B, C]);
  });

  it("should treat session B as signed out once its Kereru Power membership is gone (EBATT-651)", async () => {
    memberOfKereru = false;

    const checkRes = await runCheck(req(`${NAME}=${B}`));
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.authenticated).toBe(false);

    const res = await runLogout(req(`${NAME}=${B}`));
    expect(res.status).toBe(200);
    expect(destroyed()).toEqual([]);
  });
});
