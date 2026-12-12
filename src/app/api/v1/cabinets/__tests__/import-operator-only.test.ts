/**
 * Operator-only refusal for POST /api/v1/cabinets/import (EBATT-647 Sprint 2).
 *
 * Sibling of import-export-routes.test.ts, which is at the 300-line cap: the
 * positive and non-admin cases stay there, and this file pins only the
 * platform-tenant boundary added by requirePlatformRole.
 *
 * Mock boundary mirrors the sibling: authenticateRequest is mocked,
 * importCabinets is a partial mock; requirePlatformRole / response / schemas
 * run REAL so the status and envelope assertions are meaningful.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { UserRole } from "@/lib/auth/types";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/cabinets/import-export", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/cabinets/import-export")
  >("@/lib/cabinets/import-export");
  return { ...actual, importCabinets: vi.fn() };
});

vi.mock("@/lib/cabinets/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cabinets/queries")>(
    "@/lib/cabinets/queries",
  );
  return { ...actual, listCabinets: vi.fn() };
});

import { POST } from "@/app/api/v1/cabinets/import/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { importCabinets } from "@/lib/cabinets/import-export";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

const mockAuth = vi.mocked(authenticateRequest);
const mockImportCabinets = vi.mocked(importCabinets);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

function setupCfContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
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

function authAs(
  role: UserRole,
  isOperatorStaff = true,
): void {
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

const IMPORT_URL = "http://localhost/api/v1/cabinets/import";
const SAMPLE_CSV = "name,category,width_mm,height_mm,depth_mm\nA,telecom,600,2000,600";

function rawReq(csv: string): NextRequest {
  return new NextRequest(IMPORT_URL, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: csv,
  });
}

const SUCCESS_RESULT = {
  type: "cabinets" as const,
  totalRows: 2,
  imported: 1,
  updated: 1,
  skipped: 0,
  errors: [],
  ignoredReviewStatus: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  setupCfContext();
});

afterEach(() => {
  clearCfContext();
});

describe("POST /api/v1/cabinets/import — operator-only boundary", () => {
  it("refuses a non-operator admin with the operator-only message", async () => {
    authAs("admin", false);
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockImportCabinets).not.toHaveBeenCalled();
  });

  it("admits an operator-staff admin on the same request", async () => {
    authAs("admin", true);
    mockImportCabinets.mockResolvedValue(SUCCESS_RESULT);
    const res = await POST(rawReq(SAMPLE_CSV));
    expect(res.status).toBe(200);
    expect((await res.json()).result.imported).toBe(1);
    expect(mockImportCabinets).toHaveBeenCalledTimes(1);
  });
});
