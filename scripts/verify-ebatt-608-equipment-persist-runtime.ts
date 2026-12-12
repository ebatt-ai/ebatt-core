/**
 * EBATT-608 §8.A Runtime Acceptance — the Design Studio's equipment inputs persist as
 * `studioSelection.equipment` through PATCH/GET /api/v1/projects/{id} on a REAL Workers preview
 * with local D1 (the Worker's strict zod parse, 0077's studio_selection_json; the drawings-500
 * class, #304), hydrate back into `form.equipment`, and drive the client's own equipment generate
 * path against the live routes, and decide the reopen redraw over the live catalogue (Sprint 2).
 * Legs RA-608a–j are described in LEGS below; they print
 * `PASS  RA-608<x>` with exactly TWO spaces (scripts/ra-floor-guard.sh counts them).
 *
 * Conventions (verify-ebatt-541-studio-restore-runtime.ts): NEVER SELF-SKIPS — a missing
 * E2E_SESSION_COOKIE prints every leg FAIL and exits 1. LIVE_CONTRACT_ONLY=1 runs RA-608i only and
 * writes nothing. Creates its own project; never writes to E2E_PROJECT_ID. Writes: 1 POST + 11
 * PATCHes as the shared E2E user (a, b, c×4, h, 1530a, 1530c×4), plus eight anonymous anon_calc_quota
 * rows (RA-608f/g, RA-1530a/d: one `equipmentrack`, one `spatial` each; anonymous, no Origin).
 * EBATT-BUGFIX-1530: RA-1530a–d (scripts/lib/ebatt-1530-battery-persist-legs.ts) run after RA-608h.
 * No retries on any mutating call.
 * A 429 is named in the FAIL detail.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-608-equipment-persist-runtime
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { generate } from "./lib/ebatt-608-generate-shim";
import { redrawLegJ } from "./lib/ebatt-608-redraw-leg";
import { BATTERY_PERSIST_LEGS, runBatteryPersistLegs } from "./lib/ebatt-1530-battery-persist-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import {
  buildStudioSelection, studioSelectionFormFields, type StudioSelectionSource,
} from "../src/app/room-layout-3d/studio-selection";
import {
  derivedModuleCount, INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm, type EquipmentFormState,
} from "../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** A syntactically valid id; the 401 fires before any lookup. */
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const HTTP_TOO_MANY_REQUESTS = 429;

/** The design verify-dsc-p4-equipment-scene.ts:94-98 proves feasible: 6 kW / 48 V / n+1 / wall-12u-600. */
const ID = {
  module: "eltek-flatpack-s-48-1800-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
const EQ_FORM: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, moduleComponentId: ID.module, subrackComponentId: ID.shelf, panelQuantities: { [ID.dist]: "1" },
};
const EQ_SOURCE: StudioSelectionSource = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
  equipment: EQ_FORM,
};
const SEL_EQ = buildStudioSelection(EQ_SOURCE, DEFAULT_CLEARANCES);
/** #1141 J5 (copied from verify-ebatt-541-studio-restore-runtime.ts:79-94): the pre-EBATT-608 shape. */
const J5_SOURCE: StudioSelectionSource = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
};
const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
const SEL_J5 = buildStudioSelection(J5_SOURCE, J5_CLEARANCES);
const ROOM_FORM = { roomLength: "8", roomWidth: "6", roomHeight: "3" } as const;
const POSITIONS = [{ x: 1, y: 0.5, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 }];
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
const NO_CATALOG = { enclosed: [], rackFrames: [] };

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-608a", "owner creates its own project; studioSelection is null"],
  ["RA-608b", "PATCH the equipment save body → 200; owner GET is byte-equal to SEL_EQ"],
  ["RA-608c", "four invalid equipment blocks are each 400 validation_error; the stored selection is unchanged"],
  ["RA-608d", "studioSelectionFormFields over the GET restores designMode equipment and EQ_FORM"],
  ["RA-608e", "live components carry the module, shelf and panel; the hydrated form validates"],
  ["RA-608f", "the generate path from the hydrated form: two 200 POSTs, one scene, the save re-stores SEL_EQ"],
  ["RA-608g", "a fresh Generate from EQ_FORM gives the same module and sub-rack counts as the live rows derive"],
  ["RA-608h", "the pre-EBATT-608 J5 selection still PATCHes 200 and reads back with no equipment key"],
  ["RA-608i", "cookie-less PATCH with SEL_EQ is 401, never 5xx"],
  ["RA-608j", "equipmentRedrawDecision over the live rows: run, blocked for a retired id, wait while loading, blocked without the block"],
  ...BATTERY_PERSIST_LEGS,
];

const failures: string[] = [];
let passed = 0;

function check(id: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([legId]) => legId === id)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(id);
}

/** Runs one leg; a throw becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function call(
  label: string, method: string, path: string, opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { retries: 0, label: `ebatt-608 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;

/** "got <status> — <body>", naming a 429 so a shared-session collision reads as one. */
function got(status: number, text: string): string {
  const limited = status === HTTP_TOO_MANY_REQUESTS
    ? " rate limited (429): PATCH /projects/{id} allows 30 writes/min per user —"
    : "";
  return `got ${status} —${limited} ${text}`;
}

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id), { cookie: SESSION });
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

async function legI(): Promise<void> {
  await leg("RA-608i", async () => {
    const res = await call("RA-608i", "PATCH", projPath(PLACEHOLDER_ID), { body: { studioSelection: SEL_EQ } });
    return [res.status === 401 && res.json?.error?.type === "authentication_error", got(res.status, res.text)];
  });
}

async function runFull(): Promise<void> {
  let projectId = "";
  let stored: Json | null = null;
  let restored: Partial<FormState> = {};
  const rows: PowerComponentInput[] = [];
  let firstRun: SceneData | null = null;
  const noProject: [boolean, string] = [false, "no project (RA-608a failed)"];

  await leg("RA-608a", async () => {
    const res = await call("RA-608a", "POST", "/api/v1/projects", { cookie: SESSION, body: { name: "RA-608 equipment persist" } });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    return [res.status === 201 && projectId !== "" && p.studioSelection === null,
      `studioSelection ${JSON.stringify(p?.studioSelection)}, ${got(res.status, res.text)}`];
  });

  await leg("RA-608b", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-608b", "PATCH", projPath(projectId), {
      cookie: SESSION,
      body: { roomDimensions: { lengthM: 8, widthM: 6, heightM: 3 }, cabinetPlacements: POSITIONS,
        sectorPreset: "balanced", selectedCandidateIndex: 0, studioSelection: SEL_EQ },
    });
    if (res.status !== 200) return [false, `PATCH ${got(res.status, res.text)}`];
    stored = await ownerGet("RA-608b", projectId);
    const sel: Json | undefined = stored?.studioSelection;
    const ok = JSON.stringify(sel) === JSON.stringify(SEL_EQ)
      && isDeepStrictEqual(sel?.equipment?.panelQuantities, { [ID.dist]: 1 });
    return [ok, `stored ${JSON.stringify(sel)} vs SEL_EQ ${JSON.stringify(SEL_EQ)}`];
  });

  await leg("RA-608c", async () => {
    if (!projectId) return noProject;
    const eq = SEL_EQ?.equipment;
    const invalid: Array<[string, unknown]> = [
      ["equipment null", null], ["unknown key", { ...eq, extra: 1 }],
      ["rectificationKw 201", { ...eq, rectificationKw: 201 }], ["voltageDc 36", { ...eq, voltageDc: 36 }],
    ];
    for (const [label, equipment] of invalid) {
      const res = await call("RA-608c", "PATCH", projPath(projectId), {
        cookie: SESSION, body: { studioSelection: { ...SEL_EQ, equipment } },
      });
      if (res.status !== 400 || res.json?.error?.type !== "validation_error") return [false, `${label}: ${got(res.status, res.text)}`];
    }
    const p = await ownerGet("RA-608c", projectId);
    return [JSON.stringify(p?.studioSelection) === JSON.stringify(SEL_EQ), `stored ${JSON.stringify(p?.studioSelection)}`];
  });

  await leg("RA-608d", async () => {
    if (!stored) return [false, "no stored selection (RA-608b failed)"];
    restored = studioSelectionFormFields(stored.studioSelection, NO_CATALOG);
    const ok = restored.designMode === "equipment" && isDeepStrictEqual(restored.equipment, EQ_FORM);
    return [ok, `designMode ${String(restored.designMode)}, equipment ${JSON.stringify(restored.equipment)}`];
  });

  await leg("RA-608e", async () => {
    const res = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-608 GET components" });
    if (res.status !== 200) return [false, `components ${got(res.status, res.text.slice(0, 300))}`];
    rows.push(...((JSON.parse(res.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []));
    const missing = Object.values(ID).filter((id) => !rows.some((r) => r.id === id));
    if (missing.length > 0) return [false, `rows missing: ${missing.join(", ")}`];
    if (!restored.equipment) return [false, "no hydrated equipment (RA-608d failed)"];
    const v = validateEquipmentDesignForm({ ...ROOM_FORM, equipment: restored.equipment }, rows);
    return [v.ok, v.ok ? "" : v.error];
  });

  await leg("RA-608f", async () => {
    if (!projectId || !restored.equipment || rows.length === 0) return [false, "prerequisite failed (RA-608a/d/e)"];
    // The reopened studio's form: the saved choices, the room, the default sector preset, then the hydrated fields.
    const form = { ...EQ_SOURCE, ...ROOM_FORM, sectorPreset: "balanced", ...restored } as Partial<FormState>;
    const [sink, calls] = await generate(form, projectId, rows);
    if (sink.scenes.length === 1) firstRun = sink.scenes[0];
    const patch = sink.patches.length === 1 ? sink.patches[0] : null;
    const ok = isDeepStrictEqual(calls, EXPECTED_CALLS) && sink.errors.length === 0 && sink.scenes.length === 1
      && patch !== null && JSON.stringify(patch.studioSelection) === JSON.stringify(SEL_EQ);
    return [ok, `calls ${JSON.stringify(calls)}, errors ${JSON.stringify(sink.errors)}, scenes ${sink.scenes.length}, `
      + `patches ${sink.patches.length}, studioSelection ${JSON.stringify(patch?.studioSelection)}`];
  });

  await leg("RA-608g", async () => {
    const first = (firstRun as SceneData | null)?.equipmentRack;
    if (!first) return [false, "no RA-608f scene"];
    const form = { ...EQ_SOURCE, ...ROOM_FORM, sectorPreset: "balanced", equipment: EQ_FORM } as Partial<FormState>;
    const [sink, calls] = await generate(form, projectId, rows);
    const fresh = sink.scenes[0]?.equipmentRack;
    const moduleRow = rows.find((r) => r.id === ID.module);
    const shelfRow = rows.find((r) => r.id === ID.shelf);
    const modules = moduleRow ? derivedModuleCount(moduleRow, Number(EQ_FORM.rectificationKw), EQ_FORM.redundancy) : null;
    const slots = shelfRow?.module_slots ?? null;
    const subracks = modules !== null && slots ? Math.ceil(modules / slots) : null;
    const ok = isDeepStrictEqual(calls, EXPECTED_CALLS) && fresh !== undefined && modules !== null && subracks !== null
      && fresh.moduleCount === first.moduleCount && fresh.subrackCount === first.subrackCount
      && fresh.moduleCount === modules && fresh.subrackCount === subracks;
    return [ok, `calls ${JSON.stringify(calls)}; fresh ${fresh?.moduleCount}/${fresh?.subrackCount}, `
      + `stored ${first.moduleCount}/${first.subrackCount}, derived ${modules}/${subracks}`];
  });

  await leg("RA-608j", async () => {
    if (!stored || !restored.equipment || rows.length === 0) return [false, "prerequisite failed (RA-608b/d/e)"];
    // No network call and no write: the decision over what RA-608b stored, RA-608d hydrated and RA-608e loaded.
    return redrawLegJ(stored.studioSelection, { ...ROOM_FORM, designMode: "equipment", equipment: restored.equipment }, rows);
  });

  await leg("RA-608h", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-608h", "PATCH", projPath(projectId), { cookie: SESSION, body: { studioSelection: SEL_J5 } });
    if (res.status !== 200) return [false, `PATCH J5 ${got(res.status, res.text)}`];
    const sel: Json | undefined = (await ownerGet("RA-608h", projectId))?.studioSelection;
    const ok = isDeepStrictEqual(sel, SEL_J5) && typeof sel === "object" && sel !== null && !("equipment" in sel);
    return [ok, `stored ${JSON.stringify(sel)}`];
  });

  await runBatteryPersistLegs({ leg, call, got, cookie: SESSION, projectId, rows });
  await legI();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-608 equipment persist against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  // A fixture that fails the schema would make every leg compare null with null.
  if (SEL_EQ === null) throw new Error("buildStudioSelection(EQ_SOURCE, DEFAULT_CLEARANCES) returned null — fixture bug");
  if (SEL_J5 === null) throw new Error("buildStudioSelection(J5_SOURCE, J5_CLEARANCES) returned null — fixture bug");
  if (LIVE_CONTRACT_ONLY) {
    for (const [id] of LEGS.filter(([legId]) => legId !== "RA-608i")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
    await legI();
  } else if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-608: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-608 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
