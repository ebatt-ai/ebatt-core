/**
 * PATCH /api/v1/vendor-leads/[id]/status route tests (EBATT-229b Sprint 2,
 * spec §8.1.B). Mirrors the mock-and-stub pattern of vendor-leads-routes.test.ts:
 * `authenticateManufacturerRequest` and `updateLeadStatus` are vitest-mocked,
 * so the route's HTTP-status mapping is exercised without a real D1.
 *
 *   1. new → viewed PATCH 200 sets viewed_at
 *   2. viewed → contacted PATCH 200 sets contacted_at, preserves viewed_at
 *   3. cross-vendor PATCH → 404 lead_not_found (honest-404 §2.3)
 *   4. invalid status enum → 422
 *   5. missing lead → 404 (same response as cross-vendor)
 *   6. re-PATCH 'viewed' idempotent — viewed_at preserved by COALESCE
 *   7. unauthenticated PATCH → 401
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { VendorLeadSummary } from "@/lib/vendor-listings/types";

vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: vi.fn(),
}));
vi.mock("@/lib/vendor-listings/services-queries", () => ({
  updateLeadStatus: vi.fn(),
}));

import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { updateLeadStatus } from "@/lib/vendor-listings/services-queries";

const mockMfrAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockUpdate = updateLeadStatus as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const okAuth = {
  success: true as const,
  context: {
    manufacturerId: 1,
    manufacturerUserId: "mu-1",
    email: "v1@e.com",
    role: "admin" as const,
    sessionId: "s1",
  },
};

const baseLead: VendorLeadSummary = {
  id: "lead-1",
  vendor_id: 1,
  trigger_type: "calculator_match",
  system_spec_json: "{}",
  location_summary_json: "{}",
  status: "new",
  created_at: 1_700_000_000,
  viewed_at: null,
  contacted_at: null,
  unlocked_at: null,
};

function patchReq(id: string, body: unknown): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/v1/vendor-leads/${id}/status`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/vendor-leads/[id]/status", () => {
  it("new → viewed PATCH 200 sets viewed_at", async () => {
    mockMfrAuth.mockResolvedValueOnce(okAuth);
    mockUpdate.mockResolvedValueOnce({ ...baseLead, status: "viewed", viewed_at: 1_715_000_000 });
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-1", { status: "viewed" }), {
      params: Promise.resolve({ id: "lead-1" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.lead.status).toBe("viewed");
    expect(typeof data.result.lead.viewed_at).toBe("number");
    expect(data.result.lead.viewed_at).toBeGreaterThan(0);
    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), "lead-1", 1, "viewed");
  });

  it("viewed → contacted PATCH 200 sets contacted_at, preserves viewed_at", async () => {
    const t1 = 1_715_000_000;
    mockMfrAuth.mockResolvedValueOnce(okAuth);
    mockUpdate.mockResolvedValueOnce({
      ...baseLead, status: "contacted", viewed_at: t1, contacted_at: 1_715_999_999,
    });
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-1", { status: "contacted" }), {
      params: Promise.resolve({ id: "lead-1" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.lead.viewed_at).toBe(t1);
    expect(data.result.lead.contacted_at).toBeGreaterThan(0);
    expect(data.result.lead.status).toBe("contacted");
  });

  it("cross-vendor PATCH → 404 lead_not_found (honest-404)", async () => {
    mockMfrAuth.mockResolvedValueOnce({
      ...okAuth, context: { ...okAuth.context, manufacturerId: 2 },
    });
    mockUpdate.mockResolvedValueOnce(null);
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-of-vendor-1", { status: "declined" }), {
      params: Promise.resolve({ id: "lead-of-vendor-1" }),
    });
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toBe("lead_not_found");
    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), "lead-of-vendor-1", 2, "declined");
  });

  it("invalid status enum → 422", async () => {
    mockMfrAuth.mockResolvedValueOnce(okAuth);
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-1", { status: "maybe" }), {
      params: Promise.resolve({ id: "lead-1" }),
    });
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(data.error.message).toBe("invalid_status");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("missing lead → 404 (same response as cross-vendor)", async () => {
    mockMfrAuth.mockResolvedValueOnce(okAuth);
    mockUpdate.mockResolvedValueOnce(null);
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("does-not-exist", { status: "viewed" }), {
      params: Promise.resolve({ id: "does-not-exist" }),
    });
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error.message).toBe("lead_not_found");
  });

  it("re-PATCH 'viewed' is idempotent — viewed_at preserved by COALESCE", async () => {
    const t1 = 1_715_000_000;
    mockMfrAuth.mockResolvedValueOnce(okAuth);
    // Simulate the COALESCE behaviour: even on a re-PATCH, the helper returns
    // the original viewed_at unchanged.
    mockUpdate.mockResolvedValueOnce({ ...baseLead, status: "viewed", viewed_at: t1 });
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-1", { status: "viewed" }), {
      params: Promise.resolve({ id: "lead-1" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.lead.viewed_at).toBe(t1);
  });

  it("unauthenticated PATCH → 401", async () => {
    mockMfrAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required.",
      status: 401,
    });
    const { PATCH } = await import("@/app/api/v1/vendor-leads/[id]/status/route");
    const res = await PATCH(patchReq("lead-1", { status: "viewed" }), {
      params: Promise.resolve({ id: "lead-1" }),
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
