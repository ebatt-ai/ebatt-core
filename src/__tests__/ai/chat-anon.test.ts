/**
 * Tests for /api/v1/ai/chat anon-mode (EBATT-216 Sprint 2).
 * Verifies: tenant resolves for anon, Set-Cookie on new anon id, 429 on 31st hit,
 * and the existing authenticated path stays unaffected.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// EBATT-564 (#1278): load the chat route's module graph ONCE, during collection,
// instead of after a module-registry reset inside every case's 10 s hook. The vi.mock
// and vi.unmock calls below are hoisted above these imports.
import * as rl from "@/lib/rate-limit/rolling-window";
import * as tenantMod from "@/lib/api/tenant";
import * as routeMod from "@/app/api/v1/ai/chat/route";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => {
      const headers = opts?.headers ?? new Headers();
      return {
        body,
        status: opts?.status ?? 200,
        headers,
      };
    },
  },
  NextRequest: vi.fn(),
}));

vi.mock("@/lib/build-version", () => ({ BUILD_VERSION: "test-version" }));

// Real middleware — we drive it through env.DB.prepare mocks.
vi.unmock("@/lib/api/auth-middleware");

// Real rate-limit + fingerprint — the test exercises them.
vi.unmock("@/lib/rate-limit/rolling-window");
vi.unmock("@/lib/auth/fingerprint");

// Stub out tenant resolution: always return the ebatt tenant. The rest of the
// module stays real: the route reaches tenantBrandFields via persona.ts (EBATT-683).
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: vi.fn(async () => ({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>",
    replyToEmail: "support@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "eBatt.ai",
    sourceSite: "ebatt.ai",
  })),
}));

// Session lookup always null — forces the anon fallthrough.
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: vi.fn(async () => null) }));

// AI provider — return valid env so the route proceeds past the 503 gate.
vi.mock("@/lib/ai/provider", () => ({
  createProvider: vi.fn(() => vi.fn()),
  getAIEnv: vi.fn(() => ({
    ANTHROPIC_API_KEY: "sk-ant-test",
    DB: { prepare: vi.fn() },
  })),
  DEFAULT_MODEL: "claude-test",
  // EBATT-221 Sprint 2: chat-store (via model-router) imports FAST_MODEL.
  FAST_MODEL: "claude-haiku-test",
  // EBATT-477 Sprint 1: the AI tools (via the route) import UTILITY_MODEL;
  // the mock must export it or the route's import graph throws under vitest.
  UTILITY_MODEL: "claude-test",
  // EBATT-928 Sprint 1: provider-options imports all four lane ids; the mock must export
  // INTERVIEWER_MODEL too or the route's import graph throws under vitest.
  INTERVIEWER_MODEL: "claude-test",
}));

vi.mock("ai", () => ({
  streamText: vi.fn(() => ({
    toUIMessageStreamResponse: vi.fn(() => new Response("streamed-ui", {
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
    })),
  })),
  stepCountIs: (n: number) => ({ type: "stepCount", count: n }),
  convertToModelMessages: async (msgs: unknown[]) => msgs,
  tool: (t: unknown) => t,
}));

vi.mock("server-only", () => ({}));
// EBATT-683 Sprint 2: the route filters its tools by the site's owner-org access. Pin the
// operator access (every manifest tool) so this file's tool sets are today's; the filter stays real.
vi.mock("@/lib/ai/tool-manifest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tool-manifest")>()),
  siteToolAccessOrClosed: vi.fn(async () => ({ kind: "operator" })),
}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(() => null),
}));
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(() => ({ batteries: [], pagination: { page: 1, limit: 10, total: 0, total_pages: 0 } })),
  getBatteryById: vi.fn(() => null),
  getManufacturers: vi.fn(() => []),
}));
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (n: string, p: unknown) => `${n}:${JSON.stringify(p)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));
vi.mock("@/lib/ai/context-pruner", () => ({
  pruneMessages: (m: unknown[]) => m,
  pruneModelMessages: (m: unknown[]) => m,
}));

function makeReq(ip: string, extraHeaders: Record<string, string> = {}, body: unknown = { messages: [{ role: "user", content: "hi" }] }): any {
  const headers = new Headers({
    "Content-Type": "application/json",
    Host: "ebatt.ai",
    "cf-connecting-ip": ip,
    "user-agent": "vitest/test",
    "accept-language": "en-US",
    ...extraHeaders,
  });
  return {
    headers,
    json: () => Promise.resolve(body),
    url: "https://ebatt.ai/api/v1/ai/chat",
  };
}

describe("/api/v1/ai/chat — anon mode (EBATT-216 Sprint 2)", () => {
  const { POST } = routeMod;

  // Per-case isolation without re-importing. resetAllMocks returns every factory
  // vi.fn to its implementation. The real rolling-window buckets now live as long
  // as this file, so they are emptied per case. No clock step: anon requests never
  // reach the route's per-user window (route.ts:192-215).
  beforeEach(() => {
    vi.resetAllMocks();
    rl._resetRollingWindow();
  });

  it("issues a Set-Cookie: ebatt_anon_sid=<uuid> on first anon POST", async () => {
    const req = makeReq("198.51.100.1");
    const res = (await POST(req)) as Response;
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/ebatt_anon_sid=[0-9a-f-]{36}/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("resolves tenant via Host header for anon callers (no user_id required)", async () => {
    const spy = vi.mocked(tenantMod.resolveTenant);
    spy.mockClear();
    const req = makeReq("198.51.100.2");
    const res = (await POST(req)) as Response;
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalled();
    // First positional arg of resolveTenant is the request; its Host header is ebatt.ai.
    const callArg = spy.mock.calls[0][0] as { headers: Headers };
    expect(callArg.headers.get("Host")).toBe("ebatt.ai");
  });

  it("returns 429 with Retry-After on 31st anon request within 5min from same IP", async () => {
    const req = makeReq("198.51.100.3");
    for (let i = 0; i < 30; i++) {
      const ok = (await POST(req)) as Response;
      expect(ok.status).toBe(200);
    }
    const blocked = (await POST(req)) as any;
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/);
  });

  it("does not issue Set-Cookie when a valid anon cookie is already present", async () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const req = makeReq("198.51.100.4", { Cookie: `ebatt_anon_sid=${uuid}` });
    const res = (await POST(req)) as Response;
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
