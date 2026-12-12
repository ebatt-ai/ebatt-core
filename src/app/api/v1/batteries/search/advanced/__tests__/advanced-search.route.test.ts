/**
 * Route-level tests for POST /api/v1/batteries/search/advanced (EBATT-261 #310).
 * An under-specified query (no systemVoltage) must return a 200 guidance hint
 * instead of a raw 400 validation_error, and must not invoke the engine.
 * Mocks: authenticateRequest, selectBatteries, CF context. The request tenant
 * comes from the auth mock; the route no longer resolves the Host itself.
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
    tenant: {
      id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
      cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
      fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
      stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
    },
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

// --- Sample engine result (returned only on the ranked path) ---

const sampleSelectionResult = {
  recommendation: null,
  alternatives: [],
  metadata: {
    criteriaUsed: {} as any,
    candidatesEvaluated: 3,
    candidatesFiltered: 1,
    processingTimeMs: 2,
    voltageConfigurationsConsidered: [2],
  },
};

// --- Setup / Teardown ---

beforeEach(() => {
  setupCfContext();
  vi.clearAllMocks();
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
  vi.restoreAllMocks();
});

// ============================================================
// POST /api/v1/batteries/search/advanced
// ============================================================

describe("POST /api/v1/batteries/search/advanced", () => {
  let POST: typeof import("../route").POST;

  beforeEach(async () => {
    const mod = await import("../route");
    POST = mod.POST;
  });

  function makeRequest(body: unknown): NextRequest {
    return new NextRequest(
      "https://ebatt.ai/api/v1/batteries/search/advanced",
      {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  it("returns a 200 guidance hint for a chemistry-only query (no voltage)", async () => {
    authSuccess();

    const response = await POST(makeRequest({ chemistry: "VRLA" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.guidance.needsCriteria).toBe(true);
    expect(body.result.guidance.missing).toContain("systemVoltage");
    expect(body.result.recommendation).toBeNull();
    expect(mockSelectBatteries).not.toHaveBeenCalled();
  });

  it("returns the guidance branch for an empty body (200, not 400)", async () => {
    authSuccess();

    const response = await POST(makeRequest({}));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.guidance.needsCriteria).toBe(true);
    expect(mockSelectBatteries).not.toHaveBeenCalled();
  });

  it("runs the engine for a fully-specified query and omits guidance", async () => {
    authSuccess();
    mockSelectBatteries.mockResolvedValue(sampleSelectionResult as any);

    const response = await POST(
      makeRequest({ systemVoltage: 48, chemistry: "VRLA" }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockSelectBatteries).toHaveBeenCalledTimes(1);
    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({ systemVoltage: 48, chemistry: "VRLA" }),
    );
    expect(body.result.guidance).toBeUndefined();
  });

  it("threads the Kereru Power request tenant's catalogue visibility to selectBatteries", async () => {
    authKereru();
    mockSelectBatteries.mockResolvedValue(sampleSelectionResult as any);

    const response = await POST(
      makeRequest({ systemVoltage: 48, chemistry: "VRLA" }),
    );

    expect(response.status).toBe(200);
    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDb,
      KERERU_VISIBILITY,
      expect.objectContaining({ systemVoltage: 48, chemistry: "VRLA" }),
    );
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });

  it("still returns 400 validation_error for a negative voltage (invalid, not absent)", async () => {
    authSuccess();

    const response = await POST(makeRequest({ systemVoltage: -5 }));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(mockSelectBatteries).not.toHaveBeenCalled();
  });

  it("returns 401 for unauthenticated requests (auth precedes validation)", async () => {
    authFailure();

    const response = await POST(makeRequest({ chemistry: "VRLA" }));
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
  });
});
