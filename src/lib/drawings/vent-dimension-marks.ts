// vent-dimension-marks.ts — EBATT-818 (L(b))
// The GA plan's inlet-to-outlet separation mark. Pure: no React, no I/O, no Date.now()/Math.random().
// Points arrive in model mm (project-room-plan's portPoint), so the distance and the figure are already mm.
// This is a separation dimension, never a safety distance (L(c) is parked).
import { ventDimensionPairs } from '@/lib/ventilation/vent-port-labels';
import { WALL_INWARD_NORMAL } from './vent-symbol';
import type { PlanVentPort } from './project-room-plan';
import type { Label, Point2, Polyline } from './sheet-model';

/** The dimension line's inset from a shared wall (mm), so it lies inside the room clear of the symbols. */
export const DIMENSION_INSET_MM = 300;

export interface VentDimensionMarks {
  polylines: Polyline[];
  labels: Label[];
}

/** One mark per inlet: its nearest outlet by plan distance. `points[i]` is `ports[i]`'s wall point (mm);
 *  the pair is inset 300 mm into the room when both ports share a wall (WALL_INWARD_NORMAL), and joins
 *  them directly across the room otherwise. `layer` is the caller's VENT layer. The pair indices are
 *  indices into `ports` (entries is built with ports.map), which is what the caller relies on. */
export function ventDimensionMarks(
  ports: readonly PlanVentPort[],
  points: readonly Point2[],
  layer: string,
): VentDimensionMarks {
  const entries = ports.map((p, i) => ({ type: p.type, wall: p.wall, point: points[i] }));
  const marks: VentDimensionMarks = { polylines: [], labels: [] };
  for (const { inletIndex, outletIndex, distance } of ventDimensionPairs(entries, (e) => e.point)) {
    const a = entries[inletIndex];
    const b = entries[outletIndex];
    const n = a.wall === b.wall ? WALL_INWARD_NORMAL[a.wall] : { x: 0, y: 0 };
    const from = { x: a.point.x + n.x * DIMENSION_INSET_MM, y: a.point.y + n.y * DIMENSION_INSET_MM };
    const to = { x: b.point.x + n.x * DIMENSION_INSET_MM, y: b.point.y + n.y * DIMENSION_INSET_MM };
    marks.polylines.push({ points: [from, to], style: { weight: 'thin', dash: 'dashed' }, layer });
    marks.labels.push({
      at: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
      text: `${Math.round(distance)}mm`,
      anchor: 'middle',
      layer,
    });
  }
  return marks;
}
