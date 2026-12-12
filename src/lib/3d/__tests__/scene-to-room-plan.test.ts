import { describe, it, expect } from "vitest";
import { sceneToRoomPlan } from "../scene-to-room-plan";
import { UnsupportedRotationError } from "../unit-front";
import type { SceneData } from "../spatial-bridge";
import type { EquipmentRackSceneData, PositionedCabinet, RackUnitSceneData } from "../scene-types";
import { roomSchema } from "@/app/api/v1/projects/[id]/drawings/_shared";
import { projectRoomPlan } from "@/lib/drawings/project-room-plan";
import { PRJ_27569B_SET4_ROOM } from "@/lib/drawings/__tests__/fixtures/prj-27569b-set4-room";
import { G1_SLOTS, makeElevation, P, ROWS, WALL_SLOTS, wallEl } from "@/components/3d/__tests__/equipment-rack-fixtures";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import type { LayoutCandidate } from "../../spatial/types";
import {
  buildSceneGoldens, candidate, goldenSourceCandidates, GOLDEN_INPUT_IDS, ROOM, ROOM_ANALYSIS,
} from "./fixtures/scene-golden-inputs";

/** ADR-024 discriminant part; a spread of this union compiles under §4.2. */
type KindFields =
  | { kind: "cabinet" }
  | { kind: "chargerCabinet" }
  | { kind: "dcEnclosure"; role: "charger" | "battery" }
  | { kind: "openRack"; rack: RackUnitSceneData }
  | { kind: "equipmentRack"; elevation: EquipmentRackSceneData };

/** Minimal PositionedCabinet for the fields the adapter reads. Only `data` is
 *  cast, so tsc still checks the unit's discriminant. */
function cabinet(over: {
  rackId?: string;
  x?: number;
  z?: number;
  rotation?: number;
  width?: number;
  depth?: number;
  fields?: KindFields;
}): PositionedCabinet {
  const cab = { cabinet: { width: over.width ?? 0.6, depth: over.depth ?? 0.8 } };
  return {
    position: { x: over.x ?? 0, y: 0, z: over.z ?? 0 },
    rotation: over.rotation ?? 0,
    data: cab as unknown as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    rackId: over.rackId ?? "rack-1",
    batteryCount: 4,
    ...(over.fields ?? { kind: "cabinet" }),
  };
}

function scene(over: Partial<SceneData>): SceneData {
  return {
    room: { length: 6, width: 4, height: 3 },
    cabinets: [],
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "c1",
    ...over,
  } as SceneData;
}

describe("sceneToRoomPlan", () => {
  it("passes room dimensions through unchanged", () => {
    const plan = sceneToRoomPlan(scene({ room: { length: 8, width: 5, height: 3 } }));
    expect(plan.roomLengthM).toBe(8);
    expect(plan.roomWidthM).toBe(5);
  });

  it("shifts a center-origin cabinet to the corner-origin top-left (west=x0, north=y0)", () => {
    // Cabinet at world centre (0,0) in a 6×4 room, 0.6×0.8 footprint, no rotation.
    const plan = sceneToRoomPlan(scene({ cabinets: [cabinet({ x: 0, z: 0 })] }));
    const c = plan.cabinets[0];
    expect(c.widthM).toBe(0.6);
    expect(c.depthM).toBe(0.8);
    expect(c.xM).toBeCloseTo(3 - 0.3); // L/2 - widthM/2 = 2.7
    expect(c.yM).toBeCloseTo(2 - 0.4); // W/2 - depthM/2 = 1.6
    expect(c.role).toBe("battery");
  });

  it("maps the west/north walls to the plan origin", () => {
    // A cabinet pushed to the north-west corner: world x=-L/2+w/2, z=-W/2+d/2 ⇒ plan (0,0).
    const plan = sceneToRoomPlan(scene({ cabinets: [cabinet({ x: -3 + 0.3, z: -2 + 0.4 })] }));
    expect(plan.cabinets[0].xM).toBeCloseTo(0);
    expect(plan.cabinets[0].yM).toBeCloseTo(0);
  });

  it("swaps width/depth for a quarter-turned cabinet", () => {
    const plan = sceneToRoomPlan(
      scene({ cabinets: [cabinet({ x: 0, z: 0, rotation: Math.PI / 2, width: 0.6, depth: 0.8 })] }),
    );
    expect(plan.cabinets[0].widthM).toBe(0.8);
    expect(plan.cabinets[0].depthM).toBe(0.6);
    expect(plan.cabinets[0].xM).toBeCloseTo(3 - 0.4);
    expect(plan.cabinets[0].yM).toBeCloseTo(2 - 0.3);
  });

  it("preserves the charger role", () => {
    const plan = sceneToRoomPlan(scene({ cabinets: [cabinet({ fields: { kind: "chargerCabinet" } })] }));
    expect(plan.cabinets[0].role).toBe("charger");
  });

  it("derives the role from the unit kind (DC enclosures, open racks)", () => {
    const cabinets = [
      cabinet({ fields: { kind: "dcEnclosure", role: "charger" } }),
      cabinet({ fields: { kind: "dcEnclosure", role: "battery" } }),
      cabinet({ fields: { kind: "openRack", rack: {} as RackUnitSceneData } }),
    ];
    const plan = sceneToRoomPlan(scene({ cabinets }));
    expect(plan.cabinets.map((c) => c.role)).toEqual(["charger", "battery", "battery"]);
  });

  it("maps an equipment rack unit to the equipment role (EBATT-599)", () => {
    const plan = sceneToRoomPlan(
      scene({ cabinets: [cabinet({ fields: { kind: "equipmentRack", elevation: wallEl } })] }),
    );
    expect(plan.cabinets[0].role).toBe("equipment");
  });

  it("derives every unit kind's role in a mixed scene (EBATT-599)", () => {
    const cabinets = [
      cabinet({ fields: { kind: "chargerCabinet" } }),
      cabinet({}),
      cabinet({ fields: { kind: "dcEnclosure", role: "battery" } }),
      cabinet({ fields: { kind: "openRack", rack: {} as RackUnitSceneData } }),
      cabinet({ fields: { kind: "equipmentRack", elevation: wallEl } }),
    ];
    const plan = sceneToRoomPlan(scene({ cabinets }));
    expect(plan.cabinets.map((c) => c.role)).toEqual(["charger", "battery", "battery", "battery", "equipment"]);
  });

  it("produces a room the drawings request schema accepts for an equipment scene (EBATT-599)", () => {
    const plan = sceneToRoomPlan(
      scene({ cabinets: [cabinet({ fields: { kind: "equipmentRack", elevation: wallEl } })] }),
    );
    expect(roomSchema.safeParse(plan).success).toBe(true);
    // Negative control: an unknown role is rejected, so the assertion above can fail.
    const bad = { ...plan, cabinets: [{ ...plan.cabinets[0], role: "rack" }] };
    expect(roomSchema.safeParse(bad).success).toBe(false);
  });

  it("maps vent ports (offset → offsetM) and tolerates none", () => {
    expect(sceneToRoomPlan(scene({})).ports).toEqual([]);
    const plan = sceneToRoomPlan(
      scene({
        ventPorts: [
          { id: "v1", wall: "north", offset: 1.2, type: "inlet", heightM: 0.3 },
          { id: "v2", wall: "south", offset: 2.0, type: "outlet" },
        ] as SceneData["ventPorts"],
      }),
    );
    expect(plan.ports).toEqual([
      { id: "v1", wall: "north", offsetM: 1.2, type: "inlet", heightM: 0.3 },
      { id: "v2", wall: "south", offsetM: 2.0, type: "outlet", heightM: undefined },
    ]);
  });

  it("carries a port's airflow class and omits it when absent (EBATT-818)", () => {
    const plan = sceneToRoomPlan(
      scene({
        ventPorts: [
          { id: "v1", wall: "north", offset: 1.2, type: "inlet", heightM: 0.3, airflow: "fan" },
          { id: "v2", wall: "south", offset: 2.0, type: "outlet" },
        ] as SceneData["ventPorts"],
      }),
    );
    expect(plan.ports[0]).toEqual({
      id: "v1", wall: "north", offsetM: 1.2, type: "inlet", heightM: 0.3, airflow: "fan",
    });
    expect(plan.ports[1]).toEqual({
      id: "v2", wall: "south", offsetM: 2.0, type: "outlet", heightM: undefined,
    });
    // Omit-never-null: a port without a class has no key, so the request keeps today's bytes.
    expect("airflow" in plan.ports[1]).toBe(false);
  });
});

/** EBATT-619 D6: each drawn corner sits on its optimizer slot, centred when the unit is smaller (offset 0 when it fills it). */
function expectCornersOnSlots(s: SceneData, cand: LayoutCandidate): void {
  const plan = sceneToRoomPlan(s);
  expect(plan.cabinets).toHaveLength(cand.positions.length);
  for (const unit of plan.cabinets) {
    const p = cand.positions.find((q) => q.rackId === unit.rackId);
    expect(p, unit.rackId).toBeDefined();
    if (!p) continue;
    expect(Math.abs(unit.xM - p.x - (cand.effectiveRackWidth - unit.widthM) / 2), `${unit.rackId} x`).toBeLessThanOrEqual(0.001);
    expect(Math.abs(unit.yM - p.y - (cand.effectiveRackDepth - unit.depthM) / 2), `${unit.rackId} y`).toBeLessThanOrEqual(0.001);
  }
}

describe("sceneToRoomPlan — drawing corner = optimizer corner (EBATT-619)", () => {
  const G = buildSceneGoldens();
  const C = goldenSourceCandidates();
  const unit = (id: (typeof GOLDEN_INPUT_IDS)[number], rackId: string) => {
    const u = sceneToRoomPlan(G[id].scene).cabinets.find((c) => c.rackId === rackId);
    if (!u) throw new Error(`${id}: no ${rackId}`);
    return u;
  };

  it.each(GOLDEN_INPUT_IDS)("should draw every %s golden unit at its optimizer corner (case 1)", (id) => {
    expectCornersOnSlots(G[id].scene, C[id]);
  });

  it("should centre the smaller-than-slot DC battery and envelope charger in their slots (case 1)", () => {
    const battery = unit("dc", "rack-1");
    expect(battery.widthM).toBeCloseTo(1.2, 9);
    expect(Math.abs(battery.xM - 3.3)).toBeLessThanOrEqual(0.001); // corner 3.0 + (1.8 − 1.2)/2
    const charger = unit("cabinet-charger-envelope", "rack-0");
    expect(charger.widthM).toBeCloseTo(0.8, 9);
    expect(Math.abs(charger.xM - 1.6)).toBeLessThanOrEqual(0.001); // corner 1.5 + (1.0 − 0.8)/2
  });

  it("should draw the mechanical-handshake rack-1 at the 0.914 m clearance corner, not 0.614/0.414 (#1505, case 1)", () => {
    const u = unit("mechanical-handshake", "rack-1");
    expect(Math.abs(u.xM - 0.914)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(u.yM - 0.914)).toBeLessThanOrEqual(0.001);
  });

  const equipment: [string, typeof G1_SLOTS, number, number, number][] = [
    ["floor-24u-600", G1_SLOTS, 20, 0.6, 0.5],
    ["wall-12u-600", WALL_SLOTS, 10, 0.6, 0.45],
  ];
  const cases = equipment.flatMap(([id, slots, free, w, d]) =>
    ([[w, d, 0], [d, w, Math.PI / 2]] as const).map(([ew, ed, rot]) => [id, slots, free, ew, ed, rot] as const),
  );
  it.each(cases)("should draw the %s equipment rack at its optimizer corner (eff %s × %s … rotation %s, case 2)", (id, slots, free, w, d, rot) => {
    const c = candidate("eq", 1, w, d);
    const s = bridgeEquipmentElevationToScene(c, ROOM, makeElevation(id, slots, free), P(id), ROWS, ROOM_ANALYSIS);
    expect(s.cabinets[0].rotation).toBe(rot);
    expectCornersOnSlots(s, c);
  });
});

describe("sceneToRoomPlan — the front comes from unitFront (EBATT-767, OD-3, case 7)", () => {
  const VOLTS = 48;
  const flagged = (rotation: number): PositionedCabinet => ({ ...cabinet({ rackId: "rack-3", rotation }), enclosed: true });

  it.each([
    ["a half turn, with systemVoltage", Math.PI, VOLTS],
    ["a half turn, without systemVoltage", Math.PI, undefined],
    ["a three-quarter turn", (3 * Math.PI) / 2, VOLTS],
  ])("should throw UnsupportedRotationError naming the unit for %s", (_label, rotation, volts) => {
    const run = (): unknown => sceneToRoomPlan(scene({ cabinets: [flagged(rotation)] }), volts);
    expect(run).toThrow(UnsupportedRotationError);
    expect(run).toThrow(expect.objectContaining({ rackId: "rack-3" }));
  });

  it("should give the same plan at 2π + 1e-7 as at 0", () => {
    const at = (rotation: number): ReturnType<typeof sceneToRoomPlan> =>
      sceneToRoomPlan(scene({ cabinets: [flagged(rotation)] }), VOLTS);
    expect(at(2 * Math.PI + 1e-7)).toEqual(at(0));
  });

  it("should swap width and depth and face +x at a quarter turn", () => {
    const [c] = sceneToRoomPlan(scene({ cabinets: [flagged(Math.PI / 2)] }), VOLTS).cabinets;
    expect(c.widthM).toBe(0.8);
    expect(c.depthM).toBe(0.6);
    expect(c.enclosedFront?.facing).toBe("+x");
  });

});

describe("sceneToRoomPlan — every unit carries its front (EBATT-767 Sprint 2, case 8)", () => {
  const VOLTS = 48;
  const roles: [string, KindFields][] = [
    ["battery", { kind: "cabinet" }],
    ["charger", { kind: "chargerCabinet" }],
    ["equipment", { kind: "equipmentRack", elevation: wallEl }],
  ];
  const turns = [
    [0, "+y"],
    [Math.PI / 2, "+x"],
  ] as const;
  const cases = roles.flatMap(([role, fields]) => turns.map(([rotation, front]) => [role, rotation, front, fields] as const));

  it.each(cases)("should key a %s unit at rotation %s with front %s", (role, rotation, front, fields) => {
    const [c] = sceneToRoomPlan(scene({ cabinets: [cabinet({ rotation, fields })] }), VOLTS).cabinets;
    expect(c.role).toBe(role);
    expect(c.front).toBe(front);
  });

  it.each(turns)("should give a flagged unit at rotation %s an enclosedFront facing its front (%s)", (rotation, front) => {
    const flagged: PositionedCabinet = { ...cabinet({ rotation }), enclosed: true };
    const [c] = sceneToRoomPlan(scene({ cabinets: [flagged] }), VOLTS).cabinets;
    expect(c.front).toBe(front);
    expect(c.enclosedFront?.facing).toBe(c.front);
  });

  it.each(turns)("should give an unflagged unit at rotation %s a front (%s) and no enclosedFront", (rotation, front) => {
    const [c] = sceneToRoomPlan(scene({ cabinets: [cabinet({ rotation })] }), VOLTS).cabinets;
    expect(c.front).toBe(front);
    expect(Object.prototype.hasOwnProperty.call(c, "enclosedFront")).toBe(false);
  });
});

// --- EBATT-800 Sprint 2 (PRD S4-3, OD-2): doors thread from the scene -------------------------------

const EAST_DOOR = { wall: "east" as const, offset: 1.2, width: 0.9 };

/** A scene whose roomAnalysis carries doors; RoomAnalysis has no `doors` field (generated/types.ts), so this is
 *  the same documented cast plan-doors.ts makes, in one place. */
function sceneWithDoors(doors: readonly { wall: "north" | "south" | "east" | "west"; offset: number; width: number }[], over: Partial<SceneData> = {}): SceneData {
  return scene({ ...over, roomAnalysis: { doors } as unknown as SceneData["roomAnalysis"] });
}

describe("sceneToRoomPlan — doors from the scene (EBATT-800 Sprint 2, case 1)", () => {
  it("should carry the scene's doors into the plan", () => {
    const plan = sceneToRoomPlan(sceneWithDoors([EAST_DOOR]));
    expect(plan.doors).toEqual([EAST_DOOR]);
  });

  it("should omit the doors key when the scene carries none (omit-never-null)", () => {
    const plan = sceneToRoomPlan(scene({}));
    expect(Object.prototype.hasOwnProperty.call(plan, "doors")).toBe(false);
    expect("doors" in plan).toBe(false);
  });

  it("should keep the doors key out of an empty-door scene (hash invariant)", () => {
    const plan = sceneToRoomPlan(sceneWithDoors([]));
    expect("doors" in plan).toBe(false);
  });
});

describe("sceneToRoomPlan — the room schema accepts the scene path's doors (EBATT-800 Sprint 2, case 2)", () => {
  it("should parse a door-bearing plan and strip unknown door keys", () => {
    const plan = sceneToRoomPlan(sceneWithDoors([EAST_DOOR]));
    expect(roomSchema.safeParse(plan).success).toBe(true);
    const parsed = roomSchema.parse({ ...plan, doors: [{ ...EAST_DOOR, extra: 1 }] });
    expect(parsed.doors).toEqual([EAST_DOOR]);
  });

  it("should parse a doorless plan unchanged", () => {
    expect(roomSchema.safeParse(sceneToRoomPlan(scene({}))).success).toBe(true);
  });
});

describe("sceneToRoomPlan — the scene path and the direct path agree for the same door (EBATT-800 Sprint 2, case 3)", () => {
  /** PRJ_27569B_SET4_ROOM inverted back into the scene's centre-origin metres; C1 stays enclosed at 48 V
   *  (wallUnitWorkingSpaceM(48) = 0.914 m, the fixture's depth). */
  function set4Scene(): SceneData {
    const room = PRJ_27569B_SET4_ROOM;
    const toCabinet = (c: (typeof room.cabinets)[number]) =>
      cabinet({
        rackId: c.rackId,
        x: c.xM - room.roomLengthM / 2 + c.widthM / 2,
        z: c.yM - room.roomWidthM / 2 + c.depthM / 2,
        width: c.widthM,
        depth: c.depthM,
        ...(c.role === "equipment" ? { fields: { kind: "equipmentRack" as const, elevation: wallEl } } : {}),
      });
    const cabinets = room.cabinets.map(toCabinet);
    // C1 is the enclosed unit; the helper returns a plain PositionedCabinet, so flag it like the fixture.
    cabinets[0] = { ...cabinets[0], enclosed: true };
    return sceneWithDoors([EAST_DOOR], {
      room: { length: room.roomLengthM, width: room.roomWidthM, height: 3 },
      cabinets,
      ventPorts: room.ports.map((p) => ({ id: p.id, wall: p.wall, offset: p.offsetM, type: p.type })),
    });
  }

  it("should compose the scene-carried door to the same one-door view as the direct input", () => {
    const plan = sceneToRoomPlan(set4Scene(), 48);
    const sceneView = projectRoomPlan(plan).view;
    // The doors key is the only delta between the scene path and the direct RoomPlanInputs path: injecting the
    // same door on the scene plan's own room gives byte-identical output (float-exact, same room floats).
    expect(JSON.stringify(sceneView)).toBe(JSON.stringify(projectRoomPlan({ ...plan, doors: [EAST_DOOR] }).view));
    // And those door entities are sprint 1's case 7 values (the fixture room is the same 6 × 6 m).
    const directView = projectRoomPlan({ ...PRJ_27569B_SET4_ROOM, doors: [EAST_DOOR] }).view;
    expect(sceneView.labels.filter((l) => l.text === "DOOR"))
      .toEqual(directView.labels.filter((l) => l.text === "DOOR"));

    const doorLabels = sceneView.labels.filter((l) => l.text === "DOOR");
    expect(doorLabels).toEqual([{ at: { x: 5550, y: 1200 }, text: "DOOR", anchor: "middle", layer: "ROOM" }]);
    const roomPolys = sceneView.polylines.filter((p) => p.layer === "ROOM");
    expect(roomPolys).toHaveLength(2);
    expect(roomPolys[0].points).toEqual([{ x: 6000, y: 750 }, { x: 5100, y: 750 }]);
    expect(roomPolys[1].points).toEqual([
      { x: 5100, y: 750 }, { x: 5172, y: 1092 }, { x: 5361, y: 1389 }, { x: 5658, y: 1578 }, { x: 6000, y: 1650 },
    ]);
  });
});
