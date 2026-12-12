/**
 * Vendor services single-entity route tests (EBATT-231 Sprint 3, spec §5 Sprint 3).
 * The route file `src/app/api/v1/vendor/services/[id]/route.ts` was created in
 * EBATT-228b Sprint 1 (commit 40098de6) but no test coverage shipped with it.
 * Sprint 3 adds that coverage per SPEC.md §5 Sprint 3 test-case list.
 *
 * 5 cases:
 * (1) GET without auth → 401
 * (2) GET cross-owner row → 404 (existence-leak guard, getServiceById returns null)
 * (3) GET own row → 200 with `{service}`
 * (4) PUT own active row with body {description,status:'pending'} → 200, returned row has status='pending'
 * (5) DELETE own row → 200 `{deleted:true}`
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { VendorServiceRow } from "@/lib/vendor-listings/types";

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/services-queries", () => ({
  getServiceById: vi.fn(),
  updateService: vi.fn(),
  softDeleteService: vi.fn(),
}));

import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import {
  getServiceById,
  updateService,
  softDeleteService,
} from "@/lib/vendor-listings/services-queries";

const mockAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockGet = getServiceById as ReturnType<typeof vi.fn>;
const mockUpdate = updateService as ReturnType<typeof vi.fn>;
const mockDelete = softDeleteService as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const activeRow: VendorServiceRow = {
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
  status: "active",
  available: 1,
  rejection_reason: null,
  listed_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  deleted_at: null,
};

const revertedRow: VendorServiceRow = { ...activeRow, description: "x", status: "pending" };

const authedContext = {
  manufacturerId: 42,
  manufacturerUserId: "mu-single-1",
  email: "v@e.com",
  role: "admin",
  sessionId: "s1",
};

const params = Promise.resolve({ id: "svc-1" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/vendor/services/[id]", () => {
  it("returns 401 without manufacturer auth", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { GET } = await import("@/app/api/v1/vendor/services/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services/svc-1");
    const res = await GET(req, { params });
    expect(res.status).toBe(401);
  });

  it("returns 404 when the row belongs to a different manufacturer (existence-leak guard)", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { ...authedContext, manufacturerUserId: "mu-wrong-owner" },
    });
    mockGet.mockResolvedValueOnce(null);
    const { GET } = await import("@/app/api/v1/vendor/services/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services/svc-1");
    const res = await GET(req, { params });
    expect(res.status).toBe(404);
    expect(mockGet).toHaveBeenCalledWith(expect.anything(), "svc-1", 42);
  });

  it("returns 200 with {service} for the owning manufacturer", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { ...authedContext, manufacturerUserId: "mu-own-get" },
    });
    mockGet.mockResolvedValueOnce(activeRow);
    const { GET } = await import("@/app/api/v1/vendor/services/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services/svc-1");
    const res = await GET(req, { params });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.service.id).toBe("svc-1");
    expect(data.result.service.manufacturer_id).toBe(42);
  });
});

describe("PUT /api/v1/vendor/services/[id]", () => {
  it("returns 200 + reverts status to 'pending' when body includes status='pending'", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { ...authedContext, manufacturerUserId: "mu-put-revert" },
    });
    mockUpdate.mockResolvedValueOnce(revertedRow);
    const { PUT } = await import("@/app/api/v1/vendor/services/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services/svc-1", {
      method: "PUT",
      body: JSON.stringify({ description: "x", status: "pending" }),
      headers: { "content-type": "application/json" },
    });
    const res = await PUT(req, { params });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.service.status).toBe("pending");
    expect(data.result.service.description).toBe("x");
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.anything(),
      "svc-1",
      42,
      expect.objectContaining({ description: "x", status: "pending" }),
    );
  });
});

describe("DELETE /api/v1/vendor/services/[id]", () => {
  it("returns 200 {deleted:true} for an owned row", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { ...authedContext, manufacturerUserId: "mu-del" },
    });
    mockDelete.mockResolvedValueOnce({ deleted: true });
    const { DELETE } = await import("@/app/api/v1/vendor/services/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/services/svc-1", {
      method: "DELETE",
    });
    const res = await DELETE(req, { params });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.deleted).toBe(true);
    expect(mockDelete).toHaveBeenCalledWith(expect.anything(), "svc-1", 42);
  });
});
