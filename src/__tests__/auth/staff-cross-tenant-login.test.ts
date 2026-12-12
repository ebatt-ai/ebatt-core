/**
 * EBATT-651 Sprint 5: magic-link sign-in mints the session for the site tenant
 * when admitOnSite admits the account (ADR-044 rule 6). Real user.ts / session.ts /
 * site-admission.ts over a fake D1; tenant resolution mocked by Host; membership
 * facts answered by the fake `all()`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number }) => ({
      body,
      status: opts?.status ?? 200,
      headers: new Headers(),
    }),
  },
}));

const tenantFixture = (id: string, displayName: string, domain: string) => ({
  id, name: displayName, domain, displayName, fromEmail: `noreply@${domain}`,
  replyToEmail: `noreply@${domain}`, corsOrigin: `https://${domain}`,
  cookieDomain: domain, stripeProductPrefix: id, sourceSite: domain,
});
const EBATT = tenantFixture("ebatt", "eBatt.ai", "ebatt.ai");
const KERERU = tenantFixture("kereru", "Kereru Power", "kereru.example");

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: async (req: Request) =>
    req.headers.get("Host") === KERERU.domain ? KERERU : EBATT,
  resolveTenantById: async (id: string) => (id === "kereru" ? KERERU : EBATT),
}));

import { POST } from "@/app/api/auth/login/complete/route";
import { initiateLogin } from "@/lib/auth/user";

const CF_CTX = Symbol.for("__cloudflare-context__");
let userRow: Record<string, unknown>;
let writes: { sql: string; args: unknown[] }[];
let factsRows: Record<string, unknown>[] = [];
let factsError: Error | null = null;
let factsReads = 0;

/** The LEFT JOIN's no-membership row: the site's owner org, no membership. */
const NO_MEMBERSHIP = [{ site_owner_org_id: "org_kereru", org_id: null, slug: null, kind: null,
  name: null, role: null, project_access: null, can_see_cost: null, capabilities: null }];
/** The LEFT JOIN's row for a member of `orgId` on the Kereru Power site. */
const memberOf = (orgId: string, kind: string, slug: string): void => {
  factsRows = [{ site_owner_org_id: "org_kereru", org_id: orgId, slug, kind, name: orgId, role: "member",
    project_access: "own", can_see_cost: 0, capabilities: null }];
};

const DB = {
  prepare: (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...a: unknown[]) => ((args = a), stmt),
      first: async () => (sql.includes("FROM users") ? userRow : null),
      all: async () => {
        factsReads += 1;
        if (factsError) throw factsError;
        return { results: factsRows, success: true, meta: {} };
      },
      run: async () => (writes.push({ sql, args }), { success: true }),
    };
    return stmt;
  },
};
const env = { DB, RESEND_API_KEY: "test" } as never;
const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));

function setUser(role: string, email: string): void {
  userRow = { id: "u1", tenant_id: "ebatt", role, email, email_verified: 1, account_status: "active", first_name: "T" };
}

async function complete(host: string) {
  const req = { headers: new Headers({ Host: host }), json: async () => ({ token: "tok" }) };
  const res = (await POST(req as unknown as NextRequest)) as unknown as {
    status: number; body: unknown; headers: Headers;
  };
  const insert = writes.find((w) => w.sql.includes("INSERT INTO user_sessions"));
  return { status: res.status, body: res.body, sessionTenant: insert?.args[2], cookie: res.headers.get("Set-Cookie") ?? "" };
}

beforeEach(() => {
  writes = [];
  factsRows = NO_MEMBERSHIP;
  factsError = null;
  factsReads = 0;
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

describe("EBATT-651 membership-based sign-in (was EBATT-618 cross-tenant staff sign-in)", () => {
  it("(a) should refuse an ebatt super_admin with no membership at sign-in and keep the home session at completion", async () => {
    setUser("super_admin", "boss@example.test");
    const result = await initiateLogin({ email: "boss@example.test" }, {} as Request, env, KERERU);
    expect(result).toEqual({
      success: false,
      error: "This email is registered on eBatt.ai. Sign in there, or register on Kereru Power with a different email address.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(writes.some((w) => w.sql.includes("UPDATE users"))).toBe(false);

    const r = await complete("kereru.example");
    expect(r).toMatchObject({ status: 200, sessionTenant: "ebatt" });
    expect(r.cookie).toContain("Domain=ebatt.ai");
  });

  it("(b) should refuse an ebatt-home @kereru.example user with no membership — the domain confers nothing", async () => {
    setUser("user", "x@kereru.example");
    const result = await initiateLogin({ email: "x@kereru.example" }, {} as Request, env, KERERU);
    expect(result).toEqual({
      success: false,
      error: "This email is registered on eBatt.ai. Sign in there, or register on Kereru Power with a different email address.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(writes.some((w) => w.sql.includes("UPDATE users"))).toBe(false);

    const r = await complete("kereru.example");
    expect(r).toMatchObject({ status: 200, sessionTenant: "ebatt" });
    expect(r.cookie).toContain("Domain=ebatt.ai");
  });

  it("(c) should refuse a plain ebatt user on Kereru Power without a token or email", async () => {
    setUser("user", "plain@example.test");
    const result = await initiateLogin({ email: "plain@example.test" }, {} as Request, env, KERERU);
    expect(result).toEqual({
      success: false,
      error: "This email is registered on eBatt.ai. Sign in there, or register on Kereru Power with a different email address.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(writes.some((w) => w.sql.includes("UPDATE users"))).toBe(false);
  });

  it.each([
    ["org_kereru", "business", "kereru", "member@example.test"],
    ["org_ebatt", "operator", "ebatt", "ops@example.test"],
  ])("(c2) should mint a token and send the login email for an ebatt-home member of %s on Kereru Power", async (orgId, kind, slug, email) => {
    memberOf(orgId, kind, slug);
    setUser("user", email);
    const result = await initiateLogin({ email }, {} as Request, env, KERERU);
    expect(result).toEqual({ success: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const tokenWrite = writes.find((w) => w.sql.includes("UPDATE users"));
    expect(tokenWrite?.args[2]).toBe("u1");
    expect(tokenWrite?.args[0]).toEqual(expect.any(String));
  });

  it("(d) should keep a plain ebatt user's session on ebatt when completing on ebatt.ai without reading membership facts", async () => {
    setUser("user", "plain@example.test");
    const r = await complete("ebatt.ai");
    expect(r).toMatchObject({ status: 200, sessionTenant: "ebatt" });
    expect(r.cookie).toContain("Domain=ebatt.ai");
    expect(factsReads).toBe(0);
  });

  it("(e) should never mint a kereru session when a plain user's token is replayed there", async () => {
    setUser("user", "plain@example.test");
    const r = await complete("kereru.example");
    expect(r).toMatchObject({ status: 200, sessionTenant: "ebatt" });
    expect(r.cookie).toContain("Domain=ebatt.ai");
    expect(r.cookie).not.toContain("kereru");
  });

  it("(3a) should mint a kereru session for an org_kereru member completing on Kereru Power", async () => {
    memberOf("org_kereru", "business", "kereru");
    setUser("user", "member@example.test");
    const r = await complete("kereru.example");
    expect(r).toMatchObject({ status: 200, sessionTenant: "kereru" });
    // EBATT-682 S3: host-only on the branded tenant's own host
    expect(r.cookie).toContain("ebatt_session=");
    expect(r.cookie).not.toContain("Domain=");
  });

  it("(3b) should fail with no session when the membership facts query rejects", async () => {
    memberOf("org_kereru", "business", "kereru");
    factsError = new Error("D1 down");
    setUser("user", "member@example.test");
    const r = await complete("kereru.example");
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ success: false });
    expect(writes.some((w) => w.sql.includes("INSERT INTO user_sessions"))).toBe(false);
  });
});
