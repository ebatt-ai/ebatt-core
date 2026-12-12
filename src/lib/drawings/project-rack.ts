import type { CabinetReviewStatus } from "../cabinets/types";
import type { SceneData } from "../3d/spatial-bridge";
import { RACK_SCENE } from "../3d/rack-scene-bridge";
import { buildDimensionChains } from "./dimensioning";
import type { DimLine, DrawingView, Polyline, Rect } from "./sheet-model";
import {
  sortedUniqueTicks,
  toView,
  type CabinetProjection,
} from "./project-cabinet";

/**
 * Open-rack projection (EBATT-302 Sprint 2).
 *
 * Projects a `RackDrawingInputs` into front/side/top `DrawingView`s — corner
 * posts, tier-deck lines at real deck elevations, per-tier seated battery
 * blocks — with feature/overall dimension chains built by
 * `buildDimensionChains`. Model space is mm, y-up, origin at each view's
 * bbox bottom-left. Views are geometry-only: `viewport`/`scaleDenominator`
 * are absent until the sheet composer's `fitToSheet` sets them.
 *
 * Purity: no `Date.now()`, no `Math.random()`, no I/O. `Math.round` is the
 * only float-crossing operation.
 */

/** mm-domain rack payload for drawings — the wire shape carried on
 *  ComposeDrawingSetInput.rack and Zod-mirrored in the routes' _shared.ts.
 *  Single source of truth here (the ElectricalInputs-in-bom-rows precedent). */
export interface RackDrawingInputs {
  frameName: string;
  frameWidthMm: number;
  frameHeightMm: number;
  frameDepthMm: number;
  tierCount: number;
  tierSpacingMm: number;
  /** Deck TOP-surface elevations, bottom-up, mm; length === tierCount. */
  tierDeckElevationsMm: number[];
  /** Battery rows per tier (1–2); length === tierCount. */
  tierDepthPositions: number[];
  /** Seated batteries per tier on the REFERENCE rack (rack 0 = most loaded
   *  under the even-split convention, rack-scene-bridge.ts L49). */
  perTierBatteryCounts: number[];
  unitsAlongLength: number;
  batteryMm: { widthMm: number; heightMm: number; depthMm: number };
  /** Racks placed in the scene (candidate positions — NOT racksNeeded). */
  rackCount: number;
  seismicRating: string | null;
  frameWeightKg: number | null;
  floorLoadingKgM2: number | null;
  reviewStatus: CabinetReviewStatus;
}

const POST_MM = Math.round(RACK_SCENE.POST_SECTION_M * 1000); // 60
const GAP_MM = Math.round(RACK_SCENE.UNIT_GAP_M * 1000); // 10 — mirrors engine UNIT_GAP_MM

const roundMm = (m: number): number => Math.round(m * 1000);

/** Meters→mm converter over the EBATT-301 scene encoding. Returns null unless
 *  BOTH scene.rackConfig and scene.cabinets[0]?.rack are present (cabinet
 *  mode, or a scene persisted before P04). Math.round(m * 1000) throughout —
 *  scene lengths are exact catalog mm divided by 1000, so rounding recovers
 *  the integers deterministically. */
export function rackDrawingInputsFromScene(scene: SceneData): RackDrawingInputs | null {
  const rackConfig = scene.rackConfig;
  const unit = scene.cabinets[0];
  const rack = unit?.rack;
  if (!rackConfig || !unit || !rack) return null;
  return {
    frameName: rackConfig.frameName,
    // data.cabinet carries the frame outer dims in METERS
    // (rack-scene-bridge.ts L100–107 pseudo-template, converted by
    // processBatterySystemData).
    frameWidthMm: roundMm(unit.data.cabinet.width),
    frameHeightMm: roundMm(rack.frameHeightM),
    frameDepthMm: roundMm(unit.data.cabinet.depth),
    tierCount: rackConfig.tierCount,
    tierSpacingMm: roundMm(rack.tierSpacingM),
    tierDeckElevationsMm: rack.tierDeckElevationsM.map(roundMm),
    tierDepthPositions: [...rack.tierDepthPositions],
    perTierBatteryCounts: [...rack.perTierBatteryCounts],
    unitsAlongLength: rack.unitsAlongLength,
    batteryMm: {
      widthMm: roundMm(rack.batteryM.width),
      heightMm: roundMm(rack.batteryM.height),
      depthMm: roundMm(rack.batteryM.depth),
    },
    rackCount: scene.cabinets.length,
    seismicRating: rackConfig.seismicRating,
    frameWeightKg: rackConfig.frameWeightKg,
    floorLoadingKgM2: rackConfig.floorLoadingKgM2,
    reviewStatus: rackConfig.reviewStatus,
  };
}

/** Centered row-span placement along the frame width — OpenRack.tsx L131–137
 *  in mm, bottom-left origin. `cols` is the count actually drawn in a row. */
function rowPlacement(
  r: RackDrawingInputs,
  count: number,
): { cols: number; startX: number; pitch: number } {
  const cols = Math.min(count, r.unitsAlongLength);
  const pitch = r.batteryMm.widthMm + GAP_MM;
  const rowSpan = cols * r.batteryMm.widthMm + (cols - 1) * GAP_MM;
  return { cols, startX: (r.frameWidthMm - rowSpan) / 2, pitch };
}

/** Depth-row positions across the frame depth — OpenRack's
 *  `rows === 1 ? center : ±(depth/2 + gap/2)` split in mm (L140–144). */
function depthPlacement(r: RackDrawingInputs, rows: number): number[] {
  const d = r.batteryMm.depthMm;
  if (rows <= 1) return [(r.frameDepthMm - d) / 2];
  const start = (r.frameDepthMm - (2 * d + GAP_MM)) / 2;
  return [start, start + d + GAP_MM];
}

/** Occupied depth-row positions for tier `t` (side view): rows capped by
 *  what the tier's count actually fills. Empty tier → no rects. */
function sideDepthXs(r: RackDrawingInputs, t: number): number[] {
  const count = r.perTierBatteryCounts[t] ?? 0;
  if (count === 0) return [];
  const rows = Math.min(r.tierDepthPositions[t] ?? 1, Math.ceil(count / r.unitsAlongLength));
  return depthPlacement(r, rows);
}

/** One deck line per tier at its top-surface elevation, spanning between
 *  the post inner faces (the cabinet elevation's wall-inset idiom). */
function deckPolylines(r: RackDrawingInputs, spanMm: number): Polyline[] {
  return r.tierDeckElevationsMm.map((y) => ({
    points: [
      { x: POST_MM, y },
      { x: spanMm - POST_MM, y },
    ],
  }));
}

/** Shared front/side vertical chain: base, every deck elevation, top-deck
 *  battery top (unconditional per spec §4.1), frame height. */
function verticalTicks(r: RackDrawingInputs): number[] {
  const topDeck =
    r.tierDeckElevationsMm[r.tierDeckElevationsMm.length - 1] ?? 0;
  return [0, ...r.tierDeckElevationsMm, topDeck + r.batteryMm.heightMm, r.frameHeightMm];
}

/** Horizontal spec first — order pinned for determinism (the
 *  buildElevation precedent, project-cabinet.ts L166–182). */
function chains(horizontal: number[], vertical: number[]): DimLine[] {
  return buildDimensionChains([
    { axis: "horizontal", baselineMm: 0, alongMm: 0, ticks: sortedUniqueTicks(horizontal), startTier: 1 },
    { axis: "vertical", baselineMm: 0, alongMm: 0, ticks: sortedUniqueTicks(vertical), startTier: 1 },
  ]);
}

/** Front: two full-height post rects; per tier, the seated battery row
 *  (rear row hidden behind front row in projection), seated ON the deck
 *  top surface — no mesh-center `height/2` offset (spec §5-Sprint-2). */
function frontRects(r: RackDrawingInputs): Rect[] {
  const rects: Rect[] = [
    { x: 0, y: 0, w: POST_MM, h: r.frameHeightMm },
    { x: r.frameWidthMm - POST_MM, y: 0, w: POST_MM, h: r.frameHeightMm },
  ];
  for (let t = 0; t < r.tierCount; t++) {
    const { cols, startX, pitch } = rowPlacement(r, r.perTierBatteryCounts[t] ?? 0);
    if (cols === 0) continue;
    const y = r.tierDeckElevationsMm[t] ?? 0;
    for (let c = 0; c < cols; c++) {
      rects.push({ x: startX + c * pitch, y, w: r.batteryMm.widthMm, h: r.batteryMm.heightMm });
    }
  }
  return rects;
}

function buildFront(r: RackDrawingInputs): DrawingView {
  const horizontal: number[] = [0, r.frameWidthMm];
  const tier0 = rowPlacement(r, r.perTierBatteryCounts[0] ?? 0);
  for (let c = 0; c < tier0.cols; c++) {
    const x = tier0.startX + c * tier0.pitch;
    horizontal.push(x, x + r.batteryMm.widthMm);
  }
  const dimLines = chains(horizontal, verticalTicks(r));
  return toView("front", frontRects(r), deckPolylines(r, r.frameWidthMm), dimLines, []);
}

/** Side: the 4 posts collapse to 2 in projection; per occupied tier, the
 *  depth rows actually filled. Front/rear attribution is irrelevant for
 *  identical rects — not encoded. */
function buildSide(r: RackDrawingInputs): DrawingView {
  const rects: Rect[] = [
    { x: 0, y: 0, w: POST_MM, h: r.frameHeightMm },
    { x: r.frameDepthMm - POST_MM, y: 0, w: POST_MM, h: r.frameHeightMm },
  ];
  for (let t = 0; t < r.tierCount; t++) {
    const y = r.tierDeckElevationsMm[t] ?? 0;
    for (const x of sideDepthXs(r, t)) {
      rects.push({ x, y, w: r.batteryMm.depthMm, h: r.batteryMm.heightMm });
    }
  }
  const horizontal: number[] = [0, r.frameDepthMm];
  for (const x of sideDepthXs(r, 0)) {
    horizontal.push(x, x + r.batteryMm.depthMm);
  }
  const dimLines = chains(horizontal, verticalTicks(r));
  return toView("side", rects, deckPolylines(r, r.frameDepthMm), dimLines, []);
}

/** Top: frame outline only (open frame has no walls) + the tier-0 battery
 *  grid via the OpenRack col/row math in mm. Defensive clamp: `projectRack`
 *  runs on WIRE data from Sprint 4 and the §4.6 Zod schema bounds
 *  `perTierBatteryCounts` array LENGTH, not element VALUES — an unclamped
 *  count would emit attacker-chosen rect counts on the prepare route. */
function buildTop(r: RackDrawingInputs): DrawingView {
  const rects: Rect[] = [{ x: 0, y: 0, w: r.frameWidthMm, h: r.frameDepthMm }];
  const rows0 = r.tierDepthPositions[0] ?? 1;
  const seats = Math.min(r.perTierBatteryCounts[0] ?? 0, rows0 * r.unitsAlongLength);
  const { startX, pitch } = rowPlacement(r, seats);
  const rowYs = depthPlacement(r, rows0);
  for (let s = 0; s < seats; s++) {
    const col = s % r.unitsAlongLength;
    const row = Math.floor(s / r.unitsAlongLength);
    const y = rowYs[Math.min(row, rowYs.length - 1)] ?? 0;
    rects.push({ x: startX + col * pitch, y, w: r.batteryMm.widthMm, h: r.batteryMm.depthMm });
  }
  const horizontal: number[] = [0, r.frameWidthMm];
  const colsPlaced = Math.min(seats, r.unitsAlongLength);
  for (let c = 0; c < colsPlaced; c++) {
    const x = startX + c * pitch;
    horizontal.push(x, x + r.batteryMm.widthMm);
  }
  const vertical: number[] = [0, r.frameDepthMm];
  const rowsPlaced = seats === 0 ? 0 : Math.ceil(seats / r.unitsAlongLength);
  for (let row = 0; row < rowsPlaced; row++) {
    const y = rowYs[Math.min(row, rowYs.length - 1)] ?? 0;
    vertical.push(y, y + r.batteryMm.depthMm);
  }
  return toView("top", rects, [], chains(horizontal, vertical), []);
}

/** Open-rack front/side/top projection — the rack-mode sibling of
 *  projectCabinet. Same return shape (and the same "front"/"side"/"top"
 *  view ids) so the Sprint-4 composer treats the two paths uniformly.
 *  Pure; no Date.now()/Math.random(). Labels are sheet-level (Sprint 4). */
export function projectRack(rack: RackDrawingInputs): CabinetProjection {
  return {
    front: buildFront(rack),
    side: buildSide(rack),
    top: buildTop(rack),
  };
}
