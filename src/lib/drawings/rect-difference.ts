// rect-difference.ts — EBATT-780 (PRD S4-2, OD-4)
// Pure axis-aligned rectangle arithmetic for the GA plan's clearance hatches: clip a rectangle to the room and take
// footprints out of it, keeping the rectangles that remain. Frame-agnostic, in mm. No Date.now() / Math.random().
import type { Rect } from './sheet-model';

/** A remainder thinner than this (mm) is floating-point residue of a shared edge, not floor; it is dropped. */
export const RECT_EPSILON_MM = 1e-6;

/** The overlap of `a` and `b`, or null when it is thinner than RECT_EPSILON_MM on either axis: rectangles that only
 *  touch along an edge do not overlap. */
export function intersectRect(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 - x0 > RECT_EPSILON_MM && y1 - y0 > RECT_EPSILON_MM ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** `a` clipped to `bounds`: `a` itself (the same object, so its bytes cannot move) when it lies inside, null when
 *  nothing is left. */
export function clipRect(a: Rect, bounds: Rect): Rect | null {
  const inside = a.x >= bounds.x && a.y >= bounds.y
    && a.x + a.w <= bounds.x + bounds.w && a.y + a.h <= bounds.y + bounds.h;
  return inside ? a : intersectRect(a, bounds);
}

/** `a` less `hole`: `[a]` (the same object) when they do not overlap; otherwise up to four disjoint rectangles, in
 *  this order: the full-width band below the overlap, the full-width band above it, then the parts left and right
 *  of it within its band. Pieces thinner than RECT_EPSILON_MM are dropped. */
export function subtractRect(a: Rect, hole: Rect): Rect[] {
  const o = intersectRect(a, hole);
  if (!o) return [a];
  const pieces: Rect[] = [
    { x: a.x, y: a.y, w: a.w, h: o.y - a.y },
    { x: a.x, y: o.y + o.h, w: a.w, h: a.y + a.h - (o.y + o.h) },
    { x: a.x, y: o.y, w: o.x - a.x, h: o.h },
    { x: o.x + o.w, y: o.y, w: a.x + a.w - (o.x + o.w), h: o.h },
  ];
  return pieces.filter((p) => p.w > RECT_EPSILON_MM && p.h > RECT_EPSILON_MM);
}

/** Every piece less every hole, the holes taken in order; pieces keep their order. */
export function subtractAll(pieces: Rect[], holes: Rect[]): Rect[] {
  return holes.reduce<Rect[]>((left, hole) => left.flatMap((p) => subtractRect(p, hole)), pieces);
}
