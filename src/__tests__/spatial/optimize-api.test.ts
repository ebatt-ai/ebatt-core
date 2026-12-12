/**
 * Tests for POST /api/v1/spatial/optimize route.
 * Tests Zod validation, auth, and response envelope.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { optimizationInputSchema, batteryPlacementSchema, type OptimizationInput } from "@/lib/spatial/schemas";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  // EBATT-386 Sprint 2: the route moved to authenticateRequestAllowAnon. The
  // value resolved below carries no `anon` key, so it is the signed-in path and
  // every case in this file keeps its original meaning. Anonymous/quota
  // behaviour lives in src/__tests__/api/spatial-optimize-anon-quota.test.ts.
  authenticateRequestAllowAnon: (...args: unknown[]) => mockAuth(...args),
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

const VALID_INPUT = {
  room: { length: 10, width: 8, height: 3 },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.5,
  batteryCount: 10,
  systemVoltage: 125,
};

describe("POST /api/v1/spatial/optimize", () => {
  async function callOptimize(body: unknown) {
    const { POST } = await import("@/app/api/v1/spatial/optimize/route");
    const request = new Request("http://localhost/api/v1/spatial/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request as any);
  }

  it("should return 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValueOnce({ success: false, error: "Not authenticated", status: 401 });
    const res = await callOptimize(VALID_INPUT);
    expect(res.status).toBe(401);
  });

  it("should return 400 for invalid input", async () => {
    const res = await callOptimize({ room: { length: -1, width: 8, height: 3 } });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("validation_error");
  });

  it("should return 400 for missing required fields", async () => {
    const res = await callOptimize({ room: { length: 10, width: 8, height: 3 } });
    expect(res.status).toBe(400);
  });

  it("should return optimization result for valid input", async () => {
    const res = await callOptimize(VALID_INPUT);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.candidates).toBeDefined();
    expect(Array.isArray(json.result.candidates)).toBe(true);
    expect(json.result.roomAnalysis).toBeDefined();
    expect(json.result.bestCandidate).toBeDefined();
    expect(json.metadata.standard).toBe("EBATT-006B");
  });

  it("should include Cache-Control no-store header", async () => {
    const res = await callOptimize(VALID_INPUT);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should return candidates with scores", async () => {
    const res = await callOptimize(VALID_INPUT);
    const json = await res.json();
    const best = json.result.bestCandidate;
    expect(best.scores.composite).toBeGreaterThan(0);
    expect(best.scores.spaceUtilization).toBeDefined();
    expect(best.scores.accessibility).toBeDefined();
    expect(best.scores.compliance).toBeDefined();
  });

  it("should accept custom scoring weights", async () => {
    const res = await callOptimize({
      ...VALID_INPUT,
      weights: { spaceUtilization: 1.0, accessibility: 0, compliance: 0 },
    });
    expect(res.status).toBe(200);
  });

  it("should handle room with obstacles", async () => {
    const res = await callOptimize({
      ...VALID_INPUT,
      room: {
        ...VALID_INPUT.room,
        obstacles: [{ x: 4, y: 3, width: 2, depth: 2 }],
      },
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.roomAnalysis.usableArea).toBeLessThan(63);
  });

  // EBATT-299 Sprint 1 — tier + floor-loading contract (schema boundary only;
  // floorLoadingKgM2 emission in the response is Sprint 3 scope, not asserted here).
  describe("unitWeightKg + tier placement contract (EBATT-299)", () => {
    it("should accept optimization input with unitWeightKg via schema parse", () => {
      const parsed = optimizationInputSchema.parse({ ...VALID_INPUT, unitWeightKg: 680 });
      expect(parsed.unitWeightKg).toBe(680);
    });

    it("should accept optimization input without unitWeightKg via schema parse", () => {
      const parsed = optimizationInputSchema.parse(VALID_INPUT);
      expect(parsed.unitWeightKg).toBeUndefined();
    });

    it("should return 400 validation_error when unitWeightKg is not positive", async () => {
      const res = await callOptimize({ ...VALID_INPUT, unitWeightKg: -5 });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.type).toBe("validation_error");
      const paths = json.error.details.issues.map((i: { path: string }) => i.path);
      expect(paths).toContain("unitWeightKg");
    });

    it("should return 400 validation_error when unitWeightKg exceeds the 50000 kg cap", async () => {
      const res = await callOptimize({ ...VALID_INPUT, unitWeightKg: 60_000 });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error.type).toBe("validation_error");
      const paths = json.error.details.issues.map((i: { path: string }) => i.path);
      expect(paths).toContain("unitWeightKg");
    });

    it("should accept battery placement carrying z and tierIndex", () => {
      const parsed = batteryPlacementSchema.parse({
        x: 1, y: 2, width: 0.8, depth: 0.6, height: 0.5, z: 0.75, tierIndex: 1,
      });
      expect(parsed.z).toBe(0.75);
      expect(parsed.tierIndex).toBe(1);
    });

    it("should accept legacy battery placement without z or tierIndex", () => {
      const parsed = batteryPlacementSchema.parse({
        x: 1, y: 2, width: 0.8, depth: 0.6, height: 0.5,
      });
      expect(parsed.z).toBeUndefined();
      expect(parsed.tierIndex).toBeUndefined();
    });

    it("should return 200 success for a valid body carrying unitWeightKg", async () => {
      const res = await callOptimize({ ...VALID_INPUT, unitWeightKg: 680 });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
    });
  });

  // EBATT-623 Sprint 4: `enclosures` dispatches to the composer ahead of the firstUnit branch.
  describe("enclosures dispatch (EBATT-623)", () => {
    const FLOOR = {
      room: { length: 8, width: 6, height: 3 },
      batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.3, batteryCount: 1, systemVoltage: 48,
    };
    const ENCL = { footprint: { width: 0.8, depth: 0.6, height: 2.0 }, count: 3 };
    /** The response is JSON, so compare against the JSON round-trip (drops undefined-valued keys). */
    const asJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
    const viaComposer = (body: unknown): unknown => {
      const parsed = optimizationInputSchema.parse(body);
      return asJson(optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures! }));
    };
    const issuePaths = (json: { error: { details: { issues: { path: string }[] } } }): string[] =>
      json.error.details.issues.map((i) => i.path);

    it("should place the cabinet at its solo best and the enclosures around it", async () => {
      const body = { ...FLOOR, enclosures: ENCL };
      const res = await callOptimize(body);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.result).toEqual(viaComposer(body));
      const solo = optimizeLayout(optimizationInputSchema.parse(FLOOR)).bestCandidate!;
      expect(json.result.bestCandidate.positions[0]).toEqual(asJson(solo.positions[0]));
      expect(json.result.bestCandidate.enclosureFootprint).toEqual({ width: 0.8, depth: 0.6, height: 2.0 });
    });

    it("should take the enclosures branch ahead of a wall-mounted firstUnit", async () => {
      const body = { ...FLOOR, batteryDepth: 0.45, firstUnit: { mount: "wall" }, enclosures: ENCL };
      const res = await callOptimize(body);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.result).toEqual(viaComposer(body));
      // optimizeWallMountLayout never sets enclosureFootprint, so this proves precedence.
      expect(json.result.bestCandidate.enclosureFootprint).toBeDefined();
    });

    it("should keep the battery engine for a body without enclosures", async () => {
      const res = await callOptimize(VALID_INPUT);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.result).toEqual(asJson(optimizeLayout(optimizationInputSchema.parse(VALID_INPUT))));
      expect(json.result.candidates.every((c: object) => !("enclosureFootprint" in c))).toBe(true);
    });

    it("should return 400 validation_error on batteryCount 2 with enclosures", async () => {
      const res = await callOptimize({ ...FLOOR, batteryCount: 2, enclosures: ENCL });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.type).toBe("validation_error");
      expect(issuePaths(json)).toContain("batteryCount");
    });

    it.each([
      ["count 0", { ...ENCL, count: 0 }],
      ["an unknown key", { ...ENCL, extra: 1 }],
    ])("should return 400 validation_error on enclosures with %s", async (_label, enclosures) => {
      const res = await callOptimize({ ...FLOOR, enclosures });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.type).toBe("validation_error");
    });
  });

  // EBATT-629 Sprint 5: a declared `batteryUnits` survives validation and reaches the same engine in-process.
  describe("enclosed declaration (EBATT-629)", () => {
    // G1–G3: the obstacle-placement.test.ts EBATT-629 goldens' bodies (copied, not imported).
    const R8 = { length: 8, width: 6, height: 3 };
    const BAL = { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 };
    const C600 = { width: 0.6, depth: 0.6, height: 1.2 };
    const DECL = { kind: "enclosed" } as const;
    const BASE = { room: R8, systemVoltage: 48, weights: BAL };
    const G1 = { ...BASE, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 1.2, batteryCount: 6 };
    const G2 = { ...BASE, batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.7, batteryCount: 3,
      firstUnit: { mount: "wall" } };
    const G3 = { ...BASE, batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.2, batteryCount: 1,
      enclosures: { footprint: C600, count: 3 } };
    /** The response is JSON, so compare against the JSON round-trip (drops undefined-valued keys). */
    const asJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
    const issuePaths = (json: { error: { details: { issues: { path: string }[] } } }): string[] =>
      json.error.details.issues.map((i) => i.path);
    const viaComposer = (p: OptimizationInput): unknown => optimizeEnclosureLayout({ ...p, enclosures: p.enclosures! });

    it("should place declared plain units back-to-wall and match the in-process engine", async () => {
      const body = { ...G1, batteryUnits: DECL };
      const res = await callOptimize(body);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.result).toEqual(asJson(optimizeLayout(optimizationInputSchema.parse(body))));
      const front = json.result.bestCandidate.positions.filter((p: { rowIndex?: number }) => p.rowIndex === 0);
      expect(front.length).toBeGreaterThan(0);
      expect(front.every((p: { y: number }) => Math.abs(p.y - 0.1) < 1e-9)).toBe(true);
    });

    it.each([
      ["enclosures through the enclosure composer", G3, viaComposer],
      ["a wall cabinet through the wall-mount composer", G2, optimizeWallMountLayout],
    ])("should route declared %s", async (_label, base, engine: (p: OptimizationInput) => unknown) => {
      const body = { ...base, batteryUnits: DECL };
      const res = await callOptimize(body);
      expect(res.status).toBe(200);
      expect((await res.json()).result).toEqual(asJson(engine(optimizationInputSchema.parse(body))));
    });

    it.each([
      ['kind "open"', { kind: "open" }, "batteryUnits.kind"],
      ["an unknown key", { kind: "enclosed", extra: 1 }, "batteryUnits"],
    ])("should return 400 validation_error on batteryUnits with %s", async (_label, batteryUnits, path) => {
      const res = await callOptimize({ ...G1, batteryUnits });
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.type).toBe("validation_error");
      expect(issuePaths(json)).toContain(path);
    });

    it("should leave undeclared candidates without a wallAdjacency score", async () => {
      const res = await callOptimize(G1);
      expect(res.status).toBe(200);
      const { candidates } = (await res.json()).result as { candidates: { scores: object }[] };
      expect(candidates.length).toBeGreaterThan(0);
      expect(candidates.every((c) => !("wallAdjacency" in c.scores) && !("proximity" in c.scores))).toBe(true);
    });
  });
});
