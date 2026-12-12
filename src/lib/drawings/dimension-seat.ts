// dimension-seat.ts — EBATT-760 (DL-4, owner ruling OD-3)
// Where a dimension figure sits when its span is too short for it. Both outputs call seatFigures in their own
// units: the PDF in sheet points at the 5 pt figure, the DXF in model mm at the 150 mm figure. A figure that fits
// between its ticks stays centred; one that does not goes past its far (`to`) extension line on the same tier, else
// past its near (`from`) one, else one figure height further from its line at the far seat. Pure: no @react-pdf
// import, no clock, no random; relative imports only (the §8.A probes import it under tsx).
import type { Segment } from './dimension-terminators';

/** An axis-aligned box in the caller's units; (x, y) is the minimum corner. */
export interface SeatBox { x: number; y: number; w: number; h: number }

/** OD-3's seats, in the order they are tried. */
export type SeatKind = 'inside' | 'far' | 'near' | 'raised';

/** Where one figure sits: its centre along the dimension's own axis, and which seat that is. */
export interface Seat { kind: SeatKind; along: number }

/** One figure to seat. `from`/`to` are the dimension line's ends on its own axis, in output units. */
export interface SeatRequest {
  from: number;
  to: number;
  /** Figure extent along the axis. */
  length: number;
  /** The figure's box centred at `along`; `raised` moves it one figure height further from its line. */
  boxAt: (along: number, raised: boolean) => SeatBox;
}

/** Output sizes: a tick's reach along the axis past its end point, and the clear gap kept beyond it. */
export interface SeatSizes { reach: number; clear: number }

/** Open overlap: boxes that share only an edge do not meet (df1-paper-acceptance `overlaps`). */
export function boxesMeet(a: SeatBox, b: SeatBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** A stroke's bounding box: zero width or height for an axis-aligned stroke. */
export function segmentBox(s: Segment): SeatBox {
  const x = Math.min(s.a.x, s.b.x);
  const y = Math.min(s.a.y, s.b.y);
  return { x, y, w: Math.max(s.a.x, s.b.x) - x, h: Math.max(s.a.y, s.b.y) - y };
}

/** True when the figure fits between its two ticks with `clear` to spare beyond each tick's reach. */
export function fitsInside(r: Pick<SeatRequest, 'from' | 'to' | 'length'>, k: SeatSizes): boolean {
  return r.length + 2 * (k.reach + k.clear) <= Math.abs(r.to - r.from);
}

/** OD-3 for a figure that does not fit: far, else near, else raised at the far seat (returned even when taken). */
export function seatOutside(r: SeatRequest, k: SeatSizes, taken: readonly SeatBox[]): Seat {
  const dir = r.to >= r.from ? 1 : -1;
  const off = k.reach + k.clear + r.length / 2;
  const far = r.to + dir * off;
  const near = r.from - dir * off;
  const free = (along: number): boolean => !taken.some((t) => boxesMeet(r.boxAt(along, false), t));
  if (free(far)) return { kind: 'far', along: far };
  if (free(near)) return { kind: 'near', along: near };
  return { kind: 'raised', along: far };
}

/** Seats every figure of one view. Figures that fit are fixed first and block the rest; the others are seated in
 *  input order, each blocking those after it. `obstacles`: the view's ticks, extension lines and dimension lines. */
export function seatFigures(reqs: readonly SeatRequest[], k: SeatSizes, obstacles: readonly SeatBox[]): Seat[] {
  const mid = (r: SeatRequest): number => (r.from + r.to) / 2;
  const fits = reqs.map((r) => fitsInside(r, k));
  const taken: SeatBox[] = [...obstacles, ...reqs.filter((_, i) => fits[i]).map((r) => r.boxAt(mid(r), false))];
  return reqs.map((r, i): Seat => {
    if (fits[i]) return { kind: 'inside', along: mid(r) };
    const seat = seatOutside(r, k, taken);
    taken.push(r.boxAt(seat.along, seat.kind === 'raised'));
    return seat;
  });
}
