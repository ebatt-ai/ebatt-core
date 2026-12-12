/**
 * EBATT-612 §8.A Runtime Acceptance — "Save to a project" writes the drawn layout at attach.
 * Replays the client's Save request sequence on a REAL Workers preview with local D1:
 * create POST → activate GET → save-now PATCH (the client's own buildSaveNowPatch over a real
 * equipment generate result) → refresh GET, then hydrates and redraws from what was stored.
 * Legs RA-612a–h are described in LEGS below; they print `PASS  RA-612<x>` with exactly TWO
 * spaces (scripts/ra-floor-guard.sh counts them). It does not click a browser (spec §8 gap).
 *
 * Conventions (verify-ebatt-608-equipment-persist-runtime.ts): NEVER SELF-SKIPS — a missing
 * E2E_SESSION_COOKIE prints every leg FAIL and exits 1. LIVE_CONTRACT_ONLY=1 runs RA-612h only and
 * writes nothing. Creates its own project; never writes to E2E_PROJECT_ID. Writes: 1 POST + 6 PATCHes
 * as the shared E2E user (a, d, 1530a, 1530c×4), plus eight anonymous anon_calc_quota rows (RA-612b/g,
 * RA-1530a/d: one `equipmentrack`, one `spatial` each; anonymous, no Origin). EBATT-BUGFIX-1530:
 * RA-1530a–d (scripts/lib/ebatt-1530-battery-persist-legs.ts) run after RA-612g. No retries on any mutating call.
 * A 429 is named in the FAIL detail.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-612-save-now-runtime
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { generate } from "./lib/ebatt-608-generate-shim";
import { generateCapturing } from "./lib/ebatt-612-save-now-shim";
import { BATTERY_PERSIST_LEGS, runBatteryPersistLegs } from "./lib/ebatt-1530-battery-persist-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import {
  buildSaveNowPatch, buildStudioSelection, equipmentRedrawDecision, samePlacements, studioSelectionFormFields,
  type SaveNowSource, type StudioSelectionSource,
} from "../src/app/room-layout-3d/studio-selection";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { PowerComponentInput } from "../src/lib/components/types";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { ProjectContextPatch } from "../src/lib/project-context/types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** A syntactically valid id; the 401 fires before any lookup. */
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const HTTP_TOO_MANY_REQUESTS = 429;

/** Fixture copied from verify-ebatt-608-equipment-persist-runtime.ts:47-73 (6 kW / 48 V / n+1 / wall-12u-600). */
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
const ROOM_FORM = { roomLength: "8", roomWidth: "6", roomHeight: "3" } as const;
const NO_CATALOG = { enclosed: [], rackFrames: [] };
/** The studio's form when the user clicks Save: the drawn equipment design in an 8 × 6 × 3 room. */
const FORM: SaveNowSource = { ...EQ_SOURCE, ...ROOM_FORM, sectorPreset: "balanced" };
const SEL_EQ = buildStudioSelection(EQ_SOURCE, DEFAULT_CLEARANCES);
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
/** The commit patch keys RA-612c compares (equipment-generate.ts commit, useLayoutGeneration.ts:724-742). */
const COMMIT_KEYS = ["roomDimensions", "cabinetPlacements", "sectorPreset", "selectedCandidateIndex", "studioSelection"] as const;

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-612a", "create POST {name, application: telecom} → 201; the attach's owner GET is 200 with no placements and no selection"],
  ["RA-612b", "the drawn design: the client's equipment generate path → two 200 POSTs, one scene, one result, one commit patch"],
  ["RA-612c", "buildSaveNowPatch over that result is byte-equal per key to the commit patch, overrides null; nothing drawn → null"],
  ["RA-612d", "the save-now PATCH by explicit id → 200 success:true with placements stored"],
  ["RA-612e", "the refresh GET returns every saved key byte-equal to the PATCH body, placementOverrides null"],
  ["RA-612f", "a fresh hydrate restores designMode equipment and EQ_FORM; the reopen redraw decision is run"],
  ["RA-612g", "the redraw from the hydrated form: same module/sub-rack counts, samePlacements with what was stored"],
  ["RA-612h", "cookie-less PATCH with the save-now body is 401, never 5xx"],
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
    { retries: 0, label: `ebatt-612 ${label}` },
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

const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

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

/** RA-612h. `body` is RA-612c's save-now patch; null (LIVE_CONTRACT_ONLY, or RA-612c failed) sends SEL_EQ alone. */
async function legH(body: ProjectContextPatch | null): Promise<void> {
  await leg("RA-612h", async () => {
    const payload = body ?? { studioSelection: SEL_EQ };
    const res = await call("RA-612h", "PATCH", projPath(PLACEHOLDER_ID), { body: payload });
    return [res.status === 401 && res.json?.error?.type === "authentication_error", got(res.status, res.text)];
  });
}

async function loadRows(rows: PowerComponentInput[]): Promise<string> {
  const res = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-612 GET components" });
  if (res.status !== 200) return `components ${got(res.status, res.text.slice(0, 300))}`;
  rows.push(...((JSON.parse(res.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []));
  const missing = Object.values(ID).filter((id) => !rows.some((r) => r.id === id));
  return missing.length > 0 ? `rows missing: ${missing.join(", ")}` : "";
}

async function runFull(): Promise<void> {
  let projectId = "";
  const rows: PowerComponentInput[] = [];
  let result: LayoutOptimizationResult | null = null;
  let drawnScene: SceneData | null = null;
  let commit: ProjectContextPatch | null = null;
  let body: ProjectContextPatch | null = null;
  let stored: Json | null = null;
  let equipment: EquipmentFormState | undefined;

  await leg("RA-612a", async () => {
    const res = await call("RA-612a", "POST", "/api/v1/projects", {
      cookie: SESSION, body: { name: "RA-612 save now", application: "telecom" },
    });
    const id: unknown = res.json?.result?.project?.id;
    projectId = typeof id === "string" ? id : "";
    if (res.status !== 201 || !projectId) return [false, `POST ${got(res.status, res.text)}`];
    const p = await ownerGet("RA-612a", projectId);
    const ok = p !== null && same(p.cabinetPlacements, []) && p.studioSelection === null;
    return [ok, `activate GET: cabinetPlacements ${JSON.stringify(p?.cabinetPlacements)}, studioSelection ${JSON.stringify(p?.studioSelection)}`];
  });

  await leg("RA-612b", async () => {
    const rowsError = await loadRows(rows);
    if (rowsError) return [false, rowsError];
    const [sink, calls] = await generateCapturing(FORM as Partial<FormState>, projectId || "ra-612-stub", rows);
    result = sink.results.length === 1 ? sink.results[0] : null;
    drawnScene = sink.scenes.length === 1 ? sink.scenes[0] : null;
    commit = sink.patches.length === 1 ? sink.patches[0] : null;
    const ok = isDeepStrictEqual(calls, EXPECTED_CALLS) && sink.errors.length === 0 && drawnScene !== null
      && result !== null && result.candidates.length >= 1 && commit !== null;
    return [ok, `calls ${JSON.stringify(calls)}, errors ${JSON.stringify(sink.errors)}, scenes ${sink.scenes.length}, `
      + `results ${sink.results.length}, patches ${sink.patches.length}`];
  });

  await leg("RA-612c", async () => {
    if (!result || !commit) return [false, "no drawn result or commit patch (RA-612b failed)"];
    const commitPatch: ProjectContextPatch = commit;
    body = buildSaveNowPatch({ result, selectedIndex: 0 }, FORM, DEFAULT_CLEARANCES, {});
    if (!body) return [false, "buildSaveNowPatch returned null over a drawn result"];
    const saveNow: ProjectContextPatch = body;
    const differs = COMMIT_KEYS.filter((k) => !same(saveNow[k], commitPatch[k]));
    const equipmentOk = same((saveNow.studioSelection as Json | null)?.equipment, SEL_EQ?.equipment);
    const nothingDrawn = buildSaveNowPatch({ result: null, selectedIndex: 0 }, FORM, DEFAULT_CLEARANCES, {});
    const ok = differs.length === 0 && saveNow.placementOverrides === null && equipmentOk && nothingDrawn === null;
    return [ok, `keys differing from the commit patch: ${JSON.stringify(differs)}, placementOverrides `
      + `${JSON.stringify(saveNow.placementOverrides)}, equipment ok ${equipmentOk}, nothing drawn → ${JSON.stringify(nothingDrawn)}`];
  });

  await leg("RA-612d", async () => {
    if (!projectId || !body) return [false, "prerequisite failed (RA-612a/c)"];
    const res = await call("RA-612d", "PATCH", projPath(projectId), { cookie: SESSION, body });
    const placements: unknown = res.json?.result?.project?.cabinetPlacements;
    const ok = res.status === 200 && res.json?.success === true && Array.isArray(placements) && placements.length >= 1;
    return [ok, `PATCH ${got(res.status, res.text)}`];
  });

  await leg("RA-612e", async () => {
    if (!projectId || !body) return [false, "prerequisite failed (RA-612a/c)"];
    const saveNow: ProjectContextPatch = body;
    stored = await ownerGet("RA-612e", projectId);
    if (!stored) return [false, "refresh GET was not 200"];
    const p: Json = stored;
    const differs = COMMIT_KEYS.filter((k) => !same(p[k], saveNow[k]));
    const ok = differs.length === 0 && p.placementOverrides === null && p.studioSelection?.equipment !== undefined;
    return [ok, `stored keys differing from the PATCH body: ${JSON.stringify(differs)}, `
      + `placementOverrides ${JSON.stringify(p.placementOverrides)}, studioSelection ${JSON.stringify(p.studioSelection)}`];
  });

  await leg("RA-612f", async () => {
    if (!stored || rows.length === 0) return [false, "prerequisite failed (RA-612b/e)"];
    const restored = studioSelectionFormFields(stored.studioSelection, NO_CATALOG);
    equipment = restored.equipment;
    const decision = equipmentRedrawDecision(
      stored.studioSelection, { ...ROOM_FORM, designMode: "equipment", equipment }, { status: "ready", components: rows },
    );
    const ok = restored.designMode === "equipment" && isDeepStrictEqual(equipment, EQ_FORM)
      && isDeepStrictEqual(decision, { kind: "run" });
    return [ok, `designMode ${String(restored.designMode)}, equipment ${JSON.stringify(equipment)}, decision ${JSON.stringify(decision)}`];
  });

  await leg("RA-612g", async () => {
    const first = (drawnScene as SceneData | null)?.equipmentRack;
    if (!first || !stored || !equipment) return [false, "prerequisite failed (RA-612b/e/f)"];
    const form = { ...EQ_SOURCE, ...ROOM_FORM, sectorPreset: "balanced", designMode: "equipment", equipment } as Partial<FormState>;
    const [sink, calls] = await generate(form, projectId, rows);
    const redrawn = sink.scenes[0]?.equipmentRack;
    const patch = sink.patches.length === 1 ? sink.patches[0] : null;
    const ok = isDeepStrictEqual(calls, EXPECTED_CALLS) && sink.scenes.length === 1 && patch !== null
      && redrawn !== undefined && redrawn.moduleCount === first.moduleCount && redrawn.subrackCount === first.subrackCount
      && samePlacements(stored.cabinetPlacements, patch.cabinetPlacements);
    return [ok, `calls ${JSON.stringify(calls)}, scenes ${sink.scenes.length}, patches ${sink.patches.length}; `
      + `redrawn ${redrawn?.moduleCount}/${redrawn?.subrackCount} vs drawn ${first.moduleCount}/${first.subrackCount}; `
      + `stored ${JSON.stringify(stored.cabinetPlacements)} vs redraw ${JSON.stringify(patch?.cabinetPlacements)}`];
  });

  await runBatteryPersistLegs({ leg, call, got, cookie: SESSION, projectId, rows });
  await legH(body);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-612 save now against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  // A fixture that fails the schema would make RA-612c/e compare null with null.
  if (SEL_EQ === null) throw new Error("buildStudioSelection(EQ_SOURCE, DEFAULT_CLEARANCES) returned null — fixture bug");
  if (LIVE_CONTRACT_ONLY) {
    for (const [id] of LEGS.filter(([legId]) => legId !== "RA-612h")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
    await legH(null);
  } else if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-612: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-612 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
