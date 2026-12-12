/** EBATT-614 Sprint 4 (tests 4.1–4.5): the equipment path sends `firstUnit: { mount: "wall" }` for wall-mounted
 *  profiles only (rule 6), the pure chain body → schema → wall-mount layout → bridge hangs the cabinet's rear face
 *  on a wall plane, and POST /api/v1/spatial/optimize dispatches the option while bodies without it keep the
 *  battery engine. The route harness is a copy of optimize-api.test.ts's (that file is on the unedited list). */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ROWS, P, WALL_SLOTS, makeElevation } from "@/components/3d/__tests__/equipment-rack-fixtures";
import { bridgeEquipmentElevationToScene, equipmentSlotM } from "@/lib/3d/equipment-scene-bridge";
import { checkSceneInvariants, unitFootprint } from "@/lib/3d/scene-invariants";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import type { BatteryPosition, LayoutCandidate } from "@/lib/spatial/types";
import { buildOptimizeBody } from "../sector-wiring";
import { equipmentSpatialBody } from "../generate-paths/equipment-generate";
import { EQUIPMENT_RACK_PROFILE_IDS } from "@/lib/calculations/shared/equipment-rack-profiles";
import { overflowCabinetTemplate } from "@/lib/3d/battery-in-cabinet";
import { enclosureFootprintM } from "@/lib/3d/separate-enclosures";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: (...args: unknown[]) => mockAuth(...args),
}));

const mockDB = { prepare: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDB } };
  // Signed-in session (no `anon` key): unmetered, so the route never touches DB.
  mockAuth.mockResolvedValue({
    success: true,
    context: { authMethod: "session", userId: "u1", email: "test@test.com", tenantId: "ebatt", rateLimitTier: "free" },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
  });
});

const R1 = { length: 5, width: 4, height: 3 };
const R2 = { length: 2.4, width: 2.0, height: 2.6 };
const R3 = { length: 8, width: 3, height: 3 };
const VOLTS = 48;
const WALL = P("wall-12u-600");
/** 1 mm, the bridge's quarter-turn tolerance. */
const TOL = 0.001;

/** Rear-flush in the optimizer frame: y = 0 when not turned (0.6 wide), x = 0 when turned (0.45 wide). */
function expectRearFlush(c: LayoutCandidate, p: BatteryPosition): void {
  if (Math.abs(c.effectiveRackWidth - 0.6) < TOL) expect(p.y).toBeLessThanOrEqual(TOL);
  else {
    expect(c.effectiveRackWidth).toBeCloseTo(0.45, 3);
    expect(p.x).toBeLessThanOrEqual(TOL);
  }
}

async function callOptimize(body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/v1/spatial/optimize/route");
  const request = new Request("http://localhost/api/v1/spatial/optimize", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return POST(request as unknown as Parameters<typeof POST>[0]);
}

describe("EBATT-614 equipment path sends the wall-mount option", () => {
  it("4.1 should add firstUnit wall when the profile is wall-mounted, and the schema should keep it", () => {
    const body = equipmentSpatialBody(R1, WALL, VOLTS, "balanced");
    expect(body.firstUnit).toEqual({ mount: "wall" });
    expect(optimizationInputSchema.parse(body).firstUnit).toEqual({ mount: "wall" });
  });

  it("4.2 should send today's body with no firstUnit key when the profile is floor-standing", () => {
    for (const id of ["floor-24u-600", "floor-42u-800"]) {
      const profile = P(id);
      const slot = equipmentSlotM(profile);
      const body = equipmentSpatialBody(R1, profile, VOLTS, "balanced");
      expect(body).toEqual(buildOptimizeBody({
        room: R1, batteryWidth: slot.widthM, batteryDepth: slot.depthM, batteryHeight: slot.heightM,
        batteryCount: 1, systemVoltage: VOLTS, sectorPreset: "balanced",
      }));
      expect("firstUnit" in body).toBe(false);
    }
  });

  it("4.3 should carry the slot count and firstUnit when overflow cabinets are requested", () => {
    const body = equipmentSpatialBody(R1, WALL, VOLTS, "balanced", 3);
    expect(body.batteryCount).toBe(3);
    expect(body.firstUnit).toEqual({ mount: "wall" });
  });

  it("4.4 should put the bridged cabinet's rear face on a wall plane when the chain runs in each room", () => {
    for (const room of [R1, R2, R3]) {
      const result = optimizeWallMountLayout(optimizationInputSchema.parse(equipmentSpatialBody(room, WALL, VOLTS, "balanced")));
      const best = result.bestCandidate;
      if (!best) throw new Error(`no wall-mount candidate for ${room.length} x ${room.width}`);
      const scene = bridgeEquipmentElevationToScene(
        best, room, makeElevation("wall-12u-600", WALL_SLOTS, 10), WALL, ROWS, result.roomAnalysis,
      );
      const unit = scene.cabinets[0];
      expect(unit.kind).toBe("equipmentRack");
      const [x0, , z0] = unitFootprint(unit);
      if (unit.rotation === 0) expect(Math.abs(z0 - -room.width / 2)).toBeLessThanOrEqual(TOL);
      else {
        expect(unit.rotation).toBeCloseTo(Math.PI / 2, 9);
        expect(Math.abs(x0 - -room.length / 2)).toBeLessThanOrEqual(TOL);
      }
      expect(checkSceneInvariants(scene, { count: 1 })).toEqual([]);
    }
  });
});

describe("EBATT-614 POST /api/v1/spatial/optimize dispatch", () => {
  it("4.5a should return the wall-mount layout when the body carries firstUnit wall", async () => {
    const body = equipmentSpatialBody(R1, WALL, VOLTS, "balanced");
    const res = await callOptimize(body);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    const best = json.result.bestCandidate as LayoutCandidate;
    expectRearFlush(best, best.positions[0]);
    expect(json.result).toEqual(optimizeWallMountLayout(optimizationInputSchema.parse(body)));
  });

  it("4.5b should keep the battery engine when the body has no firstUnit", async () => {
    const { firstUnit: _omit, ...without } = equipmentSpatialBody(R1, WALL, VOLTS, "balanced");
    const res = await callOptimize(without);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result).toEqual(optimizeLayout(optimizationInputSchema.parse(without)));
  });

  it("4.5c should reject the body with 400 when firstUnit mount is not wall", async () => {
    const res = await callOptimize({ ...equipmentSpatialBody(R1, WALL, VOLTS, "balanced"), firstUnit: { mount: "floor" } });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("validation_error");
  });
});

// EBATT-632 Sprint 3 (C1, §4.5). Pins captured on the pre-change tree (877cd4d3, `equipmentSpatialBody` without the
// `enclosed` parameter) before any S3 source edit: sha256(JSON.stringify(body)) of the three undeclared bodies.
const R8 = { length: 8, width: 6, height: 3 };
/** A literal open-rack footprint (the spec's "footprint: rack" names no constant). */
const RACK_FP = { width: 0.6, depth: 0.8, height: 2.0 };
/** Named after the S1 fixture: Custom 600 × 600 × 1200, three separate enclosures. */
const CUSTOM_600 = { footprint: { width: 0.6, depth: 0.6, height: 1.2 }, count: 3 };
const PRE_CHANGE_FLOOR_SHA256 = "2bb73422bb92901ee31034994397ac1752d23bfa155b7dcafce00706bb893993";
const PRE_CHANGE_WALL_OVF_SHA256 = "71e1a77b143711742c5fc9b898b77f7e8d2f35d7706553f2aa93bda0d56b03a7";
const PRE_CHANGE_SEP_SHA256 = "163485bd2abce02a2b079d7d388e9cbf132139cc5d5502028c64b6357312b83a";
/** Copied verbatim from enclosure-generate.test.ts (never import a test module); sha256 = PRE_CHANGE_WALL_OVF_SHA256. */
const PRE_CHANGE_OVERFLOW_BODY = '{"room":{"length":8,"width":6,"height":3},"batteryWidth":0.6,"batteryDepth":0.45,"batteryHeight":1.8834000000000002,"batteryCount":9,"systemVoltage":48,"weights":{"spaceUtilization":0.4,"accessibility":0.3,"compliance":0.3},"firstUnit":{"mount":"wall"}}';
const sha = (body: unknown): string => createHash("sha256").update(JSON.stringify(body)).digest("hex");
const ENCLOSED = { kind: "enclosed" };

describe("EBATT-632 equipment body declares enclosed battery units", () => {
  it("should send a floor profile's overflow cabinets as declared enclosures with batteryCount 1", () => {
    const floor = P("floor-24u-600");
    const body = equipmentSpatialBody(R8, floor, VOLTS, "balanced", 4, undefined, true);
    expect(body.batteryCount).toBe(1);
    expect(body.enclosures).toEqual({ footprint: enclosureFootprintM(overflowCabinetTemplate(floor)), count: 3 });
    expect(body.enclosures?.footprint).toMatchObject({ width: 0.6, depth: 0.5 });
    expect(body.batteryUnits).toEqual(ENCLOSED);
    expect("firstUnit" in body).toBe(false);
    const parsed = optimizationInputSchema.parse(body);
    expect(parsed.batteryUnits).toEqual(ENCLOSED);
    expect(parsed.enclosures).toEqual(body.enclosures);
    for (const id of EQUIPMENT_RACK_PROFILE_IDS) {
      const slot = equipmentSlotM(P(id));
      expect({ width: slot.widthM, depth: slot.depthM, height: slot.heightM })
        .toEqual(enclosureFootprintM(overflowCabinetTemplate(P(id))));
    }
  });

  it("should keep a wall profile's overflow as battery units behind firstUnit when declared", () => {
    const body = equipmentSpatialBody(R8, WALL, VOLTS, "balanced", 3, undefined, true);
    expect(body.batteryCount).toBe(3);
    expect(body.firstUnit).toEqual({ mount: "wall" });
    expect(body.batteryUnits).toEqual(ENCLOSED);
    expect("enclosures" in body).toBe(false);
    expect(optimizationInputSchema.parse(body).batteryUnits).toEqual(ENCLOSED);
  });

  it("should declare separate enclosures as passed", () => {
    const body = equipmentSpatialBody(R8, P("floor-24u-600"), VOLTS, "balanced", 1, CUSTOM_600, true);
    expect(body.enclosures).toEqual(CUSTOM_600);
    expect(body.batteryCount).toBe(1);
    expect(body.batteryUnits).toEqual(ENCLOSED);
    expect(optimizationInputSchema.parse(body).batteryUnits).toEqual(ENCLOSED);
  });

  it("should not declare a run whose only unit is the equipment cabinet", () => {
    for (const p of [P("floor-24u-600"), WALL]) {
      const declared = equipmentSpatialBody(R8, p, VOLTS, "balanced", 1, undefined, true);
      expect(JSON.stringify(declared)).toBe(JSON.stringify(equipmentSpatialBody(R8, p, VOLTS, "balanced", 1, undefined, false)));
      expect("batteryUnits" in declared).toBe(false);
    }
  });

  it("should keep today's bytes when enclosed is absent", () => {
    const floor = P("floor-24u-600");
    const bodies = (enclosed: boolean) => [
      equipmentSpatialBody(R8, floor, VOLTS, "balanced", 1, undefined, enclosed),
      equipmentSpatialBody(R8, WALL, VOLTS, "balanced", 1 + 8, undefined, enclosed),
      equipmentSpatialBody(R8, floor, VOLTS, "balanced", 1, { footprint: RACK_FP, count: 2 }, enclosed),
    ];
    const pins = [PRE_CHANGE_FLOOR_SHA256, PRE_CHANGE_WALL_OVF_SHA256, PRE_CHANGE_SEP_SHA256];
    const [floorBody, wallOvf, sep] = [
      equipmentSpatialBody(R8, floor, VOLTS, "balanced"),
      equipmentSpatialBody(R8, WALL, VOLTS, "balanced", 1 + 8),
      equipmentSpatialBody(R8, floor, VOLTS, "balanced", 1, { footprint: RACK_FP, count: 2 }),
    ];
    expect([floorBody, wallOvf, sep].map(sha)).toEqual(pins);
    expect(JSON.stringify(wallOvf)).toBe(PRE_CHANGE_OVERFLOW_BODY);
    expect(createHash("sha256").update(PRE_CHANGE_OVERFLOW_BODY).digest("hex")).toBe(PRE_CHANGE_WALL_OVF_SHA256);
    expect(bodies(false).map(sha)).toEqual(pins);
  });
});
