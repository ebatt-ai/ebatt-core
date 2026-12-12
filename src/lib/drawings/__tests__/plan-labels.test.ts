// EBATT-749 (DF-2): vent labels inside the room, clear of their symbols and every wall, anchored per
// wall; the DOOR label inside the door swing. Expected coordinates are spec §5 test cases 1-9.
import { describe, expect, it } from 'vitest';
import {
  doorLabelAt,
  LABEL_GAP_MM,
  LABEL_TEXT_HEIGHT_MM,
  labelBoxMm,
  placeVentLabel,
  VENT_SYMBOL_HALF_MM,
  ventSymbolBoxMm,
  type RoomSizeMm,
} from '../plan-labels';
import { DXF_TEXT_HEIGHT_MM, roomPlanToDxf, VENT_TRIANGLE_RADIUS_MM } from '../dxf-serializer';
import { projectRoomPlan, type PlanVentPort, type RoomPlanInputs } from '../project-room-plan';
import { MM_PER_POINT, STANDARD_SCALES } from '../scale';
import type { Label, Point2, Rect } from '../sheet-model';

const ROOM: RoomSizeMm = { lengthMm: 8000, widthMm: 5000 };
/** The PDF label size (pt), DrawingSheetPDF.tsx. */
const PDF_LABEL_PT = 6;
/** doorW for any room at least 900 mm long (project-room-plan.ts). */
const DOOR_W_MM = 900;
/** Inside the swing: the door polyline's chords stay ≥ 880 mm from the hinge for doorW = 900. */
const DOOR_INSIDE_MM = 0.95 * DOOR_W_MM;

interface WallCase {
  wall: PlanVentPort['wall'];
  port: Point2;
  text: string;
}
const SOUTH: WallCase = { wall: 'south', port: { x: 4000, y: 0 }, text: 'V1 (inlet, 4000mm)' };
const NORTH: WallCase = { wall: 'north', port: { x: 5500, y: 5000 }, text: 'V2 (outlet, 5500mm)' };
const EAST: WallCase = { wall: 'east', port: { x: 8000, y: 2500 }, text: 'V3 (outlet, 2500mm)' };
const WEST: WallCase = { wall: 'west', port: { x: 0, y: 3500 }, text: 'V4 (inlet, 3500mm)' };

/** §4.5 probe room: one vent per wall plus a north vent near the west corner. */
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

function placedBox(c: WallCase, room: RoomSizeMm = ROOM): Rect {
  const placed = placeVentLabel(c.wall, c.port, c.text, room);
  return labelBoxMm({ ...placed, text: c.text });
}

const disjoint = (a: Rect, b: Rect): boolean =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
const insetBy = (r: Rect, room: RoomSizeMm, margin: number): boolean =>
  r.x >= margin && r.y >= margin && r.x + r.w <= room.lengthMm - margin && r.y + r.h <= room.widthMm - margin;

/** Group 72 of each TEXT on `layer`, in emission order (absent means 0). */
function textJustifications(dxf: string, layer: string): string[] {
  const lines = dxf.split('\n');
  const out: string[] = [];
  for (let i = 0; i + 3 < lines.length; i += 2) {
    if (lines[i].trim() !== '0' || lines[i + 1] !== 'TEXT' || lines[i + 3] !== layer) continue;
    let j = i + 4;
    let justify = '0';
    while (j + 1 < lines.length && lines[j].trim() !== '0') {
      if (lines[j].trim() === '72') justify = lines[j + 1].trim();
      j += 2;
    }
    out.push(justify);
  }
  return out;
}

describe('placeVentLabel', () => {
  it('should place a south-wall label centred on the port, its box 250 mm above the wall', () => {
    expect(placeVentLabel(SOUTH.wall, SOUTH.port, SOUTH.text, ROOM)).toEqual({ at: { x: 4000, y: 302 }, anchor: 'middle' });
    expect(placedBox(SOUTH)).toEqual({ x: 2848, y: 250, w: 2304, h: 264 });
  });

  it('should place a north-wall label centred on the port, its box top 250 mm below the wall', () => {
    expect(placeVentLabel(NORTH.wall, NORTH.port, NORTH.text, ROOM)).toEqual({ at: { x: 5500, y: 4538 }, anchor: 'middle' });
    const box = placedBox(NORTH);
    expect(box.y + box.h).toBe(4750);
  });

  it('should place an east-wall label ending 250 mm inside the wall, anchored end', () => {
    expect(placeVentLabel(EAST.wall, EAST.port, EAST.text, ROOM)).toEqual({ at: { x: 7750, y: 2420 }, anchor: 'end' });
    const box = placedBox(EAST);
    expect([box.x, box.x + box.w]).toEqual([5318, 7750]);
  });

  it('should place a west-wall label starting 250 mm inside the wall, anchored start', () => {
    expect(placeVentLabel(WEST.wall, WEST.port, WEST.text, ROOM)).toEqual({ at: { x: 250, y: 3420 }, anchor: 'start' });
    const box = placedBox(WEST);
    expect([box.x, box.x + box.w]).toEqual([250, 2554]);
  });

  it.each([SOUTH, NORTH, EAST, WEST])('should keep the $wall label box clear of its symbol and every wall', (c) => {
    const box = placedBox(c);
    expect(disjoint(box, ventSymbolBoxMm(c.port))).toBe(true);
    expect(insetBy(box, ROOM, LABEL_GAP_MM)).toBe(true);
  });

  it('should clamp a north label near the west corner to LABEL_GAP_MM inside the side wall', () => {
    const c: WallCase = { wall: 'north', port: { x: 500, y: 5000 }, text: 'V5 (inlet, 500mm)' };
    expect(placeVentLabel(c.wall, c.port, c.text, ROOM).at.x).toBe(1188);
    expect(placedBox(c).x).toBe(100);
  });

  it('should clamp an east label near the south wall so its box bottom sits LABEL_GAP_MM above it', () => {
    const c: WallCase = { wall: 'east', port: { x: 8000, y: 100 }, text: 'V1 (outlet, 100mm)' };
    expect(placedBox(c).y).toBe(100);
  });

  it('should centre a label wider than the room at the room mid-x with finite numbers', () => {
    const room: RoomSizeMm = { lengthMm: 2000, widthMm: 3000 };
    const placed = placeVentLabel('north', { x: 1500, y: 3000 }, 'V1 (outlet, 1500mm)', room);
    expect(placed.at.x).toBe(1000);
    expect(Number.isFinite(placed.at.x) && Number.isFinite(placed.at.y)).toBe(true);
  });
});

describe('doorLabelAt', () => {
  it('should place DOOR inside the swing, above the south wall', () => {
    const at = doorLabelAt(DOOR_W_MM);
    expect(at).toEqual({ x: 450, y: 225 });
    const b = labelBoxMm({ at, text: 'DOOR', anchor: 'middle' });
    expect([b.x, b.y, b.x + b.w, b.y + b.h]).toEqual([194, 173, 706, 437]);
    expect(b.x > 0 && b.y > 0).toBe(true);
    const corners: [number, number][] = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];
    for (const [x, y] of corners) expect(Math.hypot(x, y)).toBeLessThan(DOOR_INSIDE_MM);
  });
});

describe('plan-labels drift guards', () => {
  it('should size the label box at least as tall as both outputs print the label', () => {
    expect(LABEL_TEXT_HEIGHT_MM).toBeGreaterThanOrEqual(DXF_TEXT_HEIGHT_MM);
    expect(LABEL_TEXT_HEIGHT_MM).toBeGreaterThanOrEqual(PDF_LABEL_PT * MM_PER_POINT * Math.max(...STANDARD_SCALES));
  });

  it('should keep the vent symbol box half-side equal to the DXF triangle circumradius', () => {
    expect(VENT_SYMBOL_HALF_MM).toBe(VENT_TRIANGLE_RADIUS_MM);
  });
});

describe('projectRoomPlan vent and DOOR labels (EBATT-749)', () => {
  const { view } = projectRoomPlan(FIVE_PORT_ROOM);
  const vents = view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
  const ventLabels = view.labels.filter((l) => /^V\d+ /.test(l.text));
  const room: RoomSizeMm = { lengthMm: 8000, widthMm: 5000 };

  it('should place every vent label off its symbol, clear of it and of every wall', () => {
    expect(ventLabels).toHaveLength(5);
    ventLabels.forEach((label: Label, i) => {
      expect(label.at).not.toEqual(vents[i].at);
      const box = labelBoxMm(label);
      expect(disjoint(box, ventSymbolBoxMm(vents[i].at))).toBe(true);
      expect(insetBy(box, room, LABEL_GAP_MM)).toBe(true);
    });
  });

  it('should draw no DOOR label without doors and keep the key order when one carries a door', () => {
    // EBATT-800 (OD-2): FIVE_PORT_ROOM has no doors, so the invented DOOR label is gone.
    expect(view.labels.find((l) => l.text === 'DOOR')).toBeUndefined();
    const withDoor = projectRoomPlan({ ...FIVE_PORT_ROOM, doors: [{ wall: 'south', offset: 0.45, width: 0.9 }] }).view;
    const doorLabels = withDoor.labels.filter((l) => l.text === 'DOOR');
    expect(doorLabels).toHaveLength(1);
    for (const label of [...withDoor.labels.filter((l) => /^V\d+ /.test(l.text)), ...doorLabels]) {
      expect(Object.keys(label ?? {})).toEqual(['at', 'text', 'anchor', 'layer']);
    }
  });

  it('should be deterministic across two calls', () => {
    expect(JSON.stringify(projectRoomPlan(FIVE_PORT_ROOM).view)).toBe(JSON.stringify(view));
  });

  it('should carry one VENT TEXT per port in the DXF, justified 1, 1, 2, 0, 1 in port order', () => {
    expect(textJustifications(roomPlanToDxf(FIVE_PORT_ROOM), 'VENT')).toEqual(['1', '1', '2', '0', '1']);
  });
});
