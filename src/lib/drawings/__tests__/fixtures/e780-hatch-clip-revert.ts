// EBATT-780 test helper: the GA plan's CLEARANCE hatches as projectRoomPlan emitted them before EBATT-780 (one
// unclipped rectangle per unit, footprint included), the extents grown by them, and the sheet re-placed. Applying it
// to a post-change view or set restores the pre-change bytes, which proves the hatch clip is the only delta. FROZEN
// copies of clearance-region.ts (frontRegion, openRuleRegion) and project-room-plan.ts's tag order at a07fc7218, and
// of sheet-layout.ts's drawableRect/placeViews with the scale list at a07fc7218 (unchanged since b2fac69c3: git diff --stat
// b2fac69c3 a07fc7218 over sheet-layout.ts and scale.ts is empty).
// Relative imports only. It calls the live frontBand, ventTriangleMm, dimensionOverhangMm, DIM_TICK_REACH_PT and
// fitToSheet (with a frozen scale list): a later spec that changes them reverts its own change first (newest-first).
// EBATT-806 re-pins: the margin comes from dimensionMarginsPtPre806, the pre-806 margin function frozen in
// e806-figure-size-revert.ts.
import { IEEE_484 } from '../../../spatial/constants';
import { frontBand } from '../../../spatial/enclosed-rules';
import { dimensionOverhangMm } from '../../dimension-layout';
import { dimensionMarginsPtPre806 } from './e806-figure-size-revert';
import { DIM_TICK_REACH_PT } from '../../dimension-terminators';
import { fitToSheet } from '../../scale';
import { ventTriangleMm } from '../../vent-symbol';
import type { PlanCabinet, RoomPlanInputs } from '../../project-room-plan';
import type { DrawingSheet, DrawingView, Hatch, Rect } from '../../sheet-model';

// clearance-region.ts at a07fc7218, :12-15.
const M_TO_MM = 1000;
const WORKING_SPACE_MM = IEEE_484.WORKING_SPACE * M_TO_MM;
const MAINTENANCE_MM = IEEE_484.MAINTENANCE_ACCESS * M_TO_MM;
// project-room-plan.ts at a07fc7218, :75, :82, :85.
const CLEARANCE_LAYER = 'CLEARANCE';
const HATCH_SPACING_MM = 50;
const ROLE_ORDER: Readonly<Record<PlanCabinet['role'], number>> = { charger: 0, battery: 1, equipment: 2 };

// clearance-region.ts at a07fc7218, :19-26, verbatim.
function frontRegion(input: RoomPlanInputs, cab: PlanCabinet, ef: NonNullable<PlanCabinet['enclosedFront']>): Rect {
  const band = frontBand({ length: input.roomLengthM, width: input.roomWidthM },
    { x: cab.xM, y: cab.yM, width: cab.widthM, depth: cab.depthM, height: 0 }, ef.facing === '+y' ? 'north' : 'east');
  const depth = ef.depthM * M_TO_MM;
  return ef.facing === '+y'
    ? { x: band.a0 * M_TO_MM, y: (cab.yM + cab.depthM) * M_TO_MM, w: (band.a1 - band.a0) * M_TO_MM, h: depth }
    : { x: (cab.xM + cab.widthM) * M_TO_MM, y: band.a0 * M_TO_MM, w: depth, h: (band.a1 - band.a0) * M_TO_MM };
}

// clearance-region.ts at a07fc7218, :30-38, verbatim (both branches).
function openRuleRegion(cab: PlanCabinet): Rect {
  const x = cab.xM * M_TO_MM - MAINTENANCE_MM;
  const y = cab.yM * M_TO_MM - MAINTENANCE_MM;
  const w = cab.widthM * M_TO_MM;
  const d = cab.depthM * M_TO_MM;
  return cab.front === '+x'
    ? { x, y, w: w + WORKING_SPACE_MM + MAINTENANCE_MM, h: d + MAINTENANCE_MM * 2 }
    : { x, y, w: w + MAINTENANCE_MM * 2, h: d + WORKING_SPACE_MM + MAINTENANCE_MM };
}

/** The pre-EBATT-780 hatches: one region per unit in tag order, mirrored north-up (project-room-plan.ts:147-167 and
 *  clearance-region.ts:19-43 at a07fc7218). */
export function revertE780Hatches(input: RoomPlanInputs): Hatch[] {
  const roomWidMm = input.roomWidthM * M_TO_MM;
  // tagCabinets' sort (project-room-plan.ts:100-106 at a07fc7218); the tags themselves are not needed here.
  const ordered = [...input.cabinets].sort(
    (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.rackId.localeCompare(b.rackId)
  );
  return ordered.map((cab) => {
    const r = cab.enclosedFront ? frontRegion(input, cab, cab.enclosedFront) : openRuleRegion(cab);
    const region: Rect = { ...r, y: roomWidMm - r.y - r.h };
    return { region, pattern: 'diagonal', spacingMm: HATCH_SPACING_MM, layer: CLEARANCE_LAYER };
  });
}

/** `view` with the pre-EBATT-780 hatches and extents: the room seed ∪ those regions ∪ every inlet/outlet triangle
 *  vertex (ventTriangleMm over view.symbols), the min/max of project-room-plan.ts:141-146, :163-166 and :225-230.
 *  Returns `{ ...view, extentsMm, hatches }` so key order is kept. A non-ga-plan view is returned unchanged. */
export function revertE780View(view: DrawingView, input: RoomPlanInputs): DrawingView {
  if (view.id !== 'ga-plan') return view;
  const hatches = revertE780Hatches(input);
  let minX = 0;
  let minY = 0;
  let maxX = input.roomLengthM * M_TO_MM;
  let maxY = input.roomWidthM * M_TO_MM;
  for (const { region } of hatches) {
    minX = Math.min(minX, region.x);
    minY = Math.min(minY, region.y);
    maxX = Math.max(maxX, region.x + region.w);
    maxY = Math.max(maxY, region.y + region.h);
  }
  // Only the vent-port symbols grow the bbox (project-room-plan.ts:219-230); the datum symbol does not.
  for (const s of view.symbols.filter((sym) => sym.kind === 'inlet' || sym.kind === 'outlet')) {
    for (const v of ventTriangleMm(s)) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
  }
  const extentsMm: Rect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  return { ...view, extentsMm, hatches };
}

/** STANDARD_SCALES at a07fc7218 (scale.ts:5). */
const E780_FROZEN_SCALES = [5, 10, 20, 25, 40, 50, 100] as const;

// sheet-layout.ts constants at a07fc7218 (= b2fac69c3, :14-44), the same float operations.
const MM_TO_PT = 72 / 25.4;
const A3_WIDTH_PT = 420 * MM_TO_PT;
const A3_HEIGHT_PT = 297 * MM_TO_PT;
const FRAME_INSET_PT = 10 * MM_TO_PT;
const GUTTER_PT = 5 * MM_TO_PT;
const VIEW_PAD_PT = 5 * MM_TO_PT;
const TITLE_STRIP_HEIGHT_PT = 190;
const SCHEDULE_COLUMN_LEFT_PT = A3_WIDTH_PT - FRAME_INSET_PT - 6 - 230;
const VIEW_FIT_RESERVE = 0;

/** sheet-composer.ts overflow note (unchanged by EBATT-780). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

interface FrozenDrawable { x: number; y: number; widthPt: number; heightPt: number }

/** drawableRect (sheet-layout.ts at a07fc7218, :62-71), verbatim. */
function frozenDrawableRect(scheduleColumn: boolean): FrozenDrawable {
  const inset = FRAME_INSET_PT + VIEW_PAD_PT;
  const right = scheduleColumn ? SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT : A3_WIDTH_PT - inset;
  return {
    x: inset,
    y: inset,
    widthPt: right - inset,
    heightPt: A3_HEIGHT_PT - FRAME_INSET_PT - TITLE_STRIP_HEIGHT_PT - VIEW_PAD_PT - inset,
  };
}

/** placeViews (sheet-layout.ts at a07fc7218, :82-109), verbatim but with the frozen scale list. Mutates the views. */
function frozenPlaceViews(views: DrawingView[], drawable: FrozenDrawable): { anyOverflow: boolean; denominators: number[] } {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPtPre806(v.dimLines);
    const over = dimensionOverhangMm(v);
    const tickPt = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
    const fit = fitToSheet(
      { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
      { widthPt: columnWidthPt - margin.leftPt, heightPt: drawable.heightPt - margin.bottomPt - tickPt },
      VIEW_FIT_RESERVE,
      E780_FROZEN_SCALES,
    );
    const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator);
    const sheetX = x + margin.leftPt;
    v.viewport = { sheetX, sheetY: drawable.y + tickPt + pt(over.topMm), widthPt: pt(v.extentsMm.w), heightPt: pt(v.extentsMm.h) };
    v.scaleDenominator = fit.scaleDenominator;
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = sheetX + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

/** A sheet with its ga-plan reverted (revertE780View on a structuredClone) and every view re-placed, the scale
 *  notation, scaleDenominator and overflow note recomputed: bf2373-plan-mirror-revert.ts:219-232 with the ga-plan view
 *  built by revertE780View instead of revertBf2373View. A sheet without a ga-plan is returned by reference. */
export function revertE780Sheet(sheet: DrawingSheet, room: RoomPlanInputs): DrawingSheet {
  if (!sheet.views.some((v) => v.id === 'ga-plan')) return sheet;
  const views = sheet.views.map((v) => (v.id === 'ga-plan' ? revertE780View(structuredClone(v), room) : structuredClone(v)));
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  const rows = (sheet.bom?.length ?? 0) + (sheet.electrical?.length ?? 0) + notes.length + sheet.revisions.length;
  const scheduled = views.length > 0 && rows > 0;
  let placed = frozenPlaceViews(views, frozenDrawableRect(scheduled));
  if (views.length > 0 && !scheduled && placed.anyOverflow) placed = frozenPlaceViews(views, frozenDrawableRect(true));
  const { anyOverflow, denominators } = placed;
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = denominators.length === 0 ? 'NTS' : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  return { ...sheet, scaleDenominator: denominators[0] ?? 0, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** revertE780Sheet on every FLOOR sheet (the only group with a ga-plan); the set's own type is kept, so the older
 *  revert fixtures can wrap it. Elevation and floor3d groups are returned by reference. */
export function revertE780Set<T extends { floor: DrawingSheet[] }>(set: T, room: RoomPlanInputs): T {
  return { ...set, floor: set.floor.map((s) => revertE780Sheet(s, room)) };
}
