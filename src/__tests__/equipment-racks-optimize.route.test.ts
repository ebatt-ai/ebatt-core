/**
 * POST /api/v1/equipment-racks/optimize (EBATT-582 Sprint 5, spec §5 cases 1–11).
 *
 * Harness modelled on src/__tests__/api/spatial-optimize-anon-quota.test.ts: real
 * `NextRequest`, real envelope. Auth, the D1 component lookup and the quota UPSERT
 * are mocked; the RU-slotting engine runs for real against the Sprint 2 fixture.
 * The quota module is spread from the ACTUAL module so case 4 reads the real
 * `ANON_CALC_FREE_USES_BY_SCOPE` table, not a hand-written copy.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { PowerComponentInput } from "@/lib/components/types";
import fixture from "./calculations/fixtures/ru-slotting/components.json";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  );
  return { requestTenant: actual.requestTenant, authenticateRequestAllowAnon: vi.fn() };
});
vi.mock("@/lib/components/queries", () => ({
  getComponentsByIds: vi.fn(),
}));
vi.mock("@/lib/quota/anon-calc-quota", async () => ({
  ...(await vi.importActual<typeof import("@/lib/quota/anon-calc-quota")>(
    "@/lib/quota/anon-calc-quota",
  )),
  consumeAnonCalcQuota: vi.fn(),
}));
// EBATT-688 case 3: a spy that delegates to the real engine, so every existing case still runs it.
vi.mock("@/lib/calculations/server/engine-ru-slotting", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/calculations/server/engine-ru-slotting")>();
  return { ...actual, optimizeRuSlotting: vi.fn(actual.optimizeRuSlotting) };
});

import { POST } from "@/app/api/v1/equipment-racks/optimize/route";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { getComponentsByIds } from "@/lib/components/queries";
import {
  consumeAnonCalcQuota,
  ANON_CALC_FREE_USES_BY_SCOPE,
} from "@/lib/quota/anon-calc-quota";
import { optimizeRuSlotting } from "@/lib/calculations/server/engine-ru-slotting";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockLookup = getComponentsByIds as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockEngine = optimizeRuSlotting as unknown as ReturnType<typeof vi.fn>;

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const ANON_ID = "11111111-2222-4333-8444-555555555555";
const ANON_COOKIE = `ebatt_anon_sid=${ANON_ID}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const URL_ = "https://ebatt.ai/api/v1/equipment-racks/optimize";

const MODULE = "eltek-flatpack2-48-2000-he";
const SHELF = "eltek-flatpack2-shelf-1u-4pos";
const MCCB = "generic-mccb-panel-2u-125a";
const METER = "generic-meter-panel-1u";

function body(kw: number, profileIds: string[] = ["wall-12u-600"]): Record<string, unknown> {
  return {
    profileIds,
    demand: {
      explicit: [{ componentId: MCCB, quantity: 1 }, { componentId: METER, quantity: 1 }],
      derived: { rectificationKw: kw, voltageDc: 48, redundancy: "n+1",
        moduleComponentId: MODULE, subrackComponentId: SHELF },
    },
  };
}
const G1_BODY = body(6);
const G3_BODY = body(80);

function explicitOnly(componentId: string): Record<string, unknown> {
  return { demand: { explicit: [{ componentId, quantity: 1 }] } };
}

function sessionAuth(): unknown {
  return {
    success: true, anon: false, tenant: TENANT,
    context: { authMethod: "session", userId: "user-42", email: "u@e.com", tenantId: "ebatt",
      role: "user", rateLimitTier: "free" },
  };
}

function anonAuth(): unknown {
  return {
    success: true, anon: true, tenant: TENANT, anonCookieToSet: ANON_COOKIE,
    context: { authMethod: "anon", tenantId: "ebatt", anonId: ANON_ID },
  };
}

/** `raw` bypasses JSON.stringify so a case can send a malformed body. */
function post(payload: unknown, raw?: string): Promise<Response> {
  return POST(new NextRequest(URL_, {
    method: "POST",
    body: raw ?? JSON.stringify(payload),
    headers: { "content-type": "application/json" },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: {} } };
  mockAuth.mockResolvedValue(sessionAuth());
  mockLookup.mockImplementation(async (_db: unknown, _t: string, ids: readonly string[]) =>
    ROWS.filter((c) => ids.includes(c.id)));
});

describe("POST /api/v1/equipment-racks/optimize — EBATT-582 Sprint 5", () => {
  it("should return 503 internal_error without calling auth when the DB binding is absent", async () => {
    delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const res = await post(G1_BODY);
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("should propagate an auth hard failure as authentication_error with its status", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "bad key", status: 401 });
    const res = await post(G1_BODY);
    expect(res.status).toBe(401);
    expect((await res.json()).error.type).toBe("authentication_error");
  });

  it("should return three G1 candidates to a session caller without spending quota", async () => {
    const res = await post(G1_BODY);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.candidates).toHaveLength(3);
    expect(res.headers.get("X-Anon-Quota-Limit")).toBeNull();
    expect(mockQuota).not.toHaveBeenCalled();
    expect(mockLookup).toHaveBeenCalledWith(
      expect.anything(), "ebatt", [MODULE, SHELF, MCCB, METER], "tenant_plus_global", "site",
    );
  });

  it("should pass a tenant_only tenant's catalogue scope to the component lookup", async () => {
    mockAuth.mockResolvedValueOnce({
      ...(sessionAuth() as Record<string, unknown>),
      tenant: { ...TENANT, catalogScope: "tenant_only" },
    });
    const res = await post(G1_BODY);
    expect(res.status).toBe(200);
    expect(mockLookup).toHaveBeenCalledWith(
      expect.anything(), "ebatt", [MODULE, SHELF, MCCB, METER], "tenant_only", "site",
    );
  });

  it("should look components up in the request tenant of a Kereru Power API key", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      anon: false,
      tenant: { ...TENANT, id: "kereru", catalogScope: "tenant_only" },
      context: { authMethod: "api_key", userId: "user-42", email: "u@e.com", tenantId: "kereru",
        role: "user", apiKeyId: "ak_test123456ab", rateLimitTier: "free" },
    });
    const res = await post(G1_BODY);
    expect(res.status).toBe(200);
    expect(mockLookup).toHaveBeenCalledWith(
      expect.anything(), "kereru", [MODULE, SHELF, MCCB, METER], "tenant_only", "site",
    );
  });

  it("should refuse a cross-site key with 403 before quota and the component lookup", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "This API key is not valid on this site.",
      status: 403,
    });
    const res = await post(G1_BODY);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(data.error.message).toBe("This API key is not valid on this site.");
    expect(mockQuota).not.toHaveBeenCalled();
    expect(mockLookup).not.toHaveBeenCalled();
  });

  it("should meter an anonymous caller under the equipmentrack scope and set the cookie", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce({ allowed: true, used: 1, remaining: 2, limit: 3 });
    const res = await post(G1_BODY);
    expect(res.status).toBe(200);
    expect(mockQuota).toHaveBeenCalledWith(expect.anything(), ANON_ID, "equipmentrack");
    expect(res.headers.get("set-cookie")).toContain("ebatt_anon_sid=");
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(ANON_CALC_FREE_USES_BY_SCOPE.equipmentrack).toBe(3);
  });

  it("should return 429 with quota headers and skip the lookup when the anon caller is over the limit", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce({ allowed: false, used: 4, remaining: 0, limit: 3 });
    const res = await post(G1_BODY);
    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error.type).toBe("rate_limit_exceeded");
    expect(data.error.message).toContain("(3 runs)");
    expect(res.headers.get("X-Anon-Quota-Limit")).toBe("3");
    expect(res.headers.get("X-Anon-Quota-Remaining")).toBe("0");
    expect(mockLookup).not.toHaveBeenCalled();
  });

  it("should return 400 validation_error for invalid JSON, a zero quantity and an unknown profile", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    mockQuota.mockResolvedValueOnce({ allowed: true, used: 1, remaining: 2, limit: 3 });
    const badJson = await post(null, "{not json");
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.type).toBe("validation_error");
    expect(badJson.headers.get("set-cookie")).toContain(`ebatt_anon_sid=${ANON_ID}`);
    expect(badJson.headers.get("X-Anon-Quota-Remaining")).toBe("2");

    const zeroQty = await post({ demand: { explicit: [{ componentId: "x", quantity: 0 }] } });
    expect(zeroQty.status).toBe(400);
    const zeroData = await zeroQty.json();
    expect(zeroData.error.type).toBe("validation_error");
    expect(Array.isArray(zeroData.error.details.issues)).toBe(true);

    const badProfile = await post({ ...G1_BODY, profileIds: ["no-such-profile"] });
    expect(badProfile.status).toBe(400);
    expect((await badProfile.json()).error.type).toBe("validation_error");
    expect(mockLookup).not.toHaveBeenCalled();
  });

  it("should return 400 unknown_component when the lookup does not return a requested id", async () => {
    mockLookup.mockImplementationOnce(async (_db: unknown, _t: string, ids: readonly string[]) =>
      ROWS.filter((c) => ids.includes(c.id) && c.id !== METER));
    const res = await post(G1_BODY);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(data.error.details.code).toBe("unknown_component");
    expect(data.error.details.componentIds).toEqual([METER]);
  });

  it("should return 400 unknown_component and skip the engine when the site view hides the module", async () => {
    // EBATT-688 case 3: the site owner hid MODULE, so the site view's lookup returns the shelf but
    // not the module. The existing copy and envelope must carry it; the engine must never run.
    mockLookup.mockImplementationOnce(async (_db: unknown, _t: string, ids: readonly string[]) =>
      ROWS.filter((c) => ids.includes(c.id) && c.id !== MODULE));
    const res = await post(G1_BODY);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(data.error.details.code).toBe("unknown_component");
    expect(data.error.details.componentIds).toEqual([MODULE]);
    expect(mockEngine).not.toHaveBeenCalled();
  });

  it("should return 400 for a sub-rack in explicit and for an incomplete explicit row", async () => {
    const wrong = await (await post(explicitOnly(SHELF))).json();
    expect(wrong.error.details.code).toBe("wrong_component_class");
    expect(wrong.error.details.componentIds).toEqual([SHELF]);

    const incompleteRes = await post(explicitOnly("test-bms-no-uheight"));
    expect(incompleteRes.status).toBe(400);
    const incomplete = await incompleteRes.json();
    expect(incomplete.error.details.code).toBe("component_incomplete");
    expect(incomplete.error.details.componentIds).toEqual(["test-bms-no-uheight"]);
  });

  it("should return 200 with no candidates when G3 overflows every wall-rack template", async () => {
    const res = await post(G3_BODY);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.candidates).toEqual([]);
    expect(data.result.stats.pruned.ru_overflow).toBe(3);
  });

  it("should enumerate profiles in house order regardless of the request order", async () => {
    const forward = await (await post(body(6, ["floor-42u-800", "wall-12u-600"]))).json();
    const reversed = await (await post(body(6, ["wall-12u-600", "floor-42u-800"]))).json();
    expect(forward.result.stats.evaluated).toBe(6);
    expect(JSON.stringify(forward.result)).toBe(JSON.stringify(reversed.result));
  });

  it("should return 500 internal_error without a stack when the lookup throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockLookup.mockRejectedValueOnce(new Error("D1 down"));
    const res = await post(G1_BODY);
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error.type).toBe("internal_error");
    expect(JSON.stringify(data)).not.toContain("stack");
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("equipment_rack_optimize_error"));
    errorSpy.mockRestore();
  });
});
