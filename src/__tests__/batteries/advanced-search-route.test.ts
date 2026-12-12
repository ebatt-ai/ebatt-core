/**
 * Route-level tests for POST /api/v1/batteries/search/advanced (EBATT-006C).
 * Mocks: authenticateRequest, selectBatteries, CF context.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ---

vi.mock("@/lib/api/auth-middleware", async () => ({
  requestTenant: (await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  )).requestTenant,
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
}));

// Real tenantCatalogScope: the routes derive the battery visibility from the resolved tenant (EBATT-BUGFIX-1531).
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: vi.fn(),
}));

vi.mock("@/lib/api/response", async () => {
  const actual = await vi.importActual("@/lib/api/response");
  return actual;
});

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { selectBatteries } from "@/lib/batteries/selection-engine";
import { resolveTenant } from "@/lib/api/tenant";

const mockAuth = vi.mocked(authenticateRequest);
const mockSelectBatteries = vi.mocked(selectBatteries);
const mockResolveTenant = vi.mocked(resolveTenant);
/** No catalogScope on the mocked tenant → DEFAULT_CATALOG_SCOPE (EBATT-BUGFIX-1531). */
const EBATT_VISIBILITY = { tenantId: "ebatt", scope: "tenant_plus_global" } as const;
/** A tenant_plus_global tenant (Kereru Power) that owns no battery rows. */
const KERERU_TENANT = { id: "kereru", catalogScope: "tenant_plus_global" } as Awaited<ReturnType<typeof resolveTenant>>;
const KERERU_VISIBILITY = { tenantId: "kereru", scope: "tenant_plus_global" } as const;

// --- CF context mock ---

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

// --- Auth helpers ---

function authSuccess(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "ebatt",
      rateLimitTier: "free",
      role: "user",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
  });
}

function authKereru(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "kereru",
      rateLimitTier: "free",
      role: "user",
    },
    tenant: KERERU_TENANT,
  });
}

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status: 401,
  });
}

// --- Sample selection result ---

const sampleResult = {
  recommendation: {
    battery: {
      id: 1,
      manufacturer: "EverExceed",
      model_name: "EV2-200",
      product_range: "EV Series",
      chemistry: "VRLA" as const,
      nominal_voltage: 2.0,
      cell_count: 1,
      nominal_capacity_ah: 200,
      weight_kg: 15,
      dimensions: { length_mm: 200, width_mm: 150, height_mm: 300 },
      design_life_years: 12,
    },
    score: {
      composite: 82,
      capacityFit: 95,
      dischargeRateAdequacy: 75,
      weightEfficiency: 60,
    },
    configuration: {
      cellsInSeries: 24,
      stringsInParallel: 1,
      totalUnits: 24,
      totalWeightKg: 360,
      providedCapacityAh: 200,
      capacityMarginPercent: 0,
    },
    reasoning: ["Single string configuration."],
  },
  alternatives: [],
  // EBATT-423: `excluded` is a required field on SelectionResult.
  excluded: [],
  metadata: {
    criteriaUsed: {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA" as const,
      dischargeTimeMinutes: 480,
      maxResults: 5,
    },
    candidatesEvaluated: 15,
    candidatesFiltered: 8,
    processingTimeMs: 32,
    voltageConfigurationsConsidered: [2.0, 6.0, 12.0],
  },
};

// --- Tests ---

describe("POST /api/v1/batteries/search/advanced", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupCfContext();
    mockResolveTenant.mockResolvedValue({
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
    });
  });

  afterEach(() => {
    clearCfContext();
  });

  async function postAdvanced(body: unknown): Promise<Response> {
    const { POST } = await import(
      "@/app/api/v1/batteries/search/advanced/route"
    );
    const request = new NextRequest("http://localhost/api/v1/batteries/search/advanced", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request);
  }

  it("returns 401 for unauthenticated requests", async () => {
    authFailure();
    const res = await postAdvanced({ systemVoltage: 48 });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("authentication_error");
  });

  it("returns 200 guidance for missing systemVoltage (EBATT-261)", async () => {
    authSuccess();
    const res = await postAdvanced({});
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.guidance.needsCriteria).toBe(true);
    expect(data.result.guidance.missing).toContain("systemVoltage");
  });

  it("returns 400 for negative systemVoltage", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: -48 });
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid chemistry", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: 48, chemistry: "Invalid" });
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid applicationType", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: 48, applicationType: "nuclear" });
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid criticality", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: 48, criticality: "ultra" });
    expect(res.status).toBe(400);
  });

  it("returns 400 for temperature out of range", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: 48, temperatureMin: -50 });
    expect(res.status).toBe(400);
  });

  it("returns 200 with correct envelope shape for minimal input", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    const res = await postAdvanced({ systemVoltage: 48 });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result).toBeDefined();
    expect(data.result.recommendation).toBeDefined();
    expect(data.result.alternatives).toBeInstanceOf(Array);
    expect(data.result.metadata).toBeDefined();
    expect(data.metadata.standard).toBe("EBATT-006C");
  });

  it("passes application context to selectBatteries", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postAdvanced({
      systemVoltage: 125,
      chemistry: "LiFePO4",
      applicationType: "substation",
      criticality: "critical",
      temperatureMin: -20,
      temperatureMax: 45,
      minCapacityAh: 200,
      peakCurrentA: 50,
      dischargeTimeMinutes: 240,
    });

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({
        systemVoltage: 125,
        chemistry: "LiFePO4",
        applicationType: "substation",
        criticality: "critical",
        temperatureMin: -20,
        temperatureMax: 45,
        requiredCapacityAh: 200,
        peakCurrentA: 50,
        dischargeTimeMinutes: 240,
      }),
    );
  });

  it("defaults chemistry to VRLA and capacity to 100 when omitted", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postAdvanced({ systemVoltage: 48 });

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({
        chemistry: "VRLA",
        requiredCapacityAh: 100,
        dischargeTimeMinutes: 480,
      }),
    );
  });

  it("sets Cache-Control: no-store header", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    const res = await postAdvanced({ systemVoltage: 48 });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("returns 503 when D1 unavailable", async () => {
    clearCfContext();
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };

    const res = await postAdvanced({ systemVoltage: 48 });
    expect(res.status).toBe(503);
  });

  it("returns 400 for non-JSON body", async () => {
    authSuccess();
    const { POST } = await import(
      "@/app/api/v1/batteries/search/advanced/route"
    );
    const request = new NextRequest("http://localhost/api/v1/batteries/search/advanced", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "not json",
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toBe("Invalid JSON body");
  });

  it("limits maxResults to 10", async () => {
    authSuccess();
    const res = await postAdvanced({ systemVoltage: 48, maxResults: 50 });
    expect(res.status).toBe(400);
  });

  it("threads resolved tenant id to selectBatteries", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postAdvanced({ systemVoltage: 48 });

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.any(Object),
    );
  });

  it("threads the Kereru Power tenant's catalogue visibility to selectBatteries", async () => {
    authKereru();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postAdvanced({ systemVoltage: 48 });

    expect(mockSelectBatteries).toHaveBeenCalledWith(mockDb, KERERU_VISIBILITY, expect.any(Object));
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });

  describe("EBATT-526 designLifeRequirement", () => {
    const HARD = { minimumYears: 20, provenance: "user_confirmed_hard" };

    it("should pass a hard requirement as the fourth argument, never on the input", async () => {
      authSuccess();
      mockSelectBatteries.mockResolvedValue(sampleResult);
      await postAdvanced({ systemVoltage: 48, designLifeRequirement: HARD });
      const call = mockSelectBatteries.mock.calls[0];
      expect(call).toHaveLength(4);
      expect(call[3]).toEqual({ designLifeRequirement: HARD });
      expect(call[2]).not.toHaveProperty("designLifeRequirement");
    });

    it("should make the three-argument call when no requirement is sent", async () => {
      authSuccess();
      mockSelectBatteries.mockResolvedValue(sampleResult);
      await postAdvanced({ systemVoltage: 48 });
      expect(mockSelectBatteries.mock.calls[0]).toHaveLength(3);
    });

    it("should return 400 for a model_inferred provenance and not select", async () => {
      authSuccess();
      const res = await postAdvanced({
        systemVoltage: 48,
        designLifeRequirement: { minimumYears: 20, provenance: "model_inferred" },
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      const paths = data.error.details.issues.map((i: { path: string }) => i.path);
      expect(paths).toContain("designLifeRequirement.provenance");
      expect(mockSelectBatteries).not.toHaveBeenCalled();
    });

    it("should return the guidance payload without selecting when systemVoltage is missing", async () => {
      authSuccess();
      const res = await postAdvanced({ designLifeRequirement: HARD });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.result.guidance.needsCriteria).toBe(true);
      expect(mockSelectBatteries).not.toHaveBeenCalled();
    });
  });
});
