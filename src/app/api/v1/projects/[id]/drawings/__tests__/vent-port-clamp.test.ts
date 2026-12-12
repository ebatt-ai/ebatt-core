/**
 * EBATT-813 Sprint 1 (spec §5 cases 1-9) plus two additions: the transform composes inside the body the
 * drawings routes actually parse, and re-clamping is a no-op that never mutates its input.
 */
import { describe, it, expect } from 'vitest';
import {
  PORT_WALL_INSET_MM,
  clampPortOffsetM,
  clampPortToRoom,
  clampPlanPortOffsets,
  wallLengthM,
} from '@/lib/drawings/vent-port-clamp';
import { VENT_SYMBOL_HALF_MM } from '@/lib/drawings/plan-labels';
import { roomSchema, requestSchema } from '../_shared';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import type { PlanVentPort } from '@/lib/drawings/project-room-plan';

const ROOM = { length: 5, width: 4 };

/** A fresh room body per call: a 5 × 4 m room with one south inlet at `offsetM`. */
function room(offsetM: number): Record<string, unknown> {
  return {
    roomLengthM: 5,
    roomWidthM: 4,
    cabinets: [],
    ports: [{ id: 'V1', wall: 'south', offsetM, type: 'inlet' }],
  };
}

describe('vent-port-clamp (EBATT-813 D1)', () => {
  it('leaves an in-range offset unchanged', () => {
    expect(clampPortOffsetM('south', 2.5, ROOM)).toBe(2.5);
  });

  it('pulls a south port at the wall end 150 mm inside', () => {
    expect(clampPortOffsetM('south', 5, ROOM)).toBeCloseTo(4.85, 10);
  });

  it('pulls a north port at zero up to 150 mm', () => {
    expect(clampPortOffsetM('north', 0, ROOM)).toBe(0.15);
  });

  it('measures an east wall along the room width', () => {
    expect(wallLengthM('east', ROOM)).toBe(4);
    expect(clampPortOffsetM('east', 9, ROOM)).toBeCloseTo(3.85, 10);
  });

  it('returns the wall midpoint when the wall is shorter than the inset pair', () => {
    expect(clampPortOffsetM('south', 5, { length: 0.2, width: 4 })).toBe(0.1);
  });

  it('maps ports one by one: the same object in range, a clamped copy only for the changed one', () => {
    const inRange: PlanVentPort = { id: 'V1', wall: 'south', offsetM: 2.5, type: 'inlet', heightM: 1.2 };
    const atWall: PlanVentPort = { id: 'V2', wall: 'south', offsetM: 5, type: 'outlet' };
    const [kept, clamped] = clampPlanPortOffsets([inRange, atWall], ROOM);
    expect(kept).toBe(inRange);
    expect(clamped).not.toBe(atWall);
    expect(clamped).toMatchObject({ id: 'V2', wall: 'south', type: 'outlet' });
    expect(clamped.offsetM).toBeCloseTo(4.85, 10);
  });

  it('derives the inset from the vent symbol half-size, never a literal', () => {
    expect(PORT_WALL_INSET_MM).toBe(VENT_SYMBOL_HALF_MM);
  });

  it('clamps a port through roomSchema.parse', () => {
    const parsed = roomSchema.parse(room(5));
    expect(parsed.ports[0].offsetM).toBeCloseTo(4.85, 10);
  });

  it('leaves an in-range port and every other field untouched through roomSchema.parse', () => {
    const parsed = roomSchema.parse(room(2.5));
    expect(parsed.ports[0].offsetM).toBe(2.5);
    expect(parsed.ports[0]).toEqual({ id: 'V1', wall: 'south', offsetM: 2.5, type: 'inlet' });
    expect(parsed.cabinets).toEqual([]);
    expect(parsed.roomLengthM).toBe(5);
    expect(parsed.roomWidthM).toBe(4);
  });

  it('composes inside the request body the three drawings routes parse', () => {
    const parsed = requestSchema.parse({
      systemData: optimalSystem,
      room: room(5),
      electrical: {},
      issueDate: '2026-11-24',
    });
    expect(parsed.room.ports[0].offsetM).toBeCloseTo(4.85, 10);
  });

  it('is idempotent and never mutates its input', () => {
    const port: PlanVentPort = { id: 'V1', wall: 'south', offsetM: 5, type: 'inlet' };
    const first = clampPortToRoom(port, ROOM);
    const second = clampPortToRoom(first, ROOM);
    expect(second).toBe(first);
    expect(port.offsetM).toBe(5);
  });
});

describe('EBATT-818 port airflow and stored ventilation flow transport', () => {
  const fanPort = { id: 'V1', wall: 'south', offsetM: 2.5, type: 'inlet', airflow: 'fan' } as const;

  it('case 5: keeps airflow and the room flow, rejects bad values, and omits absent keys', () => {
    const withFlow = { ...room(2.5), ventilationFlowM3h: 1000, ports: [fanPort] };
    const parsed = roomSchema.parse(withFlow);
    expect(parsed.ventilationFlowM3h).toBe(1000);
    expect(parsed.ports[0].airflow).toBe('fan');
    // Negative controls: the enum and the positive flow bound are enforced at the route.
    expect(roomSchema.safeParse({ ...withFlow, ports: [{ ...fanPort, airflow: 'solar' }] }).success).toBe(false);
    expect(roomSchema.safeParse({ ...withFlow, ventilationFlowM3h: 0 }).success).toBe(false);
    expect(roomSchema.safeParse({ ...withFlow, ventilationFlowM3h: -1 }).success).toBe(false);
    // An absent key stays absent (Zod 4 drops absent optionals), so every pinned drawing hash is unchanged.
    const bare = roomSchema.parse(room(2.5));
    expect('ventilationFlowM3h' in bare).toBe(false);
    expect('airflow' in bare.ports[0]).toBe(false);
  });

  it('case 6: still clamps an out-of-range port with airflow and the flow present', () => {
    const parsed = roomSchema.parse({
      ...room(5),
      ventilationFlowM3h: 1000,
      ports: [{ id: 'V1', wall: 'south', offsetM: 5, type: 'inlet', airflow: 'fan' }],
    });
    expect(parsed.ports[0].offsetM).toBeCloseTo(4.85, 10);
    expect(parsed.ports[0].airflow).toBe('fan');
  });
});
