/**
 * Tests for validation REST API route (EBATT-033 Phase 4).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock auth middleware
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

// Mock CF context
const mockDb = {
  prepare: vi.fn().mockImplementation(() => ({
    all: vi.fn().mockResolvedValue({ results: [] }),
  })),
};

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
});

import { POST } from "@/app/api/v1/validate/battery/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { NextRequest } from "next/server";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/validate/battery", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/v1/validate/battery", () => {
  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Not authenticated",
      status: 401,
    });

    const res = await POST(makeRequest({ data: [{}] }));
    expect(res.status).toBe(401);
  });

  it("should return 400 for invalid request body", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: "u1", email: "test@test.com", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const res = await POST(makeRequest({ data: [] }));
    expect(res.status).toBe(400);
  });

  it("should validate battery data and return result", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: "u1", email: "test@test.com", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const res = await POST(
      makeRequest({
        data: [
          {
            chemistry: "VRLA",
            nominal_voltage: 12,
            cell_count: 6,
            nominal_capacity_ah: 100,
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.totalRules).toBeGreaterThan(0);
    expect(json.result.ruleResults).toBeDefined();
  });

  it("should detect validation errors", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: "u1", email: "test@test.com", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const res = await POST(
      makeRequest({
        data: [
          {
            chemistry: "INVALID_CHEM",
            nominal_voltage: -5,
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.valid).toBe(false);
    expect(json.result.issues.length).toBeGreaterThan(0);
  });

  it("should filter by categories", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: "u1", email: "test@test.com", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const res = await POST(
      makeRequest({
        data: [{ chemistry: "VRLA", nominal_voltage: 12 }],
        categories: ["battery"],
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    // Only battery rules should run, not discharge_rate or import rules
    const ruleIds = json.result.ruleResults.map((r: { ruleId: string }) => r.ruleId);
    expect(ruleIds.every((id: string) => id.startsWith("BT-"))).toBe(true);
  });

  it("should include execution timing", async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: "u1", email: "test@test.com", tenantId: "ebatt", role: "user", authMethod: "session", rateLimitTier: "free" },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    });

    const res = await POST(
      makeRequest({
        data: [{ chemistry: "VRLA" }],
      }),
    );

    const json = await res.json();
    expect(json.result.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(json.metadata.responseTimeMs).toBeGreaterThanOrEqual(0);
  });
});
