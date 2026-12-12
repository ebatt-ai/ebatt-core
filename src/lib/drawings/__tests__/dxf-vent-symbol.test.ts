// EBATT-750 (DF-3, OD-A): the DXF draws each vent port as the shared triangle, apex into the room
// for an inlet and out of it for an outlet. Spec §5 Sprint 1 test cases 7-10; the room is the §8.A
// probe's room (scripts/verify-ebatt-750-vent-symbols.ts).
import { describe, expect, it } from 'vitest';
import { roomPlanToDxf } from '../dxf-serializer';
import type { RoomPlanInputs } from '../project-room-plan';

const ROOM: RoomPlanInputs = {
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

const VENT_HEAD = '0\nPOLYLINE\n8\nVENT\n66\n1\n70\n1';

// Expected vertices, derived by hand from spec §2.2 before the test was run:
//   r = 150, h = 75√3 = 129.9038…, apex = at + r·d, base = at − 75·d ± h·p, p = (−d.y, d.x);
//   formatNum prints integers bare and other values to one decimal.
// South inlet  at (2000, 0),    d = n = (0, 1),  p = (−1, 0):
//   apex (2000, 150); base (2000 − 129.9038, −75) = (1870.1, −75); (2000 + 129.9038, −75) = (2129.9, −75)
// South outlet at (6000, 0),    d = −n = (0, −1), p = (1, 0):
//   apex (6000, −150); base (6000 + 129.9038, 75) = (6129.9, 75); (6000 − 129.9038, 75) = (5870.1, 75)
// East inlet   at (8000, 1500), d = n = (−1, 0), p = (0, −1):
//   apex (7850, 1500); base (8075, 1500 − 129.9038) = (8075, 1370.1); (8075, 1500 + 129.9038) = (8075, 1629.9)
// East outlet  at (8000, 3500), d = −n = (1, 0), p = (0, 1):
//   apex (8150, 3500); base (7925, 3500 + 129.9038) = (7925, 3629.9); (7925, 3500 − 129.9038) = (7925, 3370.1)
const EXPECTED: [string, string][][] = [
  [['2000', '150'], ['1870.1', '-75'], ['2129.9', '-75']],
  [['6000', '-150'], ['6129.9', '75'], ['5870.1', '75']],
  [['7850', '1500'], ['8075', '1370.1'], ['8075', '1629.9']],
  [['8150', '3500'], ['7925', '3629.9'], ['7925', '3370.1']],
];

/** Each VENT POLYLINE's text from its head up to and including its SEQEND. */
function ventPolylines(dxf: string): string[] {
  const out: string[] = [];
  let from = dxf.indexOf(VENT_HEAD);
  while (from >= 0) {
    const end = dxf.indexOf('0\nSEQEND', from);
    out.push(dxf.slice(from, end + '0\nSEQEND'.length));
    from = dxf.indexOf(VENT_HEAD, end);
  }
  return out;
}

describe('roomPlanToDxf — vent triangles (EBATT-750)', () => {
  const dxf = roomPlanToDxf(ROOM);
  const polys = ventPolylines(dxf);

  it('case 7: should emit one closed 3-vertex POLYLINE on VENT per port', () => {
    expect(dxf.split('0\nPOLYLINE\n8\nVENT\n').length - 1).toBe(4);
    expect(polys).toHaveLength(4);
    for (const p of polys) {
      expect(p.split('0\nVERTEX\n8\nVENT\n').length - 1).toBe(3);
      expect(p.endsWith('0\nSEQEND')).toBe(true);
    }
  });

  it.each(EXPECTED.map((v, i) => [ROOM.ports[i].id, i, v] as const))(
    'case 8: should write the hand-derived %s vertices in order',
    (_id, i, verts) => {
      const runs = polys[i].split('0\nVERTEX\n8\nVENT\n').slice(1);
      verts.forEach(([x, y], j) => expect(runs[j].startsWith(`10\n${x}\n20\n${y}\n`)).toBe(true));
    },
  );

  it('case 9: should keep the datum as the same two crossing LINEs on ROOM', () => {
    expect(dxf).toContain('0\nLINE\n8\nROOM\n10\n-200\n20\n0');
    expect(dxf).toContain('0\nLINE\n8\nROOM\n10\n0\n20\n-200');
  });

  it('case 10: should write no NaN, Infinity or -0 and be byte-identical across calls', () => {
    expect(dxf).not.toContain('NaN');
    expect(dxf).not.toContain('Infinity');
    expect(dxf.split('\n')).not.toContain('-0');
    expect(roomPlanToDxf(ROOM)).toBe(dxf);
  });
});
