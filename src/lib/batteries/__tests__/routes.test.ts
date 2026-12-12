/**
 * Tests for battery API route handlers (EBATT-022 Sprint 2).
 * Tests route logic by mocking D1, auth, and CF context.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- Mock modules ---

const mockDb = {
  prepare: vi.fn().mockReturnValue({
    bind: vi.fn().mockReturnThis(),
    first: vi.fn(),
    all: vi.fn(),
    run: vi.fn(),
  }),
  batch: vi.fn(),
  dump: vi.fn(),
  exec: vi.fn(),
};

const mockAuthSuccess = {
  success: true as const,
  context: {
    authMethod: "session" as const,
    userId: "user-1",
    email: "test@example.com",
    tenantId: "ebatt",
    rateLimitTier: "free" as const,
    role: "user" as const,
  },
  tenant: {
    id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
    stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
  },
};

const mockAuth401 = {
  success: false as const,
  error: "Authentication required",
  status: 401 as const,
};

// Mock auth middleware
vi.mock("@/lib/api/auth-middleware", async () => ({
  requestTenant: (await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  )).requestTenant,
  authenticateRequest: vi.fn(),
}));

// Mock CF context
function setCfContext(env: unknown): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

// --- Helpers ---

function createRequest(url: string, opts?: RequestInit): Request {
  return new Request(`https://ebatt.ai${url}`, opts);
}

async function parseJson(response: Response): Promise<any> {
  return response.json();
}

// --- Tests ---

describe("GET /api/v1/batteries", () => {
  beforeEach(() => {
    vi.resetModules();
    setCfContext({ DB: mockDb });
    mockDb.prepare.mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({ count: 2 }),
      all: vi.fn().mockResolvedValue({
        results: [
          {
            id: 1,
            manufacturer_name: "EverExceed",
            model_name: "SR100-2",
            product_range: "EE Standard",
            chemistry: "VRLA",
            nominal_voltage: 2,
            cell_count: 1,
            nominal_capacity_ah: 100,
            weight_kg: 8.5,
            length_mm: 171,
            width_mm: 111,
            height_mm: 330,
            design_life_years: 20,
          },
        ],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
      }),
    });
  });

  afterEach(() => {
    clearCfContext();
    vi.restoreAllMocks();
  });

  it("should return 401 when not authenticated", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuth401);

    const { GET } = await import("@/app/api/v1/batteries/route");
    const request = createRequest("/api/v1/batteries");
    const response = await GET(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
  });

  it("should return batteries with default pagination", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/batteries/route");
    const request = createRequest("/api/v1/batteries");
    const response = await GET(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.batteries).toBeDefined();
    expect(body.result.pagination).toBeDefined();
    expect(body.result.pagination.page).toBe(1);
  });

  it("should have Cache-Control no-store header", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/batteries/route");
    const request = createRequest("/api/v1/batteries");
    const response = await GET(request as any);

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should reject invalid query params", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/batteries/route");
    const request = createRequest("/api/v1/batteries?chemistry=InvalidType");
    const response = await GET(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
  });

  it("should return 503 when D1 is unavailable", async () => {
    clearCfContext();
    setCfContext({});

    const { GET } = await import("@/app/api/v1/batteries/route");
    const request = createRequest("/api/v1/batteries");
    const response = await GET(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(503);
    expect(body.error.type).toBe("internal_error");
  });
});

describe("GET /api/v1/batteries/[id]", () => {
  beforeEach(() => {
    vi.resetModules();
    setCfContext({ DB: mockDb });
    mockDb.prepare.mockReset();
  });

  afterEach(() => {
    clearCfContext();
    vi.restoreAllMocks();
  });

  it("should return 401 when not authenticated", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuth401);

    const { GET } = await import("@/app/api/v1/batteries/[id]/route");
    const request = createRequest("/api/v1/batteries/1");
    const response = await GET(request as any, {
      params: Promise.resolve({ id: "1" }),
    });
    const body = await parseJson(response);

    expect(response.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
  });

  it("should return 404 for non-existent battery", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    mockDb.prepare.mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    });

    const { GET } = await import("@/app/api/v1/batteries/[id]/route");
    const request = createRequest("/api/v1/batteries/999");
    const response = await GET(request as any, {
      params: Promise.resolve({ id: "999" }),
    });
    const body = await parseJson(response);

    expect(response.status).toBe(404);
    expect(body.error.message).toContain("not found");
  });

  it("should reject invalid ID", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/batteries/[id]/route");
    const request = createRequest("/api/v1/batteries/abc");
    const response = await GET(request as any, {
      params: Promise.resolve({ id: "abc" }),
    });
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
  });

  it("should return battery with discharge rates", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const batteryStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({
        id: 1,
        manufacturer_name: "EverExceed",
        model_name: "SR100-2",
        product_range: "EE Standard",
        chemistry: "VRLA",
        nominal_voltage: 2,
        cell_count: 1,
        nominal_capacity_ah: 100,
        weight_kg: 8.5,
        length_mm: 171,
        width_mm: 111,
        height_mm: 330,
        design_life_years: 20,
      }),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    };
    const ratesStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({
        results: [
          { end_voltage_vpc: 1.85, duration_minutes: 5, amps: 450 },
          { end_voltage_vpc: 1.85, duration_minutes: 10, amps: 310 },
        ],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 2, rows_written: 0, last_row_id: 0, changes: 0 },
      }),
    };
    const productStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({ id: "prd_bat_1" }),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    };
    mockDb.prepare.mockImplementation((sql: string) => {
      if (sql.includes("FROM products WHERE spec_table")) return productStatement;
      if (sql.includes("SELECT end_voltage_vpc")) return ratesStatement;
      return batteryStatement;
    });

    const { GET } = await import("@/app/api/v1/batteries/[id]/route");
    const request = createRequest("/api/v1/batteries/1");
    const response = await GET(request as any, {
      params: Promise.resolve({ id: "1" }),
    });
    const body = await parseJson(response);

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.battery.model_name).toBe("SR100-2");
    expect(body.result.discharge_rates["1.85"]).toBeDefined();
    expect(body.result.product_id).toBe("prd_bat_1");
  });

  it("should return product_id null for an unregistered battery", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const batteryStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({
        id: 1,
        manufacturer_name: "EverExceed",
        model_name: "SR100-2",
        product_range: "EE Standard",
        chemistry: "VRLA",
        nominal_voltage: 2,
        cell_count: 1,
        nominal_capacity_ah: 100,
        weight_kg: 8.5,
        length_mm: 171,
        width_mm: 111,
        height_mm: 330,
        design_life_years: 20,
      }),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    };
    const ratesStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    };
    const productStatement = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({ results: [], success: true, meta: {} }),
    };
    mockDb.prepare.mockImplementation((sql: string) => {
      if (sql.includes("FROM products WHERE spec_table")) return productStatement;
      if (sql.includes("SELECT end_voltage_vpc")) return ratesStatement;
      return batteryStatement;
    });

    const { GET } = await import("@/app/api/v1/batteries/[id]/route");
    const request = createRequest("/api/v1/batteries/1");
    const response = await GET(request as any, {
      params: Promise.resolve({ id: "1" }),
    });
    const body = await parseJson(response);

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.product_id).toBeNull();
  });
});

describe("POST /api/v1/batteries/search", () => {
  beforeEach(() => {
    vi.resetModules();
    setCfContext({ DB: mockDb });
    mockDb.prepare.mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({ count: 0 }),
      all: vi.fn().mockResolvedValue({
        results: [],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0 },
      }),
    });
  });

  afterEach(() => {
    clearCfContext();
    vi.restoreAllMocks();
  });

  it("should return 401 when not authenticated", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuth401);

    const { POST } = await import("@/app/api/v1/batteries/search/route");
    const request = createRequest("/api/v1/batteries/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "OPzV" }),
    });
    const response = await POST(request as any);

    expect(response.status).toBe(401);
  });

  it("should accept valid search body", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { POST } = await import("@/app/api/v1/batteries/search/route");
    const request = createRequest("/api/v1/batteries/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "OPzV", chemistry: "VRLA" }),
    });
    const response = await POST(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.batteries).toBeDefined();
    expect(body.result.pagination).toBeDefined();
  });

  it("should reject invalid JSON body", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { POST } = await import("@/app/api/v1/batteries/search/route");
    const request = createRequest("/api/v1/batteries/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json",
    });
    const response = await POST(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error.message).toContain("Invalid JSON");
  });

  it("should reject invalid search params", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { POST } = await import("@/app/api/v1/batteries/search/route");
    const request = createRequest("/api/v1/batteries/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "x".repeat(201) }),
    });
    const response = await POST(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(400);
    expect(body.error.type).toBe("validation_error");
  });
});

describe("GET /api/v1/manufacturers", () => {
  beforeEach(() => {
    vi.resetModules();
    setCfContext({ DB: mockDb });
    mockDb.prepare.mockReturnValue({
      bind: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({
        results: [
          { id: 1, name: "EverExceed", country: "China", website_url: "https://www.everexceed.com" },
        ],
        success: true,
        meta: { duration: 1, size_after: 0, rows_read: 1, rows_written: 0, last_row_id: 0, changes: 0 },
      }),
    });
  });

  afterEach(() => {
    clearCfContext();
    vi.restoreAllMocks();
  });

  it("should return 401 when not authenticated", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuth401);

    const { GET } = await import("@/app/api/v1/manufacturers/route");
    const request = createRequest("/api/v1/manufacturers");
    const response = await GET(request as any);

    expect(response.status).toBe(401);
  });

  it("should return manufacturers list", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/manufacturers/route");
    const request = createRequest("/api/v1/manufacturers");
    const response = await GET(request as any);
    const body = await parseJson(response);

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.manufacturers).toHaveLength(1);
    expect(body.result.manufacturers[0].name).toBe("EverExceed");
  });

  it("should have Cache-Control no-store header", async () => {
    const { authenticateRequest } = await import("@/lib/api/auth-middleware");
    vi.mocked(authenticateRequest).mockResolvedValue(mockAuthSuccess);

    const { GET } = await import("@/app/api/v1/manufacturers/route");
    const request = createRequest("/api/v1/manufacturers");
    const response = await GET(request as any);

    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
});
