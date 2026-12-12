/**
 * EBATT-605 §8.A Runtime Acceptance (segment switch keeps each design mode's last scene):
 * the client's real equipment generate path and the real no-template cabinet spatial body, run
 * against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml), then the live payloads fed through the Sprint 1 pure core
 * (src/app/room-layout-3d/mode-scene-cache.ts). The hook and client wiring (Sprints 2-3) is
 * client state the server never renders: it is unit/hook tests 10-17 plus the non-gating
 * e2e/design-studio/mode-keep.runtime.spec.ts.
 *
 * Legs (browser-free; every metered POST is anonymous: content-type JSON, NO Origin, NO Cookie,
 * so each mints a fresh anon id; no retries anywhere; ONE cumulative POST counter for a-c):
 *   RA-605a  GET /api/v1/components?review_status=all → 200; runEquipmentGeneratePath(ctx,
 *            "manual", …) with the full EQ_FORM through a fetch shim that resolves the client's
 *            relative URLs against BASE_URL: calls are exactly equipment-racks/optimize 200 then
 *            spatial/optimize 200; one scene committed with cabinet kinds ["equipmentRack"];
 *            setResult received ≥1 candidate.
 *   RA-605b  POST /api/v1/spatial/optimize with the client's no-template cabinet body (declared, EBATT-632)
 *            (useLayoutGeneration.ts runOptimize: metres in the body, mm into the bridge) → 200,
 *            ≥1 candidate; bridgeCandidateToScene(best, …) yields ≥1 unit; cumulative POSTs = 3.
 *   RA-605c  both live designs stashed under their modeInputsKey; planModeSwitch into equipment
 *            with the unchanged EQ_FORM restores the RA-605a scene object; POSTs still 3.
 *   RA-605d  a rectificationKw edit ⇒ equipment "clear"; a batteryCount edit ⇒ equipment still
 *            "restore", cabinet "clear".
 *   RA-605e  cabinet overrides stashed on the live cabinet rackId: into equipment ⇒ EMPTY_OVERRIDES,
 *            into cabinet ⇒ the stashed object (rackId sharing is printed, not asserted).
 *   RA-605f  anonymous GET /design-studio → 200 text/html still server-rendering the segment row
 *            (the Enclosed cabinet and Open rack mode-control markers; the Equipment segment is server-gated, not asserted).
 *
 * Writes: three anon_calc_quota rows per run (one `equipmentrack`, two `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-605-mode-keep-runtime
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { deepStrictEqual } from "node:assert";
import { probeFetch, resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import { studioModeMarker } from "../e2e/fixtures/studio-mode";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { EMPTY_OVERRIDES, type PlacementOverrides } from "../src/lib/3d/placement-overrides";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import { INITIAL_EQUIPMENT_FORM } from "../src/app/room-layout-3d/equipment-mode";
import {
  runEquipmentGeneratePath, type EquipmentGenerateContext, type EquipmentRebridge,
} from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import {
  modeInputsKey, planModeSwitch, stashModeSlot, type ModeKeyExtras, type ModeSceneCache, type ModeSceneEntry,
} from "../src/app/room-layout-3d/mode-scene-cache";
import type { DesignMode } from "../src/app/room-layout-3d/rack-mode";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
/** INITIAL_FORM's values (DesignFormPanel.tsx), typed so a FormState field added later fails tsc
 *  (plan D-2: no value import from the "use client" panel), with the §8.A 8 × 6 × 3 m room. */
const BASE_FORM: FormState = {
  roomLength: "8", roomWidth: "6", roomHeight: "3", cabinetId: "", batteryWidth: "137", batteryDepth: "228",
  batteryHeight: "213", batteryCount: "8", terminalClearance: String(DEFAULT_CLEARANCES.above_terminals),
  batteryNominalVoltage: "2", batteryWeightKg: "", cabinetMode: "library", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "1",
  clearancePreset: "utility_standard", sectorPreset: "balanced", designMode: "cabinet", rackFrameId: "",
  seismicRequirement: "", includeCharger: false, rearClearance: String(DEFAULT_CLEARANCES.rear),
  sideClearance: String(DEFAULT_CLEARANCES.side), betweenBlocks: String(DEFAULT_CLEARANCES.between_blocks),
  shelfThickness: String(DEFAULT_CLEARANCES.shelf_thickness),
};
const EQ_FORM: FormState = { ...BASE_FORM, designMode: "equipment", equipment: INITIAL_EQUIPMENT_FORM };
const CAB_FORM: FormState = { ...BASE_FORM, designMode: "cabinet" };
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const ROOM = { length: 8, width: 6, height: 3 };
/** The no-template battery (BASE_FORM's 137 × 228 × 213 mm, 8 × 2 V = 16 V system). */
const BATTERY_MM = { width: 137, height: 213, depth: 228 };
const BATTERY_COUNT = 8;
const SYSTEM_VOLTAGE = 16;
const EXPECTED_EQ_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
const SPATIAL_URL = "/api/v1/spatial/optimize";
const SSR_MARKERS = [studioModeMarker("cabinet"), studioModeMarker("rack")];

type Check = [label: string, ok: boolean, detail?: string];
interface Sink { scenes: SceneData[]; errors: string[]; results: LayoutOptimizationResult[] }

let failures = 0;
/** ONE cumulative POST log across RA-605a-c (the spec's "shim POST count = 3"). */
const calls: [string, number][] = [];
let eqEntry: ModeSceneEntry | null = null;
let cabEntry: ModeSceneEntry | null = null;
let cache: ModeSceneCache = {};

/** One `PASS  RA-605x — …` / `FAIL  RA-605x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** deepStrictEqual as a check: key-order independent, the AssertionError message as the detail. */
function deepCheck(label: string, actual: unknown, expected: unknown): Check {
  try {
    deepStrictEqual(actual, expected);
    return [label, true];
  } catch (e: unknown) {
    return [label, false, e instanceof Error ? e.message.replace(/\n+/g, " ") : String(e)];
  }
}

/** The client posts relative URLs with browser-only init keys (credentials, cache). Resolve them
 *  against the preview and forward method/headers/body only: no Origin, no Cookie, no retry. The
 *  connection: close header is probeFetch's stale-socket rule (ebatt#1029). Restores the native
 *  fetch before returning, so the GET legs never go through the shim. */
async function withPreviewFetch<T>(log: [string, number][], run: () => Promise<T>): Promise<T> {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await nativeFetch(new URL(String(input), BASE_URL), {
      method: init?.method, headers: withConnectionClose(init?.headers), body: init?.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    log.push([String(input), res.status]);
    return res;
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

/** Mirrors makeCtx (src/app/room-layout-3d/__tests__/equipment-generate.test.ts) with project
 *  null, so the run commits the scene and skips the project patch. `form` is the full EQ_FORM,
 *  so RA-605c keys the very object that drew the scene. */
function probeCtx(catalogue: PowerComponentInput[], sink: Sink, rebridge: { current: EquipmentRebridge | null }): EquipmentGenerateContext {
  const noop = (): void => undefined;
  return {
    form: EQ_FORM, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: (r) => { if (r) sink.results.push(r); },
    setSelectedIndex: noop, setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); },
    onSceneCommitted: noop, project: null, patchContextDebounced: noop, currentClearances: DEFAULT_CLEARANCES,
    ventPorts: [], restoreConsumedRef: { current: false }, persistedIndexRef: { current: null },
    selectedIndexRef: { current: 0 }, equipmentComponentsRef: { current: catalogue }, equipmentRebridgeRef: rebridge,
  };
}

function entryFor(result: LayoutOptimizationResult, sceneData: SceneData, form: FormState, mode: DesignMode,
  equipment: EquipmentRebridge | null): ModeSceneEntry {
  return {
    result, sceneData, selectedIndex: 0, inputsKey: modeInputsKey(form, mode, X),
    rebridge: { rack: null, rackConfigs: null, rackConfigIndex: 0, dc: null, equipment },
  };
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-605 GET components" });
  if (r.status !== 200) return [["catalogue status 200", false, `got ${r.status}`]];
  const rows = (JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? [];
  const sink: Sink = { scenes: [], errors: [], results: [] };
  const rebridge: { current: EquipmentRebridge | null } = { current: null };
  await withPreviewFetch(calls, () => runEquipmentGeneratePath(probeCtx(rows, sink, rebridge), "manual", new AbortController(), 1));
  const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
  const result = sink.results.at(-1) ?? null;
  const kinds = scene?.cabinets.map((c) => c.kind) ?? null;
  if (scene && result && sink.errors.length === 0) eqEntry = entryFor(result, scene, EQ_FORM, "equipment", rebridge.current);
  return [
    ["catalogue status 200", true, `${rows.length} rows`],
    deepCheck("calls: equipment-racks/optimize 200, then spatial/optimize 200", calls, EXPECTED_EQ_CALLS),
    ["setError received no message", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["setSceneData received exactly one scene", sink.scenes.length === 1, `got ${sink.scenes.length}`],
    deepCheck('scene cabinet kinds are ["equipmentRack"]', kinds, ["equipmentRack"]),
    ["setResult received ≥1 candidate", (result?.candidates.length ?? 0) >= 1, `got ${result?.candidates.length ?? "no result"}`],
  ];
}

async function legB(): Promise<Check[]> {
  // useLayoutGeneration.ts runOptimize, no cabinet selected and no template: the footprint is the
  // battery's own (mm / 1000) in the body, while the bridge receives the battery in mm.
  const body = buildOptimizeBody({
    room: ROOM, batteryWidth: BATTERY_MM.width / 1000, batteryDepth: BATTERY_MM.depth / 1000,
    batteryHeight: BATTERY_MM.height / 1000, batteryCount: BATTERY_COUNT, systemVoltage: SYSTEM_VOLTAGE,
    sectorPreset: CAB_FORM.sectorPreset, enclosed: true,
  });
  const res = await withPreviewFetch(calls, () => fetch(SPATIAL_URL, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const data = (await res.json().catch(() => null)) as { success?: boolean; result?: LayoutOptimizationResult } | null;
  const result = data?.success ? data.result ?? null : null;
  const best = result ? result.bestCandidate ?? result.candidates[0] ?? null : null;
  const scene = result && best
    ? bridgeCandidateToScene(best, ROOM, BATTERY_MM, BATTERY_COUNT, result.roomAnalysis, undefined, DEFAULT_CLEARANCES)
    : null;
  if (result && scene && scene.cabinets.length >= 1) cabEntry = entryFor(result, scene, CAB_FORM, "cabinet", null);
  return [
    ["status 200", res.status === 200, `got ${res.status}`],
    ["≥1 candidate", (result?.candidates.length ?? 0) >= 1, `got ${result?.candidates.length ?? "no result"}`],
    ["bridged scene has ≥1 unit", (scene?.cabinets.length ?? 0) >= 1, `got ${scene?.cabinets.length ?? "no scene"}`],
    ["cumulative POST count is 3", calls.length === 3, JSON.stringify(calls)],
  ];
}

async function legC(): Promise<Check[]> {
  if (!eqEntry || !cabEntry) return [["prerequisite", false, "RA-605a or RA-605b failed"]];
  cache = stashModeSlot(stashModeSlot({}, "equipment", { scene: eqEntry, overrides: null }), "cabinet",
    { scene: cabEntry, overrides: null });
  const plan = planModeSwitch(cache, "equipment", modeInputsKey(EQ_FORM, "equipment", X), true);
  return [
    ['plan kind is "restore"', plan.kind === "restore", plan.kind],
    ["entry.sceneData is the RA-605a scene (===)", plan.kind === "restore" && plan.entry.sceneData === eqEntry.sceneData],
    ["cumulative POST count still 3 (the switch is fetch-free)", calls.length === 3, JSON.stringify(calls)],
  ];
}

async function legD(): Promise<Check[]> {
  if (!eqEntry || !cabEntry) return [["prerequisite", false, "RA-605a or RA-605b failed"]];
  const kwEdit: FormState = { ...EQ_FORM, equipment: { ...INITIAL_EQUIPMENT_FORM, rectificationKw: "9" } };
  const into = (mode: DesignMode, form: FormState): string =>
    planModeSwitch(cache, mode, modeInputsKey(form, mode, X), true).kind;
  const kw = into("equipment", kwEdit);
  const eqCount = into("equipment", { ...EQ_FORM, batteryCount: "9" });
  const cabCount = into("cabinet", { ...CAB_FORM, batteryCount: "9" });
  return [
    ['rectificationKw "9" ⇒ equipment "clear"', kw === "clear", kw],
    ['batteryCount "9" ⇒ equipment still "restore"', eqCount === "restore", eqCount],
    ['batteryCount "9" ⇒ cabinet "clear"', cabCount === "clear", cabCount],
  ];
}

async function legE(): Promise<Check[]> {
  if (!eqEntry || !cabEntry) return [["prerequisite", false, "RA-605a or RA-605b failed"]];
  const cabRackId = cabEntry.sceneData.cabinets[0].rackId;
  const eqRackId = eqEntry.sceneData.cabinets[0]?.rackId;
  const cabOverrides: PlacementOverrides = { [cabRackId]: { x: 1, y: 1 } };
  const withOverrides = stashModeSlot(cache, "cabinet", { scene: null, overrides: cabOverrides });
  const intoEq = planModeSwitch(withOverrides, "equipment", modeInputsKey(EQ_FORM, "equipment", X), true);
  const intoCab = planModeSwitch(withOverrides, "cabinet", modeInputsKey(CAB_FORM, "cabinet", X), true);
  console.log(`    info: equipment rack-0 rackId ${JSON.stringify(eqRackId)} vs cabinet ${JSON.stringify(cabRackId)}`
    + ` — ${eqRackId === cabRackId ? "shared (overrides would cross modes without the cache)" : "distinct"}`);
  return [
    ["into equipment ⇒ overrides === EMPTY_OVERRIDES", intoEq.overrides === EMPTY_OVERRIDES, JSON.stringify(intoEq.overrides)],
    ["into cabinet ⇒ the stashed cabinet overrides (===)", intoCab.overrides === cabOverrides, JSON.stringify(intoCab.overrides)],
    ['into cabinet still "restore" (scene kept by the overrides-only stash)', intoCab.kind === "restore", intoCab.kind],
  ];
}

async function legF(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-605 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [
    ["status 200", r.status === 200, `got ${r.status}`],
    ["content-type text/html", type.includes("text/html"), type],
    ...SSR_MARKERS.map((t): Check => [`body contains ${t}`, r.text.includes(t)]),
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-605 §8.A mode-keep probe against ${BASE_URL}`);
  await leg("RA-605a", "runEquipmentGeneratePath against the preview: two anonymous 200 POSTs, one equipmentRack scene", legA);
  await leg("RA-605b", "the no-template cabinet spatial body: 200, ≥1 candidate, a bridged scene; 3 POSTs so far", legB);
  await leg("RA-605c", "both live designs stashed; a switch into equipment restores the RA-605a scene with 0 POSTs", legC);
  await leg("RA-605d", "a kW edit invalidates equipment only; a battery-count edit invalidates cabinet only", legD);
  await leg("RA-605e", "cabinet overrides never reach the equipment scene; cabinet gets its own set back", legE);
  await leg("RA-605f", "anonymous GET /design-studio still server-renders the segment row", legF);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-605 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
