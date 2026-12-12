/**
 * Tests for POST /api/auth/logout (BUG-FIX-37 attempt #2).
 * Verifies: cookie clear via Set-Cookie Max-Age=0, destroySession called when
 * a session id is present, GET returns 405, Set-Cookie Domain matches the
 * tenant cookieDomain returned by resolveTenant. EBATT-682 S3: on a branded
 * tenant's own Host, a host-only clear plus a legacy Domain=<Host> clear.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => {
      const headers = opts?.headers ?? new Headers();
      const wrapper = {
        body,
        status: opts?.status ?? 200,
        headers,
      };
      return wrapper;
    },
  },
  NextRequest: vi.fn(),
}));

const destroySessionMock = vi.fn<(sessionId: string, env: unknown) => Promise<void>>(
  async () => {},
);
/** Delegates to the real getSession unless a test overrides it (#1925 multi-session logout). */
const getSessionMock = vi.fn<(sessionId: string, env: unknown, tenantId?: string) => Promise<unknown>>();
let actualGetSession:
  | ((sessionId: string, env: unknown, tenantId?: string) => Promise<unknown>)
  | undefined;
vi.mock("@/lib/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/session")>(
    "@/lib/auth/session",
  );
  actualGetSession = actual.getSession as unknown as (
    sessionId: string,
    env: unknown,
    tenantId?: string,
  ) => Promise<unknown>;
  return {
    ...actual,
    destroySession: (sessionId: string, env: unknown) =>
      destroySessionMock(sessionId, env),
    getSession: (sessionId: string, env: unknown, tenantId?: string) =>
      getSessionMock(sessionId, env, tenantId),
  };
});

const resolveTenantMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: (...args: unknown[]) => resolveTenantMock(...args),
}));

const CF_CTX = Symbol.for("__cloudflare-context__");

beforeEach(() => {
  destroySessionMock.mockClear();
  getSessionMock.mockReset();
  // Real getSession by default: the bare `prepare: vi.fn()` fixture makes it throw, exercising
  // the fallback path; tests that need hits override this.
  getSessionMock.mockImplementation((...args) => actualGetSession!(...args));
  resolveTenantMock.mockClear();
  resolveTenantMock.mockResolvedValue({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "noreply@ebatt.ai",
    replyToEmail: "noreply@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "ebatt",
    sourceSite: "ebatt.ai",
  });
  (globalThis as Record<symbol, unknown>)[CF_CTX] = {
    env: { DB: { prepare: vi.fn() } },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  vi.restoreAllMocks();
});

function buildRequest(headers: Record<string, string> = {}): Request {
  return new Request("https://ebatt.ai/api/auth/logout", {
    method: "POST",
    headers,
  });
}

describe("POST /api/auth/logout", () => {
  it("returns 200 with Set-Cookie Max-Age=0 when no session cookie is present", async () => {
    const { POST } = await import("@/app/api/auth/logout/route");
    const res = (await POST(buildRequest() as never)) as unknown as {
      body: { success: boolean };
      status: number;
      headers: Headers;
    };

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("ebatt_session=");
    expect(destroySessionMock).not.toHaveBeenCalled();
  });

  it("calls destroySession with the session id when a valid cookie is present and returns 200", async () => {
    const { POST } = await import("@/app/api/auth/logout/route");
    const req = buildRequest({ Cookie: "ebatt_session=session-abc-123" });
    const res = (await POST(req as never)) as unknown as {
      status: number;
      headers: Headers;
    };

    expect(res.status).toBe(200);
    expect(destroySessionMock).toHaveBeenCalledTimes(1);
    expect(destroySessionMock.mock.calls[0][0]).toBe("session-abc-123");
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Domain=ebatt.ai");
    expect(res.headers.getSetCookie()).toHaveLength(1);
  });

  it("succeeds even when destroySession throws (D1 transient error)", async () => {
    destroySessionMock.mockRejectedValueOnce(new Error("D1 down"));
    const { POST } = await import("@/app/api/auth/logout/route");
    const req = buildRequest({ Cookie: "ebatt_session=session-xyz" });
    const res = (await POST(req as never)) as unknown as {
      status: number;
      headers: Headers;
    };

    expect(res.status).toBe(200);
    expect(destroySessionMock).toHaveBeenCalledTimes(1);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("Max-Age=0");
  });

  it("should end every presented session valid for the site (#1925)", async () => {
    getSessionMock.mockImplementation(async (sessionId) =>
      sessionId === "s1" || sessionId === "s2" ? { session: { id: sessionId } } : null,
    );
    const { POST } = await import("@/app/api/auth/logout/route");
    const req = buildRequest({
      Cookie: "ebatt_session=s1; ebatt_session=s3; ebatt_session=s2",
    });
    const res = (await POST(req as never)) as unknown as {
      status: number;
      headers: Headers;
    };

    expect(res.status).toBe(200);
    expect(destroySessionMock).toHaveBeenCalledTimes(2);
    expect(destroySessionMock.mock.calls.map((call) => call[0])).toEqual(["s1", "s2"]);
    expect(res.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");
  });

  it("should keep ending the remaining sessions when one destroy throws (#1925)", async () => {
    getSessionMock.mockImplementation(async (sessionId) =>
      sessionId === "s1" || sessionId === "s2" ? { session: { id: sessionId } } : null,
    );
    destroySessionMock.mockRejectedValueOnce(new Error("D1 down"));
    const { POST } = await import("@/app/api/auth/logout/route");
    const req = buildRequest({
      Cookie: "ebatt_session=s1; ebatt_session=s2",
    });
    const res = (await POST(req as never)) as unknown as {
      status: number;
      headers: Headers;
    };

    expect(res.status).toBe(200);
    expect(destroySessionMock).toHaveBeenCalledTimes(2);
    expect(destroySessionMock.mock.calls.map((call) => call[0])).toEqual(["s1", "s2"]);
  });

  it("should clear the host-only and the legacy Domain=<Host> cookie on a branded tenant's own host (ethospower)", async () => {
    resolveTenantMock.mockResolvedValueOnce({
      id: "ethospower",
      name: "EthosPower",
      domain: "ebatt.ethospower.ai",
      displayName: "EthosPower",
      fromEmail: "noreply@ethospower.ai",
      replyToEmail: "noreply@ethospower.ai",
      corsOrigin: "https://ebatt.ethospower.ai",
      cookieDomain: "ebatt.ethospower.ai",
      stripeProductPrefix: "ethospower",
      sourceSite: "ebatt.ethospower.ai",
    });
    const { POST } = await import("@/app/api/auth/logout/route");
    const res = (await POST(
      buildRequest({ Host: "ebatt.ethospower.ai" }) as never,
    )) as unknown as { headers: Headers };
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).not.toContain("Domain=");
    expect(cookies[1]).toContain("Domain=ebatt.ethospower.ai");
    for (const c of cookies) expect(c).toContain("Max-Age=0");
    expect(cookies.join("\n")).not.toContain("Domain=ebatt.ai");
  });

  it("should clear the host-only and the legacy Domain=<Host> cookie on kereru.example", async () => {
    resolveTenantMock.mockResolvedValueOnce({
      id: "kereru",
      name: "Kereru Power",
      domain: "kereru.example",
      displayName: "Kereru Power",
      fromEmail: "noreply@kereru.example",
      replyToEmail: "noreply@kereru.example",
      corsOrigin: "https://kereru.example",
      cookieDomain: "kereru.example",
      stripeProductPrefix: "kereru",
      sourceSite: "kereru.example",
    });
    const { POST } = await import("@/app/api/auth/logout/route");
    const res = (await POST(
      buildRequest({ Host: "Kereru.Example:8788" }) as never,
    )) as unknown as { headers: Headers };
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toBe("ebatt_session=; Max-Age=0; Path=/; SameSite=Strict; HttpOnly");
    expect(cookies[1]).toBe(
      "ebatt_session=; Max-Age=0; Path=/; Domain=kereru.example; SameSite=Strict; HttpOnly",
    );
  });

  it("should emit one host-only clear and no guessed Domain when a branded site request has no Host", async () => {
    resolveTenantMock.mockResolvedValueOnce({
      id: "kereru",
      cookieDomain: "kereru.example",
    });
    const { POST } = await import("@/app/api/auth/logout/route");
    const res = (await POST(buildRequest() as never)) as unknown as {
      headers: Headers;
    };
    const cookies = res.headers.getSetCookie();
    expect(cookies).toEqual(["ebatt_session=; Max-Age=0; Path=/; SameSite=Strict; HttpOnly"]);
  });

  it("GET /api/auth/logout returns 405 Method Not Allowed", async () => {
    const { GET } = await import("@/app/api/auth/logout/route");
    const res = (await GET()) as unknown as {
      body: { error: string };
      status: number;
    };
    expect(res.status).toBe(405);
    expect(res.body.error).toMatch(/method not allowed/i);
  });
});
