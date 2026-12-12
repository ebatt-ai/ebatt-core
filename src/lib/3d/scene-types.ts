/**
 * Scene unit / scene-data types (ADR-024). Moved verbatim from
 * `spatial-bridge.ts` in EBATT-565 Sprint 2; `spatial-bridge.ts` re-exports
 * every name, so existing importers are unchanged.
 */
import type { BatterySystemData } from "./battery-system-schema";
import type { ClearanceViolation } from "../../lib/spatial/clearance-validator";
import type { RoomAnalysis } from "../../../generated/types";
import type {
  VentilationPort,
  ConcentrationGrid,
} from "../h2-visualization/types";
import type { CabinetReviewStatus } from "../../lib/cabinets/types";
import type { DcSystemReviewStatus } from "../../lib/dc-systems/types";
import type { ComponentReviewStatus, ComponentType, ControllerProvision } from "../../lib/components/types";
import type { ElevationTemplateId, RackDataGap, Redundancy } from "../../lib/calculations/shared/ru-slotting-types";
import type { EquipmentBatteryTiersSceneData, InCabinetLimit, StringIntegrity, StringSizeSource } from "./battery-in-cabinet";
import type { SeparateEnclosures } from "./separate-enclosures";
import type { SeparateRacksSummary } from "./separate-racks";

/** Per-unit open-rack render payload (EBATT-301). The payload of a
 *  `kind: "openRack"` unit (ADR-024) — SpatialCabinet dispatches to OpenRack
 *  instead of Cabinet. All lengths meters, rack-local. */
export interface RackUnitSceneData {
  frameId: string;
  frameName: string;
  frameHeightM: number;
  tierCount: number;
  tierSpacingM: number;
  /** From parseTierDepthPositions — battery rows per tier (values 1–2). */
  tierDepthPositions: number[];
  unitsAlongLength: number;
  /** Deck top-surface elevations, bottom-up; length === tierCount (§4.4). */
  tierDeckElevationsM: number[];
  /** Batteries seated per tier on THIS rack; length === tierCount. */
  perTierBatteryCounts: number[];
  batteryM: { width: number; height: number; depth: number };
  reviewStatus: CabinetReviewStatus;
}

/** Scene-level summary of the chosen configuration (sidebar display, P06 BOM). */
export interface RackConfigSceneSummary {
  configId: string;
  frameId: string;
  frameName: string;
  tierCount: number;
  racksNeeded: number;
  rackCapacity: number;
  floorLoadingKgM2: number;
  seismicRating: string | null;
  /** Frame steel weight per rack, kg (catalog frame_weight_kg — required-
   *  positive on every decoded frame, rack-config-types.ts L42). */
  frameWeightKg: number | null;
  reviewStatus: CabinetReviewStatus;
}

/** One placed DC enclosure (mm, catalog-faithful). Charger first by convention. */
export interface DcEnclosureSceneInfo {
  role: "charger" | "battery";
  heightMm: number;
  widthMm: number;
  depthMm: number;
  description: string;
}

/** Scene-level summary of the sent DC system (form-panel display, BOM branch).
 *  The rackConfig precedent (EBATT-301, L51 above). */
export interface DcSystemSceneSummary {
  systemId: number;
  genericSystemId: string;
  vendorDescription: string;
  /** 1–2 entries; battery enclosure absent for the 207 no-battery-cabinet rows. */
  enclosures: DcEnclosureSceneInfo[];
  estimatedLandedCost: number | null;
  landedCostCurrency: string | null;
  typicalHeatLoadW: number;
  reviewStatus: DcSystemReviewStatus;
  dataVintage: string;
  priceIndicative: true;
}

/**
 * EBATT-405: present iff a real vendor charger envelope replaced the
 * cabinet-mode clone. DELIBERATELY distinct from DcSystemSceneSummary rather
 * than reusing it: `bom-generator.ts` treats `SceneData.dcSystem` as an early
 * return that emits ONLY DC line items, so setting it on a cabinet-mode scene
 * would delete the entire battery/cabinet/shelf BOM. Cost/currency are nullable
 * here (the resolver yields null) exactly as `dcSystem`'s are since EBATT-709;
 * the early return above is what keeps the two types distinct.
 */
export interface ChargerEnvelopeSceneSummary {
  systemId: number;
  genericSystemId: string;
  /** Enclosure description — the BOM line copy, matching DC mode. */
  description: string;
  /** System-level vendor string (badge/system copy). */
  vendorDescription: string;
  heightMm: number;
  widthMm: number;
  depthMm: number;
  /** Verbatim — NEVER upgraded from "unreviewed" (claim↔effect parity). */
  reviewStatus: string;
  dataVintage: string;
  estimatedLandedCost: number | null;
  landedCostCurrency: string | null;
  pick: { slot: "cheapest" | "smallest"; chosen: boolean }; // EBATT-768: slot read; true when the Send-to-Studio choice named it
  /** Always true — catalog pricing is indicative until a vendor quote. */
  priceIndicative: true;
}

/** One RU slot of an equipment rack (EBATT-593; PRD v2 §4.4). Metres. */
export interface EquipmentSlotSceneData {
  startRu: number;
  ruHeight: number;
  componentId: string;
  componentType: ComponentType;
  label: string;
  modelNumber: string;
  /** Catalogue depth_mm / 1000; null when the row has none (a P2 data gap), never invented. */
  depthM: number | null;
  /** Sub-rack slots only. */
  modulesFitted?: number;
  moduleSlots?: number;
  /** EBATT-602: sub-rack slots only. The derived rectifier module's catalogue depth_mm / 1000. Omitted,
   *  never null, when the bridge had no derived module or that row has no depth_mm (never invented). */
  moduleDepthM?: number;
  reviewStatus: ComponentReviewStatus;
}

/** The `kind: "equipmentRack"` payload (ADR-024; PRD v2 §4.4; plan §R3). Metres, rack-local. */
export interface EquipmentRackSceneData {
  profileId: string;
  profileName: string;
  /** Rendered body height: floor profiles include the plinth; the wall profile is the body only. */
  heightM: number;
  widthM: number;
  depthM: number;
  /** profile.plinthMm / 1000. Floor: the plinth block, inside heightM. Wall: the underside's
   *  mounting height (P2 Q2), never drawn as a block; the unit sits at y = plinthM. */
  plinthM: number;
  wallMounted: boolean;
  usableRu: number;
  /** Top-down, as the engine returns them (startRu desc). */
  slots: EquipmentSlotSceneData[];
  freeRu: number;
  /** The elevation's worst-of status, verbatim. */
  reviewStatus: ComponentReviewStatus;
  /** EBATT-606: in-cabinet battery tiers below the lowest occupied RU. Present iff count > 0; omitted, never null. */
  batteryTiers?: EquipmentBatteryTiersSceneData;
}

/** EBATT-601: the rectifier module behind `moduleCount`, from the request's derived demand and the
 *  module's catalogue row. Never inferred from component names. */
export interface EquipmentRectifierModuleSummary {
  componentId: string;
  modelNumber: string;
  name: string;
  reviewStatus: ComponentReviewStatus;
  redundancy: Redundancy;
}

/** EBATT-603: the derived shelf's controller_provision and, for 'slot'/'external', the controller row
 *  the form resolved (PROVISION_CONTROLLER_IDS). Read from controller_provision only, never names. */
export type EquipmentControllerSummary =
  | { provision: "integrated"; subrackName: string }
  | {
      provision: Exclude<ControllerProvision, "integrated">;
      componentId: string;
      modelNumber: string;
      name: string;
      reviewStatus: ComponentReviewStatus;
    };

/** EBATT-606: the in-cabinet battery fit (withBatteriesInCabinet). mm / kg. */
export interface BatteriesInCabinetSummary {
  count: number; required: number; stringSize: number; tiers: number; perTier: number[];
  zoneHeightMm: number; clearAboveMm: number;
  /** EBATT-617: the rules 1–5 space before the whole-string rule (InCabinetCapacity): blocks, tiers, blocks per tier. */
  capacity: number; tiersMax: number; perTierMax: number;
  limitingFactor: InCabinetLimit; stringIntegrity: StringIntegrity;
  /** Operator amendment 2026-10-05: "voltage" = voltageDc / block nominal V; "total" = the whole count is one string. */
  stringSizeSource: StringSizeSource;
  /** Present iff stringSizeSource is "voltage": the block nominal V the string size came from. */ blockNominalV?: number;
  overflow: number; /** BUGFIX-1655: in-cabinet blocks of the one split string; present iff > 0. */ splitBlocks?: number;
  /** Sprint 5: battery cabinets placed for `overflow` (0 = the block fits none). Omitted when overflow is 0. */
  overflowCabinets?: number;
  weightKg: number | null;
  dataGaps: "battery-weight"[];
  notes: string[];
  /** ENCLUI: present iff the blocks went in separate enclosed cabinets; count, tiers and capacity are then 0. */
  separate?: SeparateEnclosures;
  /** ENCLRACK: present iff the blocks went on separate open racks; count, tiers and capacity are then 0. */
  separateRacks?: SeparateRacksSummary;
}

/** Scene-level summary (the rackConfig / dcSystem precedent). A FOURTH summary, never
 *  `dcSystem`: bom-generator's `if (dc)` early return must not fire for it (ADR-014).
 *  moduleCount / rectifierKwInstalled are DCSC design-aid figures: any surface that
 *  renders them renders DESIGN_AID_NOTE (DSC-P4-S2 Sprint 3). */
export interface EquipmentRackSceneSummary {
  elevationId: string;
  profileId: string;
  templateId: ElevationTemplateId;
  usedRu: number;
  freeRu: number;
  totalWeightKg: number;
  totalHeatW: number;
  moduleCount: number;
  subrackCount: number;
  rectifierKwInstalled: number;
  reviewStatus: ComponentReviewStatus;
  dataGaps: RackDataGap[];
  /** EBATT-601: present iff the bridge was given the derived demand, moduleCount > 0 and the
   *  module row resolved among the bridge's components. Omitted, never null. */
  rectifierModule?: EquipmentRectifierModuleSummary;
  /** EBATT-603: present iff derived demand named the sub-rack, moduleCount > 0, the shelf's provision
   *  is known and, for 'slot'/'external', its controller row resolved among the bridge's components.
   *  Omitted, never null. */
  controller?: EquipmentControllerSummary;
  /** EBATT-606: present iff withBatteriesInCabinet ran on the scene. Omitted, never null. */
  batteriesInCabinet?: BatteriesInCabinetSummary;
}

interface UnitBase {
  /** Three.js position (meters, origin at room center). */
  position: { x: number; y: number; z: number };
  /** Y-axis rotation in radians. */
  rotation: number;
  /** Processed BatterySystemData (in meters). */
  data: BatterySystemData;
  /** Whether this rack passes clearance validation. */
  isCompliant: boolean;
  /** Violations for this specific rack. */
  violations: ClearanceViolation[];
  /** Rack identifier from spatial engine. */
  rackId: string;
  /** Exact number of batteries assigned to this cabinet. */
  batteryCount: number;
  /** EBATT-632 (C3): present iff the server placed this unit under the enclosed cabinet rule (ADR-043). Omit-never-null. */
  enclosed?: true;
}

/** ADR-024: one placed scene unit, discriminated on `kind`. */
export type PositionedUnit =
  | (UnitBase & { kind: "cabinet"; rack?: never })
  | (UnitBase & { kind: "chargerCabinet"; rack?: never }) // envelope stays on SceneData.chargerEnvelope (ADR-014)
  | (UnitBase & { kind: "openRack"; rack: RackUnitSceneData })
  | (UnitBase & { kind: "dcEnclosure"; role: "charger" | "battery"; rack?: never })
  | (UnitBase & { kind: "equipmentRack"; elevation: EquipmentRackSceneData; rack?: never });

/** Name kept so the ~20 importers need no change. */
export type PositionedCabinet = PositionedUnit;

export interface BatteryOverflow {
  /** Total batteries requested by user. */
  requested: number;
  /** Batteries actually placed across all cabinets. */
  placed: number;
  /** Batteries that could not be placed. */
  shortfall: number;
  /** Max batteries per cabinet. */
  maxPerCabinet: number;
}

export interface SceneData {
  /** Room dimensions in meters. */
  room: { length: number; width: number; height: number };
  /** Positioned cabinets for 3D rendering. */
  cabinets: PositionedCabinet[];
  /** Room analysis from spatial engine. */
  roomAnalysis: RoomAnalysis;
  /** ID of the best layout candidate. */
  bestCandidateId: string;
  /** Present when battery count exceeds available cabinet capacity. */
  batteryOverflow?: BatteryOverflow;
  /** Optional vent ports for overlay rendering (EBATT-245 P03). */
  ventPorts?: VentilationPort[];
  ventilationFlowM3h?: number; // EBATT-818: stored corrected flow (m³/h) for port labels + vent dimension; transient, never persisted
  /** Transient H2 concentration grid for overlay (EBATT-245 P04). NEVER persisted. */
  h2Grid?: ConcentrationGrid;
  /** EBATT-301: present iff the scene came from the rack bridge. */
  rackConfig?: RackConfigSceneSummary;
  /** EBATT-306: present iff the scene came from the DC bridge. */
  dcSystem?: DcSystemSceneSummary;
  /** EBATT-405: present iff a real charger envelope replaced the clone. */
  chargerEnvelope?: ChargerEnvelopeSceneSummary;
  /** EBATT-593: present iff the scene came from the equipment bridge. */
  equipmentRack?: EquipmentRackSceneSummary;
  /** BATTID (#1120): the battery model the committing run's form named. Absent ⇒ none (never undefined-valued). */
  batteryModel?: string;
}

/** ADR-024: the container class of a scene unit. EBATT-593 added "equipmentRack". */
export type UnitKind = PositionedUnit["kind"];

/** Kept as the identity so Sprint 3's consumers need no Sprint-6 edit;
 *  DSC-P4 may inline it to `unit.kind` when it touches those consumers. */
export function unitKind(u: PositionedUnit): UnitKind {
  return u.kind;
}
