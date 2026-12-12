/**
 * EBATT-623 (ENCLSRV): one request places the equipment cabinet and its separate battery enclosures.
 * D1: the cabinet is placed alone (floor engine, or the EBATT-614 wall layout) and fixed at its solo best.
 * D3/DP2: the enclosures go through the floor engine around the cabinet's keep-out zone, pre-turned with the
 * cabinet, and only candidates in the cabinet's quarter-turn are kept. D2: the units are renumbered rack-1
 * (cabinet), rack-2..count+1 (enclosures) and validated as one mixed-footprint set. C2: no floor loading.
 * C4: the space score uses the mean unit area. Pure: no D1, no KV, no Date, no randomness.
 * EBATT-629: with `batteryUnits` declared, the enclosures are placed back-to-wall by enclosed-placement.ts, nearest the
 * cabinet and in its quarter-turn, under the enclosed rule. Rack-1 keeps its own rule.
 */
import { optimizeLayout } from "./layout-optimizer";
import { optimizeEnclosedLayout } from "./enclosed-placement";
import { validateWithEnclosedUnits } from "./enclosed-rules";
import { enclosedScores } from "./enclosed-scoring";
import { isTurned, optimizeWallMountLayout } from "./wall-mount-layout";
import { equipmentKeepOut } from "./keep-out";
import { scoreLayout } from "./scoring";
import { IEEE_484 } from "./constants";
import type { WallUnitFront } from "./wall-mount-rules";
import type { BatteryPlacement, Enclosures, FirstUnit } from "./schemas";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationInput, LayoutOptimizationResult } from "./types";

/**
 * An optimize body with `enclosures`: batteryWidth/Depth/Height describe the equipment cabinet and
 * batteryCount is 1 (the schema's refine); `enclosures.footprint` is the enclosure unturned.
 */
export type EnclosureLayoutInput = LayoutOptimizationInput & { firstUnit?: FirstUnit; enclosures: Enclosures };

/** The cabinet half every candidate shares. */
interface Cabinet {
  candidate: LayoutCandidate; placement: BatteryPlacement; front: WallUnitFront | null; turned: boolean;
}
type Footprint = NonNullable<LayoutCandidate["enclosureFootprint"]>;

/**
 * One request: the cabinet alone (fixed at its solo best), then `enclosures.count` enclosures around its keep-out.
 * Candidates are ranked by composite score, best first; none when the cabinet fits nowhere.
 * @param input - The optimize body plus `enclosures` (and `firstUnit` for a wall-mounted cabinet)
 */
export function optimizeEnclosureLayout(input: EnclosureLayoutInput): LayoutOptimizationResult {
  const wall = input.firstUnit?.mount === "wall";
  const solo = (wall ? optimizeWallMountLayout : optimizeLayout)({ ...input, batteryCount: 1, batteryUnits: undefined });
  const eq = solo.bestCandidate;
  if (!eq) return { candidates: [], roomAnalysis: solo.roomAnalysis, bestCandidate: null };
  const turned = isTurned(eq, input.batteryWidth);
  const cabinet: Cabinet = {
    candidate: eq,
    placement: { x: eq.positions[0].x, y: eq.positions[0].y, width: eq.effectiveRackWidth,
      depth: eq.effectiveRackDepth, height: input.batteryHeight, label: "rack-1" },
    front: wall ? (turned ? "east" : "north") : null, // wall-mount-layout.ts wallCandidate's WallUnit.front
    turned,
  };
  const keepOut = equipmentKeepOut(cabinet.placement, input.room, input.systemVoltage, cabinet.front);
  const { footprint: f, count } = input.enclosures;
  const enclosure: Footprint = turned
    ? { width: f.depth, depth: f.width, height: f.height }
    : { width: f.width, depth: f.depth, height: f.height };
  const floorRoom = { ...input.room, obstacles: [...(input.room.obstacles ?? []), keepOut] };
  const anchor = { x: cabinet.placement.x + cabinet.placement.width / 2,
    y: cabinet.placement.y + cabinet.placement.depth / 2 };
  // EBATT-629: declared ⇒ enclosed rows facing the cabinet's way (DP2), nearest the cabinet first (premise 9).
  const floor = input.batteryUnits
    ? optimizeEnclosedLayout({ room: floorRoom, batteryWidth: f.width, batteryDepth: f.depth,
      batteryHeight: f.height, batteryCount: count, systemVoltage: input.systemVoltage, weights: input.weights,
      batteryUnits: input.batteryUnits }, { anchor, turned })
    : optimizeLayout({ room: floorRoom, batteryWidth: enclosure.width, batteryDepth: enclosure.depth,
      batteryHeight: f.height, batteryCount: count, systemVoltage: input.systemVoltage, weights: input.weights });
  const candidates = floor.candidates
    .filter((c) => !isTurned(c, enclosure.width)) // DP2: the cabinet's quarter-turn only
    .map((c, i) => combine(input, solo.roomAnalysis.usableArea, cabinet, c, enclosure, i + 1))
    .sort((a, b) => b.scores.composite - a.scores.composite);
  return { candidates, roomAnalysis: solo.roomAnalysis, bestCandidate: candidates[0] ?? null };
}

function combine(
  input: EnclosureLayoutInput, usableArea: number, cabinet: Cabinet, c: LayoutCandidate,
  enclosure: Footprint, n: number,
): LayoutCandidate {
  const positions: BatteryPosition[] = [cabinet.candidate.positions[0], ...c.positions.map((p, i) => ({
    ...p, rackId: `rack-${i + 2}`, rackIndex: i + 1, rowIndex: p.rowIndex + 1,
  }))];
  const placements: BatteryPlacement[] = [cabinet.placement, ...positions.slice(1).map((p) => ({
    x: p.x, y: p.y, width: enclosure.width, depth: enclosure.depth, height: enclosure.height, label: p.rackId,
  }))];
  // C3: user obstacles stay out of validation; the enclosure run already avoided them by construction.
  const room = { length: input.room.length, width: input.room.width, height: input.room.height, doors: [], obstacles: [] };
  const front: WallUnitFront = cabinet.turned ? "east" : "north";
  const enclosed = input.batteryUnits ? positions.slice(1).map((_, i) => ({ index: i + 1, front })) : [];
  const violations = validateWithEnclosedUnits({ room, placements, systemVoltage: input.systemVoltage },
    cabinet.front ? { index: 0, front: cabinet.front } : null, enclosed);
  // C4: scoreLayout's space utilisation is positions × width × depth, so pass the mean unit area as the width.
  const meanArea = (cabinet.placement.width * cabinet.placement.depth
    + c.positions.length * enclosure.width * enclosure.depth) / positions.length;
  const aisle = Math.min(cabinet.candidate.scores.accessibility, c.scores.accessibility) * IEEE_484.AISLE_WIDTH;
  const base = scoreLayout(positions, violations, usableArea, meanArea, 1, aisle, input.weights);
  const scores = input.batteryUnits
    ? enclosedScores(base, { wallAdjacency: c.scores.wallAdjacency ?? 0, proximity: c.scores.proximity ?? 0 })
    : base;
  return {
    id: `layout-${n}`, arrangement: c.arrangement, positions, rackCount: positions.length,
    requestedCount: 1 + input.enclosures.count,
    batteriesPerRow: Math.round(positions.length / new Set(positions.map((p) => p.rowIndex)).size),
    scores, effectiveRackWidth: cabinet.placement.width, effectiveRackDepth: cabinet.placement.depth,
    violations, isValid: violations.length === 0,
    floorLoadingKgM2: null, // C2: unitWeightKg is one unit's weight; the body carries no enclosure weight
    enclosureFootprint: enclosure,
  };
}
