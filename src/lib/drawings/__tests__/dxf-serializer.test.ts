import { describe, it, expect } from 'vitest';
import { DXF_LAYERS, roomPlanToDxf, viewToDxf } from '../dxf-serializer';
import type { DrawingView } from '../sheet-model';
import { projectRoomPlan, type PlanCabinet, type PlanVentPort, type RoomPlanInputs } from '../project-room-plan';
import { eightByFourSouthWall, reflectCabinets } from './fixtures/bf2373-south-wall-rooms';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';
import { revertE800View } from './fixtures/e800-door-revert';

const view: DrawingView = {
  id: 'dxf-test',
  extentsMm: { x: 0, y: 0, w: 1000, h: 500 },
  polylines: [],
  rects: [{ x: 0, y: 0, w: 100, h: 50, layer: 'ROOM' }],
  hatches: [],
  dimLines: [],
  labels: [],
  symbols: [],
};

describe('viewToDxf', () => {
  const dxf = viewToDxf(view);

  it('starts with the 999 comment then the HEADER section and ends with EOF', () => {
    expect(dxf.startsWith('999\neBatt.ai floor plan (EBATT-312)\n0\nSECTION\n2\nHEADER')).toBe(
      true
    );
    expect(dxf.endsWith('0\nEOF')).toBe(true);
  });

  it('declares all 5 layers with pinned colors in the LAYER table', () => {
    expect(DXF_LAYERS).toHaveLength(5);
    for (const layer of DXF_LAYERS) {
      expect(dxf).toContain(`2\n${layer.name}\n70\n0\n62\n${layer.color}`);
    }
  });

  it('emits a rect as a closed polyline (70=1) with 4 vertices and SEQEND', () => {
    expect(dxf).toContain('70\n1');
    expect(dxf).toContain('0\nSEQEND');
    expect(dxf.split('0\nVERTEX').length - 1).toBe(4);
    expect(dxf).toContain('0\nVERTEX\n8\nROOM');
  });
});

// --- Sprint 2: full assembly + roomPlanToDxf, pinned against the
// project-room-plan.test.ts fixture (duplicated — it is not exported, and
// importing across test files would couple them).
const cabinets: PlanCabinet[] = [
  { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.8 },
  { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 },
  { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
];
const ports: PlanVentPort[] = [
  { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
  { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
];
const fixture: RoomPlanInputs = { roomLengthM: 8, roomWidthM: 4, cabinets, ports };

/** Occurrences of `sub` in `s` — entity heads are counted via the pinned
 *  tag(8,layer)-immediately-after-tag(0,TYPE) adjacency invariant. */
const count = (s: string, sub: string): number => s.split(sub).length - 1;

const emptyView: DrawingView = {
  id: 'hand-built',
  extentsMm: { x: 0, y: 0, w: 1000, h: 1000 },
  polylines: [],
  rects: [],
  hatches: [],
  dimLines: [],
  labels: [],
  symbols: [],
};

describe('roomPlanToDxf', () => {
  const dxf = roomPlanToDxf(fixture);

  it('is deterministic — two calls yield byte-identical output', () => {
    expect(roomPlanToDxf(fixture)).toBe(dxf);
  });

  it('emits the fixture per-layer entity counts', () => {
    expect(count(dxf, '0\nPOLYLINE\n8\nROOM')).toBe(1); // room rect only (EBATT-800: no invented door)
    expect(count(dxf, '0\nLINE\n8\nROOM')).toBe(2); // datum cross
    expect(count(dxf, '0\nTEXT\n8\nROOM')).toBe(0); // no DOOR label
    expect(count(dxf, '0\nPOLYLINE\n8\nEQUIPMENT')).toBe(3);
    expect(count(dxf, '0\nTEXT\n8\nEQUIPMENT')).toBe(3);
    // Pre-EBATT-780 (revertE780View): one unclipped envelope per cabinet. Strokes per cabinet: region w+h = 4144 mm
    // for both footprints (0.6×0.8 → 1820+2324; 0.8×0.6 → 2020+2124), spacing 50:
    // N = ceil(4144/(50·√2)) − 1 = 58 → 58 × 3 cabinets.
    const legacy = viewToDxf(revertE780View(projectRoomPlan(fixture).view, fixture));
    expect(count(legacy, '0\nPOLYLINE\n8\nCLEARANCE')).toBe(3); // hatch boundaries
    expect(count(legacy, '0\nLINE\n8\nCLEARANCE')).toBe(174);
    // EBATT-780 (OD-4): four arms per cabinet, none clipped or cut, so 4 × 3 = 12 boundaries. Strokes per arm
    // N = max(0, ceil((w + h)/(50·√2)) − 1): R1, R2 (600 × 800): front 600+914 → 21, rear 600+610 → 17, sides
    // 610+800 → 19 each, 76 per cabinet; INV1 (800 × 600): 800+914 → 24, 800+610 → 19, 610+600 → 17 each, 77.
    // 76 + 76 + 77 = 229.
    expect(count(dxf, '0\nPOLYLINE\n8\nCLEARANCE')).toBe(12);
    expect(count(dxf, '0\nLINE\n8\nCLEARANCE')).toBe(229);
    // Two vent triangles; V2 is clear of INV1 since the plan is drawn north-up (EBATT-BUGFIX-2373), so no leader.
    expect(count(dxf, '0\nPOLYLINE\n8\nVENT')).toBe(2);
    expect(count(dxf, '0\nTEXT\n8\nVENT')).toBe(2);
  });

  it('restores the invented door and its DOOR label on the reverted view (EBATT-800)', () => {
    const legacy = viewToDxf(revertE780View(revertE800View(projectRoomPlan(fixture).view, fixture), fixture));
    expect(count(legacy, '0\nPOLYLINE\n8\nROOM')).toBe(2); // room rect + invented door
    expect(count(legacy, '0\nTEXT\n8\nROOM')).toBe(1); // invented DOOR label
  });

  it("emits V2's leader beside the two vent triangles on the reflected fixture (EBATT-761, EBATT-BUGFIX-2373)", () => {
    const southWall = eightByFourSouthWall(0.8);
    expect(southWall).toEqual(reflectCabinets(fixture));
    const reflected = roomPlanToDxf(southWall);
    expect(count(reflected, '0\nPOLYLINE\n8\nVENT')).toBe(3); // two vent triangles + V2's leader (EBATT-761)
    expect(count(reflected, '0\nTEXT\n8\nVENT')).toBe(2);
  });

  it('emits |xTicks| + |yTicks| dim lines plus terminators with matching value texts', () => {
    // Per axis: uniq{0, room extent, cabinet near edges} ticks → (n−1) feature spans + 1 overall span = n
    // DimLines for n ≥ 3 (both fixture axes); a one-span axis has no overall (EBATT-756).
    const xTicks = new Set([0, 8000, ...cabinets.map((c) => c.xM * 1000)]).size;
    const yTicks = new Set([0, 4000, ...cabinets.map((c) => c.yM * 1000)]).size;
    // EBATT-752: n dimension lines + n extension lines + n tier-1 ticks + 2 overall-tier ticks = 3n + 2.
    expect(count(dxf, '0\nLINE\n8\nDIM')).toBe(3 * xTicks + 2 + (3 * yTicks + 2));
    expect(count(dxf, '0\nTEXT\n8\nDIM')).toBe(xTicks + yTicks);
    expect(dxf).toContain('1\n8000'); // overall x span value
    expect(dxf).toContain('1\n4000'); // overall y span value
  });

  it('emits one dimension per one-span axis for a room with no cabinets (EBATT-756)', () => {
    const empty = roomPlanToDxf({ roomLengthM: 4, roomWidthM: 3, cabinets: [], ports: [] });
    // Per one-span axis: 1 dimension line + 2 extension lines + 2 ticks = 5 LINEs and 1 TEXT.
    expect(count(empty, '0\nLINE\n8\nDIM')).toBe(10);
    expect(count(empty, '0\nTEXT\n8\nDIM')).toBe(2);
  });

  it('explodes hatches into the pinned stroke counts', () => {
    // N = ceil((w+h)/(s·√2)) − 1 = ceil(2000/141.42…) − 1 = 14
    const region = { x: 0, y: 0, w: 1000, h: 1000 };
    const diagonal = viewToDxf({
      ...emptyView,
      hatches: [{ region, pattern: 'diagonal', spacingMm: 100 }],
    });
    expect(count(diagonal, '0\nLINE\n8\nCLEARANCE')).toBe(14);
    const cross = viewToDxf({
      ...emptyView,
      hatches: [{ region, pattern: 'cross', spacingMm: 100 }],
    });
    expect(count(cross, '0\nLINE\n8\nCLEARANCE')).toBe(28);
  });

  it('marks the clearance hatch boundary DASHED', () => {
    expect(dxf).toContain('0\nPOLYLINE\n8\nCLEARANCE\n6\nDASHED');
  });

  it('offsets the tier-2 overall span by 2 × DXF_DIM_TIER_OFFSET_MM', () => {
    // EBATT-752 stacks tiers from extentsMm; this room's extents start at (0, 0), so the tier-2 line stays at −600.
    expect(projectRoomPlan(fixture).view.extentsMm).toMatchObject({ x: 0, y: 0 });
    // Horizontal overall span (0→8000, tier 2): offset 600 in −y.
    expect(dxf).toContain('0\nLINE\n8\nDIM\n10\n0\n20\n-600\n30\n0\n11\n8000\n21\n-600\n31\n0');
    // Its TEXT, height 150, seated 50 mm above the line at (4000, −550), no longer centred on it (EBATT-752).
    expect(dxf).toContain('10\n4000\n20\n-550\n30\n0\n40\n150\n1\n8000\n72\n1');
    // Vertical overall span (tier 2, x = −600): figure turned 90° (group 50) and seated 50 mm outside, x = −650.
    expect(dxf).toContain('10\n-650\n20\n2000\n30\n0\n40\n150\n1\n4000\n50\n90\n72\n1');
  });

  it('contains no NaN or Infinity', () => {
    expect(dxf).not.toContain('NaN');
    expect(dxf).not.toContain('Infinity');
  });

  it('falls back untagged entities to hatch→CLEARANCE, dim→DIM, rest→layer 0', () => {
    const out = viewToDxf({
      ...emptyView,
      polylines: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }],
      rects: [{ x: 0, y: 0, w: 10, h: 10 }],
      hatches: [{ region: { x: 0, y: 0, w: 100, h: 100 }, pattern: 'diagonal', spacingMm: 50 }],
      dimLines: [{ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, valueMm: 10, tier: 1, axis: 'horizontal' }],
      labels: [{ at: { x: 0, y: 0 }, text: 'L' }],
      symbols: [{ at: { x: 0, y: 0 }, kind: 'datum' }],
    });
    expect(count(out, '0\nPOLYLINE\n8\n0')).toBe(2); // untagged polyline + rect
    expect(count(out, '0\nTEXT\n8\n0')).toBe(1); // untagged label
    expect(count(out, '0\nLINE\n8\n0')).toBe(2); // datum cross
    expect(out).toContain('0\nPOLYLINE\n8\nCLEARANCE'); // hatch boundary fallback
    expect(out).toContain('0\nLINE\n8\nDIM'); // dim fallback
  });
});
