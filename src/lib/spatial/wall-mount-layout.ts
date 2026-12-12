/**
 * EBATT-614 (dsc-mount-polish WALLMOUNT): layout for an optimize request whose FIRST unit is a wall-mounted
 * equipment cabinet (`firstUnit: { mount: "wall" }`). Units 1..k (EBATT-606 overflow battery cabinets) come
 * from the unchanged battery engine (optimizeLayout with k = batteryCount − 1) and keep its rules. The cabinet
 * hangs rear-flush on the wall that matches each candidate's orientation, at the far end of that wall from
 * the origin corner the battery engine packs from. Pure: no D1, no KV.
 * EBATT-629: with `batteryUnits` declared, units 1..k come from the enclosed placer and follow the enclosed rule; the
 * wall cabinet keeps the wall rule.
 */
import { optimizeLayout } from "./layout-optimizer";
import { analyzeRoom } from "./room-analysis";
import { scoreLayout } from "./scoring";
import { IEEE_484 } from "./constants";
import { validateWithEnclosedUnits } from "./enclosed-rules";
import { enclosedScores } from "./enclosed-scoring";
import type { BatteryPlacement, RoomDimensionsInput } from "./schemas";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationInput, LayoutOptimizationResult } from "./types";
import { WALL_CABINET_SIDE_CLEARANCE_M, intrudesWallUnitZone, type WallUnit } from "./wall-mount-rules";

/** One candidate's floor half: its orientation, and units 1..k as the battery engine placed them (null when k = 0). */
type FloorSeed = { rotated: boolean; floor: LayoutCandidate | null };

/** 1 mm: the quarter-turn tolerance of equipment-scene-bridge.ts bridgeEquipmentElevationToScene. */
const TURN_TOLERANCE_M = 0.001;

/** The bridge's own quarter-turn test (equipment-scene-bridge.ts bridgeEquipmentElevationToScene). */
export const isTurned = (c: LayoutCandidate, slotWidth: number): boolean =>
  c.effectiveRackWidth !== c.effectiveRackDepth && Math.abs(c.effectiveRackWidth - slotWidth) > TURN_TOLERANCE_M;

/**
 * Optimize a layout whose unit 0 is a wall-mounted cabinet: one candidate per battery-engine candidate for
 * units 1..k (or one per orientation when k = 0), ranked by composite score, best first.
 * @param input - The optimize body; `batteryWidth`/`batteryDepth`/`batteryHeight` are the shared slot size
 */
export function optimizeWallMountLayout(input: LayoutOptimizationInput): LayoutOptimizationResult {
  const room: RoomDimensionsInput = {
    length: input.room.length, width: input.room.width, height: input.room.height, doors: [],
    obstacles: (input.room.obstacles ?? []).map((o) => ({ x: o.x, y: o.y, width: o.width, depth: o.depth })),
  };
  const k = input.batteryCount - 1;
  const floor = k > 0 ? optimizeLayout({ ...input, batteryCount: k }) : null;
  const roomAnalysis = floor?.roomAnalysis
    ?? analyzeRoom(room, { batteryWidth: input.batteryWidth, batteryDepth: input.batteryDepth });
  const seeds: FloorSeed[] = floor
    ? floor.candidates.map((c) => ({ rotated: isTurned(c, input.batteryWidth), floor: c }))
    : [{ rotated: false, floor: null }, ...(input.batteryWidth === input.batteryDepth ? [] : [{ rotated: true, floor: null }])];
  const candidates = seeds
    .map((seed, i) => wallCandidate(input, room, roomAnalysis, seed, i + 1))
    .filter((c): c is LayoutCandidate => c !== null)
    .sort((a, b) => b.scores.composite - a.scores.composite);
  return { candidates, roomAnalysis, bestCandidate: candidates[0] ?? null };
}

function wallCandidate(
  input: LayoutOptimizationInput, room: RoomDimensionsInput,
  roomAnalysis: LayoutOptimizationResult["roomAnalysis"], seed: FloorSeed, n: number,
): LayoutCandidate | null {
  const rackW = seed.rotated ? input.batteryDepth : input.batteryWidth;
  const rackD = seed.rotated ? input.batteryWidth : input.batteryDepth;
  if (rackW > room.length || rackD > room.width) return null; // fitsRoomFootprint's geometry guard
  const s = WALL_CABINET_SIDE_CLEARANCE_M;
  // Rule 1: rear on y = 0 (front +y, drawn at rotation 0) or x = 0 (front +x, a quarter turn), far end of that wall.
  const wallPos: BatteryPosition = seed.rotated
    ? { x: 0, y: round3(Math.max(0, room.width - rackD - s)), z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 }
    : { x: round3(Math.max(0, room.length - rackW - s)), y: 0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 };
  const positions: BatteryPosition[] = [wallPos, ...(seed.floor?.positions ?? []).map((p, i) => ({
    ...p, rackId: `rack-${i + 2}`, rackIndex: i + 1, rowIndex: p.rowIndex + 1,
  }))];
  const placements: BatteryPlacement[] = positions.map((p) => ({
    x: p.x, y: p.y, width: rackW, depth: rackD, height: input.batteryHeight, label: p.rackId,
  }));
  const wall: WallUnit = { index: 0, front: seed.rotated ? "east" : "north" };
  // Rule 4: no floor unit under the cabinet or in its front working space.
  if (placements.slice(1).some((q) => intrudesWallUnitZone(placements[0], wall.front, q, input.systemVoltage))) return null;
  const enclosed = input.batteryUnits ? positions.slice(1).map((_, i) => ({ index: i + 1, front: wall.front })) : [];
  const violations = validateWithEnclosedUnits({ room, placements, systemVoltage: input.systemVoltage }, wall, enclosed);
  // Accessibility: the tighter of the cabinet's front space and the floor half's own aisle (its score × aisle width).
  const frontM = seed.rotated ? room.length - rackW : room.width - rackD;
  const floorAisleM = seed.floor ? seed.floor.scores.accessibility * IEEE_484.AISLE_WIDTH : Infinity;
  const base = scoreLayout(positions, violations, roomAnalysis.usableArea, rackW, rackD,
    Math.min(frontM, floorAisleM), input.weights);
  const scores = input.batteryUnits && seed.floor
    ? enclosedScores(base, { wallAdjacency: seed.floor.scores.wallAdjacency ?? 0 }) : base;
  return {
    id: `layout-${n}`, arrangement: seed.floor?.arrangement ?? roomAnalysis.recommendedArrangement,
    positions, rackCount: positions.length, requestedCount: input.batteryCount,
    batteriesPerRow: Math.round(positions.length / new Set(positions.map((p) => p.rowIndex)).size),
    scores, effectiveRackWidth: rackW, effectiveRackDepth: rackD, violations, isValid: violations.length === 0,
    floorLoadingKgM2: seed.floor?.floorLoadingKgM2 ?? null, // a wall cabinet puts no load on the floor
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
