/**
 * Tests for POST /api/v1/ventilation/design route (EBATT-021 Phase 2).
 * Covers: auth, rate limiting, JSON parsing, Zod validation,
 * success response, metadata.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockDb = { prepare: vi.fn() };

const VALID_INPUT = {
  hydrogenProductionRate: 0.05,
  ventilationFlow: 50,
  roomHeight: 3,
  temperatureCelsius: 25,
  altitudeMeters: 0,
};

function makeRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/ventilation/design", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function makeInvalidJsonRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v1/ventilation/design", {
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
const { POST } = await import("@/app/api/v1/ventilation/design/route");

describe("POST /api/v1/ventilation/design", () => {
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
    const response = await POST(makeRequest({ hydrogenProductionRate: 0.05 }));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.details.issues.length).toBeGreaterThan(0);
  });

  it("should return 400 for out-of-range values", async () => {
    const input = {
      ...VALID_INPUT,
      altitudeMeters: 5000, // max is 3000
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it("should return 400 for negative hydrogen production rate", async () => {
    const input = {
      ...VALID_INPUT,
      hydrogenProductionRate: -1,
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
  });

  it("should return 400 for room height below minimum", async () => {
    const input = {
      ...VALID_INPUT,
      roomHeight: 0.5, // min is 1
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
  });

  it("should return 200 with valid calculation result", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);

    const result = data.result;
    expect(result.hybridSplit).toBeDefined();
    expect(result.hybridSplit.naturalPercentage).toBe(0.3);
    expect(result.hybridSplit.forcedPercentage).toBe(0.7);
    expect(typeof result.hybridSplit.naturalFlow).toBe("number");
    expect(typeof result.hybridSplit.forcedFlow).toBe("number");

    expect(result.environmentalCorrections).toBeDefined();
    expect(typeof result.environmentalCorrections.temperatureFactor).toBe("number");
    expect(typeof result.environmentalCorrections.combinedFactor).toBe("number");

    expect(result.fanSystem).toBeDefined();
    expect(result.fanSystem.baseFans).toBeGreaterThanOrEqual(2);
    expect(result.fanSystem.totalFans).toBeGreaterThan(result.fanSystem.baseFans);
    expect(typeof result.fanSystem.ductDiameter).toBe("number");

    expect(typeof result.correctedVentilationFlow).toBe("number");
    expect(typeof result.apertureArea).toBe("number");
    expect(typeof result.equivalentDiameter).toBe("number");

    expect(Array.isArray(result.compliance)).toBe(true);
    expect(result.compliance.length).toBeGreaterThan(0);
    expect(Array.isArray(result.recommendations)).toBe(true);
    expect(Array.isArray(result.warnings)).toBe(true);
  });

  it("should accept optional heightDifference parameter", async () => {
    const input = {
      ...VALID_INPUT,
      heightDifference: 2.5,
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
  });

  it("should include metadata standard EN 50272-2 in response", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(data.metadata.standard).toBe("EN 50272-2");
  });

  it("should include response time in metadata", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(typeof data.metadata.responseTimeMs).toBe("number");
    expect(data.metadata.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("should return 503 when DB env is missing", async () => {
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: {} };

    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(503);
  });

  it("should return compliance checks for multiple standards", async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    const standards = data.result.compliance.map((c: { standard: string }) => c.standard);
    expect(standards).toContain("EN 50272-2");
    expect(standards).toContain("IEEE 1635");
    expect(standards).toContain("IEEE 484");
  });

  it("should return environmental corrections for high altitude", async () => {
    const input = {
      ...VALID_INPUT,
      altitudeMeters: 2000,
    };
    const response = await POST(makeRequest(input));
    const data = await response.json();
    expect(data.result.environmentalCorrections.pressureFactor).toBeGreaterThan(1);
    expect(data.result.environmentalCorrections.combinedFactor).toBeGreaterThan(1);
  });

  it("should generate warnings for extreme conditions", async () => {
    const input = {
      ...VALID_INPUT,
      altitudeMeters: 2000,
      temperatureCelsius: -30,
    };
    const response = await POST(makeRequest(input));
    const data = await response.json();
    expect(data.result.warnings.length).toBeGreaterThan(0);
  });
});
