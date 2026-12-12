/**
 * Batteries in the equipment cabinet, below the power electronics (EBATT-606; plan dsc-integcab rev 1).
 * Pure client-side geometry: the elevation's occupied RUs, the house profile, the battery block and the
 * user's clearances in; the in-cabinet fit out. mm and kg throughout; rule numbers are the plan's.
 */
import type { BatteryChemistry } from "../batteries/schemas";
import { RU_MM, type EquipmentRackProfile } from "../calculations/shared/ru-slotting-types";
import { blocksPerShelf, tierPitch, type CabinetTemplate, type DEFAULT_CLEARANCES } from "./cabinet-templates";
import { computeLayout } from "./layout-calculator";
import { bridgeCandidateToScene } from "./spatial-bridge";
import type { BatteriesInCabinetSummary, SceneData } from "./scene-types";
import type { SeparateEnclosures } from "./separate-enclosures";
import type { LayoutCandidate } from "../spatial/types";
import type { RoomAnalysis } from "../../../generated/types";

type Clearances = typeof DEFAULT_CLEARANCES;

/** Rule 4 (judgement): the EIA-310 19-inch opening a rail-mounted battery shelf spans, mm. */
export const RACK_SHELF_USABLE_WIDTH_MM = 450;
/** Rule 4 (judgement): front rails and rear cable space taken off the profile's mounting depth, mm. */
export const RACK_SHELF_FRONT_BACK_ALLOWANCE_MM = 100;
/** Rule 5 (judgement): rated load of a typical fixed 19-inch heavy-duty shelf, kg per tier. */
export const RACK_BATTERY_SHELF_MAX_KG = 100;
/** Rule 8 (judgement, IEC 62485-2 practice): chemistries treated as vented. NiCd is included because the
 *  common stationary NiCd is the vented pocket-plate type (owner review). */
export const VENTED_CHEMISTRIES: readonly BatteryChemistry[] = ["VLA", "NiCd"];
/** Rule 8, verbatim from plan dsc-integcab rev 1. */
export const VENTED_IN_CABINET_WARNING =
  "Vented (flooded) batteries should not share an enclosure with power electronics. Use a separate ventilated battery cabinet or room.";
/** Rule 6, verbatim from plan dsc-integcab rev 1. */
export const STRING_DOES_NOT_FIT_NOTE = "a full string does not fit; batteries go in separate cabinets";
/** Rule 8: the EN 50272-2 calculator runs server-side (/api/v1/calculate/h2-venting), so the studio links it. */
export const vrlaH2Note = (n: number): string =>
  `VRLA batteries release hydrogen on charge. Check the ventilation for the ${n} block${n === 1 ? "" : "s"} in this cabinet with the Hydrogen venting calculator (/tools/hydrogen-venting-calculator).`;

/** EBATT-606: in-cabinet battery tiers below the lowest occupied RU. Metres, rack-local.
 *  ENCLUI: moved verbatim from scene-types.ts (300-line cap); scene-types type-imports it back. */
export interface EquipmentBatteryTiersSceneData {
  batteryM: { width: number; height: number; depth: number };
  shelfThicknessM: number;
  tierPitchM: number;
  gapM: number;
  /** Blocks per row across the shelf; a tier fills its front row first, left to right. */
  blocksAcross: number;
  /** Blocks per used tier, bottom-up. */
  perTier: number[];
}

/** One battery block, mm / kg. Width runs across the rack, depth front to back (the picker's axes). */
export interface InCabinetBattery {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  /** null = unknown: a data gap, never guessed (rule 5). */
  weightKg: number | null;
}

/** What bounds the in-cabinet count. "none" = every required block fits; "vented" = rule 8. */
export type InCabinetLimit = "none" | "height" | "shelf-plan" | "shelf-load" | "cabinet-load" | "vented";

/** Rule 6: "not-applicable" when vented or nothing is required; "split-string" (BUGFIX-1655) = one string has blocks on both sides. */
export type StringIntegrity = "whole-strings" | "split-string" | "string-does-not-fit" | "not-applicable";

/** Operator amendment 2026-10-05: "voltage" = voltageDc / block nominal V; "total" = the whole count is one string. */
export type StringSizeSource = "voltage" | "total";

export type CabinetProfileLimits = Pick<EquipmentRackProfile, "usableRu" | "depthMm" | "maxLoadKg">;

/** Rules 1–5, before the count rules (6, 8). */
export interface InCabinetCapacity {
  /** Rule 1: RU-zone floor to the underside of the lowest occupied RU. */
  zoneHeightMm: number;
  tierPitchMm: number;
  tiersMax: number;
  blocksAcross: number;
  blocksDeep: number;
  /** Blocks per tier after the rule-5 shelf cap (≤ blocksAcross × blocksDeep). */
  perTierMax: number;
  /** min(tiersMax × perTierMax, the rule-5 cabinet-load cap). */
  capacity: number;
  /** The cap that sets `capacity`; reported when the required count exceeds it. */
  bindingLimit: Exclude<InCabinetLimit, "none" | "vented">;
  /** ["battery-weight"] when weightKg is null: the rule-5 caps were not applied. */
  dataGaps: "battery-weight"[];
}

export interface InCabinetFitInput {
  profile: CabinetProfileLimits; occupiedStartRus: readonly number[]; equipmentWeightKg: number;
  battery: InCabinetBattery; clearances: Clearances;
  required: number; stringSize: number; stringSizeSource: StringSizeSource; chemistry: BatteryChemistry | null;
}

/** Rules 6 and 8 over the capacity. `stringSizeSource` is "total" whenever the fit overrode `stringSize`. */
export interface InCabinetFit extends InCabinetCapacity {
  required: number; stringSize: number; stringSizeSource: StringSizeSource; count: number; perTier: number[];
  limitingFactor: InCabinetLimit; stringIntegrity: StringIntegrity; overflow: number;
  clearAboveMm: number; notes: string[];
  /** BUGFIX-1655: in-cabinet blocks of the one split string; always set by fitBatteriesBelowEquipment (0 = no split), absent on the separate fits. */ splitBlocks?: number;
  /** ENCLUI: present iff the blocks go in separate enclosed cabinets (separateCabinetsFit); the in-cabinet fields are then 0. */
  separate?: SeparateEnclosures;
}

/** Rule 1: startRu is bottom-up and 1-based (RackSlot), so the zone is (lowest startRu − 1) RU;
 *  an empty elevation leaves the whole RU zone. */
export function batteryZoneHeightMm(usableRu: number, occupiedStartRus: readonly number[]): number {
  const lowest = occupiedStartRus.length > 0 ? Math.min(...occupiedStartRus) : usableRu + 1;
  return (lowest - 1) * RU_MM;
}

/** Rules 1–5. Rule 2 (owner ruling 2026-10-05) holds by construction: every tier is one whole pitch
 *  (shelf + block + above_terminals) and the top tier's pitch ends at or below the zone top, so the
 *  clear height above the top block's terminals is at least above_terminals; no extra gap is added. */
export function inCabinetCapacity(
  profile: CabinetProfileLimits,
  occupiedStartRus: readonly number[],
  equipmentWeightKg: number,
  battery: InCabinetBattery,
  clearances: Clearances,
): InCabinetCapacity {
  const zoneHeightMm = batteryZoneHeightMm(profile.usableRu, occupiedStartRus);
  const tierPitchMm = tierPitch(battery.heightMm, clearances);
  const tiersMax = tierPitchMm > 0 ? Math.max(0, Math.floor(zoneHeightMm / tierPitchMm)) : 0;
  const { across, deep } = blocksPerShelf(
    Math.max(0, RACK_SHELF_USABLE_WIDTH_MM - 2 * clearances.side),
    Math.max(0, profile.depthMm - RACK_SHELF_FRONT_BACK_ALLOWANCE_MM - clearances.rear),
    { width: battery.widthMm, depth: battery.depthMm },
    Math.max(0, clearances.between_blocks),
  );
  const geometric = across * deep;
  const w = battery.weightKg;
  const perTierMax = w === null ? geometric : Math.min(geometric, Math.floor(RACK_BATTERY_SHELF_MAX_KG / w));
  const shelfCap = tiersMax * perTierMax;
  const cabinetCap = w === null ? Infinity : Math.max(0, Math.floor((profile.maxLoadKg - equipmentWeightKg) / w));
  const bindingLimit: InCabinetCapacity["bindingLimit"] =
    tiersMax === 0 ? "height"
    : geometric === 0 ? "shelf-plan"
    : cabinetCap < shelfCap ? "cabinet-load"
    : perTierMax < geometric ? "shelf-load"
    : "height";
  return {
    zoneHeightMm, tierPitchMm, tiersMax, blocksAcross: across, blocksDeep: deep, perTierMax,
    capacity: Math.min(shelfCap, cabinetCap), bindingLimit, dataGaps: w === null ? ["battery-weight"] : [],
  };
}

/** Rules 6 and 8 over the rules 1–5 capacity: fill it, whole strings first, then at most one split string
 *  (BUGFIX-1655); vented chemistries outside. */
export function fitBatteriesBelowEquipment(i: InCabinetFitInput): InCabinetFit {
  const cap = inCabinetCapacity(i.profile, i.occupiedStartRus, i.equipmentWeightKg, i.battery, i.clearances);
  const vented = i.chemistry !== null && VENTED_CHEMISTRIES.includes(i.chemistry);
  const required = Math.max(0, i.required);
  // Judgement: a string size that does not divide the total is an inconsistent topology — one string.
  const s = i.stringSize > 0 && required % i.stringSize === 0 ? i.stringSize : Math.max(1, required);
  const count = vented ? 0 : Math.min(required, cap.capacity);
  const perTier = Array.from({ length: cap.perTierMax > 0 ? Math.ceil(count / cap.perTierMax) : 0 },
    (_, k) => Math.min(cap.perTierMax, count - k * cap.perTierMax));
  const clearAboveMm = perTier.length === 0 ? cap.zoneHeightMm
    : cap.zoneHeightMm - (perTier.length - 1) * cap.tierPitchMm - i.clearances.shelf_thickness - i.battery.heightMm;
  const h2 = count > 0 && (i.chemistry === "VRLA" || i.chemistry === null) ? [vrlaH2Note(count)] : [];
  return {
    ...cap, required, stringSize: s,
    // Operator amendment: a fallback to one string is never attributed to the voltage (Claim ↔ Effect).
    stringSizeSource: s === i.stringSize ? i.stringSizeSource : "total",
    count, perTier,
    limitingFactor: vented ? "vented" : required <= cap.capacity ? "none" : cap.bindingLimit,
    // s divides required (above), so a remainder implies count < required: a split string always overflows.
    stringIntegrity: vented || required === 0 ? "not-applicable" : count === 0 ? "string-does-not-fit"
      : count % s !== 0 ? "split-string" : "whole-strings",
    overflow: required - count, splitBlocks: count % s, clearAboveMm,
    notes: [...(vented || i.chemistry === null ? [VENTED_IN_CABINET_WARNING] : []), ...h2],
  };
}

/** The fit onto an equipment-bridge scene: tier geometry on the rack unit (count > 0 only) and the summary
 *  on SceneData.equipmentRack; identity for any other scene. Metres on the unit, mm in the summary.
 *  blockNominalV is recorded only when the fit's string size came from the voltage (operator amendment). */
export function withBatteriesInCabinet(
  scene: SceneData, fit: InCabinetFit, battery: InCabinetBattery, clearances: Clearances, blockNominalV?: number,
): SceneData {
  if (!scene.equipmentRack) return scene;
  const m = (mm: number): number => mm / 1000;
  const tiers: EquipmentBatteryTiersSceneData | null = fit.count > 0 ? {
    batteryM: { width: m(battery.widthMm), height: m(battery.heightMm), depth: m(battery.depthMm) },
    shelfThicknessM: m(clearances.shelf_thickness), tierPitchM: m(fit.tierPitchMm),
    gapM: m(Math.max(0, clearances.between_blocks)), blocksAcross: fit.blocksAcross, perTier: fit.perTier,
  } : null;
  const summary: BatteriesInCabinetSummary = {
    count: fit.count, required: fit.required, stringSize: fit.stringSize, tiers: fit.perTier.length, perTier: fit.perTier,
    zoneHeightMm: fit.zoneHeightMm, clearAboveMm: fit.clearAboveMm, limitingFactor: fit.limitingFactor,
    capacity: fit.capacity, tiersMax: fit.tiersMax, perTierMax: fit.perTierMax,
    stringIntegrity: fit.stringIntegrity, stringSizeSource: fit.stringSizeSource,
    ...(fit.stringSizeSource === "voltage" && blockNominalV !== undefined ? { blockNominalV } : {}),
    overflow: fit.overflow, ...(fit.splitBlocks ? { splitBlocks: fit.splitBlocks } : {}),
    weightKg: battery.weightKg, dataGaps: fit.dataGaps, notes: fit.notes,
    ...(fit.separate ? { separate: fit.separate } : {}),
  };
  return {
    ...scene,
    cabinets: scene.cabinets.map((u) =>
      (u.kind === "equipmentRack" && tiers ? { ...u, elevation: { ...u.elevation, batteryTiers: tiers } } : u)),
    equipmentRack: { ...scene.equipmentRack, batteriesInCabinet: summary },
  };
}

/** Rule 7 (judgement): the built-in templates' wall thickness (cabinet-templates.ts:55), mm. */
export const OVERFLOW_CABINET_WALL_MM = 3;

/** Rule 7 (judgement): a floor battery cabinet with the equipment profile's footprint and top height (the
 *  slot the spatial engine reserves for the rack), the same house load rating and rule-5 shelves. */
export function overflowCabinetTemplate(profile: EquipmentRackProfile): CabinetTemplate {
  return {
    name: `${profile.name} — battery cabinet`, type: "floor_standing", width: profile.widthMm,
    height: profile.heightMm, depth: profile.depthMm, wall_thickness: OVERFLOW_CABINET_WALL_MM,
    maxTotalLoadKg: profile.maxLoadKg, weightCapacityPerShelfKg: RACK_BATTERY_SHELF_MAX_KG,
  };
}

/** Rule 7: cabinets for `overflow` blocks by the cabinet-mode count (computeLayout, as useLayoutGeneration's
 *  cabinet path); 0 when the block fits none (computeLayout then reports 1 cabinet holding 0). */
export function overflowCabinetCount(
  template: CabinetTemplate, battery: InCabinetBattery, overflow: number, clearances: Clearances,
): number {
  if (overflow <= 0) return 0;
  const { blocksPerCabinet, cabinetsRequired } = computeLayout({
    cabinet: template, totalBatteryCount: overflow, clearances,
    battery: { width: battery.widthMm, height: battery.heightMm, depth: battery.depthMm,
      ...(battery.weightKg !== null ? { weight_kg: battery.weightKg } : {}) },
  });
  return blocksPerCabinet > 0 ? cabinetsRequired : 0;
}

/** Claim ↔ Effect: the summary note when the room holds fewer battery cabinets than the overflow needs. */
export const overflowUnplacedNote = (unplaced: number, overflow: number, cabinets: number, noun = "overflow blocks"): string =>
  `${unplaced} of the ${overflow} ${noun} are not placed: the room holds ${cabinets === 0
    ? "no battery cabinet" : `only ${cabinets} battery cabinet${cabinets === 1 ? "" : "s"}`}.`;

/** Rule 7: the scene plus battery cabinets at the candidate's positions 1..k, bridged by the cabinet-mode
 *  bridge (distributeBatteries, computeLayout) and turned to the rack's rotation (one orientation per
 *  candidate). Sets summary.overflowCabinets whenever blocks overflow: 0 only when the block fits no battery
 *  cabinet. When the room holds fewer cabinets than the overflow needs (the spatial engine returns up to the
 *  requested positions), the unplaced blocks are noted, and overflowCabinets is omitted if none was placed,
 *  so the sizing sentence never reads "fits no battery cabinet" for a block that fits one (Claim ↔ Effect).
 *  EBATT-623/ENCLUI: an `enclosures` candidate is bridged at its `enclosureFootprint`, so each enclosure is centred
 *  on the slot the server validated (validatedSlotOf reads effectiveRackWidth/Depth). */
export function withOverflowCabinets(
  scene: SceneData, candidate: LayoutCandidate, room: { length: number; width: number; height: number },
  roomAnalysis: RoomAnalysis, battery: InCabinetBattery, template: CabinetTemplate, clearances: Clearances,
): SceneData {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  const summary = scene.equipmentRack?.batteriesInCabinet;
  if (!unit || !scene.equipmentRack || !summary || summary.overflow <= 0) return scene;
  const fitsNone = overflowCabinetCount(template, battery, summary.overflow, clearances) === 0;
  const rest = fitsNone ? [] : candidate.positions.slice(1);
  const e = candidate.enclosureFootprint;
  const bridged = rest.length === 0 ? null : bridgeCandidateToScene(
    { ...candidate, positions: rest, ...(e ? { effectiveRackWidth: e.width, effectiveRackDepth: e.depth } : {}) }, room, { width: battery.widthMm, height: battery.heightMm, depth: battery.depthMm },
    summary.overflow, roomAnalysis, template, clearances);
  const added = (bridged?.cabinets ?? []).map((c) => ({ ...c, rotation: unit.rotation }));
  const unplaced = summary.overflow - added.reduce((n, c) => n + c.batteryCount, 0);
  const notes = !fitsNone && unplaced > 0
    ? [...summary.notes, overflowUnplacedNote(unplaced, summary.overflow, added.length, summary.separate ? "blocks" : undefined)] : summary.notes;
  const overflowCabinets = fitsNone ? 0 : added.length > 0 ? added.length : undefined;
  return {
    ...scene, cabinets: [...scene.cabinets, ...added],
    ...(bridged?.batteryOverflow ? { batteryOverflow: bridged.batteryOverflow } : {}),
    equipmentRack: { ...scene.equipmentRack, batteriesInCabinet: {
      ...summary, notes, ...(overflowCabinets === undefined ? {} : { overflowCabinets }),
    } },
  };
}
