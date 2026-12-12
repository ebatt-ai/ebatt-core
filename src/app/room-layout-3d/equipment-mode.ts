/**
 * Equipment-mode pure client core (EBATT-593 Sprint 2; DSC-P4; PRD v2 §4.4 as
 * re-grounded by plan dsc-p4 rev 2.1 §1 and §R4): form state → the DSC-P2
 * POST /api/v1/equipment-racks/optimize body, validation, module filtering by
 * DC voltage and the sub-rack auto-pick, unit-tested before any UI or hook
 * consumes them. The rack-mode.ts / dc-mode.ts precedent, third instantiation:
 * FormState is type-only; this module never value-imports DesignFormPanel.
 */
import { PROVISION_CONTROLLER_IDS, type ComponentType, type PowerComponentInput } from "@/lib/components/types";
import { EQUIPMENT_RACK_PROFILE_IDS, EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import { RU_SLOTTING_LIMITS, type RuSlottingBody } from "@/lib/calculations/shared/ru-slotting-schemas";
import type { ElevationTemplateId, EquipmentRackProfile, Redundancy } from "@/lib/calculations/shared/ru-slotting-types";
import type { BatteryChemistry } from "@/lib/batteries/schemas";
import type { InCabinetBattery, StringSizeSource } from "@/lib/3d/battery-in-cabinet";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import {
  STUDIO_BATTERY_MAX_DIMENSION_MM, STUDIO_BATTERY_MAX_NOMINAL_V, STUDIO_BATTERY_MAX_WEIGHT_KG,
} from "@/lib/project-context/studio-batteries-schema";
import type { FormState } from "./DesignFormPanel";

/** PRD v2 §4.4. The 0080 seed has 24 V and 48 V modules only (§R4). */
export const EQUIPMENT_VOLTAGES_DC = [24, 48, 110, 125, 220] as const;

/** RU-occupying panel classes for the checklist. Never rectifier_module / subrack:
 *  those enter only through `demand.derived` (P2 decision Q4). Never controller:
 *  not RU-occupying (EBATT-603). */
export const EQUIPMENT_PANEL_TYPES: readonly ComponentType[] = [
  "dc_distribution", "battery_changeover", "meter_panel", "ac_changeover",
  "mccb_panel", "bms_panel", "inverter_space",
];

/** ENCLUI (EBATT-624): where the batteries go when "Include batteries" is ticked. */
export const BATTERY_ENCLOSURES = ["in-cabinet", "separate"] as const;
export type BatteryEnclosure = (typeof BATTERY_ENCLOSURES)[number];
/** ENCLRACK (EBATT-626): every Battery enclosure choice; "racks" = separate open racks. The select renders this list
 *  from Sprint 5 (BatteryEnclosureSection); until then only a stored selection can set "racks". */
export const BATTERY_ENCLOSURE_CHOICES = [...BATTERY_ENCLOSURES, "racks"] as const;
export type BatteryEnclosureChoice = (typeof BATTERY_ENCLOSURE_CHOICES)[number];

export interface EquipmentFormState {
  profileId: string;
  rectificationKw: string;
  voltageDc: string;
  redundancy: Redundancy;
  /** "" or an id not rated for voltageDc ⇒ the first voltage-matched module (id order). */
  moduleComponentId: string;
  /** "" ⇒ auto-pick (compatibleSubracks()[0]); an id ⇒ the user's override. */
  subrackComponentId: string;
  /** componentId → quantity text; absent, "" or "0" ⇒ not in the rack. */
  panelQuantities: Record<string, string>;
  templatePreference: "auto" | ElevationTemplateId;
  /** EBATT-606: "Batteries in this cabinet" (Sprint 6 control). Absent ⇒ unticked. */
  batteriesInCabinet?: boolean;
  /** EBATT-606: "" or absent ⇒ unknown chemistry (both rule-8 notes). */
  batteryChemistry?: BatteryChemistry | "";
  /** ENCLUI: the "Battery enclosure" select (Sprint 5). Absent ⇒ "in-cabinet" (today). ENCLRACK: or "racks". */
  batteryEnclosure?: BatteryEnclosureChoice;
  /** ENCLUI: the typed separate-cabinet count; "" or absent ⇒ the fit (DP5). */
  enclosureCount?: string;
}

/** ENCLUI: the enclosure choice; anything else reads as "in-cabinet", so every existing form and save is unchanged. */
export const batteryEnclosureOf = (eq: EquipmentFormState | undefined): BatteryEnclosureChoice =>
  (eq?.batteryEnclosure === "separate" || eq?.batteryEnclosure === "racks" ? eq.batteryEnclosure : "in-cabinet");

/** The demo inputs (plan §1 Runtime Acceptance: 6 kW / 48 V / n+1 / wall-12u-600). */
export const INITIAL_EQUIPMENT_FORM: EquipmentFormState = {
  profileId: "wall-12u-600", rectificationKw: "6", voltageDc: "48", redundancy: "n+1",
  moduleComponentId: "", subrackComponentId: "", panelQuantities: {}, templatePreference: "auto",
};

/** The fields validation reads (a Pick, so the §8.A probe needs no full FormState). */
export type EquipmentFormSource = Pick<FormState, "roomLength" | "roomWidth" | "roomHeight" | "equipment">;

const byteCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ofType = (rows: readonly PowerComponentInput[], type: ComponentType): PowerComponentInput[] =>
  rows.filter((r) => r.component_type === type).sort((a, b) => byteCompare(a.id, b.id));

/** Rectifier modules rated for exactly `voltageDc`. */
export function modulesForVoltage(rows: readonly PowerComponentInput[], voltageDc: number): PowerComponentInput[] {
  return ofType(rows, "rectifier_module").filter((m) => m.voltage_dc === voltageDc);
}

/** The `compatible` rule of resolveDerivedDemand (engine-ru-demand.ts), term for term,
 *  so the auto-pick never offers a sub-rack the P2 compat prune removes. */
export function isSubrackCompatible(subrack: PowerComponentInput, module: PowerComponentInput, voltageDc: number): boolean {
  return module.series !== null && (subrack.accepts_module_series ?? []).includes(module.series) &&
    module.voltage_dc === voltageDc && (subrack.voltage_dc === null || subrack.voltage_dc === voltageDc);
}

/** RU_DEMAND.REDUNDANCY_MODULES (engine-ru-demand.ts:16), mirrored: that module is server-only. */
const REDUNDANCY_MODULES: Readonly<Record<Redundancy, number>> = { n: 0, "n+1": 1, "n+2": 2 };

/** resolveDerivedDemand's moduleCount (engine-ru-demand.ts:58-62), term for term, so the auto-pick
 *  ranks shelves by the count the engine will fit. Null when kW or the module's power_w is not positive. */
export function derivedModuleCount(
  module: PowerComponentInput, rectificationKw: number, redundancy: Redundancy,
): number | null {
  if (!Number.isFinite(rectificationKw) || rectificationKw <= 0 || module.power_w === null || module.power_w <= 0) return null;
  const demandW = Math.round(rectificationKw * 1e6) / 1e3; // the engine's 1 mW rounding
  return Math.ceil(demandW / module.power_w) + REDUNDANCY_MODULES[redundancy];
}

/** (judgement, EBATT-603) At equal shelf count a shelf that brings its controller (integrated, or a
 *  controller slot the BOM fills) ranks before one needing an external controller or of unknown
 *  provision: a self-contained system beats one needing an external controller. */
const provisionRank = (s: PowerComponentInput): number =>
  (s.controller_provision === "integrated" || s.controller_provision === "slot" ? 0 : 1);

/** Compatible sub-racks, auto-pick first: fewest shelves for `moduleCount` (no key when null), then
 *  provisionRank, then most module slots, then lowest u_height, then id byte order. (judgement:
 *  owner review at the EBATT-593 Sprint 2 gate; EBATT-603 adds the shelf-count and provision keys) */
export function compatibleSubracks(
  rows: readonly PowerComponentInput[], module: PowerComponentInput, voltageDc: number,
  moduleCount: number | null = null,
): PowerComponentInput[] {
  const shelves = (s: PowerComponentInput): number =>
    (moduleCount === null ? 0 : s.module_slots ? Math.ceil(moduleCount / s.module_slots) : Infinity);
  return ofType(rows, "subrack").filter((s) => isSubrackCompatible(s, module, voltageDc)).sort((a, b) =>
    shelves(a) - shelves(b) ||
    provisionRank(a) - provisionRank(b) ||
    (b.module_slots ?? 0) - (a.module_slots ?? 0) ||
    (a.u_height ?? Infinity) - (b.u_height ?? Infinity) ||
    byteCompare(a.id, b.id));
}

/** EBATT-603: the catalogue controller a derived design adds for `subrack` (PROVISION_CONTROLLER_IDS);
 *  null for 'integrated', an unknown provision, or a controller row not in `rows`. */
export function controllerFor(
  rows: readonly PowerComponentInput[], subrack: PowerComponentInput,
): PowerComponentInput | null {
  const p = subrack.controller_provision;
  if (p !== "slot" && p !== "external") return null;
  return rows.find((r) => r.id === PROVISION_CONTROLLER_IDS[p] && r.component_type === "controller") ?? null;
}

/** Checklist rows: EQUIPMENT_PANEL_TYPES order, then id. */
export function panelRows(rows: readonly PowerComponentInput[]): PowerComponentInput[] {
  return EQUIPMENT_PANEL_TYPES.flatMap((t) => ofType(rows, t));
}

/** The module and sub-rack the form resolves to. The selects display exactly these. */
export function resolveEquipmentComponents(
  rows: readonly PowerComponentInput[], eq: EquipmentFormState,
): { module: PowerComponentInput | null; subrack: PowerComponentInput | null } {
  const voltageDc = Number(eq.voltageDc);
  const modules = modulesForVoltage(rows, voltageDc);
  const module = modules.find((m) => m.id === eq.moduleComponentId) ?? modules[0] ?? null;
  if (!module) return { module: null, subrack: null };
  const subracks = compatibleSubracks(rows, module, voltageDc, derivedModuleCount(module, Number(eq.rectificationKw), eq.redundancy));
  return { module, subrack: subracks.find((s) => s.id === eq.subrackComponentId) ?? subracks[0] ?? null };
}

export interface ValidatedEquipmentInputs {
  roomLength: number;
  roomWidth: number;
  roomHeight: number;
  profile: EquipmentRackProfile;
  voltageDc: number;
  /** The rows the body references (module, sub-rack, its controller (EBATT-603), checked panels): the bridge's lookup set. */
  components: PowerComponentInput[];
  body: RuSlottingBody;
}
export type EquipmentDesignValidation =
  | { ok: true; inputs: ValidatedEquipmentInputs }
  | { ok: false; error: string };

/** Exact user-facing strings (asserted byte-exact in tests, the rack-mode §4.2 convention). */
export const EQUIPMENT_ROOM_DIMS_ERROR = "Room dimensions must be positive numbers.";
export const EQUIPMENT_PROFILE_ERROR = "Pick a rack profile.";
export const EQUIPMENT_KW_ERROR =
  `Rectification (kW) must be a number above 0 and at most ${RU_SLOTTING_LIMITS.MAX_RECTIFICATION_KW}.`;
export const EQUIPMENT_PANEL_QTY_ERROR =
  `Panel quantities must be whole numbers from 0 to ${RU_SLOTTING_LIMITS.MAX_QUANTITY}.`;
export const noModuleMessage = (voltageDc: number): string =>
  `No rectifier module in the catalogue for ${voltageDc} V DC`;
export const noSubrackMessage = (module: PowerComponentInput, voltageDc: number): string =>
  `No sub-rack in the catalogue accepts ${module.name} at ${voltageDc} V DC`;

export function validateEquipmentDesignForm(
  form: EquipmentFormSource, rows: readonly PowerComponentInput[],
): EquipmentDesignValidation {
  const roomLength = parseFloat(form.roomLength);
  const roomWidth = parseFloat(form.roomWidth);
  const roomHeight = parseFloat(form.roomHeight);
  if ([roomLength, roomWidth, roomHeight].some((v) => isNaN(v) || v <= 0)) {
    return { ok: false, error: EQUIPMENT_ROOM_DIMS_ERROR };
  }
  const eq = form.equipment ?? INITIAL_EQUIPMENT_FORM;
  const profileId = EQUIPMENT_RACK_PROFILE_IDS.find((id) => id === eq.profileId);
  const profile = EQUIPMENT_RACK_PROFILES.find((p) => p.id === profileId);
  if (!profileId || !profile) return { ok: false, error: EQUIPMENT_PROFILE_ERROR };
  const kw = Number(eq.rectificationKw);
  if (!Number.isFinite(kw) || kw <= 0 || kw > RU_SLOTTING_LIMITS.MAX_RECTIFICATION_KW) {
    return { ok: false, error: EQUIPMENT_KW_ERROR };
  }
  const voltageDc = Number(eq.voltageDc);
  const { module, subrack } = resolveEquipmentComponents(rows, eq);
  if (!module) return { ok: false, error: noModuleMessage(voltageDc) };
  if (!subrack) return { ok: false, error: noSubrackMessage(module, voltageDc) };
  const explicit: { componentId: string; quantity: number }[] = [];
  for (const [componentId, text] of Object.entries(eq.panelQuantities)) {
    if (text.trim() === "") continue;
    const quantity = Number(text);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > RU_SLOTTING_LIMITS.MAX_QUANTITY) {
      return { ok: false, error: EQUIPMENT_PANEL_QTY_ERROR };
    }
    if (quantity > 0) explicit.push({ componentId, quantity });
  }
  explicit.sort((a, b) => byteCompare(a.componentId, b.componentId)); // deterministic body bytes
  const byId = new Map(rows.map((r) => [r.id, r]));
  const controller = controllerFor(rows, subrack); // EBATT-603: bridge lookup only, never in the body
  const components = [module, subrack, ...(controller ? [controller] : []), ...explicit.flatMap((e) => byId.get(e.componentId) ?? [])];
  const body: RuSlottingBody = {
    profileIds: [profileId],
    demand: {
      explicit,
      derived: { rectificationKw: kw, voltageDc, redundancy: eq.redundancy, moduleComponentId: module.id, subrackComponentId: subrack.id },
    },
    ...(eq.templatePreference === "auto" ? {} : { rules: { templateIds: [eq.templatePreference] } }),
  };
  return { ok: true, inputs: { roomLength, roomWidth, roomHeight, profile, voltageDc, components, body } };
}

/** The fields the in-cabinet battery inputs read (a Pick, as EquipmentFormSource). */
export type InCabinetFormSource = Pick<FormState,
  "equipment" | "batteryWidth" | "batteryDepth" | "batteryHeight" | "batteryCount" | "batteryNominalVoltage" | "batteryWeightKg">;
export type InCabinetBatteryInputs =
  | { ok: true; battery: InCabinetBattery; required: number; stringSize: number;
      stringSizeSource: StringSizeSource; blockNominalV: number; chemistry: BatteryChemistry | null }
  | { ok: false; error: string };

/** EBATT-606 exact user-facing strings (byte-exact in tests, the rack-mode convention). The ranges are the
 *  save schema's (studioBatteriesInCabinetSchema), so Generate refuses what the save cannot store (#1536). */
export const IN_CABINET_DIMS_ERROR =
  `Battery width, depth and height must be positive numbers up to ${STUDIO_BATTERY_MAX_DIMENSION_MM} mm.`;
export const IN_CABINET_COUNT_ERROR = `Battery count must be a whole number from 1 to ${MAX_DESIGN_BATTERY_COUNT}.`;
export const IN_CABINET_WEIGHT_ERROR =
  `Battery weight must be a positive number up to ${STUDIO_BATTERY_MAX_WEIGHT_KG} kg, or empty if unknown.`;
export const IN_CABINET_NOMINAL_V_ERROR =
  `Battery nominal voltage must be a positive number up to ${STUDIO_BATTERY_MAX_NOMINAL_V} V.`;
/** Operator amendment 2026-10-05: tolerance for "voltageDc / block nominal V is a whole number". */
const STRING_SIZE_TOLERANCE = 1e-9;
/** #1536: the save schema's bound, positive().max(max). */
const inRange = (v: number, max: number): boolean => Number.isFinite(v) && v > 0 && v <= max;

/** Operator amendment 2026-10-05: n = voltageDc / blockNominalV when n is a positive whole number,
 *  n ≤ required and required % n === 0; otherwise the whole count is one string. */
export function deriveStringSize(
  voltageDc: number, blockNominalV: number, required: number,
): { stringSize: number; stringSizeSource: StringSizeSource } {
  const n = voltageDc / blockNominalV;
  const r = Math.round(n);
  const byVoltage = Number.isFinite(n) && r >= 1 && Math.abs(n - r) <= STRING_SIZE_TOLERANCE &&
    r <= required && required % r === 0;
  return byVoltage ? { stringSize: r, stringSizeSource: "voltage" } : { stringSize: required, stringSizeSource: "total" };
}

/** EBATT-606: null unless "Batteries in this cabinet" is ticked; then the battery fields the in-cabinet
 *  fit reads, parsed. The string size is derived per the operator amendment (deriveStringSize). */
export function inCabinetBatteryInputs(form: InCabinetFormSource): InCabinetBatteryInputs | null {
  const eq = form.equipment ?? INITIAL_EQUIPMENT_FORM;
  if (eq.batteriesInCabinet !== true) return null;
  const [widthMm, depthMm, heightMm] = [form.batteryWidth, form.batteryDepth, form.batteryHeight].map(Number);
  if (![widthMm, depthMm, heightMm].every((v) => inRange(v, STUDIO_BATTERY_MAX_DIMENSION_MM))) return { ok: false, error: IN_CABINET_DIMS_ERROR };
  const required = Number(form.batteryCount);
  if (!Number.isInteger(required) || required < 1 || required > MAX_DESIGN_BATTERY_COUNT) {
    return { ok: false, error: IN_CABINET_COUNT_ERROR };
  }
  const weightKg = form.batteryWeightKg.trim() === "" ? null : Number(form.batteryWeightKg);
  if (weightKg !== null && !inRange(weightKg, STUDIO_BATTERY_MAX_WEIGHT_KG)) return { ok: false, error: IN_CABINET_WEIGHT_ERROR };
  const blockNominalV = Number(form.batteryNominalVoltage);
  if (!inRange(blockNominalV, STUDIO_BATTERY_MAX_NOMINAL_V)) return { ok: false, error: IN_CABINET_NOMINAL_V_ERROR };
  const { stringSize, stringSizeSource } = deriveStringSize(Number(eq.voltageDc), blockNominalV, required);
  return {
    ok: true, battery: { widthMm, depthMm, heightMm, weightKg }, required, stringSize, stringSizeSource,
    blockNominalV, chemistry: eq.batteryChemistry || null,
  };
}
