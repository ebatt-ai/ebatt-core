/**
 * ENCLRACK (EBATT-626): batteries on separate open-frame racks beside the equipment cabinet. The rack engine sizes
 * them (POST /api/v1/racks/optimize, sizeSeparateRacks); ENCLSRV's one spatial request places them as `enclosures` at
 * the frame footprint; the rack-mode bridge seats the blocks per tier. Pure, client-safe.
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { BatteryChemistry } from "../batteries/schemas";
import type { CabinetReviewStatus, CabinetRow } from "../cabinets/types";
import type { RackConfigCandidate } from "../calculations/shared/rack-config-types";
import type { Enclosures } from "../spatial/schemas";
import type { LayoutCandidate } from "../spatial/types";
import type { InCabinetBattery, InCabinetFit, StringSizeSource } from "./battery-in-cabinet";
import { bomBatteryModel, formatDimsMm, type BomLineItem } from "./bom-lines";
import type { DEFAULT_CLEARANCES } from "./cabinet-templates";
import { bridgeRackCandidateToScene } from "./rack-scene-bridge";
import type { BatteriesInCabinetSummary, SceneData } from "./scene-types";

/** The configuration Generate placed and its frame row (sizeSeparateRacks). */
export interface SeparateRackSet { config: RackConfigCandidate; frame: CabinetRow }

/** ENCLRACK: BatteriesInCabinetSummary.separateRacks; what the sizing sentence and the BOM print. */
export interface SeparateRacksSummary {
  frameName: string;
  tierCount: number;
  /** Blocks one rack holds after the engine's per-tier load derate. */
  rackCapacity: number;
  /** The engine's racksNeeded: the count sent as `enclosures.count` (DP-R2). */
  racksNeeded: number;
  frameWeightKg: number | null;
  seismicRating: string | null;
  reviewStatus: CabinetReviewStatus;
}

/** Judgement (ENCLUI's separateH2Note rule): every chemistry except LiFePO4; asks for a check, never claims one. */
export const separateRacksH2Note = (n: number): string =>
  `Lead-acid and NiCd batteries release hydrogen on charge. Check the room ventilation for the ${n} block${n === 1 ? "" : "s"} on the separate open racks with the Hydrogen venting calculator (/tools/hydrogen-venting-calculator).`;
/** Claim ↔ Effect: rack mode's "unreviewed data" badge (RackModeSection), as a note. */
export const rackDataUnreviewedNote = (frameName: string): string =>
  `Rack data for ${frameName} is unreviewed: check the tier load rating, the seismic rating and the dimensions against the manufacturer's datasheet.`;
/** When the room holds fewer racks than the configuration needs. */
export const racksUnseatedNote = (unseated: number, required: number, racks: number): string =>
  `${unseated} of the ${required} blocks are not placed: the room holds ${racks === 0 ? "no open rack" : `only ${racks} open rack${racks === 1 ? "" : "s"}`}.`;

/** The `enclosures.footprint`: the frame's outer footprint (rackWidthM/rackDepthM are frame.widthMm/depthMm,
 *  engine-rack-config.ts:310-311) and height, in metres, unturned (the server turns it, DP2). */
export function rackFootprintM({ config, frame }: SeparateRackSet): Enclosures["footprint"] {
  return { width: config.footprint.rackWidthM, depth: config.footprint.rackDepthM, height: frame.height_mm / 1000 };
}

export function separateRacksSummary({ config, frame }: SeparateRackSet): SeparateRacksSummary {
  return {
    frameName: config.frameName, tierCount: config.tierCount, rackCapacity: config.rackCapacity,
    racksNeeded: config.racksNeeded, frameWeightKg: frame.frame_weight_kg, seismicRating: config.seismicRating,
    reviewStatus: config.reviewStatus,
  };
}

export interface SeparateRacksFitInput {
  required: number; stringSize: number; stringSizeSource: StringSizeSource; chemistry: BatteryChemistry | null;
}

/** The fit withBatteriesInCabinet composes: no in-cabinet fit ran, so the in-cabinet fields are 0 / [] and every block
 *  is `overflow` (separateCabinetsFit's shape, separate-enclosures.ts:62-70). No weight data gap: the racks path
 *  refuses a missing weight before any request (validateRackDesignForm). */
export function separateRacksFit(i: SeparateRacksFitInput, set: SeparateRackSet): InCabinetFit {
  return {
    zoneHeightMm: 0, tierPitchMm: 0, tiersMax: 0, blocksAcross: 0, blocksDeep: 0, perTierMax: 0, capacity: 0,
    bindingLimit: "height", dataGaps: [], required: i.required, stringSize: i.stringSize,
    stringSizeSource: i.stringSizeSource, count: 0, perTier: [], limitingFactor: "none",
    stringIntegrity: "not-applicable", overflow: i.required, clearAboveMm: 0,
    notes: [...(i.chemistry === "LiFePO4" ? [] : [separateRacksH2Note(i.required)]),
      ...(set.config.reviewStatus === "verified" ? [] : [rackDataUnreviewedNote(set.config.frameName)])],
  };
}

/** The scene plus open racks at the candidate's positions 1..k, bridged by the rack-mode bridge at the candidate's
 *  enclosureFootprint (validatedSlotOf reads effectiveRackWidth/Depth) and turned to the cabinet's rotation (DP2: one
 *  orientation per candidate). Sets summary.separateRacks and summary.overflowCabinets (racks placed); notes the
 *  unseated blocks when the room holds fewer racks. Identity for a scene without the equipment batteries summary. */
export function withSeparateRacks(
  scene: SceneData, candidate: LayoutCandidate, room: { length: number; width: number; height: number },
  roomAnalysis: RoomAnalysis, battery: InCabinetBattery, set: SeparateRackSet, clearances: typeof DEFAULT_CLEARANCES,
): SceneData {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  const summary = scene.equipmentRack?.batteriesInCabinet;
  if (!unit || !scene.equipmentRack || !summary) return scene;
  const rest = candidate.positions.slice(1);
  const e = candidate.enclosureFootprint;
  const bridged = rest.length === 0 ? null : bridgeRackCandidateToScene(
    { ...candidate, positions: rest, ...(e ? { effectiveRackWidth: e.width, effectiveRackDepth: e.depth } : {}) }, room,
    { width: battery.widthMm, height: battery.heightMm, depth: battery.depthMm }, summary.required, roomAnalysis,
    set.config, set.frame, clearances);
  const added = (bridged?.cabinets ?? []).map((c) => ({ ...c, rotation: unit.rotation }));
  const seated = added.reduce((n, c) => n + c.batteryCount, 0);
  const notes = seated < summary.required
    ? [...summary.notes, racksUnseatedNote(summary.required - seated, summary.required, added.length)] : summary.notes;
  return {
    ...scene, cabinets: [...scene.cabinets, ...added],
    ...(bridged?.batteryOverflow ? { batteryOverflow: bridged.batteryOverflow } : {}),
    equipmentRack: { ...scene.equipmentRack, batteriesInCabinet: {
      ...summary, notes, overflowCabinets: added.length, separateRacks: separateRacksSummary(set),
    } },
  };
}

/** "16 blocks on separate open racks: 2 × C&D 3-Tier 1-Row Battery Rack (3 tiers, up to 12 blocks per rack)", then
 *  "; 1 of 2 placed" when the room holds fewer. Placed = summary.overflowCabinets (set by withSeparateRacks). */
export function separateRacksSizingSentence(b: BatteriesInCabinetSummary, r: SeparateRacksSummary): string {
  const placed = b.overflowCabinets ?? 0;
  const head = `${b.required} block${b.required === 1 ? "" : "s"} on separate open racks: ${r.racksNeeded} × ${r.frameName} (${r.tierCount} tiers, up to ${r.rackCapacity} blocks per rack)`;
  return placed < r.racksNeeded ? `${head}; ${placed} of ${r.racksNeeded} placed` : head;
}

export type SeparateRackBom = { lines: BomLineItem[]; blocks: number; shelves: number; footprintM2: number; framesKg: number | null };

/** Rack mode's four lines (bom-generator.ts rack branch) for the units withSeparateRacks placed: the scene's only
 *  kind "openRack", so unseated blocks are never listed. Frame weight × racks, or null when the frame weight is unknown. */
export function separateRackBomLines(scene: SceneData, r: SeparateRacksSummary, weightKg: number | null): SeparateRackBom {
  const units = scene.cabinets.flatMap((u) => (u.kind === "openRack" ? [u] : []));
  if (units.length === 0) return { lines: [], blocks: 0, shelves: 0, footprintM2: 0, framesKg: 0 };
  const [ref, n] = [units[0], units.length];
  const blocks = units.reduce((s, u) => s + u.batteryCount, 0);
  const bm = ref.rack.batteryM;
  return {
    blocks, shelves: r.tierCount * n, footprintM2: n * ref.data.cabinet.width * ref.data.cabinet.depth,
    framesKg: r.frameWeightKg === null ? null : r.frameWeightKg * n,
    lines: [
      { category: "frame", model: r.frameName, description: `Open-frame battery rack beside the equipment cabinet, ${r.tierCount}-tier`,
        quantity: n, dimensions: formatDimsMm(ref.data.cabinet.width, ref.data.cabinet.depth, ref.rack.frameHeightM), weightKg: r.frameWeightKg },
      { category: "battery", model: bomBatteryModel(scene), description: "Battery (on open racks)", quantity: blocks,
        dimensions: formatDimsMm(bm.width, bm.depth, bm.height), weightKg },
      { category: "shelf", model: "—", description: `Rack tier deck (${r.tierCount} per rack)`, quantity: r.tierCount * n,
        dimensions: null, weightKg: null },
      { category: "seismic-kit", model: r.seismicRating ?? "—", description: "Seismic anchor kit — anchorage design by others",
        quantity: n, dimensions: null, weightKg: null },
    ],
  };
}
