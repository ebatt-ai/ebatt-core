/**
 * Rack scene bridge (EBATT-301 Sprint 2) — converts (spatial LayoutCandidate
 * + RackConfigCandidate + open-frame CabinetRow) into renderable SceneData
 * with per-tier battery seating. Rack-mode sibling of bridgeCandidateToScene
 * (spatial-bridge.ts): same position/rotation/violation mapping, plus the
 * rack payload that diverts rendering to OpenRack (Sprint 3).
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { LayoutCandidate } from "../../lib/spatial/types";
import type { RackConfigCandidate } from "../../lib/calculations/shared/rack-config-types";
import { parseTierDepthPositions, type CabinetRow } from "../../lib/cabinets/types";
import { computeLayout } from "./layout-calculator";
import { optimizerCornerToSceneCentre, validatedSlotOf } from "./scene-frame";
import processBatterySystemData from "./process-battery-system";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "./cabinet-templates";
import type { PositionedCabinet, SceneData, RackUnitSceneData } from "./spatial-bridge";

/** Rendering-model constants (visual judgement, NOT engineering data — the
 *  MAX_DESIGN_BATTERY_COUNT posture, spatial/constants.ts L52–60). */
export const RACK_SCENE = {
  /** Bottom deck top-surface height (typical open-rack base rail). */
  PLINTH_M: 0.1,
  /** Corner-post square cross-section. */
  POST_SECTION_M: 0.06,
  /** Rendered tier-deck thickness. */
  DECK_THICKNESS_M: 0.04,
  /** Rendered side-rail square cross-section. */
  RAIL_SECTION_M: 0.03,
  /** Inter-battery gap along rails. MIRRORS RACK_ENGINE.UNIT_GAP_MM (10 mm,
   *  engine-rack-config.ts L27) — that module is `import "server-only"` and
   *  must not be imported here; keep in sync by comment + unit test. */
  UNIT_GAP_M: 0.01,
} as const;

/** Deck top-surface elevations, bottom-up: PLINTH_M + t * tierSpacingM. */
export function computeTierDeckElevations(
  tierCount: number,
  tierSpacingM: number,
): number[] {
  return Array.from(
    { length: tierCount },
    (_, t) => RACK_SCENE.PLINTH_M + t * tierSpacingM,
  );
}

/** Deterministic seating: batteries split across racks with the even-split
 *  convention of distributeBatteries (spatial-bridge.ts L190), then within a
 *  rack filled bottom-up capped by perTierCapacity[t] (low center of gravity).
 *  Returns perRack[r][t]; Σ = min(totalCount, racksNeeded * rackCapacity). */
export function distributeRackBatteries(
  totalCount: number,
  racksNeeded: number,
  perTierCapacity: number[],
): number[][] {
  const rackCapacity = perTierCapacity.reduce((a, b) => a + b, 0);
  if (racksNeeded === 0 || rackCapacity === 0) return [];
  const placed = Math.min(totalCount, racksNeeded * rackCapacity);
  // Even split across racks (distributeBatteries convention, spatial-bridge.ts L190).
  const base = Math.min(Math.floor(placed / racksNeeded), rackCapacity);
  let remainder = placed - base * racksNeeded;
  return Array.from({ length: racksNeeded }, () => {
    const extra = remainder > 0 ? Math.min(1, rackCapacity - base) : 0;
    remainder -= extra;
    let toSeat = base + extra;
    // Bottom-up tier fill: low center of gravity, deterministic.
    return perTierCapacity.map((cap) => {
      const seated = Math.min(cap, toSeat);
      toSeat -= seated;
      return seated;
    });
  });
}

/**
 * Rack-mode sibling of bridgeCandidateToScene (spatial-bridge.ts L88):
 * same position/rotation/violation mapping, plus the rack payload.
 *
 * @param candidate - Selected layout candidate from spatial engine (racks placed as units)
 * @param room - Room dimensions (meters)
 * @param batteryMm - Battery dimensions in mm (width, height, depth)
 * @param batteryCount - Total battery count requested
 * @param roomAnalysis - Room analysis from spatial engine
 * @param config - Chosen rack configuration from the rack engine
 * @param frame - Open-frame catalog row the configuration was enumerated from
 * @param clearances - Optional clearance overrides (e.g. above_terminals)
 * @returns SceneData ready for 3D rendering (rack/rackConfig fields populated)
 */
export function bridgeRackCandidateToScene(
  candidate: LayoutCandidate,
  room: { length: number; width: number; height: number },
  batteryMm: { width: number; height: number; depth: number },
  batteryCount: number,
  roomAnalysis: RoomAnalysis,
  config: RackConfigCandidate,
  frame: CabinetRow,
  clearances?: Partial<typeof DEFAULT_CLEARANCES>,
): SceneData {
  // Pseudo-template for the §2.4 panel seam (DrawingsPanel/BomPanel) — the
  // resulting `data` is valid meters-domain BatterySystemData but is never
  // rendered as a cabinet (the `rack` field diverts rendering).
  const rackTemplate: CabinetTemplate = {
    name: config.frameName,
    type: "floor_standing",
    width: frame.width_mm,
    height: frame.height_mm,
    depth: frame.depth_mm,
    wall_thickness: frame.wall_thickness_mm,
  };

  const mergedClearances = clearances
    ? { ...DEFAULT_CLEARANCES, ...clearances }
    : DEFAULT_CLEARANCES;

  // Distribution is indexed by placed positions (not config.racksNeeded) so a
  // tight room that placed fewer racks degrades into overflow correctly.
  const positionCount = candidate.positions.length;
  const perRack = distributeRackBatteries(
    batteryCount,
    positionCount,
    config.perTierCapacity,
  );
  const placed = perRack.reduce(
    (sum, tiers) => sum + tiers.reduce((a, b) => a + b, 0),
    0,
  );

  // Group violations by placementIndex for per-rack compliance
  // (byte-convention-identical to bridgeCandidateToScene L114–129).
  const violationsByRack = new Map<number, LayoutCandidate["violations"]>();
  for (const v of candidate.violations) {
    const existing = violationsByRack.get(v.placementIndex) ?? [];
    existing.push(v);
    violationsByRack.set(v.placementIndex, existing);
  }

  const tierSpacingM = config.tierSpacingMm / 1000;
  const tierDepthPositions =
    parseTierDepthPositions(frame) ?? config.tierDepthPositions;
  const tierDeckElevationsM = computeTierDeckElevations(
    config.tierCount,
    tierSpacingM,
  );
  const batteryM = {
    width: batteryMm.width / 1000,
    height: batteryMm.height / 1000,
    depth: batteryMm.depth / 1000,
  };

  const cabinets: PositionedCabinet[] = candidate.positions.map((pos, i) => {
    const rackViolations = violationsByRack.get(pos.rackIndex) ?? [];
    const perTierBatteryCounts =
      perRack[i] ?? config.perTierCapacity.map(() => 0);
    const countForThis = perTierBatteryCounts.reduce((a, b) => a + b, 0);

    // Compute layout for the panel seam data (same clearances handling as
    // the cabinet path, spatial-bridge.ts L136).
    const layoutResult = computeLayout({
      cabinet: rackTemplate,
      battery: batteryMm,
      clearances: clearances ? mergedClearances : undefined,
      totalBatteryCount: countForThis || 1,
    });

    // Rotation heuristic as bridgeCandidateToScene L142–146 — in rack mode
    // the placed unit is the rack, so the operand is the rack footprint (P3).
    const isRotated =
      candidate.effectiveRackWidth !== candidate.effectiveRackDepth &&
      Math.abs(candidate.effectiveRackWidth - config.footprint.rackWidthM) >
        0.001;

    const rotation = isRotated ? Math.PI / 2 : 0;

    // Optimizer corner → footprint centre (scene-frame.ts; #1505).
    const centre = optimizerCornerToSceneCentre(pos, validatedSlotOf(candidate), room);

    const processedData = processBatterySystemData(layoutResult.systemData);

    const rack: RackUnitSceneData = {
      frameId: config.frameId,
      frameName: config.frameName,
      frameHeightM: frame.height_mm / 1000,
      tierCount: config.tierCount,
      tierSpacingM,
      tierDepthPositions,
      unitsAlongLength: config.unitsAlongLength,
      tierDeckElevationsM,
      perTierBatteryCounts,
      batteryM,
      reviewStatus: frame.review_status,
    };

    return {
      kind: "openRack" as const,
      position: { x: centre.x, y: 0, z: centre.z },
      rotation,
      data: processedData,
      isCompliant: rackViolations.length === 0,
      violations: rackViolations,
      rackId: pos.rackId,
      batteryCount: countForThis,
      rack,
    };
  });

  const sceneData: SceneData = {
    room,
    cabinets,
    roomAnalysis,
    bestCandidateId: candidate.id,
    rackConfig: {
      configId: config.id,
      frameId: config.frameId,
      frameName: config.frameName,
      tierCount: config.tierCount,
      racksNeeded: config.racksNeeded,
      rackCapacity: config.rackCapacity,
      floorLoadingKgM2: config.floorLoadingKgM2,
      seismicRating: config.seismicRating,
      frameWeightKg: frame.frame_weight_kg,
      reviewStatus: frame.review_status,
    },
  };

  if (batteryCount > positionCount * config.rackCapacity) {
    sceneData.batteryOverflow = {
      requested: batteryCount,
      placed,
      shortfall: batteryCount - placed,
      maxPerCabinet: config.rackCapacity,
    };
  }

  return sceneData;
}
