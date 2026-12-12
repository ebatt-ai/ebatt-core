/**
 * EBATT-628 (UNIFIED) §8.A Runtime Acceptance for the sidebar controls that replaced the mode row (Sprint 5), against
 * a REAL Workers preview (opennextjs-cloudflare preview + local D1 seeded by scripts/seed-runtime-acceptance-e2e.ts).
 *   RA-628a  (anonymous, Host ebatt.ai: the RA-599e tenant) SSR /design-studio orders Room < Equipment < Batteries <
 *            Clearances, holds the toggle, the enclosure select's cabinet/rack options and CHG-1, and no mode-row button.
 *   RA-628b  (E2E session, own project) cabinet + CHG-1, rack + seismic, equipment separate and equipment racks persist
 *            deep-equal and reopen to the same derived choices; equipment-only, in-this-cabinet and DC in-process.
 *   RA-628c  (anonymous) mode keep through withEquipment: each toggle restores its design with 0 POSTs and keeps CHG-1;
 *            POST log [spatial, equipment-racks, spatial].
 *   RA-628B1 (UNIFIED_BROWSER=1, Tester-run; else SKIP) the Chromium capture leg, scripts/lib/ebatt-628-unified-browser-leg.ts.
 * NEVER SELF-SKIPS a runnable leg (no E2E_SESSION_COOKIE ⇒ RA-628b FAILs). Writes: 1 POST + 4 PATCHes as the shared
 * E2E user (RA-628b); 3 anon_calc_quota rows (RA-628c: 2 spatial, 1 equipmentrack). RA-628a writes nothing.
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-628-unified
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { request } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { probeFetch, resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import { racksForm } from "./lib/ebatt-626-enclrack-persist-legs";
import { separateForm, type Check } from "./lib/ebatt-624-enclui-persist-legs";
import { unifiedBrowserLeg } from "./lib/ebatt-628-unified-browser-leg";
import { studioModeMarker } from "../e2e/fixtures/studio-mode";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { SEISMIC_CLASSES } from "../src/lib/calculations/shared/rack-config-schemas";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { applyChargerRole, buildOptimizeBody, chargerInclusiveCount } from "../src/app/room-layout-3d/sector-wiring";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf } from "../src/app/room-layout-3d/equipment-mode";
import {
  buildStudioSelection, studioSelectionFormFields, type StudioSelectionSource,
} from "../src/app/room-layout-3d/studio-selection";
import {
  chargerPlaceholderShown, deriveDesignMode, studioChoicesOf, withEquipment, type StudioGates,
} from "../src/app/room-layout-3d/studio-sidebar";
import {
  runEquipmentGeneratePath, type EquipmentGenerateContext, type EquipmentRebridge,
} from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import {
  modeInputsKey, planModeSwitch, stashModeSlot, type ModeKeyExtras, type ModeSceneCache, type ModeSceneEntry,
} from "../src/app/room-layout-3d/mode-scene-cache";
import type { DesignMode } from "../src/app/room-layout-3d/rack-mode";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const OPEN: StudioGates = { modeControls: true, equipment: true, dcHeld: false };
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const NO_CATALOG = { enclosed: [], rackFrames: [] };
const [SPATIAL_URL, EQUIPMENT_URL] = ["/api/v1/spatial/optimize", "/api/v1/equipment-racks/optimize"] as const;
const ROOM = { length: 8, width: 6, height: 3 };
/** The no-template battery (BASE_FORM's 137 × 228 × 213 mm, 8 × 2 V = 16 V), as RA-605b. */
const BATTERY_MM = { width: 137, height: 213, depth: 228 };
const [BATTERY_COUNT, SYSTEM_VOLTAGE] = [8, 16] as const;
/** INITIAL_FORM's values (DesignFormPanel.tsx; not value-imported: a "use client" module), copied from
 *  verify-ebatt-605-mode-keep-runtime.ts, typed so a FormState field added later fails tsc. */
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
const CAB_CHG: FormState = { ...BASE_FORM, includeCharger: true, equipment: INITIAL_EQUIPMENT_FORM };

let failures = 0;

/** One `PASS  RA-628x — …` / `FAIL  RA-628x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}
/** One GET with an explicit Host header (WHATWG fetch cannot set it), fully buffered as UTF-8.
 *  Copied from verify-dsc-p4-equipment-scene.ts:176 (file-local there). */
function hostGet(path: string, host: string): Promise<{ status: number; body: string }> {
  const base = new URL(BASE_URL);
  const headers: Record<string, string> = { host, "accept-encoding": "identity", connection: "close" };
  return new Promise((resolve, reject) => {
    const req = request({ hostname: base.hostname, port: base.port, path, method: "GET", headers }, (res) => {
      res.setEncoding("utf8");
      let body = "";
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`RA-628a GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject).end();
  });
}

const ORDER = ["design-room-length", "studio-section-equipment", "studio-section-batteries", "studio-section-clearances"];
const PRESENT = [studioModeMarker("equipment"), 'data-testid="studio-battery-layout"', studioModeMarker("cabinet"), studioModeMarker("rack")];
const ABSENT = [">Enclosed cabinet</button>", ">Open rack</button>", ">Equipment rack</button>", ">DC system</button>", studioModeMarker("dc")];

async function legA(): Promise<Check[]> {
  const page = await hostGet("/design-studio", "ebatt.ai");
  const at = ORDER.map((id) => page.body.indexOf(`data-testid="${id}"`));
  const charger = page.body.indexOf('id="include-charger-checkbox"');
  if (page.status === 200 && at[1] === -1) {
    return [["the Equipment section rendered", false, "absent: the ebatt.ai equipment gate is closed on this preview — "
      + "a seed problem (leg 1610 RA-599e asserts it open), not a SKIP"]];
  }
  return [
    ["GET /design-studio (Host ebatt.ai) → 200", page.status === 200, `got ${page.status}`],
    ["Room < Equipment < Batteries < Clearances", at.every((i, k) => i > -1 && (k === 0 || i > at[k - 1])), JSON.stringify(at)],
    ...PRESENT.map((t): Check => [`body contains ${t}`, page.body.includes(t)]),
    ["CHG-1 lies inside Batteries (between the batteries and clearances markers)", charger > at[2] && charger < at[3],
      `${charger} vs ${at[2]}..${at[3]}`],
    ...ABSENT.map((t): Check => [`body has no ${t}`, !page.body.includes(t)]),
  ];
}

interface Reply { status: number; json: { result?: { project?: { id?: unknown; studioSelection?: unknown } } } | null; text: string }

/** One request as the shared E2E user; no retries. */
async function call(method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-628 ${method} ${path}` });
  let json: Reply["json"] = null; // an HTML error page stays null and fails on its status
  try { json = JSON.parse(res.text) as Reply["json"]; } catch { json = null; }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

/** A reopened studio: BASE_FORM with the stored selection's fields restored over it. */
const reopen = (stored: unknown): FormState => ({ ...BASE_FORM, ...studioSelectionFormFields(stored, NO_CATALOG) });

/** The reopened form shows the saved configuration: the same derived mode and, for equipment, the same enclosure. */
function sameChoices(label: string, saved: StudioSelectionSource, stored: unknown): Check {
  const r = reopen(stored);
  if (saved.designMode === "dc") {
    return [`${label}: DC reopens to Enclosed cabinets`, isDeepStrictEqual(studioChoicesOf(r, OPEN), { equipment: false, layout: "cabinet" }),
      JSON.stringify(studioChoicesOf(r, OPEN))];
  }
  const mode = deriveDesignMode(studioChoicesOf(r, OPEN));
  const encl = saved.designMode !== "equipment" || batteryEnclosureOf(r.equipment) === batteryEnclosureOf(saved.equipment);
  return [`${label}: reopens as ${saved.designMode}${saved.designMode === "equipment" ? ` / ${batteryEnclosureOf(saved.equipment)}` : ""}`,
    mode === saved.designMode && encl, `mode ${mode}, enclosure ${batteryEnclosureOf(r.equipment)}`];
}

async function legB(): Promise<Check[]> {
  if (!SESSION) return [["E2E_SESSION_COOKIE set", false, "missing — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips"]];
  const shapes: [string, StudioSelectionSource][] = [
    ["cabinet Custom 600 + CHG-1", { ...BASE_FORM, cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600",
      customCabinetHeight: "1200", includeCharger: true }],
    ["rack + seismic", { ...BASE_FORM, designMode: "rack", seismicRequirement: SEISMIC_CLASSES[0] }],
    ["equipment separate", separateForm("floor-24u-600", "")],
    ["equipment racks", racksForm("floor-24u-600")],
  ];
  const create = await call("POST", "/api/v1/projects", { name: "RA-628 unified reopen" });
  const id = create.json?.result?.project?.id;
  if (create.status !== 201 || typeof id !== "string") return [["POST /api/v1/projects → 201 with an id", false, `${create.status} ${create.text}`]];
  const checks: Check[] = [];
  for (const [label, form] of shapes) {
    const sent = buildStudioSelection(form, DEFAULT_CLEARANCES);
    const patch = await call("PATCH", `/api/v1/projects/${encodeURIComponent(id)}`, { studioSelection: sent });
    const back = await call("GET", `/api/v1/projects/${encodeURIComponent(id)}`);
    const stored = back.json?.result?.project?.studioSelection;
    checks.push(
      [`${label}: PATCH 2xx, GET 200`, sent !== null && patch.status >= 200 && patch.status < 300 && back.status === 200,
        `PATCH ${patch.status} ${patch.status >= 300 ? patch.text : ""}, GET ${back.status}`],
      [`${label}: GET deep-equals the sent selection`, isDeepStrictEqual(stored, sent), JSON.stringify(stored)],
      sameChoices(label, form, stored),
    );
  }
  const custom = reopen(buildStudioSelection(shapes[0][1], DEFAULT_CLEARANCES));
  checks.push(["cabinet reopens with CHG-1 ticked and Custom 600 wide", custom.includeCharger && custom.customCabinetWidth === "600",
    `${custom.includeCharger} ${custom.customCabinetWidth}`]);
  const sep = separateForm("floor-24u-600", "");
  const { batteryEnclosure: _e, enclosureCount: _c, ...inCabinet } = sep.equipment!;
  const local: [string, StudioSelectionSource][] = [
    ["equipment-only (in-process)", { ...BASE_FORM, designMode: "equipment", equipment: INITIAL_EQUIPMENT_FORM }],
    ["in-this-cabinet (in-process)", { ...sep, equipment: inCabinet }],
    ["DC (in-process)", { ...BASE_FORM, designMode: "dc" }],
  ];
  for (const [label, form] of local) checks.push(sameChoices(label, form, buildStudioSelection(form, DEFAULT_CLEARANCES)));
  return checks;
}

/** The client posts relative URLs with browser-only init keys. Resolve them against the preview and forward
 *  method/headers/body only (no Origin, no Cookie, no retry). Copied from verify-ebatt-605-mode-keep-runtime.ts:121. */
async function withPreviewFetch<T>(log: [string, number][], run: () => Promise<T>): Promise<T> {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await nativeFetch(new URL(String(input), BASE_URL), {
      method: init?.method, headers: withConnectionClose(init?.headers), body: init?.body, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    log.push([String(input), res.status]);
    return res;
  }) as typeof fetch;
  try { return await run(); } finally { globalThis.fetch = nativeFetch; }
}

interface Sink { scenes: SceneData[]; errors: string[]; results: LayoutOptimizationResult[] }
/** RA-605's probeCtx (project null: the run commits the scene, no project patch), parameterised on the form. */
function probeCtx(form: FormState, rows: PowerComponentInput[], sink: Sink, rebridge: { current: EquipmentRebridge | null },
): EquipmentGenerateContext {
  const noop = (): void => undefined;
  return {
    form, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: (r) => { if (r) sink.results.push(r); },
    setSelectedIndex: noop, setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); },
    onSceneCommitted: noop, project: null, patchContextDebounced: noop, currentClearances: DEFAULT_CLEARANCES,
    ventPorts: [], restoreConsumedRef: { current: false }, persistedIndexRef: { current: null },
    selectedIndexRef: { current: 0 }, equipmentComponentsRef: { current: rows }, equipmentRebridgeRef: rebridge,
  };
}

function entryFor(result: LayoutOptimizationResult, sceneData: SceneData, form: FormState, mode: DesignMode,
  equipment: EquipmentRebridge | null): ModeSceneEntry {
  return {
    result, sceneData, selectedIndex: 0, inputsKey: modeInputsKey(form, mode, X),
    rebridge: { rack: null, rackConfigs: null, rackConfigIndex: 0, dc: null, equipment },
  };
}

/** Step 1: the cabinet + CHG-1 design through the client's no-template spatial body (RA-605b) and applyChargerRole. */
async function cabinetEntry(log: [string, number][]): Promise<ModeSceneEntry | null> {
  const body = buildOptimizeBody({
    room: ROOM, batteryWidth: BATTERY_MM.width / 1000, batteryDepth: BATTERY_MM.depth / 1000, batteryHeight: BATTERY_MM.height / 1000,
    batteryCount: chargerInclusiveCount(BATTERY_COUNT, CAB_CHG.includeCharger), systemVoltage: SYSTEM_VOLTAGE, sectorPreset: CAB_CHG.sectorPreset, enclosed: true,
  });
  const res = await withPreviewFetch(log, () => fetch(SPATIAL_URL, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const data = (await res.json().catch(() => null)) as { success?: boolean; result?: LayoutOptimizationResult } | null;
  const result = data?.success ? data.result ?? null : null;
  const best = result ? result.bestCandidate ?? result.candidates[0] ?? null : null;
  if (!result || !best) return null;
  const scene = applyChargerRole(
    bridgeCandidateToScene(best, ROOM, BATTERY_MM, BATTERY_COUNT, result.roomAnalysis, undefined, DEFAULT_CLEARANCES), true);
  return scene.cabinets.length >= 1 ? entryFor(result, scene, CAB_CHG, "cabinet", null) : null;
}

async function legC(): Promise<Check[]> {
  const comp = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-628 GET components" });
  if (comp.status !== 200) return [["GET components → 200", false, `got ${comp.status}`]];
  const rows = (JSON.parse(comp.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? [];
  const log: [string, number][] = [];
  const cab = await cabinetEntry(log);
  if (!cab) return [["step 1: cabinet + CHG-1 spatial 200 and a bridged scene", false, JSON.stringify(log)]];
  let cache: ModeSceneCache = stashModeSlot({}, "cabinet", { scene: cab, overrides: null });
  const f1: FormState = { ...CAB_CHG, ...withEquipment(CAB_CHG, true) };
  const first = planModeSwitch(cache, "equipment", modeInputsKey(f1, "equipment", X), true);
  const sink: Sink = { scenes: [], errors: [], results: [] };
  const rebridge: { current: EquipmentRebridge | null } = { current: null };
  await withPreviewFetch(log, () => runEquipmentGeneratePath(probeCtx(f1, rows, sink, rebridge), "manual", new AbortController(), 1));
  const eqResult = sink.results.at(-1);
  if (sink.scenes.length !== 1 || !eqResult || sink.errors.length > 0) {
    return [["step 3: equipment generate → one scene", false, `scenes ${sink.scenes.length}, errors ${JSON.stringify(sink.errors)}, log ${JSON.stringify(log)}`]];
  }
  const eq = entryFor(eqResult, sink.scenes[0], f1, "equipment", rebridge.current);
  cache = stashModeSlot(cache, "equipment", { scene: eq, overrides: null });
  const posts = log.length;
  const f2: FormState = { ...f1, ...withEquipment(f1, false) };
  const back = planModeSwitch(cache, "cabinet", modeInputsKey(f2, "cabinet", X), true);
  const f3: FormState = { ...f2, ...withEquipment(f2, true) };
  const again = planModeSwitch(cache, "equipment", modeInputsKey(f3, "equipment", X), true);
  return [
    ["step 1: cabinet + CHG-1 → spatial 200, bridged and stashed", log[0]?.[1] === 200, JSON.stringify(log[0])],
    ['step 2: Equipment on → planModeSwitch "clear"', first.kind === "clear" && f1.designMode === "equipment", first.kind],
    ["step 3: equipment-racks 200 + spatial 200, one scene", isDeepStrictEqual(log.slice(1), [[EQUIPMENT_URL, 200], [SPATIAL_URL, 200]]),
      JSON.stringify(log.slice(1))],
    ["step 4: Equipment off restores the cabinet scene (===)", back.kind === "restore" && back.entry.sceneData === cab.sceneData, back.kind],
    ["step 4: designMode cabinet, includeCharger still true, CHG-1 shown",
      f2.designMode === "cabinet" && f2.includeCharger && chargerPlaceholderShown(f2, OPEN), JSON.stringify([f2.designMode, f2.includeCharger])],
    ["step 5: Equipment on restores the equipment scene (===)", again.kind === "restore" && again.entry.sceneData === eq.sceneData, again.kind],
    ["steps 4-5 made 0 POSTs", log.length === posts, `${log.length - posts} new`],
    ["step 6: POST log is [spatial 200, equipment-racks 200, spatial 200]",
      isDeepStrictEqual(log, [[SPATIAL_URL, 200], [EQUIPMENT_URL, 200], [SPATIAL_URL, 200]]), JSON.stringify(log)],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-628 §8.A unified sidebar probe against ${BASE_URL}`);
  await leg("RA-628a", "SSR sidebar: Room → Equipment → Batteries → Clearances, the toggle and the enclosure select, no mode row", legA);
  await leg("RA-628b", "four saved shapes persist through the Worker and reopen to the same derived choices", legB);
  await leg("RA-628c", "mode keep through withEquipment: toggling restores each design with 0 POSTs and keeps CHG-1", legC);
  if (process.env.UNIFIED_BROWSER === "1") {
    const result = await unifiedBrowserLeg(BASE_URL).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-628B1  ${result.skip}`);
    else await leg("RA-628B1", "browser: Room → Equipment → Batteries → Clearances → Outputs; cabinet ↔ equipment restores with 0 POSTs and keeps CHG-1; captures written", async () => result.checks);
  } else console.log("SKIP  RA-628B1  set UNIFIED_BROWSER=1");
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-628 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
