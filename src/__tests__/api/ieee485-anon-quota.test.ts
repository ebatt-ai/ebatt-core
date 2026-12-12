/**
 * POST /api/v1/calculate/ieee485 — anonymous access + durable free-use quota
 * (EBATT-363 Sprint 2, spec §5 Sprint 2).
 *
 * Follows the vendor-leads-routes.test.ts idiom: real `next/server`, real
 * `NextRequest`, `await res.json()` on the real envelope — NOT the
 * chat-anon.test.ts idiom that stubs `next/server`. The real envelope is what
 * the runtime probe and CI will see.
 *
 * Cases 1-8 are the spec's; case 9 pins the plan §2.6 gap (the cookie must ride
 * the validation-error exits too, or a first-time caller who trips one orphans
 * the quota row that was just written).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The route imports the server-only engine, which imports "server-only".
vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
  // MUST be re-exported: the route interpolates it into the 429 message and
  // would otherwise print "undefined".
  ANON_CALC_FREE_USES: 3,
}));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockEngine = calculateIEEE485BatterySize as ReturnType<typeof vi.fn>;

const ANON_ID = "11111111-2222-4333-8444-555555555555";
const ANON_COOKIE = `ebatt_anon_sid=${ANON_ID}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

/** The route only null-checks the engine's return before handing it to
 *  apiSuccess, so any stable object works. */
const ENGINE_RESULT = { requiredCellCapacity: 100, warnings: [] };

/** Satisfies ieee485InputSchema (src/lib/calculations/shared/schemas.ts:24-36):
 *  ≥1 load step, endTime > startTime, batteryType in the enum. */
const VALID_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48, // kW convention: power is 500 kW (EBATT-488 / #769)
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Test load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
};

let dbStub: { prepare: ReturnType<typeof vi.fn> };

function makeDbStub(): { prepare: ReturnType<typeof vi.fn> } {
  return { prepare: vi.fn() };
}

function anonAuth(opts: { cookie?: string } = {}): unknown {
  return {
    success: true,
    anon: true,
    context: { authMethod: "anon", tenantId: "ebatt", anonId: ANON_ID },
    tenant: TENANT,
    ...(opts.cookie ? { anonCookieToSet: opts.cookie } : {}),
  };
}

function sessionAuth(): unknown {
  return {
    success: true,
    anon: false,
    context: {
      authMethod: "session",
      userId: "user-42",
      email: "u@e.com",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
    tenant: TENANT,
  };
}

function verdict(allowed: boolean, used: number, remaining: number): unknown {
  return { allowed, used, remaining, limit: 3 };
}

/** `raw` bypasses JSON.stringify so a case can send a malformed body. */
function makeRequest(body: unknown, raw?: string): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/calculate/ieee485", {
    method: "POST",
    body: raw ?? JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function postRequest(req: NextRequest): Promise<Response> {
  const { POST } = await import("@/app/api/v1/calculate/ieee485/route");
  return POST(req);
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = makeDbStub();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: dbStub },
  };
  mockEngine.mockReturnValue(ENGINE_RESULT);
});

describe("POST /api/v1/calculate/ieee485 — anonymous quota (EBATT-363)", () => {
  it("case 1: authenticated caller → 200, quota never consumed, no quota headers", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("case 2: anonymous within allowance → 200, quota consumed once with the context's anonId", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).toHaveBeenCalledTimes(1);
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "ieee485");
  });

  it("case 3: anonymous past the allowance → 429 rate_limit_exceeded", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("rate_limit_exceeded");
    // The mocked ANON_CALC_FREE_USES must reach the message, not "undefined".
    expect(data.error.message).toContain("3 calculations");
    // The engine must never run for a denied caller.
    expect(mockEngine).not.toHaveBeenCalled();
  });

  it("case 4: anonymous with a freshly minted id → Set-Cookie on the 200", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
  });

  it("case 5: anonymous with a freshly minted id and denied → Set-Cookie on the 429", async () => {
    // Guards the §2.1 silent-never-engages failure: a first-request-denied
    // caller that gets no cookie never binds to a quota row.
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(429);
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
  });

  it("case 6: auth hard failure (403) propagates and never consumes quota", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Session authentication is only available from ebatt.ai.",
      status: 403,
    });

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockQuota).not.toHaveBeenCalled();
  });

  it("case 7: anonymous success → quota headers match the verdict", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(true, 2, 1));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("1");
  });

  it("case 8: anonymous, denied, malformed body → 429 not 400 (quota precedes parse)", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postRequest(makeRequest(null, "{not json"));

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error.type).toBe("rate_limit_exceeded");
  });

  it("case 9: anonymous, allowed, malformed body → 400 and the cookie still rides it", async () => {
    // Plan §2.6: without withAnonHeaders on the validation exits, this caller's
    // next request mints a fresh anon id and orphans the row just written.
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postRequest(makeRequest(null, "{not json"));

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });
});
