/**
 * POST /api/v1/spatial/optimize and POST /api/v1/racks/optimize — anonymous
 * access + the durable free-use quota (EBATT-386 Sprint 2).
 *
 * Modelled on src/__tests__/api/ieee485-anon-quota.test.ts: real `next/server`,
 * real `NextRequest`, `await res.json()` on the real envelope. The engines and
 * the D1 catalogue read are mocked so these cases exercise the auth/quota
 * wiring and nothing else.
 *
 * BOTH routes live in ONE file on purpose. Case 11 is the spec's headline
 * acceptance — a rack-mode "Generate Layout" click issues racks/optimize then
 * spatial/optimize and must spend exactly ONE unit — and it can only be
 * expressed behaviourally with both route modules sharing one mock registry.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// engine-rack-config is server-only and imports "server-only".
vi.mock("server-only", () => ({}));
vi.mock("@/lib/spatial/layout-optimizer", () => ({
  optimizeLayout: vi.fn(),
}));
vi.mock("@/lib/calculations/server/engine-rack-config", () => ({
  optimizeRackConfigurations: vi.fn(),
}));
vi.mock("@/lib/cabinets/queries", () => ({
  listCabinets: vi.fn(),
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
  // Re-exported to keep the mock's shape matching the real module. Neither
  // route reads them — spatial/optimize's 429 copy interpolates the VERDICT's
  // `limit` (ADDENDUM 1 CORRECTION B constraint 2), which case 4 pins.
  ANON_CALC_FREE_USES: 3,
  ANON_CALC_FREE_USES_BY_SCOPE: { ieee485: 3, spatial: 3 },
}));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeRackConfigurations } from "@/lib/calculations/server/engine-rack-config";
import { listCabinets } from "@/lib/cabinets/queries";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockSpatialEngine = optimizeLayout as ReturnType<typeof vi.fn>;
const mockRackEngine = optimizeRackConfigurations as ReturnType<typeof vi.fn>;
const mockListCabinets = listCabinets as ReturnType<typeof vi.fn>;

const ANON_ID = "11111111-2222-4333-8444-555555555555";
const ANON_COOKIE = `ebatt_anon_sid=${ANON_ID}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

/** Both routes only null-check nothing and hand the engine result to
 *  apiSuccess, so any stable object works. */
const SPATIAL_RESULT = { candidates: [], bestCandidate: null };
const RACK_RESULT = { candidates: [], stats: { pruned: 0 } };

/** Satisfies optimizationInputSchema (src/lib/spatial/schemas.ts:62-84). */
const VALID_SPATIAL_BODY = {
  room: { length: 8, width: 6, height: 3, doors: [], obstacles: [] },
  batteryWidth: 0.6,
  batteryDepth: 0.8,
  batteryHeight: 2,
  batteryCount: 12,
  systemVoltage: 48,
};

/** Satisfies rackOptimizeInputSchema
 *  (src/lib/calculations/shared/rack-config-schemas.ts:40-65). */
const VALID_RACK_BODY = {
  battery: { widthMm: 400, depthMm: 300, heightMm: 250, weightKg: 60, count: 24 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 48,
};

let dbStub: { prepare: ReturnType<typeof vi.fn> };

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

function apiKeyAuth(): unknown {
  return {
    success: true,
    anon: false,
    context: {
      authMethod: "api_key",
      userId: "user-42",
      email: "u@e.com",
      tenantId: "ebatt",
      role: "user",
      apiKeyId: "key-1",
      rateLimitTier: "pro",
    },
    tenant: TENANT,
  };
}

function verdict(
  allowed: boolean,
  used: number,
  remaining: number,
  limit = 3,
): unknown {
  return { allowed, used, remaining, limit };
}

/** `raw` bypasses JSON.stringify so a case can send a malformed body. */
function makeRequest(url: string, body: unknown, raw?: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: raw ?? JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function postSpatial(body: unknown, raw?: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/spatial/optimize/route");
  return POST(
    makeRequest("https://ebatt.ai/api/v1/spatial/optimize", body, raw),
  );
}

async function postRacks(body: unknown, raw?: string): Promise<Response> {
  const { POST } = await import("@/app/api/v1/racks/optimize/route");
  return POST(makeRequest("https://ebatt.ai/api/v1/racks/optimize", body, raw));
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: dbStub },
  };
  mockSpatialEngine.mockReturnValue(SPATIAL_RESULT);
  mockRackEngine.mockReturnValue(RACK_RESULT);
  mockListCabinets.mockResolvedValue([]);
});

describe("POST /api/v1/spatial/optimize — anonymous quota (EBATT-386)", () => {
  it("case 1: session caller → 200, quota never consumed, no quota headers", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());

    const res = await postSpatial(VALID_SPATIAL_BODY);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("case 2: API-key caller → 200, quota never consumed", async () => {
    mockAuth.mockResolvedValueOnce(apiKeyAuth());

    const res = await postSpatial(VALID_SPATIAL_BODY);

    expect(res.status).toBe(200);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
  });

  it("case 3: anonymous within allowance → 200, quota consumed once with scope 'spatial'", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postSpatial(VALID_SPATIAL_BODY);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).toHaveBeenCalledTimes(1);
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "spatial");
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });

  it("case 4: anonymous past the allowance → 429 rate_limit_exceeded quoting the VERDICT's limit", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    // limit 5, not the module constant 3 — if the route interpolated
    // ANON_CALC_FREE_USES the message would read "3 layouts" and this fails.
    mockQuota.mockResolvedValueOnce(verdict(false, 6, 0, 5));

    const res = await postSpatial(VALID_SPATIAL_BODY);

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("rate_limit_exceeded");
    expect(data.error.message).toContain("5 layouts");
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("5");
    // The engine must never run for a denied caller.
    expect(mockSpatialEngine).not.toHaveBeenCalled();
  });

  it("case 5: freshly minted anon id → Set-Cookie on the 200 and on the 429", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));
    const ok = await postSpatial(VALID_SPATIAL_BODY);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);

    // A first-request-denied caller that gets no cookie never binds to a row.
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));
    const denied = await postSpatial(VALID_SPATIAL_BODY);
    expect(denied.status).toBe(429);
    expect(denied.headers.get("set-cookie")).toContain(
      `ebatt_anon_sid=${ANON_ID}`,
    );
  });

  it("case 6: anonymous, allowed, malformed JSON → 400 still carrying cookie + quota headers", async () => {
    // Without the wrapper on the validation exits this caller's next request
    // mints a fresh anon id and orphans the row just written.
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const res = await postSpatial(null, "{not json");

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });

  it("case 7: anonymous, allowed, Zod-invalid body → 400 with the same headers", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));
    mockQuota.mockResolvedValueOnce(verdict(true, 2, 1));

    const res = await postSpatial({ room: { length: -1 } });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("1");
    expect(mockSpatialEngine).not.toHaveBeenCalled();
  });

  it("case 8: anonymous, denied, malformed body → 429 not 400 (quota precedes parse)", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce(verdict(false, 4, 0));

    const res = await postSpatial(null, "{not json");

    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error.type).toBe("rate_limit_exceeded");
  });

  it("case 9: auth hard failure (403) propagates unchanged and never consumes quota", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Session authentication is only available from ebatt.ai.",
      status: 403,
    });

    const res = await postSpatial(VALID_SPATIAL_BODY);

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockQuota).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/racks/optimize — anon-allowed but anon-FREE (EBATT-386)", () => {
  it("case 10: anonymous caller → 200 with Set-Cookie, no quota call, no quota headers", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE }));

    const res = await postRacks(VALID_RACK_BODY);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    // Emitting quota headers here would claim a metering that did not happen.
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBeNull();
  });

  // EBATT-386 Sprint 4 (Phase 3): cases 1 and 2 pin the signed-in and API-key
  // cells for spatial/optimize, but racks/optimize had only the anonymous cell.
  // Its "unmetered" property was therefore only ever asserted for the one caller
  // class where a regression is hardest to introduce. These two close that.
  // Case numbers are append-only labels, not positions — case 11 is the
  // cross-route click sequence in the describe below.
  it("case 12: session caller → 200, quota never consumed, no quota headers, no cookie", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());

    const res = await postRacks(VALID_RACK_BODY);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("case 13: API-key caller → 200, quota never consumed, no quota headers", async () => {
    mockAuth.mockResolvedValueOnce(apiKeyAuth());

    const res = await postRacks(VALID_RACK_BODY);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(mockQuota).not.toHaveBeenCalled();
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBeNull();
  });
});

describe("rack-mode Generate Layout spends exactly one unit (EBATT-386 §Sprint 2)", () => {
  it("case 11: racks/optimize then spatial/optimize as one anonymous click → quota consumed ONCE, with 'spatial'", async () => {
    // useLayoutGeneration.runRackGenerate POSTs racks/optimize and then AWAITS
    // runRackPlacement, which POSTs spatial/optimize. Charging both routes
    // would bill this single click twice and halve anonymous rack users'
    // allowance — a defect that surfaces only as "rack users get fewer goes".
    mockAuth.mockResolvedValueOnce(anonAuth({ cookie: ANON_COOKIE })); // racks: mints
    mockAuth.mockResolvedValueOnce(anonAuth()); // spatial: cookie replayed
    mockQuota.mockResolvedValueOnce(verdict(true, 1, 2));

    const rackRes = await postRacks(VALID_RACK_BODY);
    const spatialRes = await postSpatial(VALID_SPATIAL_BODY);

    expect(rackRes.status).toBe(200);
    expect(spatialRes.status).toBe(200);
    expect(mockQuota).toHaveBeenCalledTimes(1);
    expect(mockQuota).toHaveBeenCalledWith(dbStub, ANON_ID, "spatial");
    expect(spatialRes.headers.get("X-Anon-Quota-Remaining")).toBe("2");
  });
});
