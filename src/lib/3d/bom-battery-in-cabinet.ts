/**
 * EBATT-606 Sprint 3: the in-cabinet battery BOM lines and the sizing-block sentence, kept out of
 * bom-lines.ts (300-line cap), plus the overflow battery-cabinet lines (Sprint 5). Pure, client-safe.
 */
import { bomBatteryModel, formatDimsMm, type BomLineItem, type BomSummary } from "./bom-lines";
import { RACK_BATTERY_SHELF_MAX_KG, STRING_DOES_NOT_FIT_NOTE } from "./battery-in-cabinet";
import type { BatteriesInCabinetSummary, SceneData } from "./scene-types";
import { separateSizingSentence } from "./separate-enclosures";
import { separateRackBomLines, separateRacksSizingSentence } from "./separate-racks";

const LIMIT_LABEL: Readonly<Record<Exclude<BatteriesInCabinetSummary["limitingFactor"], "none">, string>> = {
  height: "height", "shelf-plan": "shelf plan area", "shelf-load": `shelf load, ${RACK_BATTERY_SHELF_MAX_KG} kg per tier`,
  "cabinet-load": "cabinet load rating", vented: "vented chemistry",
};
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Rendered by the BOM panel (Sprint 6) when the summary carries the "battery-weight" data gap. */
export const BATTERY_WEIGHT_GAP_NOTE =
  `Data gap: battery weight unknown — the shelf (${RACK_BATTERY_SHELF_MAX_KG} kg per tier) and cabinet load limits were not checked.`;

/** EBATT-617: rule 6's effect on the placed count, shown only when it left space unused (Claim ↔ Effect). */
export const WHOLE_STRINGS_NOTE = "strings are not split across cabinets";

/** BUGFIX-1655: the one BOM line for the split string's link, listed only when a battery cabinet was placed. No
 *  rating, length or part number is claimed. */
export const SPLIT_STRING_LINK_DESCRIPTION =
  "Inter-cabinet battery link (split string, equipment cabinet ↔ battery cabinet) — size for the string's maximum discharge current";

/** BUGFIX-1655: the split string's two parts; the link is claimed only when a battery cabinet was placed (the BOM
 *  line's condition). The overflow bridge spreads blocks evenly, so no particular battery cabinet is named. */
function splitClause(b: BatteriesInCabinetSummary, sp: number): string {
  const n = b.overflowCabinets ?? 0;
  const dest = n > 0 ? `in the battery cabinet${n === 1 ? "" : "s"}, joined by an inter-cabinet battery link` : "outside it";
  return `; 1 string is split: ${sp} of its ${b.stringSize} blocks in the equipment cabinet, ${b.stringSize - sp} ${dest}`;
}

/** EBATT-617: the rules 1–5 space below the equipment, stated only when it binds, with its own cap. The tier
 *  breakdown is printed only when it equals the capacity (a cabinet-load cap sits below it). */
function spaceClause(b: BatteriesInCabinetSummary): string {
  if (b.limitingFactor === "none" || b.limitingFactor === "vented") return "";
  const why = `limited by ${LIMIT_LABEL[b.limitingFactor]}`;
  if (b.capacity === 0) return `No space for a block below the equipment (${why}); `;
  const grid = b.capacity === b.tiersMax * b.perTierMax
    ? `${plural(b.tiersMax, "tier")} × ${plural(b.perTierMax, "block")}, ` : "";
  return `Space for ${plural(b.capacity, "block")} below the equipment (${grid}${why}); `;
}

/** The sizing-block line (plan "BOM"). Everything fits: "4 of 4 blocks fit in the cabinet: 2 tiers × 2 blocks".
 *  A binding constraint (EBATT-617): the space and its cap first, then the placed count, then rule 6 only when
 *  it left space unused: "Space for 6 blocks below the equipment (3 tiers × 2 blocks, limited by height); 1 of 2
 *  strings (4 × 12 V blocks each) placed in the cabinet: 2 tiers × 2 blocks — strings are not split across
 *  cabinets; 4 in 1 separate cabinet". A block voltage is printed only when the summary carries one. BUGFIX-1655,
 *  one string split at the boundary: "…; 1 whole string of 2 (4 × 12 V blocks each) and 2 blocks of another placed in
 *  the cabinet: 3 tiers × 2 blocks; 1 string is split: 2 of its 4 blocks in the equipment cabinet, 2 in the battery
 *  cabinet, joined by an inter-cabinet battery link; 2 in 1 separate cabinet". No whole string placed: "…; 3 blocks of
 *  1 of 2 strings (4 blocks each) placed in the cabinet: …". */
export function inCabinetSizingSentence(b: BatteriesInCabinetSummary): string {
  if (b.separate) return separateSizingSentence(b, b.separate); // ENCLUI: never "N of M fit in the cabinet"
  if (b.separateRacks) return separateRacksSizingSentence(b, b.separateRacks); // ENCLRACK
  const strings = b.stringSize > 0 ? b.required / b.stringSize : 0;
  const fitStrings = b.stringSize > 0 ? b.count / b.stringSize : 0;
  const bound = b.limitingFactor !== "none";
  const each = b.blockNominalV === undefined ? `${b.stringSize} blocks each` : `${b.stringSize} × ${b.blockNominalV} V blocks each`;
  const sp = b.splitBlocks ?? 0;
  const whole = Math.floor(fitStrings); // 0 when only part of the first string fits: "3 blocks of 1 of 2 strings"
  const head = strings > 1 && sp > 0 && whole === 0
    ? `${plural(sp, "block")} of 1 of ${strings} strings (${each}) placed in the cabinet`
    : strings > 1 && sp > 0
    ? `${plural(whole, "whole string")} of ${strings} (${each}) and ${plural(sp, "block")} of another placed in the cabinet`
    : strings > 1
    ? `${fitStrings} of ${strings} strings (${each}) ${bound ? "placed" : fitStrings === 1 ? "fits" : "fit"} in the cabinet`
    : `${b.count} of ${b.required} blocks ${bound ? "placed" : "fit"} in the cabinet`;
  const p = b.perTier;
  const layout = p.length === 0 ? "" : p.every((n) => n === p[0])
    ? `: ${plural(p.length, "tier")} × ${plural(p[0], "block")}` : `: ${p.length} tiers (${p.join(" + ")} blocks)`;
  const vented = b.limitingFactor === "vented" ? ` (limited by ${LIMIT_LABEL.vented})` : "";
  const string = sp > 0 ? splitClause(b, sp) : b.stringIntegrity === "string-does-not-fit" ? (b.capacity > 0 ? `; ${STRING_DOES_NOT_FIT_NOTE}` : "")
    : bound && b.count > 0 && b.count < b.capacity ? ` — ${WHOLE_STRINGS_NOTE}` : "";
  const rest = b.overflow === 0 ? ""
    : b.overflowCabinets === undefined ? `; ${b.overflow} in separate battery cabinets`
    : b.overflowCabinets === 0 ? `; ${b.overflow} not placed: the block fits no battery cabinet`
    : `; ${b.overflow} in ${plural(b.overflowCabinets, "separate cabinet")}`;
  return `${spaceClause(b)}${head}${layout}${vented}${string}${rest}`;
}

/** The in-cabinet lines: the blocks and one 19-inch shelf per used tier. Empty when none fit. The model is the
 *  committing run's (SceneData.batteryModel, BATTID #1120), else "Battery" (bomBatteryModel). */
export function batteryInCabinetBomLines(scene: SceneData): BomLineItem[] {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  const b = scene.equipmentRack?.batteriesInCabinet;
  const t = unit?.kind === "equipmentRack" ? unit.elevation.batteryTiers : undefined;
  if (!b || !t || b.count === 0) return [];
  return [
    { category: "battery", model: bomBatteryModel(scene),
      description: `Battery (in equipment cabinet) — ${plural(b.tiers, "tier")} below the equipment`,
      quantity: b.count, dimensions: formatDimsMm(t.batteryM.width, t.batteryM.depth, t.batteryM.height), weightKg: b.weightKg },
    { category: "shelf", model: "—", description: `19-inch fixed battery shelf, rated ${RACK_BATTERY_SHELF_MAX_KG} kg (in equipment cabinet)`,
      quantity: b.tiers, dimensions: null, weightKg: null },
  ];
}

type OverflowBom = { lines: BomLineItem[]; blocks: number; shelves: number; footprintM2: number; framesKg: number | null };

/** The overflow lines: the units the overflow bridge placed are the scene's only kind "cabinet". `blocks` is
 *  the placed count, so unplaced blocks are never listed. Cabinet-mode units, so metres as bom-generator. */
function overflowBomLines(scene: SceneData, b: BatteriesInCabinetSummary): OverflowBom {
  const units = scene.cabinets.filter((c) => c.kind === "cabinet");
  if (units.length === 0) return { lines: [], blocks: 0, shelves: 0, footprintM2: 0, framesKg: 0 };
  const ref = units[0].data;
  const blocks = units.reduce((n, u) => n + u.batteryCount, 0);
  const perCabinet = ref.charger_cabinet.charger_cabinet_actual_battery_shelves;
  return {
    blocks, shelves: perCabinet * units.length, footprintM2: units.length * ref.cabinet.width * ref.cabinet.depth, framesKg: 0,
    lines: [
      { category: "cabinet", model: ref.cabinet.cabinet_type, description: "Battery cabinet beside the equipment cabinet",
        quantity: units.length, dimensions: formatDimsMm(ref.cabinet.width, ref.cabinet.depth, ref.cabinet.height), weightKg: null },
      { category: "battery", model: bomBatteryModel(scene), description: "Battery (in battery cabinets)", quantity: blocks,
        dimensions: formatDimsMm(ref.battery.width, ref.battery.depth, ref.battery.height), weightKg: b.weightKg },
      { category: "shelf", model: "—", description: `Mounting shelf (${perCabinet} per cabinet)`,
        quantity: perCabinet * units.length, dimensions: null, weightKg: null },
    ],
  };
}

/** equipmentBom's summary plus the in-cabinet and overflow battery lines and totals; the same object without
 *  either. totalCabinets is left as is: equipmentBom already counts every scene unit (bom-lines.ts). */
export function withBatteryBomLines(bom: BomSummary, scene: SceneData): BomSummary {
  const b = scene.equipmentRack?.batteriesInCabinet;
  if (!b) return bom;
  const lines = batteryInCabinetBomLines(scene);
  const ov = b.separateRacks ? separateRackBomLines(scene, b.separateRacks, b.weightKg) : overflowBomLines(scene, b);
  if (lines.length === 0 && ov.lines.length === 0) return bom;
  const inCab = lines.length > 0 ? { count: b.count, tiers: b.tiers } : { count: 0, tiers: 0 };
  const link: BomLineItem[] = (b.splitBlocks ?? 0) > 0 && (b.overflowCabinets ?? 0) > 0 ? [{ category: "cable", model: "—",
    description: SPLIT_STRING_LINK_DESCRIPTION, quantity: 1, dimensions: null, weightKg: null }] : [];
  const blocks = inCab.count + ov.blocks;
  const batteryKg = b.weightKg === null ? null : blocks * b.weightKg;
  return {
    ...bom, lineItems: [...bom.lineItems, ...lines, ...ov.lines, ...link],
    totalBatteries: bom.totalBatteries + blocks, totalShelves: bom.totalShelves + inCab.tiers + ov.shelves,
    totalFootprintM2: bom.totalFootprintM2 + ov.footprintM2,
    // A partial sum is not a total (bom-lines.ts:225-226). ENCLRACK adds the rack frames' weight; never the cabinets'.
    totalWeightKg: bom.totalWeightKg === null || batteryKg === null || ov.framesKg === null
      ? null : bom.totalWeightKg + batteryKg + ov.framesKg,
  };
}
