/**
 * EBATT-601 §8.A Runtime Acceptance (DSC demo polish): the client's own equipment generate path,
 * run against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml through 0082) and the live 0080 rows. Sprint 1 (the derived demand
 * reaching the bridge, so the scene summary names the rectifier module) and Sprint 2 (the one
 * rectifier-module BOM line) are proven against the deployed Worker routes, not a fetch mock.
 * The equipment-mode DOM is client state the server never renders: its absence assertions are
 * unit tests 12-19 plus the non-gating e2e/design-studio/dsc-demo-polish.runtime.spec.ts.
 *
 * Legs (browser-free; the two metered POSTs are anonymous: content-type JSON, NO Origin, NO
 * Cookie, so each mints a fresh anon id; no retries anywhere):
 *   RA-601a  GET /api/v1/components?review_status=all (the client catalogue URL) → 200, includes
 *            eltek-flatpack-s-48-1000-he (model 241122.105); validateEquipmentDesignForm over the
 *            demo defaults (INITIAL_EQUIPMENT_FORM with the 6-slot shelf forced, 8 × 6 × 3 m) is ok
 *            and its body.demand.derived names that module and that sub-rack.
 *   RA-601b  runEquipmentGeneratePath(ctx, "manual", …) through a fetch shim that resolves the
 *            client's relative URLs against BASE_URL: calls are exactly equipment-racks/optimize
 *            200 then spatial/optimize 200; no error; exactly one scene committed.
 *   RA-601c  the committed scene's equipmentRack: 7 modules, 2 sub-racks, rectifierModule equal
 *            to the live row's identity with redundancy n+1.
 *   RA-601d  generateBom over that scene: two sub-rack lines (6 of 6, 1 of 6 fitted) then the one
 *            module line (qty 7); bomToCsv carries exactly one 241122.105 module row.
 *   RA-601e  anonymous GET /design-studio → 200 text/html still server-rendering the battery-mode
 *            Configuration inputs (Nominal Block Voltage (V), Clearance Preset, Sector Preset).
 *
 * Writes: two anon_calc_quota rows per run (one `equipmentrack`, one `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-demo-polish
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { deepStrictEqual } from "node:assert";
import { probeFetch } from "./lib/probe-fetch";
import { resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm } from "../src/app/room-layout-3d/equipment-mode";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { bomToCsv, generateBom } from "../src/lib/3d/bom-generator";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const ROOM_FORM = { roomLength: "8", roomWidth: "6", roomHeight: "3" } as const;
const MODULE_ID = "eltek-flatpack-s-48-1000-he";
const MODULE_MODEL = "241122.105";
const SUBRACK_ID = "eltek-flatpack-s-shelf-1u-19in-6pos";
/** 6-slot shelf forced: EBATT-603 moved the Auto pick to the C+5R shelf; RA-603c covers Auto. */
const DEMO_FORM = { ...INITIAL_EQUIPMENT_FORM, subrackComponentId: SUBRACK_ID };
/** 6 kW / 1 kW → 6 modules, + 1 spare for n+1 = 7, on two 6-slot shelves (spec §8.A). */
const EXPECTED_MODULES = 7;
const EXPECTED_SUBRACKS = 2;
const EXPECTED_BOM_LINES = 3;
const EXPECTED_DERIVED = {
  rectificationKw: 6, voltageDc: 48, redundancy: "n+1", moduleComponentId: MODULE_ID, subrackComponentId: SUBRACK_ID,
};
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
const SUBRACK_FILLS = ["· 6 of 6 module positions fitted", "· 1 of 6 module positions fitted"];
const SSR_LABELS = ["Nominal Block Voltage (V)", "Clearance Preset", "Sector Preset"];

type Check = [label: string, ok: boolean, detail?: string];
interface Sink { scenes: SceneData[]; errors: string[] }

let failures = 0;
const rows: PowerComponentInput[] = [];
let moduleRow: PowerComponentInput | undefined;
let scene: SceneData | null = null;

/** One `PASS  RA-601x — …` / `FAIL  RA-601x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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
 *  fetch before returning, so RA-601a/e never go through the shim. */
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
function probeCtx(catalogue: PowerComponentInput[], sink: Sink): EquipmentGenerateContext {
  const noop = (): void => undefined;
  // The fields this path reads: roomLength/Width/Height, equipment (validation) and sectorPreset (spatial body).
  const form = { ...ROOM_FORM, sectorPreset: "balanced", designMode: "equipment",
    equipment: DEMO_FORM } as unknown as FormState;
  return {
    form, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: noop, setSelectedIndex: noop,
    setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); }, onSceneCommitted: noop,
    project: null, patchContextDebounced: noop, currentClearances: DEFAULT_CLEARANCES, ventPorts: [],
    restoreConsumedRef: { current: false }, persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: catalogue }, equipmentRebridgeRef: { current: null },
  };
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "dsc-demo-polish GET components" });
  if (r.status !== 200) return [["status 200", false, `got ${r.status}`]];
  rows.push(...((JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []));
  const m = rows.find((c) => c.id === MODULE_ID);
  const v = validateEquipmentDesignForm({ ...ROOM_FORM, equipment: DEMO_FORM }, rows);
  const modelOk = m?.model_number === MODULE_MODEL;
  if (modelOk) moduleRow = m;
  return [
    ["status 200", true],
    [`${MODULE_ID} present with model_number ${MODULE_MODEL}`, modelOk, JSON.stringify(m ?? null)],
    ["validateEquipmentDesignForm ok", v.ok, v.ok ? undefined : v.error],
    deepCheck("body.demand.derived is the demo design", v.ok ? v.inputs.body.demand.derived : null, EXPECTED_DERIVED),
  ];
}

async function legB(): Promise<Check[]> {
  if (!moduleRow) return [["prerequisite", false, "RA-601a failed"]];
  const calls: [string, number][] = [];
  const sink: Sink = { scenes: [], errors: [] };
  await withPreviewFetch(calls, () => runEquipmentGeneratePath(probeCtx(rows, sink), "manual", new AbortController(), 1));
  if (sink.scenes.length === 1 && sink.errors.length === 0) scene = sink.scenes[0];
  return [
    deepCheck("calls: equipment-racks/optimize 200, then spatial/optimize 200", calls, EXPECTED_CALLS),
    ["setError received no message", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["setSceneData received exactly one scene", sink.scenes.length === 1, `got ${sink.scenes.length}`],
  ];
}

async function legC(): Promise<Check[]> {
  if (!scene || !moduleRow) return [["prerequisite", false, "RA-601b failed"]];
  const eq = scene.equipmentRack;
  return [
    [`moduleCount ${EXPECTED_MODULES}`, eq?.moduleCount === EXPECTED_MODULES, `got ${eq?.moduleCount}`],
    [`subrackCount ${EXPECTED_SUBRACKS}`, eq?.subrackCount === EXPECTED_SUBRACKS, `got ${eq?.subrackCount}`],
    deepCheck("rectifierModule is the live row's identity, n+1", eq?.rectifierModule, {
      componentId: MODULE_ID, modelNumber: MODULE_MODEL, name: moduleRow.name, reviewStatus: moduleRow.review_status,
      redundancy: "n+1",
    }),
  ];
}

async function legD(): Promise<Check[]> {
  if (!scene || !moduleRow) return [["prerequisite", false, "RA-601b failed"]];
  const bom = generateBom(scene);
  const lines = bom.lineItems;
  const fills = lines.slice(0, 2).map((l) => SUBRACK_FILLS.findIndex((f) => l.description.includes(f)));
  const csvRows = bomToCsv(bom).split("\n").filter((l) => l.startsWith(`equipment-component,${MODULE_MODEL},`));
  const controllerModels = new Set(rows.filter((r) => r.component_type === "controller").map((r) => r.model_number));
  const own = lines.filter((l) => !controllerModels.has(l.model));
  return [
    [`exactly ${EXPECTED_BOM_LINES} line items besides controller lines (RA-603 asserts those)`, own.length === EXPECTED_BOM_LINES,
      JSON.stringify(lines.map((l) => [l.model, l.quantity]))],
    ["lines 0-1 are the 6-of-6 and 1-of-6 sub-rack lines", [...fills].sort().join(",") === "0,1",
      JSON.stringify(lines.slice(0, 2).map((l) => l.description))],
    deepCheck("line 2 is the rectifier-module line", lines[2], {
      category: "equipment-component", model: MODULE_MODEL,
      description: `Rectifier module: ${moduleRow.name} — ${EXPECTED_MODULES} fitted (n+1) across ${EXPECTED_SUBRACKS} sub-racks`,
      quantity: EXPECTED_MODULES, dimensions: null, weightKg: null, reviewStatus: moduleRow.review_status,
    }),
    ["bomToCsv has exactly one module row ending ,7,N/A,N/A",
      csvRows.length === 1 && csvRows[0].endsWith(`,${EXPECTED_MODULES},N/A,N/A`), JSON.stringify(csvRows)],
  ];
}

async function legE(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "dsc-demo-polish GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [
    ["status 200", r.status === 200, `got ${r.status}`],
    ["content-type text/html", type.includes("text/html"), type],
    ...SSR_LABELS.map((t): Check => [`body contains ${t}`, r.text.includes(t)]),
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-601 §8.A dsc-demo-polish probe against ${BASE_URL}`);
  await leg("RA-601a", "live components include the 1 kW Flatpack S module; the demo defaults derive it with the 6-slot shelf forced", legA);
  await leg("RA-601b", "runEquipmentGeneratePath against the preview: two anonymous 200 POSTs, one committed scene", legB);
  await leg("RA-601c", "the committed scene summary carries 7 modules across 2 sub-racks and the rectifier module", legC);
  await leg("RA-601d", "generateBom/bomToCsv over that scene carry exactly one rectifier-module line (qty 7)", legD);
  await leg("RA-601e", "anonymous GET /design-studio still server-renders the battery-mode Configuration inputs", legE);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-601 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
