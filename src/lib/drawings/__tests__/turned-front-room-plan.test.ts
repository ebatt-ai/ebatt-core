// EBATT-767 Sprint 2: PlanCabinet.front reaches the projection. An open-rule unit hatches its working space on its
// front ('+y' or '+x', absent ⇒ '+y', byte-identical to before), an enclosed unit follows enclosedFront only, the
// route schema keeps and checks the key, and an absent key leaves hashDrawingInputs invariant.
// EBATT-780 (OD-4): the hatch is the zone clipped to the room less every footprint, one region per piece. Cases 1-4
// keep their EBATT-767 assertions on the pre-EBATT-780 hatches (revertE780View) and add the pieces.
import { describe, expect, it } from "vitest";
import { projectRoomPlan, ROOM_PLAN_LAYERS, type PlanCabinet, type RoomPlanInputs } from "../project-room-plan";
import { hashDrawingInputs, type ComposeDrawingSetInput } from "../sheet-composer";
import type { Rect } from "../sheet-model";
import { LIVE_ROOM } from "./fixtures/dl4-live-room";
import { PRJ_27569B_6X6_ROOM } from "./fixtures/prj-27569b-6x6-room";
import { PRJ_27569B_SET4_ROOM } from "./fixtures/prj-27569b-set4-room";
import { revertE780View } from "./fixtures/e780-hatch-clip-revert";
import { roomSchema } from "@/app/api/v1/projects/[id]/drawings/_shared";
import { data as optimal } from "@/lib/3d/fixtures/optimal";

const TOL = 0.001;
const WORKING_SPACE_MM = 914;
const MAINTENANCE_MM = 610;

/** One open-rule battery unit; turned a quarter it is drawn at x 3000–3600, y 3200–4000 in a 6 × 6 m room. */
const UNIT: PlanCabinet = { rackId: "C2", role: "battery", xM: 3.0, yM: 2.0, widthM: 0.6, depthM: 0.8 };
const FOOTPRINT = { x0: 3000, x1: 3600, y0: 3200, y1: 4000 };

function room(...cabinets: PlanCabinet[]): RoomPlanInputs {
  return { roomLengthM: 6, roomWidthM: 6, cabinets, ports: [] };
}

/** CLEARANCE-layer hatch regions in projectRoomPlan's tag order (charger, battery, equipment; rackId within). */
function clearanceRegions(input: RoomPlanInputs): Rect[] {
  return projectRoomPlan(input).view.hatches
    .filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance)
    .map((h) => h.region);
}

/** The pre-EBATT-780 CLEARANCE regions (one unclipped rectangle per unit), in the same tag order. */
function unclippedRegions(input: RoomPlanInputs): Rect[] {
  return revertE780View(projectRoomPlan(input).view, input).hatches
    .filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance)
    .map((h) => h.region);
}

/** `regions` equal `want` in order, each within TOL. */
function expectRegions(regions: Rect[], want: { x: number; y: number; w: number; h: number }[]): void {
  expect(regions).toHaveLength(want.length);
  regions.forEach((r, i) => expectRegion(r, want[i]));
}

function expectRegion(r: Rect, want: { x: number; y: number; w: number; h: number }): void {
  expect(Math.abs(r.x - want.x)).toBeLessThanOrEqual(TOL);
  expect(Math.abs(r.y - want.y)).toBeLessThanOrEqual(TOL);
  expect(Math.abs(r.w - want.w)).toBeLessThanOrEqual(TOL);
  expect(Math.abs(r.h - want.h)).toBeLessThanOrEqual(TOL);
}

/** Region spans (mm) as [x0, x1, y0, y1], rounded to whole mm. */
function spans(r: Rect): number[] {
  return [r.x, r.x + r.w, r.y, r.y + r.h].map((v) => Math.round(v));
}

/** Every unit keyed with the front roomSchema accepts: its enclosed facing, else '+y'. */
function keyedPlusY(input: RoomPlanInputs): RoomPlanInputs {
  return { ...input, cabinets: input.cabinets.map((c) => ({ ...c, front: c.enclosedFront?.facing ?? "+y" })) };
}

/** Every unit with the front key omitted (never `front: undefined`). */
function unkeyed(input: RoomPlanInputs): RoomPlanInputs {
  return { ...input, cabinets: input.cabinets.map(({ front: _front, ...rest }) => rest) };
}

describe("open-rule hatch on a quarter-turned unit (EBATT-767, case 1)", () => {
  it("should put the 914 mm working space east of a unit keyed front +x and 610 mm on the other three sides", () => {
    const regions = unclippedRegions(room({ ...UNIT, front: "+x" }));
    expect(regions).toHaveLength(1);
    const [r] = regions;
    expectRegion(r, { x: 2390, y: 2590, w: 2124, h: 2020 });
    expect(r.x + r.w - FOOTPRINT.x1).toBeCloseTo(WORKING_SPACE_MM, 6);
    expect(FOOTPRINT.x0 - r.x).toBeCloseTo(MAINTENANCE_MM, 6);
    expect(r.y + r.h - FOOTPRINT.y1).toBeCloseTo(MAINTENANCE_MM, 6);
    expect(FOOTPRINT.y0 - r.y).toBeCloseTo(MAINTENANCE_MM, 6);
    // EBATT-780: four arms, corners out: working space east, then maintenance west, then the input frame's north
    // (drawn y 4000–4610) and south (drawn y 2590–3200).
    expectRegions(clearanceRegions(room({ ...UNIT, front: "+x" })), [
      { x: 3600, y: 3200, w: 914, h: 800 },
      { x: 2390, y: 3200, w: 610, h: 800 },
      { x: 3000, y: 4000, w: 600, h: 610 },
      { x: 3000, y: 2590, w: 600, h: 610 },
    ]);
  });
});

describe("absent front ≡ '+y' (EBATT-767, case 2)", () => {
  it("should give the same +y envelope keyed '+y' and unkeyed", () => {
    const want = { x: 2390, y: 2286, w: 1820, h: 2324 };
    const [keyedRegion] = unclippedRegions(room({ ...UNIT, front: "+y" }));
    const [unkeyedRegion] = unclippedRegions(room(UNIT));
    expectRegion(keyedRegion, want);
    expectRegion(unkeyedRegion, want);
    // EBATT-780: front (drawn south), rear, west, east.
    const pieces = [
      { x: 3000, y: 2286, w: 600, h: 914 },
      { x: 3000, y: 4000, w: 600, h: 610 },
      { x: 2390, y: 3200, w: 610, h: 800 },
      { x: 3600, y: 3200, w: 610, h: 800 },
    ];
    expectRegions(clearanceRegions(room({ ...UNIT, front: "+y" })), pieces);
    expectRegions(clearanceRegions(room(UNIT)), pieces);
  });

  it.each([
    ["PRJ_27569B_SET4_ROOM", PRJ_27569B_SET4_ROOM],
    ["PRJ_27569B_6X6_ROOM", PRJ_27569B_6X6_ROOM],
    ["LIVE_ROOM", LIVE_ROOM],
  ])("should project %s to the same JSON with every unit keyed '+y' and with none", (_name, input) => {
    const bare = unkeyed(input);
    expect(bare.cabinets.some((c) => Object.prototype.hasOwnProperty.call(c, "front"))).toBe(false);
    expect(JSON.stringify(projectRoomPlan(keyedPlusY(input)))).toBe(JSON.stringify(projectRoomPlan(bare)));
  });
});

/** EBATT-780 spec §5 Sprint 2 test 3: the set-4 room's pieces, drawn frame, in emission order. */
const C1_PIECE = { x: 2500, y: 4233, w: 800, h: 1067 };
const EQ1_PIECES = [
  { x: 914, y: 3472, w: 600, h: 914 },
  { x: 914, y: 5086, w: 600, h: 610 },
  { x: 304, y: 4386, w: 610, h: 700 },
  { x: 1514, y: 4386, w: 610, h: 700 },
];
const SET4_PIECES = [
  C1_PIECE,
  { x: 3300, y: 4386, w: 800, h: 914 },
  { x: 3300, y: 5900, w: 800, h: 100 },
  { x: 4100, y: 5300, w: 610, h: 600 },
  ...EQ1_PIECES,
];

describe("PRJ_27569B_SET4_ROOM baseline (EBATT-767, case 3)", () => {
  it("should hatch C1, C2 and EQ1 where the PRD's run on main reports, inside those extents", () => {
    const [c1, c2, eq1] = unclippedRegions(PRJ_27569B_SET4_ROOM);
    expect(spans(c1)).toEqual([2500, 3300, 4233, 5300]);
    expect(spans(c2)).toEqual([2690, 4710, 4386, 6510]);
    expect(spans(eq1)).toEqual([304, 2124, 3472, 5696]);
    const view = projectRoomPlan(PRJ_27569B_SET4_ROOM).view;
    expectRegion(revertE780View(view, PRJ_27569B_SET4_ROOM).extentsMm, { x: -150, y: -150, w: 6150, h: 6660 });
    // EBATT-780: C1 unchanged; C2's west arm lies wholly on C1 and is gone, its rear arm is clipped to the 100 mm
    // before the north wall; EQ1 keeps four arms. The extents end at the walls and the vent apexes.
    expectRegions(clearanceRegions(PRJ_27569B_SET4_ROOM), SET4_PIECES);
    expectRegion(view.extentsMm, { x: -150, y: -150, w: 6150, h: 6150 });
  });
});

describe("set-4 room with C2 turned (EBATT-767, case 4)", () => {
  it("should move only C2's region, to x 2690–4814 × y 4490–6510", () => {
    const turned: RoomPlanInputs = {
      ...PRJ_27569B_SET4_ROOM,
      cabinets: PRJ_27569B_SET4_ROOM.cabinets.map((c) =>
        c.rackId === "C2" ? { ...c, widthM: 0.6, depthM: 0.8, front: "+x" as const } : c),
    };
    const [c1, c2, eq1] = unclippedRegions(turned);
    const [baseC1, , baseEq1] = unclippedRegions(PRJ_27569B_SET4_ROOM);
    expect(spans(c2)).toEqual([2690, 4814, 4490, 6510]);
    expect(c1).toEqual(baseC1);
    expect(eq1).toEqual(baseEq1);
    // EBATT-780: C1's piece and EQ1's four equal the unturned room's; C2's rear arm less C1 leaves the 200 mm south
    // of C1 (drawn y 5100–5300), and its north arm is clipped to 100 mm.
    expectRegions(clearanceRegions(turned), [
      C1_PIECE,
      { x: 3900, y: 5100, w: 914, h: 800 },
      { x: 2690, y: 5100, w: 610, h: 200 },
      { x: 3300, y: 5900, w: 600, h: 100 },
      { x: 3300, y: 4490, w: 600, h: 610 },
      ...EQ1_PIECES,
    ]);
  });
});

describe("enclosed unit follows enclosedFront only (EBATT-767, case 5)", () => {
  it("should give an enclosed +x unit keyed front +x the same front-only region as without front", () => {
    const enclosed: PlanCabinet = { ...UNIT, enclosedFront: { facing: "+x", depthM: 0.914 } };
    const withFront = clearanceRegions(room({ ...enclosed, front: "+x" }));
    const without = clearanceRegions(room(enclosed));
    expect(withFront).toEqual(without);
    expect(withFront[0].x).toBeCloseTo((UNIT.xM + UNIT.widthM) * 1000, 6);
    expect(withFront[0].w).toBeCloseTo(WORKING_SPACE_MM, 6);
  });
});

describe("roomSchema front (EBATT-767, case 6)", () => {
  const base = { rackId: "rack-1", role: "battery", xM: 0.1, yM: 0.1, widthM: 0.6, depthM: 0.6 };
  const one = (cab: Record<string, unknown>): Record<string, unknown> =>
    ({ roomLengthM: 4, roomWidthM: 3, cabinets: [cab], ports: [] });

  it.each(["+y", "+x"] as const)("should keep front %s", (front) => {
    expect(roomSchema.parse(one({ ...base, front })).cabinets[0].front).toBe(front);
  });

  it.each([["-x"], [null], [""]])("should reject front %j", (front) => {
    expect(roomSchema.safeParse(one({ ...base, front })).success).toBe(false);
  });

  it("should reject a front that disagrees with enclosedFront.facing and accept them equal", () => {
    const enclosedFront = { facing: "+x", depthM: 0.914 };
    const mismatch = roomSchema.safeParse(one({ ...base, front: "+y", enclosedFront }));
    expect(mismatch.success).toBe(false);
    expect(mismatch.error?.issues[0]?.path).toEqual(["cabinets", 0, "front"]);
    expect(roomSchema.safeParse(one({ ...base, front: "+x", enclosedFront })).success).toBe(true);
  });

  it("should parse an unkeyed cabinet with no front own-property", () => {
    const parsed = roomSchema.parse(one(base));
    expect(Object.prototype.hasOwnProperty.call(parsed.cabinets[0], "front")).toBe(false);
  });
});

describe("hashDrawingInputs and the front key (EBATT-767, case 7)", () => {
  const input: ComposeDrawingSetInput = {
    systemData: optimal,
    room: PRJ_27569B_6X6_ROOM,
    electrical: {
      systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
      model: null, manufacturer: null, chemistry: null, blockVoltageV: null, cellCount: null, capacityAh: null,
      weightKg: null, seriesGroups: null, parallelGroups: null, quantity: null,
    },
    issueDate: "2026-10-08",
    projectName: "Turned front",
    projectCode: null,
    revisions: [],
  };

  it("should hash a schema-parsed unkeyed room equal to the unparsed one", async () => {
    expect(await hashDrawingInputs({ ...input, room: roomSchema.parse(input.room) })).toBe(await hashDrawingInputs(input));
  });

  it("should hash the same room keyed '+y' differently from unkeyed (the one-time inputsHash change, spec §9)", async () => {
    const keyed = { ...input, room: roomSchema.parse(keyedPlusY(input.room)) };
    expect(await hashDrawingInputs(keyed)).not.toBe(await hashDrawingInputs(input));
  });
});
