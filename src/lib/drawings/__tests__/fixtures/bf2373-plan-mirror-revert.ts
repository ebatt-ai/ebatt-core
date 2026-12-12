// EBATT-BUGFIX-2373 test helper: S-01's ga-plan view rebuilt WITHOUT the north-up mirror and the sheet re-placed.
// Applying it to a post-change set must restore the pre-change bytes; that proves the mirror is the only delta. A
// FROZEN copy of project-room-plan.ts's projectRoomPlan view (no schedule; the fix does not touch it) and of
// sheet-layout.ts's drawableRect/placeViews with the post-EBATT-BUGFIX-2370 scale list, all at b2fac69c3. It never
// imports project-room-plan.ts's projectRoomPlan or sheet-layout.ts, so later edits there cannot follow it here.
// Relative imports only. It still calls the live dimensioning, plan-labels, vent-label-clear and vent-symbol: a
// later spec that changes them reverts its own change first (newest-first).
// EBATT-806 re-pins: the pre-806 margin function is frozen in e806-figure-size-revert.ts.
import { IEEE_484 } from '../../../spatial/constants';
import { frontBand } from '../../../spatial/enclosed-rules';
import { buildDimensionChains, type DimAxisSpec } from '../../dimensioning';
import { dimensionOverhangMm } from '../../dimension-layout';
import { dimensionMarginsPtPre806 } from './e806-figure-size-revert';
import { DIM_TICK_REACH_PT } from '../../dimension-terminators';
import { doorLabelAt } from '../../plan-labels';
import { fitToSheet } from '../../scale';
import { clearVentLabel, ventLabelObstacles } from '../../vent-label-clear';
import { ventTriangleMm, WALL_INWARD_NORMAL } from '../../vent-symbol';
import type { PlanCabinet, PlanVentPort, RoomPlanInputs } from '../../project-room-plan';
import type {
  DimLine, DrawingSheet, DrawingSymbol, DrawingView, Hatch, Label, Point2, Polyline, Rect,
} from '../../sheet-model';

/** ROOM_PLAN_LAYERS (project-room-plan.ts:59-65 at b2fac69c3), copied so the module under change is not imported. */
const LAYERS = { room: 'ROOM', equipment: 'EQUIPMENT', clearance: 'CLEARANCE', dim: 'DIM', vent: 'VENT' } as const;

// project-room-plan.ts at b2fac69c3, :68-96.
const M_TO_MM = 1000;
const WORKING_SPACE_MM = IEEE_484.WORKING_SPACE * M_TO_MM;
const MAINTENANCE_MM = IEEE_484.MAINTENANCE_ACCESS * M_TO_MM;
const HATCH_SPACING_MM = 50;
const ROLE_ORDER: Readonly<Record<PlanCabinet['role'], number>> = { charger: 0, battery: 1, equipment: 2 };
const ROLE_TAG: Readonly<Record<PlanCabinet['role'], string>> = { charger: 'CH', battery: 'C', equipment: 'EQ' };

interface TaggedCabinet extends PlanCabinet {
  tag: string;
}

function tagCabinets(cabinets: PlanCabinet[]): TaggedCabinet[] {
  const ordered = [...cabinets].sort(
    (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.rackId.localeCompare(b.rackId)
  );
  const counts: Record<PlanCabinet['role'], number> = { charger: 0, battery: 0, equipment: 0 };
  return ordered.map((cab) => ({ ...cab, tag: `${ROLE_TAG[cab.role]}${++counts[cab.role]}` }));
}

// project-room-plan.ts at b2fac69c3, :98-121, verbatim.
function portPoint(port: PlanVentPort, roomLenMm: number, roomWidMm: number): Point2 {
  const off = port.offsetM * M_TO_MM;
  switch (port.wall) {
    case 'south':
      return { x: off, y: 0 };
    case 'north':
      return { x: off, y: roomWidMm };
    case 'west':
      return { x: 0, y: off };
    case 'east':
      return { x: roomLenMm, y: off };
  }
}

function frontRegion(input: RoomPlanInputs, cab: PlanCabinet, ef: NonNullable<PlanCabinet['enclosedFront']>): Rect {
  const band = frontBand({ length: input.roomLengthM, width: input.roomWidthM },
    { x: cab.xM, y: cab.yM, width: cab.widthM, depth: cab.depthM, height: 0 }, ef.facing === '+y' ? 'north' : 'east');
  const depth = ef.depthM * M_TO_MM;
  return ef.facing === '+y'
    ? { x: band.a0 * M_TO_MM, y: (cab.yM + cab.depthM) * M_TO_MM, w: (band.a1 - band.a0) * M_TO_MM, h: depth }
    : { x: (cab.xM + cab.widthM) * M_TO_MM, y: band.a0 * M_TO_MM, w: depth, h: (band.a1 - band.a0) * M_TO_MM };
}

function uniqSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/** The ga-plan view as projectRoomPlan built it at b2fac69c3 (:127-252): cabinets drawn straight from input yM. */
export function revertBf2373View(input: RoomPlanInputs): DrawingView {
  const roomLenMm = input.roomLengthM * M_TO_MM;
  const roomWidMm = input.roomWidthM * M_TO_MM;
  const rects: Rect[] = [{ x: 0, y: 0, w: roomLenMm, h: roomWidMm, layer: LAYERS.room }];
  const hatches: Hatch[] = [];
  const labels: Label[] = [];
  const symbols: DrawingSymbol[] = [];
  const polylines: Polyline[] = [];
  symbols.push({ at: { x: 0, y: 0 }, kind: 'datum', layer: LAYERS.room });
  const tagged = tagCabinets(input.cabinets);
  let minX = 0;
  let minY = 0;
  let maxX = roomLenMm;
  let maxY = roomWidMm;

  for (const cab of tagged) {
    const x = cab.xM * M_TO_MM;
    const y = cab.yM * M_TO_MM;
    const w = cab.widthM * M_TO_MM;
    const d = cab.depthM * M_TO_MM;
    rects.push({ x, y, w, h: d, layer: LAYERS.equipment });
    labels.push({ at: { x: x + w / 2, y: y + d / 2 }, text: cab.tag, anchor: 'middle', layer: LAYERS.equipment });
    const region: Rect = cab.enclosedFront ? frontRegion(input, cab, cab.enclosedFront) : {
      x: x - MAINTENANCE_MM,
      y: y - MAINTENANCE_MM,
      w: w + MAINTENANCE_MM * 2,
      h: d + WORKING_SPACE_MM + MAINTENANCE_MM,
    };
    hatches.push({ region, pattern: 'diagonal', spacingMm: HATCH_SPACING_MM, layer: LAYERS.clearance });
    minX = Math.min(minX, region.x);
    minY = Math.min(minY, region.y);
    maxX = Math.max(maxX, region.x + region.w);
    maxY = Math.max(maxY, region.y + region.h);
  }

  const xTicks = uniqSorted([0, roomLenMm, ...tagged.map((c) => c.xM * M_TO_MM)]);
  const yTicks = uniqSorted([0, roomWidMm, ...tagged.map((c) => c.yM * M_TO_MM)]);
  const specs: DimAxisSpec[] = [];
  if (xTicks.length >= 2) {
    specs.push({ axis: 'horizontal', baselineMm: 0, alongMm: 0, ticks: xTicks.map((posMm) => ({ posMm })), startTier: 1 });
  }
  if (yTicks.length >= 2) {
    specs.push({ axis: 'vertical', baselineMm: 0, alongMm: 0, ticks: yTicks.map((posMm) => ({ posMm })), startTier: 1 });
  }
  const dimLines: DimLine[] = buildDimensionChains(specs).map((d) => ({ ...d, layer: LAYERS.dim }));

  const doorW = Math.min(900, roomLenMm);
  polylines.push({
    points: [
      { x: 0, y: 0 },
      { x: doorW, y: 0 },
      { x: doorW * 0.92, y: doorW * 0.38 },
      { x: doorW * 0.71, y: doorW * 0.71 },
      { x: doorW * 0.38, y: doorW * 0.92 },
      { x: 0, y: doorW },
    ],
    style: { weight: 'thin', dash: 'dashed' },
    layer: LAYERS.room,
  });
  labels.push({ at: doorLabelAt(doorW), text: 'DOOR', anchor: 'middle', layer: LAYERS.room });

  const roomSize = { lengthMm: roomLenMm, widthMm: roomWidMm };
  input.ports.forEach((port, i) => {
    const at = portPoint(port, roomLenMm, roomWidMm);
    const symbol: DrawingSymbol = { at, kind: port.type, layer: LAYERS.vent, inwardNormal: { ...WALL_INWARD_NORMAL[port.wall] } };
    symbols.push(symbol);
    for (const v of ventTriangleMm(symbol)) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
    const text = `V${i + 1} (${port.type}, ${Math.round(port.offsetM * M_TO_MM)}mm)`;
    const equipment = rects.filter((r) => r.layer === LAYERS.equipment);
    const placed = clearVentLabel(port.wall, at, text, roomSize, ventLabelObstacles(equipment, labels, symbols));
    labels.push({ at: placed.at, text, anchor: placed.anchor, layer: LAYERS.vent });
    if (placed.leader) polylines.push({ points: placed.leader, style: { weight: 'thin' }, layer: LAYERS.vent });
  });

  const extentsMm: Rect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  return { id: 'ga-plan', extentsMm, polylines, rects, hatches, dimLines, labels, symbols };
}

/** STANDARD_SCALES at b2fac69c3 (scale.ts:5, post-EBATT-BUGFIX-2370). */
const BF2373_FROZEN_SCALES = [5, 10, 20, 25, 40, 50, 100] as const;

// sheet-layout.ts constants at b2fac69c3 (:14-44), the same float operations.
const MM_TO_PT = 72 / 25.4;
const A3_WIDTH_PT = 420 * MM_TO_PT;
const A3_HEIGHT_PT = 297 * MM_TO_PT;
const FRAME_INSET_PT = 10 * MM_TO_PT;
const GUTTER_PT = 5 * MM_TO_PT;
const VIEW_PAD_PT = 5 * MM_TO_PT;
const TITLE_STRIP_HEIGHT_PT = 190;
const SCHEDULE_COLUMN_LEFT_PT = A3_WIDTH_PT - FRAME_INSET_PT - 6 - 230;
const VIEW_FIT_RESERVE = 0;

/** sheet-composer.ts overflow note (unchanged by EBATT-BUGFIX-2373). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

interface FrozenDrawable { x: number; y: number; widthPt: number; heightPt: number }

/** drawableRect (sheet-layout.ts at b2fac69c3, :62-71), verbatim. */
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

/** placeViews (sheet-layout.ts at b2fac69c3, :82-109), verbatim but with the frozen scale list. Mutates the views. */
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
      BF2373_FROZEN_SCALES,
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

/** A sheet with its ga-plan view replaced by the unmirrored one and re-placed the way makeSheet decides it
 *  (sheet-composer.ts:129-132 at b2fac69c3), with the scale notation, sheet scaleDenominator and overflow note
 *  recomputed. A sheet without a ga-plan view is returned by reference. */
export function revertBf2373Sheet(sheet: DrawingSheet, room: RoomPlanInputs): DrawingSheet {
  if (!sheet.views.some((v) => v.id === 'ga-plan')) return sheet;
  const views = sheet.views.map((v) => (v.id === 'ga-plan' ? revertBf2373View(room) : structuredClone(v)));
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

/** revertBf2373Sheet applied to every FLOOR sheet (the only group with a ga-plan); the set's own type is kept, so the
 *  older revert fixtures can wrap it. Elevation and floor3d groups are returned by reference. */
export function revertBf2373Set<T extends { floor: DrawingSheet[] }>(set: T, room: RoomPlanInputs): T {
  return { ...set, floor: set.floor.map((s) => revertBf2373Sheet(s, room)) };
}
