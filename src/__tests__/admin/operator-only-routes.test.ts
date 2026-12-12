/**
 * EBATT-647 Sprint 3, operator amendment 4: the five platform-global admin
 * routes that had no route test of their own before this sprint.
 *
 * For each route: a kereru-home admin gets 403 with OPERATOR_ONLY_ERROR and
 * none of the route's data functions run; an ebatt-home admin is not refused
 * 403 (the success shape is owned by the existing per-route tests where they
 * exist — this file only pins the guard).
 *
 * The ebatt-home case may return 404/500 because the data mocks are inert; it
 * asserts only `status !== 403` by the amendment's wording.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// The approve route imports `@/lib/credits/seeding-window`, which is `server-only`.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/cabinets/pending-queries", () => ({
  approveCabinet: vi.fn(),
  rejectCabinet: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/registration-queries", () => ({
  approveRegistration: vi.fn(),
  rejectRegistration: vi.fn(),
  getManufacturerUser: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/magic-link", () => ({
  initiateManufacturerLogin: vi.fn(),
}));

vi.mock("@/lib/manufacturer-auth/registration-emails", () => ({
  sendRegistrationApprovalEmail: vi.fn(),
  sendRegistrationRejectionEmail: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/listings-queries", () => ({
  listPendingListings: vi.fn(),
  approveListing: vi.fn(),
  rejectListing: vi.fn(),
}));

vi.mock("@/lib/vendor-listings/services-queries", () => ({
  listPendingServices: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { approveCabinet, rejectCabinet } from "@/lib/cabinets/pending-queries";
import {
  approveRegistration,
  rejectRegistration,
} from "@/lib/manufacturer-auth/registration-queries";
import {
  listPendingListings,
  approveListing,
  rejectListing,
} from "@/lib/vendor-listings/listings-queries";
import { listPendingServices } from "@/lib/vendor-listings/services-queries";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockApproveCabinet = approveCabinet as ReturnType<typeof vi.fn>;
const mockRejectCabinet = rejectCabinet as ReturnType<typeof vi.fn>;
const mockApproveRegistration = approveRegistration as ReturnType<typeof vi.fn>;
const mockRejectRegistration = rejectRegistration as ReturnType<typeof vi.fn>;
const mockListPendingListings = listPendingListings as ReturnType<typeof vi.fn>;
const mockApproveListing = approveListing as ReturnType<typeof vi.fn>;
const mockRejectListing = rejectListing as ReturnType<typeof vi.fn>;
const mockListPendingServices = listPendingServices as ReturnType<typeof vi.fn>;

const mockPrepare = vi.fn();

function adminContext(isOperatorStaff: boolean) {
  return {
    authMethod: "session" as const,
    userId: "u-admin-1",
    email: "admin@ebatt.ai",
    tenantId: "kereru",
    role: "admin" as const,
    rateLimitTier: "enterprise" as const,
    actor: {
      org: null, membershipRole: null, projectAccess: null,
      canSeeCost: false, capabilities: [], isOperatorStaff,
    },
  };
}

const tenant = {
  id: "kereru",
  domain: "kereru.example",
  corsOrigin: "https://kereru.example",
};

interface RouteCase {
  name: string;
  method: "GET" | "POST" | "PATCH";
  url: string;
  body?: unknown;
  params?: { params: Promise<{ id: string }> };
  load: () => Promise<Record<string, unknown>>;
  notCalled: () => ReturnType<typeof vi.fn>[];
}

const cases: RouteCase[] = [
  {
    name: "POST /api/v1/admin/cabinets/approve",
    method: "POST",
    url: "https://kereru.example/api/v1/admin/cabinets/approve",
    body: { pendingId: "p-1", action: "approve" },
    load: () => import("@/app/api/v1/admin/cabinets/approve/route"),
    notCalled: () => [mockApproveCabinet, mockRejectCabinet],
  },
  {
    name: "POST /api/v1/admin/manufacturers/[id]/approve",
    method: "POST",
    url: "https://kereru.example/api/v1/admin/manufacturers/1/approve",
    params: { params: Promise.resolve({ id: "1" }) },
    load: () => import("@/app/api/v1/admin/manufacturers/[id]/approve/route"),
    notCalled: () => [mockApproveRegistration],
  },
  {
    name: "POST /api/v1/admin/manufacturers/[id]/reject",
    method: "POST",
    url: "https://kereru.example/api/v1/admin/manufacturers/1/reject",
    body: { reason: "probe" },
    params: { params: Promise.resolve({ id: "1" }) },
    load: () => import("@/app/api/v1/admin/manufacturers/[id]/reject/route"),
    notCalled: () => [mockRejectRegistration],
  },
  {
    name: "GET /api/v1/admin/vendor-listings",
    method: "GET",
    url: "https://kereru.example/api/v1/admin/vendor-listings",
    load: () => import("@/app/api/v1/admin/vendor-listings/route"),
    notCalled: () => [
      mockListPendingListings,
      mockListPendingServices,
      mockPrepare,
    ],
  },
  {
    name: "PATCH /api/v1/admin/vendor-listings/[id]",
    method: "PATCH",
    url: "https://kereru.example/api/v1/admin/vendor-listings/1",
    body: { action: "approve" },
    params: { params: Promise.resolve({ id: "1" }) },
    load: () => import("@/app/api/v1/admin/vendor-listings/[id]/route"),
    notCalled: () => [mockApproveListing, mockRejectListing],
  },
];

function buildRequest(c: RouteCase): NextRequest {
  if (c.method === "GET") return new NextRequest(c.url);
  return new NextRequest(c.url, {
    method: c.method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(c.body ?? {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: { prepare: mockPrepare } },
  };
});

describe.each(cases)("$name", (c) => {
  it("refuses a non-operator admin with the operator-only message", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: adminContext(false),
      tenant,
    });
    const mod = await c.load();
    const handler = mod[c.method] as (
      req: NextRequest,
      ctx?: { params: Promise<{ id: string }> },
    ) => Promise<Response>;
    const res = c.params
      ? await handler(buildRequest(c), c.params)
      : await handler(buildRequest(c));

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    for (const fn of c.notCalled()) expect(fn).not.toHaveBeenCalled();
  });

  it("does not refuse an operator-staff admin", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: adminContext(true),
      tenant,
    });
    const mod = await c.load();
    const handler = mod[c.method] as (
      req: NextRequest,
      ctx?: { params: Promise<{ id: string }> },
    ) => Promise<Response>;
    const res = c.params
      ? await handler(buildRequest(c), c.params)
      : await handler(buildRequest(c));

    expect(res.status).not.toBe(403);
  });
});
