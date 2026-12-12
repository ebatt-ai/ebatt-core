/**
 * BOM line types and formatting helpers, moved verbatim from bom-generator.ts
 * (EBATT-597 Sprint 3) to keep that file under the 300-line cap, plus the
 * equipment-rack BOM lines (EBATT-597 Sprint 3) and the rectifier-module line
 * (EBATT-601).
 */
import { isPriceAged } from "@/lib/dc-systems/pick-price";
import { batteryReviewCaveat, type BatteryReviewState } from "@/lib/batteries/review-caveat";
import type { ComponentReviewStatus, ComponentType } from "../components/types";
import { INDICATIVE_ENVELOPE_LABEL } from "../quotes/labels";
import { EQUIPMENT_SCENE } from "./equipment-rack-geometry";
import type {
  ChargerEnvelopeSceneSummary,
  EquipmentRackSceneData,
  EquipmentRackSceneSummary,
  SceneData,
} from "./scene-types";

export interface BomLineItem {
  category:
    | "cabinet" | "battery" | "shelf" | "frame" | "seismic-kit"
    | "dc-system" | "dc-charger" | "dc-battery-enclosure"
    | "equipment-component" | "cable";
  model: string;
  description: string;
  quantity: number;
  /** Dimensions string in mm (e.g. "800 × 600 × 2100"). Null if unavailable. */
  dimensions: string | null;
  /** Per-unit weight in kg. Null if unavailable. */
  weightKg: number | null;
  /** EBATT-597, equipment lines only: the catalogue row's review status, verbatim. */
  reviewStatus?: ComponentReviewStatus;
  /** EBATT-597, sub-rack lines only. */
  modulesFitted?: number;
  moduleSlots?: number;
}

export interface BomSummary {
  lineItems: BomLineItem[];
  totalCabinets: number;
  totalBatteries: number;
  totalShelves: number;
  /** Total cabinet footprint in m². */
  totalFootprintM2: number;
  /** Total weight in kg. Null when weight data unavailable. */
  totalWeightKg: number | null;
}

/** Converts meters to mm, rounded to nearest integer. */
export function mToMm(m: number): number {
  return Math.round(m * 1000);
}

/** Formats dimensions (in meters) as "W × D × H mm" string. */
export function formatDimsMm(w: number, d: number, h: number): string {
  return `${mToMm(w)} × ${mToMm(d)} × ${mToMm(h)} mm`;
}

/** EBATT-768 (#689): which recommendation the enclosure came from. "sent to the studio" only when
 *  the snapshot's Send-to-Studio choice named the slot; a configurator save records both picks and
 *  no choice. */
function chargerPickText(pick: ChargerEnvelopeSceneSummary["pick"]): string {
  return pick.chosen
    ? `the ${pick.slot} system sent to the studio`
    : `the ${pick.slot} system of the saved result, which records no Send-to-Studio choice`;
}

/**
 * Provenance suffix for the charger enclosure line. Catalog pricing is
 * INDICATIVE until a vendor quote, and `dc_systems` rows are all
 * `review_status='unreviewed'` — both are surfaced verbatim, never upgraded.
 * Cost/currency are nullable here as on `dcSystem` (EBATT-709), so a row
 * without them says so rather than printing a price the catalog does not hold.
 * A stored price whose vintage has aged by `now` is withheld the same way
 * (OD-37 at read time, EBATT-709): the line says "price on request".
 *
 * The price is attributed to the SYSTEM, never to this enclosure. It arrives as
 * `DcRecommendedSystem.estimatedLandedCost`, which `dc-system/engine.ts` derives
 * from `system.totalPrice` of a whole `dc_systems` row — a row that prices the
 * charger AND battery enclosures together. Printing it bare after an enclosure
 * description would tell a procurement reader that one charger cubicle costs the
 * whole system's landed price, and in cabinet mode the batteries are the user's
 * own (already itemised on the cabinet/battery/shelf lines of this same BOM), so
 * the system total covers an enclosure the design does not even use. The DC
 * branch above already draws this line: it puts the price on the `dc-system`
 * summary line and leaves its enclosure lines unpriced.
 *
 * EBATT-768 (#689): both returns end with which recommendation the enclosure came
 * from and whether a Send-to-Studio choice named it (`chargerPickText`).
 */
export function chargerProvenance(env: ChargerEnvelopeSceneSummary, now: Date = new Date()): string {
  const vintage = [env.dataVintage, env.reviewStatus].filter(Boolean).join(", ");
  const vendor = env.vendorDescription
    ? `${env.vendorDescription} DC system`
    : "DC system";
  const pick = chargerPickText(env.pick);
  if (env.estimatedLandedCost == null || !env.landedCostCurrency || isPriceAged(env.dataVintage, now)) {
    return `from the ${vendor}, price on request (${vintage}); ${pick}`;
  }
  const price = env.estimatedLandedCost.toLocaleString("en-US", {
    maximumFractionDigits: 0,
  });
  return (
    `from the ${vendor}; ${price} ${env.landedCostCurrency} is the ` +
    `WHOLE-SYSTEM landed cost, not this enclosure alone ` +
    `(INDICATIVE · ${vintage}); ${pick}`
  );
}

/** RFC 4180 — escape field if it contains comma, quote, or newline. */
function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Converts BOM summary to CSV string (RFC 4180 compliant).
 * EBATT-719 Sprint 4 (spec §4.7): an optional review status appends the caveat
 * as a trailing footer block; absent, null or `verified` keeps the CSV byte-identical.
 */
export function bomToCsv(bom: BomSummary, batteryReviewStatus?: BatteryReviewState | null): string {
  const header = "Category,Model,Description,Quantity,Dimensions,Weight (kg)";
  const rows = bom.lineItems.map(
    (item) =>
      [
        csvEscape(item.category),
        csvEscape(item.model),
        csvEscape(item.description),
        String(item.quantity),
        item.dimensions ? csvEscape(item.dimensions) : "N/A",
        item.weightKg !== null ? String(item.weightKg) : "N/A",
      ].join(","),
  );
  const footer = [
    "",
    `Total Cabinets,${bom.totalCabinets}`,
    `Total Batteries,${bom.totalBatteries}`,
    `Total Shelves,${bom.totalShelves}`,
    `Total Footprint (m²),${bom.totalFootprintM2.toFixed(2)}`,
  ];
  const caveat = batteryReviewCaveat(batteryReviewStatus);
  return [header, ...rows, ...footer, ...(caveat ? ["", csvEscape(caveat)] : [])].join("\n");
}

// Single declaration lives in the quotes labels module (EBATT-666); re-exported so the existing
// importers (drawings/project-equipment-rack.ts, the equipment BOM test) keep their import path.
export { INDICATIVE_ENVELOPE_LABEL };

const COMPONENT_CLASS_LABELS: Readonly<Record<ComponentType, string>> = {
  rectifier_module: "Rectifier module",
  subrack: "Sub-rack",
  dc_distribution: "DC distribution",
  battery_changeover: "Battery changeover",
  meter_panel: "Meter panel",
  ac_changeover: "AC changeover",
  mccb_panel: "MCCB panel",
  bms_panel: "BMS panel",
  inverter_space: "Inverter space",
  controller: "System controller", // EBATT-603
  bus_tie: "Bus tie", // EBATT-625
  battery_isolator: "Battery isolator",
  battery_fuse: "Battery fuse",
  lvd: "Low-voltage disconnect",
};

/** One `equipment-component` line per slot, top-down; the sub-rack line carries its module fill. */
export function equipmentBomLines(el: EquipmentRackSceneData): BomLineItem[] {
  const S = EQUIPMENT_SCENE;
  return el.slots.map((s): BomLineItem => {
    const fill =
      s.moduleSlots !== undefined
        ? ` · ${s.modulesFitted ?? 0} of ${s.moduleSlots} module positions fitted`
        : "";
    return {
      category: "equipment-component",
      model: s.modelNumber,
      description: `${COMPONENT_CLASS_LABELS[s.componentType]}: ${s.label} — ${s.ruHeight}U at RU ${s.startRu}${fill} · ${INDICATIVE_ENVELOPE_LABEL}`,
      quantity: 1, // RackSlot.quantity is the literal 1
      dimensions:
        s.depthM === null
          ? null
          : formatDimsMm(S.FACEPLATE_WIDTH_M, s.depthM, s.ruHeight * S.RU_M),
      weightKg: null, // the scene carries no per-slot weight; never guess
      reviewStatus: s.reviewStatus,
      ...(s.moduleSlots !== undefined
        ? { modulesFitted: s.modulesFitted ?? 0, moduleSlots: s.moduleSlots }
        : {}),
    };
  });
}

/** EBATT-601: the one rectifier-module line, the main procurement line of a derived design. Null
 *  without the module identity or with no module fitted; then the BOM is exactly the slot lines. */
export function rectifierModuleBomLine(eq: EquipmentRackSceneSummary): BomLineItem | null {
  const m = eq.rectifierModule;
  if (!m || eq.moduleCount <= 0) return null;
  const subracks = `${eq.subrackCount} sub-rack${eq.subrackCount === 1 ? "" : "s"}`;
  return {
    category: "equipment-component",
    model: m.modelNumber,
    description: `${COMPONENT_CLASS_LABELS.rectifier_module}: ${m.name} — ${eq.moduleCount} fitted (${m.redundancy}) across ${subracks}`,
    quantity: eq.moduleCount,
    dimensions: null, // modules sit inside the sub-rack lines' envelopes; no envelope of their own
    weightKg: null, // as the slot lines: the scene carries no per-unit weight; never guess
    reviewStatus: m.reviewStatus,
  };
}

/** EBATT-603 line descriptions, verbatim from plan dsc-controller rev 1. */
const CONTROLLER_LINE_NOTES: Readonly<Record<"slot" | "external", string>> = {
  slot: "fits the controller position of the first shelf",
  external: "external controller — mounting not modelled",
};

/** EBATT-603: the one system-controller line of a derived design. Null without a controller summary
 *  or for an 'integrated' shelf (its own line already includes the controller; BomPanel notes it).
 *  quantity 1 per system, not per shelf (judgement: one Smartpack S supervises every rectifier of
 *  the system; standard Eltek practice). */
export function controllerBomLine(eq: EquipmentRackSceneSummary): BomLineItem | null {
  const c = eq.controller;
  if (!c || c.provision === "integrated") return null;
  return {
    category: "equipment-component",
    model: c.modelNumber,
    description: `${COMPONENT_CLASS_LABELS.controller}: ${c.name} — ${CONTROLLER_LINE_NOTES[c.provision]}`,
    quantity: 1,
    dimensions: null, // inside the shelf's envelope (slot) or mounting not modelled (external)
    weightKg: null, // 0083 carries no controller weight (data gap); never guess
    reviewStatus: c.reviewStatus,
  };
}

/** The whole BOM of an equipment-bridge scene; null for every other scene. */
export function equipmentBom(scene: SceneData): BomSummary | null {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  if (!scene.equipmentRack || unit?.kind !== "equipmentRack") return null;
  const el = unit.elevation;
  const weightGap = scene.equipmentRack.dataGaps.some((g) => g.field === "weight_kg");
  // Order: slot lines, then the module line, then the one controller line (EBATT-603).
  const extra = [rectifierModuleBomLine(scene.equipmentRack), controllerBomLine(scene.equipmentRack)]
    .filter((l): l is BomLineItem => l !== null);
  return {
    lineItems: [...equipmentBomLines(el), ...extra],
    totalCabinets: scene.cabinets.length,
    totalBatteries: 0,
    totalShelves: 0,
    // A wall cabinet hangs at its mounting height and occupies no floor (plan §R3).
    totalFootprintM2: el.wallMounted ? 0 : el.widthM * el.depthM,
    // A partial sum is not a total: null when any slot lacks weight_kg (RackDataGap).
    totalWeightKg: weightGap ? null : scene.equipmentRack.totalWeightKg,
  };
}

/** BATTID (D3, #1120): a battery BOM row's model when no source named one. */
export const UNKNOWN_BATTERY_MODEL = "Battery";

/** The key a studio commit spreads into its scene: {} without a model, so an unnamed scene keeps its keys. */
export function sceneBatteryModel(model: string | undefined): Pick<SceneData, "batteryModel"> {
  return model ? { batteryModel: model } : {};
}

/** A battery row's model: the committing form's (SceneData.batteryModel), else the scene's own battery name (only the
 *  AI mechanical handshake sets one; layout-calculator.ts:222 defaults it to "Battery"), else UNKNOWN_BATTERY_MODEL. */
export function bomBatteryModel(scene: Pick<SceneData, "batteryModel">, sceneName?: string): string {
  return scene.batteryModel || sceneName || UNKNOWN_BATTERY_MODEL;
}
