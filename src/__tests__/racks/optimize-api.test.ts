/**
 * Tests for POST /api/v1/racks/optimize route (EBATT-298 Sprint 4).
 * Tests auth, env, Zod validation, D1 fetch wiring, and response envelope.
 * Mock pattern mirrors src/__tests__/spatial/optimize-api.test.ts; the
 * server-only mock is required because the route statically imports the
 * server-only engine (rack-config-engine.test.ts precedent).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { CabinetRow } from "@/lib/cabinets/types";

vi.mock("server-only", () => ({}));

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  // EBATT-386 Sprint 2: the route moved to authenticateRequestAllowAnon. The
  // value resolved below carries no `anon` key, so it is the signed-in path and
  // every case in this file keeps its original meaning. Anonymous behaviour
  // (anon-allowed but UNMETERED) lives in
  // src/__tests__/api/spatial-optimize-anon-quota.test.ts.
  authenticateRequestAllowAnon: (...args: unknown[]) => mockAuth(...args),
}));

// Mock the route's D1 dependency
const mockListCabinets = vi.fn();
vi.mock("@/lib/cabinets/queries", () => ({
  listCabinets: (...args: unknown[]) => mockListCabinets(...args),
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
  mockListCabinets.mockResolvedValue([]);
});

/** Migration 0062 row `cab-sub-cd-rack-2t1r`; nullable extras neutral-valid. */
function makeRackRow(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "cab-sub-cd-rack-2t1r",
    name: "C&D 2-Tier 1-Row Battery Rack",
    category: "substation",
    width_mm: 1830,
    height_mm: 1070,
    depth_mm: 560,
    wall_thickness_mm: 0,
    door_type: "front_access",
    nema_rating: null,
    description: null,
    sort_order: 43,
    created_at: "2026-07-06T00:00:00Z",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: 1800,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 0,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "front_access",
    mounting_type: "floor_standing",
    is_open_frame: 1,
    tier_count: 2,
    tier_spacing_mm: 460,
    tier_depth_positions: "[1,1]",
    seismic_rating: "UBC Zone 2",
    max_load_per_tier_kg: 900,
    frame_material: "powder_coated_steel",
    frame_weight_kg: 68,
    review_status: "unreviewed",
    ...overrides,
  };
}

/** Migration 0062 row `cab-sub-enersys-rack-4t1r`. */
function makeEnersysRow(): CabinetRow {
  return makeRackRow({
    id: "cab-sub-enersys-rack-4t1r",
    name: "EnerSys 4-Tier 1-Row Battery Rack",
    width_mm: 2440,
    height_mm: 1930,
    depth_mm: 510,
    sort_order: 47,
    max_total_load_kg: 3280,
    tier_count: 4,
    tier_spacing_mm: 430,
    tier_depth_positions: "[1,1,1,1]",
    seismic_rating: "UBC Zone 1",
    max_load_per_tier_kg: 820,
    frame_weight_kg: 141,
  });
}

/** §8.A J1-shaped payload: 55 × 2 V cells × 2 strings. */
const J1_PAYLOAD = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
};

describe("POST /api/v1/racks/optimize", () => {
  async function callOptimize(body: unknown, opts: { raw?: boolean } = {}) {
    const { POST } = await import("@/app/api/v1/racks/optimize/route");
    const request = new Request("http://localhost/api/v1/racks/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: opts.raw ? (body as string) : JSON.stringify(body),
    });
    return POST(request as any);
  }

  it("should return 401 authentication_error when unauthenticated", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "Not authenticated", status: 401 });
    const res = await callOptimize(J1_PAYLOAD);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error.type).toBe("authentication_error");
  });

  it("should return 503 when the DB env binding is missing", async () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: {} };
    const res = await callOptimize(J1_PAYLOAD);
    expect(res.status).toBe(503);
  });

  it("should return 400 validation_error for a non-JSON request body", async () => {
    const res = await callOptimize("not json", { raw: true });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe("validation_error");
  });

  it("should return 400 with a battery.weightKg issue when weightKg is missing", async () => {
    const { battery, ...rest } = J1_PAYLOAD;
    const { weightKg: _weightKg, ...batteryWithoutWeight } = battery;
    const res = await callOptimize({ ...rest, battery: batteryWithoutWeight });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe("validation_error");
    const paths = json.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toContain("battery.weightKg");
  });

  it("should return 200 with two ranked candidates for the J1 payload and two seed frames", async () => {
    mockListCabinets.mockResolvedValueOnce([makeRackRow(), makeEnersysRow()]);
    const res = await callOptimize(J1_PAYLOAD);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.candidates.length).toBe(2);
    for (const candidate of json.result.candidates) {
      expect(typeof candidate.scores.composite).toBe("number");
      expect(candidate.reviewStatus).toBe("unreviewed");
    }
    // Ranking pinned by Sprint 3 golden fixtures (composites 0.89 vs 0.852)
    expect(json.result.candidates[0].frameId).toBe("cab-sub-enersys-rack-4t1r");
    expect(json.metadata.standard).toBe("IEEE 484 / NEC 480");
  });

  it("should return 200 with empty candidates and zero framesConsidered for an empty catalog", async () => {
    mockListCabinets.mockResolvedValueOnce([]);
    const res = await callOptimize(J1_PAYLOAD);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.candidates).toEqual([]);
    expect(json.result.stats.framesConsidered).toBe(0);
  });

  it("should fetch cabinets with the open-frame-only filter", async () => {
    await callOptimize(J1_PAYLOAD);
    expect(mockListCabinets).toHaveBeenCalledWith(mockDB, undefined, true);
  });
});
