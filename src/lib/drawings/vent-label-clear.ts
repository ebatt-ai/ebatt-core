// vent-label-clear.ts — EBATT-761 (DL-5)
// Moves a vent label clear of equipment footprints, equipment tags, other labels and vent symbols, keeping
// LABEL_GAP_MM from each, and returns a leader when the label ends more than one symbol width from its vent.
// The search runs in a wall frame (u along the label's wall, v the depth into the room from it), so one search
// serves all four walls. Pure: no @react-pdf import, no Date.now()/Math.random(); the candidates have a total
// order, so the composed hash stays deterministic. Relative imports only: the EBATT-761 probe loads it under tsx.
import {
  LABEL_CHAR_WIDTH_MM,
  LABEL_DESCENT_MM,
  LABEL_GAP_MM,
  labelBoxMm,
  placeVentLabel,
  VENT_SYMBOL_HALF_MM,
  ventSymbolBoxMm,
  type LabelPlacement,
  type RoomSizeMm,
} from './plan-labels';
import type { PlanVentPort } from './project-room-plan';
import type { DrawingSymbol, Label, Point2, Rect } from './sheet-model';
import { WALL_INWARD_NORMAL } from './vent-symbol';

type Wall = PlanVentPort['wall'];

/** A box in a wall's frame: u along the wall, v the depth into the room from it (mm). */
interface FrameBox {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/** A label whose box ends further than this from its vent point gets a leader: one symbol width (PRD DL-5). */
export const LEADER_MIN_GAP_MM = 2 * VENT_SYMBOL_HALF_MM;

/** A leader lands within this of the label's anchored end, where the DXF's 200 mm text and the PDF's 6 pt text both
 *  start printing: one envelope character (operator amendment A1). */
export const LABEL_LANDING_MM = LABEL_CHAR_WIDTH_MM;

export interface VentLabelPlacement extends LabelPlacement {
  /** From the symbol's inner edge to the label box's anchored LABEL_LANDING_MM; null within LEADER_MIN_GAP_MM. */
  leader: [Point2, Point2] | null;
}

/** What a vent label must clear: equipment footprints, every label placed so far (tags, DOOR, earlier vent
 *  labels) and every vent symbol drawn so far. */
export function ventLabelObstacles(equipment: Rect[], labels: Label[], symbols: DrawingSymbol[]): Rect[] {
  const vents = symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
  return [...equipment, ...labels.map((l) => labelBoxMm(l)), ...vents.map((s) => ventSymbolBoxMm(s.at))];
}

/** `r` (model mm) in `wall`'s frame. */
function toFrame(r: Rect, wall: Wall, room: RoomSizeMm): FrameBox {
  switch (wall) {
    case 'south':
      return { u0: r.x, u1: r.x + r.w, v0: r.y, v1: r.y + r.h };
    case 'north':
      return { u0: r.x, u1: r.x + r.w, v0: room.widthMm - r.y - r.h, v1: room.widthMm - r.y };
    case 'west':
      return { u0: r.y, u1: r.y + r.h, v0: r.x, v1: r.x + r.w };
    case 'east':
      return { u0: r.y, u1: r.y + r.h, v0: room.lengthMm - r.x - r.w, v1: room.lengthMm - r.x };
  }
}

/** The inverse of toFrame. */
function fromFrame(f: FrameBox, wall: Wall, room: RoomSizeMm): Rect {
  const du = f.u1 - f.u0;
  const dv = f.v1 - f.v0;
  switch (wall) {
    case 'south':
      return { x: f.u0, y: f.v0, w: du, h: dv };
    case 'north':
      return { x: f.u0, y: room.widthMm - f.v1, w: du, h: dv };
    case 'west':
      return { x: f.v0, y: f.u0, w: dv, h: du };
    case 'east':
      return { x: room.lengthMm - f.v1, y: f.u0, w: dv, h: du };
  }
}

/** `r` grown by LABEL_GAP_MM on every side. */
const grow = (r: Rect): Rect =>
  ({ x: r.x - LABEL_GAP_MM, y: r.y - LABEL_GAP_MM, w: r.w + 2 * LABEL_GAP_MM, h: r.h + 2 * LABEL_GAP_MM });
/** Open-interior overlap: boxes that only touch are clear. */
const overlaps = (a: FrameBox, b: FrameBox): boolean => a.u0 < b.u1 && b.u0 < a.u1 && a.v0 < b.v1 && b.v0 < a.v1;

/**
 * The first clear box the size of `today`. Depths: today's, then each obstacle's far edge, shallowest first. At each
 * depth: today's u, then each position just past an obstacle on either side, nearest today's first, the lower u on
 * a tie. Every candidate but today's keeps LABEL_GAP_MM inside the walls. Null when none is clear.
 */
function firstClear(today: FrameBox, obs: FrameBox[], spanU: number, spanV: number): FrameBox | null {
  const su = today.u1 - today.u0;
  const sv = today.v1 - today.v0;
  const deeper = obs.map((o) => o.v1).filter((v) => v > today.v0 && v + sv <= spanV - LABEL_GAP_MM);
  const depths = [...new Set([today.v0, ...deeper])].sort((a, b) => a - b);
  const slid = obs.flatMap((o) => [o.u1, o.u0 - su]).filter((u) => u >= LABEL_GAP_MM && u + su <= spanU - LABEL_GAP_MM);
  const alongs = [...new Set([today.u0, ...slid])]
    .sort((a, b) => Math.abs(a - today.u0) - Math.abs(b - today.u0) || a - b);
  for (const v0 of depths) {
    for (const u0 of alongs) {
      const box: FrameBox = { u0, u1: u0 + su, v0, v1: v0 + sv };
      if (!obs.some((o) => overlaps(box, o))) return box;
    }
  }
  return null;
}

/** The label point of `box` at `anchor`: the inverse of labelBoxMm. */
function anchorPoint(box: Rect, anchor: LabelPlacement['anchor']): Point2 {
  const x = anchor === 'start' ? box.x : anchor === 'end' ? box.x + box.w : box.x + box.w / 2;
  return { x, y: box.y + LABEL_DESCENT_MM };
}

/** The leader from the symbol's inner edge (VENT_SYMBOL_HALF_MM along the wall's inward normal) to `box`, landing in
 *  its first (`start`) or last (`end`) LABEL_LANDING_MM so both outputs print text over the end; null when the box is
 *  within LEADER_MIN_GAP_MM of the vent point `at`. */
function leaderOf(wall: Wall, at: Point2, box: Rect, anchor: LabelPlacement['anchor']): [Point2, Point2] | null {
  const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
  const nearX = clamp(at.x, box.x, box.x + box.w);
  const nearY = clamp(at.y, box.y, box.y + box.h);
  if (Math.hypot(nearX - at.x, nearY - at.y) <= LEADER_MIN_GAP_MM) return null;
  const n = WALL_INWARD_NORMAL[wall];
  const start = { x: at.x + n.x * VENT_SYMBOL_HALF_MM, y: at.y + n.y * VENT_SYMBOL_HALF_MM };
  const lo = anchor === 'end' ? box.x + box.w - LABEL_LANDING_MM : box.x;
  const hi = anchor === 'start' ? box.x + LABEL_LANDING_MM : box.x + box.w;
  return [start, { x: clamp(start.x, lo, hi), y: clamp(start.y, box.y, box.y + box.h) }];
}

/** A displaced north/south label anchors on the side nearer its vent (A1); west/east keep the wall side. */
function displacedAnchor(wall: Wall, at: Point2, box: Rect, today: LabelPlacement['anchor']): LabelPlacement['anchor'] {
  if (wall !== 'north' && wall !== 'south') return today;
  return at.x <= box.x + box.w / 2 ? 'start' : 'end';
}

/**
 * Where a vent label goes (EBATT-761, DL-5): placeVentLabel's placement, unchanged, when its box keeps LABEL_GAP_MM
 * from every obstacle; else the first clear candidate (firstClear) with a leader when it ends more than
 * LEADER_MIN_GAP_MM from its vent; else placeVentLabel's placement without a leader. A displaced label keeps its box and
 * takes displacedAnchor's anchor.
 */
export function clearVentLabel(
  wall: Wall, at: Point2, text: string, room: RoomSizeMm, obstacles: Rect[],
): VentLabelPlacement {
  const today = placeVentLabel(wall, at, text, room);
  const todayBox = toFrame(labelBoxMm({ ...today, text }), wall, room);
  const alongX = wall === 'north' || wall === 'south';
  const obs = obstacles.map((o) => toFrame(grow(o), wall, room));
  const found = firstClear(todayBox, obs, alongX ? room.lengthMm : room.widthMm, alongX ? room.widthMm : room.lengthMm);
  if (!found || (found.u0 === todayBox.u0 && found.v0 === todayBox.v0)) return { ...today, leader: null };
  const box = fromFrame(found, wall, room);
  const anchor = displacedAnchor(wall, at, box, today.anchor);
  return { at: anchorPoint(box, anchor), anchor, leader: leaderOf(wall, at, box, anchor) };
}
