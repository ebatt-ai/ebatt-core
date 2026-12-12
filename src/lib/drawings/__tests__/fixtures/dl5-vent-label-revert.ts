// dl5-vent-label-revert.ts — EBATT-761 (DL-5) revert proof
// Puts every vent label back at placeVentLabel's point and drops the VENT leaders, the only two things EBATT-761
// changes in a composed set; sheet-composer.test.ts T3i recovers PRE_EBATT_761_COMPOSE_SHA256 with it.
import { placeVentLabel } from '../../plan-labels';
import type { PlanVentPort } from '../../project-room-plan';
import type { ComposedDrawingSet } from '../../sheet-composer';
import type { DrawingView, Label } from '../../sheet-model';
import { WALL_INWARD_NORMAL } from '../../vent-symbol';

const WALLS = Object.keys(WALL_INWARD_NORMAL) as PlanVentPort['wall'][];

/** One view reverted; a view without a ROOM rect or vents comes back unchanged. */
export function revertDl5View(view: DrawingView): DrawingView {
  const room = view.rects.find((r) => r.layer === 'ROOM');
  const vents = view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
  if (!room || vents.length === 0) return view;
  const size = { lengthMm: room.w, widthMm: room.h };
  const labels = view.labels.map((l): Label => {
    const n = /^V(\d+) /.exec(l.text);
    const s = n ? vents[Number(n[1]) - 1] : undefined;
    const wall = WALLS.find((w) => WALL_INWARD_NORMAL[w].x === s?.inwardNormal?.x && WALL_INWARD_NORMAL[w].y === s?.inwardNormal?.y);
    if (!s || !wall) return l;
    const p = placeVentLabel(wall, s.at, l.text, size);
    return { at: p.at, text: l.text, anchor: p.anchor, layer: l.layer };
  });
  return { ...view, labels, polylines: view.polylines.filter((p) => p.layer !== 'VENT') };
}

/** Every floor sheet's views reverted (S-01 is the only one with vents). */
export function revertDl5Set<T extends ComposedDrawingSet>(set: T): T {
  return { ...set, floor: set.floor.map((sh) => ({ ...sh, views: sh.views.map(revertDl5View) })) };
}
