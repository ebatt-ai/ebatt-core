/**
 * EBATT-918 Sprint 2 — /api/credits/debug operator-staff gate.
 *
 * Mock boundary mirrors src/app/api/v1/cabinets/__tests__/import-operator-only.test.ts:
 * authenticateRequest is mocked; requirePlatformRole, OPERATOR_ONLY_ERROR, the route
 * module and the no-cache headers run REAL, so the status and body assertions are
 * meaningful. The retired owner-address allowlist is gone; T2.2 uses a fictitious
 * non-operator address (operator amendment 2), never the retired one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

import { GET } from "@/app/api/credits/debug/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.mocked(authenticateRequest);

const mockDb = { prepare: vi.fn() };

const CREDITS_ROWS = [
  {
    id: "c1",
    credits_granted: 10,
    credits_used: 2,
    credits_remaining: 8,
    credit_type: "purchased",
    expiry_date: null,
  },
];
const DOWNLOAD_ROWS = [
  {
    id: "d1",
    pdf_tier: "professional",
    credits_deducted: 1,
    credit_transaction_id: "t1",
    download_timestamp: "2026-01-01T00:00:00Z",
  },
];
const TRIGGER_SQL = "CREATE TRIGGER update_credits_remaining ...";
const AUTH_ERROR = "Authentication required. Please log in.";
const USER_ID = "u-admin-operator";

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
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

function authAs(
  role: UserRole,
  isOperatorStaff: boolean,
  email = "operator@ebatt.ai",
  userId = USER_ID,
): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId,
      email,
      tenantId: "ebatt",
      role,
      rateLimitTier: "enterprise",
      actor: {
        org: null,
        membershipRole: null,
        projectAccess: null,
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff,
      },
    },
    tenant: TENANT,
  });
}

function req(): NextRequest {
  return new NextRequest("http://localhost/api/credits/debug", {
    method: "GET",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("GET /api/credits/debug — operator-staff gate", () => {
  it("T2.1 answers 401 with a string error when authentication fails", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: AUTH_ERROR,
      status: 401,
    });

    const res = await GET(req());

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(body.error).toBe(AUTH_ERROR);
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("T2.2 refuses a signed-in non-operator with 403 before any data query", async () => {
    authAs("user", false, "former-owner@example.com", "u-former-owner");

    const res = await GET(req());

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("T2.3 refuses an admin who is not operator staff with OPERATOR_ONLY_ERROR", async () => {
    authAs("admin", false);

    const res = await GET(req());

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe(OPERATOR_ONLY_ERROR);
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it("T2.4 admits an operator-staff admin and returns the diagnostics payload", async () => {
    authAs("admin", true);
    const creditsAll = vi.fn().mockResolvedValue({ results: CREDITS_ROWS });
    const creditsBind = vi.fn().mockReturnValue({ all: creditsAll });
    const downloadsAll = vi.fn().mockResolvedValue({ results: DOWNLOAD_ROWS });
    const downloadsBind = vi.fn().mockReturnValue({ all: downloadsAll });
    const triggerFirst = vi.fn().mockResolvedValue({ sql: TRIGGER_SQL });
    mockDb.prepare
      .mockReturnValueOnce({ bind: creditsBind })
      .mockReturnValueOnce({ bind: downloadsBind })
      .mockReturnValueOnce({ first: triggerFirst });

    const res = await GET(req());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.credits).toEqual(CREDITS_ROWS);
    expect(body.recentDownloads).toEqual(DOWNLOAD_ROWS);
    expect(body.triggerExists).toBe(true);
    expect(body.triggerSql).toBe(TRIGGER_SQL);
    expect(creditsBind).toHaveBeenCalledWith(USER_ID);
    expect(downloadsBind).toHaveBeenCalledWith(USER_ID);
    expect(mockDb.prepare).toHaveBeenCalledTimes(3);
  });
});
