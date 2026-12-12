// EBATT-760 (DL-4, owner ruling OD-3) Sprint 1: the pure seat module (spec §5 Sprint 1 cases 1-7). A figure that
// fits between its ticks stays centred; one that does not goes past its far (`to`) end, else its near (`from`)
// end, else is raised one figure height at the far seat.
import { describe, expect, it, vi } from 'vitest';
import {
  boxesMeet, fitsInside, seatFigures, seatOutside, segmentBox, type SeatBox, type SeatRequest, type SeatSizes,
} from '../dimension-seat';
import { DIM_SEAT_CLEAR_PT } from '../dimension-layout';
import { DIM_TICK_REACH_PT } from '../dimension-terminators';

const PDF: SeatSizes = { reach: DIM_TICK_REACH_PT, clear: DIM_SEAT_CLEAR_PT };
/** reach + clear + length / 2 for a 9 pt figure at PDF sizes: 2.475 + 0.5 + 4.5. */
const OFF_9 = DIM_TICK_REACH_PT + DIM_SEAT_CLEAR_PT + 4.5;

/** A 9 × 5 figure box centred at `c` on one tier (y 0-5); `raised` lifts it 5. */
const boxAt = (c: number, raised = false): SeatBox => ({ x: c - 4.5, y: raised ? -5 : 0, w: 9, h: 5 });
const req = (from: number, to: number, length = 9): SeatRequest => ({ from, to, length, boxAt });
/** A tick's box: ±DIM_TICK_REACH_PT square about (p, 0). */
const tickBox = (p: number): SeatBox =>
  ({ x: p - DIM_TICK_REACH_PT, y: -DIM_TICK_REACH_PT, w: 2 * DIM_TICK_REACH_PT, h: 2 * DIM_TICK_REACH_PT });

describe('fitsInside (case 1)', () => {
  it('should fit a 6 long figure in a 12 span at reach 2.5 and clear 0.5 (equality) and not in 11.999', () => {
    const k = { reach: 2.5, clear: 0.5 };
    expect(fitsInside({ from: 0, to: 12, length: 6 }, k)).toBe(true);
    expect(fitsInside({ from: 0, to: 11.999, length: 6 }, k)).toBe(false);
  });
});

describe('seatOutside (cases 2-5)', () => {
  it('should seat a figure past the far end of an ascending span when nothing is taken', () => {
    const s = seatOutside(req(0, 10), PDF, []);
    expect(s.kind).toBe('far');
    expect(s.along).toBeCloseTo(10 + 2.475 + 0.5 + 4.5, 2);
    expect(s.along).toBeCloseTo(10 + OFF_9, 12);
  });

  it('should seat past the `to` end of a descending span (the paper vertical case)', () => {
    const s = seatOutside(req(100, 90), PDF, []);
    expect(s).toEqual({ kind: 'far', along: 90 - OFF_9 });
    expect(s.along).toBeCloseTo(90 - 7.475, 2);
  });

  it('should take the near seat when a box covers the far seat', () => {
    const s = seatOutside(req(0, 10), PDF, [boxAt(10 + OFF_9)]);
    expect(s).toEqual({ kind: 'near', along: 0 - OFF_9 });
  });

  it('should raise the figure at the far seat when both are taken, and record the raised box', () => {
    const taken = [boxAt(10 + OFF_9), boxAt(-OFF_9)];
    expect(seatOutside(req(0, 10), PDF, taken)).toEqual({ kind: 'raised', along: 10 + OFF_9 });
    const spy = vi.fn(boxAt);
    const seats = seatFigures([{ from: 0, to: 10, length: 9, boxAt: spy }], PDF, taken);
    expect(seats).toEqual([{ kind: 'raised', along: 10 + OFF_9 }]);
    expect(spy).toHaveBeenLastCalledWith(10 + OFF_9, true);
  });
});

describe('boxesMeet / segmentBox (case 6)', () => {
  it('should not meet boxes sharing one edge', () => {
    expect(boxesMeet({ x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 1, h: 1 })).toBe(false);
  });

  it('should meet a zero-width stroke strictly inside a box', () => {
    expect(boxesMeet({ x: 0, y: 0, w: 2, h: 2 }, { x: 1, y: 0.5, w: 0, h: 1 })).toBe(true);
  });

  it('should not meet a stroke lying along an edge', () => {
    expect(boxesMeet({ x: 0, y: 0.5, w: 0, h: 1 }, { x: 0, y: 0, w: 2, h: 2 })).toBe(false);
  });

  it('should give an axis-aligned stroke a zero-width box with its min corner first', () => {
    expect(segmentBox({ a: { x: 3, y: 7 }, b: { x: 3, y: 2 } })).toEqual({ x: 3, y: 2, w: 0, h: 5 });
  });
});

describe('seatFigures order (case 7)', () => {
  const ticks = [0, 10, 25, 30].map(tickBox);
  /** Covers B's far seat (box 32.975–41.975) only. */
  const overFar: SeatBox = { x: 35, y: 0, w: 1, h: 1 };
  const A = req(0, 10);
  const B = req(25, 30);

  it('should seat A far (12.975–21.975) and raise B, whose near box (13.025–22.025) meets only A', () => {
    const [a, b] = seatFigures([A, B], PDF, [...ticks, overFar]);
    expect(a).toEqual({ kind: 'far', along: 10 + OFF_9 });
    expect(boxAt(a.along).x).toBeCloseTo(12.975, 3);
    expect(boxAt(a.along).x + 9).toBeCloseTo(21.975, 3);
    expect(boxAt(25 - OFF_9).x).toBeCloseTo(13.025, 3);
    expect(b).toEqual({ kind: 'raised', along: 30 + OFF_9 });
  });

  it('should seat B near without A in the list, so a seated box blocks the figures after it', () => {
    expect(seatFigures([B], PDF, [...ticks, overFar])).toEqual([{ kind: 'near', along: 25 - OFF_9 }]);
  });

  it('should fix a fitting figure first whatever its order: C inside at 17, A near (−11.975 to −2.975)', () => {
    const C = req(3, 31);
    const [a, c] = seatFigures([A, C], PDF, [tickBox(0), tickBox(10)]);
    expect(c).toEqual({ kind: 'inside', along: 17 });
    expect(boxAt(17)).toEqual({ x: 12.5, y: 0, w: 9, h: 5 });
    expect(a).toEqual({ kind: 'near', along: -OFF_9 });
    expect(boxAt(a.along).x).toBeCloseTo(-11.975, 3);
    expect(boxAt(a.along).x + 9).toBeCloseTo(-2.975, 3);
  });
});

describe('the live room "100" at DXF sizes (Sprint 2 case 6)', () => {
  it('should seat the vertical "100" near at −203.03 when the "814" figure takes the far seat', () => {
    const dxf: SeatSizes = { reach: 150 / (2 * Math.SQRT2), clear: 15 };
    const r: SeatRequest = {
      from: 0, to: 100, length: 270,
      boxAt: (c, raised) => ({ x: -650 - (raised ? 150 : 0), y: c - 135, w: 150, h: 270 }),
    };
    const seat = seatOutside(r, dxf, [{ x: -650, y: 372, w: 150, h: 270 }]);
    expect(seat.kind).toBe('near');
    expect(seat.along).toBeCloseTo(-203.03, 2);
  });
});
