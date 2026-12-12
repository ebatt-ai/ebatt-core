/**
 * ENCLUI (EBATT-624): batteries in separate enclosed cabinets beside the equipment cabinet, not below the
 * equipment. The cabinet is the cabinet-mode selection (DP1); the fit is computeLayout's cabinet count for every
 * block (overflowCabinetCount); the user may raise the count, never lower it (DP5). Pure, client-safe.
 */
import type { BatteryChemistry } from "../batteries/schemas";
import { MAX_DESIGN_BATTERY_COUNT } from "../spatial/constants";
import type { Enclosures } from "../spatial/schemas";
import { overflowCabinetCount, type InCabinetBattery, type InCabinetFit, type StringSizeSource } from "./battery-in-cabinet";
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "./cabinet-templates";
import type { BatteriesInCabinetSummary } from "./scene-types";

/** ENCLUI: the separate-cabinet count (DP5). */
export interface SeparateEnclosures {
  /** computeLayout's cabinet count for every block (overflowCabinetCount); ≥ 1. */
  fit: number;
  /** max(fit, the typed count): the count sent as `enclosures.count`. */
  chosen: number;
}

/** Exact user-facing strings (byte-exact in tests, the rack-mode convention). */
export const SEPARATE_ENCLOSURE_PICK_ERROR = "Pick a battery enclosure: a Library cabinet or a Custom size.";
export const SEPARATE_COUNT_ERROR =
  `Battery cabinet count must be a whole number from 1 to ${MAX_DESIGN_BATTERY_COUNT}, or empty to use the fit.`;
export const separateFitsNoneError = (name: string): string =>
  `A battery block does not fit the ${name}. Pick a larger battery enclosure.`;
/** Judgement (IEC 62485-2 practice): every chemistry except LiFePO4 gets it; it asks for a check, never claims one. */
export const separateH2Note = (n: number): string =>
  `Lead-acid and NiCd batteries release hydrogen on charge. Check the ventilation for the ${n} block${n === 1 ? "" : "s"} in the separate battery cabinets with the Hydrogen venting calculator (/tools/hydrogen-venting-calculator).`;
/** Claim ↔ Effect: computeLayout caps a shelf only when the block weight and the shelf rating are both known. */
export const SEPARATE_LOAD_UNCHECKED_NOTE =
  "Shelf load not checked: the battery weight or the battery cabinet's shelf rating is unknown.";

export interface SeparateFitInput {
  template: CabinetTemplate | undefined;
  battery: InCabinetBattery;
  required: number;
  stringSize: number;
  stringSizeSource: StringSizeSource;
  chemistry: BatteryChemistry | null;
  clearances: typeof DEFAULT_CLEARANCES;
  /** EquipmentFormState.enclosureCount; "" ⇒ the fit. */
  typedCount: string;
}
export type SeparateFit = InCabinetFit & { separate: SeparateEnclosures };
export type SeparateCabinetsFit = { ok: true; fit: SeparateFit } | { ok: false; error: string };

/**
 * The separate-cabinet fit, as an InCabinetFit so withBatteriesInCabinet / withOverflowCabinets / the overflow BOM
 * lines compose it unchanged: no in-cabinet fit ran, so the in-cabinet fields are 0 / [] and every block is
 * `overflow`. Errors in order: no template, a bad typed count, a block that fits no enclosure.
 */
export function separateCabinetsFit(i: SeparateFitInput): SeparateCabinetsFit {
  if (!i.template) return { ok: false, error: SEPARATE_ENCLOSURE_PICK_ERROR };
  const typed = i.typedCount.trim() === "" ? null : Number(i.typedCount);
  if (typed !== null && !(Number.isInteger(typed) && typed >= 1 && typed <= MAX_DESIGN_BATTERY_COUNT)) {
    return { ok: false, error: SEPARATE_COUNT_ERROR };
  }
  const fit = overflowCabinetCount(i.template, i.battery, i.required, i.clearances);
  if (fit === 0) return { ok: false, error: separateFitsNoneError(i.template.name) };
  const loadUnchecked = i.battery.weightKg === null || !i.template.weightCapacityPerShelfKg;
  return { ok: true, fit: {
    zoneHeightMm: 0, tierPitchMm: 0, tiersMax: 0, blocksAcross: 0, blocksDeep: 0, perTierMax: 0, capacity: 0,
    bindingLimit: "height", dataGaps: [], required: i.required, stringSize: i.stringSize,
    stringSizeSource: i.stringSizeSource, count: 0, perTier: [], limitingFactor: "none",
    stringIntegrity: "not-applicable", overflow: i.required, clearAboveMm: 0,
    notes: [...(i.chemistry === "LiFePO4" ? [] : [separateH2Note(i.required)]),
      ...(loadUnchecked ? [SEPARATE_LOAD_UNCHECKED_NOTE] : [])],
    separate: { fit, chosen: Math.max(fit, typed ?? fit) },
  } };
}

/** The `enclosures.footprint` for a template: mm → m, unturned (the server turns it, DP2). */
export function enclosureFootprintM(t: CabinetTemplate): Enclosures["footprint"] {
  return { width: t.width / 1000, depth: t.depth / 1000, height: t.height / 1000 };
}

/** The BOM sizing sentence for separate cabinets; never "N of M fit in the cabinet".
 *  "16 blocks in separate battery cabinets: fit 3, chosen 4", then "; 2 of 4 placed" when the room holds fewer.
 *  Placed = summary.overflowCabinets (set by withOverflowCabinets; absent ⇒ none placed). */
export function separateSizingSentence(b: BatteriesInCabinetSummary, s: SeparateEnclosures): string {
  const placed = b.overflowCabinets ?? 0;
  const head = `${b.required} block${b.required === 1 ? "" : "s"} in separate battery cabinets: fit ${s.fit}, chosen ${s.chosen}`;
  return placed < s.chosen ? `${head}; ${placed} of ${s.chosen} placed` : head;
}
