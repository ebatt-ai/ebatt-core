/**
 * Tests for spatial API routes.
 * Tests Zod validation and response envelope format.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock cloudflare context
const mockDB = { prepare: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDB } };
  mockAuth.mockResolvedValue({
    success: true,
    context: { authMethod: "session", userId: "u1", email: "test@test.com", tenantId: "ebatt", rateLimitTier: "free" },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
  });
});

describe("POST /api/v1/spatial/analyze", () => {
  // Dynamic import to pick up mocks
  async function callAnalyze(body: unknown) {
    const { POST } = await import("@/app/api/v1/spatial/analyze/route");
    const request = new Request("http://localhost/api/v1/spatial/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request as any);
  }

  it("should return 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "Not authenticated", status: 401 });
    const res = await callAnalyze({ length: 10, width: 8, height: 3 });
    expect(res.status).toBe(401);
  });

  it("should return 400 for invalid input", async () => {
    const res = await callAnalyze({ length: -5, width: 8, height: 3 });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("validation_error");
  });

  it("should return room analysis for valid input", async () => {
    const res = await callAnalyze({ length: 10, width: 8, height: 3 });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.aspectRatio).toBeDefined();
    expect(json.result.totalArea).toBe(80);
    expect(json.result.usableArea).toBeGreaterThan(0);
    expect(json.result.recommendedArrangement).toBeDefined();
    expect(json.result.maxBatteryCount).toBeGreaterThan(0);
    expect(json.metadata.standard).toBe("EBATT-006B");
  });

  it("should include Cache-Control no-store header", async () => {
    const res = await callAnalyze({ length: 10, width: 8, height: 3 });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should accept room with obstacles", async () => {
    const res = await callAnalyze({
      length: 10, width: 8, height: 3,
      obstacles: [{ x: 4, y: 3, width: 1, depth: 1 }],
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.usableArea).toBeLessThan(63); // Less than room without obstacle
  });
});

describe("POST /api/v1/spatial/validate", () => {
  async function callValidate(body: unknown) {
    const { POST } = await import("@/app/api/v1/spatial/validate/route");
    const request = new Request("http://localhost/api/v1/spatial/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request as any);
  }

  const VALID_INPUT = {
    room: { length: 10, width: 8, height: 3 },
    placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
    systemVoltage: 125,
  };

  it("should return 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "Not authenticated", status: 401 });
    const res = await callValidate(VALID_INPUT);
    expect(res.status).toBe(401);
  });

  it("should return 400 for missing placements", async () => {
    const res = await callValidate({ room: VALID_INPUT.room, systemVoltage: 125 });
    expect(res.status).toBe(400);
  });

  it("should return clearance validation for valid input", async () => {
    const res = await callValidate(VALID_INPUT);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.ieee484).toBeDefined();
    expect(json.result.nec480).toBeDefined();
    expect(json.result.ventilation).toBeDefined();
    expect(json.result.violations).toBeDefined();
    expect(json.metadata.standard).toBe("EBATT-006B");
  });

  it("should detect violations for poorly placed rack", async () => {
    const res = await callValidate({
      room: { length: 10, width: 8, height: 3 },
      placements: [{ x: 0.1, y: 0.1, width: 0.6, depth: 0.4, height: 0.5 }],
      systemVoltage: 125,
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.ieee484.isCompliant).toBe(false);
    expect(json.result.violations.length).toBeGreaterThan(0);
  });

  it("should include Cache-Control no-store header", async () => {
    const res = await callValidate(VALID_INPUT);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });
});
