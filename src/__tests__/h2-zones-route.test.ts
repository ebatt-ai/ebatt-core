/**
 * Tests for POST /api/v1/h2-zones/calculate route (EBATT-016 Phase 2).
 * Covers: auth, rate limiting, JSON parsing, Zod validation,
 * cross-field validation, success response, summary mode.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockDb = { prepare: vi.fn() };

const VALID_INPUT = {
  room: { length: 10, width: 8, height: 3 },
  batteryZone: { x: 3, y: 2, width: 4, depth: 3 },
  ventilationPorts: [
    { id: "outlet-1", wall: "north", offset: 5, type: "outlet" },
    { id: "inlet-1", wall: "south", offset: 5, type: "inlet" },
  ],
  hydrogenProductionRate: 0.05,
  airChangesPerHour: 5,
};

function makeRequest(body: unknown, url = "http://localhost/api/v1/h2-zones/calculate"): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function makeInvalidJsonRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v1/h2-zones/calculate", {
    method: "POST",
    body: "not valid json{{{",
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = {
    env: { DB: mockDb },
  };

  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
    tenant: {
      id: "ebatt",
      domain: "ebatt.ai",
      corsOrigin: "https://ebatt.ai",
    },
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

// Import AFTER mocks are set up
const { POST } = await import("@/app/api/v1/h2-zones/calculate/route");

describe("POST /api/v1/h2-zones/calculate", () => {
  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Authentication required",
      status: 401,
    });

    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(401);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it("should return 400 for invalid JSON body", async () => {
    const response = await POST(makeInvalidJsonRequest());
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toContain("Invalid JSON");
  });

  it("should return 400 for missing required fields", async () => {
    const response = await POST(makeRequest({ room: { length: 10 } }));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.details.issues.length).toBeGreaterThan(0);
  });

  it("should return 400 for out-of-range room dimensions", async () => {
    const input = {
      ...VALID_INPUT,
      room: { length: 200, width: 8, height: 3 }, // max is 100
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it("should return 400 for zero ventilation ports", async () => {
    const input = { ...VALID_INPUT, ventilationPorts: [] };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it("should return 400 when batteryZone exceeds room length", async () => {
    const input = {
      ...VALID_INPUT,
      batteryZone: { x: 8, y: 2, width: 4, depth: 3 }, // 8 + 4 = 12 > 10
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error.message).toContain("room length");
  });

  it("should return 400 when batteryZone exceeds room width", async () => {
    const input = {
      ...VALID_INPUT,
      batteryZone: { x: 3, y: 6, width: 4, depth: 3 }, // 6 + 3 = 9 > 8
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error.message).toContain("room width");
  });

  it("should return 200 with valid calculation result", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);

    const result = data.result;
    expect(typeof result.isCompliant).toBe("boolean");
    expect(typeof result.safeAreaPercent).toBe("number");
    expect(typeof result.dangerAreaPercent).toBe("number");
    expect(Array.isArray(result.zoneSummary)).toBe(true);
    expect(result.zoneSummary.length).toBe(4);
    expect(Array.isArray(result.recommendations)).toBe(true);
    expect(result.grid.cells).toBeDefined();
    expect(result.grid.cells.length).toBeGreaterThan(0);
    expect(result.grid.rows).toBeGreaterThan(0);
    expect(result.grid.cols).toBeGreaterThan(0);
  });

  it("should omit grid cells in summary mode", async () => {
    const url = "http://localhost/api/v1/h2-zones/calculate?mode=summary";
    const response = await POST(makeRequest(VALID_INPUT, url));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);

    const result = data.result;
    expect(result.grid.rows).toBeGreaterThan(0);
    expect(result.grid.cols).toBeGreaterThan(0);
    expect(result.grid.cellSize).toBeDefined();
    expect(result.grid.maxConcentration).toBeDefined();
    expect(result.grid.minConcentration).toBeDefined();
    // Cells should NOT be present in summary mode
    expect(result.grid.cells).toBeUndefined();
    // Other fields should still be present
    expect(typeof result.isCompliant).toBe("boolean");
    expect(Array.isArray(result.zoneSummary)).toBe(true);
  });

  it("should include metadata standard EBATT-016 in response", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(data.metadata.standard).toBe("EBATT-016");
  });

  it("should return 503 when DB env is missing", async () => {
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: {} };

    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(503);
  });

  it("should return zone summary with all 4 zones", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    const zones = data.result.zoneSummary.map((z: { zone: string }) => z.zone);
    expect(zones).toContain("safe");
    expect(zones).toContain("caution");
    expect(zones).toContain("warning");
    expect(zones).toContain("danger");
  });
});
