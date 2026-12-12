/**
 * EBATT-603 §8.A Runtime Acceptance (DSC system controllers): the catalogue read of migration 0083
 * against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml, which applies 0083). Proves that D1 accepts the ADD COLUMN on the
 * STRICT table, that the three controller rows and the seven shelf provisions are live, and that
 * the Worker's GET /api/v1/components omits controller_provision when NULL (never null on the wire).
 *
 * Legs (browser-free, anonymous GETs, no retries):
 *   RA-603a  GET /api/v1/components?review_status=all → 200: the three 0083 controllers carry their
 *            §4.3 identity, dimensions and heat load, null weight/weight_kg/u_height, unreviewed,
 *            public-2026-10 and no controller_provision key; the Smartpack2 Touch citation names
 *            the datasheet filename; the 7 shelves carry their §2.1 provision; every other row
 *            (at least 10) lacks the key. GET …?type=controller&review_status=all → 200 with
 *            exactly the three controller ids.
 *   RA-603b  in-process over the RA-603a `rows`: derivedModuleCount (1800 W → 5, 1000 W → 7 at
 *            6 kW n+1); the Auto sub-rack is the C+5R shelf for both modules; panelRows carries no
 *            controller row and ≥1 dc_distribution row; controllerFor maps C+5R → Smartpack S,
 *            6R → Smartpack S Panel Mount, CTOS0301 → null.
 *   RA-603c  runEquipmentGeneratePath(ctx, "manual", …) for the Auto 48/1800 HE demo through a fetch
 *            shim resolving the client's relative URLs against BASE_URL: equipment-racks/optimize
 *            200 then spatial/optimize 200, no error, one scene; 5 modules on 1 sub-rack; the
 *            summary's controller is the live Smartpack S ('slot'); generateBom has one C+5R line
 *            (241122.900), one 242100.410 line (qty 1), no 242100.415 line; bomToCsv has exactly one
 *            242100.410 row ending ,1,N/A,N/A.
 *   RA-603d  the same with the 6R shelf forced: two 200 calls, one scene; controller is the live
 *            panel mount ('external'); one 242100.415 line (qty 1), no 242100.410 line, one 6R line
 *            (241122.901).
 *
 * Writes: two anonymous metered `equipmentrack` POSTs and two anonymous metered `spatial` POSTs per
 * run (RA-603c/d), each with no Origin and no Cookie (a fresh anon id each); no retries.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-controller
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { deepStrictEqual } from "node:assert";
import { probeFetch } from "./lib/probe-fetch";
import { resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { EquipmentFormState } from "../src/app/room-layout-3d/equipment-mode";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import {
  INITIAL_EQUIPMENT_FORM, controllerFor, derivedModuleCount, panelRows, resolveEquipmentComponents,
} from "../src/app/room-layout-3d/equipment-mode";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { bomToCsv, generateBom } from "../src/lib/3d/bom-generator";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const ROOM_FORM = { roomLength: "8", roomWidth: "6", roomHeight: "3" } as const;
const COMPONENTS_URL = `${BASE_URL}/api/v1/components?review_status=all`;
const CONTROLLERS_URL = `${BASE_URL}/api/v1/components?type=controller&review_status=all`;
/** Every non-shelf, non-controller row must lack the key; this many make the check non-vacuous. */
const MIN_OTHER_ROWS = 10;

/** Spec §4.3: the fields RA-603a pins on each controller row. */
const CONTROLLERS: Record<string, { model_number: string; width_mm: number; height_mm: number; depth_mm: number; heat_load_w: number }> = {
  "eltek-smartpack-s": { model_number: "242100.410", width_mm: 72.2, height_mm: 43, depth_mm: 220.7, heat_load_w: 3.1 },
  "eltek-smartpack-s-panelmount": { model_number: "242100.415", width_mm: 232.2, height_mm: 76.2, depth_mm: 33, heat_load_w: 3.1 },
  "eltek-smartpack2-touch": { model_number: "242100.510", width_mm: 174, height_mm: 78, depth_mm: 41, heat_load_w: 5.4 },
};
const CONTROLLER_IDS = Object.keys(CONTROLLERS).sort();

/** Spec §2.1: the evidenced provision of every 0080 sub-rack. */
const SHELF_PROVISIONS: Record<string, string> = {
  "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl": "slot",
  "eltek-flatpack-s-shelf-1u-19in-6pos": "external",
  "eltek-flatpack-s-system-1u-19in-2pos": "integrated",
  "eltek-flatpack-s-system-1u-19in-3pos": "integrated",
  "eltek-flatpack-s-24v-2u-19in-3pos-std": "integrated",
  "eltek-flatpack-s-24v-2u-19in-3pos-lvbd": "integrated",
  "eltek-flatpack2-integrated-2u-19in-4pos": "integrated",
};

/** Spec §8.A RA-603b-d: the live module, shelf and controller ids and the forms they run. */
const MOD_1800 = "eltek-flatpack-s-48-1800-he";
const MOD_1000 = "eltek-flatpack-s-48-1000-he";
const C5R = "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl";
const R6 = "eltek-flatpack-s-shelf-1u-19in-6pos";
const CTOS0301 = "eltek-flatpack-s-system-1u-19in-3pos";
const SP_S = "eltek-smartpack-s";
const SP_PM = "eltek-smartpack-s-panelmount";
const MODEL = { C5R: "241122.900", R6: "241122.901", SP_S: "242100.410", SP_PM: "242100.415" } as const;
/** The spec's literal 6 kW (INITIAL_EQUIPMENT_FORM.rectificationKw is "6"). */
const KW = 6;
const FORM_1800: EquipmentFormState = { ...INITIAL_EQUIPMENT_FORM, moduleComponentId: MOD_1800 };
const FORM_1000: EquipmentFormState = { ...INITIAL_EQUIPMENT_FORM, moduleComponentId: MOD_1000 };
const FORM_R6: EquipmentFormState = { ...FORM_1800, subrackComponentId: R6 };
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];

type Check = [label: string, ok: boolean, detail?: string];
interface Sink { scenes: SceneData[]; errors: string[] }

let failures = 0;
/** The live catalogue RA-603a reads; the Sprint 4 legs run over it in-process. */
const rows: PowerComponentInput[] = [];

/** One `PASS  RA-603x — …` / `FAIL  RA-603x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

async function getComponents(url: string, label: string): Promise<{ status: number; components: PowerComponentInput[] }> {
  const r = await probeFetch(url, undefined, { label });
  const components = r.status === 200
    ? (JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []
    : [];
  return { status: r.status, components };
}

/** The pinned view of one controller row: identity, dimensions, heat, nulls, curation, no provision key. */
function controllerView(c: PowerComponentInput | undefined): unknown {
  if (!c) return null;
  return {
    component_type: c.component_type, manufacturer_name: c.manufacturer_name, model_number: c.model_number,
    width_mm: c.width_mm, height_mm: c.height_mm, depth_mm: c.depth_mm, heat_load_w: c.heat_load_w,
    weight: c.weight, weight_kg: c.weight_kg, u_height: c.u_height,
    review_status: c.review_status, data_vintage: c.data_vintage, has_provision_key: "controller_provision" in c,
  };
}

async function legA(): Promise<Check[]> {
  const all = await getComponents(COMPONENTS_URL, "dsc-controller GET components");
  if (all.status !== 200) return [["GET components status 200", false, `got ${all.status}`]];
  rows.push(...all.components);
  const byId = new Map(rows.map((c) => [c.id, c]));
  const controllerChecks = Object.entries(CONTROLLERS).map(([id, fields]) => deepCheck(`${id} live with its 0083 fields`,
    controllerView(byId.get(id)), {
      component_type: "controller", manufacturer_name: "Eltek", ...fields, weight: null, weight_kg: null, u_height: null,
      review_status: "unreviewed", data_vintage: "public-2026-10", has_provision_key: false,
    }));
  const shelves = Object.fromEntries(Object.keys(SHELF_PROVISIONS).map((id) => [id, byId.get(id)?.controller_provision ?? null]));
  const others = rows.filter((c) => !(c.id in SHELF_PROVISIONS) && !(c.id in CONTROLLERS));
  const leaking = others.filter((c) => "controller_provision" in c).map((c) => c.id);
  const typed = await getComponents(CONTROLLERS_URL, "dsc-controller GET components?type=controller");
  return [
    ["GET components status 200", true],
    ...controllerChecks,
    ["eltek-smartpack2-touch citation names the datasheet filename",
      byId.get("eltek-smartpack2-touch")?.source_citation.includes("datasheet filename") === true],
    deepCheck("the 7 shelves carry their §2.1 controller_provision", shelves, SHELF_PROVISIONS),
    [`every other row lacks controller_provision (≥${MIN_OTHER_ROWS} rows)`,
      others.length >= MIN_OTHER_ROWS && leaking.length === 0, `${others.length} rows; leaking ${JSON.stringify(leaking)}`],
    ["GET ?type=controller status 200", typed.status === 200, `got ${typed.status}`],
    deepCheck("?type=controller returns exactly the 3 controllers", typed.components.map((c) => c.id).sort(), CONTROLLER_IDS),
  ];
}

/** The client posts relative URLs with browser-only init keys (credentials, cache). Resolve them
 *  against the preview and forward method/headers/body only: no Origin, no Cookie, no retry. The
 *  connection: close header is probeFetch's stale-socket rule (ebatt#1029). Restores the native
 *  fetch before returning, so RA-603a never goes through the shim. */
async function withPreviewFetch<T>(calls: [string, number][], run: () => Promise<T>): Promise<T> {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await nativeFetch(new URL(String(input), BASE_URL), {
      method: init?.method, headers: withConnectionClose(init?.headers), body: init?.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    calls.push([String(input), res.status]);
    return res;
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

/** Mirrors makeCtx (src/app/room-layout-3d/__tests__/equipment-generate.test.ts) with project
 *  null, so the run commits the scene and skips the project patch. */
function probeCtx(catalogue: PowerComponentInput[], sink: Sink, equipment: EquipmentFormState): EquipmentGenerateContext {
  const noop = (): void => undefined;
  // The fields this path reads: roomLength/Width/Height, equipment (validation) and sectorPreset (spatial body).
  const form = { ...ROOM_FORM, sectorPreset: "balanced", designMode: "equipment", equipment } as unknown as FormState;
  return {
    form, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: noop, setSelectedIndex: noop,
    setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); }, onSceneCommitted: noop,
    project: null, patchContextDebounced: noop, currentClearances: DEFAULT_CLEARANCES, ventPorts: [],
    restoreConsumedRef: { current: false }, persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: catalogue }, equipmentRebridgeRef: { current: null },
  };
}

const rowById = (id: string): PowerComponentInput | undefined => rows.find((c) => c.id === id);

async function legB(): Promise<Check[]> {
  const m1800 = rowById(MOD_1800);
  const m1000 = rowById(MOD_1000);
  if (!m1800 || !m1000 || ![C5R, R6, CTOS0301].every((id) => rowById(id))) {
    return [["prerequisite: RA-603a rows carry both modules and the three shelves", false]];
  }
  const panels = panelRows(rows);
  // Every shelf id resolved above, so the cast is the prerequisite check's result.
  const ctrl = (id: string): string | null => controllerFor(rows, rowById(id) as PowerComponentInput)?.id ?? null;
  return [
    deepCheck("derivedModuleCount(48/1800 HE, 6, n+1) === 5", derivedModuleCount(m1800, KW, "n+1"), 5),
    deepCheck("derivedModuleCount(48/1000 HE, 6, n+1) === 7", derivedModuleCount(m1000, KW, "n+1"), 7),
    deepCheck("Auto sub-rack for FORM_1800 is the C+5R shelf", resolveEquipmentComponents(rows, FORM_1800).subrack?.id, C5R),
    deepCheck("Auto sub-rack for FORM_1000 is the C+5R shelf", resolveEquipmentComponents(rows, FORM_1000).subrack?.id, C5R),
    ["panelRows has no controller row", !panels.some((r) => r.component_type === "controller"),
      JSON.stringify(panels.map((r) => r.id))],
    ["panelRows has ≥1 dc_distribution row", panels.some((r) => r.component_type === "dc_distribution")],
    deepCheck("controllerFor(C+5R) is the Smartpack S", ctrl(C5R), SP_S),
    deepCheck("controllerFor(6R) is the Smartpack S Panel Mount", ctrl(R6), SP_PM),
    deepCheck("controllerFor(CTOS0301) is null", ctrl(CTOS0301), null),
  ];
}

/** One generate run of `form` against the preview: the shim's calls and what the context received. */
async function generate(form: EquipmentFormState): Promise<{ calls: [string, number][]; sink: Sink }> {
  const calls: [string, number][] = [];
  const sink: Sink = { scenes: [], errors: [] };
  await withPreviewFetch(calls, () => runEquipmentGeneratePath(probeCtx(rows, sink, form), "manual", new AbortController(), 1));
  return { calls, sink };
}

/** The two-200-calls, no-error, one-scene checks RA-603c and RA-603d share. */
function runChecks(calls: [string, number][], sink: Sink): Check[] {
  return [
    deepCheck("calls: equipment-racks/optimize 200, then spatial/optimize 200", calls, EXPECTED_CALLS),
    ["setError received no message", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["setSceneData received exactly one scene", sink.scenes.length === 1, `got ${sink.scenes.length}`],
  ];
}

/** The live controller row's identity as the scene summary must carry it. */
function controllerIdentity(provision: "slot" | "external", id: string): unknown {
  const row = rowById(id);
  return { provision, componentId: id, modelNumber: row?.model_number, name: row?.name, reviewStatus: row?.review_status };
}

const countModel = (scene: SceneData, model: string): number => generateBom(scene).lineItems.filter((l) => l.model === model).length;
const qtyOf = (scene: SceneData, model: string): number | undefined =>
  generateBom(scene).lineItems.find((l) => l.model === model)?.quantity;

async function legC(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite", false, "RA-603a failed"]];
  const { calls, sink } = await generate(FORM_1800);
  const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
  if (!scene) return runChecks(calls, sink);
  const eq = scene.equipmentRack;
  const csvRows = bomToCsv(generateBom(scene)).split("\n").filter((l) => l.startsWith(`equipment-component,${MODEL.SP_S},`));
  return [
    ...runChecks(calls, sink),
    deepCheck("moduleCount 5", eq?.moduleCount, 5),
    deepCheck("subrackCount 1", eq?.subrackCount, 1),
    deepCheck("controller is the live Smartpack S (slot)", eq?.controller, controllerIdentity("slot", SP_S)),
    deepCheck(`exactly one C+5R line (${MODEL.C5R})`, countModel(scene, MODEL.C5R), 1),
    deepCheck(`exactly one ${MODEL.SP_S} line`, countModel(scene, MODEL.SP_S), 1),
    deepCheck(`the ${MODEL.SP_S} line has quantity 1`, qtyOf(scene, MODEL.SP_S), 1),
    deepCheck(`zero ${MODEL.SP_PM} lines`, countModel(scene, MODEL.SP_PM), 0),
    [`bomToCsv has exactly one ${MODEL.SP_S} row ending ,1,N/A,N/A`,
      csvRows.length === 1 && csvRows[0].endsWith(",1,N/A,N/A"), JSON.stringify(csvRows)],
  ];
}

async function legD(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite", false, "RA-603a failed"]];
  const { calls, sink } = await generate(FORM_R6);
  const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
  if (!scene) return runChecks(calls, sink);
  return [
    ...runChecks(calls, sink),
    deepCheck("controller is the live Smartpack S Panel Mount (external)", scene.equipmentRack?.controller,
      controllerIdentity("external", SP_PM)),
    deepCheck(`exactly one ${MODEL.SP_PM} line`, countModel(scene, MODEL.SP_PM), 1),
    deepCheck(`the ${MODEL.SP_PM} line has quantity 1`, qtyOf(scene, MODEL.SP_PM), 1),
    deepCheck(`zero ${MODEL.SP_S} lines`, countModel(scene, MODEL.SP_S), 0),
    deepCheck(`exactly one 6R line (${MODEL.R6})`, countModel(scene, MODEL.R6), 1),
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-603 §8.A dsc-controller probe against ${BASE_URL}`);
  await leg("RA-603a", "the live catalogue carries the 3 Eltek controllers and the 7 shelf provisions; NULL provision is omitted", legA);
  await leg("RA-603b", "over the live rows: module counts, the C+5R Auto pick, panel rows without controllers, controllerFor", legB);
  await leg("RA-603c", "Auto 48/1800 HE generate on the preview: 5 modules on 1 C+5R shelf, one Smartpack S BOM line (qty 1)", legC);
  await leg("RA-603d", "6R forced generate on the preview: the panel-mount controller, one 242100.415 BOM line (qty 1)", legD);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-603 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
