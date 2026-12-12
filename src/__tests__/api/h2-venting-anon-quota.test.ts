/**
 * POST /api/v1/calculate/h2-venting — anonymous access + durable free-use quota
 * (EBATT-478 Sprint 1).
 *
 * Modelled on src/__tests__/api/ieee485-anon-quota.test.ts: real `next/server`,
 * real `NextRequest`, `await res.json()` on the real envelope — NOT an idiom
 * that stubs `next/server`. The real envelope is what the runtime probe and CI
 * will see.
 *
 * SCOPE OF THE MOCK: `@/lib/quota/anon-calc-quota` is mocked here, exactly as in
 * the ieee485 template. Case 2 therefore asserts the CALL and its arguments —
 * it does NOT observe an `anon_calc_quota.calc_count` increment, and no test
 * name in this file claims otherwise. The real row increment is only provable
 * by the Sprint 3 runtime probe against a live Workers preview.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The route imports the server-only engine, which imports "server-only".
vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-h2-venting", () => ({
  calculateHydrogenVenting: vi.fn(),
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
// The route reads the 429 allowance from the verdict's `limit` field, not from
// ANON_CALC_FREE_USES (that constant is hard-bound to the ieee485 scope —
// anon-calc-quota.ts:53-56), so this mock deliberately re-exports only the fn.
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
}));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockEngine = calculateHydrogenVenting as ReturnType<typeof vi.fn>;

const ANON_ID = "11111111-2222-4333-8444-555555555555";
const ANON_COOKIE = `ebatt_anon_sid=${ANON_ID}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

/** The route hands the engine's return straight to apiSuccess, so any stable
 *  object works. */
const ENGINE_RESULT = { ventilationFlow: 12.5, warnings: [] };

/** Satisfies h2VentingInputSchema (src/lib/calculations/shared/schemas.ts:104-114);
 *  `targetConcentration` defaults to 2.0. */
const VALID_BODY = {
  batteryType: "VRLA",
  chargingMethod: "Float",
  numCells: 120,
  capacityC10: 500,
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
  return new NextRequest("https://ebatt.ai/api/v1/calculate/h2-venting", {
    method: "POST",
    body: raw ?? JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function postRequest(req: NextRequest): Promise<Response> {
  const { POST } = await import("@/app/api/v1/calculate/h2-venting/route");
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

describe("POST /api/v1/calculate/h2-venting — anonymous quota (EBATT-478)", () => {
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

  it("case 2: anonymous within allowance → 200, consumeAnonCalcQuota called once with the h2venting scope", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).toHaveBeenCalledTimes(1);
    // The scope literal is the whole point: passing "ieee485" here would make
    // one calculator silently spend the other's allowance (SPEC §4.1).
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "h2venting");
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });

  it("case 3: anonymous past the allowance → 429 rate_limit_exceeded, not 401, and the engine never runs", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postRequest(makeRequest(VALID_BODY));

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("rate_limit_exceeded");
    // The defect this spec fixes was a 401; a regression must not reintroduce it.
    expect(data.error.type).not.toBe("authentication_error");
    // The verdict's `limit` must reach the message, not "undefined".
    expect(data.error.message).toContain("3 calculations");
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
    // Guards the silent-never-engages failure (plan R1): a first-request-denied
    // caller that gets no cookie mints a fresh anon id next time and never binds
    // to a quota row, so the quota is a production no-op while tests stay green.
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

  it("case 7: anonymous, allowed, invalid body → 400 validation_error and the cookie still rides it", async () => {
    // Validation must still run once the anonymous path is open, and the exit
    // must carry the cookie or the row just written is orphaned.
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postRequest(makeRequest({ numCells: 0 }));

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });

  it("case 8: anonymous, denied, malformed body → 429 not 400 (quota precedes parse)", async () => {
    // SPEC §9.3: an exhausted anonId must not be able to spend CPU. If the
    // parse ran first this would be a 400.
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postRequest(makeRequest(null, "{not json"));

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error.type).toBe("rate_limit_exceeded");
  });
});
