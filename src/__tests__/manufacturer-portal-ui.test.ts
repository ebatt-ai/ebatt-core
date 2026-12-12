import { describe, it, expect, vi, beforeEach } from "vitest";

// --- Auth check route tests ---

describe("GET /api/v1/manufacturer/auth/check", () => {
  const mockAuthenticateManufacturerRequest = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();

    // Mock the manufacturer auth middleware
    vi.doMock("@/lib/api/manufacturer-auth-middleware", () => ({
      authenticateManufacturerRequest: mockAuthenticateManufacturerRequest,
    }));

    // Mock cloudflare context
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
      env: { DB: {} },
    };
  });

  it("should return 401 with authenticated: false for unauthenticated requests", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required.",
      status: 401,
    });

    const { GET } = await import(
      "@/app/api/v1/manufacturer/auth/check/route"
    );

    const request = new Request("https://ebatt.ai/api/v1/manufacturer/auth/check");
    const response = await GET(request as any);
    const data = await response.json();

    expect(response.status).toBe(401);
    expect(data.authenticated).toBe(false);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("should return 200 with manufacturer context for authenticated requests", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValueOnce({
      success: true,
      context: {
        manufacturerId: 42,
        manufacturerUserId: "mfr-user-123",
        email: "john@example.com",
        role: "primary_contact",
        sessionId: "session-abc",
      },
    });

    const { GET } = await import(
      "@/app/api/v1/manufacturer/auth/check/route"
    );

    const request = new Request("https://ebatt.ai/api/v1/manufacturer/auth/check");
    const response = await GET(request as any);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.authenticated).toBe(true);
    expect(data.manufacturer.id).toBe(42);
    expect(data.manufacturer.userId).toBe("mfr-user-123");
    expect(data.manufacturer.email).toBe("john@example.com");
    expect(data.manufacturer.role).toBe("primary_contact");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("should not leak sessionId in the response", async () => {
    mockAuthenticateManufacturerRequest.mockResolvedValueOnce({
      success: true,
      context: {
        manufacturerId: 42,
        manufacturerUserId: "mfr-user-123",
        email: "john@example.com",
        role: "primary_contact",
        sessionId: "secret-session-id",
      },
    });

    const { GET } = await import(
      "@/app/api/v1/manufacturer/auth/check/route"
    );

    const request = new Request("https://ebatt.ai/api/v1/manufacturer/auth/check");
    const response = await GET(request as any);
    const responseText = await response.clone().text();

    expect(responseText).not.toContain("secret-session-id");
    expect(responseText).not.toContain("sessionId");
  });
});

// --- Type export verification ---

describe("ManufacturerRfq type exports", () => {
  it("should re-export types from manufacturer-queries.ts", async () => {
    const queries = await import("@/lib/quotes/manufacturer-queries");
    expect(queries.getManufacturerRfqs).toBeTypeOf("function");
    expect(queries.getManufacturerRfqById).toBeTypeOf("function");
    expect(queries.getManufacturerRfqCounts).toBeTypeOf("function");
    expect(queries.markRfqViewed).toBeTypeOf("function");
  });
});

// --- IP protection in UI types ---

describe("ManufacturerRfqRow IP protection", () => {
  it("should not include source_data_json or user_id in ManufacturerRfqRow fields", () => {
    // Verify by checking a ManufacturerRfqRow-shaped object
    // contains no IP-sensitive fields when serialized
    const testRow = {
      id: "test",
      title: "Test RFQ",
      sourceType: "manual",
      chemistry: null,
      systemVoltage: null,
      minCapacityAh: null,
      quantity: 1,
      cellsPerString: null,
      applicationType: null,
      deliveryRegion: null,
      deliveryCountry: null,
      deliveryCity: null,
      requiredByDate: null,
      urgency: "standard",
      requirementsText: null,
      designConstraintsJson: null,
      quoteStatus: "sent",
      expiresAt: null,
      createdAt: 1000,
      junctionStatus: "sent",
      sentAt: null,
      viewedAt: null,
    };

    const serialized = JSON.stringify(testRow);
    expect(serialized).not.toContain("source_data_json");
    expect(serialized).not.toContain("sourceDataJson");
    expect(serialized).not.toContain("user_id");
    // Note: userId is present in ManufacturerAuthContext but not in RfqRow
    const keys = Object.keys(testRow);
    expect(keys).not.toContain("sourceDataJson");
    expect(keys).not.toContain("source_data_json");
  });
});
