/**
 * Vendor-leads REST route tests (EBATT-229a Sprint 2, spec §8.1.B).
 * (a) anon POST /vendor-leads → 200, user_id stored as NULL
 * (b) authed POST /vendor-leads → 200, user_id = auth context userId
 * (c) POST /vendor-leads/[id]/unlock without manufacturer cookie → 401
 * (d) POST /vendor-leads/[id]/unlock with mismatched manufacturerId → 403,
 *     `unlockVendorLead` short-circuits before any credit SQL (verified in
 *     leads-write-queries.test.ts Sprint 1 case "cross-vendor unlock").
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { VendorLeadRow } from "@/lib/vendor-listings/types";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
  requestTenant: (auth: { tenant: unknown }) => auth.tenant,
}));
vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));
vi.mock("@/lib/vendor-listings/leads-write-queries", () => ({
  insertVendorLead: vi.fn(),
  unlockVendorLead: vi.fn(),
}));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import {
  insertVendorLead,
  unlockVendorLead,
} from "@/lib/vendor-listings/leads-write-queries";

const mockAnonAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockMfrAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockInsert = insertVendorLead as ReturnType<typeof vi.fn>;
const mockUnlock = unlockVendorLead as ReturnType<typeof vi.fn>;

// D1 stub: vendor existence SELECT returns {x:1}; everything else returns null.
function makeDbStub() {
  const prepare = vi.fn((_sql: string) => {
    const stmt = {
      bind: vi.fn(() => stmt),
      first: vi.fn(async () => ({ x: 1 })),
      all: vi.fn(async () => ({ results: [] })),
      run: vi.fn(async () => ({ success: true, meta: { changes: 0 } })),
    };
    return stmt;
  });
  return { prepare };
}

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: makeDbStub() },
};

const validBody = {
  vendorId: 1,
  triggerType: "calculator_match",
  systemSpec: { pv_kw: 5, battery_kwh: 10 },
  locationSummary: { country: "NZ", region: "NI", suburb: "Auckland" },
  contactDetails: { name: "Tester", email: "t@example.com" },
};

const insertedRow: VendorLeadRow = {
  id: "lead-uuid-1",
  vendor_id: 1,
  user_id: null,
  trigger_type: "calculator_match",
  system_spec_json: JSON.stringify(validBody.systemSpec),
  location_summary_json: JSON.stringify(validBody.locationSummary),
  contact_details_json: JSON.stringify(validBody.contactDetails),
  contact_preference: null,
  status: "new",
  unlocked_at: null,
  created_at: 1_700_000_000,
  viewed_at: null,
  contacted_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  _resetRollingWindow();
  // Reset prepare stub (vendor existence check should always pass).
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: makeDbStub() },
  };
});

describe("POST /api/v1/vendor-leads (anon-allowed)", () => {
  it("anon caller: succeeds and forwards user_id=null to insertVendorLead", async () => {
    mockAnonAuth.mockResolvedValueOnce({
      success: true,
      anon: true,
      context: { authMethod: "anon", tenantId: "ebatt", anonId: "anon-xyz" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });
    mockInsert.mockResolvedValueOnce(insertedRow);
    const { POST } = await import("@/app/api/v1/vendor-leads/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor-leads", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.1" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(typeof data.result.leadId).toBe("string");
    expect(data.result.status).toBe("new");
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ vendorId: 1, userId: null }),
    );
  });

  it("authed caller: forwards userId from auth context to insertVendorLead", async () => {
    mockAnonAuth.mockResolvedValueOnce({
      success: true,
      anon: false,
      context: {
        authMethod: "session",
        userId: "user-42",
        email: "u@e.com",
        tenantId: "ebatt",
        role: "user",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });
    mockInsert.mockResolvedValueOnce({ ...insertedRow, user_id: "user-42" });
    const { POST } = await import("@/app/api/v1/vendor-leads/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor-leads", {
      method: "POST",
      body: JSON.stringify(validBody),
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.2" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockInsert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ vendorId: 1, userId: "user-42" }),
    );
  });
});

describe("POST /api/v1/vendor-leads/[id]/unlock", () => {
  it("returns 401 without manufacturer cookie", async () => {
    mockMfrAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required.",
      status: 401,
    });
    const { POST } = await import("@/app/api/v1/vendor-leads/[id]/unlock/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor-leads/lead-1/unlock", {
      method: "POST",
    });
    const res = await POST(req, { params: Promise.resolve({ id: "lead-1" }) });
    expect(res.status).toBe(401);
    expect(mockUnlock).not.toHaveBeenCalled();
  });

  it("returns 403 wrong_vendor when manufacturerId mismatches lead's vendor_id (no credit-debit)", async () => {
    mockMfrAuth.mockResolvedValueOnce({
      success: true,
      context: {
        manufacturerId: 2,
        manufacturerUserId: "mu-2",
        email: "v2@e.com",
        role: "admin",
        sessionId: "s1",
      },
    });
    mockUnlock.mockResolvedValueOnce({ ok: false, reason: "wrong_vendor" });
    const { POST } = await import("@/app/api/v1/vendor-leads/[id]/unlock/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/vendor-leads/lead-of-vendor-1/unlock", {
      method: "POST",
    });
    const res = await POST(req, { params: Promise.resolve({ id: "lead-of-vendor-1" }) });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toBe("wrong_vendor");
    expect(mockUnlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "lead-of-vendor-1",
      2,
    );
  });
});
