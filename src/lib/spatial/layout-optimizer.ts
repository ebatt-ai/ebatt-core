/**
 * Layout optimization engine for battery room design.
 * Row-based greedy placement adapted per room arrangement type.
 * Pure calculation — no D1, no KV, no external dependencies.
 *
 * Algorithm:
 * 1. analyzeRoom() → arrangement recommendation + usable area
 * 2. Select placement strategy: LINEAR → single row, DOUBLE_ROW → two parallel rows,
 *    L_SHAPED/U_SHAPED → rows on multiple walls
 * 3. Place batteries in rows with maintenance gaps
 * 4. validateClearances() on complete placement set
 * 5. Score layout (space utilization, accessibility, compliance)
 * 6. Generate 2-3 alternatives by varying orientation/spacing
 * 7. Rank by composite score
 *
 * Placement helpers (the wall offset and the arrangement placers) live in layout-placement.ts
 * (EBATT-811 amendment A5).
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { RoomDimensionsInput, BatteryPlacement } from "./schemas";
import { validateClearances } from "./clearance-validator";
import type { ClearanceViolation } from "./clearance-validator";
import { analyzeRoom } from "./room-analysis";
import { avoidObstacles } from "./obstacle-placement";
import { optimizeEnclosedLayout } from "./enclosed-placement";
import { scoreLayout } from "./scoring";
import { DEFAULT_NEC_CONDITION } from "./constants";
import { placeByArrangement } from "./layout-placement";
import type {
  BatteryPosition,
  LayoutCandidate,
  LayoutOptimizationInput,
  LayoutOptimizationResult,
} from "./types";

/**
 * Optimize battery room layout.
 * Returns ranked layout candidates with scores and compliance status.
 */
export function optimizeLayout(input: LayoutOptimizationInput): LayoutOptimizationResult {
  // EBATT-629: a declared request places enclosed units back-to-wall (enclosed-placement.ts).
  if (input.batteryUnits) return optimizeEnclosedLayout(input);
  const room: RoomDimensionsInput = {
    length: input.room.length,
    width: input.room.width,
    height: input.room.height,
    doors: [],
    obstacles: (input.room.obstacles ?? []).map((o) => ({
      x: o.x,
      y: o.y,
      width: o.width,
      depth: o.depth,
    })),
  };

  const roomAnalysis = analyzeRoom(room, {
    batteryWidth: input.batteryWidth,
    batteryDepth: input.batteryDepth,
  });

  const candidates = generateCandidates(input, room, roomAnalysis);

  candidates.sort((a, b) => b.scores.composite - a.scores.composite);

  const bestCandidate = candidates.length > 0 ? candidates[0] : null;

  return { candidates, roomAnalysis, bestCandidate };
}

/** All arrangement types to try for each input. */
const ALL_ARRANGEMENTS: RoomAnalysis["recommendedArrangement"][] = [
  "LINEAR", "ISLAND", "L_SHAPED", "U_SHAPED",
];

/** Maximum candidates to return (keeps UI manageable). */
const MAX_CANDIDATES = 6;

/** Generate layout candidates by trying all arrangement types in multiple configurations. */
function generateCandidates(
  input: LayoutOptimizationInput,
  room: RoomDimensionsInput,
  roomAnalysis: RoomAnalysis,
): LayoutCandidate[] {
  const candidates: LayoutCandidate[] = [];
  let layoutCounter = 0;

  for (const arrangement of ALL_ARRANGEMENTS) {
    // Normal orientation
    const normal = buildLayout(
      input, room, roomAnalysis, arrangement, false, 1.0, ++layoutCounter,
    );
    if (normal) candidates.push(normal);

    // Rotated orientation (batteries along shorter dimension)
    const rotated = buildLayout(
      input, room, roomAnalysis, arrangement, true, 1.0, ++layoutCounter,
    );
    if (rotated) candidates.push(rotated);

    // Loose spacing (1.5x maintenance gap — better compliance)
    const loose = buildLayout(
      input, room, roomAnalysis, arrangement, false, 1.5, ++layoutCounter,
    );
    if (loose) candidates.push(loose);
  }

  // Sort by composite score descending, return top candidates
  candidates.sort((a, b) => b.scores.composite - a.scores.composite);
  return candidates.slice(0, MAX_CANDIDATES);
}

/**
 * Can a rack of this footprint physically occupy this room, in the orientation
 * already applied by the caller?
 *
 * GEOMETRY ONLY. Uses raw room dimensions with NO wall offset, because the
 * wall offset is a clearance (compliance) requirement, not a physical bound.
 * A rack that fits here may still be non-compliant — that is the job of the
 * `isValid: allViolations.length === 0` assignment in `buildLayout`, which is
 * deliberately left untouched.
 *
 * `rackW` is the X extent (paired with room.length); `rackD` is the Y extent
 * (paired with room.width) — see the `width`/`depth` describe() strings in
 * `schemas.ts`, and `computeMinAisleWidth`, whose wall-gap comparisons subtract
 * `rackD` from `room.width` and `rackW` from `room.length`.
 */
export function fitsRoomFootprint(
  rackW: number,
  rackD: number,
  room: Pick<RoomDimensionsInput, "length" | "width">,
): boolean {
  return rackW <= room.length && rackD <= room.width;
}

/** Build a single layout candidate with given parameters. */
function buildLayout(
  input: LayoutOptimizationInput,
  room: RoomDimensionsInput,
  roomAnalysis: RoomAnalysis,
  arrangement: RoomAnalysis["recommendedArrangement"],
  rotated: boolean,
  spacingMultiplier: number,
  layoutIndex: number,
): LayoutCandidate | null {
  const { batteryWidth, batteryDepth, batteryHeight, batteryCount, systemVoltage } = input;
  const condition = input.condition ?? DEFAULT_NEC_CONDITION;

  // Effective dimensions when rotated
  const rackW = rotated ? batteryDepth : batteryWidth;
  const rackD = rotated ? batteryWidth : batteryDepth;

  // EBATT-377 (#541): reject geometrically impossible racks at generation.
  // placeSingleRow never reads rackD at all; the south-wall legs of placeLShape
  // and placeUShape do not either; placeDoubleRow's row-2 depth check
  // (row2Y + rackD + wallOffset > room.width) falls back to placeSingleRow
  // rather than rejecting. One guard here covers all four.
  // Returning null extends the existing `positions.length === 0` contract that
  // generateCandidates already handles at its three `candidates.push(...)`
  // sites (normal, rotated and loose).
  if (!fitsRoomFootprint(rackW, rackD, room)) return null;

  // EBATT-623 (ENCLSRV): with obstacles, place uncapped, drop every slot an obstacle overlaps by > 1 mm, keep the
  // first batteryCount and renumber. No obstacles ⇒ the capped call below, byte for byte.
  const uncapped = room.obstacles.length > 0;
  const placed = placeByArrangement(
    arrangement, room, rackW, rackD, uncapped ? Infinity : batteryCount, spacingMultiplier, systemVoltage,
    condition,
  );
  const positions = uncapped ? avoidObstacles(placed, room.obstacles, rackW, rackD, batteryCount) : placed;

  if (positions.length === 0) return null;

  // Convert to BatteryPlacement for clearance validation
  const placements: BatteryPlacement[] = positions.map((pos) => ({
    x: pos.x,
    y: pos.y,
    width: rackW,
    depth: rackD,
    height: batteryHeight,
    label: pos.rackId,
  }));

  const validationResult = validateClearances({
    room,
    placements,
    systemVoltage,
    condition,
  });

  const allViolations: ClearanceViolation[] = validationResult.violations;
  const minAisle = computeMinAisleWidth(positions, rackW, rackD, room);
  const usableArea = roomAnalysis.usableArea;

  const scores = scoreLayout(
    positions, allViolations, usableArea, rackW, rackD, minAisle, input.weights,
  );

  const batteriesPerRow = computeBatteriesPerRow(positions);

  // Every placed unit is identical, so worst case = one loaded unit.
  // Display data only — NOT a scoring axis; ranking is untouched.
  const floorLoadingKgM2 =
    input.unitWeightKg != null
      ? round1(input.unitWeightKg / (rackW * rackD))
      : null;

  return {
    id: `layout-${layoutIndex}`,
    arrangement,
    positions,
    rackCount: positions.length,
    requestedCount: batteryCount,
    batteriesPerRow,
    scores,
    effectiveRackWidth: rackW,
    effectiveRackDepth: rackD,
    violations: allViolations,
    isValid: allViolations.length === 0,
    floorLoadingKgM2,
  };
}

/** Compute minimum aisle width between any two racks or rack-to-wall. */
function computeMinAisleWidth(
  positions: BatteryPosition[],
  rackW: number,
  rackD: number,
  room: RoomDimensionsInput,
): number {
  if (positions.length === 0) return Infinity;

  let minGap = Infinity;

  // Wall-to-rack gaps
  for (const pos of positions) {
    minGap = Math.min(minGap, pos.y - 0);                     // south wall
    minGap = Math.min(minGap, room.width - (pos.y + rackD));   // north wall
    minGap = Math.min(minGap, pos.x - 0);                     // west wall
    minGap = Math.min(minGap, room.length - (pos.x + rackW)); // east wall
  }

  // Inter-rack gaps
  for (let i = 0; i < positions.length; i++) {
    for (let j = i + 1; j < positions.length; j++) {
      const a = positions[i];
      const b = positions[j];

      // Check Y-axis gap (racks aligned in X)
      const xOverlap = !(a.x + rackW <= b.x || b.x + rackW <= a.x);
      if (xOverlap) {
        const yGap = Math.max(b.y - (a.y + rackD), a.y - (b.y + rackD));
        if (yGap >= 0) minGap = Math.min(minGap, yGap);
      }

      // Check X-axis gap (racks aligned in Y)
      const yOverlap = !(a.y + rackD <= b.y || b.y + rackD <= a.y);
      if (yOverlap) {
        const xGap = Math.max(b.x - (a.x + rackW), a.x - (b.x + rackW));
        if (xGap >= 0) minGap = Math.min(minGap, xGap);
      }
    }
  }

  return minGap;
}

/** Compute average batteries per row. */
function computeBatteriesPerRow(positions: BatteryPosition[]): number {
  if (positions.length === 0) return 0;
  const rows = new Set(positions.map((p) => p.rowIndex));
  return Math.round(positions.length / rows.size);
}

/** Round to 1 decimal — kg/m² at 0.1 resolution (display rounds to integer). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
