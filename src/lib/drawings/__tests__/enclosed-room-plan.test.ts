// EBATT-632 Sprint 2: the enclosedFront room-plan key — schema (strict, omit-never-null), the front-only
// clearance hatch (frontRegion over frontBand), the adapter's key + voltage, and hash invariance when absent.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { projectRoomPlan, ROOM_PLAN_LAYERS, type PlanCabinet, type RoomPlanInputs } from "../project-room-plan";
import { hashDrawingInputs, type ComposeDrawingSetInput } from "../sheet-composer";
import type { Rect } from "../sheet-model";
import { revertDf1Extents } from "./fixtures/df1-layout-revert";
import { revertDf2Labels } from "./fixtures/df2-label-revert";
import { revertDf3Symbols } from "./fixtures/df3-symbol-revert";
import { revertBf2373View } from "./fixtures/bf2373-plan-mirror-revert";
import { revertE780View } from "./fixtures/e780-hatch-clip-revert";
import { revertE800View } from "./fixtures/e800-door-revert";
import { MIXED_SOUTH_WALL, reflectCabinets } from "./fixtures/bf2373-south-wall-rooms";
import { roomSchema } from "@/app/api/v1/projects/[id]/drawings/_shared";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { PositionedCabinet } from "@/lib/3d/scene-types";
import { data as optimal } from "@/lib/3d/fixtures/optimal";
import { IEEE_484 } from "@/lib/spatial/constants";
import { frontBand } from "@/lib/spatial/enclosed-rules";
import { wallUnitWorkingSpaceM } from "@/lib/spatial/wall-mount-rules";

/** sha256(JSON.stringify(projectRoomPlan(MIXED))), captured on the UNMODIFIED project-room-plan.ts
 *  (HEAD 6911ed96, before any S2 source edit). The unkeyed path must keep these bytes.
 *  EBATT-749 (DF-2) re-pin: the V1 label moves off its symbol and the DOOR label moves into the swing;
 *  reverting ONLY those label points and anchors (revertDf2Labels) recovers 1515e96f… exactly.
 *  EBATT-750 (DF-3) re-pin: the V1 symbol gains inwardNormal {x: 0, y: -1} (north
 *  wall); stripping ONLY that key (revertDf3Symbols) recovers a1794a4e… exactly.
 *  EBATT-751 (DF-1) re-pin: extentsMm grows to hold the V1 triangle (its base reaches y = 4075);
 *  restoring ONLY the room ∪ hatch extents (revertDf1Extents) recovers f5f0c3ea… exactly.
 *  EBATT-BUGFIX-2373 re-pin: cabinets, tags, CLEARANCE hatches and y ticks are drawn north-up (mirrored about
 *  y = W/2); rebuilding the view with the frozen unmirrored projectRoomPlan (revertBf2373View) recovers a20dfd7d…
 *  exactly, and the older reverts apply to that view (newest-first).
 *  EBATT-780 re-pin: the CLEARANCE hatches are the zone clipped to the room less every footprint, one hatch per
 *  piece, and the extents grow only by what is emitted; restoring ONLY the unclipped hatches and their extents
 *  (revertE780View) recovers 2d01968c… exactly. The bf2373 chain rebuilds the view from its own frozen copy. */
const PRE_EBATT_749_MIXED_SHA256 = "1515e96f5d6ad4e07882fafc8f7b07f212de412db7385af164ff17ef92cd6800";
const PRE_EBATT_750_MIXED_SHA256 = "a1794a4e78fed6452474fc1c1a731b72921c62a4265c7f1545a021cd2f8f9cd8";
const PRE_EBATT_751_MIXED_SHA256 = "f5f0c3eaeccdcda4012f95d84b162c75994d018e1ada4400188921cfbbb552c4";
const PRE_EBATT_BUGFIX_2373_MIXED_SHA256 = "a20dfd7d50750f97a70b755797867d11fd56c1470688832541b2e3f70e5f59a0";
const PRE_EBATT_780_MIXED_SHA256 = "2d01968c1836927f36186cf0a43c8528eb51f49daa9519926fb3a5374be242dc";
// EBATT-800 re-pin: the invented corner door and its DOOR label leave the view. `revertE800View` recovers this old
// forward value exactly, and the EBATT-780 recovery applies it innermost.
const PRE_EBATT_800_MIXED_SHA256 = "efed945ba8dcafea381df24a28b91f2785a156b7a87a7374c9243b7c8c2c71d7";
const PRE_CHANGE_MIXED_SHA256 = "ef679c88d39ca35416065a6b22064c03dfd61c5c7e94cf4d17f326c5913c45f6";

const CHARGER: PlanCabinet = { rackId: "chg-1", role: "charger", xM: 1.2, yM: 0.1, widthM: 0.6, depthM: 0.5 };
const EQUIPMENT: PlanCabinet = { rackId: "eq-1", role: "equipment", xM: 3.0, yM: 0.1, widthM: 0.6, depthM: 1.0 };
const MIXED: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 4,
  cabinets: [{ rackId: "rack-1", role: "battery", xM: 0.5, yM: 0.1, widthM: 0.6, depthM: 0.6 }, CHARGER, EQUIPMENT],
  ports: [{ id: "v1", wall: "north", offsetM: 1, type: "inlet" }],
};

const MM = 1000;
const NEC_DEPTH_48V_M = 0.914;
const KEY_Y = { facing: "+y", depthM: NEC_DEPTH_48V_M } as const;

/** CLEARANCE-layer hatch regions in projectRoomPlan's tag order (charger, battery, equipment; rackId within). */
function clearanceRegions(input: RoomPlanInputs): Rect[] {
  return projectRoomPlan(input).view.hatches
    .filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance)
    .map((h) => h.region);
}

function oneCabinetRoom(cab: PlanCabinet): RoomPlanInputs {
  return { roomLengthM: 4, roomWidthM: 3, cabinets: [cab], ports: [] };
}

function expectRegion(actual: Rect, expected: Rect): void {
  expect(actual.x).toBeCloseTo(expected.x, 3);
  expect(actual.y).toBeCloseTo(expected.y, 3);
  expect(actual.w).toBeCloseTo(expected.w, 3);
  expect(actual.h).toBeCloseTo(expected.h, 3);
}

/** Today's (pre-EBATT-632) open-rack envelope, in mm. */
function openRackRegion(c: PlanCabinet): Rect {
  const maint = IEEE_484.MAINTENANCE_ACCESS * MM;
  return {
    x: c.xM * MM - maint,
    y: c.yM * MM - maint,
    w: c.widthM * MM + maint * 2,
    h: c.depthM * MM + IEEE_484.WORKING_SPACE * MM + maint,
  };
}

/** EBATT-BUGFIX-2373: an input-frame region (y from the north wall) as projectRoomPlan draws it, north-up. */
const drawn = (r: Rect, roomWidthM: number): Rect => ({ ...r, y: roomWidthM * MM - r.y - r.h });

const placement = (c: PlanCabinet) => ({ x: c.xM, y: c.yM, width: c.widthM, depth: c.depthM, height: 0 });
const ROOM_4X3 = { length: 4, width: 3 };

describe("projectRoomPlan enclosedFront (EBATT-632 S2)", () => {
  it("should hatch only the front working space of a +y enclosed cabinet", () => {
    const cab: PlanCabinet = { rackId: "rack-1", role: "battery", xM: 0.1, yM: 0.1, widthM: 0.6, depthM: 0.6, enclosedFront: KEY_Y };
    const regions = clearanceRegions(oneCabinetRoom(cab));
    const band = frontBand(ROOM_4X3, placement(cab), "north");

    expect(regions).toHaveLength(1);
    // EBATT-BUGFIX-2373: drawn north-up, the input-frame front (y 700, towards the south) is drawn at 3000 − 700.
    expectRegion(regions[0], { x: band.a0 * MM, y: 1386, w: (band.a1 - band.a0) * MM, h: 914 });
    expect(regions[0].x).toBeCloseTo(19, 3);
    expect(regions[0].w).toBeCloseTo(762, 3);
    // The hatch lies at or beyond the front plane: drawn north-up, it ends at or below it.
    expect(regions[0].y + regions[0].h).toBeLessThanOrEqual(3000 - (cab.yM + cab.depthM) * MM + 0.001);
    expect(regions[0].x).toBeGreaterThanOrEqual(0);
  });

  it("should hatch beyond the +x front for a quarter-turned enclosed cabinet", () => {
    const cab: PlanCabinet = {
      rackId: "rack-1", role: "battery", xM: 0.1, yM: 0.1, widthM: 0.6, depthM: 0.6,
      enclosedFront: { facing: "+x", depthM: NEC_DEPTH_48V_M },
    };
    const [region] = clearanceRegions(oneCabinetRoom(cab));
    const band = frontBand(ROOM_4X3, placement(cab), "east");

    expectRegion(region, { x: 700, y: 3000 - band.a1 * MM, w: 914, h: (band.a1 - band.a0) * MM });
  });

  it("should widen a narrow end-wall unit's band to 762 mm and shift it inside the room", () => {
    const cab: PlanCabinet = { rackId: "rack-1", role: "battery", xM: 0.1, yM: 0.1, widthM: 0.5, depthM: 0.6, enclosedFront: KEY_Y };
    const [region] = clearanceRegions(oneCabinetRoom(cab));

    expect(region.x).toBeCloseTo(0, 3);
    expect(region.w).toBeCloseTo(762, 3);
  });

  it("should leave unkeyed hatches on today's formula and keep the unkeyed MIXED bytes", () => {
    const keyed: PlanCabinet = { ...MIXED.cabinets[0], enclosedFront: KEY_Y };
    const keyedRoom: RoomPlanInputs = { ...MIXED, cabinets: [keyed, CHARGER, EQUIPMENT] };
    const keyedView = projectRoomPlan(keyedRoom).view;
    // Pre-EBATT-780 (revertE780View): one unclipped region per unit, in tag order.
    const [charger, battery, equipment] = revertE780View(keyedView, keyedRoom).hatches.map((h) => h.region);
    const band = frontBand({ length: 6, width: 4 }, placement(keyed), "north");
    const bandRegion: Rect = { x: band.a0 * MM, y: 2386, w: (band.a1 - band.a0) * MM, h: 914 };

    expectRegion(charger, drawn(openRackRegion(CHARGER), 4));
    expectRegion(equipment, drawn(openRackRegion(EQUIPMENT), 4));
    expectRegion(battery, bandRegion);
    // EBATT-780 (OD-4): every live piece lies inside the 6 × 4 m room and off every footprint, and the keyed battery's
    // band is emitted unchanged (nothing clips or cuts it).
    const live = clearanceRegions(keyedRoom);
    const footprints = keyedView.rects.filter((r) => r.layer === ROOM_PLAN_LAYERS.equipment);
    for (const r of live) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(6000 + 1e-6);
      expect(r.y + r.h).toBeLessThanOrEqual(4000 + 1e-6);
      for (const f of footprints) {
        const ox = Math.min(r.x + r.w, f.x + f.w) - Math.max(r.x, f.x);
        const oy = Math.min(r.y + r.h, f.y + f.h) - Math.max(r.y, f.y);
        expect(Math.max(0, ox) * Math.max(0, oy)).toBeLessThanOrEqual(1e-6);
      }
    }
    const sameRect = (r: Rect): boolean => (["x", "y", "w", "h"] as const).every((k) => Math.abs(r[k] - bandRegion[k]) <= 0.001);
    expect(live.filter(sameRect)).toHaveLength(1);

    // V1 (north, 1000 mm) is clamped off its port x: 100 + 18 characters × 128 / 2 = 1252. EBATT-BUGFIX-2373: on
    // MIXED's drawn-south-wall reflection, the layout this was pinned on; MIXED itself now displaces V1 with a leader.
    expect(MIXED_SOUTH_WALL).toEqual(reflectCabinets(MIXED));
    expect(projectRoomPlan(MIXED_SOUTH_WALL).view.labels.find((l) => l.text === "V1 (inlet, 1000mm)"))
      .toMatchObject({ at: { x: 1252, y: 3538 }, anchor: "middle" });
    const plan = projectRoomPlan(MIXED);
    expect(plan.view.labels.find((l) => l.text === "V1 (inlet, 1000mm)"))
      .toMatchObject({ at: { x: 100, y: 2988 }, anchor: "start" });
    expect(plan.view.symbols.find((s) => s.kind === "inlet")).toMatchObject({ inwardNormal: { x: 0, y: -1 } });
    // EBATT-780: the hatches no longer reach past the west and north walls, so the extents are the room and V1's base.
    expect(plan.view.extentsMm).toEqual({ x: 0, y: 0, w: 6000, h: 4075 });
    // EBATT-800: revertE800View innermost restores the invented door the pre-780 pin contains.
    const unclipped = revertE780View(revertE800View(plan.view, MIXED), MIXED);
    expect(unclipped.extentsMm).toEqual({ x: -110, y: 0, w: 6110, h: 4510 });
    const doorOnly = createHash("sha256").update(JSON.stringify({ ...plan, view: revertE800View(plan.view, MIXED) })).digest("hex");
    expect(doorOnly).toBe(PRE_EBATT_800_MIXED_SHA256);
    const clipOnly = createHash("sha256").update(JSON.stringify({ ...plan, view: unclipped })).digest("hex");
    expect(clipOnly).toBe(PRE_EBATT_780_MIXED_SHA256);
    const unmirrored = revertBf2373View(MIXED);
    const mirrorOnly = createHash("sha256").update(JSON.stringify({ ...plan, view: unmirrored })).digest("hex");
    expect(mirrorOnly).toBe(PRE_EBATT_BUGFIX_2373_MIXED_SHA256);
    const extentsOnly = createHash("sha256").update(JSON.stringify({ ...plan, view: revertDf1Extents(unmirrored) })).digest("hex");
    expect(extentsOnly).toBe(PRE_EBATT_751_MIXED_SHA256);
    const stripped = createHash("sha256")
      .update(JSON.stringify({ ...plan, view: revertDf3Symbols(revertDf1Extents(unmirrored)) })).digest("hex");
    expect(stripped).toBe(PRE_EBATT_750_MIXED_SHA256);
    const reverted = createHash("sha256")
      .update(JSON.stringify({ ...plan, view: revertDf2Labels(revertDf3Symbols(revertDf1Extents(unmirrored))) })).digest("hex");
    expect(reverted).toBe(PRE_EBATT_749_MIXED_SHA256);
    const sha = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
    expect(sha).toBe(PRE_CHANGE_MIXED_SHA256);
  });
});

/** Minimal PositionedCabinet for the fields the adapter reads (pattern of scene-to-room-plan.test.ts). */
function unit(over: { rotation?: number; enclosed?: true }): PositionedCabinet {
  return {
    position: { x: 0, y: 0, z: 0 },
    rotation: over.rotation ?? 0,
    data: { cabinet: { width: 0.6, depth: 0.8 } } as unknown as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    rackId: "rack-1",
    batteryCount: 4,
    kind: "cabinet",
    ...(over.enclosed ? { enclosed: over.enclosed } : {}),
  };
}

function scene(cabinets: PositionedCabinet[]): SceneData {
  return {
    room: { length: 6, width: 4, height: 3 },
    cabinets,
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "c1",
  } as SceneData;
}

describe("sceneToRoomPlan enclosedFront (EBATT-632 S2)", () => {
  it("should key a flagged scene unit with the voltage's working-space depth and its facing", () => {
    expect(sceneToRoomPlan(scene([unit({ enclosed: true })]), 48).cabinets[0].enclosedFront).toEqual(KEY_Y);

    const at120 = sceneToRoomPlan(scene([unit({ enclosed: true })]), 120).cabinets[0].enclosedFront;
    expect(at120?.depthM).toBe(wallUnitWorkingSpaceM(120));
    expect(at120?.depthM).toBeCloseTo(0.914, 3);

    const turned = sceneToRoomPlan(scene([unit({ enclosed: true, rotation: Math.PI / 2 })]), 48).cabinets[0];
    expect(turned.enclosedFront?.facing).toBe("+x");

    const unflagged = sceneToRoomPlan(scene([unit({})]), 48).cabinets[0];
    expect("enclosedFront" in unflagged).toBe(false);

    const noVoltage = sceneToRoomPlan(scene([unit({ enclosed: true })]));
    expect(noVoltage).toEqual(sceneToRoomPlan(scene([unit({})])));
    expect(JSON.stringify(noVoltage)).not.toContain("enclosedFront");
  });
});

describe("roomSchema enclosedFront (EBATT-632 S2)", () => {
  const base = { rackId: "rack-1", role: "battery", xM: 0.1, yM: 0.1, widthM: 0.6, depthM: 0.6 };
  const room = (cab: Record<string, unknown>) => ({ roomLengthM: 4, roomWidthM: 3, cabinets: [cab], ports: [] });

  it("should accept the strict enclosedFront key and reject null, extra keys, a bad facing and a zero depth", () => {
    const parsed = roomSchema.parse(room({ ...base, enclosedFront: KEY_Y }));
    expect(parsed.cabinets[0].enclosedFront).toEqual(KEY_Y);

    const rejected = [
      null,
      { ...KEY_Y, extra: 1 },
      { facing: "-y", depthM: NEC_DEPTH_48V_M },
      { facing: "+y", depthM: 0 },
      { facing: "+y", depthM: 6 },
    ];
    for (const enclosedFront of rejected) {
      expect(roomSchema.safeParse(room({ ...base, enclosedFront })).success).toBe(false);
    }

    const unkeyed = roomSchema.parse(room(base));
    expect(Object.prototype.hasOwnProperty.call(unkeyed.cabinets[0], "enclosedFront")).toBe(false);
  });
});

describe("hashDrawingInputs with an unkeyed room (EBATT-632 S2)", () => {
  it("should hash a schema-parsed unkeyed room equal to the directly-built one", async () => {
    const input: ComposeDrawingSetInput = {
      systemData: optimal,
      room: MIXED,
      electrical: {
        systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
        model: null, manufacturer: null, chemistry: null, blockVoltageV: null, cellCount: null, capacityAh: null,
        weightKg: null, seriesGroups: null, parallelGroups: null, quantity: null,
      },
      issueDate: "2026-10-08",
      projectName: "Enclosed",
      projectCode: null,
      revisions: [],
    };

    expect(await hashDrawingInputs({ ...input, room: roomSchema.parse(input.room) })).toBe(await hashDrawingInputs(input));
  });
});
