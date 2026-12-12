/**
 * EBATT-621 §8.A Runtime Acceptance (#1544): the equipment mode-keep key includes the battery and
 * clearance fields while "Batteries in this cabinet" is ticked. The client's own mode-scene-cache.ts
 * core and its own runEquipmentGeneratePath (through the EBATT-608 generate shim) run against a REAL
 * Workers preview (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml).
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no Cookie, a fresh anon id each; no retries):
 *   RA-621a  pure: the ticked RA-606/RA-1530 design stashed; each of the 12 BATTERY/CLEARANCES fields
 *            edited in cabinet mode ⇒ the switch back into equipment is "clear"; six edits the equipment
 *            path never reads (and no edit) ⇒ "restore". A self-check row fails if an edit equals DESIGN.
 *   RA-621b  pure: the same design unticked keeps the EBATT-605 contract (all 12 edits "restore", RA-605d's
 *            rule); ticking the box changes the equipment key.
 *   RA-621c  GET /api/v1/components → 200; generate(DESIGN) → equipment-racks/optimize 200 then
 *            spatial/optimize 200, one scene with ≥1 overflow battery cabinet; stashed under its key, a
 *            switch back with unchanged inputs restores that scene object (===) with no further call.
 *   RA-621d  the five clearances typed back to the form defaults (preset "custom") in cabinet mode ⇒ the
 *            switch back is "clear"; one redraw → the same two 200 calls, overflow 0, no overflow cabinet,
 *            so its batteriesInCabinet summary differs from the cached RA-621c one. Under the d959f5eb key
 *            (BATTERY/CLEARANCES ignored for equipment) this switch would have restored the RA-621c scene;
 *            that is context, not asserted (the old key function no longer exists).
 *
 * Writes: four anon_calc_quota rows per run (one `equipmentrack`, one `spatial` in each of RA-621c and
 * RA-621d). The shim's project is captured, never PATCHed. Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-621-eqcache
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { generate } from "./lib/ebatt-608-generate-shim";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import {
  INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, type EquipmentFormState,
} from "../src/app/room-layout-3d/equipment-mode";
import {
  modeInputsKey, planModeSwitch, stashModeSlot, type ModeKeyExtras, type ModeSceneCache, type ModeSceneEntry,
  type ModeSwitchPlan,
} from "../src/app/room-layout-3d/mode-scene-cache";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
type Clearances = typeof DEFAULT_CLEARANCES;
type Check = [label: string, ok: boolean, detail?: string];

/** The EBATT-606 / RA-1530 design (scripts/lib/ebatt-1530-battery-persist-legs.ts BAT_EQUIPMENT), unticked. */
const UNTICKED_EQUIPMENT: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6", voltageDc: "48",
  redundancy: "n+1", batteryChemistry: "VRLA",
};
const BAT_EQUIPMENT: EquipmentFormState = { ...UNTICKED_EQUIPMENT, batteriesInCabinet: true };
/** A complete FormState (modeInputsKey takes one; a FormState field added later fails tsc): INITIAL_FORM's
 *  cabinet/rack values, the 8 × 6 × 3 m room, BATTERY_FORM's 4 × 12 V 173 × 330 × 220 mm 30 kg blocks and
 *  CLEARANCE_PRESETS.data_centre (DesignFormPanel.tsx), under which the string overflows (RA-606c). */
const DESIGN: FormState = {
  roomLength: "8", roomWidth: "6", roomHeight: "3", sectorPreset: "balanced", designMode: "equipment",
  cabinetId: "", cabinetMode: "library", customCabinetWidth: "800", customCabinetDepth: "600",
  customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "1", includeCharger: false,
  rackFrameId: "", seismicRequirement: "",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "4",
  batteryNominalVoltage: "12", batteryWeightKg: "30",
  clearancePreset: "data_centre", terminalClearance: "300", rearClearance: "50", sideClearance: "50",
  betweenBlocks: "15", shelfThickness: "10",
  equipment: BAT_EQUIPMENT,
};
const DATA_CENTRE_CL: Clearances = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
/** One edit per BATTERY / CLEARANCES field, each away from DESIGN's value (checked by the self-check row). */
const IN_CABINET_EDITS: [keyof FormState, string][] = [
  ["batteryWidth", "137"], ["batteryDepth", "228"], ["batteryHeight", "213"], ["batteryCount", "8"],
  ["batteryNominalVoltage", "2"], ["batteryWeightKg", "40"], ["clearancePreset", "custom"],
  ["terminalClearance", "180"], ["rearClearance", "25"], ["sideClearance", "25"], ["betweenBlocks", "10"],
  ["shelfThickness", "12"],
];
/** Edits the equipment path never reads (cabinet / rack fields), and no edit at all. */
const NON_READ_EDITS: Partial<FormState>[] = [
  {}, { cabinetId: "cab-x" }, { customCompartments: "4" }, { includeCharger: true }, { rackFrameId: "frame-1" },
  { seismicRequirement: "UBC Zone 1" },
];
/** CLEARANCE_PRESETS.custom (DesignFormPanel.tsx), i.e. the form defaults: under these the string fits (RA-606b). */
const DEFAULTS_TYPED: Partial<FormState> = {
  clearancePreset: "custom", terminalClearance: "180", rearClearance: "25", sideClearance: "25",
  betweenBlocks: "10", shelfThickness: "10",
};
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };

let failures = 0;
let rows: PowerComponentInput[] = [];
let cached: { cache: ModeSceneCache; scene: SceneData } | null = null;

/** One `PASS  RA-621x — …` / `FAIL  RA-621x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** RoomLayout3DClient.tsx currentClearances (≈L514-521), term for term (ebatt-1530-battery-persist-legs.ts copy). */
function clearancesFrom(form: Partial<FormState>): Clearances {
  return {
    rear: parseFloat(form.rearClearance ?? "") || DEFAULT_CLEARANCES.rear,
    side: parseFloat(form.sideClearance ?? "") || DEFAULT_CLEARANCES.side,
    above_terminals: parseFloat(form.terminalClearance ?? "") || DEFAULT_CLEARANCES.above_terminals,
    between_blocks: parseFloat(form.betweenBlocks ?? "") || DEFAULT_CLEARANCES.between_blocks,
    shelf_thickness: parseFloat(form.shelfThickness ?? "") || DEFAULT_CLEARANCES.shelf_thickness,
    between_cabinets: DEFAULT_CLEARANCES.between_cabinets,
  };
}

/** A cache entry for `sceneData` under `form`'s equipment key. planModeSwitch reads only inputsKey. */
function entryOf(sceneData: SceneData, form: FormState): ModeSceneEntry {
  return {
    result: {} as unknown as LayoutOptimizationResult, sceneData, selectedIndex: 0,
    inputsKey: modeInputsKey(form, "equipment", X),
    rebridge: { rack: null, rackConfigs: null, rackConfigIndex: 0, dc: null, equipment: null },
  };
}

/** `edit` made in cabinet mode, then the switch back into equipment against `cache` (never fetches). */
function backInto(cache: ModeSceneCache, from: FormState, edit: Partial<FormState>): ModeSwitchPlan {
  const edited: FormState = { ...from, designMode: "cabinet", ...edit };
  return planModeSwitch(cache, "equipment", modeInputsKey({ ...edited, designMode: "equipment" }, "equipment", X), true);
}

/** Kinds of the switch back after each edit, against a stash of `from`'s design. */
function kindsAfter(from: FormState, edits: Partial<FormState>[]): string[] {
  const cache = stashModeSlot({}, "equipment", { scene: entryOf({} as unknown as SceneData, from), overrides: null });
  return edits.map((e) => backInto(cache, from, e).kind);
}

const asEdits = (list: [keyof FormState, string][]): Partial<FormState>[] =>
  list.map(([field, value]) => ({ [field]: value }) as Partial<FormState>);
const allAre = (kinds: string[], want: string): Check =>
  [`all ${kinds.length} give "${want}"`, kinds.every((k) => k === want), JSON.stringify(kinds)];

async function legA(): Promise<Check[]> {
  const same = IN_CABINET_EDITS.filter(([f, v]) => DESIGN[f] === v).map(([f]) => f);
  const sameNonRead = NON_READ_EDITS.slice(1).filter((e) => Object.entries(e).every(([f, v]) => DESIGN[f as keyof FormState] === v));
  return [
    ["self-check: every edit differs from DESIGN", same.length === 0 && sameNonRead.length === 0,
      `equal: ${JSON.stringify([...same, ...sameNonRead])}`],
    ["self-check: DESIGN's battery gate is open (inCabinetBatteryInputs ok)", inCabinetBatteryInputs(DESIGN)?.ok === true],
    allAre(kindsAfter(DESIGN, asEdits(IN_CABINET_EDITS)), "clear"),
    allAre(kindsAfter(DESIGN, NON_READ_EDITS), "restore"),
  ];
}

async function legB(): Promise<Check[]> {
  const unticked: FormState = { ...DESIGN, equipment: UNTICKED_EQUIPMENT };
  return [
    ["self-check: the unticked design's battery gate is shut", inCabinetBatteryInputs(unticked) === null],
    allAre(kindsAfter(unticked, asEdits(IN_CABINET_EDITS)), "restore"),
    ["ticking the box changes the equipment key",
      modeInputsKey(DESIGN, "equipment", X) !== modeInputsKey(unticked, "equipment", X)],
  ];
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-621 GET components" });
  if (r.status !== 200) return [["catalogue status 200", false, `got ${r.status}`]];
  rows = (JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? [];
  const cl = clearancesFrom(DESIGN);
  const [sink, calls] = await generate(DESIGN, "ebatt-621-probe", rows, cl);
  const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
  const bic = scene?.equipmentRack?.batteriesInCabinet;
  const checks: Check[] = [
    ["catalogue status 200 with rows", rows.length > 0, `${rows.length} rows`],
    ["clearancesFrom(DESIGN) is the Data Centre set", isDeepStrictEqual(cl, DATA_CENTRE_CL), JSON.stringify(cl)],
    ["calls: equipment-racks/optimize 200, then spatial/optimize 200", isDeepStrictEqual(calls, EXPECTED_CALLS), JSON.stringify(calls)],
    ["no error", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["exactly one scene", sink.scenes.length === 1, `got ${sink.scenes.length}`],
    ["≥1 overflow battery cabinet", (bic?.overflowCabinets ?? 0) >= 1, JSON.stringify(bic)],
  ];
  if (!checks.every(([, ok]) => ok) || !scene) return checks;
  const cache = stashModeSlot({}, "equipment", { scene: entryOf(scene, DESIGN), overrides: null });
  cached = { cache, scene };
  const plan = backInto(cache, DESIGN, {});
  return [
    ...checks,
    ['unchanged inputs ⇒ "restore"', plan.kind === "restore", plan.kind],
    ["entry.sceneData is the live scene (===)", plan.kind === "restore" && plan.entry.sceneData === scene],
    ["call log still 2 (the switch is fetch-free)", calls.length === 2, JSON.stringify(calls)],
  ];
}

async function legD(): Promise<Check[]> {
  if (!cached) return [["prerequisite", false, "RA-621c produced no scene"]];
  const plan = backInto(cached.cache, DESIGN, DEFAULTS_TYPED);
  const edited: FormState = { ...DESIGN, ...DEFAULTS_TYPED };
  const cl = clearancesFrom(edited);
  const [sink, calls] = await generate(edited, "ebatt-621-probe", rows, cl);
  const now = sink.scenes.length === 1 ? sink.scenes[0].equipmentRack?.batteriesInCabinet : undefined;
  const before = cached.scene.equipmentRack?.batteriesInCabinet;
  return [
    ['clearances typed back to the defaults ⇒ "clear"', plan.kind === "clear", plan.kind],
    ["clearancesFrom(edited) is DEFAULT_CLEARANCES", isDeepStrictEqual(cl, DEFAULT_CLEARANCES), JSON.stringify(cl)],
    ["calls: equipment-racks/optimize 200, then spatial/optimize 200", isDeepStrictEqual(calls, EXPECTED_CALLS), JSON.stringify(calls)],
    ["no error", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["exactly one scene", sink.scenes.length === 1, `got ${sink.scenes.length}`],
    ["the redraw fits: overflow 0, no overflow cabinet", now?.overflow === 0 && now.overflowCabinets === undefined, JSON.stringify(now)],
    ["the cached RA-621c summary differs (a restore would have been stale)",
      now !== undefined && JSON.stringify(now) !== JSON.stringify(before), `cached ${JSON.stringify(before)}`],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-621 §8.A equipment mode-keep key probe against ${BASE_URL}`);
  await leg("RA-621a", "ticked: each battery/clearance edit in cabinet mode clears the equipment design; non-read edits restore", legA);
  await leg("RA-621b", "unticked: every battery/clearance edit still restores (EBATT-605); the tick itself is keyed", legB);
  await leg("RA-621c", "the live ticked design (≥1 overflow cabinet) restores with unchanged inputs and no further call", legC);
  await leg("RA-621d", "a clearance edit clears; the live redraw fits with no overflow cabinet, so a restore would have been stale", legD);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-621 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
