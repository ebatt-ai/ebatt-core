import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/v1/cabinets/route";

const mockCabinets = [
  { id: "cab-1", name: "Test Cabinet", category: "telecom", width_mm: 600, height_mm: 600, depth_mm: 400 },
  { id: "cab-2", name: "Test Sub", category: "substation", width_mm: 800, height_mm: 2000, depth_mm: 600 },
];

const mockStmt = {
  bind: vi.fn().mockReturnThis(),
  all: vi.fn().mockResolvedValue({ results: mockCabinets, success: true, meta: {} }),
};

const mockDB = {
  prepare: vi.fn().mockReturnValue(mockStmt),
};

describe("GET /api/v1/cabinets", () => {
  const originalGlobalThis = (globalThis as Record<string, unknown>)[
    Symbol.for("__cloudflare-context__") as unknown as string
  ];

  beforeEach(() => {
    (globalThis as Record<string, unknown>)[
      Symbol.for("__cloudflare-context__") as unknown as string
    ] = { env: { DB: mockDB } };
    vi.clearAllMocks();
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>)[
      Symbol.for("__cloudflare-context__") as unknown as string
    ] = originalGlobalThis;
  });

  it("should return all cabinets without filter", async () => {
    const req = new NextRequest("http://localhost/api/v1/cabinets");
    const res = await GET(req);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.cabinets).toHaveLength(2);
    expect(data.metadata.total).toBe(2);
  });

  it("should filter by category", async () => {
    mockStmt.all.mockResolvedValueOnce({
      results: [mockCabinets[0]],
      success: true,
      meta: {},
    });
    const req = new NextRequest("http://localhost/api/v1/cabinets?category=telecom");
    const res = await GET(req);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mockStmt.bind).toHaveBeenCalledWith("telecom", 0);
  });

  it("should reject invalid category", async () => {
    const req = new NextRequest("http://localhost/api/v1/cabinets?category=invalid");
    const res = await GET(req);
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
  });

  it("should set cache headers", async () => {
    const req = new NextRequest("http://localhost/api/v1/cabinets");
    const res = await GET(req);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600, s-maxage=3600");
  });

  it("should return 503 when DB is unavailable", async () => {
    (globalThis as Record<string, unknown>)[
      Symbol.for("__cloudflare-context__") as unknown as string
    ] = { env: {} };
    const req = new NextRequest("http://localhost/api/v1/cabinets");
    const res = await GET(req);
    expect(res.status).toBe(503);
  });
});
