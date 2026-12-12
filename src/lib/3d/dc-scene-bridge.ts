/**
 * DC scene bridge (EBATT-306 Sprint 2) — converts (spatial LayoutCandidate
 * + DcRecommendedSystemPayload) into renderable SceneData: 1–2 role-tagged,
 * true-dimension, battery-empty enclosure cabinets plus the dcSystem
 * summary. DC-mode sibling of bridgeCandidateToScene (spatial-bridge.ts) —
 * the EBATT-301 rack-scene-bridge pattern, second instantiation.
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { LayoutCandidate } from "../../lib/spatial/types";
import type { DcRecommendOptionPayload } from "../../lib/dc-systems/types";
import { pricedPick } from "../../lib/dc-systems/pick-price";
import { computeLayout } from "./layout-calculator";
import { optimizerCornerToSceneCentre, validatedSlotOf } from "./scene-frame";
import processBatterySystemData from "./process-battery-system";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "./cabinet-templates";
import type { BatterySystemData } from "./battery-system-schema";
import type {
  DcEnclosureSceneInfo,
  DcSystemSceneSummary,
  PositionedCabinet,
  SceneData,
} from "./spatial-bridge";

/** Rendering constant (visual judgement, NOT engineering data — the
 *  RACK_SCENE posture, rack-scene-bridge.ts L17–18): the catalog carries no
 *  enclosure wall thickness. */
export const DC_ENCLOSURE_WALL_MM = 2;

/** Placeholder battery for computeLayout's systemData seam. Never rendered:
 *  every DC cabinet commits batteryCount: 0, which SpatialCabinet passes as
 *  targetBatteryCount (L123) and Batteries clamps to zero meshes (L48–49). */
const DC_PLACEHOLDER_BATTERY_MM = { width: 100, height: 100, depth: 100 };

/** Catalog H/W/D → render order, charger first; 0-dim enclosures dropped
 *  (§2.5 — battery enclosure only, in practice; defensive for both). */
export function dcEnclosures(
  rec: DcRecommendOptionPayload,
): DcEnclosureSceneInfo[] {
  const sys = rec.system;
  const entries: DcEnclosureSceneInfo[] = [
    {
      role: "charger",
      heightMm: sys.chargerEnclosureHeightMm,
      widthMm: sys.chargerEnclosureWidthMm,
      depthMm: sys.chargerEnclosureDepthMm,
      description: sys.chargerEnclosureDescription,
    },
    {
      role: "battery",
      heightMm: sys.batteryEnclosureHeightMm,
      widthMm: sys.batteryEnclosureWidthMm,
      depthMm: sys.batteryEnclosureDepthMm,
      description: sys.batteryEnclosureDescription,
    },
  ];
  return entries.filter((e) => e.heightMm > 0 && e.widthMm > 0 && e.depthMm > 0);
}

/** Enclosure → pseudo-template (rack-scene-bridge.ts L100–107 pattern).
 *  Null when any dim ≤ 0. */
export function dcEnclosureTemplate(
  e: DcEnclosureSceneInfo,
): CabinetTemplate | null {
  if (e.heightMm <= 0 || e.widthMm <= 0 || e.depthMm <= 0) return null;
  return {
    name: e.description,
    type: "floor_standing",
    width: e.widthMm,
    height: e.heightMm,
    depth: e.depthMm,
    wall_thickness: DC_ENCLOSURE_WALL_MM,
  };
}

/**
 * Enclosure → renderable BatterySystemData at TRUE catalog dims (EBATT-405
 * Sprint 2 — extracted verbatim from bridgeDcCandidateToScene's inline steps,
 * behaviour-neutral, so sector-wiring reuses it instead of duplicating).
 *
 * `totalBatteryCount: 1` is panel-seam data only — it is the PositionedCabinet's
 * own `batteryCount: 0` that makes the unit render battery-empty (see the
 * placeholder-battery note on DC_PLACEHOLDER_BATTERY_MM above).
 *
 * Returns null when any enclosure dim is ≤ 0 (the dcEnclosureTemplate guard).
 */
export function enclosureToCabinetData(
  e: DcEnclosureSceneInfo,
  clearances?: Partial<typeof DEFAULT_CLEARANCES>,
): BatterySystemData | null {
  const template = dcEnclosureTemplate(e);
  if (template === null) return null;
  const layoutResult = computeLayout({
    cabinet: template,
    battery: DC_PLACEHOLDER_BATTERY_MM,
    clearances,
    totalBatteryCount: 1,
  });
  return processBatterySystemData(layoutResult.systemData);
}

/**
 * DC sibling of bridgeRackCandidateToScene: positions[i] → enclosures[i]
 * rendered at TRUE dims as `kind: "dcEnclosure"` with its `role`; violation
 * grouping and the scene-frame.ts corner→centre mapping, as
 * bridgeCandidateToScene. Precondition
 * (enforced by the caller, spec §4.4): candidate.positions.length >=
 * enclosures.length. Extra positions are ignored (never rendered).
 * Populates SceneData.dcSystem. A stored pick whose vintage has aged by `now`
 * is withheld (OD-37 at read time, EBATT-709): its price fields are then null
 * and the BOM prints the withheld form. The stored JSON is not rewritten.
 */
export function bridgeDcCandidateToScene(
  candidate: LayoutCandidate,
  room: { length: number; width: number; height: number },
  rec: DcRecommendOptionPayload,
  roomAnalysis: RoomAnalysis,
  clearances?: Partial<typeof DEFAULT_CLEARANCES>,
  now: Date = new Date(),
): SceneData {
  const enclosures = dcEnclosures(rec);

  // Group violations by placementIndex for per-cabinet compliance
  // (byte-convention-identical to bridgeCandidateToScene L154–160).
  const violationsByRack = new Map<number, LayoutCandidate["violations"]>();
  for (const v of candidate.violations) {
    const existing = violationsByRack.get(v.placementIndex) ?? [];
    existing.push(v);
    violationsByRack.set(v.placementIndex, existing);
  }

  // Rotation operands are the conservative slot dims the optimizer placed
  // (D1 — the rack-bridge L165–168 analogue). Slots are uniform: one
  // rotation fits all.
  const slotWidthM = Math.max(...enclosures.map((e) => e.widthMm)) / 1000;
  const isRotated =
    candidate.effectiveRackWidth !== candidate.effectiveRackDepth &&
    Math.abs(candidate.effectiveRackWidth - slotWidthM) > 0.001;
  const rotation = isRotated ? Math.PI / 2 : 0;

  const cabinets: PositionedCabinet[] = candidate.positions
    .slice(0, enclosures.length)
    .flatMap((pos, i): PositionedCabinet[] => {
      // Non-null by construction — dcEnclosures dropped degenerate dims
      // (D2); the skip is defensive only. Panel-seam data only
      // (BomPanel/DrawingsPanel §2.4 seam); the placeholder battery never
      // renders (batteryCount: 0 clamp above).
      const data = enclosureToCabinetData(enclosures[i], clearances);
      if (data === null) return [];
      const cabinetViolations = violationsByRack.get(pos.rackIndex) ?? [];

      // Optimizer corner → slot centre (scene-frame.ts; #1505).
      const centre = optimizerCornerToSceneCentre(pos, validatedSlotOf(candidate), room);
      return [
        {
          kind: "dcEnclosure" as const,
          role: enclosures[i].role,
          position: { x: centre.x, y: 0, z: centre.z },
          rotation,
          data,
          isCompliant: cabinetViolations.length === 0,
          violations: cabinetViolations,
          rackId: pos.rackId,
          batteryCount: 0,
        },
      ];
    });

  const priced = pricedPick(rec, now);
  const dcSystem: DcSystemSceneSummary = {
    systemId: rec.system.id,
    genericSystemId: rec.genericSystemId,
    vendorDescription: rec.system.vendorDescription,
    enclosures,
    estimatedLandedCost: priced?.estimatedLandedCost ?? null,
    landedCostCurrency: priced?.landedCostCurrency ?? null,
    typicalHeatLoadW: rec.typicalHeatLoadW,
    reviewStatus: rec.reviewStatus,
    dataVintage: rec.dataVintage,
    priceIndicative: true,
  };

  return { room, cabinets, roomAnalysis, bestCandidateId: candidate.id, dcSystem };
}
