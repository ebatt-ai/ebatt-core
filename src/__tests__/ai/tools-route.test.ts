/**
 * EBATT-683 Sprint 2 — GET /api/v1/ai/tools (SPEC §4.4, amendment A9). T2-8 … T2-11.
 * Pattern: vendor-leads-routes.test.ts (globalThis cloudflare context, mocked auth, real NextRequest).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: vi.fn(),
}));

import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { GET } from "@/app/api/v1/ai/tools/route";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const CF_CONTEXT = Symbol.for("__cloudflare-context__");

function anonAuth(tenantId: string): unknown {
  return { success: true, anon: true, context: { authMethod: "anon", tenantId, anonId: "anon-1" }, tenant: { id: tenantId } };
}

/** Binds a D1 stub whose `first()` resolves `row` (or rejects with `error`) as the request's DB. */
function bindDb(row: unknown, error?: Error): { prepare: ReturnType<typeof vi.fn> } {
  const stmt = {
    bind: vi.fn(() => stmt),
    first: vi.fn(async () => {
      if (error) throw error;
      return row;
    }),
  };
  const db = { prepare: vi.fn(() => stmt) };
  (globalThis as Record<symbol, unknown>)[CF_CONTEXT] = { env: { DB: db } };
  return db;
}

function get(host: string): Promise<Response> {
  return GET(new NextRequest(`https://${host}/api/v1/ai/tools`, { headers: { host } }));
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as Record<symbol, unknown>)[CF_CONTEXT];
});

describe("GET /api/v1/ai/tools (EBATT-683 Sprint 2)", () => {
  it("T2-8: an org site whose owner lacks C4 gets 80 tools and no estimateSystemCost", async () => {
    bindDb({ owner_org_id: "org_kereru", kind: "business", capabilities: "C1,C2,C3,C5,C6" });
    mockAuth.mockResolvedValue(anonAuth("kereru"));

    const res = await get("pb.example.test");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.siteTenantId).toBe("kereru");
    expect(body.result.access).toBe("org");
    expect(body.result.tools).toHaveLength(80);
    expect(body.result.tools).not.toContain("estimateSystemCost");
    expect(body.result.tools).toContain("searchBatteries");
    expect(body.result).not.toHaveProperty("capabilities");
  });

  it("T2-9: the operator site gets all 81 tools and the response discloses no capabilities (A9)", async () => {
    bindDb({ owner_org_id: "org_ebatt", kind: "operator", capabilities: null });
    mockAuth.mockResolvedValue(anonAuth("ebatt"));

    const res = await get("ebatt.example.test");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.result.access).toBe("operator");
    expect(body.result.tools).toHaveLength(81);
    expect(body.result.tools).toContain("estimateSystemCost");
    expect(Object.keys(body.result).sort()).toEqual(["access", "siteTenantId", "tools"]);
  });

  it("T2-10: an auth hard failure is its own envelope and reads no D1", async () => {
    const db = bindDb(null);
    mockAuth.mockResolvedValue({ success: false, error: "CORS mismatch", status: 403 });

    const res = await get("evil.example.test");
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("authentication_error");
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("T2-11: a D1 failure is a 500 envelope", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    bindDb(null, new Error("D1 down"));
    mockAuth.mockResolvedValue(anonAuth("kereru"));

    const res = await get("pb.example.test");
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Could not load the tool manifest");
  });

  it("T2-11: a throw from authentication (tenant D1 lookup) is a 500 envelope, not a bare throw (A9)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    bindDb(null);
    mockAuth.mockRejectedValue(new Error("tenant lookup failed"));

    const res = await get("pb.example.test");
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Could not load the tool manifest");
    expect(JSON.parse(String(errorSpy.mock.calls[0][0])).event).toBe("ai_tools_manifest_failed");
  });

  it("T2-11: no DB binding is a 503 and authentication is not attempted", async () => {
    (globalThis as Record<symbol, unknown>)[CF_CONTEXT] = { env: {} };

    const res = await get("pb.example.test");
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.success).toBe(false);
    expect(mockAuth).not.toHaveBeenCalled();
  });
});
