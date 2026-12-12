// EBATT-800 test helper: the ga-plan's invented 900 mm corner door and its DOOR label as projectRoomPlan emitted them
// before EBATT-800 (project-room-plan.ts:203-219 and plan-labels.ts:76-79 at aff6e70bf). Applying it to a post-change
// view or set restores the pre-change bytes, which proves the invented door is the only delta. It imports nothing
// from project-room-plan.ts or plan-labels.ts, so later edits there cannot follow it here. Relative imports only.
import type { DrawingSheet, DrawingView, Label, Point2, Polyline } from '../../sheet-model';

const GA_PLAN_VIEW_ID = 'ga-plan';
const ROOM_LAYER = 'ROOM';

/** The invented door polyline: a min(900 mm, room length) dashed quarter swing hinged at the datum corner. */
function inventedDoorPolyline(roomLengthMm: number): Polyline {
  const w = Math.min(900, roomLengthMm);
  const points: Point2[] = [
    { x: 0, y: 0 }, { x: w, y: 0 },
    { x: w * 0.92, y: w * 0.38 }, { x: w * 0.71, y: w * 0.71 }, { x: w * 0.38, y: w * 0.92 },
    { x: 0, y: w },
  ];
  return { points, style: { weight: 'thin', dash: 'dashed' }, layer: ROOM_LAYER };
}

/** The invented DOOR label at (w/2, w/4), anchor middle, layer ROOM (plan-labels.ts doorLabelAt at aff6e70bf). */
function inventedDoorLabel(roomLengthMm: number): Label {
  const w = Math.min(900, roomLengthMm);
  return { at: { x: w / 2, y: w / 4 }, text: 'DOOR', anchor: 'middle', layer: ROOM_LAYER };
}

/** `view` with the invented door: the polyline first (it was pushed before the VENT leaders) and the label before
 *  the first VENT label (it was pushed after the cabinet tags and before the ports); appended when there is none.
 *  A non-ga-plan view is returned unchanged. */
export function revertE800View(view: DrawingView, room: { roomLengthM: number }): DrawingView {
  if (view.id !== GA_PLAN_VIEW_ID) return view;
  const roomLengthMm = room.roomLengthM * 1000;
  const at = view.labels.findIndex((l) => l.layer === 'VENT');
  const labels = [...view.labels];
  labels.splice(at < 0 ? labels.length : at, 0, inventedDoorLabel(roomLengthMm));
  return { ...view, polylines: [inventedDoorPolyline(roomLengthMm), ...view.polylines], labels };
}

/** revertE800View on a sheet's ga-plan. The door moved neither extents nor scale, so nothing is re-placed. */
export function revertE800Sheet(sheet: DrawingSheet, room: { roomLengthM: number }): DrawingSheet {
  return { ...sheet, views: sheet.views.map((v) => (v.id === GA_PLAN_VIEW_ID ? revertE800View(v, room) : v)) };
}

/** revertE800Sheet on every FLOOR sheet; the set's own type is kept, so the older revert fixtures can wrap it. */
export function revertE800Set<T extends { floor: DrawingSheet[] }>(set: T, room: { roomLengthM: number }): T {
  return { ...set, floor: set.floor.map((s) => revertE800Sheet(s, room)) };
}
