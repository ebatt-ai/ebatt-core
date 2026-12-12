/**
 * Route-level tests for /api/v1/batteries/* endpoints (EBATT-022 Sprint 2).
 * Mocks: authenticateRequest, battery query functions, CF context.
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

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  searchBatteries: vi.fn(),
}));

// EBATT-940: the detail route reads the module tables beside the battery; mock the reader so every
// existing detail test keeps its payload plus an empty `module_tables` array.
vi.mock("@/lib/batteries/module-tables", () => ({
  getBatteryModuleTables: vi.fn(),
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
import { getBatteries, getBatteryById, searchBatteries } from "@/lib/batteries/queries";
import { getBatteryModuleTables } from "@/lib/batteries/module-tables";
import { resolveTenant } from "@/lib/api/tenant";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetBatteries = vi.mocked(getBatteries);
const mockGetBatteryById = vi.mocked(getBatteryById);
const mockSearchBatteries = vi.mocked(searchBatteries);
const mockGetBatteryModuleTables = vi.mocked(getBatteryModuleTables);
const mockResolveTenant = vi.mocked(resolveTenant);
/** No catalogScope on the mocked tenant → DEFAULT_CATALOG_SCOPE (EBATT-BUGFIX-1531). */
const EBATT_VISIBILITY = { tenantId: "ebatt", scope: "tenant_plus_global" } as const;
/** A tenant_plus_global tenant (Kereru Power) that owns no battery rows. */
const KERERU_TENANT = { id: "kereru", catalogScope: "tenant_plus_global" } as Awaited<ReturnType<typeof resolveTenant>>;
const KERERU_VISIBILITY = { tenantId: "kereru", scope: "tenant_plus_global" } as const;

// --- CF context mock ---

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

/** D1 statement stub; the detail route reads the registry id through getProductIdForSpec (EBATT-687). */
function d1Statement(first: unknown) {
  return {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(first),
    all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    run: vi.fn().mockResolvedValue({ success: true, meta: {} }),
  };
}

/** SQL-aware prepare: the product registry lookup resolves `productId`, every other read is empty. */
function mockProductRegistry(productId: string | null = "prd_bat_1"): void {
  mockDb.prepare.mockImplementation((sql: string) =>
    sql.includes("FROM products WHERE spec_table")
      ? d1Statement(productId ? { id: productId } : null)
      : d1Statement(null),
  );
}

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

// --- Sample data ---

const sampleBattery = {
  id: 1,
  manufacturer: "EverExceed",
  model_name: "SR100-2",
  product_range: "EE Standard",
  chemistry: "VRLA" as const,
  nominal_voltage: 2,
  cell_count: 1,
  nominal_capacity_ah: 100,
  weight_kg: 8.5,
  dimensions: { length_mm: 171, width_mm: 111, height_mm: 330 },
  design_life_years: 20,
};

const samplePagination = { page: 1, limit: 50, total: 1, total_pages: 1 };

/** EBATT-940: the 19-key lithium block; a stored module carries every key, absent cells as null. */
const sampleLithiumModule = {
  cells_in_series: 16,
  module_low_voltage_disconnect_v: 43.2,
  charge_voltage_v: 58.4,
  bms_discharge_cutoff_a: 100,
  short_time_peak_w: 4800,
  short_time_peak_w_seconds: 10,
  short_time_peak_a: 230,
  short_time_peak_a_seconds: 10,
  charge_current_limit_a: 80,
  charge_temp_min_c: 0,
  charge_temp_max_c: 45,
  discharge_temp_min_c: -10,
  discharge_temp_max_c: 55,
  cycle_life_cycles: 6000,
  cycle_life_rate_c: 0.5,
  cycle_life_temp_c: 25,
  cycle_life_depth_pct: 80,
  cycle_life_end_soh_pct: 80,
  calendar_life_years: 10,
};

// --- Setup / Teardown ---

beforeEach(() => {
  setupCfContext();
  vi.clearAllMocks();
  mockGetBatteryModuleTables.mockResolvedValue([]);
  mockProductRegistry();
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
// GET /api/v1/batteries
// ============================================================

describe("GET /api/v1/batteries", () => {
  // Import lazily so mocks are in place
  let GET: typeof import("../route").GET;

  beforeEach(async () => {
    const mod = await import("../route");
    GET = mod.GET;
  });

  it("should return batteries with default pagination", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [sampleBattery],
      pagination: samplePagination,
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.batteries).toHaveLength(1);
    expect(body.result.batteries[0].model_name).toBe("SR100-2");
    expect(body.result.pagination.total).toBe(1);
  });

  it("should pass filters to query function", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries?chemistry=LiFePO4&voltage=3.2&min_capacity=50",
    );
    await GET(request);

    expect(mockGetBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({
        chemistry: "LiFePO4",
        voltage: 3.2,
        min_capacity: 50,
      }),
    );
  });

  it("should handle pagination page 2", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [sampleBattery],
      pagination: { page: 2, limit: 25, total: 95, total_pages: 4 },
    });

    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries?page=2&limit=25",
    );
    const response = await GET(request);
    const body = await response.json();

    expect(body.result.pagination.page).toBe(2);
    expect(body.result.pagination.limit).toBe(25);
    expect(body.result.pagination.total_pages).toBe(4);
  });

  it("should reject invalid query parameters", async () => {
    authSuccess();

    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries?chemistry=InvalidChem",
    );
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
  });

  it("should return 401 for unauthenticated requests", async () => {
    authFailure();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
  });

  it("should include Cache-Control: no-store header", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const response = await GET(request);

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should include EBATT-022 standard in metadata", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const response = await GET(request);
    const body = await response.json();

    expect(body.metadata.standard).toBe("EBATT-022");
  });

  it("should return 503 when DB is unavailable", async () => {
    clearCfContext();
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const response = await GET(request);

    expect(response.status).toBe(503);
  });

  it("should thread resolved tenant id to getBatteries", async () => {
    authSuccess();
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    await GET(request);

    expect(mockGetBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.any(Object),
    );
  });

  it("should forward the Kereru Power tenant's catalogue visibility to getBatteries", async () => {
    authKereru();
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    await GET(new NextRequest("https://kereru.example/api/v1/batteries"));

    expect(mockGetBatteries).toHaveBeenCalledWith(mockDb, KERERU_VISIBILITY, expect.any(Object));
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });
});

// ============================================================
// GET /api/v1/batteries/:id
// ============================================================

describe("GET /api/v1/batteries/:id", () => {
  let GET: typeof import("../[id]/route").GET;

  beforeEach(async () => {
    const mod = await import("../[id]/route");
    GET = mod.GET;
  });

  it("should return battery with discharge rates", async () => {
    authSuccess();
    mockGetBatteryById.mockResolvedValue({
      battery: sampleBattery,
      discharge_rates: {
        "1.85": { "5": 450, "10": 310 },
        "1.80": { "5": 520, "10": 355 },
      },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/1");
    const response = await GET(request, {
      params: Promise.resolve({ id: "1" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result.battery.model_name).toBe("SR100-2");
    expect(body.result.discharge_rates["1.85"]["5"]).toBe(450);
    expect(body.result.product_id).toBe("prd_bat_1");
  });

  it("should return product_id null for an unregistered battery", async () => {
    authSuccess();
    mockProductRegistry(null);
    mockGetBatteryById.mockResolvedValue({
      battery: sampleBattery,
      discharge_rates: {},
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/1");
    const response = await GET(request, {
      params: Promise.resolve({ id: "1" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result.product_id).toBeNull();
  });

  it("should return 404 for non-existent battery", async () => {
    authSuccess();
    mockGetBatteryById.mockResolvedValue(null);

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/999");
    const response = await GET(request, {
      params: Promise.resolve({ id: "999" }),
    });
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.message).toBe("Battery not found");
  });

  it("should return 400 for invalid battery ID", async () => {
    authSuccess();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/abc");
    const response = await GET(request, {
      params: Promise.resolve({ id: "abc" }),
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
  });

  it("should return 400 for negative battery ID", async () => {
    authSuccess();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/-5");
    const response = await GET(request, {
      params: Promise.resolve({ id: "-5" }),
    });

    expect(response.status).toBe(400);
  });

  it("should return 401 for unauthenticated requests", async () => {
    authFailure();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/1");
    const response = await GET(request, {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.status).toBe(401);
  });

  it("should return module_tables beside the battery (EBATT-940)", async () => {
    authSuccess();
    mockGetBatteryById.mockResolvedValue({
      battery: {
        ...sampleBattery,
        chemistry: "LiFePO4" as const,
        lithium_module: sampleLithiumModule,
      },
      discharge_rates: {},
    });
    mockGetBatteryModuleTables.mockResolvedValue([
      {
        kind: "CP",
        end_voltage_v: 46,
        duration_minutes: 120,
        value: 2400,
        temperature_c: 25,
        life_basis: "BOL",
      },
    ]);

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/940230");
    const response = await GET(request, {
      params: Promise.resolve({ id: "940230" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result.module_tables[0].value).toBe(2400);
    expect(body.result.battery.lithium_module.cells_in_series).toBe(16);
    expect(mockGetBatteryModuleTables).toHaveBeenCalledWith(mockDb, 940230);
  });

  it("should include Cache-Control: no-store header", async () => {
    authSuccess();
    mockGetBatteryById.mockResolvedValue({
      battery: sampleBattery,
      discharge_rates: {},
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/1");
    const response = await GET(request, {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should forward the Kereru Power tenant's catalogue visibility to getBatteryById", async () => {
    authKereru();
    mockGetBatteryById.mockResolvedValue({ battery: sampleBattery, discharge_rates: {} });

    const request = new NextRequest("https://kereru.example/api/v1/batteries/1");
    const response = await GET(request, { params: Promise.resolve({ id: "1" }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result.product_id).toBe("prd_bat_1");
    expect(mockGetBatteryById).toHaveBeenCalledWith(mockDb, KERERU_VISIBILITY, 1);
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });

  it("should forward the eBatt visibility to getBatteryById", async () => {
    authSuccess();
    mockGetBatteryById.mockResolvedValue(null);

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/7");
    await GET(request, { params: Promise.resolve({ id: "7" }) });

    expect(mockGetBatteryById).toHaveBeenCalledWith(mockDb, EBATT_VISIBILITY, 7);
  });
});

// ============================================================
// POST /api/v1/batteries/search
// ============================================================

describe("POST /api/v1/batteries/search", () => {
  let POST: typeof import("../search/route").POST;

  beforeEach(async () => {
    const mod = await import("../search/route");
    POST = mod.POST;
  });

  it("should search batteries by text query", async () => {
    authSuccess();
    mockSearchBatteries.mockResolvedValue({
      batteries: [sampleBattery],
      pagination: samplePagination,
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ query: "SR100" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.result.batteries).toHaveLength(1);
    expect(mockSearchBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({ query: "SR100" }),
    );
  });

  it("should search with filters", async () => {
    authSuccess();
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({
        chemistry: "VRLA",
        min_capacity: 100,
        max_capacity: 500,
        min_voltage: 2,
        max_voltage: 12,
      }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mockSearchBatteries).toHaveBeenCalledWith(
      mockDb,
      EBATT_VISIBILITY,
      expect.objectContaining({
        chemistry: "VRLA",
        min_capacity: 100,
        max_capacity: 500,
      }),
    );
  });

  it("should return empty results for no matches", async () => {
    authSuccess();
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ query: "nonexistent" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);
    const body = await response.json();

    expect(body.result.batteries).toHaveLength(0);
    expect(body.result.pagination.total).toBe(0);
  });

  it("should reject invalid JSON body", async () => {
    authSuccess();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: "not json",
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.message).toBe("Invalid JSON in request body");
  });

  it("should reject invalid search parameters", async () => {
    authSuccess();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ chemistry: "InvalidChem" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);

    expect(response.status).toBe(400);
  });

  it("should return 401 for unauthenticated requests", async () => {
    authFailure();

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ query: "test" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);

    expect(response.status).toBe(401);
  });

  it("should include Cache-Control: no-store header", async () => {
    authSuccess();
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 50, total: 0, total_pages: 0 },
    });

    const request = new NextRequest("https://ebatt.ai/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ query: "test" }),
      headers: { "Content-Type": "application/json" },
    });
    const response = await POST(request);

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should forward the Kereru Power tenant's catalogue visibility to searchBatteries", async () => {
    authKereru();
    mockSearchBatteries.mockResolvedValue({ batteries: [], pagination: samplePagination });

    const request = new NextRequest("https://kereru.example/api/v1/batteries/search", {
      method: "POST",
      body: JSON.stringify({ query: "SR100" }),
      headers: { "Content-Type": "application/json" },
    });
    await POST(request);

    expect(mockSearchBatteries).toHaveBeenCalledWith(mockDb, KERERU_VISIBILITY, expect.any(Object));
    expect(mockResolveTenant).not.toHaveBeenCalled();
  });
});
