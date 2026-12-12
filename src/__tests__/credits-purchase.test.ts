/**
 * Tests for POST /api/credits/purchase endpoint
 *
 * Mocks: getCurrentUser, createStripeClient (with createCreditPackCheckout)
 * Mocks: globalThis cloudflare context for D1 env access
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock dependencies before importing the route
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@/lib/stripe", () => ({
  createStripeClient: vi.fn(),
}));

vi.mock("@/lib/build-version", () => ({
  BUILD_VERSION: "test-version",
}));

vi.mock("@/lib/credits/tenant-waiver", () => ({
  creditsWaivedForRequest: vi.fn(),
}));

import { POST, GET } from "@/app/api/credits/purchase/route";
import { getCurrentUser } from "@/lib/auth/session";
import { createStripeClient } from "@/lib/stripe";
import { creditsWaivedForRequest } from "@/lib/credits/tenant-waiver";

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockCreateStripeClient = vi.mocked(createStripeClient);
const mockCreditsWaived = vi.mocked(creditsWaivedForRequest);

// Mock D1 database
const mockDB = {
  prepare: vi.fn().mockReturnThis(),
  bind: vi.fn().mockReturnThis(),
  first: vi.fn(),
  run: vi.fn(),
  all: vi.fn(),
};

// Mock Stripe client
const mockStripeClient = {
  createCreditPackCheckout: vi.fn(),
};

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("https://ebatt.ai/api/credits/purchase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function setupCloudflareContext(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDB },
  };
}

function clearCloudflareContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCreditsWaived.mockResolvedValue(false);
  setupCloudflareContext();
  mockCreateStripeClient.mockReturnValue(mockStripeClient as any);
});

afterEach(() => {
  clearCloudflareContext();
  vi.restoreAllMocks();
});

describe("POST /api/credits/purchase", () => {
  it("should return 401 when not authenticated", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const request = makeRequest({ packId: "starter" });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error).toBe("Authentication required");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should return 400 for missing packId", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });

    const request = makeRequest({});
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Invalid packId");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should return 400 for invalid packId", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });

    const request = makeRequest({ packId: "nonexistent" });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error).toContain("Invalid packId");
  });

  it("should return 200 with checkoutUrl for valid starter pack request", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_123",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const request = makeRequest({ packId: "starter" });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.checkoutUrl).toBe("https://checkout.stripe.com/test");
    expect(body.sessionId).toBe("cs_test_123");
  });

  it("should pass correct params to createCreditPackCheckout including metadata fields", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_456", email: "engineer@company.com", email_verified: true, email_domain: "company.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_789",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const request = makeRequest({ packId: "professional" });
    await POST(request);

    expect(mockStripeClient.createCreditPackCheckout).toHaveBeenCalledWith({
      packId: "professional",
      email: "engineer@company.com",
      userId: "usr_456",
      successUrl: expect.stringContaining("/purchase/credits-success?session_id="),
      cancelUrl: expect.stringContaining("/purchase/cancel"),
    });
  });

  it("should set success URL to /purchase/credits-success with session_id param", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_123",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const request = makeRequest({ packId: "enterprise" });
    await POST(request);

    const callArgs = mockStripeClient.createCreditPackCheckout.mock.calls[0][0];
    expect(callArgs.successUrl).toContain("/purchase/credits-success?session_id={CHECKOUT_SESSION_ID}");
  });

  it("should set cancel URL to /purchase/cancel", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_123",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const request = makeRequest({ packId: "starter" });
    await POST(request);

    const callArgs = mockStripeClient.createCreditPackCheckout.mock.calls[0][0];
    expect(callArgs.cancelUrl).toContain("/purchase/cancel");
  });

  it("should include Cache-Control: no-store on all response paths", async () => {
    // Success path
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_123",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const successReq = makeRequest({ packId: "starter" });
    const successRes = await POST(successReq);
    expect(successRes.headers.get("Cache-Control")).toContain("no-store");

    // 401 path
    mockGetCurrentUser.mockResolvedValue(null);
    const authReq = makeRequest({ packId: "starter" });
    const authRes = await POST(authReq);
    expect(authRes.headers.get("Cache-Control")).toContain("no-store");

    // 400 path
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    const badReq = makeRequest({ packId: "invalid" });
    const badRes = await POST(badReq);
    expect(badRes.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should return 200 with checkoutUrl for valid single pack request", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_single_123",
      checkoutUrl: "https://checkout.stripe.com/single",
    });

    const request = makeRequest({ packId: "single" });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.checkoutUrl).toBe("https://checkout.stripe.com/single");
    expect(mockStripeClient.createCreditPackCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ packId: "single" }),
    );
  });
});

describe("CREDIT_PACKS single entry", () => {
  it("should have single pack with correct values", async () => {
    const { CREDIT_PACKS } = await import("@/lib/credits/types");
    expect(CREDIT_PACKS.single).toBeDefined();
    expect(CREDIT_PACKS.single.credits).toBe(1);
    expect(CREDIT_PACKS.single.price_cents).toBe(4900);
    expect(CREDIT_PACKS.single.per_report_cost).toBe(4900);
    expect(CREDIT_PACKS.single.description).toBe("1 Professional Report");
  });

  it("should still have all 3 original packs unchanged", async () => {
    const { CREDIT_PACKS } = await import("@/lib/credits/types");
    expect(CREDIT_PACKS.starter.credits).toBe(5);
    expect(CREDIT_PACKS.starter.price_cents).toBe(14900);
    expect(CREDIT_PACKS.professional.credits).toBe(10);
    expect(CREDIT_PACKS.professional.price_cents).toBe(24900);
    expect(CREDIT_PACKS.enterprise.credits).toBe(25);
    expect(CREDIT_PACKS.enterprise.price_cents).toBe(49900);
  });
});

describe("GET /api/credits/purchase", () => {
  it("should return 405 Method Not Allowed", async () => {
    setupCloudflareContext();
    const response = await GET();
    expect(response.status).toBe(405);
  });
});

describe("credit waiver gate (EBATT-899 Sprint 4)", () => {
  it("should return 404 not_found on a waived site before auth and Stripe (T3-7)", async () => {
    mockCreditsWaived.mockResolvedValue(true);

    const request = makeRequest({ packId: "single" });
    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toEqual({ success: false, error: "not_found" });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(mockGetCurrentUser).not.toHaveBeenCalled();
    expect(mockCreateStripeClient).not.toHaveBeenCalled();
  });

  it("should keep today's paths when the site is not waived (T3-8)", async () => {
    mockCreditsWaived.mockResolvedValue(false);
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "usr_123", email: "test@example.com", email_verified: true, email_domain: "example.com", domain_type: "business", signup_date: "2026-01-01", account_status: "active", role: "user" },
      session: {} as any,
      tenantId: "ebatt",
    });
    mockStripeClient.createCreditPackCheckout.mockResolvedValue({
      success: true,
      sessionId: "cs_test_123",
      checkoutUrl: "https://checkout.stripe.com/test",
    });

    const response = await POST(makeRequest({ packId: "single" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
    expect(mockCreateStripeClient).toHaveBeenCalledTimes(1);
    expect(mockStripeClient.createCreditPackCheckout).toHaveBeenCalledTimes(1);
  });
});
