import { describe, it, expect } from 'vitest';
import {
  projectRoomPlan,
  ROOM_PLAN_LAYERS,
  type RoomPlanInputs,
  type PlanCabinet,
  type PlanVentPort,
} from '../project-room-plan';
import { eightByFourSouthWall, reflectCabinets } from './fixtures/bf2373-south-wall-rooms';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';
import { revertE800View } from './fixtures/e800-door-revert';

const cabinets: PlanCabinet[] = [
  { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.8 },
  { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 },
  { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
];
const ports: PlanVentPort[] = [
  { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
  { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
];
const input: RoomPlanInputs = { roomLengthM: 8, roomWidthM: 4, cabinets, ports };

// Collect tag labels in emission order (footprint centre labels only).
function tagOrder(view: ReturnType<typeof projectRoomPlan>['view']): string[] {
  return view.labels
    .map((l) => l.text)
    .filter((t) => /^(C|CH)\d+$/.test(t));
}

describe('projectRoomPlan', () => {
  const { view, schedule } = projectRoomPlan(input);

  it('orders charger tags before battery tags', () => {
    const tags = tagOrder(view);
    expect(tags[0]).toBe('CH1');
    expect(tags.slice(1)).toEqual(['C1', 'C2']);
  });

  it('orders battery tags by ascending rackId', () => {
    // R1 (xM:1) before R2 (xM:3): C1 footprint left edge < C2 footprint left edge.
    const c1 = view.rects.find((r) => r.x === 1000);
    const c2 = view.rects.find((r) => r.x === 3000);
    expect(c1).toBeDefined();
    expect(c2).toBeDefined();
  });

  it('emits exactly one vent glyph per port', () => {
    const glyphs = view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
    expect(glyphs).toHaveLength(ports.length);
  });

  it('emits a setting-out dim chain with an overall tier-2 line', () => {
    expect(view.dimLines.length).toBeGreaterThanOrEqual(1);
    expect(view.dimLines.some((d) => d.tier === 2)).toBe(true);
  });

  it('emits one clearance hatch per cabinet', () => {
    // Pre-EBATT-780 (revertE780View): one unclipped rectangle per unit.
    expect(revertE780View(view, input).hatches).toHaveLength(cabinets.length);
  });

  it('emits four clearance rectangles per open-rule cabinet when no arm is clipped', () => {
    // EBATT-780 (OD-4): front, rear and both sides; every arm of the 8 × 4 m fixture lies inside the room and off
    // every footprint (R1's east arm ends x 2210, R2 starts 3000; R2's east arm ends 4210, INV1's west starts 4390).
    expect(view.hatches).toHaveLength(4 * cabinets.length);
  });

  it('returns a geometry-only view (no viewport / scaleDenominator)', () => {
    expect(view.viewport).toBeUndefined();
    expect(view.scaleDenominator).toBeUndefined();
  });

  it('produces no NaN coordinates', () => {
    const nums: number[] = [];
    view.rects.forEach((r) => nums.push(r.x, r.y, r.w, r.h));
    view.hatches.forEach((h) => nums.push(h.region.x, h.region.y, h.region.w, h.region.h));
    view.dimLines.forEach((d) => nums.push(d.from.x, d.from.y, d.to.x, d.to.y, d.valueMm));
    view.labels.forEach((l) => nums.push(l.at.x, l.at.y));
    view.symbols.forEach((s) => nums.push(s.at.x, s.at.y));
    view.polylines.forEach((p) => p.points.forEach((pt) => nums.push(pt.x, pt.y)));
    nums.push(view.extentsMm.x, view.extentsMm.y, view.extentsMm.w, view.extentsMm.h);
    expect(nums.every((n) => Number.isFinite(n))).toBe(true);
  });

  it('builds an equipment schedule with a header and one row per cabinet', () => {
    expect(schedule).toHaveLength(cabinets.length + 1);
    expect(schedule[0].cells).toEqual(['Tag', 'Type', 'Footprint (mm)', 'Role']);
  });

  it('tags every entity with its DXF layer', () => {
    const roomRect = view.rects.find((r) => r.x === 0 && r.w === 8000);
    expect(roomRect?.layer).toBe(ROOM_PLAN_LAYERS.room);
    const cabinetRects = view.rects.filter((r) => [1000, 3000, 5000].includes(r.x));
    expect(cabinetRects).toHaveLength(cabinets.length);
    cabinetRects.forEach((r) => expect(r.layer).toBe(ROOM_PLAN_LAYERS.equipment));
    view.labels
      .filter((l) => /^(C|CH)\d+$/.test(l.text))
      .forEach((l) => expect(l.layer).toBe(ROOM_PLAN_LAYERS.equipment));
    view.hatches.forEach((h) => expect(h.layer).toBe(ROOM_PLAN_LAYERS.clearance));
    view.dimLines.forEach((d) => expect(d.layer).toBe(ROOM_PLAN_LAYERS.dim));
    view.symbols
      .filter((s) => s.kind === 'inlet' || s.kind === 'outlet')
      .forEach((s) => expect(s.layer).toBe(ROOM_PLAN_LAYERS.vent));
    view.labels
      .filter((l) => /^V\d+ /.test(l.text))
      .forEach((l) => expect(l.layer).toBe(ROOM_PLAN_LAYERS.vent));
    expect(view.symbols.find((s) => s.kind === 'datum')?.layer).toBe(ROOM_PLAN_LAYERS.room);
    // EBATT-800 (OD-2): no invented door. The live view has no ROOM polyline and no DOOR label; the reverted view
    // has the invented door back (one 6-point ROOM polyline, DOOR at (450, 225)).
    expect(view.labels.find((l) => l.text === 'DOOR')).toBeUndefined();
    expect(view.polylines.filter((p) => p.layer === ROOM_PLAN_LAYERS.room)).toEqual([]);
    const reverted = revertE800View(view, input);
    expect(reverted.labels.find((l) => l.text === 'DOOR')).toMatchObject({ at: { x: 450, y: 225 }, layer: ROOM_PLAN_LAYERS.room });
    expect(reverted.polylines.filter((p) => p.layer === ROOM_PLAN_LAYERS.room)).toHaveLength(1);
    expect(reverted.polylines.find((p) => p.layer === ROOM_PLAN_LAYERS.room)?.points).toHaveLength(6);
    // EBATT-761 (DL-5): every polyline is on ROOM except the VENT leaders. EBATT-BUGFIX-2373: drawn north-up, INV1
    // is clear of V2 here, so there is none; V2's leader is pinned on the reflected room below.
    view.polylines
      .filter((p) => p.layer !== ROOM_PLAN_LAYERS.vent)
      .forEach((p) => expect(p.layer).toBe(ROOM_PLAN_LAYERS.room));
    expect(view.polylines.filter((p) => p.layer === ROOM_PLAN_LAYERS.vent).map((p) => p.points)).toEqual([]);
  });

  it('tags V2 leader VENT on the reflected room, where V2 slides north past INV1 (EBATT-BUGFIX-2373)', () => {
    const southWall = eightByFourSouthWall(0.8);
    expect(southWall).toEqual(reflectCabinets(input));
    const reflected = projectRoomPlan(southWall).view;
    reflected.polylines
      .filter((p) => p.layer !== ROOM_PLAN_LAYERS.vent)
      .forEach((p) => expect(p.layer).toBe(ROOM_PLAN_LAYERS.room));
    expect(reflected.polylines.filter((p) => p.layer === ROOM_PLAN_LAYERS.vent).map((p) => p.points)).toEqual([
      [{ x: 7850, y: 1500 }, { x: 7750, y: 1700 }],
    ]);
  });
});

describe('equipment role (EBATT-599)', () => {
  const equipment = (rackId: string): PlanCabinet => ({
    rackId,
    role: 'equipment',
    xM: 6,
    yM: 2,
    widthM: 0.6,
    depthM: 0.45,
  });
  const scheduleOf = (cabs: PlanCabinet[]): string[][] =>
    projectRoomPlan({ roomLengthM: 8, roomWidthM: 4, cabinets: cabs, ports: [] })
      .schedule.slice(1)
      .map((r) => r.cells);

  it('should tag charger, then battery, then equipment', () => {
    const rows = scheduleOf([equipment('E1'), cabinets[1], cabinets[2]]);
    expect(rows.map((r) => r[0])).toEqual(['CH1', 'C1', 'EQ1']);
  });

  it('should label the equipment schedule row "Equipment rack" with role equipment', () => {
    const rows = scheduleOf([equipment('E1'), cabinets[1], cabinets[2]]);
    expect(rows[2]).toEqual(['EQ1', 'Equipment rack', '600×450', 'equipment']);
  });

  it('should order equipment entries by rackId and number them EQ1, EQ2', () => {
    const rows = scheduleOf([equipment('E2'), equipment('E1')]);
    expect(rows.map((r) => [r[0], r[3]])).toEqual([
      ['EQ1', 'equipment'],
      ['EQ2', 'equipment'],
    ]);
    const { view } = projectRoomPlan({
      roomLengthM: 8,
      roomWidthM: 4,
      cabinets: [{ ...equipment('E2'), xM: 1 }, { ...equipment('E1'), xM: 3 }],
      ports: [],
    });
    // E1 (xM:3) is EQ1: its tag label sits right of E2's (xM:1) EQ2 label.
    const eq1 = view.labels.find((l) => l.text === 'EQ1');
    const eq2 = view.labels.find((l) => l.text === 'EQ2');
    expect(eq1!.at.x).toBeGreaterThan(eq2!.at.x);
  });
});

describe('vent flow labels and inlet-to-outlet dimension (EBATT-818 Sprint 3)', () => {
  const room = (ports: PlanVentPort[], ventilationFlowM3h?: number): RoomPlanInputs => ({
    roomLengthM: 8,
    roomWidthM: 5,
    cabinets: [],
    ports,
    ...(ventilationFlowM3h === undefined ? {} : { ventilationFlowM3h }),
  });
  const ventLabels = (view: ReturnType<typeof projectRoomPlan>['view']): string[] =>
    view.labels.filter((l) => l.layer === ROOM_PLAN_LAYERS.vent).map((l) => l.text);
  const ventPolylines = (view: ReturnType<typeof projectRoomPlan>['view']) =>
    view.polylines.filter((p) => p.layer === ROOM_PLAN_LAYERS.vent);

  const FLOW_PORTS: PlanVentPort[] = [
    { id: 'V1', wall: 'south', offsetM: 2.0, type: 'inlet', airflow: 'natural' },
    { id: 'V2', wall: 'north', offsetM: 2.5, type: 'outlet', airflow: 'fan' },
  ];

  it('case 1: appends each port flow and draws the cross-room dimension when the flow is present', () => {
    const { view } = projectRoomPlan(room(FLOW_PORTS, 1000));
    const texts = ventLabels(view);
    expect(texts).toContain('V1 (inlet, 2000mm; natural A>=28Q 28000cm2)');
    expect(texts).toContain('V2 (outlet, 2500mm; fan 1000m3/h)');
    // Cross-wall pair: no inset (n = {0,0}), so the line joins the two wall points directly.
    const dim = ventPolylines(view).find((p) => p.style?.dash === 'dashed');
    expect(dim?.points).toEqual([
      { x: 2000, y: 0 },
      { x: 2500, y: 5000 },
    ]);
    expect(texts).toContain(`${Math.round(Math.hypot(500, 5000))}mm`);
  });

  it('case 2: without the flow the pre-change labels and no dimension are emitted', () => {
    const { view } = projectRoomPlan(room(FLOW_PORTS));
    const texts = ventLabels(view);
    expect(texts).toEqual(['V1 (inlet, 2000mm)', 'V2 (outlet, 2500mm)']);
    // The dimension figure's shape (a text ending in mm) is absent.
    expect(texts.some((t) => /mm$/.test(t))).toBe(false);
    expect(ventPolylines(view)).toEqual([]);
  });

  it('case 3: airflow alone does not invent a figure', () => {
    const { view } = projectRoomPlan(room([{ id: 'V1', wall: 'south', offsetM: 2.0, type: 'inlet', airflow: 'natural' }]));
    expect(ventLabels(view)).toEqual(['V1 (inlet, 2000mm)']);
  });

  it('case 4: a same-wall pair is inset 300 mm and the dimension never grows the bbox', () => {
    const sameWall: PlanVentPort[] = [
      { id: 'V1', wall: 'south', offsetM: 2.0, type: 'inlet', airflow: 'natural' },
      { id: 'V2', wall: 'south', offsetM: 3.9, type: 'outlet', airflow: 'fan' },
    ];
    const withFlow = projectRoomPlan(room(sameWall, 1000)).view;
    const without = projectRoomPlan(room(sameWall)).view;
    const dashed = ventPolylines(withFlow).filter((p) => p.style?.dash === 'dashed');
    expect(dashed).toHaveLength(1);
    expect(dashed[0].points).toEqual([
      { x: 2000, y: 300 },
      { x: 3900, y: 300 },
    ]);
    expect(ventLabels(withFlow)).toContain('1900mm');
    expect(withFlow.extentsMm).toEqual(without.extentsMm);

    // A 4 × 3 m room keeps the same 1.9 m pair inside the walls; the bbox still does not move.
    const small = (ventilationFlowM3h?: number): ReturnType<typeof projectRoomPlan>['view'] =>
      projectRoomPlan({
        roomLengthM: 4,
        roomWidthM: 3,
        cabinets: [],
        ports: [
          { id: 'V1', wall: 'south', offsetM: 2.0, type: 'inlet' },
          { id: 'V2', wall: 'south', offsetM: 3.9, type: 'outlet' },
        ],
        ...(ventilationFlowM3h === undefined ? {} : { ventilationFlowM3h }),
      }).view;
    expect(small(1000).extentsMm).toEqual(small().extentsMm);
  });
});
