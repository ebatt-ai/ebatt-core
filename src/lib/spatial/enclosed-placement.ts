/**
 * EBATT-629 (ENCLCLEAR, #1567): placement for a request that declares its battery units enclosed (`batteryUnits`).
 * Rows stand back-to-wall (C2): rears ENCLOSED_REAR_GAP_M off y = 0 facing +y, or off x = 0 facing +x when turned, the
 * units abutting from WALL_CABINET_SIDE_CLEARANCE_M off the end wall (door swing, the EBATT-614 judgement). A further
 * row stands behind the previous row's front working space, facing the same way. Two slot orders per facing: the
 * rear-wall row first, or nearest first (premise 9). Replaces generateCandidates for declared requests only
 * (layout-optimizer.ts optimizeLayout); the open-rack placers are untouched. Pure: no D1, no KV.
 * S4: the composers pass the cabinet's centre as the anchor (nearest-the-cabinet order and the proximity term) and
 * force the cabinet's facing.
 */
import { analyzeRoom } from "./room-analysis";
import { avoidObstacles } from "./obstacle-placement";
import { scoreLayout } from "./scoring";
import { enclosedScores, proximity, wallAdjacency } from "./enclosed-scoring";
import { ENCLOSED_REAR_GAP_M, frontClearDepthM, validateWithEnclosedUnits } from "./enclosed-rules";
import { WALL_CABINET_SIDE_CLEARANCE_M, wallUnitWorkingSpaceM, type WallUnitFront } from "./wall-mount-rules";
import { IEEE_484, MAX_DESIGN_BATTERY_COUNT } from "./constants";
import type { BatteryPlacement, RoomDimensionsInput } from "./schemas";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationInput, LayoutOptimizationResult } from "./types";

/** JUDGEMENT: bounds the slot grid for tiny-footprint bodies (the schema sets no minimum footprint). */
const ENCLOSED_SLOT_CAP = 4 * MAX_DESIGN_BATTERY_COUNT;
const EPS_M = 0.001;
type SlotOrder = "wall-first" | "nearest";

/** S4: `anchor` = the equipment cabinet's centre (proximity ordering and term); `turned` forces one facing (DP2). */
export interface EnclosedLayoutOptions { anchor?: { x: number; y: number }; turned?: boolean }

/**
 * Optimize a layout whose battery units are declared enclosed: one candidate per facing × slot order, deduped on
 * facing and positions, ranked by composite score, best first.
 * @param input - The optimize body; `batteryUnits` is set
 * @param opts - The composers' anchor and forced facing; none for a plain body
 */
export function optimizeEnclosedLayout(
  input: LayoutOptimizationInput, opts: EnclosedLayoutOptions = {},
): LayoutOptimizationResult {
  const room: RoomDimensionsInput = {
    length: input.room.length, width: input.room.width, height: input.room.height, doors: [],
    obstacles: (input.room.obstacles ?? []).map((o) => ({ x: o.x, y: o.y, width: o.width, depth: o.depth })),
  };
  const roomAnalysis = analyzeRoom(room, { batteryWidth: input.batteryWidth, batteryDepth: input.batteryDepth });
  const turns = opts.turned !== undefined ? [opts.turned] // DP2: the cabinet's quarter-turn
    : input.batteryWidth === input.batteryDepth ? [false] : [false, true]; // a square unit has one facing
  const seen = new Set<string>();
  const candidates: LayoutCandidate[] = [];
  for (const turned of turns) {
    for (const order of ["wall-first", "nearest"] as const) {
      const n = candidates.length + 1;
      const c = enclosedCandidate(input, room, roomAnalysis.usableArea, turned, order, n, opts.anchor);
      const key = c ? `${turned}:${JSON.stringify(c.positions)}` : ""; // per facing: positions omit the footprint
      if (c && !seen.has(key)) { seen.add(key); candidates.push(c); }
    }
  }
  candidates.sort((a, b) => b.scores.composite - a.scores.composite);
  return { candidates, roomAnalysis, bestCandidate: candidates[0] ?? null };
}

/** Every slot of the back-to-wall grid in fill order. Row 0 when it fits; a later row only with its front space. */
export function enclosedSlots(
  room: { length: number; width: number }, rackW: number, rackD: number, turned: boolean, systemVoltage: number,
): BatteryPosition[] {
  const [alongLen, outLen, unitA, unitO] = turned
    ? [room.width, room.length, rackD, rackW] : [room.length, room.width, rackW, rackD];
  const end = WALL_CABINET_SIDE_CLEARANCE_M;
  const perRow = Math.max(0, Math.floor((alongLen - 2 * end + EPS_M) / unitA));
  const pitch = unitO + wallUnitWorkingSpaceM(systemVoltage);
  const slots: BatteryPosition[] = [];
  for (let r = 0; ENCLOSED_REAR_GAP_M + r * pitch + (r === 0 ? unitO : pitch) <= outLen + EPS_M; r++) {
    for (let i = 0; i < perRow && slots.length < ENCLOSED_SLOT_CAP; i++) {
      const a = round3(end + i * unitA);
      const o = round3(ENCLOSED_REAR_GAP_M + r * pitch);
      slots.push({ x: turned ? o : a, y: turned ? a : o, z: 0, rackId: `rack-${slots.length + 1}`,
        rackIndex: slots.length, rowIndex: r });
    }
    if (slots.length >= ENCLOSED_SLOT_CAP) break;
  }
  return slots;
}

/** `slots` nearest `anchor` first (default: the first slot's centre); "wall-first" keeps row order. Ties: fill order. */
function ordered(
  slots: BatteryPosition[], rackW: number, rackD: number, order: SlotOrder, anchor?: { x: number; y: number },
): BatteryPosition[] {
  if (slots.length === 0) return slots;
  const a = anchor ?? { x: slots[0].x + rackW / 2, y: slots[0].y + rackD / 2 };
  return slots.map((p, i) => ({ p, i, d: Math.hypot(p.x + rackW / 2 - a.x, p.y + rackD / 2 - a.y) }))
    .sort((u, v) => (order === "wall-first" ? u.p.rowIndex - v.p.rowIndex : 0) || u.d - v.d || u.i - v.i)
    .map((u) => u.p);
}

function enclosedCandidate(
  input: LayoutOptimizationInput, room: RoomDimensionsInput, usableArea: number, turned: boolean,
  order: SlotOrder, n: number, anchor?: { x: number; y: number },
): LayoutCandidate | null {
  const rackW = turned ? input.batteryDepth : input.batteryWidth;
  const rackD = turned ? input.batteryWidth : input.batteryDepth;
  if (rackW > room.length || rackD > room.width) return null; // layout-optimizer.ts fitsRoomFootprint's guard
  const slots = ordered(enclosedSlots(room, rackW, rackD, turned, input.systemVoltage), rackW, rackD, order, anchor);
  const positions = avoidObstacles(slots, room.obstacles, rackW, rackD, input.batteryCount);
  if (positions.length === 0) return null;
  const front: WallUnitFront = turned ? "east" : "north";
  const placements: BatteryPlacement[] = positions.map((p) => ({
    x: p.x, y: p.y, width: rackW, depth: rackD, height: input.batteryHeight, label: p.rackId,
  }));
  const units = positions.map((_, index) => ({ index, front }));
  const violations = validateWithEnclosedUnits({ room, placements, systemVoltage: input.systemVoltage }, null, units);
  // C4: accessibility is the front working space (min clear depth ÷ required), in scoreLayout's aisle units
  // (the enclosure-layout.ts:79 conversion).
  const need = wallUnitWorkingSpaceM(input.systemVoltage);
  const ratio = Math.min(1, ...units.map((u) => frontClearDepthM(room, placements, u.index, front) / need));
  const base = scoreLayout(positions, violations, usableArea, rackW, rackD, ratio * IEEE_484.AISLE_WIDTH, input.weights);
  const scores = enclosedScores(base, { wallAdjacency: wallAdjacency(positions, front, ENCLOSED_REAR_GAP_M),
    proximity: anchor ? proximity(positions, rackW, rackD, anchor, room) : undefined });
  const rows = new Set(positions.map((p) => p.rowIndex)).size;
  return {
    id: `layout-${n}`, arrangement: rows === 1 ? "LINEAR" : "ISLAND", positions, rackCount: positions.length,
    requestedCount: input.batteryCount, batteriesPerRow: Math.round(positions.length / rows), scores,
    effectiveRackWidth: rackW, effectiveRackDepth: rackD, violations, isValid: violations.length === 0,
    floorLoadingKgM2: input.unitWeightKg != null ? Math.round((input.unitWeightKg / (rackW * rackD)) * 10) / 10 : null,
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
