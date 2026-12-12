// vent-symbol.ts — EBATT-750 (DF-3, owner ruling OD-A)
// One definition of the vent-port triangle for both outputs: the DXF serializer emits these
// vertices in model mm, the PDF renderer maps the same vertices through makeViewTransform.
// Apex INTO the room for an inlet, OUT of it for an outlet. Pure: no @react-pdf import, no
// Date.now()/Math.random(), so the composed output and the DXF stay byte-deterministic.
import type { PlanVentPort } from './project-room-plan';
import type { DrawingSymbol, Point2 } from './sheet-model';

/** Vent-port triangle circumradius (mm); the circumcentre is the port's wall point. */
export const VENT_TRIANGLE_RADIUS_MM = 150;

/** Inward unit normal per wall (model mm, y-up, datum at the south-west corner; portPoint). */
export const WALL_INWARD_NORMAL: Readonly<Record<PlanVentPort['wall'], Point2>> = {
  south: { x: 0, y: 1 },
  north: { x: 0, y: -1 },
  west: { x: 1, y: 0 },
  east: { x: -1, y: 0 },
};

/** Half the triangle's base (mm): circumradius × √3 / 2. */
const HALF_BASE_MM = (VENT_TRIANGLE_RADIUS_MM * Math.sqrt(3)) / 2;

/** Apex direction (unit): the inward normal for an inlet, its negation for an outlet.
 *  A symbol without a normal is drawn as if on the south wall. */
export function ventApexDirection(s: Pick<DrawingSymbol, 'kind' | 'inwardNormal'>): Point2 {
  const n = s.inwardNormal ?? WALL_INWARD_NORMAL.south;
  return s.kind === 'outlet' ? { x: -n.x, y: -n.y } : { x: n.x, y: n.y };
}

/** Triangle vertices (model mm): apex, then the two base corners. With no normal, an inlet
 *  gives the pre-EBATT-750 DXF triangle exactly: (x, y+r), (x−h, y−r/2), (x+h, y−r/2). */
export function ventTriangleMm(s: Pick<DrawingSymbol, 'at' | 'kind' | 'inwardNormal'>): [Point2, Point2, Point2] {
  const d = ventApexDirection(s);
  const p: Point2 = { x: -d.y, y: d.x }; // d rotated +90°
  const r = VENT_TRIANGLE_RADIUS_MM;
  const bx = s.at.x - (r / 2) * d.x;
  const by = s.at.y - (r / 2) * d.y;
  return [
    { x: s.at.x + r * d.x, y: s.at.y + r * d.y },
    { x: bx + HALF_BASE_MM * p.x, y: by + HALF_BASE_MM * p.y },
    { x: bx - HALF_BASE_MM * p.x, y: by - HALF_BASE_MM * p.y },
  ];
}
