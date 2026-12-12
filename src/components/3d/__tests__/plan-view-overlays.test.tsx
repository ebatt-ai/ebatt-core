import { describe, it, expect } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";
import { Html } from "@react-three/drei";
import { Text } from "@react-three/drei/core/Text";

import PlanViewOverlays, {
  cabinetClearances,
  clearanceRect,
  doorMarker,
  planTagAnchor,
  sceneDoors,
  wallLabelAnchors,
  type Door,
  type Room,
} from "../canvas/PlanViewOverlays";
import type { PositionedCabinet, SceneData } from "@/lib/3d/spatial-bridge";
import { doorGeometryMm } from "@/lib/drawings/door-geometry";

// Non-square room so axis mixups fail loudly (length → X, width → Z).
const room: Room = { length: 10, width: 6, height: 3 };

/** Minimal cabinet fixture carrying only the fields the helpers read. */
function makeCabinet(
  rackId: string,
  position: { x: number; z: number },
  opts: {
    rotation?: number;
    width?: number;
    depth?: number;
    rear?: number;
    side?: number;
    kind?: PositionedCabinet["kind"];
    y?: number;
    height?: number;
    frameHeightM?: number;
  } = {},
): PositionedCabinet {
  return {
    ...(opts.kind ? { kind: opts.kind } : {}),
    ...(opts.frameHeightM === undefined ? {} : { rack: { frameHeightM: opts.frameHeightM } }),
    position: { x: position.x, y: opts.y ?? 0, z: position.z },
    rotation: opts.rotation ?? 0,
    rackId,
    data: {
      cabinet: { width: opts.width ?? 0.6, depth: opts.depth ?? 0.8, height: opts.height ?? 2 },
      clearances: { rear: opts.rear ?? 0.1, side: opts.side ?? 0.05 },
    },
  } as unknown as PositionedCabinet;
}

function makeSceneData(
  cabinets: PositionedCabinet[],
  doors?: Door[],
): SceneData {
  return {
    room,
    cabinets,
    roomAnalysis: doors ? { doors } : {},
    bestCandidateId: "layout-1",
  } as unknown as SceneData;
}

function childElements(element: ReactElement): ReactElement[] {
  return Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  ).filter((c): c is ReactElement => isValidElement(c));
}

/** Texts of the `plan-unit-tag` divs inside the overlay's Html badges, in render order. */
function tagTexts(element: ReactElement): unknown[] {
  return childElements(element)
    .filter((c) => c.type === Html)
    .map((c) => (c.props as { children: ReactElement }).children)
    .filter((d) => (d.props as Record<string, unknown>)["data-testid"] === "plan-unit-tag")
    .map((d) => (d.props as { children: unknown }).children);
}

/** Texts of the overlay's drei <Text> glyphs (dimension and wall labels). */
function textGlyphs(element: ReactElement): unknown[] {
  return childElements(element)
    .filter((c) => c.type === Text)
    .map((c) => (c.props as { children: unknown }).children);
}

function renderOverlay(cabinets: PositionedCabinet[]): ReactElement {
  return PlanViewOverlays({ sceneData: makeSceneData(cabinets) }) as ReactElement;
}

describe("PlanViewOverlays geometry helpers (EBATT-253 Sprint 3)", () => {
  it("clearanceRect grows the footprint by 2·side (width) and 2·rear (depth)", () => {
    const cabinet = makeCabinet("rack-1", { x: 1, z: -2 }, {
      width: 0.6,
      depth: 0.8,
      rear: 0.1,
      side: 0.05,
      rotation: Math.PI / 2,
    });
    const rect = clearanceRect(cabinet, cabinetClearances(cabinet));

    expect(rect.width).toBeCloseTo(0.6 + 2 * 0.05); // 0.70
    expect(rect.depth).toBeCloseTo(0.8 + 2 * 0.1); // 1.00
    expect(rect.center[0]).toBe(1);
    expect(rect.center[2]).toBe(-2);
    expect(rect.rotation).toBe(Math.PI / 2);
  });

  it("cabinetClearances reads the metres-converted clearances baked into the cabinet", () => {
    const cabinet = makeCabinet("rack-1", { x: 0, z: 0 }, { rear: 0.12, side: 0.07 });
    expect(cabinetClearances(cabinet)).toEqual({ rear: 0.12, side: 0.07 });
  });

  it("wallLabelAnchors maps N/S/E/W to the room edges at room-centre origin", () => {
    const a = wallLabelAnchors(room);
    // north at z = -width/2, south at z = +width/2 (x centred)
    expect(a.north[0]).toBe(0);
    expect(a.north[2]).toBe(-3);
    expect(a.south[0]).toBe(0);
    expect(a.south[2]).toBe(3);
    // east at x = +length/2, west at x = -length/2 (z centred)
    expect(a.east[0]).toBe(5);
    expect(a.east[2]).toBe(0);
    expect(a.west[0]).toBe(-5);
    expect(a.west[2]).toBe(0);
  });

  it("doorMarker places the door on the named wall edge at its offset", () => {
    const north = doorMarker({ wall: "north", offset: 4, width: 1 }, room);
    expect(north.center[0]).toBeCloseTo(4 - 5); // offset - length/2
    expect(north.center[2]).toBe(-3); // -width/2
    expect(north.alongX).toBe(true);

    const east = doorMarker({ wall: "east", offset: 2, width: 1.2 }, room);
    expect(east.center[0]).toBe(5); // +length/2
    expect(east.center[2]).toBeCloseTo(3 - 2); // width/2 - offset
    expect(east.alongX).toBe(false);
    expect(east.width).toBe(1.2);
  });

  it("sceneDoors returns [] when the scene carries no doors (test case 3)", () => {
    expect(sceneDoors(makeSceneData([]))).toEqual([]);
  });

  it("sceneDoors returns doors when present on roomAnalysis", () => {
    const doors: Door[] = [{ wall: "south", offset: 1, width: 0.9 }];
    expect(sceneDoors(makeSceneData([], doors))).toEqual(doors);
  });
});

describe("PlanViewOverlays render (smoke)", () => {
  it("mounts without throwing and emits the expected glyph groups", () => {
    const cabinets = [
      makeCabinet("rack-1", { x: -1, z: 0 }),
      makeCabinet("rack-2", { x: 1, z: 0 }),
    ];
    const doors: Door[] = [{ wall: "north", offset: 4, width: 1 }];
    const element = PlanViewOverlays({
      sceneData: makeSceneData(cabinets, doors),
    }) as ReactElement;

    expect((element.props as { name: string }).name).toBe("PlanViewOverlays");

    const kids = childElements(element);
    // One clearance <group> per cabinet.
    const groups = kids.filter((c) => c.type === "group");
    expect(groups).toHaveLength(cabinets.length);
    // One <mesh> per door (door markers only — clearance meshes are nested).
    const meshes = kids.filter((c) => c.type === "mesh");
    expect(meshes).toHaveLength(doors.length);
    // Line, Text and Html are function components (group/mesh are string hosts);
    // assert the expected glyph count: 2 dim lines + 2 dim labels + 2 unit-tag
    // Html badges + 4 wall labels = 10.
    const glyphs = kids.filter((c) => typeof c.type !== "string");
    expect(glyphs).toHaveLength(10);
  });

  it("renders no door mesh when the scene has no doors", () => {
    const element = PlanViewOverlays({
      sceneData: makeSceneData([makeCabinet("rack-1", { x: 0, z: 0 })]),
    }) as ReactElement;
    const meshes = childElements(element).filter((c) => c.type === "mesh");
    expect(meshes).toHaveLength(0);
  });
});

describe("PlanViewOverlays unit tags as Html badges (#1587)", () => {
  const equipment = (): PositionedCabinet =>
    makeCabinet("eq", { x: -2, z: 0 }, { kind: "equipmentRack" });

  it("tags 3 enclosed cabinets beside the equipment cabinet BC-1..BC-3, none as <Text>", () => {
    const element = renderOverlay([
      equipment(),
      makeCabinet("r1", { x: -1, z: 0 }, { kind: "cabinet" }),
      makeCabinet("r2", { x: 0, z: 0 }, { kind: "cabinet" }),
      makeCabinet("r3", { x: 1, z: 0 }, { kind: "cabinet" }),
    ]);
    expect(tagTexts(element)).toEqual(["BC-1", "BC-2", "BC-3"]);
    expect(textGlyphs(element).filter((t) => ["BC-1", "BC-2", "BC-3"].includes(t as string))).toEqual([]);
  });

  it("tags 1 open rack beside the equipment cabinet BR-1, not as <Text>", () => {
    const element = renderOverlay([
      equipment(),
      makeCabinet("r1", { x: 0, z: 0 }, { kind: "openRack", frameHeightM: 2.2 }),
    ]);
    expect(tagTexts(element)).toEqual(["BR-1"]);
    expect(textGlyphs(element)).not.toContain("BR-1");
  });

  it("keeps the raw rackId tags in a cabinet-mode scene, not as <Text>", () => {
    const element = renderOverlay([
      makeCabinet("rack-1", { x: -1, z: 0 }),
      makeCabinet("rack-2", { x: 1, z: 0 }),
    ]);
    expect(tagTexts(element)).toEqual(["rack-1", "rack-2"]);
    expect(textGlyphs(element)).not.toContain("rack-1");
    expect(textGlyphs(element)).not.toContain("rack-2");
  });

  it("renders each badge as a non-interactive, studio z-layered Html at planTagAnchor", () => {
    const cabinet = makeCabinet("r1", { x: 0.5, z: 1 }, { kind: "cabinet" });
    const html = childElements(renderOverlay([equipment(), cabinet])).filter((c) => c.type === Html);
    expect(html).toHaveLength(1);
    const props = html[0].props as Record<string, unknown>;
    expect(props.center).toBe(true);
    expect(props.style).toEqual({ pointerEvents: "none" });
    expect(props.zIndexRange).toEqual([9, 0]);
    expect(props.position).toEqual(planTagAnchor(cabinet));
  });

  it("planTagAnchor sits at the unit centre, at or above a box cabinet's top", () => {
    const [x, y, z] = planTagAnchor(makeCabinet("r1", { x: 1, z: -2 }, { height: 2 }));
    expect(x).toBe(1);
    expect(z).toBe(-2);
    expect(y).toBeGreaterThanOrEqual(2);
  });

  it("planTagAnchor clears an open rack's frame when it exceeds the template height", () => {
    const rack = makeCabinet("r1", { x: 0, z: 0 }, { kind: "openRack", height: 1.8, frameHeightM: 2.2 });
    expect(planTagAnchor(rack)[1]).toBeGreaterThanOrEqual(2.2);
  });

  it("planTagAnchor adds the unit's own base height (wall-mounted units)", () => {
    const wall = makeCabinet("r1", { x: 0, z: 0 }, { y: 1.2, height: 0.6 });
    expect(planTagAnchor(wall)[1]).toBeGreaterThanOrEqual(1.2 + 0.6);
  });
});

describe("PlanViewOverlays — the door glyph and the drawing frame agree (EBATT-800 Sprint 2, case 4)", () => {
  const cases: { label: string; door: Door }[] = [
    { label: "north", door: { wall: "north", offset: 4, width: 1 } },
    { label: "south", door: { wall: "south", offset: 4, width: 1 } },
    { label: "east", door: { wall: "east", offset: 2, width: 1.2 } },
    { label: "west", door: { wall: "west", offset: 2, width: 1.2 } },
  ];

  it.each(cases)("should map the $label doorMarker centre to the opening midpoint", ({ door }) => {
    const center = doorMarker(door, room).center;
    const xDraw = (center[0] + room.length / 2) * 1000;
    const yDraw = (room.width / 2 - center[2]) * 1000;
    const opening = doorGeometryMm(door, room.length * 1000, room.width * 1000)?.opening;
    expect(opening).toBeDefined();
    if (!opening) return;
    expect(xDraw).toBeCloseTo((opening.from.x + opening.to.x) / 2, 9);
    expect(yDraw).toBeCloseTo((opening.from.y + opening.to.y) / 2, 9);
  });
});
