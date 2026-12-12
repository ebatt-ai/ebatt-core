// plan-labels.ts — EBATT-749 (DF-2)
// Pure label placement for the GA room plan (model mm, y-up, datum at the front-left corner).
// Each vent label sits inside the room, clear of its symbol and of every wall, anchored per wall;
// the DOOR label sits inside the door swing. The box constants are an envelope for BOTH outputs:
// renderers have the fonts, this module must not (no @react-pdf import in src/lib/drawings/).
// Integer-mm constants and no Date.now()/Math.random(), so the composed hash stays deterministic.
import type { PlanVentPort } from './project-room-plan';
import type { Label, Point2, Rect } from './sheet-model';

/** Label text height (mm): the larger of the DXF TEXT height (200 mm, dxf-serializer.ts) and the
 *  PDF's 6 pt label at the coarsest standard scale 1:100 (6 × 25.4/72 × 100 = 211.7 mm), rounded up. */
export const LABEL_TEXT_HEIGHT_MM = 212;
/** Allowance below the baseline (mm), about a quarter of the text height. */
export const LABEL_DESCENT_MM = 52;
/** Advance per character (mm): 0.6 × the text height, above Helvetica's ~0.48 em mean for label text. */
export const LABEL_CHAR_WIDTH_MM = 128;
/** Half-side of the square that holds a vent symbol: its circumradius (VENT_TRIANGLE_RADIUS_MM). */
export const VENT_SYMBOL_HALF_MM = 150;
/** Clear gap (mm) between a vent label box and its symbol box, and between a label box and a wall. */
export const LABEL_GAP_MM = 100;

/** Distance (mm) from a wall to the near edge of its vent label's box. */
const WALL_CLEAR_MM = VENT_SYMBOL_HALF_MM + LABEL_GAP_MM;
/** Baseline offset (mm) that centres a label box vertically on a point. */
const MID_BASELINE_MM = (LABEL_TEXT_HEIGHT_MM - LABEL_DESCENT_MM) / 2;

export interface RoomSizeMm {
  lengthMm: number;
  widthMm: number;
}

export interface LabelPlacement {
  at: Point2;
  anchor: NonNullable<Label['anchor']>;
}

/** The text box (mm) assumed for a label: anchor-dependent x, descent below to height above the baseline. */
export function labelBoxMm(label: Pick<Label, 'at' | 'text' | 'anchor'>): Rect {
  const w = label.text.length * LABEL_CHAR_WIDTH_MM;
  const anchor = label.anchor ?? 'start';
  const x = anchor === 'start' ? label.at.x : anchor === 'end' ? label.at.x - w : label.at.x - w / 2;
  return { x, y: label.at.y - LABEL_DESCENT_MM, w, h: LABEL_DESCENT_MM + LABEL_TEXT_HEIGHT_MM };
}

/** The square (mm) that holds a vent symbol drawn at `at`, in any orientation. */
export function ventSymbolBoxMm(at: Point2): Rect {
  const side = VENT_SYMBOL_HALF_MM * 2;
  return { x: at.x - VENT_SYMBOL_HALF_MM, y: at.y - VENT_SYMBOL_HALF_MM, w: side, h: side };
}

/** `v` clamped into [lo, hi]; the midpoint when the range is empty (a label wider than the room). */
function clampOrCentre(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi);
}

/**
 * Where a vent label goes: inside the room, WALL_CLEAR_MM off its own wall, so its box clears the
 * symbol box by LABEL_GAP_MM; along the wall it follows the port, clamped LABEL_GAP_MM inside the
 * side walls. North/south labels are centred on the port; an east label ends near the wall, a west
 * label starts near it.
 */
export function placeVentLabel(wall: PlanVentPort['wall'], at: Point2, text: string, room: RoomSizeMm): LabelPlacement {
  if (wall === 'north' || wall === 'south') {
    const half = (text.length * LABEL_CHAR_WIDTH_MM) / 2;
    const x = clampOrCentre(at.x, LABEL_GAP_MM + half, room.lengthMm - LABEL_GAP_MM - half);
    const y = wall === 'south' ? WALL_CLEAR_MM + LABEL_DESCENT_MM : room.widthMm - WALL_CLEAR_MM - LABEL_TEXT_HEIGHT_MM;
    return { at: { x, y }, anchor: 'middle' };
  }
  const y = clampOrCentre(at.y - MID_BASELINE_MM, LABEL_GAP_MM + LABEL_DESCENT_MM, room.widthMm - LABEL_GAP_MM - LABEL_TEXT_HEIGHT_MM);
  return wall === 'west'
    ? { at: { x: WALL_CLEAR_MM, y }, anchor: 'start' }
    : { at: { x: room.lengthMm - WALL_CLEAR_MM, y }, anchor: 'end' };
}

/** DOOR label point: inside the swing (quarter disc of radius doorWidthMm about the hinge at the
 *  datum), above the wall, so out of the tier-1 dimension band below y = 0. Anchor 'middle'. */
export function doorLabelAt(doorWidthMm: number): Point2 {
  return { x: doorWidthMm / 2, y: doorWidthMm / 4 };
}
