/**
 * Route-level tests for POST /api/v1/batteries/select (EBATT-006A).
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
      composite: 85,
      capacityFit: 100,
      dischargeRateAdequacy: 80,
      weightEfficiency: 70,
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
      dischargeTimeMinutes: 60,
      maxResults: 5,
    },
    candidatesEvaluated: 10,
    candidatesFiltered: 5,
    processingTimeMs: 45,
    voltageConfigurationsConsidered: [2.0, 6.0, 12.0],
  },
};

// --- Tests ---

describe("POST /api/v1/batteries/select", () => {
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

  async function postSelect(body: unknown): Promise<Response> {
    const { POST } = await import(
      "@/app/api/v1/batteries/select/route"
    );
    const request = new NextRequest("http://localhost/api/v1/batteries/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request);
  }

  it("returns 401 for unauthenticated requests", async () => {
    authFailure();
    const res = await postSelect({ requiredCapacityAh: 200, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60 });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("authentication_error");
  });

  it("returns 400 for invalid input — missing required fields", async () => {
    authSuccess();
    const res = await postSelect({ systemVoltage: 48 }); // missing requiredCapacityAh, chemistry, dischargeTimeMinutes
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
  });

  it("returns 400 for negative capacity", async () => {
    authSuccess();
    const res = await postSelect({
      requiredCapacityAh: -100,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid chemistry", async () => {
    authSuccess();
    const res = await postSelect({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "InvalidChem",
      dischargeTimeMinutes: 60,
    });
    expect(res.status).toBe(400);
  });

  it("returns 200 with correct envelope shape", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    const res = await postSelect({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result).toBeDefined();
    expect(data.result.recommendation).toBeDefined();
    expect(data.result.alternatives).toBeInstanceOf(Array);
    expect(data.result.metadata).toBeDefined();
    expect(data.metadata.standard).toBe("EBATT-006A");
  });

  it("sets Cache-Control: no-store header", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    const res = await postSelect({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
    });

    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("returns 503 when D1 unavailable", async () => {
    clearCfContext();
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };

    const res = await postSelect({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
    });

    expect(res.status).toBe(503);
  });

  it("returns 400 for non-JSON body", async () => {
    authSuccess();
    const { POST } = await import(
      "@/app/api/v1/batteries/select/route"
    );
    const request = new NextRequest("http://localhost/api/v1/batteries/select", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "not json",
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toBe("Invalid JSON body");
  });

  it("threads resolved tenant id to selectBatteries", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postSelect({
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA",
      dischargeTimeMinutes: 60,
    });

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.any(Object),
    );
  });

  it("threads the Kereru Power tenant's catalogue visibility to selectBatteries", async () => {
    authKereru();
    mockSelectBatteries.mockResolvedValue(sampleResult);

    await postSelect({ requiredCapacityAh: 200, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60 });

    expect(mockSelectBatteries).toHaveBeenCalledWith(mockDb, KERERU_VISIBILITY, expect.any(Object));
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });

  describe("EBATT-526 designLifeRequirement", () => {
    const BASE = { requiredCapacityAh: 200, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60 };
    const HARD = { minimumYears: 20, provenance: "user_confirmed_hard" };

    it("should pass a hard requirement as the fourth argument, never on the input", async () => {
      authSuccess();
      mockSelectBatteries.mockResolvedValue(sampleResult);
      await postSelect({ ...BASE, designLifeRequirement: HARD });
      const call = mockSelectBatteries.mock.calls[0];
      expect(call).toHaveLength(4);
      expect(call[3]).toEqual({ designLifeRequirement: HARD });
      expect(call[2]).not.toHaveProperty("designLifeRequirement");
    });

    it("should make the three-argument call when no requirement is sent", async () => {
      authSuccess();
      mockSelectBatteries.mockResolvedValue(sampleResult);
      await postSelect(BASE);
      expect(mockSelectBatteries.mock.calls[0]).toHaveLength(3);
    });

    it("should return 400 for a model_inferred provenance and not select", async () => {
      authSuccess();
      const res = await postSelect({
        ...BASE,
        designLifeRequirement: { minimumYears: 20, provenance: "model_inferred" },
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      const paths = data.error.details.issues.map((i: { path: string }) => i.path);
      expect(paths).toContain("designLifeRequirement.provenance");
      expect(mockSelectBatteries).not.toHaveBeenCalled();
    });

    it.each([0, 12.5, 51])("should return 400 for minimumYears %s", async (minimumYears) => {
      authSuccess();
      const res = await postSelect({
        ...BASE,
        designLifeRequirement: { minimumYears, provenance: "user_confirmed_soft" },
      });
      expect(res.status).toBe(400);
      expect(mockSelectBatteries).not.toHaveBeenCalled();
    });

    it("should drop a caller-supplied severity (severity is derived, never supplied)", async () => {
      authSuccess();
      mockSelectBatteries.mockResolvedValue(sampleResult);
      await postSelect({
        ...BASE,
        designLifeRequirement: { minimumYears: 20, provenance: "template_seeded", severity: "excluded" },
      });
      const opts = mockSelectBatteries.mock.calls[0][3];
      expect(opts).toEqual({
        designLifeRequirement: { minimumYears: 20, provenance: "template_seeded" },
      });
      expect(opts?.designLifeRequirement).not.toHaveProperty("severity");
    });
  });
});
