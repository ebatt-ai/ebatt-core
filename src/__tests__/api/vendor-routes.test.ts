/**
 * Vendor REST route tests (EBATT-228b Sprint 1, spec §8.1A).
 * (a) anon POST → 401
 * (b) authed POST → 200 + row.status='pending'
 * (c) cross-owner GET item → 404
 * (d) cross-owner PUT → 404
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { VendorListingRow } from "@/lib/vendor-listings/types";

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/listings-queries", () => ({
  createListing: vi.fn(),
  listListings: vi.fn(),
  getListingById: vi.fn(),
  updateListing: vi.fn(),
  softDeleteListing: vi.fn(),
}));

import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import {
  createListing,
  getListingById,
  updateListing,
} from "@/lib/vendor-listings/listings-queries";

const mockAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockCreate = createListing as ReturnType<typeof vi.fn>;
const mockGetById = getListingById as ReturnType<typeof vi.fn>;
const mockUpdate = updateListing as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const validBody = {
  category: "battery",
  product_name: "Test 48V LFP Pack",
  price_amount: 1500,
  price_currency: "AUD",
  price_type: "per_kwh",
  moq: 1,
  specifications_json: {
    category: "battery",
    chemistry: "LiFePO4",
    capacity_kwh: 10,
    voltage: 48,
    cycle_life: 6000,
  },
};

const pendingRow: VendorListingRow = {
  id: "listing-1",
  manufacturer_id: 42,
  category: "battery",
  product_name: validBody.product_name,
  brand: null,
  model: null,
  specifications_json: JSON.stringify(validBody.specifications_json),
  price_amount: 1500,
  price_currency: "AUD",
  price_type: "per_kwh",
  moq: 1,
  lead_time_days: null,
  warranty_years: null,
  country_code: null,
  region_code: null,
  service_area_json: null,
  certifications_json: null,
  status: "pending",
  available: 1,
  rejection_reason: null,
  listed_at: 1000,
  updated_at: 1000,
  expires_at: null,
  deleted_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/vendor/listings", () => {
  it("returns 401 without manufacturer auth", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { POST } = await import("@/app/api/v1/vendor/listings/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/listings", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 200 + pending listing for authed manufacturer", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 42, manufacturerUserId: "mu-1", email: "v@e.com", role: "admin", sessionId: "s1" },
    });
    mockCreate.mockResolvedValueOnce(pendingRow);
    const { POST } = await import("@/app/api/v1/vendor/listings/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/listings", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.listing.status).toBe("pending");
    expect(mockCreate).toHaveBeenCalledWith(expect.anything(), 42, expect.objectContaining({ category: "battery" }));
  });
});

describe("GET /api/v1/vendor/listings/[id] cross-owner", () => {
  it("returns 404 when listing belongs to a different manufacturer", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 1, manufacturerUserId: "mu-1", email: "v@e.com", role: "admin", sessionId: "s1" },
    });
    mockGetById.mockResolvedValueOnce(null);
    const { GET } = await import("@/app/api/v1/vendor/listings/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/listings/listing-of-vendor-2");
    const res = await GET(req, { params: Promise.resolve({ id: "listing-of-vendor-2" }) });
    expect(res.status).toBe(404);
    expect(mockGetById).toHaveBeenCalledWith(expect.anything(), "listing-of-vendor-2", 1);
  });
});

describe("PUT /api/v1/vendor/listings/[id] cross-owner", () => {
  it("returns 404 when listing belongs to a different manufacturer", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 1, manufacturerUserId: "mu-1", email: "v@e.com", role: "admin", sessionId: "s1" },
    });
    mockUpdate.mockResolvedValueOnce(null);
    const { PUT } = await import("@/app/api/v1/vendor/listings/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/listings/listing-of-vendor-2", {
      method: "PUT",
      body: JSON.stringify({ price_amount: 2000 }),
      headers: { "content-type": "application/json" },
    });
    const res = await PUT(req, { params: Promise.resolve({ id: "listing-of-vendor-2" }) });
    expect(res.status).toBe(404);
    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), "listing-of-vendor-2", 1, expect.objectContaining({ price_amount: 2000 }));
  });
});

describe("PUT /api/v1/vendor/listings/[id] status-reset on edit", () => {
  it("forwards status='pending' from the body and returns the updated row with status='pending' (spec §1.2 / §3.4 / §11.4)", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 42, manufacturerUserId: "mu-1", email: "v@e.com", role: "admin", sessionId: "s1" },
    });
    const updatedRow: VendorListingRow = { ...pendingRow, price_amount: 1700, status: "pending" };
    mockUpdate.mockResolvedValueOnce(updatedRow);
    const { PUT } = await import("@/app/api/v1/vendor/listings/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor/listings/listing-1", {
      method: "PUT",
      body: JSON.stringify({ price_amount: 1700, status: "pending" }),
      headers: { "content-type": "application/json" },
    });
    const res = await PUT(req, { params: Promise.resolve({ id: "listing-1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.listing.status).toBe("pending");
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.anything(),
      "listing-1",
      42,
      expect.objectContaining({ price_amount: 1700, status: "pending" }),
    );
  });
});
