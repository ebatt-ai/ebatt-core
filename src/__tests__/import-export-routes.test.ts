/**
 * Tests for import/export API routes (EBATT-009).
 * Covers: import auth, rate limiting, CSV body parsing, multipart form,
 * export auth, export filters, CSV output format.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveTenant } from "@/lib/api/tenant";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import * as nodeCrypto from "node:crypto";
if (typeof crypto === "undefined") {
  (globalThis as any).crypto = nodeCrypto.webcrypto;
}

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", async () => ({
  requestTenant: (await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  )).requestTenant,
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock import engine
const mockImportBatteries = vi.fn();
const mockImportDischargeRates = vi.fn();
vi.mock("@/lib/import-export/import-engine", () => ({
  importBatteries: (...args: unknown[]) => mockImportBatteries(...args),
  importDischargeRates: (...args: unknown[]) =>
    mockImportDischargeRates(...args),
}));

// Mock battery queries for export
const mockGetBatteries = vi.fn();
const mockGetBatchDischargeRates = vi.fn();
vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatchDischargeRates: (...args: unknown[]) => mockGetBatchDischargeRates(...args),
}));

// Mock tenant resolver
// Real tenantCatalogScope: the export route derives the battery visibility (EBATT-BUGFIX-1531).
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));

// Mock session
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

// Set up CF context
beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = {
    env: { DB: mockDb },
  };

  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "ebatt",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff: true,
      },
      role: "admin",
      rateLimitTier: "free",
    },
    tenant: {
      id: "ebatt",
      domain: "ebatt.ai",
      corsOrigin: "https://ebatt.ai",
    },
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

// Dynamic imports to pick up mocks
async function getImportRoute(): Promise<{
  POST: (req: NextRequest) => Promise<Response>;
}> {
  return await import("@/app/api/v1/batteries/import/route");
}

async function getExportRoute(): Promise<{
  GET: (req: NextRequest) => Promise<Response>;
}> {
  return await import("@/app/api/v1/batteries/export/route");
}

describe("POST /api/v1/batteries/import", () => {
  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Not authenticated",
      status: 401,
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "manufacturer,model_name\nTest,ABC",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(401);
  });

  it("should return 400 when type param is missing", async () => {
    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import",
      {
        method: "POST",
        body: "data",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error.message).toContain("type");
  });

  it("should return 400 when type param is invalid", async () => {
    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=invalid",
      {
        method: "POST",
        body: "data",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it("should return 400 when CSV body is empty", async () => {
    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error.message).toContain("empty");
  });

  it("should call importBatteries for type=batteries", async () => {
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 1,
      imported: 1,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const csvBody = "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\nTest,M1,VRLA,12,6,100,407,173,210";

    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: csvBody,
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.result.imported).toBe(1);
    expect(mockImportBatteries).toHaveBeenCalledTimes(1);
    expect(mockImportBatteries.mock.calls[0][2]).toBe("ebatt");
  });

  it("should call importDischargeRates for type=discharge_rates", async () => {
    mockImportDischargeRates.mockResolvedValue({
      type: "discharge_rates",
      totalRows: 2,
      imported: 2,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const csvBody =
      "model_name,end_voltage_vpc,duration_minutes,amps\nT12V100A,1.85,60,52.3\nT12V100A,1.80,120,30.1";

    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=discharge_rates",
      {
        method: "POST",
        body: csvBody,
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(mockImportDischargeRates).toHaveBeenCalledTimes(1);
    expect(mockImportDischargeRates.mock.calls[0][2]).toBe("ebatt");
  });

  /**
   * The route's rate limiter is an in-memory Map keyed on userId and is NOT
   * reset between tests (5 imports/hour). Each #947 test therefore authenticates
   * as its own user, exactly as the tenant test below already does.
   */
  function authAs(userId: string): void {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId,
        email: `${userId}@example.com`,
        tenantId: "ebatt",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });
  }

  // --- ebatt-ai/ebatt#947 ---------------------------------------------------
  // A zero-row import used to return 200 / success:true, which the client then
  // rendered green as "Import successful (0 records processed)". Claim <-> effect
  // parity (.claude/rules/quality-gates.md): 0 of N imported is a FAILURE.

  it("#947: returns 422, not success, when nothing was imported from a non-empty file", async () => {
    authAs("user-947-a");
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 36,
      imported: 0,
      updated: 0,
      skipped: 36,
      errors: [
        {
          row: 0,
          message:
            "Missing required headers: manufacturer, chemistry, nominal_voltage",
        },
      ],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: 'model_name,end_voltage_vpc,duration_minutes,amps\n"grid | Xtreme VR 12-80",1.75,60,65.0',
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(422);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toContain("0 of 36");
    expect(data.error.message).toContain("Missing required headers");
    // The per-row reasons must reach the operator.
    expect(data.error.details.result.errors).toHaveLength(1);
  });

  it("#947: tells the operator when the file is a discharge CSV sent as batteries", async () => {
    authAs("user-947-b");
    // This IS the #947 repro: the only Import CSV button hardcodes
    // ?type=batteries, so a discharge CSV went to importBatteries.
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 36,
      imported: 0,
      updated: 0,
      skipped: 36,
      errors: [{ row: 0, message: "Missing required headers: manufacturer" }],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: 'model_name,end_voltage_vpc,duration_minutes,amps\n"grid | Xtreme VR 12-80",1.75,60,65.0',
        headers: { "Content-Type": "text/csv" },
      },
    );

    const data = await (await POST(request)).json();
    expect(data.error.message.toLowerCase()).toContain("discharge");
  });

  it("#947: keeps 200 for a PARTIAL import but still carries the row errors", async () => {
    authAs("user-947-c");
    mockImportDischargeRates.mockResolvedValue({
      type: "discharge_rates",
      totalRows: 3,
      imported: 2,
      updated: 0,
      skipped: 1,
      errors: [{ row: 3, field: "amps", message: "amps must be positive" }],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=discharge_rates",
      {
        method: "POST",
        body: "model_name,end_voltage_vpc,duration_minutes,amps\nM1,1.85,60,50",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.result.errors).toHaveLength(1);
  });

  it("#947: an unknown model on the discharge path returns 422 with per-row reasons", async () => {
    authAs("user-947-d");
    mockImportDischargeRates.mockResolvedValue({
      type: "discharge_rates",
      totalRows: 2,
      imported: 0,
      updated: 0,
      skipped: 2,
      errors: [
        {
          row: 2,
          field: "model_name",
          message: "Battery 'Nope' not found in the 'ebatt' catalogue",
        },
        {
          row: 3,
          field: "model_name",
          message: "Battery 'Nope' not found in the 'ebatt' catalogue",
        },
      ],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=discharge_rates",
      {
        method: "POST",
        body: "model_name,end_voltage_vpc,duration_minutes,amps\nNope,1.85,60,50\nNope,1.85,120,30",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(422);
    const data = await response.json();
    expect(data.error.details.result.errors).toHaveLength(2);
    expect(data.error.details.result.errors[0].message).toContain("not found");
  });

  it("should pass the request tenant id to importBatteries", async () => {
    // Use a distinct userId so in-memory rate limiter doesn't carry over from other tests.
    // The tenant now comes from the auth result; resolveTenant is never consulted,
    // so the id is threaded to the engine regardless of request host.
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-fallback-host-test",
        email: "test@example.com",
        tenantId: "ebatt",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 0,
      imported: 0,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://nonexistent.example.com/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\n",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(mockImportBatteries.mock.calls[0][2]).toBe("ebatt");
    expect(vi.mocked(resolveTenant)).not.toHaveBeenCalled();
  });

  it("should import batteries into the Kereru Power request tenant for operator staff on the Kereru Power site", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-kereru-import-batteries",
        email: "admin@kereru.example",
        tenantId: "kereru",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
    });
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 0,
      imported: 0,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://kereru.example/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\n",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(mockImportBatteries.mock.calls[0][2]).toBe("kereru");
    expect(vi.mocked(resolveTenant)).not.toHaveBeenCalled();
  });

  it("should import discharge rates into the Kereru Power request tenant for operator staff on the Kereru Power site", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-kereru-import-discharge",
        email: "admin@kereru.example",
        tenantId: "kereru",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
    });
    mockImportDischargeRates.mockResolvedValue({
      type: "discharge_rates",
      totalRows: 2,
      imported: 2,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://kereru.example/api/v1/batteries/import?type=discharge_rates",
      {
        method: "POST",
        body: "model_name,end_voltage_vpc,duration_minutes,amps\nT12V100A,1.85,60,52.3\nT12V100A,1.80,120,30.1",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(mockImportDischargeRates.mock.calls[0][2]).toBe("kereru");
    expect(vi.mocked(resolveTenant)).not.toHaveBeenCalled();
  });

  it("should refuse a kereru-home admin and not import", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-kereru-home-refused",
        email: "admin@kereru.example",
        tenantId: "kereru",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: false,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example" },
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://kereru.example/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\n",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockImportBatteries).not.toHaveBeenCalled();
  });

  it("should include Cache-Control no-store on success response", async () => {
    mockImportBatteries.mockResolvedValue({
      type: "batteries",
      totalRows: 0,
      imported: 0,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/import?type=batteries",
      {
        method: "POST",
        body: "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\n",
        headers: { "Content-Type": "text/csv" },
      },
    );

    const response = await POST(request);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
});

describe("GET /api/v1/batteries/export", () => {
  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Not authenticated",
      status: 401,
    });

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries",
    );

    const response = await GET(request);
    expect(response.status).toBe(401);
  });

  it("should return 400 when type param is missing", async () => {
    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export",
    );

    const response = await GET(request);
    expect(response.status).toBe(400);
  });

  it("should return CSV with correct headers for battery export", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [
        {
          id: 1,
          manufacturer: "TestCo",
          model_name: "Model1",
          product_range: "Premium",
          chemistry: "VRLA",
          nominal_voltage: 12.0,
          cell_count: 6,
          nominal_capacity_ah: 100,
          weight_kg: 32.5,
          dimensions: { length_mm: 407, width_mm: 173, height_mm: 210 },
          design_life_years: 12,
        },
      ],
      pagination: { page: 1, limit: 10000, total: 1, total_pages: 1 },
    });

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries",
    );

    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");
    expect(response.headers.get("Content-Disposition")).toContain(
      "attachment",
    );
    expect(response.headers.get("Content-Disposition")).toContain(
      "ebatt-batteries-",
    );
    expect(response.headers.get("Cache-Control")).toContain("no-store");

    const body = await response.text();
    const lines = body.trim().split("\n");
    expect(lines[0]).toBe(
      "manufacturer,model_name,product_range,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,weight_kg,length_mm,width_mm,height_mm,design_life_years,capacity_rate_hours,end_cell_voltage,capacity_ref_temp_c",
    );
    expect(lines[1]).toBe(
      "TestCo,Model1,Premium,VRLA,12,6,100,32.5,407,173,210,12,,,",
    );
  });

  it("should export a battery's stored rating basis, not only the empty cells", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [
        {
          id: 2,
          manufacturer: "TestCo",
          model_name: "Model2",
          product_range: "Premium",
          chemistry: "VRLA",
          nominal_voltage: 12.0,
          cell_count: 6,
          nominal_capacity_ah: 100,
          weight_kg: 32.5,
          dimensions: { length_mm: 407, width_mm: 173, height_mm: 210 },
          design_life_years: 12,
          rating_basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 },
        },
      ],
      pagination: { page: 1, limit: 10000, total: 1, total_pages: 1 },
    });

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries",
    );

    const response = await GET(request);
    const body = await response.text();
    expect(body.trim().split("\n")[1]).toBe(
      "TestCo,Model2,Premium,VRLA,12,6,100,32.5,407,173,210,12,10,1.8,25",
    );
  });

  it("should return CSV for discharge rate export", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [
        {
          id: 1,
          manufacturer: "TestCo",
          model_name: "Model1",
          product_range: null,
          chemistry: "VRLA",
          nominal_voltage: 12.0,
          cell_count: 6,
          nominal_capacity_ah: 100,
          weight_kg: null,
          dimensions: { length_mm: 407, width_mm: 173, height_mm: 210 },
          design_life_years: null,
        },
      ],
      pagination: { page: 1, limit: 10000, total: 1, total_pages: 1 },
    });

    const ratesMap = new Map<number, Record<string, Record<string, number>>>();
    ratesMap.set(1, {
      "1.85": { "60": 52.3, "120": 30.1 },
    });
    mockGetBatchDischargeRates.mockResolvedValue(ratesMap);

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=discharge_rates",
    );

    const response = await GET(request);
    expect(response.status).toBe(200);

    const body = await response.text();
    const lines = body.trim().split("\n");
    expect(lines[0]).toBe("model_name,end_voltage_vpc,duration_minutes,amps");
    expect(lines).toHaveLength(3); // header + 2 data rows
    expect(lines[1]).toContain("Model1");
    expect(lines[1]).toContain("1.85");
  });

  it("should forward the tenant's catalogue visibility to both discharge-rate export reads", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-kereru-export",
        email: "test@example.com",
        tenantId: "kereru",
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: {
        id: "kereru",
        catalogScope: "tenant_plus_global",
        domain: "kereru.example",
        corsOrigin: "https://kereru.example",
      },
    });
    mockGetBatteries.mockResolvedValue({
      batteries: [{ id: 3, manufacturer: "M", model_name: "B3" }],
      pagination: { page: 1, limit: 10000, total: 1, total_pages: 1 },
    });
    mockGetBatchDischargeRates.mockResolvedValue(new Map());

    const { GET } = await getExportRoute();
    await GET(new NextRequest("https://kereru.example/api/v1/batteries/export?type=discharge_rates"));

    const visibility = { tenantId: "kereru", scope: "tenant_plus_global" };
    expect(mockGetBatteries).toHaveBeenCalledWith(mockDb, visibility, expect.any(Object));
    expect(mockGetBatchDischargeRates).toHaveBeenCalledWith(mockDb, visibility, [3]);
    expect(vi.mocked(resolveTenant)).not.toHaveBeenCalled();
  });

  it("should escape CSV fields containing commas", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [
        {
          id: 1,
          manufacturer: "Test, Inc.",
          model_name: 'Model "X"',
          product_range: null,
          chemistry: "VRLA",
          nominal_voltage: 12.0,
          cell_count: 6,
          nominal_capacity_ah: 100,
          weight_kg: null,
          dimensions: { length_mm: 407, width_mm: 173, height_mm: 210 },
          design_life_years: null,
        },
      ],
      pagination: { page: 1, limit: 10000, total: 1, total_pages: 1 },
    });

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries",
    );

    const response = await GET(request);
    const body = await response.text();
    const dataLine = body.trim().split("\n")[1];

    // Field with comma should be quoted
    expect(dataLine).toContain('"Test, Inc."');
    // Field with quotes should have doubled quotes
    expect(dataLine).toContain('"Model ""X"""');
  });

  it("should pass filter params to getBatteries", async () => {
    mockGetBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 10000, total: 0, total_pages: 0 },
    });

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries&chemistry=LiFePO4",
    );

    await GET(request);

    expect(mockGetBatteries).toHaveBeenCalledWith(
      mockDb,
      { tenantId: "ebatt", scope: "tenant_plus_global" },
      expect.objectContaining({ chemistry: "LiFePO4" }),
    );
  });

  it("should return 503 when DB is unavailable", async () => {
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: {} };

    const { GET } = await getExportRoute();
    const request = new NextRequest(
      "https://ebatt.ai/api/v1/batteries/export?type=batteries",
    );

    const response = await GET(request);
    expect(response.status).toBe(503);
  });
});
