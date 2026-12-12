/**
 * EBATT-605 (programme dsc-demo-fixes, item MODEKEEP): the in-memory, per-design-mode
 * scene cache behind the Design Studio segment switch. Pure and fetch-free, so the
 * §8.A probe imports it (the studio-selection.ts precedent). FormState is type-only.
 * EBATT-621 (#1544): equipment keys BATTERY and CLEARANCES while batteries are in the cabinet.
 * EBATT-624 (ENCLUI): equipment keys the cabinet-mode fields while "Separate enclosed cabinets" is chosen.
 * EBATT-626 (ENCLRACK): equipment keys the rack fields while "Separate open racks" is chosen.
 */
import { EMPTY_OVERRIDES, type PlacementOverrides } from "@/lib/3d/placement-overrides";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ChargerEnvelope } from "./charger-envelope";
import type { ValidatedDcInputs } from "./dc-mode";
import type { FormState } from "./DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, inCabinetBatteryInputs } from "./equipment-mode";
import type { EquipmentRebridge } from "./generate-paths/equipment-generate";
import type { DesignMode, ValidatedRackInputs } from "./rack-mode";

/** What handleCandidateSwitch / handleRackConfigSwitch need to act on a restored scene. */
export interface ModeRebridgeState {
  rack: { config: RackConfigCandidate; frame: CabinetRow; inputs: ValidatedRackInputs } | null;
  rackConfigs: RackConfigCandidate[] | null;
  rackConfigIndex: number;
  dc: { rec: DcRecommendOptionPayload; inputs: ValidatedDcInputs } | null;
  equipment: EquipmentRebridge | null;
}

/** One mode's last drawn design, keyed by the inputs that drew it. */
export interface ModeSceneEntry {
  result: LayoutOptimizationResult;
  sceneData: SceneData;
  selectedIndex: number;
  inputsKey: string;
  rebridge: ModeRebridgeState;
}

export interface ModeCacheSlot {
  scene?: ModeSceneEntry;
  overrides?: PlacementOverrides;
}
export type ModeSceneCache = Readonly<Partial<Record<DesignMode, ModeCacheSlot>>>;

/** Inputs a generate path reads from outside the form. */
export interface ModeKeyExtras {
  chargerEnvelope: ChargerEnvelope | null; // cabinet only (withChargerEnvelope)
  dcSendSavedAt: number | null; // dc only (the held one-shot payload)
}

const CABINET_ONLY = [
  "cabinetId", "cabinetMode", "customCabinetWidth", "customCabinetDepth",
  "customCabinetHeight", "customWallThickness", "customCompartments", "includeCharger",
] as const;
const BATTERY = [
  "batteryWidth", "batteryDepth", "batteryHeight", "batteryCount", "batteryNominalVoltage", "batteryWeightKg",
  "batteryModel", // BATTID (J8): stamped into the committed scene (SceneData.batteryModel)
] as const;
const RACK_ONLY = ["rackFrameId", "seismicRequirement"] as const;
const CLEARANCES = [
  "clearancePreset", "terminalClearance", "rearClearance", "sideClearance", "betweenBlocks", "shelfThickness",
] as const;

/** Fields a mode's generate path never reads (EBATT-605 §2.3 D4). Everything
 *  else is keyed, so a field added to FormState later invalidates by default. */
export const MODE_KEY_IGNORED: Readonly<Record<DesignMode, readonly (keyof FormState)[]>> = {
  cabinet: ["equipment", ...RACK_ONLY],
  rack: ["equipment", ...CABINET_ONLY],
  dc: ["equipment", ...CABINET_ONLY, ...BATTERY, ...RACK_ONLY],
  equipment: [...CABINET_ONLY, ...RACK_ONLY],
};

/** EBATT-621 (#1544): the equipment path reads BATTERY (inCabinetBatteryInputs) and CLEARANCES (the fit,
 *  the overflow count and the rebridge, via currentClearances) only while "Batteries in this cabinet" is
 *  ticked, so the key ignores them exactly when the path's own gate is shut. */
const EQUIPMENT_IN_CABINET_ONLY: readonly (keyof FormState)[] = [...BATTERY, ...CLEARANCES];

/** ENCLUI: the separate path reads the cabinet-mode selection (getSelectedCabinetTemplate: cabinetMode, cabinetId,
 *  the custom dims), never includeCharger, so the key keeps those while "Separate enclosed cabinets" is chosen. */
const EQUIPMENT_SEPARATE_KEYED: ReadonlySet<string> = new Set(CABINET_ONLY.filter((k) => k !== "includeCharger"));

/** ENCLRACK (EBATT-626): the racks path reads the rack family and seismic class (sizeSeparateRacks) and never the
 *  cabinet-mode fields, so the key keeps RACK_ONLY while "Separate open racks" is chosen. */
const EQUIPMENT_RACKS_KEYED: ReadonlySet<string> = new Set(RACK_ONLY);

/** Plain objects with sorted keys, so insertion order never changes a key. */
function sorted(v: unknown): unknown {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])]));
}

/** The inputs `mode`'s Generate would read from `form` (designMode and the session-only batteryOnlyMode,
 *  batteryVoltageSource and aisleWidth excluded; BATTID's batteryId and batteryManufacturer too: no generate path reads them). */
export function modeInputsKey(form: FormState, mode: DesignMode, extras: ModeKeyExtras): string {
  const gateShut = mode === "equipment" && inCabinetBatteryInputs(form) === null;
  const choice = mode === "equipment" && !gateShut ? batteryEnclosureOf(form.equipment) : null;
  const keyed = choice === "separate" ? EQUIPMENT_SEPARATE_KEYED : choice === "racks" ? EQUIPMENT_RACKS_KEYED : null;
  const ignored = new Set<string>([
    "designMode", "batteryOnlyMode", "batteryVoltageSource", "batteryId", "batteryManufacturer",
    "aisleWidth", // EBATT-815 P09: session-only warning input; no generate path reads it, so it must not invalidate a scene
    ...MODE_KEY_IGNORED[mode].filter((k) => !keyed?.has(k)),
    ...(gateShut ? EQUIPMENT_IN_CABINET_ONLY : []),
  ]);
  const fields: Record<string, unknown> = Object.fromEntries(
    Object.entries(form).filter(([k]) => !ignored.has(k)),
  );
  if (mode === "equipment") fields.equipment = form.equipment ?? INITIAL_EQUIPMENT_FORM;
  const extra = mode === "cabinet" ? extras.chargerEnvelope : mode === "dc" ? extras.dcSendSavedAt : null;
  return JSON.stringify(sorted({ fields, extra }));
}

/** Replace parts of `mode`'s slot; a null part keeps what was there (a failed
 *  Generate keeps the last design). Both null ⇒ the same cache object. */
export function stashModeSlot(
  cache: ModeSceneCache,
  mode: DesignMode,
  update: { scene: ModeSceneEntry | null; overrides: PlacementOverrides | null },
): ModeSceneCache {
  if (!update.scene && !update.overrides) return cache;
  const slot = cache[mode] ?? {};
  return { ...cache, [mode]: { scene: update.scene ?? slot.scene, overrides: update.overrides ?? slot.overrides } };
}

export type ModeSwitchPlan =
  | { kind: "restore"; entry: ModeSceneEntry; overrides: PlacementOverrides | null }
  | { kind: "clear"; overrides: PlacementOverrides | null };

/**
 * What a switch into `next` shows: its cached design iff that design was drawn
 * from `currentKey`, else nothing. `overrides` is next's own set (EMPTY_OVERRIDES
 * when none) if the live overrides belonged to the outgoing scene (`owned`), else
 * null: leave the live set alone (project-hydrated, nothing drawn yet). Never fetches.
 */
export function planModeSwitch(
  cache: ModeSceneCache, next: DesignMode, currentKey: string, owned: boolean,
): ModeSwitchPlan {
  const slot = cache[next];
  const overrides = owned ? slot?.overrides ?? EMPTY_OVERRIDES : null;
  const entry = slot?.scene;
  return entry && entry.inputsKey === currentKey
    ? { kind: "restore", entry, overrides }
    : { kind: "clear", overrides };
}
