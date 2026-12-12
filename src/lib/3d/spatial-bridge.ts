/**
 * Spatial-to-3D bridge — converts LayoutOptimizationResult from the spatial
 * engine (POST /api/v1/spatial/optimize) into renderable 3D scene data.
 *
 * Each rack position from the spatial engine becomes one cabinet in 3D.
 * Coordinate mapping: optimizer corner + half the validated slot → Three.js footprint centre (scene-frame.ts).
 * Room is centered at Three.js origin.
 */
import {
  selectCabinetTemplate,
  computeMaxBatteries,
  DEFAULT_CLEARANCES,
  type CabinetTemplate,
} from "./cabinet-templates";
import { computeLayout } from "./layout-calculator";
import { optimizerCornerToSceneCentre, validatedSlotOf } from "./scene-frame";
import processBatterySystemData from "./process-battery-system";
import type {
  LayoutOptimizationResult,
  LayoutCandidate,
} from "../../lib/spatial/types";
import type { ClearanceViolation } from "../../lib/spatial/clearance-validator";
import type { RoomAnalysis } from "../../../generated/types";
export type {
  RackUnitSceneData,
  RackConfigSceneSummary,
  DcEnclosureSceneInfo,
  DcSystemSceneSummary,
  ChargerEnvelopeSceneSummary,
  PositionedCabinet,
  BatteryOverflow,
  SceneData,
} from "./scene-types";
import type { PositionedCabinet, SceneData } from "./scene-types";

/** EBATT-632 (C3, D1): true iff the server placed this candidate's floor-run units under the enclosed rule. ENCLCLEAR
 *  adds `scores.wallAdjacency` to every candidate of a declared (`batteryUnits`) request that places an enclosed unit
 *  and to no other; a declared `firstUnit` body with k = 0 carries none (ADR-043 "Scoring"; LayoutScores). Pinned
 *  against the in-process engines (enclosed-client-rule.test.ts test 1). */
export function placedEnclosed(candidate: Pick<LayoutCandidate, "scores">): boolean {
  return candidate.scores.wallAdjacency !== undefined;
}

/**
 * Bridges spatial engine output to 3D scene data.
 *
 * @param candidate - Selected layout candidate from spatial engine
 * @param room - Room dimensions (meters)
 * @param battery - Battery dimensions in mm (width, height, depth)
 * @param batteryCount - Total battery count
 * @param roomAnalysis - Room analysis from spatial engine
 * @param cabinetOverride - Optional D1-sourced cabinet (skips auto-select)
 * @param clearances - Optional clearance overrides (e.g. above_terminals)
 * @returns SceneData ready for 3D rendering
 */
export function bridgeCandidateToScene(
  candidate: LayoutCandidate,
  room: { length: number; width: number; height: number },
  battery: { width: number; height: number; depth: number },
  batteryCount: number,
  roomAnalysis: RoomAnalysis,
  cabinetOverride?: CabinetTemplate,
  clearances?: Partial<typeof DEFAULT_CLEARANCES>,
): SceneData {
  const cabinetTemplate = cabinetOverride ?? selectCabinetTemplate(
    battery.width,
    battery.height,
    battery.depth,
  );

  const mergedClearances = clearances
    ? { ...DEFAULT_CLEARANCES, ...clearances }
    : DEFAULT_CLEARANCES;

  // Compute max batteries per cabinet for overflow detection
  const maxPerCabinet = computeMaxBatteries(cabinetTemplate, battery, mergedClearances);
  const positionCount = candidate.positions.length;
  const totalCapacity = maxPerCabinet * positionCount;
  const placed = Math.min(batteryCount, totalCapacity);

  // Group violations by placementIndex for per-rack compliance
  const violationsByRack = new Map<number, ClearanceViolation[]>();
  for (const v of candidate.violations) {
    const existing = violationsByRack.get(v.placementIndex) ?? [];
    existing.push(v);
    violationsByRack.set(v.placementIndex, existing);
  }

  // Distribute batteries across positions
  const batteriesPerPosition = distributeBatteries(
    placed,
    positionCount,
    maxPerCabinet,
  );

  const enclosed = placedEnclosed(candidate); // EBATT-632 (C3)
  const cabinets: PositionedCabinet[] = candidate.positions.map((pos, i) => {
    const rackViolations = violationsByRack.get(pos.rackIndex) ?? [];
    const countForThis = batteriesPerPosition[i] ?? 0;

    // Compute layout for this cabinet's battery count
    const layoutResult = computeLayout({
      cabinet: cabinetTemplate,
      battery,
      clearances: clearances ? mergedClearances : undefined,
      totalBatteryCount: countForThis || 1,
    });

    // Rotation operand: the footprint width the caller placed (EBATT-619 D2) — the cabinet override's
    // width, which the cabinet path and the mechanical handshake send the optimizer; the battery width
    // when no override is given (the rack/DC differential callers pass the slot as `battery`).
    const placedWidthM = (cabinetOverride?.width ?? battery.width) / 1000;
    const isRotated =
      candidate.effectiveRackWidth !== candidate.effectiveRackDepth &&
      Math.abs(candidate.effectiveRackWidth - placedWidthM) > 0.001;

    const rotation = isRotated ? Math.PI / 2 : 0;

    // Optimizer corner → footprint centre (scene-frame.ts; #1505).
    const centre = optimizerCornerToSceneCentre(pos, validatedSlotOf(candidate), room);

    // Process raw layout data into meter-converted renderable data
    const processedData = processBatterySystemData(layoutResult.systemData);

    return {
      kind: "cabinet" as const,
      position: { x: centre.x, y: 0, z: centre.z },
      rotation,
      data: processedData,
      isCompliant: rackViolations.length === 0,
      violations: rackViolations,
      rackId: pos.rackId,
      batteryCount: countForThis,
      ...(enclosed ? { enclosed: true as const } : {}), // omit-never-null
    };
  });

  const sceneData: SceneData = {
    room,
    cabinets,
    roomAnalysis,
    bestCandidateId: candidate.id,
  };

  if (batteryCount > totalCapacity) {
    sceneData.batteryOverflow = {
      requested: batteryCount,
      placed,
      shortfall: batteryCount - placed,
      maxPerCabinet,
    };
  }

  return sceneData;
}

/**
 * Distributes batteries evenly across positions, capping at maxPerCabinet.
 *
 * Exported so consumers that UNDO part of a distribution — `applyChargerEnvelope`
 * (EBATT-405) redistributes the charger slot's batteries across the remaining
 * cabinets — land on exactly the counts this function would have produced for
 * the same total over the smaller position count, instead of inventing a second
 * fill convention. Any residual that does not fit is `total - sum(result)` and
 * remains the caller's to report.
 */
export function distributeBatteries(
  total: number,
  positionCount: number,
  maxPerCabinet: number,
): number[] {
  if (positionCount === 0) return [];
  const base = Math.min(Math.floor(total / positionCount), maxPerCabinet);
  let remainder = total - base * positionCount;
  return Array.from({ length: positionCount }, () => {
    if (remainder > 0) {
      const extra = Math.min(1, maxPerCabinet - base);
      remainder -= extra;
      return base + extra;
    }
    return base;
  });
}

/**
 * Bridges the full optimization result — returns SceneData for the best candidate.
 * Use bridgeCandidateToScene for switching between candidates.
 */
export function bridgeSpatialToScene(
  result: LayoutOptimizationResult,
  battery: { width: number; height: number; depth: number },
  batteryCount: number,
  roomHeight: number,
  cabinetOverride?: CabinetTemplate,
  clearances?: Partial<typeof DEFAULT_CLEARANCES>,
): SceneData | null {
  if (!result.bestCandidate || result.candidates.length === 0) {
    return null;
  }

  // Infer room dimensions from the first candidate's positions
  const room = {
    length: Math.max(
      ...result.candidates[0].positions.map((p) => p.x),
      result.candidates[0].effectiveRackWidth,
    ) * 1.5,
    width: Math.max(
      ...result.candidates[0].positions.map((p) => p.y),
      result.candidates[0].effectiveRackDepth,
    ) * 1.5,
    height: roomHeight,
  };

  return bridgeCandidateToScene(
    result.bestCandidate,
    room,
    battery,
    batteryCount,
    result.roomAnalysis,
    cabinetOverride,
    clearances,
  );
}
