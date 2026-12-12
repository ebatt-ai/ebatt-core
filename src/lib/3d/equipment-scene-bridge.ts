/**
 * Equipment scene bridge (EBATT-593 Sprint 4; DSC-P4; PRD v2 §4.4; plan §R3):
 * (spatial LayoutCandidate + P2 RackElevation + house profile + catalogue rows)
 * → exactly ONE `kind: "equipmentRack"` unit plus SceneData.equipmentRack. Third
 * instantiation of the rack/dc bridge pattern. Scope fence: one equipment rack
 * per scene; positions beyond the first are ignored.
 * EBATT-619 (#1505): every unit is drawn on its validated footprint (scene-frame.ts).
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { LayoutCandidate } from "../../lib/spatial/types";
import { PROVISION_CONTROLLER_IDS, type PowerComponentInput } from "../../lib/components/types";
import type { EquipmentRackProfile, RackElevation, RuSlottingDemand } from "../../lib/calculations/shared/ru-slotting-types";
import { enclosureToCabinetData } from "./dc-scene-bridge";
import { optimizerCornerToSceneCentre, validatedSlotOf } from "./scene-frame";
import type {
  EquipmentControllerSummary, EquipmentRackSceneData, EquipmentRectifierModuleSummary, EquipmentSlotSceneData,
  PositionedCabinet, SceneData,
} from "./scene-types";

/** House profiles drawn wall-mounted: their plinthMm is the mounting height
 *  (equipment-rack-profiles.ts WALL_MOUNT_HEIGHT_MM), never a plinth block. */
export const WALL_MOUNTED_PROFILE_IDS: readonly string[] = ["wall-12u-600"];

/** The slot the spatial optimizer places: the cabinet footprint, with the cabinet top
 *  above the floor as its height (for the wall cabinet, the mount height is included). */
export function equipmentSlotM(profile: EquipmentRackProfile): { widthM: number; depthM: number; heightM: number } {
  return { widthM: profile.widthMm / 1000, depthM: profile.depthMm / 1000, heightM: profile.heightMm / 1000 };
}

function bodyHeightMm(profile: EquipmentRackProfile): number {
  return WALL_MOUNTED_PROFILE_IDS.includes(profile.id) ? profile.heightMm - profile.plinthMm : profile.heightMm;
}

/** RackElevation + profile + rows → the unit payload. Throws RangeError when a slot's
 *  row is missing, or a sub-rack row lacks module_slots (P2's checkRuSlottingInputs
 *  refuses that input, so a returned sub-rack slot always has it). `moduleComponentId`
 *  (EBATT-602) adds `moduleDepthM` to sub-rack slots when it names a rectifier_module row
 *  with a depth_mm; a missing or foreign id omits it and never throws. */
export function equipmentRackSceneData(
  elevation: RackElevation, profile: EquipmentRackProfile, components: readonly PowerComponentInput[],
  moduleComponentId?: string, // EBATT-602: the derived module; absent ⇒ no moduleDepthM (every pre-existing caller)
): EquipmentRackSceneData {
  const byId = new Map(components.map((c) => [c.id, c]));
  const moduleRow = moduleComponentId === undefined ? undefined : byId.get(moduleComponentId);
  // The rectifierModuleSummary rule: only a rectifier_module row counts; never throws.
  const moduleDepthMm = moduleRow?.component_type === "rectifier_module" ? moduleRow.depth_mm : null;
  const slots = elevation.slots.map((s): EquipmentSlotSceneData => {
    const row = byId.get(s.componentId);
    if (!row) throw new RangeError(`equipment bridge: no catalogue row for ${s.componentId}`);
    if (s.modulesFitted !== undefined && row.module_slots === null) {
      throw new RangeError(`equipment bridge: sub-rack ${s.componentId} has no module_slots`);
    }
    return {
      startRu: s.startRu, ruHeight: s.ruHeight, componentId: s.componentId, componentType: s.componentType,
      label: s.label, modelNumber: row.model_number,
      depthM: row.depth_mm === null ? null : row.depth_mm / 1000,
      // The guard above makes module_slots non-null whenever modulesFitted is set.
      ...(s.modulesFitted !== undefined ? {
        modulesFitted: s.modulesFitted, moduleSlots: row.module_slots as number,
        ...(moduleDepthMm !== null ? { moduleDepthM: moduleDepthMm / 1000 } : {}),
      } : {}),
      reviewStatus: row.review_status,
    };
  });
  const wallMounted = WALL_MOUNTED_PROFILE_IDS.includes(profile.id);
  return {
    profileId: profile.id, profileName: profile.name, heightM: bodyHeightMm(profile) / 1000,
    widthM: profile.widthMm / 1000, depthM: profile.depthMm / 1000, plinthM: profile.plinthMm / 1000,
    wallMounted, usableRu: profile.usableRu, slots, freeRu: elevation.freeRu, reviewStatus: elevation.reviewStatus,
  };
}

/** The derived-demand fields the summaries need (EBATT-601; EBATT-603 adds the optional sub-rack id).
 *  `RuSlottingBody["demand"]["derived"]` (zod-inferred, src/lib/calculations/shared/ru-slotting-schemas.ts)
 *  is assignable to it. */
export type EquipmentDerivedDemand =
  Pick<NonNullable<RuSlottingDemand["derived"]>, "moduleComponentId" | "redundancy"> &
  Partial<Pick<NonNullable<RuSlottingDemand["derived"]>, "subrackComponentId">>;

/** The derived module's identity; undefined without derived demand, with no module fitted, or when no
 *  rectifier_module row has that id. Never throws: the BOM line is display-only (EBATT-601). */
function rectifierModuleSummary(
  components: readonly PowerComponentInput[], moduleCount: number, derived: EquipmentDerivedDemand | undefined,
): EquipmentRectifierModuleSummary | undefined {
  if (!derived || moduleCount <= 0) return undefined;
  const row = components.find((c) => c.id === derived.moduleComponentId && c.component_type === "rectifier_module");
  return row ? {
    componentId: row.id, modelNumber: row.model_number, name: row.name,
    reviewStatus: row.review_status, redundancy: derived.redundancy,
  } : undefined;
}

/** EBATT-603: the derived shelf's controller, from its row's controller_provision only. Undefined
 *  without derived demand naming the sub-rack, with no module fitted, with an unknown provision, or
 *  when a 'slot'/'external' shelf's controller row is not among `components` (validateEquipmentDesignForm
 *  adds it); BomPanel then keeps SYSTEM_CONTROLLER_ADVISORY. Never throws. */
function controllerSummary(
  components: readonly PowerComponentInput[], moduleCount: number, derived: EquipmentDerivedDemand | undefined,
): EquipmentControllerSummary | undefined {
  if (!derived?.subrackComponentId || moduleCount <= 0) return undefined;
  const shelf = components.find((c) => c.id === derived.subrackComponentId && c.component_type === "subrack");
  const provision = shelf?.controller_provision;
  if (!shelf || provision === undefined) return undefined;
  if (provision === "integrated") return { provision, subrackName: shelf.name };
  const row = components.find((c) => c.id === PROVISION_CONTROLLER_IDS[provision] && c.component_type === "controller");
  return row
    ? { provision, componentId: row.id, modelNumber: row.model_number, name: row.name, reviewStatus: row.review_status }
    : undefined;
}

/** Elevation + candidate → one `equipmentRack` unit and `SceneData.equipmentRack`; throws
 *  RangeError on an empty candidate, a profile mismatch, a missing row or a non-positive
 *  profile dimension. `derived` (EBATT-601) adds `equipmentRack.rectifierModule`; with
 *  `derived.subrackComponentId`, also `equipmentRack.controller` (EBATT-603). Without `derived`
 *  the summary is unchanged. */
export function bridgeEquipmentElevationToScene(
  candidate: LayoutCandidate,
  room: { length: number; width: number; height: number },
  elevation: RackElevation,
  profile: EquipmentRackProfile,
  components: readonly PowerComponentInput[],
  roomAnalysis: RoomAnalysis,
  derived?: EquipmentDerivedDemand, // EBATT-601: absent ⇒ no rectifierModule (every pre-existing caller)
): SceneData {
  const pos = candidate.positions[0];
  if (!pos) throw new RangeError("equipment bridge: the candidate has no position");
  if (elevation.profileId !== profile.id) throw new RangeError(`equipment bridge: elevation profile ${elevation.profileId} != ${profile.id}`);
  const elevationData = equipmentRackSceneData(elevation, profile, components, derived?.moduleComponentId);
  // Rotation operand: the slot width the optimizer placed (the dc-bridge D1 analogue).
  const slot = equipmentSlotM(profile);
  const rotated = candidate.effectiveRackWidth !== candidate.effectiveRackDepth &&
    Math.abs(candidate.effectiveRackWidth - slot.widthM) > 0.001;
  // Panel-seam data only (BomPanel / DrawingsPanel); `role` is not read by enclosureToCabinetData.
  const data = enclosureToCabinetData({
    role: "battery", heightMm: bodyHeightMm(profile), widthMm: profile.widthMm, depthMm: profile.depthMm,
    description: profile.name,
  });
  if (data === null) throw new RangeError(`equipment bridge: profile ${profile.id} has a non-positive dimension`);
  const violations = candidate.violations.filter((v) => v.placementIndex === pos.rackIndex);
  const centre = optimizerCornerToSceneCentre(pos, validatedSlotOf(candidate), room); // #1505: wall or floor
  const unit: PositionedCabinet = {
    kind: "equipmentRack", elevation: elevationData,
    position: { x: centre.x, y: elevationData.wallMounted ? elevationData.plinthM : 0, z: centre.z },
    rotation: rotated ? Math.PI / 2 : 0, data, isCompliant: violations.length === 0, violations,
    rackId: pos.rackId, batteryCount: 0,
  };
  const { id, profileId, templateId, usedRu, freeRu, totalWeightKg, totalHeatW, moduleCount, subrackCount,
    rectifierKwInstalled, reviewStatus, dataGaps } = elevation;
  const rectifierModule = rectifierModuleSummary(components, moduleCount, derived);
  const controller = controllerSummary(components, moduleCount, derived);
  return {
    room, cabinets: [unit], roomAnalysis, bestCandidateId: candidate.id,
    equipmentRack: { elevationId: id, profileId, templateId, usedRu, freeRu, totalWeightKg, totalHeatW,
      moduleCount, subrackCount, rectifierKwInstalled, reviewStatus, dataGaps,
      ...(rectifierModule ? { rectifierModule } : {}), ...(controller ? { controller } : {}) },
  };
}
