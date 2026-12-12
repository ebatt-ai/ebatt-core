/**
 * Vendor services collection route tests (EBATT-231 Sprint 2, spec §5 Sprint 2).
 * The route file `src/app/api/v1/vendor/services/route.ts` was created in
 * EBATT-228b Sprint 1 (commit 40098de6) but no test coverage shipped with it.
 * Sprint 2 adds that coverage per SPEC.md §5 Sprint 2 test-case list.
 *
 * 7 cases:
 * (1) POST without auth → 401
 * (2) POST 11x in 60s → 11th returns 429
 * (3) POST with invalid JSON body → 400 invalid_json
 * (4) POST with Zod validation failure → 400 validation_failed
 * (5) POST happy path → 200 + service.status === 'pending'
 * (6) GET → 200 with `{services, total}`, owner-scoped
 * (7) GET with ?serviceType=installation&status=active → filtered result
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { VendorServiceRow } from "@/lib/vendor-listings/types";

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/services-queries", () => ({
  createService: vi.fn(),
  listServices: vi.fn(),
}));

import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { createService, listServices } from "@/lib/vendor-listings/services-queries";

const mockAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockCreate = createService as ReturnType<typeof vi.fn>;
const mockList = listServices as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const validBody = {
  service_type: "installation",
  pricing_model: "fixed",
  price_amount: 1500,
  price_currency: "AUD",
  service_area_json: { country_code: "AU" },
};

const pendingRow: VendorServiceRow = {
  id: "svc-1",
  manufacturer_id: 42,
  service_type: "installation",
  description: null,
  pricing_model: "fixed",
  price_amount: 1500,
  price_currency: "AUD",
  country_code: null,
  region_code: null,
  service_area_json: JSON.stringify({ country_code: "AU" }),
  certifications_json: null,
  min_system_size_kw: null,
  max_system_size_kw: null,
  response_time_hours: null,
  status: "pending",
  available: 1,
  rejection_reason: null,
  listed_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  deleted_at: null,
};

const authedContext = {
  manufacturerId: 42,
  manufacturerUserId: "mu-services-1",
  email: "v@e.com",
  role: "admin",
  sessionId: "s1",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/vendor/services", () => {
  it("returns 401 without manufacturer auth", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { POST } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 429 on the 11th POST within 60s for the same user", async () => {
    mockAuth.mockResolvedValue({ success: true, context: { ...authedContext, manufacturerUserId: "mu-burst" } });
    mockCreate.mockResolvedValue(pendingRow);
    const { POST } = await import("@/app/api/v1/vendor/services/route");
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services", {
        method: "POST",
        body: JSON.stringify(validBody),
        headers: { "content-type": "application/json" },
      });
      const res = await POST(req);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("returns 400 on invalid JSON body", async () => {
    mockAuth.mockResolvedValueOnce({ success: true, context: { ...authedContext, manufacturerUserId: "mu-bad-json" } });
    const { POST } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services", {
      method: "POST",
      body: "not json",
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toMatch(/Invalid JSON/i);
  });

  it("returns 400 on Zod validation failure (missing pricing_model)", async () => {
    mockAuth.mockResolvedValueOnce({ success: true, context: { ...authedContext, manufacturerUserId: "mu-zod" } });
    const { POST } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services", {
      method: "POST",
      body: JSON.stringify({ service_type: "installation" }),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.details?.issues).toBeDefined();
  });

  it("returns 200 + service.status === 'pending' on happy path", async () => {
    mockAuth.mockResolvedValueOnce({ success: true, context: { ...authedContext, manufacturerUserId: "mu-happy" } });
    mockCreate.mockResolvedValueOnce(pendingRow);
    const { POST } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.service.status).toBe("pending");
    expect(mockCreate).toHaveBeenCalledWith(
      expect.anything(),
      42,
      expect.objectContaining({ service_type: "installation", pricing_model: "fixed" }),
    );
  });
});

describe("GET /api/v1/vendor/services", () => {
  it("returns 200 with owner-scoped {services, total}", async () => {
    mockAuth.mockResolvedValueOnce({ success: true, context: { ...authedContext, manufacturerUserId: "mu-get" } });
    mockList.mockResolvedValueOnce([pendingRow]);
    const { GET } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.total).toBe(1);
    expect(data.result.services).toHaveLength(1);
    expect(data.result.services[0].manufacturer_id).toBe(42);
    expect(mockList).toHaveBeenCalledWith(expect.anything(), 42, expect.any(Object));
  });

  it("forwards ?serviceType=installation&status=active into the filter", async () => {
    mockAuth.mockResolvedValueOnce({ success: true, context: { ...authedContext, manufacturerUserId: "mu-filter" } });
    mockList.mockResolvedValueOnce([]);
    const { GET } = await import("@/app/api/v1/vendor/services/route");
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/vendor/services?serviceType=installation&status=active",
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(
      expect.anything(),
      42,
      expect.objectContaining({ serviceType: "installation", status: "active" }),
    );
  });
});
