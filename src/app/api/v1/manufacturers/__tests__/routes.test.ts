/**
 * Route-level tests for GET /api/v1/manufacturers (EBATT-022 Sprint 2).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getManufacturers } from "@/lib/batteries/queries";
import { resolveTenant } from "@/lib/api/tenant";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetManufacturers = vi.mocked(getManufacturers);
const mockResolveTenant = vi.mocked(resolveTenant);

const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

beforeEach(() => {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
  vi.clearAllMocks();
  mockResolveTenant.mockResolvedValue({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>",
    replyToEmail: "support@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "eBatt.ai",
    sourceSite: "ebatt.ai",
  });
});

afterEach(() => {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
  vi.restoreAllMocks();
});

function authSuccess(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "ebatt",
      rateLimitTier: "free",
      role: "user",
    },
    tenant: {
      id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
      cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
      fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
      stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
    },
  });
}

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: "Authentication required",
    status: 401,
  });
}

describe("GET /api/v1/manufacturers", () => {
  let GET: typeof import("../route").GET;

  beforeEach(async () => {
    const mod = await import("../route");
    GET = mod.GET;
  });

  it("should return list of manufacturers", async () => {
    authSuccess();
    mockGetManufacturers.mockResolvedValue([
      { id: 1, name: "EverExceed", country: "China", website_url: "https://www.everexceed.com" },
    ]);

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.manufacturers).toHaveLength(1);
    expect(body.result.manufacturers[0].name).toBe("EverExceed");
  });

  it("should return empty array when no manufacturers exist", async () => {
    authSuccess();
    mockGetManufacturers.mockResolvedValue([]);

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    const response = await GET(request);
    const body = await response.json();

    expect(body.result.manufacturers).toHaveLength(0);
  });

  it("should return 401 for unauthenticated requests", async () => {
    authFailure();

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
  });

  it("should include Cache-Control: no-store header", async () => {
    authSuccess();
    mockGetManufacturers.mockResolvedValue([]);

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    const response = await GET(request);

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should include EBATT-022 standard in metadata", async () => {
    authSuccess();
    mockGetManufacturers.mockResolvedValue([]);

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    const response = await GET(request);
    const body = await response.json();

    expect(body.metadata.standard).toBe("EBATT-022");
  });

  it("should thread resolved tenant id to getManufacturers", async () => {
    authSuccess();
    mockGetManufacturers.mockResolvedValue([]);

    const request = new NextRequest("https://ebatt.ai/api/v1/manufacturers");
    await GET(request);

    expect(mockGetManufacturers).toHaveBeenCalledWith(mockDb, "ebatt");
  });
});
