/**
 * POST /api/v1/calculate/ieee485 — class-transport wiring (EBATT-454 P23b3).
 * Verifies the route resolves a construction class from a tenant-scoped D1
 * read keyed on `batteryId` and forwards it as the engine's 8th positional
 * arg (engine-ieee485.ts:479). `resolveConstructionClass` is NOT mocked, so
 * these cases also exercise its real `/^ST-/` match and DP-37 degrade path.
 * Harness idiom copied from ieee485-anon-quota.test.ts. Spec cases 7/8 (the
 * inertness guard's two legs) live in ieee485-class-envelope-inertness-guard.test.ts.
 */
import { visibilityOf } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({ calculateIEEE485BatterySize: vi.fn() }));
vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequestAllowAnon: vi.fn() }));
vi.mock("@/lib/quota/anon-calc-quota", () => ({
  consumeAnonCalcQuota: vi.fn(),
  ANON_CALC_FREE_USES: 3, // interpolated into the 429 message
}));
vi.mock("@/lib/batteries/queries", () => ({ getBatteryById: vi.fn() }));
// EBATT-977: the route reads the stored current map for a visible lithium
// battery. No case here stores one, so resolve an empty map without D1.
vi.mock("@/lib/batteries/current-map-read", () => ({ getBatteryCurrentMap: vi.fn(async () => []) }));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { getBatteryById } from "@/lib/batteries/queries";
import { resolveTenantById } from "@/lib/api/tenant";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockGetBatteryById = getBatteryById as ReturnType<typeof vi.fn>;
const mockEngine = calculateIEEE485BatterySize as ReturnType<typeof vi.fn>;

const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };
const ENGINE_RESULT = { requiredCellCapacity: 100, warnings: [] };
const LOAD_STEP = { id: 1, type: "dc", power: 500, current: (500 * 1000) / 48, startTime: 0, endTime: 60, duration: 60, powerFactor: 1, inverterEfficiency: 0.92, description: "Test load" };
const VALID_BODY = { loads: [LOAD_STEP], batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: 48 };

let dbStub: { prepare: ReturnType<typeof vi.fn> };

function sessionAuth(tenantId = "ebatt"): unknown {
  return {
    success: true,
    anon: false,
    context: { authMethod: "session", userId: "user-42", email: "u@e.com", tenantId, role: "user", rateLimitTier: "free" },
    tenant: TENANT,
  };
}

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/calculate/ieee485", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function postRequest(req: NextRequest): Promise<Response> {
  const { POST } = await import("@/app/api/v1/calculate/ieee485/route");
  return POST(req);
}

interface CalcResponseBody { success: boolean; result?: unknown; error?: { type: string } }

/** Fires a request with a mocked `getBatteryById` miss (null) for the given id. */
async function postWithMiss(batteryId: number): Promise<{ status: number; data: CalcResponseBody }> {
  mockAuth.mockResolvedValueOnce(sessionAuth());
  mockGetBatteryById.mockResolvedValueOnce(null);
  const res = await postRequest(makeRequest({ ...VALID_BODY, batteryId }));
  return { status: res.status, data: (await res.json()) as CalcResponseBody };
}

beforeEach(() => {
  vi.clearAllMocks();
  dbStub = { prepare: vi.fn() };
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: dbStub } };
  mockEngine.mockReturnValue(ENGINE_RESULT);
});

describe("POST /api/v1/calculate/ieee485 — class transport (EBATT-454 P23b3)", () => {
  it("case 1: no batteryId → getBatteryById skipped; engine's 8th arg 'unknown'; first seven args unchanged", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    const res = await postRequest(makeRequest(VALID_BODY));
    expect(res.status).toBe(200);
    expect(mockGetBatteryById).not.toHaveBeenCalled();
    const args = mockEngine.mock.calls[0];
    expect(args[0]).toEqual(VALID_BODY.loads);
    expect(args[1]).toBe(VALID_BODY.batteryType);
    expect(args[2]).toBe(VALID_BODY.temperature);
    expect(args[3]).toBe(VALID_BODY.designMargin);
    expect(args[4]).toBe(VALID_BODY.systemVoltage);
    expect(args[5]).toBeUndefined();
    expect(args[6]).toEqual({
      endOfDischargeVoltage: undefined,
      equalizeVoltage: undefined,
      minOperatingVoltage: undefined,
      maxChargeVoltage: undefined,
      cableVoltageDrop: 0,
    });
    expect(args[7]).toBe("unknown");
  });

  it("case 2: batteryId naming an ST- model → engine's 8th arg 'ST'", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    mockGetBatteryById.mockResolvedValueOnce({ battery: { model_name: "ST-454-PROBE" }, discharge_rates: {} });
    const res = await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540001 }));
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][7]).toBe("ST");
  });

  it("case 3: uncatalogued family → engine's 8th arg 'unknown', HTTP 200 not 500", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    mockGetBatteryById.mockResolvedValueOnce({ battery: { model_name: "ZZZ-454-UNCATALOGUED" }, discharge_rates: {} });
    const res = await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540002 }));
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][7]).toBe("unknown");
  });

  it("case 4: batteryId belonging to another tenant → miss, 8th arg 'unknown', no existence leak", async () => {
    const { status, data } = await postWithMiss(4540003);
    expect(status).toBe(200);
    expect(mockEngine.mock.calls[0][7]).toBe("unknown");
    expect(data.result).toEqual(ENGINE_RESULT);
    const body = JSON.stringify(data).toLowerCase();
    expect(body).not.toContain("4540003");
    expect(body).not.toContain("not found");
    expect(body).not.toContain("forbidden");
  });

  it("case 5: non-existent id → miss, HTTP 200, body identical to case 4's (no-existence-leak parity)", async () => {
    const a = await postWithMiss(4540003);
    const b = await postWithMiss(4540004);
    expect(b.status).toBe(a.status);
    expect(b.data.success).toBe(a.data.success);
    expect(b.data.result).toEqual(a.data.result);
  });

  it("case 6: tenant scoping — getBatteryById called with the auth context's tenantId, never the body; threaded not hardcoded", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth("ebatt"));
    mockGetBatteryById.mockResolvedValueOnce(null);
    await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540001 }));
    expect(mockGetBatteryById).toHaveBeenCalledWith(dbStub, visibilityOf("ebatt"), 4540001);

    mockAuth.mockResolvedValueOnce(sessionAuth("acme-corp"));
    vi.mocked(resolveTenantById).mockResolvedValueOnce({ id: "acme-corp", catalogScope: "tenant_only" } as never);
    mockGetBatteryById.mockResolvedValueOnce(null);
    await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540005 }));
    expect(mockGetBatteryById).toHaveBeenCalledWith(dbStub, visibilityOf("acme-corp", "tenant_only"), 4540005);
  });

  it("EBATT-BUGFIX-1531: a kereru session reads with the tenant's catalog_scope (tenant_plus_global)", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth("kereru"));
    mockGetBatteryById.mockResolvedValueOnce(null);
    await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540001 }));
    expect(resolveTenantById).toHaveBeenCalledWith("kereru", expect.objectContaining({ DB: dbStub }));
    expect(mockGetBatteryById).toHaveBeenCalledWith(
      dbStub, { tenantId: "kereru", scope: "tenant_plus_global" }, 4540001,
    );
  });

  it("EBATT-BUGFIX-1531: a calculation without a batteryId does not resolve the tenant", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth("kereru"));
    vi.mocked(resolveTenantById).mockClear();
    await postRequest(makeRequest({ ...VALID_BODY }));
    expect(resolveTenantById).not.toHaveBeenCalled();
    expect(mockGetBatteryById).not.toHaveBeenCalled();
  });

  it("case 7: a D1 rejection is not swallowed — reaches the route's outer catch as a 500", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    mockGetBatteryById.mockRejectedValueOnce(new Error("D1 outage"));
    const res = await postRequest(makeRequest({ ...VALID_BODY, batteryId: 4540001 }));
    const data = (await res.json()) as { error: { type: string } };
    expect(res.status).toBe(500);
    expect(data.error.type).toBe("internal_error");
    expect(mockEngine).not.toHaveBeenCalled();
  });
});

/**
 * POST /api/v1/calculate/ieee485 — datasheet-curve transport (EBATT-455 P23c
 * Sprint 3). Verifies the route derives a `DatasheetCurve` from the
 * `discharge_rates` `getBatteryById` already returns and forwards it as the
 * engine's 10th positional arg (engine-ieee485.ts:645). `deriveDatasheetCurve`
 * is NOT mocked, so these cases exercise the real four-gate derivation
 * against hand-written row maps. The engine itself IS mocked (module scope,
 * above), so `DATASHEET_KT_NOTE` response-body assertions are not
 * constructible here — see plan §1.2 (C3-2); note emission is pinned by
 * Sprint 2's unit suite against the real engine, and note appearance on a
 * live response is §8.A RA-1 against a real preview.
 */
describe("POST /api/v1/calculate/ieee485 — datasheet curve transport (EBATT-455 P23c Sprint 3)", () => {
  // delivered Ah = amps * t / 60 -> 90, 100, 110, 120: strictly rising, 4
  // points, spread far above the 1% tolerance -> provenance "measured".
  const MEASURED_RATES = {
    "1.85": { "90": 60, "120": 50, "240": 27.5, "480": 15 },
  };
  // delivered Ah = 120 at every duration -> spread 0 -> provenance "derived"
  // -> gate 3 ("series-not-measured") refuses.
  const SYNTHETIC_RATES = {
    "1.85": { "90": 80, "120": 60, "240": 30, "480": 15 },
  };
  // The measured rows filed under a DIFFERENT EODV group than the request
  // will ask for — proves gate 2's exact-group match, not a neighbour fallback.
  const OFF_GROUP_RATES = { "1.75": { "90": 60, "120": 50, "240": 27.5, "480": 15 } };

  async function postWithBattery(
    batteryId: number,
    discharge_rates: Record<string, Record<string, number>>,
    body: Record<string, unknown> = {},
    model_name = "ZZZ-455-NEUTRAL",
    nominal_capacity_ah?: number,
  ): Promise<Response> {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    mockGetBatteryById.mockResolvedValueOnce({
      battery: { model_name, nominal_capacity_ah },
      discharge_rates,
    });
    return postRequest(makeRequest({ ...VALID_BODY, batteryId, ...body }));
  }

  it("S3-1: no batteryId -> getBatteryById skipped; args[9] undefined; args[7] still 'unknown'; HTTP 200", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    const res = await postRequest(makeRequest(VALID_BODY));
    expect(res.status).toBe(200);
    expect(mockGetBatteryById).not.toHaveBeenCalled();
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
    expect(mockEngine.mock.calls[0][7]).toBe("unknown");
  });

  it("S3-2: measured fixture, explicit endOfDischargeVoltage 1.85 -> curve derived and forwarded", async () => {
    const res = await postWithBattery(4550001, MEASURED_RATES, { endOfDischargeVoltage: 1.85 });
    expect(res.status).toBe(200);
    const curve = mockEngine.mock.calls[0][9];
    expect(curve).toBeDefined();
    expect(curve.endVoltageVpc).toBe(1.85);
    expect(curve.anchorMinutes).toBe(480);
    expect(curve.pointCount).toBe(4);
    expect(curve.measuredRange).toEqual({ minMinutes: 90, maxMinutes: 480 });
    expect(curve.fractions[480]).toBe(1);
    expect(curve.fractions[120]).toBeCloseTo(0.8333, 4);
  });

  it("S3-3: measured fixture, request omits endOfDischargeVoltage -> chemistry default 1.85 applied", async () => {
    const res = await postWithBattery(4550002, MEASURED_RATES);
    expect(res.status).toBe(200);
    const curve = mockEngine.mock.calls[0][9];
    expect(curve).toBeDefined();
    expect(curve.endVoltageVpc).toBe(1.85);
  });

  it("S3-4: effective-EODV falsifier — off-group fixture (1.75 only), request omits EODV -> no curve", async () => {
    const res = await postWithBattery(4550003, OFF_GROUP_RATES);
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
  });

  it("S3-5: effective-EODV falsifier, other direction — measured (1.85) fixture, request sends 1.75 -> no neighbouring-group fallback", async () => {
    const res = await postWithBattery(4550004, MEASURED_RATES, { endOfDischargeVoltage: 1.75 });
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
  });

  it("S3-6: synthetic C/t fixture -> HTTP 200, success true, engine called, no curve (refusal never 4xx's)", async () => {
    const res = await postWithBattery(4550005, SYNTHETIC_RATES);
    expect(res.status).toBe(200);
    const data = (await res.json()) as CalcResponseBody;
    expect(data.success).toBe(true);
    expect(mockEngine).toHaveBeenCalled();
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
  });

  it("S3-7: tenant miss -> HTTP 200, args[9] undefined, args[7] 'unknown', no existence signal", async () => {
    const { status, data } = await postWithMiss(4550006);
    expect(status).toBe(200);
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
    expect(mockEngine.mock.calls[0][7]).toBe("unknown");
    const body = JSON.stringify(data).toLowerCase();
    expect(body).not.toContain("not found");
    expect(body).not.toContain("forbidden");
    expect(body).not.toContain("4550006");
  });

  it("S3-8: client cannot supply a curve — extra datasheetCurve/dischargeRates/constructionClass keys, no batteryId -> ignored", async () => {
    mockAuth.mockResolvedValueOnce(sessionAuth());
    const res = await postRequest(
      makeRequest({
        ...VALID_BODY,
        datasheetCurve: { endVoltageVpc: 1.85, anchorMinutes: 480, fractions: { 480: 1 }, measuredRange: { minMinutes: 480, maxMinutes: 480 }, pointCount: 1 },
        dischargeRates: MEASURED_RATES,
        constructionClass: "ST",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
    expect(mockEngine.mock.calls[0][7]).toBe("unknown");
  });

  it("S3-9: batteryType 'lithium' with the measured fixture -> gate 1 refuses at the route boundary", async () => {
    const res = await postWithBattery(4550007, MEASURED_RATES, { batteryType: "lithium" });
    expect(res.status).toBe(200);
    expect(mockEngine.mock.calls[0][9]).toBeUndefined();
  });

  it("EBATT-946 S3-10: nicad forwards the printed C5 rated capacity to the C.1 curve", async () => {
    const res = await postWithBattery(
      9460001,
      { "1.0": { "60": 7.69, "300": 2.06, "480": 1.32 } },
      { batteryType: "nicad" },
      "EBL10",
      10,
    );
    expect(res.status).toBe(200);
    const curve = mockEngine.mock.calls[0][9];
    expect(curve).toBeDefined();
    expect(curve.anchorMinutes).toBe(300);
    expect(curve.endVoltageVpc).toBe(1);
    expect(curve.fractions[300]).toBeCloseTo((2.06 * 5) / 10, 10);
  });
});
