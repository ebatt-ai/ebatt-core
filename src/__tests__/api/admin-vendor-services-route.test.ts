/**
 * Admin vendor-services PATCH route tests (EBATT-231 Sprint 4, spec §5 Sprint 4).
 * The route file `src/app/api/v1/admin/vendor-services/[id]/route.ts` was created
 * in EBATT-228b Sprint 1 (commit 40098de6) but no test coverage shipped with it.
 * Sprint 4 adds that coverage per SPEC.md §5 Sprint 4 test-case list.
 *
 * 5 cases:
 * (1) PATCH without session → 401
 * (2) PATCH as non-admin user role → 403 (via requireRole)
 * (3) PATCH {action:'approve'} as admin → 200, approveService called with id
 * (4) PATCH {action:'reject', reason:'…'} as admin → 200, rejectService called with id+reason
 * (5) PATCH {action:'reject'} (no reason) as admin → 400 (Zod discriminated-union fail)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import type { VendorServiceRow } from "@/lib/vendor-listings/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/services-queries", () => ({
  approveService: vi.fn(),
  rejectService: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  approveService,
  rejectService,
} from "@/lib/vendor-listings/services-queries";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockApprove = approveService as ReturnType<typeof vi.fn>;
const mockReject = rejectService as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const approvedRow: VendorServiceRow = {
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

const rejectedRow: VendorServiceRow = {
  ...approvedRow,
  status: "rejected",
  rejection_reason: "missing certifications",
};

const adminContext = {
  authMethod: "session" as const,
  userId: "u-admin-1",
  email: "admin@ebatt.ai",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: {
    org: null, membershipRole: null, projectAccess: null,
    canSeeCost: false, capabilities: [], isOperatorStaff: true,
  },
};

const userContext = {
  ...adminContext,
  userId: "u-user-1",
  email: "user@ebatt.ai",
  role: "user" as const,
};

const tenant = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
};

const params = Promise.resolve({ id: "svc-1" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/admin/vendor-services/[id]", () => {
  it("returns 401 when authenticateRequest fails", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({ action: "approve" }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(401);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockReject).not.toHaveBeenCalled();
  });

  it("returns 403 when caller is authenticated but role is 'user' (not admin)", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: userContext,
      tenant,
    });
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({ action: "approve" }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(403);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockReject).not.toHaveBeenCalled();
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        ...adminContext,
        actor: { ...adminContext.actor, isOperatorStaff: false },
      },
      tenant,
    });
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({ action: "approve" }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockReject).not.toHaveBeenCalled();
  });

  it("returns 200 + calls approveService when admin sends {action:'approve'}", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: adminContext,
      tenant,
    });
    mockApprove.mockResolvedValueOnce(approvedRow);
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({ action: "approve" }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.service.id).toBe("svc-1");
    expect(data.result.service.status).toBe("active");
    expect(mockApprove).toHaveBeenCalledWith(expect.anything(), "svc-1");
    expect(mockReject).not.toHaveBeenCalled();
  });

  it("returns 200 + calls rejectService(id, reason) when admin sends {action:'reject', reason}", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: adminContext,
      tenant,
    });
    mockReject.mockResolvedValueOnce(rejectedRow);
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({
          action: "reject",
          reason: "missing certifications",
        }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.service.status).toBe("rejected");
    expect(data.result.service.rejection_reason).toBe(
      "missing certifications",
    );
    expect(mockReject).toHaveBeenCalledWith(
      expect.anything(),
      "svc-1",
      "missing certifications",
    );
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it("returns 400 when admin sends {action:'reject'} without a reason (Zod discriminated-union)", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: adminContext,
      tenant,
    });
    const { PATCH } = await import(
      "@/app/api/v1/admin/vendor-services/[id]/route"
    );
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/vendor-services/svc-1",
      {
        method: "PATCH",
        body: JSON.stringify({ action: "reject" }),
        headers: { "content-type": "application/json" },
      },
    );
    const res = await PATCH(req, { params });
    expect(res.status).toBe(400);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockReject).not.toHaveBeenCalled();
  });
});
