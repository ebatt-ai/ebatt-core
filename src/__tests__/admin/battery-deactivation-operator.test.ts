/**
 * Operator-only gate for the battery deactivate/reactivate admin routes
 * (EBATT-647 Sprint 2).
 *
 * The routes had no route-level test before this file: the query layer was
 * covered by src/lib/batteries/__tests__/deactivation-queries.test.ts.
 * requirePlatformRole runs REAL, so the status/envelope assertions are the
 * boundary itself, with setBatteryDeactivated mocked out.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";
import { OPERATOR_ONLY_ERROR, requireRole } from "@/lib/api/authorization";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  setBatteryDeactivated: vi.fn(),
}));

vi.mock("@/lib/ai/cache", () => ({
  bumpCatalogVersion: vi.fn().mockResolvedValue(1),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { setBatteryDeactivated } from "@/lib/batteries/queries";

const mockAuth = vi.mocked(authenticateRequest);
const mockSetDeactivated = vi.mocked(setBatteryDeactivated);

const ENV = { DB: {}, AI_CACHE: {} };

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

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: ENV };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authAs(role: UserRole, isOperatorStaff: boolean): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: `u-${role}-${isOperatorStaff ? "operator" : "non-operator"}`,
      email: "admin@ebatt.ai",
      tenantId: "ebatt",
      role,
      rateLimitTier: "enterprise",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
    tenant: TENANT,
  });
}

interface RouteCase {
  name: string;
  deactivated: boolean;
  load: () => Promise<{
    POST: (
      request: NextRequest,
      ctx: { params: Promise<{ id: string }> },
    ) => Promise<Response>;
  }>;
}

const ROUTES: RouteCase[] = [
  {
    name: "deactivate",
    deactivated: true,
    load: () => import("@/app/api/v1/admin/batteries/[id]/deactivate/route"),
  },
  {
    name: "reactivate",
    deactivated: false,
    load: () => import("@/app/api/v1/admin/batteries/[id]/reactivate/route"),
  },
];

function post(): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/admin/batteries/7/deactivate", {
    method: "POST",
  });
}

const PARAMS = { params: Promise.resolve({ id: "7" }) };

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
  mockSetDeactivated.mockResolvedValue({ changes: 1, deactivated_at: 1700000000 });
});

afterEach(() => {
  clearCfContext();
});

describe.each(ROUTES)("$name battery — operator-only boundary", ({ deactivated, load }) => {
  it("admits an operator-staff super_admin and calls the query layer", async () => {
    authAs("super_admin", true);
    const { POST } = await load();
    const res = await POST(post(), PARAMS);
    expect(res.status).toBe(200);
    expect(mockSetDeactivated).toHaveBeenCalledTimes(1);
    expect(mockSetDeactivated.mock.calls[0][1]).toBe(7);
    expect(mockSetDeactivated.mock.calls[0][2]).toBe(deactivated);
  });

  it("refuses a non-operator super_admin with the operator-only message", async () => {
    authAs("super_admin", false);
    const { POST } = await load();
    const res = await POST(post(), PARAMS);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockSetDeactivated).not.toHaveBeenCalled();
  });

  it("keeps the role-hierarchy message for an operator-staff admin", async () => {
    authAs("admin", true);
    const { POST } = await load();
    const res = await POST(post(), PARAMS);
    expect(res.status).toBe(403);
    const body = await res.json();
    const expected = requireRole({ role: "admin" }, "super_admin");
    expect(expected.authorized).toBe(false);
    if (!expected.authorized) expect(body.error.message).toBe(expected.error);
    expect(mockSetDeactivated).not.toHaveBeenCalled();
  });
});
