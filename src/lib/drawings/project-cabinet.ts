import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import type {
  DimLine,
  DrawingView,
  Label,
  Polyline,
  Rect,
} from "./sheet-model";
import { buildDimensionChains, type DimTick } from "./dimensioning";

/**
 * Cabinet projection (EBATT-250 Sprint 3).
 *
 * Projects a `BatterySystemData` into front/side/top `DrawingView`s —
 * cabinet outline, shelf lines, block grid, terminal-clearance bands and
 * optional reservation bands — with feature/overall dimension chains built
 * by `buildDimensionChains`. Model space is mm, y-up, origin at each view's
 * bbox bottom-left. Views are geometry-only: `viewport`/`scaleDenominator`
 * are absent until P07's `fitToSheet` sets them.
 *
 * Purity: reads ONLY `systemData.cabinet/battery/clearances/layout` — never
 * `systemData.project` (it carries `created`/`edited` wall-clock strings,
 * layout-calculator.ts:198-199). No `Date.now()`, no `Math.random()`.
 */

export interface CabinetProjection {
  front: DrawingView;
  side: DrawingView;
  top: DrawingView;
}

/** Plinth/top-vent/electronics reservations are LayoutInput-only values —
 *  they are consumed into availableHeight (layout-calculator.ts:24-29, 85)
 *  and do NOT survive into BatterySystemData. P07 passes them from studio
 *  state; bands are omitted when absent. (Gate review 2026-06-13.) */
export interface ReservationBandsMm {
  plinthMm?: number;
  topVentMm?: number;
  electronicsMm?: number;
}

/**
 * Producer-side tick dedupe is mandatory: `dimensioning.ts` does not dedupe,
 * and duplicate ticks (e.g. `0` and a zero `wall_thickness`) would emit
 * zero-length `valueMm: 0` DimLines. Values are exact mm sums of schema
 * numbers, so exact numeric equality suffices — no epsilon.
 */
export function sortedUniqueTicks(positions: number[]): DimTick[] {
  return [...positions]
    .sort((a, b) => a - b)
    .filter((p, i, arr) => i === 0 || p !== arr[i - 1])
    .map((posMm) => ({ posMm }));
}

/** Bbox over rects + polylines only — dimLines excluded; the renderer
 *  offsets them outside the geometry in paper space (P07 owns margins). */
export function extentsOf(rects: Rect[], polylines: Polyline[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  for (const p of polylines) {
    for (const pt of p.points) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

interface ElevationParams {
  spanMm: number; // exterior horizontal span (W for front, D for side)
  heightMm: number; // exterior cabinet height H
  wallMm: number;
  blockStartMm: number; // wall + side (front) / wall + rear (side)
  blockSpanMm: number; // battery width (front) / depth (side)
  blockHeightMm: number;
  gapMm: number;
  blocksAcross: number; // columns (front) / depth rows (side)
  tierPitchMm: number; // battery.height + above_terminals + shelf_thickness
  shelfCount: number; // layout.shelves_containing_blocks
  terminalClrMm: number; // clearances.above_terminals
  emitTerminalBand: boolean; // side view only (spec section 5)
}

interface Elevation {
  rects: Rect[];
  polylines: Polyline[];
  dimLines: DimLine[];
}

/** Shared front/side elevation builder per spec section 5 skeleton, extended
 *  with block placement and optional terminal-band emission. */
function buildElevation(e: ElevationParams): Elevation {
  const rects: Rect[] = [{ x: 0, y: 0, w: e.spanMm, h: e.heightMm }];
  if (e.wallMm > 0) {
    rects.push({
      x: e.wallMm,
      y: e.wallMm,
      w: e.spanMm - 2 * e.wallMm,
      h: e.heightMm - 2 * e.wallMm,
    });
  }

  // shelf s (0-based): base y_s = wall + s * tierPitch (spec section 5 skeleton)
  const shelfBases: number[] = [];
  const polylines: Polyline[] = [];
  for (let s = 0; s < e.shelfCount; s++) {
    const y = e.wallMm + s * e.tierPitchMm;
    shelfBases.push(y);
    polylines.push({
      points: [
        { x: e.wallMm, y },
        { x: e.spanMm - e.wallMm, y },
      ],
    });
  }

  for (const y of shelfBases) {
    for (let i = 0; i < e.blocksAcross; i++) {
      rects.push({
        x: e.blockStartMm + i * (e.blockSpanMm + e.gapMm),
        y,
        w: e.blockSpanMm,
        h: e.blockHeightMm,
      });
    }
  }

  if (e.emitTerminalBand) {
    for (const y of shelfBases) {
      rects.push({
        x: e.wallMm,
        y: y + e.blockHeightMm,
        w: e.spanMm - 2 * e.wallMm,
        h: e.terminalClrMm,
        style: { dash: "dashed", weight: "thin" },
      });
    }
  }

  const horizontal: number[] = [0, e.spanMm];
  for (let i = 0; i < e.blocksAcross; i++) {
    const x = e.blockStartMm + i * (e.blockSpanMm + e.gapMm);
    horizontal.push(x, x + e.blockSpanMm);
  }
  // Ticks at y_s + blockHeight and y_s + blockHeight + above give the
  // terminal-clearance tier-1 dim on both elevations (gate review).
  const vertical: number[] = [0, e.wallMm, e.heightMm];
  for (const y of shelfBases) {
    vertical.push(
      y + e.blockHeightMm,
      y + e.blockHeightMm + e.terminalClrMm,
      y + e.tierPitchMm,
    );
  }

  // Horizontal spec first — order pinned for determinism.
  const dimLines = buildDimensionChains([
    {
      axis: "horizontal",
      baselineMm: 0,
      alongMm: 0,
      ticks: sortedUniqueTicks(horizontal),
      startTier: 1,
    },
    {
      axis: "vertical",
      baselineMm: 0,
      alongMm: 0,
      ticks: sortedUniqueTicks(vertical),
      startTier: 1,
    },
  ]);

  return { rects, polylines, dimLines };
}

export function toView(
  id: string,
  rects: Rect[],
  polylines: Polyline[],
  dimLines: DimLine[],
  labels: Label[],
): DrawingView {
  return {
    id,
    extentsMm: extentsOf(rects, polylines),
    polylines,
    rects,
    hatches: [],
    dimLines,
    labels,
    symbols: [],
  };
}

/** Pure: reads cabinet/battery/clearances/layout only — never systemData.project. */
export function projectCabinet(
  systemData: BatterySystemData,
  reservations?: ReservationBandsMm,
): CabinetProjection {
  const { cabinet, battery, clearances, layout } = systemData;
  const wall = cabinet.wall_thickness;
  const tierPitch =
    battery.height + clearances.above_terminals + clearances.shelf_thickness;
  const shelves = layout.shelves_containing_blocks;
  const cols = layout.selected_num_blocks_width;
  const rows = layout.selected_num_blocks_depth;
  const gap = clearances.between_blocks;
  const colX = (i: number): number =>
    wall + clearances.side + i * (battery.width + gap);
  const rowY = (j: number): number =>
    wall + clearances.rear + j * (battery.depth + gap);

  const front = buildElevation({
    spanMm: cabinet.width,
    heightMm: cabinet.height,
    wallMm: wall,
    blockStartMm: colX(0),
    blockSpanMm: battery.width,
    blockHeightMm: battery.height,
    gapMm: gap,
    blocksAcross: cols,
    tierPitchMm: tierPitch,
    shelfCount: shelves,
    terminalClrMm: clearances.above_terminals,
    emitTerminalBand: false,
  });

  const side = buildElevation({
    spanMm: cabinet.depth,
    heightMm: cabinet.height,
    wallMm: wall,
    blockStartMm: rowY(0),
    blockSpanMm: battery.depth,
    blockHeightMm: battery.height,
    gapMm: gap,
    blocksAcross: rows,
    tierPitchMm: tierPitch,
    shelfCount: shelves,
    terminalClrMm: clearances.above_terminals,
    emitTerminalBand: true,
  });

  // Reservation bands — FRONT view only, per spec section 5 letter; each
  // band present only when its field is supplied (not recoverable from
  // BatterySystemData).
  const frontLabels: Label[] = [];
  const addBand = (y: number, h: number, text: string): void => {
    front.rects.push({
      x: 0,
      y,
      w: cabinet.width,
      h,
      style: { dash: "dashed", weight: "thin" },
    });
    frontLabels.push({
      at: { x: cabinet.width / 2, y: y + h / 2 },
      text,
      anchor: "middle",
    });
  };
  if (reservations?.plinthMm !== undefined) {
    addBand(0, reservations.plinthMm, "PLINTH");
  }
  if (reservations?.electronicsMm !== undefined) {
    // stacked above the plinth at the base (plan decision, risk R2)
    addBand(reservations.plinthMm ?? 0, reservations.electronicsMm, "ELECTRONICS");
  }
  if (reservations?.topVentMm !== undefined) {
    addBand(
      cabinet.height - reservations.topVentMm,
      reservations.topVentMm,
      "TOP VENT",
    );
  }

  // Top view (width x depth; y = depth, origin front-left): outline, inner
  // rect when wall > 0, block footprint grid row-major (depth row j outer,
  // width column i inner).
  const topRects: Rect[] = [{ x: 0, y: 0, w: cabinet.width, h: cabinet.depth }];
  if (wall > 0) {
    topRects.push({
      x: wall,
      y: wall,
      w: cabinet.width - 2 * wall,
      h: cabinet.depth - 2 * wall,
    });
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      topRects.push({
        x: colX(i),
        y: rowY(j),
        w: battery.width,
        h: battery.depth,
      });
    }
  }
  const topWidthTicks: number[] = [0, cabinet.width];
  for (let i = 0; i < cols; i++) {
    topWidthTicks.push(colX(i), colX(i) + battery.width);
  }
  const topDepthTicks: number[] = [0, cabinet.depth];
  for (let j = 0; j < rows; j++) {
    topDepthTicks.push(rowY(j), rowY(j) + battery.depth);
  }
  const topDimLines = buildDimensionChains([
    {
      axis: "horizontal",
      baselineMm: 0,
      alongMm: 0,
      ticks: sortedUniqueTicks(topWidthTicks),
      startTier: 1,
    },
    {
      axis: "vertical",
      baselineMm: 0,
      alongMm: 0,
      ticks: sortedUniqueTicks(topDepthTicks),
      startTier: 1,
    },
  ]);

  return {
    front: toView("front", front.rects, front.polylines, front.dimLines, frontLabels),
    side: toView("side", side.rects, side.polylines, side.dimLines, []),
    top: toView("top", topRects, [], topDimLines, []),
  };
}
