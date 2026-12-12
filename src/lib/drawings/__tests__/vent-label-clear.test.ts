// EBATT-761 (DL-5): vent labels clear equipment, tags, other labels and vent symbols, keeping LABEL_GAP_MM from
// each, and a thin VENT leader joins a label that ends more than one symbol width from its vent. Spec §5 cases 1-11.
// Every coordinate below was pinned from a run of the shipping code (spec §5 "Fixture coordinates").
// EBATT-BUGFIX-2373: the plan is drawn north-up. A scenario that no longer arises on its source room (a label displaced
// past equipment beside a south or east vent) keeps its assertions verbatim on the source room reflected
// (fixtures/bf2373-south-wall-rooms.ts), and the source room's corrected placements are pinned beside it.
import { describe, expect, it } from 'vitest';
import { roomPlanToDxf } from '../dxf-serializer';
import {
  LABEL_GAP_MM,
  labelBoxMm,
  placeVentLabel,
  VENT_SYMBOL_HALF_MM,
  ventSymbolBoxMm,
  type RoomSizeMm,
} from '../plan-labels';
import { projectRoomPlan, type PlanVentPort, type RoomPlanInputs } from '../project-room-plan';
import type { DrawingSymbol, DrawingView, Label, Point2, Polyline, Rect } from '../sheet-model';
import { clearVentLabel, LABEL_LANDING_MM, LEADER_MIN_GAP_MM, ventLabelObstacles } from '../vent-label-clear';
import { WALL_INWARD_NORMAL } from '../vent-symbol';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { eightByFourSouthWall, LIVE_ROOM_SOUTH_WALL, MIXED_SOUTH_WALL, reflectCabinets } from './fixtures/bf2373-south-wall-rooms';

type Wall = PlanVentPort['wall'];

/** Spec §4.4 FOUR_WALL_ROOM: a cabinet under the vent on each wall (the RA-761c room). */
const FOUR_WALL_ROOM: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 5,
  cabinets: [
    { rackId: 'S1', role: 'battery', xM: 2.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'N1', role: 'battery', xM: 2.7, yM: 4.4, widthM: 0.6, depthM: 0.5 },
    { rackId: 'W1', role: 'battery', xM: 0.1, yM: 2.2, widthM: 0.6, depthM: 0.5 },
    { rackId: 'E1', role: 'charger', xM: 5.3, yM: 2.2, widthM: 0.6, depthM: 0.5 },
  ],
  ports: [
    { id: 'V1', wall: 'south', offsetM: 3, type: 'outlet' },
    { id: 'V2', wall: 'north', offsetM: 3, type: 'inlet' },
    { id: 'V3', wall: 'west', offsetM: 2.5, type: 'inlet' },
    { id: 'V4', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};

/** The 0250 / compose ROOM shape (project-room-plan.test.ts, sheet-composer.test.ts) at a battery depth. */
function roomShape(batteryDepthM: number): RoomPlanInputs {
  return {
    roomLengthM: 8,
    roomWidthM: 4,
    cabinets: [
      { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: batteryDepthM },
      { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: batteryDepthM },
      { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
    ],
    ports: [
      { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
      { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
    ],
  };
}

/** EBATT-749 FIVE_PORT_ROOM (plan-labels.test.ts). */
const FIVE_PORT_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 'p-s', wall: 'south', offsetM: 4, type: 'inlet' },
    { id: 'p-n', wall: 'north', offsetM: 5.5, type: 'outlet' },
    { id: 'p-e', wall: 'east', offsetM: 2.5, type: 'outlet' },
    { id: 'p-w', wall: 'west', offsetM: 3.5, type: 'inlet' },
    { id: 'p-n2', wall: 'north', offsetM: 0.5, type: 'inlet' },
  ],
};

/** EBATT-750 four-vent 8 × 5 m room (dxf-vent-symbol.test.ts). */
const FOUR_VENT_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 's-in', wall: 'south', offsetM: 2, type: 'inlet' },
    { id: 's-out', wall: 'south', offsetM: 6, type: 'outlet' },
    { id: 'e-in', wall: 'east', offsetM: 1.5, type: 'inlet' },
    { id: 'e-out', wall: 'east', offsetM: 3.5, type: 'outlet' },
  ],
};

/** The MIXED room (enclosed-room-plan.test.ts). */
const MIXED: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'rack-1', role: 'battery', xM: 0.5, yM: 0.1, widthM: 0.6, depthM: 0.6 },
    { rackId: 'chg-1', role: 'charger', xM: 1.2, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'eq-1', role: 'equipment', xM: 3.0, yM: 0.1, widthM: 0.6, depthM: 1.0 },
  ],
  ports: [{ id: 'v1', wall: 'north', offsetM: 1, type: 'inlet' }],
};

/** Case 7: a 3 × 2.5 m room filled by one battery, so no candidate is clear. */
const NO_CLEAR_ROOM: RoomPlanInputs = {
  roomLengthM: 3,
  roomWidthM: 2.5,
  cabinets: [{ rackId: 'B1', role: 'battery', xM: 0.2, yM: 0.2, widthM: 2.6, depthM: 2.1 }],
  ports: [{ id: 'V1', wall: 'south', offsetM: 1.5, type: 'inlet' }],
};

const isVentLabel = (l: Label): boolean => /^V\d+ /.test(l.text);
const ventLabels = (v: DrawingView): Label[] => v.labels.filter(isVentLabel);
const ventLeaders = (v: DrawingView): Polyline[] => v.polylines.filter((p) => p.layer === 'VENT');
const sizeOf = (input: RoomPlanInputs): RoomSizeMm => ({ lengthMm: input.roomLengthM * 1000, widthMm: input.roomWidthM * 1000 });
/** Open-interior overlap: boxes that only touch are clear. */
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grow = (r: Rect, g: number): Rect => ({ x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g });
/** Distance (mm) from `p` to the nearest point of `r`; 0 inside it. */
const distTo = (p: Point2, r: Rect): number =>
  Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** Whether the segment a→b passes through the open interior of `r` (Liang-Barsky clip). */
function segmentMeets(a: Point2, b: Point2, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const d = { x: b.x - a.x, y: b.y - a.y };
  const edges: [number, number][] = [[-d.x, a.x - r.x], [d.x, r.x + r.w - a.x], [-d.y, a.y - r.y], [d.y, r.y + r.h - a.y]];
  for (const [p, q] of edges) {
    if (p === 0 && q <= 0) return false;
    if (p < 0) t0 = Math.max(t0, q / p);
    if (p > 0) t1 = Math.min(t1, q / p);
  }
  return t0 < t1;
}

/** The vent point of label `V<n>`: the n-th inlet/outlet symbol. */
function ventOf(view: DrawingView, label: Label): DrawingSymbol {
  const n = Number(/^V(\d+) /.exec(label.text)?.[1]);
  const s = view.symbols.filter((x) => x.kind === 'inlet' || x.kind === 'outlet')[n - 1];
  if (!s) throw new Error(`no vent symbol for ${label.text}`);
  return s;
}

/** placeVentLabel's placement for every port of `input`, in port order. */
function todayPlacements(input: RoomPlanInputs, view: DrawingView): { at: Point2; anchor: string }[] {
  return input.ports.map((port, i) => {
    const label = ventLabels(view)[i];
    return placeVentLabel(port.wall, ventOf(view, label).at, label.text, sizeOf(input));
  });
}

/** Case 2's clearance check: each vent label box against equipment rects, tag boxes, DOOR and other vent labels. */
function clashes(view: DrawingView): string[] {
  const out: string[] = [];
  const equipment = view.rects.filter((r) => r.layer === 'EQUIPMENT');
  for (const l of ventLabels(view)) {
    const box = labelBoxMm(l);
    equipment.filter((r) => overlaps(box, r)).forEach((r) => out.push(`${l.text} meets rect ${r.x},${r.y}`));
    view.labels.filter((o) => o !== l && overlaps(box, labelBoxMm(o))).forEach((o) => out.push(`${l.text} meets ${o.text}`));
  }
  return out;
}

function expectAt(label: Label | undefined, x: number, y: number, anchor: Label['anchor']): void {
  expect(label?.at.x).toBeCloseTo(x, 6);
  expect(label?.at.y).toBeCloseTo(y, 6);
  expect(label?.anchor).toBe(anchor);
}

function expectLeader(leader: Polyline | undefined, from: Point2, to: Point2): void {
  expect(leader?.points).toHaveLength(2);
  expect(leader?.points[0].x).toBeCloseTo(from.x, 6);
  expect(leader?.points[0].y).toBeCloseTo(from.y, 6);
  expect(leader?.points[1].x).toBeCloseTo(to.x, 6);
  expect(leader?.points[1].y).toBeCloseTo(to.y, 6);
  expect(leader?.style).toEqual({ weight: 'thin' });
  expect(leader?.layer).toBe('VENT');
}

describe('clearVentLabel on the live room drawn south-wall (EBATT-761 cases 1-3, LIVE_ROOM_SOUTH_WALL since #2373)', () => {
  const { view } = projectRoomPlan(LIVE_ROOM_SOUTH_WALL);
  const [v1, v2, v3] = ventLabels(view);

  it('should be the live room with only its cabinets reflected (EBATT-BUGFIX-2373 scenario guard)', () => {
    expect(LIVE_ROOM_SOUTH_WALL).toEqual(reflectCabinets(LIVE_ROOM));
  });

  it('should keep V1 and V2 at placeVentLabel points when they are already clear', () => {
    const today = todayPlacements(LIVE_ROOM_SOUTH_WALL, view);
    expectAt(v1, 250, 1858, 'start');
    expectAt(v2, 250, 3127, 'start');
    expect(v1.at).toEqual(today[0].at);
    expect(v2.at).toEqual(today[1].at);
  });

  it('should move V3 clear of the cabinets and EQ1 with one VENT leader from its symbol edge to its box', () => {
    expect(v3.text).toBe('V3 (outlet, 2061mm)');
    // A1: the displaced south label anchors on the side nearer its vent, and the leader lands in its first character.
    expectAt(v3, 1614, 752, 'start');
    expect(Object.keys(v3)).toEqual(['at', 'text', 'anchor', 'layer']);
    const leaders = ventLeaders(view);
    expect(leaders).toHaveLength(1);
    expect(Object.keys(leaders[0])).toEqual(['points', 'style', 'layer']);
    expectLeader(leaders[0], { x: 2061, y: 150 }, { x: 1742, y: 700 });
    const [from, to] = leaders[0].points;
    expect(to.x - labelBoxMm(v3).x).toBeLessThanOrEqual(LABEL_LANDING_MM);
    for (const r of view.rects.filter((x) => x.layer === 'EQUIPMENT')) {
      expect(segmentMeets(from, to, r), `leader crosses rect ${r.x},${r.y}`).toBe(false);
    }
  });

  it('should keep every vent label off equipment rects, tags, DOOR and other vent labels', () => {
    expect(clashes(view)).toEqual([]);
    const equipment = view.rects.filter((r) => r.layer === 'EQUIPMENT');
    for (const r of equipment) expect(overlaps(labelBoxMm(v3), grow(r, LABEL_GAP_MM))).toBe(false);
  });

  it('should emit the leader in the DXF as an open 2-vertex VENT POLYLINE beside the three triangles', () => {
    const dxf = roomPlanToDxf(LIVE_ROOM_SOUTH_WALL);
    expect(count(dxf, '0\nPOLYLINE\n8\nVENT')).toBe(4);
    expect(count(dxf, '0\nPOLYLINE\n8\nVENT\n66\n1\n70\n0')).toBe(1);
    const open = dxf.split('0\nPOLYLINE\n8\nVENT\n66\n1\n70\n0')[1].split('0\nSEQEND')[0];
    expect(count(open, '0\nVERTEX')).toBe(2);
  });
});

describe('clearVentLabel on the live room drawn north-up (EBATT-BUGFIX-2373)', () => {
  const { view } = projectRoomPlan(LIVE_ROOM);
  const [v1, v2, v3] = ventLabels(view);

  it('should keep V1 and V3 at placeVentLabel points and move V2 below EQ1 with one VENT leader', () => {
    const today = todayPlacements(LIVE_ROOM, view);
    expectAt(v1, 250, 1858, 'start');
    expectAt(v2, 250, 2274, 'start');
    expectAt(v3, 2061, 302, 'middle');
    expect(v1.at).toEqual(today[0].at);
    expect(v3.at).toEqual(today[2].at);
    const leaders = ventLeaders(view);
    expect(leaders).toHaveLength(1);
    expectLeader(leaders[0], { x: 150, y: 3207 }, { x: 250, y: 2486 });
  });

  it('should keep every vent label off equipment rects, tags, DOOR and other vent labels', () => {
    expect(clashes(view)).toEqual([]);
    const equipment = view.rects.filter((r) => r.layer === 'EQUIPMENT');
    for (const r of equipment) expect(overlaps(labelBoxMm(v2), grow(r, LABEL_GAP_MM))).toBe(false);
  });

  it('should emit V2 leader in the DXF as an open 2-vertex VENT POLYLINE beside the three triangles', () => {
    const dxf = roomPlanToDxf(LIVE_ROOM);
    expect(count(dxf, '0\nPOLYLINE\n8\nVENT')).toBe(4);
    expect(count(dxf, '0\nPOLYLINE\n8\nVENT\n66\n1\n70\n0')).toBe(1);
  });
});

describe('clearVentLabel on a four-wall room (EBATT-761 case 4)', () => {
  const { view } = projectRoomPlan(FOUR_WALL_ROOM);
  const labels = ventLabels(view);
  const leaders = ventLeaders(view);

  it('should move each of the four labels off placeVentLabel point to a clear one', () => {
    const today = todayPlacements(FOUR_WALL_ROOM, view);
    labels.forEach((l, i) => expect(l.at).not.toEqual(today[i].at));
    // EBATT-800 (OD-2): no invented DOOR label is an obstacle any more, so V1 settles east (2600, end) rather than
    // being pushed west to 3400 by the old door label.
    expectAt(labels[0], 2600, 302, 'end');
    expectAt(labels[1], 2600, 4538, 'end');
    // EBATT-BUGFIX-2373: W1/E1 are drawn north-up at y 2300–2800, so V3/V4 now clear them below.
    expectAt(labels[2], 250, 1988, 'start');
    expectAt(labels[3], 5750, 1988, 'end');
    expect(clashes(view)).toEqual([]);
  });

  it('should give each label one leader from its symbol inner edge to its box', () => {
    expect(leaders).toHaveLength(4);
    expectLeader(leaders[0], { x: 3000, y: 150 }, { x: 2600, y: 250 });
    expectLeader(leaders[1], { x: 3000, y: 4850 }, { x: 2600, y: 4750 });
    expectLeader(leaders[2], { x: 150, y: 2500 }, { x: 250, y: 2200 });
    expectLeader(leaders[3], { x: 5850, y: 2500 }, { x: 5750, y: 2200 });
    labels.forEach((l, i) => {
      const vent = ventOf(view, l);
      const n = vent.inwardNormal ?? { x: 0, y: 0 };
      expect(Math.hypot(leaders[i].points[0].x - vent.at.x, leaders[i].points[0].y - vent.at.y)).toBeCloseTo(VENT_SYMBOL_HALF_MM, 6);
      expect(leaders[i].points[0].x - vent.at.x).toBeCloseTo(n.x * VENT_SYMBOL_HALF_MM, 6);
      expect(distTo(leaders[i].points[1], labelBoxMm(l))).toBeCloseTo(0, 6);
    });
  });
});

describe('clearVentLabel on the 0250 / compose ROOM shape drawn south-wall (EBATT-761 case 5, reflected since #2373)', () => {
  for (const depthM of [0.8, 0.4]) {
    it(`should be the ROOM shape with only its cabinets reflected at battery depth ${depthM} m`, () => {
      expect(eightByFourSouthWall(depthM)).toEqual(reflectCabinets(roomShape(depthM)));
    });

    it(`should slide V2 north past INV1 with a leader and keep V1 at battery depth ${depthM} m`, () => {
      const { view } = projectRoomPlan(eightByFourSouthWall(depthM));
      const [v1, v2] = ventLabels(view);
      expectAt(v1, 2000, 3538, 'middle');
      expectAt(v2, 7750, 1752, 'end');
      const leaders = ventLeaders(view);
      expect(leaders).toHaveLength(1);
      expectLeader(leaders[0], { x: 7850, y: 1500 }, { x: 7750, y: 1700 });
      expect(distTo({ x: 8000, y: 1500 }, labelBoxMm(v2))).toBeCloseTo(Math.hypot(250, 200), 6);
      expect(clashes(view)).toEqual([]);
    });
  }
});

describe('clearVentLabel on the 0250 / compose ROOM shape drawn north-up (EBATT-BUGFIX-2373)', () => {
  for (const depthM of [0.8, 0.4]) {
    it(`should keep V1 and V2 at placeVentLabel points with no leader at battery depth ${depthM} m`, () => {
      const input = roomShape(depthM);
      const { view } = projectRoomPlan(input);
      const [v1, v2] = ventLabels(view);
      expectAt(v1, 2000, 3538, 'middle');
      expectAt(v2, 7750, 1420, 'end');
      expect([v1, v2].map((l) => ({ at: l.at, anchor: l.anchor }))).toEqual(todayPlacements(input, view));
      expect(ventLeaders(view)).toEqual([]);
    });
  }

  it('should move the MIXED room V1 below its north-wall units with one VENT leader', () => {
    const { view } = projectRoomPlan(MIXED);
    expectAt(ventLabels(view)[0], 100, 2988, 'start');
    const leaders = ventLeaders(view);
    expect(leaders).toHaveLength(1);
    expectLeader(leaders[0], { x: 1000, y: 3850 }, { x: 228, y: 3200 });
    expect(clashes(view)).toEqual([]);
  });
});

describe('clearVentLabel edge cases (EBATT-761 cases 6, 7)', () => {
  it('should nudge a label 32 mm without a leader when its box stays within one symbol width', () => {
    const placed = clearVentLabel('east', { x: 8000, y: 2500 }, 'V1 (outlet, 2500mm)', { lengthMm: 8000, widthMm: 5000 },
      [{ x: 6000, y: 2200, w: 100, h: 100 }]);
    expect(placed).toEqual({ at: { x: 7750, y: 2452 }, anchor: 'end', leader: null });
  });

  it('should keep placeVentLabel placement and draw no leader when no candidate is clear', () => {
    const { view } = projectRoomPlan(NO_CLEAR_ROOM);
    const [v1] = ventLabels(view);
    expect({ at: v1.at, anchor: v1.anchor }).toEqual(placeVentLabel('south', { x: 1500, y: 0 }, v1.text, sizeOf(NO_CLEAR_ROOM)));
    expectAt(v1, 1500, 302, 'middle');
    expect(ventLeaders(view)).toEqual([]);
  });
});

describe('rooms whose labels were already clear (EBATT-761 case 8)', () => {
  for (const [name, input] of [['FIVE_PORT_ROOM', FIVE_PORT_ROOM], ['EBATT-750 four-vent room', FOUR_VENT_ROOM]] as const) {
    it(`should keep every ${name} label at placeVentLabel point with no VENT polyline`, () => {
      const { view } = projectRoomPlan(input);
      const today = todayPlacements(input, view);
      ventLabels(view).forEach((l, i) => expect({ at: l.at, anchor: l.anchor }).toEqual(today[i]));
      expect(ventLeaders(view)).toEqual([]);
    });
  }

  it('should keep the MIXED room V1 at (1252, 3538)', () => {
    // EBATT-BUGFIX-2373: on the reflected MIXED room, the drawn layout this case was pinned on.
    expect(MIXED_SOUTH_WALL).toEqual(reflectCabinets(MIXED));
    const { view } = projectRoomPlan(MIXED_SOUTH_WALL);
    expectAt(ventLabels(view)[0], 1252, 3538, 'middle');
    expect(ventLeaders(view)).toEqual([]);
  });
});

describe('determinism and drift guards (EBATT-761 cases 9, 10)', () => {
  it('should compose the live room plan to identical JSON on two calls', () => {
    expect(JSON.stringify(projectRoomPlan(LIVE_ROOM).view)).toBe(JSON.stringify(projectRoomPlan(LIVE_ROOM).view));
  });

  it('should set the leader threshold at one symbol width', () => {
    expect(LEADER_MIN_GAP_MM).toBe(2 * VENT_SYMBOL_HALF_MM);
  });

  it('should land a leader within one envelope character of the label anchor', () => {
    expect(LABEL_LANDING_MM).toBe(128);
  });

  const room: RoomSizeMm = { lengthMm: 8000, widthMm: 5000 };
  const text = 'V1 (outlet, 9999mm)';
  const portsOn: Record<Wall, Point2[]> = {
    south: [{ x: 4000, y: 0 }, { x: 0, y: 0 }, { x: 8000, y: 0 }],
    north: [{ x: 4000, y: 5000 }, { x: 0, y: 5000 }, { x: 8000, y: 5000 }],
    west: [{ x: 0, y: 2500 }, { x: 0, y: 0 }, { x: 0, y: 5000 }],
    east: [{ x: 8000, y: 2500 }, { x: 8000, y: 0 }, { x: 8000, y: 5000 }],
  };
  for (const wall of Object.keys(WALL_INWARD_NORMAL) as Wall[]) {
    for (const at of portsOn[wall]) {
      it(`should keep an undisplaced ${wall} label at (${at.x}, ${at.y}) within LEADER_MIN_GAP_MM of its vent`, () => {
        const box = labelBoxMm({ ...placeVentLabel(wall, at, text, room), text });
        expect(distTo(at, box)).toBeLessThanOrEqual(LEADER_MIN_GAP_MM);
      });
    }
  }
});

describe('ventLabelObstacles (EBATT-761 case 11)', () => {
  it('should list equipment rects, then label boxes, then inlet/outlet symbol boxes, skipping datum', () => {
    const equipment: Rect[] = [{ x: 10, y: 20, w: 30, h: 40, layer: 'EQUIPMENT' }];
    const labels: Label[] = [
      { at: { x: 100, y: 200 }, text: 'C1', anchor: 'middle', layer: 'EQUIPMENT' },
      { at: { x: 450, y: 225 }, text: 'DOOR', anchor: 'middle', layer: 'ROOM' },
    ];
    const symbols: DrawingSymbol[] = [
      { at: { x: 0, y: 0 }, kind: 'datum', layer: 'ROOM' },
      { at: { x: 2000, y: 0 }, kind: 'inlet', layer: 'VENT' },
      { at: { x: 8000, y: 1500 }, kind: 'outlet', layer: 'VENT' },
    ];
    expect(ventLabelObstacles(equipment, labels, symbols)).toEqual([
      equipment[0],
      labelBoxMm(labels[0]),
      labelBoxMm(labels[1]),
      ventSymbolBoxMm({ x: 2000, y: 0 }),
      ventSymbolBoxMm({ x: 8000, y: 1500 }),
    ]);
  });
});
