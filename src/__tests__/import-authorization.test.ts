/**
 * Tests for admin-only gating on POST /api/v1/batteries/import (EBATT-015 Sprint 1).
 * Verifies that non-admin users get 403, admin users get through to import logic.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", async () => ({
  requestTenant: (await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  )).requestTenant,
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock import engine (not testing import logic, just authorization)
const mockImportBatteries = vi.fn();
vi.mock("@/lib/import-export/import-engine", () => ({
  importBatteries: (...args: unknown[]) => mockImportBatteries(...args),
  importDischargeRates: vi.fn(),
}));

// Mock tenant resolver
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));

// Mock session
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function getImportRoute(): Promise<{
  POST: (req: NextRequest) => Promise<Response>;
}> {
  return await import("@/app/api/v1/batteries/import/route");
}

function makeRequest(): NextRequest {
  return new NextRequest(
    "https://ebatt.ai/api/v1/batteries/import?type=batteries",
    {
      method: "POST",
      body: "manufacturer,model_name,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,length_mm,width_mm,height_mm\nTest,M1,VRLA,12,6,100,407,173,210",
      headers: { "Content-Type": "text/csv" },
    },
  );
}

describe("POST /api/v1/batteries/import — authorization", () => {
  it("should return 403 for user role", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-1",
        email: "test@example.com",
        tenantId: "ebatt",
        role: "user",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const { POST } = await getImportRoute();
    const response = await POST(makeRequest());

    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toContain("admin");
  });

  it("should pass authorization for admin role", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-1",
        email: "admin@example.com",
        tenantId: "ebatt",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    mockImportBatteries.mockResolvedValueOnce({
      type: "batteries",
      totalRows: 1,
      imported: 1,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    expect(mockImportBatteries).toHaveBeenCalledTimes(1);
  });

  it("should pass authorization for super_admin role", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-1",
        email: "superadmin@example.com",
        tenantId: "ebatt",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: true,
        },
        role: "super_admin",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    mockImportBatteries.mockResolvedValueOnce({
      type: "batteries",
      totalRows: 1,
      imported: 1,
      updated: 0,
      skipped: 0,
      errors: [],
    });

    const { POST } = await getImportRoute();
    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "kereru-admin-1",
        email: "admin@kereru.example",
        tenantId: "kereru",
        actor: {
          org: null, membershipRole: null, projectAccess: null,
          canSeeCost: false, capabilities: [], isOperatorStaff: false,
        },
        role: "admin",
        rateLimitTier: "free",
      },
      tenant: {
        id: "kereru",
        domain: "kereru.example",
        corsOrigin: "https://kereru.example",
      },
    });

    const { POST } = await getImportRoute();
    const response = await POST(makeRequest());

    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockImportBatteries).not.toHaveBeenCalled();
  });

  it("should return 403 error matching API error format", async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: "session",
        userId: "user-1",
        email: "regular@example.com",
        tenantId: "ebatt",
        role: "user",
        rateLimitTier: "free",
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const { POST } = await getImportRoute();
    const response = await POST(makeRequest());

    const data = await response.json();
    expect(data).toHaveProperty("success", false);
    expect(data).toHaveProperty("error");
    expect(data.error).toHaveProperty("type", "authorization_error");
    expect(data.error).toHaveProperty("message");
    expect(data).toHaveProperty("metadata");
    expect(data.metadata).toHaveProperty("requestId");
  });
});
