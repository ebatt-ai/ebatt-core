/**
 * Tests for datasheet extraction API routes (EBATT-038).
 * Covers: POST /api/v1/admin/extract-datasheet (auth, rate limit, file validation),
 * POST /api/v1/admin/extract-datasheet/[id]/approve (auth, status checks, import),
 * GET /api/v1/admin/extractions (auth, filters, pagination).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import * as nodeCrypto from "node:crypto";
if (typeof crypto === "undefined") {
  (globalThis as any).crypto = nodeCrypto.webcrypto;
}

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock extraction queries
const mockCreateExtraction = vi.fn().mockResolvedValue(1);
const mockGetExtractionById = vi.fn().mockResolvedValue(null);
const mockUpdateExtractionStatus = vi.fn().mockResolvedValue(undefined);
const mockListExtractions = vi.fn().mockResolvedValue({ rows: [], total: 0 });
vi.mock("@/lib/import-export/extraction-queries", () => ({
  createExtraction: (...args: unknown[]) => mockCreateExtraction(...args),
  getExtractionById: (...args: unknown[]) => mockGetExtractionById(...args),
  updateExtractionStatus: (...args: unknown[]) => mockUpdateExtractionStatus(...args),
  listExtractions: (...args: unknown[]) => mockListExtractions(...args),
}));

// Mock battery queries
const mockUpsertManufacturer = vi.fn().mockResolvedValue(1);
const mockUpsertBattery = vi.fn().mockResolvedValue({ created: true, id: 1 });
const mockGetBatteryByModelName = vi.fn().mockResolvedValue({ id: 1, manufacturer_id: 1 });
vi.mock("@/lib/batteries/queries", () => ({
  upsertManufacturer: (...args: unknown[]) => mockUpsertManufacturer(...args),
  upsertBattery: (...args: unknown[]) => mockUpsertBattery(...args),
  getBatteryByModelName: (...args: unknown[]) => mockGetBatteryByModelName(...args),
}));

// EBATT-715 Sprint 4: the approve route replaces a battery's discharge table in one call.
// EBATT-764 (#833): the real syntheticSeriesRejection passes through; only the replace is mocked.
const mockReplaceDischargeRates = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/batteries/discharge-writer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batteries/discharge-writer")>()),
  replaceDischargeRates: (...args: unknown[]) => mockReplaceDischargeRates(...args),
}));

// Mock extraction engine
const mockExtractBatterySpecs = vi.fn();
vi.mock("@/lib/ai/tools/datasheet-tools", () => ({
  extractBatterySpecs: (...args: unknown[]) => mockExtractBatterySpecs(...args),
  generateR2Key: () => "datasheets/2026-03/test/file.pdf",
}));

// Mock tenant + session
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

// Mock CF Workers env
const mockDb = {
  prepare: vi.fn().mockReturnValue({
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(null),
    run: vi.fn().mockResolvedValue({ success: true, meta: { last_row_id: 1 } }),
    all: vi.fn().mockResolvedValue({ results: [] }),
  }),
};
const mockR2 = {
  put: vi.fn().mockResolvedValue({}),
};

beforeEach(() => {
  vi.clearAllMocks();
  // Set up CF Workers globalThis mock
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb, DATASHEET_STORAGE: mockR2 },
  };
  // Set ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = "test-key";
});

function authSuccess(role = "admin", isOperatorStaff = true) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "admin@ebatt.ai",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return {
    success: false,
    error: status === 401 ? "Not authenticated" : "Forbidden",
    status,
  };
}

describe("POST /api/v1/admin/extract-datasheet", () => {
  let POST: (request: NextRequest) => Promise<Response>;

  beforeEach(async () => {
    const mod = await import("@/app/api/v1/admin/extract-datasheet/route");
    POST = mod.POST;
  });

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const formData = new FormData();
    formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");
    formData.append("manufacturer_name", "Test");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(401);
  });

  it("should return 403 for non-admin user", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));

    const formData = new FormData();
    formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");
    formData.append("manufacturer_name", "Test");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(403);
  });

  it("should return 400 for missing file", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const formData = new FormData();
    formData.append("manufacturer_name", "Test");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.message).toContain("PDF file is required");
  });

  it("should return 400 for missing manufacturer_name", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const formData = new FormData();
    formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.message).toContain("manufacturer_name");
  });

  it("should return 400 for non-PDF file", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const formData = new FormData();
    formData.append("file", new Blob(["not a pdf"], { type: "text/plain" }), "test.txt");
    formData.append("manufacturer_name", "Test");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.message).toContain("PDF");
  });

  it("should succeed with valid extraction", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockExtractBatterySpecs.mockResolvedValue({
      success: true,
      data: {
        manufacturer: { name: "EnerSys" },
        batteries: [
          {
            model_name: "PS VE 200",
            chemistry: "VRLA",
            nominal_voltage: 2,
            cell_count: 1,
            nominal_capacity_ah: 200,
            length_mm: 103,
            width_mm: 206,
            height_mm: 395,
          },
        ],
        dischargeRates: [],
        confidence: 0.9,
        warnings: [],
      },
    });

    const formData = new FormData();
    formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");
    formData.append("manufacturer_name", "EnerSys");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.result.confidence).toBe(0.9);
    expect(body.result.batteries).toHaveLength(1);
    expect(body.result.status).toBe("review");
    expect(mockUpsertManufacturer.mock.calls[0][1].tenant_id).toBe("ebatt");
  });

  it("should handle extraction failure gracefully", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockExtractBatterySpecs.mockResolvedValue({
      success: false,
      error: "PDF content not supported",
    });

    const formData = new FormData();
    formData.append("file", new Blob(["fake pdf"], { type: "application/pdf" }), "test.pdf");
    formData.append("manufacturer_name", "Test");

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet", {
      method: "POST",
      body: formData,
    });

    const response = await POST(request);
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.message).toContain("Extraction failed");
  });
});

describe("POST /api/v1/admin/extract-datasheet/[id]/approve", () => {
  let POST: (request: NextRequest, ctx: any) => Promise<Response>;

  beforeEach(async () => {
    const mod = await import("@/app/api/v1/admin/extract-datasheet/[id]/approve/route");
    POST = mod.POST;
  });

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
      method: "POST",
      body: JSON.stringify({ batteries: [], dischargeRates: [] }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "1" }) });
    expect(response.status).toBe(401);
  });

  it("should return 403 for non-admin user", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
      method: "POST",
      body: JSON.stringify({ batteries: [], dischargeRates: [] }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "1" }) });
    expect(response.status).toBe(403);
  });

  it("should return 404 for nonexistent extraction", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetExtractionById.mockResolvedValue(null);

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/999/approve", {
      method: "POST",
      body: JSON.stringify({
        batteries: [{ model_name: "X", chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 100, length_mm: 300, width_mm: 170, height_mm: 220 }],
        dischargeRates: [],
      }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "999" }) });
    expect(response.status).toBe(404);
  });

  it("should reject approval of non-review extraction", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetExtractionById.mockResolvedValue({
      id: 1,
      manufacturer_id: 1,
      status: "approved",
    });

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
      method: "POST",
      body: JSON.stringify({
        batteries: [{ model_name: "X", chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 100, length_mm: 300, width_mm: 170, height_mm: 220 }],
        dischargeRates: [],
      }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "1" }) });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.message).toContain("review");
  });

  it("should succeed with valid approval", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetExtractionById.mockResolvedValue({
      id: 1,
      manufacturer_id: 1,
      status: "review",
      r2_key: "datasheets/2026-03/ebatt/test.pdf",
    });
    mockUpsertBattery.mockResolvedValue({ created: true, id: 10 });

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
      method: "POST",
      body: JSON.stringify({
        batteries: [
          {
            model_name: "EV 12V100",
            chemistry: "VRLA",
            nominal_voltage: 12,
            cell_count: 6,
            nominal_capacity_ah: 100,
            length_mm: 330,
            width_mm: 173,
            height_mm: 220,
          },
        ],
        dischargeRates: [
          {
            model_name: "EV 12V100",
            end_voltage_vpc: 1.75,
            duration_minutes: 60,
            amps: 85,
          },
        ],
      }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "1" }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.result.imported).toBe(1);
    expect(body.result.dischargeRatesImported).toBe(1);
    expect(mockUpsertBattery.mock.calls[0][1].tenant_id).toBe("ebatt");
    expect(mockGetBatteryByModelName.mock.calls[0][1]).toBe("ebatt");
    // One replace call per model, carrying that model's rates.
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
    expect(mockReplaceDischargeRates).toHaveBeenCalledWith(mockDb, 1, [
      { model_name: "EV 12V100", end_voltage_vpc: 1.75, duration_minutes: 60, amps: 85 },
    ]);
  });

  it("should refuse to import a comparison reading of a stored evidence document", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetExtractionById.mockResolvedValue({
      id: 2,
      manufacturer_id: 1,
      status: "review",
      r2_key: "objects/abc123",
    });

    const request = new NextRequest("http://localhost/api/v1/admin/extract-datasheet/2/approve", {
      method: "POST",
      body: JSON.stringify({
        batteries: [
          {
            model_name: "EV 12V100",
            chemistry: "VRLA",
            nominal_voltage: 12,
            cell_count: 6,
            nominal_capacity_ah: 100,
            length_mm: 330,
            width_mm: 173,
            height_mm: 220,
          },
        ],
        dischargeRates: [],
      }),
      headers: { "Content-Type": "application/json" },
    });

    const response = await POST(request, { params: Promise.resolve({ id: "2" }) });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(
      "This extraction is a machine reading of a stored evidence document, prepared for a comparison; it cannot be imported.",
    );
    expect(mockUpsertBattery).not.toHaveBeenCalled();
    expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
    expect(mockUpdateExtractionStatus).not.toHaveBeenCalled();
  });

  describe("EBATT-764 DR-SYN-001 (#833)", () => {
    const MODEL = "EV 2V100";
    // DERIVED delivers 100 Ah at every duration (C/t); MEASURED delivers 85, 94, 104, 112 Ah.
    const DERIVED = [
      [60, 100],
      [120, 50],
      [240, 25],
      [480, 12.5],
    ];
    const MEASURED = [
      [60, 85],
      [120, 47],
      [240, 26],
      [480, 14],
    ];

    function approveRequest(points: number[][]): NextRequest {
      return new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
        method: "POST",
        body: JSON.stringify({
          batteries: [
            {
              model_name: MODEL,
              chemistry: "VRLA",
              nominal_voltage: 2,
              cell_count: 1,
              nominal_capacity_ah: 100,
              length_mm: 171,
              width_mm: 111,
              height_mm: 330,
            },
          ],
          dischargeRates: points.map(([duration_minutes, amps]) => ({
            model_name: MODEL,
            end_voltage_vpc: 1.8,
            duration_minutes,
            amps,
          })),
        }),
        headers: { "Content-Type": "application/json" },
      });
    }

    beforeEach(() => {
      mockAuth.mockResolvedValue(authSuccess("admin"));
      mockGetExtractionById.mockResolvedValue({
        id: 1,
        manufacturer_id: 1,
        status: "review",
        r2_key: "datasheets/2026-11/ebatt/test.pdf",
      });
      mockUpsertBattery.mockResolvedValue({ created: true, id: 10 });
    });

    it("test 5: should refuse a derived series with 400 before any write", async () => {
      const response = await POST(approveRequest(DERIVED), { params: Promise.resolve({ id: "1" }) });

      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.success).toBe(false);
      expect(body.error.message).toContain("DR-SYN-001");
      expect(body.error.message).toContain(MODEL);
      expect(mockUpsertBattery).not.toHaveBeenCalled();
      expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
      expect(mockUpdateExtractionStatus).not.toHaveBeenCalled();
    });

    it("test 6: should import a measured series and hand all four rates to the replace", async () => {
      const response = await POST(approveRequest(MEASURED), { params: Promise.resolve({ id: "1" }) });

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.result.dischargeRatesImported).toBe(4);
      expect(body.result.errors).toEqual([]);
      expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
      expect(mockReplaceDischargeRates).toHaveBeenCalledWith(
        mockDb,
        1,
        MEASURED.map(([duration_minutes, amps]) => ({
          model_name: MODEL,
          end_voltage_vpc: 1.8,
          duration_minutes,
          amps,
        })),
      );
    });
  });
});

describe("GET /api/v1/admin/extractions", () => {
  let GET: (request: NextRequest) => Promise<Response>;

  beforeEach(async () => {
    const mod = await import("@/app/api/v1/admin/extractions/route");
    GET = mod.GET;
  });

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));

    const request = new NextRequest("http://localhost/api/v1/admin/extractions");
    const response = await GET(request);
    expect(response.status).toBe(401);
  });

  it("should return 403 for non-admin user", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));

    const request = new NextRequest("http://localhost/api/v1/admin/extractions");
    const response = await GET(request);
    expect(response.status).toBe(403);
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", false));

    const request = new NextRequest("http://localhost/api/v1/admin/extractions");
    const response = await GET(request);
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockListExtractions).not.toHaveBeenCalled();
  });

  it("should return paginated extraction list", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListExtractions.mockResolvedValue({
      rows: [{ id: 1 }, { id: 2 }],
      total: 10,
    });

    const request = new NextRequest("http://localhost/api/v1/admin/extractions?page=1&limit=10");
    const response = await GET(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.result.extractions).toHaveLength(2);
    expect(body.result.pagination.total).toBe(10);
  });

  it("should reject invalid status filter", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));

    const request = new NextRequest("http://localhost/api/v1/admin/extractions?status=invalid");
    const response = await GET(request);
    expect(response.status).toBe(400);
  });

  it("should accept valid status filter", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListExtractions.mockResolvedValue({ rows: [], total: 0 });

    const request = new NextRequest("http://localhost/api/v1/admin/extractions?status=review");
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(mockListExtractions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "review" }),
    );
  });
});

describe("POST /api/v1/admin/extract-datasheet/[id]/approve — EBATT-994 catalogue-rate pre-check", () => {
  let POST: (request: NextRequest, ctx: any) => Promise<Response>;
  const MODEL = "EV 12V100";
  const BATTERY = {
    model_name: MODEL,
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    length_mm: 330,
    width_mm: 173,
    height_mm: 220,
  };

  function approveRequest(rate: { amps: number; duration_minutes: number }, battery = BATTERY): NextRequest {
    return new NextRequest("http://localhost/api/v1/admin/extract-datasheet/1/approve", {
      method: "POST",
      body: JSON.stringify({
        batteries: [battery],
        dischargeRates: [{ model_name: MODEL, end_voltage_vpc: 1.8, ...rate }],
      }),
      headers: { "Content-Type": "application/json" },
    });
  }

  beforeEach(async () => {
    const mod = await import("@/app/api/v1/admin/extract-datasheet/[id]/approve/route");
    POST = mod.POST;
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetExtractionById.mockResolvedValue({
      id: 1,
      manufacturer_id: 1,
      status: "review",
      r2_key: "datasheets/2026-12/ebatt/test.pdf",
    });
    mockUpsertBattery.mockResolvedValue({ created: true, id: 10 });
  });

  it("test 7: should refuse a 1.9x submitted series with 400 before any write", async () => {
    const response = await POST(approveRequest({ duration_minutes: 600, amps: 19 }), {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details.code).toBe("catalogue_rate_exceeds_rated_capacity");
    for (const fragment of [MODEL, "190.0 Ah", "100 Ah", "600 min", "watts per cell"]) {
      expect(body.error.message).toContain(fragment);
    }
    expect(mockUpsertBattery).not.toHaveBeenCalled();
    expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
    expect(mockUpdateExtractionStatus).not.toHaveBeenCalled();
  });

  it("test 8: should accept a 1.15x series and hand it to the replace", async () => {
    const response = await POST(approveRequest({ duration_minutes: 600, amps: 11.5 }), {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.status).toBe(200);
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
  });

  it("test 9: should check an existing battery absent from the body through one stored-row SELECT", async () => {
    const first = vi.fn().mockResolvedValue({ chemistry: "VRLA", nominal_capacity_ah: 100 });
    mockDb.prepare.mockReturnValueOnce({
      bind: vi.fn().mockReturnThis(),
      first,
      run: vi.fn().mockResolvedValue({ success: true }),
      all: vi.fn().mockResolvedValue({ results: [] }),
    });
    const other = { ...BATTERY, model_name: "EV 12V200", nominal_capacity_ah: 200 };

    const response = await POST(approveRequest({ duration_minutes: 600, amps: 19 }, other), {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.details.code).toBe("catalogue_rate_exceeds_rated_capacity");
    expect(first).toHaveBeenCalledTimes(1);
    expect(mockReplaceDischargeRates).not.toHaveBeenCalled();
  });

  it("test 10: should pass a NiCd series to the replace", async () => {
    const nickel = { ...BATTERY, chemistry: "NiCd" };
    const response = await POST(approveRequest({ duration_minutes: 600, amps: 20 }, nickel), {
      params: Promise.resolve({ id: "1" }),
    });

    expect(response.status).toBe(200);
    expect(mockReplaceDischargeRates).toHaveBeenCalledTimes(1);
  });
});
