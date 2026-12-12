/**
 * Route tests for GET|PATCH /api/v1/admin/design-reviews (EBATT-882 Sprint 4,
 * plan §14.5). Mock boundary: authenticateRequest and the two admin query
 * functions only; requirePlatformRole and the response envelope run for real
 * (the dc-systems review-queue harness). Green mocks are not edge evidence:
 * §14.6's probe exercises the route against a real preview.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/design-review/admin-queries", () => ({
  listAllDesignReviewOrders: vi.fn(),
  updateDesignReviewOrderStatus: vi.fn(),
}));

import { GET, PATCH } from "@/app/api/v1/admin/design-reviews/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  listAllDesignReviewOrders,
  updateDesignReviewOrderStatus,
} from "@/lib/design-review/admin-queries";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);
const mockList = vi.mocked(listAllDesignReviewOrders);
const mockUpdate = vi.mocked(updateDesignReviewOrderStatus);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(env: Record<string, unknown> = { DB: mockDb }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai",
  name: "eBatt.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ai",
};

const OPERATOR_ORG = {
  id: OPERATOR_ORG_ID,
  slug: "ebatt",
  kind: "operator" as const,
  name: "eBatt.ai",
};
const KERERU = {
  id: "org_kereru",
  slug: "kereru",
  kind: "business" as const,
  name: "Kereru Power",
};

interface AuthOptions {
  userId: string;
  role?: UserRole;
  org?: typeof OPERATOR_ORG | typeof KERERU;
  membershipRole?: MembershipRole;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions): void {
  const org = options.org ?? KERERU;
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: options.userId,
      email: "operator@ebatt.example",
      tenantId: "ebatt",
      role: options.role ?? "admin",
      rateLimitTier: "pro",
      actor: {
        org,
        membershipRole: options.membershipRole ?? "owner",
        projectAccess: "all",
        canSeeCost: true,
        capabilities: options.capabilities ?? [],
        isOperatorStaff: options.isOperatorStaff ?? true,
      },
    },
    tenant: TENANT,
  });
}

function authFail(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status: 401,
  });
}

const URL = "http://localhost/api/v1/admin/design-reviews";

function get(): NextRequest {
  return new NextRequest(URL, { method: "GET" });
}

function patch(body: string): NextRequest {
  return new NextRequest(URL, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body,
  });
}

const ORDER = {
  id: "dro_test",
  scope: "single_system" as const,
  priceMinor: null,
  currency: "USD",
  status: "requested" as const,
  termsVersion: "draft-0",
  termsAcceptedAt: "2026-01-01T00:00:00.000Z",
  notes: null,
  createdAt: "2026-01-01 00:00:00",
  updatedAt: "2026-01-01 00:00:00",
  userEmail: "a@ebatt882.invalid",
};

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("GET|PATCH /api/v1/admin/design-reviews", () => {
  it("should refuse a missing session on both methods", async () => {
    authFail();
    expect((await GET(get())).status).toBe(401);
    expect((await PATCH(patch(JSON.stringify({ id: "dro_test", status: "in_review" })))).status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should refuse a user role on both methods", async () => {
    authAs({ userId: "u-user", role: "user", isOperatorStaff: false });
    let response = await GET(get());
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );
    response = await PATCH(patch(JSON.stringify({ id: "dro_test", status: "in_review" })));
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action requires admin role. Your current role is user.",
    );
    expect(mockList).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should refuse an admin outside the operator org on both methods", async () => {
    authAs({ userId: "u-pba", role: "admin", isOperatorStaff: false });
    let response = await GET(get());
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
    response = await PATCH(patch(JSON.stringify({ id: "dro_test", status: "in_review" })));
    expect(response.status).toBe(403);
    expect((await json(response)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
    expect(mockList).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should list every order for an operator", async () => {
    authAs({ userId: "u-op", role: "admin", org: OPERATOR_ORG, isOperatorStaff: true });
    mockList.mockResolvedValue([ORDER]);
    const response = await GET(get());
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result.orders).toEqual([ORDER]);
    expect(mockList).toHaveBeenCalledWith(mockDb);
  });

  it("should update an order's status for an operator", async () => {
    authAs({ userId: "u-op", role: "admin", org: OPERATOR_ORG, isOperatorStaff: true });
    mockUpdate.mockResolvedValue(true);
    const response = await PATCH(patch(JSON.stringify({ id: "dro_test", status: "in_review" })));
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.result).toEqual({ id: "dro_test", status: "in_review" });
    expect(body.metadata.standard).toBe("EBATT-882");
    expect(mockUpdate).toHaveBeenCalledWith(mockDb, "dro_test", "in_review");
  });

  it("should reject an unknown status before touching the database", async () => {
    authAs({ userId: "u-op", role: "admin", org: OPERATOR_ORG, isOperatorStaff: true });
    const response = await PATCH(patch(JSON.stringify({ id: "dro_test", status: "paid" })));
    expect(response.status).toBe(400);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("should answer 404 when the order id is unknown", async () => {
    authAs({ userId: "u-op", role: "admin", org: OPERATOR_ORG, isOperatorStaff: true });
    mockUpdate.mockResolvedValue(false);
    const response = await PATCH(patch(JSON.stringify({ id: "dro_missing", status: "in_review" })));
    expect(response.status).toBe(404);
    expect((await json(response)).error.message).toBe("Unknown order");
  });

  it("should answer 503 without a DB binding and before auth", async () => {
    setupCfContext({});
    expect((await GET(get())).status).toBe(503);
    expect((await PATCH(patch(JSON.stringify({ id: "dro_test", status: "in_review" })))).status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });
});
