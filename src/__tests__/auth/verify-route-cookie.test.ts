/**
 * EBATT-682 Sprint 3: POST /api/auth/verify sets a host-only session cookie for a
 * branded tenant on its own host and Domain=ebatt.ai for the home tenant.
 * EBATT-692 Sprint 2 (#1925): the site is resolved before the token is consumed and the
 * session-tenant lookup never turns a consumed token into a 500.
 * verifyEmail and tenant resolution are mocked; session.ts is real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
}));

const hoisted = vi.hoisted(() => ({
  order: [] as string[],
  verifyEmail: vi.fn(),
  resolveTenant: vi.fn(),
  resolveTenantById: vi.fn(),
}));

vi.mock("@/lib/auth/user", () => ({
  verifyEmail: hoisted.verifyEmail,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
  resolveTenantById: hoisted.resolveTenantById,
}));

import { POST } from "@/app/api/auth/verify/route";

const tenantFixture = (id: string, domain: string) => ({ id, domain, cookieDomain: domain });
const EBATT = tenantFixture("ebatt", "ebatt.ai");
const KERERU = tenantFixture("kereru", "kereru.example");

const CF_CTX = Symbol.for("__cloudflare-context__");

/** The tenant verifyEmail reports for the minted session; a case may override it. */
let sessionTenantId = "kereru";
/** Set when verifyEmail should answer a rejection instead of a session. */
let verificationFailure: { success: false; error: string } | null = null;

beforeEach(() => {
  hoisted.order.length = 0;
  sessionTenantId = "kereru";
  verificationFailure = null;

  hoisted.verifyEmail.mockReset();
  hoisted.verifyEmail.mockImplementation(async () => {
    hoisted.order.push("verifyEmail");
    if (verificationFailure) return verificationFailure;
    return {
      success: true,
      tenantId: sessionTenantId,
      user: { id: "u1", email: "m@example.test", email_verified: 1 },
      session: { id: "s1" },
    };
  });

  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenant.mockImplementation(async (req: Request) => {
    hoisted.order.push("resolveTenant");
    return req.headers.get("Host") === KERERU.domain ? KERERU : EBATT;
  });

  hoisted.resolveTenantById.mockReset();
  hoisted.resolveTenantById.mockImplementation(async (id: string) =>
    id === "kereru" ? KERERU : EBATT,
  );

  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env: { DB: {} } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  vi.restoreAllMocks();
});

async function verify(host: string): Promise<{ status: number; cookies: string[] }> {
  const request = {
    headers: new Headers({ Host: host }),
    json: async () => ({ token: "t" }),
  } as unknown as NextRequest;
  const res = (await POST(request)) as unknown as { status: number; headers: Headers };
  return { status: res.status, cookies: res.headers.getSetCookie() };
}

describe("POST /api/auth/verify session cookie domain", () => {
  it("should set a host-only cookie for a kereru session on kereru.example", async () => {
    sessionTenantId = "kereru";
    const r = await verify("kereru.example");
    expect(r.status).toBe(200);
    expect(r.cookies).toHaveLength(1);
    expect(r.cookies[0]).toContain("ebatt_session=s1");
    expect(r.cookies[0]).not.toContain("Domain=");
  });

  it("should set Domain=ebatt.ai for an ebatt session on ebatt.ai", async () => {
    sessionTenantId = "ebatt";
    const r = await verify("ebatt.ai");
    expect(r.status).toBe(200);
    expect(r.cookies).toHaveLength(1);
    expect(r.cookies[0]).toContain("Domain=ebatt.ai");
  });
});

describe("POST /api/auth/verify after #1925", () => {
  it("reuses the site config without a session-tenant lookup when the session is for the site", async () => {
    sessionTenantId = "kereru";
    const r = await verify("kereru.example");
    expect(r.status).toBe(200);
    expect(hoisted.resolveTenantById).not.toHaveBeenCalled();
    expect(r.cookies[0]).not.toContain("Domain=");
  });

  it("answers 200 with the served site's cookie domain when the session-tenant lookup fails", async () => {
    sessionTenantId = "kereru";
    hoisted.resolveTenantById.mockRejectedValue(new Error("D1_ERROR"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const r = await verify("ebatt.ai");

    expect(r.status).toBe(200);
    expect(r.cookies).toHaveLength(1);
    expect(r.cookies[0]).toContain("ebatt_session=s1");
    expect(r.cookies[0]).toContain("Domain=ebatt.ai");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(consoleError.mock.calls[0][0])) as { event?: string };
    expect(logged.event).toBe("verify_session_tenant_lookup_failed");
  });

  it("pins the fallback to the served site's cookie domain for an ebatt session on a kereru site", async () => {
    sessionTenantId = "ebatt";
    hoisted.resolveTenantById.mockRejectedValue(new Error("D1_ERROR"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const r = await verify("kereru.example");

    expect(r.status).toBe(200);
    expect(r.cookies).toHaveLength(1);
    expect(r.cookies[0]).toContain("ebatt_session=s1");
    expect(r.cookies[0]).toContain("Domain=kereru.example");
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("resolves the site before verifyEmail consumes the token", async () => {
    sessionTenantId = "ebatt";
    await verify("ebatt.ai");
    expect(hoisted.order).toEqual(["resolveTenant", "verifyEmail"]);
  });

  it("answers 500 and leaves the token untouched when the site lookup fails", async () => {
    hoisted.resolveTenant.mockRejectedValue(new Error("D1_ERROR"));
    const r = await verify("ebatt.ai");
    expect(r.status).toBe(500);
    expect(hoisted.verifyEmail).not.toHaveBeenCalled();
  });

  it("answers 400 without a session-tenant lookup when verifyEmail rejects the token", async () => {
    verificationFailure = { success: false, error: "Invalid or expired verification link." };
    const r = await verify("ebatt.ai");
    expect(r.status).toBe(400);
    expect(hoisted.resolveTenant).toHaveBeenCalledTimes(1);
    expect(hoisted.resolveTenantById).not.toHaveBeenCalled();
  });
});
