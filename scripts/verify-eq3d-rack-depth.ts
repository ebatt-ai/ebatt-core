/**
 * EBATT-602 §8.A Runtime Acceptance: the equipment generate path's scene carries the derived
 * rectifier module's catalogue depth (`moduleDepthM`) on the sub-rack slot, on a REAL Workers
 * preview (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml
 * through 0080). Like RA-593 (scripts/verify-dsc-p4-equipment-scene.ts), it sends the bodies
 * the client builds, with the client's own modules (equipment-mode.ts, equipment-generate.ts's
 * equipmentSpatialBody, equipment-scene-bridge.ts, scene-invariants.ts), to the live routes
 * over the live 0080 rows.
 *
 * Legs (browser-free and anonymous only: no seed, no session cookie; the two metered POSTs send
 * content-type JSON, NO Origin and NO Cookie, so each mints a fresh anon id; retries stay 0):
 *   RA-602a  GET /api/v1/components?review_status=all → 200 with the three 0080 rows and their
 *            depth_mm: module 217, shelf 270 (6 slots), distribution 160.
 *   RA-602b  validateEquipmentDesignForm (6 kW / 48 V / n+1 / wall-12u-600 / 1 × distribution, the
 *            RA-593c form, the 6-slot shelf forced) is ok with body.demand.derived.moduleComponentId
 *            = the Flatpack S module;
 *            POST /api/v1/equipment-racks/optimize → 200 with a 2-slot candidates[0];
 *            POST /api/v1/spatial/optimize with equipmentSpatialBody(...) → 200, ≥ 1 candidate.
 *   RA-602c  the client's rebridge (equipment-generate.ts:77-78, with validated.body.demand.derived)
 *            commits one unit: shelf depthM 0.27, moduleDepthM 0.217, modulesFitted 5; distribution
 *            depthM 0.16 with no moduleDepthM key; checkSceneInvariants(scene, { count: 1 }) === [].
 *   RA-602d  equipmentRackMeshes(el, { compliant: unit.isCompliant }), the one mesh set (no quality-mode
 *            gate), draws body-<dist RU> 0.16 deep; the shelf tray body-<shelf RU> 0.27 deep plus exactly
 *            2 cheek-<shelf RU>- meshes; exactly 5 module-body-<shelf RU>- solids 0.217 deep; every
 *            body-/module-body- depth >= 0.15; and overDeepSlots(el) === [].
 *
 * Writes: two anon_calc_quota rows per run (one `equipmentrack`, one `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- eq3d-rack-depth
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch } from "./lib/probe-fetch";
import { resolveTimeoutMs } from "./lib/probe-fetch";
import {
  INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm, type ValidatedEquipmentInputs,
} from "../src/app/room-layout-3d/equipment-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import { equipmentRackMeshes, overDeepSlots, type EquipmentMesh } from "../src/lib/3d/equipment-rack-geometry";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { RackElevation, RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const PROFILE_ID = "wall-12u-600";
const ROOM = { length: 8, width: 6, height: 3 };
const VOLTAGE_DC = 48;
const ID = {
  module: "eltek-flatpack-s-48-1800-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
/** 0080 catalogue depths (migrations/0080_power-components-seed.sql), in metres. */
const MODULE_DEPTH_M = 0.217;
const SHELF_DEPTH_M = 0.27;
const DIST_DEPTH_M = 0.16;
const EXPECTED_MODULE_SLOTS = 6;
/** 6 kW / 1.8 kW → 4 modules, + 1 spare for n+1 = 5, on one 6-slot shelf (RA-593 / spec §8.A). */
const EXPECTED_MODULES_FITTED = 5;
const EXPECTED_SLOT_COUNT = 2;
/** Spec §8.A RA-602d: every slot body and module solid is at least this deep (metres). */
const MIN_BODY_DEPTH_M = 0.15;
/** Depths are mm / 1000 in floating point: compare within a micrometre. */
const DEPTH_TOL_M = 1e-6;

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string; type?: string } }

let failures = 0;
const rows: PowerComponentInput[] = [];
let validated: ValidatedEquipmentInputs | null = null;
let elevation: RackElevation | null = null;
let spatial: LayoutOptimizationResult | null = null;
let scene: SceneData | null = null;

function near(a: unknown, b: number): boolean {
  return typeof a === "number" && Math.abs(a - b) <= DEPTH_TOL_M;
}

/** One `PASS  RA-602x — …` / `FAIL  RA-602x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

async function postJson<T>(path: string, body: unknown, label: string): Promise<{ status: number; env: Envelope<T> | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { label, retries: 0, timeoutMs: TIMEOUT_MS });
  return { status: r.status, env: parseEnvelope<T>(r.text) };
}

/** JSON envelope or null: a non-JSON body (an HTML 500 page) is reported by the leg's status check,
 *  never thrown out of main. */
function parseEnvelope<T>(text: string): Envelope<T> | null {
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return null;
  }
}

function statusDetail(status: number, env: Envelope<unknown> | null): string {
  return `got ${status}${env?.error?.message ? `: ${env.error.message}` : ""}`;
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined,
    { label: "eq3d-rack-depth GET components", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["status 200", false, `got ${r.status}`]];
  rows.push(...(parseEnvelope<{ components?: PowerComponentInput[] }>(r.text)?.result?.components ?? []));
  const m = rows.find((c) => c.id === ID.module);
  const s = rows.find((c) => c.id === ID.shelf);
  const d = rows.find((c) => c.id === ID.dist);
  return [
    ["status 200", true],
    [`${ID.module} rectifier_module, depth_mm 217`, m?.component_type === "rectifier_module" && m.depth_mm === 217,
      JSON.stringify(m ?? null)],
    [`${ID.shelf} subrack, ${EXPECTED_MODULE_SLOTS} slots, depth_mm 270`, s?.component_type === "subrack" &&
      s.module_slots === EXPECTED_MODULE_SLOTS && s.depth_mm === 270, JSON.stringify(s ?? null)],
    [`${ID.dist} dc_distribution, depth_mm 160`, d?.component_type === "dc_distribution" && d.depth_mm === 160,
      JSON.stringify(d ?? null)],
  ];
}

async function legB(): Promise<Check[]> {
  if (rows.length === 0) return [["live rows loaded", false, "skipped: RA-602a failed"]];
  // 6-slot shelf forced: EBATT-603 moved the Auto pick to the C+5R shelf; RA-593c covers Auto.
  const eq = { ...INITIAL_EQUIPMENT_FORM, profileId: PROFILE_ID, rectificationKw: "6", voltageDc: "48", redundancy: "n+1" as const,
    moduleComponentId: ID.module, subrackComponentId: ID.shelf, panelQuantities: { [ID.dist]: "1" } };
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: eq }, rows);
  if (!v.ok) return [["validateEquipmentDesignForm ok", false, v.error]];
  const derivedId = v.inputs.body.demand.derived?.moduleComponentId;
  if (derivedId === ID.module) validated = v.inputs;
  const rack = await postJson<RuSlottingResult>("/api/v1/equipment-racks/optimize", v.inputs.body, "eq3d-rack-depth POST equipment-racks");
  const c = rack.env?.result?.candidates ?? [];
  if (rack.status === 200 && c.length > 0) elevation = c[0];
  const body = equipmentSpatialBody(ROOM, v.inputs.profile, VOLTAGE_DC, "balanced");
  const sp = await postJson<LayoutOptimizationResult>("/api/v1/spatial/optimize", body, "eq3d-rack-depth POST spatial");
  const n = sp.env?.result?.candidates.length ?? 0;
  if (sp.status === 200 && n > 0) spatial = sp.env?.result ?? null;
  return [
    ["validateEquipmentDesignForm ok", true],
    [`body.demand.derived.moduleComponentId ${ID.module}`, derivedId === ID.module, `got ${derivedId}`],
    ["equipment-racks/optimize status 200", rack.status === 200, statusDetail(rack.status, rack.env)],
    [`candidates[0].slots.length ${EXPECTED_SLOT_COUNT}`, c[0]?.slots.length === EXPECTED_SLOT_COUNT, JSON.stringify(c[0]?.slots ?? null)],
    ["spatial/optimize status 200", sp.status === 200, statusDetail(sp.status, sp.env)],
    ["spatial result.candidates.length >= 1", n >= 1, `got ${n}`],
  ];
}

// RA-602c, the client's rebridge closure verbatim (equipment-generate.ts:77-78).
async function legC(): Promise<Check[]> {
  if (!validated || !elevation || !spatial) return [["inputs from b", false, "skipped: RA-602b failed"]];
  scene = bridgeEquipmentElevationToScene(spatial.bestCandidate ?? spatial.candidates[0], ROOM, elevation,
    validated.profile, validated.components, spatial.roomAnalysis, validated.body.demand.derived);
  const unit = scene.cabinets[0];
  const el = unit?.kind === "equipmentRack" ? unit.elevation : null;
  const shelf = el?.slots.find((s) => s.componentId === ID.shelf);
  const dist = el?.slots.find((s) => s.componentId === ID.dist);
  const invariants = checkSceneInvariants(scene, { count: 1 });
  return [
    [`shelf depthM ${SHELF_DEPTH_M}`, near(shelf?.depthM, SHELF_DEPTH_M), JSON.stringify(shelf ?? null)],
    [`shelf moduleDepthM ${MODULE_DEPTH_M} (Flatpack S)`, near(shelf?.moduleDepthM, MODULE_DEPTH_M), JSON.stringify(shelf ?? null)],
    [`shelf modulesFitted ${EXPECTED_MODULES_FITTED}`, shelf?.modulesFitted === EXPECTED_MODULES_FITTED],
    [`distribution depthM ${DIST_DEPTH_M}, no moduleDepthM key`,
      dist !== undefined && near(dist.depthM, DIST_DEPTH_M) && !("moduleDepthM" in dist), JSON.stringify(dist ?? null)],
    ["checkSceneInvariants === []", invariants.length === 0, invariants.join("; ")],
  ];
}

// RA-602d: the meshes the rack draws in every quality mode, from RA-602c's committed scene.
async function legD(): Promise<Check[]> {
  const unit = scene?.cabinets[0];
  if (unit?.kind !== "equipmentRack") return [["scene from c", false, "skipped: RA-602c failed"]];
  const el = unit.elevation;
  const shelfRu = el.slots.find((s) => s.componentId === ID.shelf)?.startRu;
  const distRu = el.slots.find((s) => s.componentId === ID.dist)?.startRu;
  const list = equipmentRackMeshes(el, { compliant: unit.isCompliant });
  const depthOf = (key: string): number | undefined => list.find((m) => m.key === key)?.size[2];
  const prefixed = (prefix: string): EquipmentMesh[] => list.filter((m) => m.key.startsWith(prefix));
  const cheeks = prefixed(`cheek-${shelfRu}-`);
  const modules = prefixed(`module-body-${shelfRu}-`);
  const solids = list.filter((m) => m.key.startsWith("body-") || m.key.startsWith("module-body-"));
  const overDeep = overDeepSlots(el);
  const depths = (ms: EquipmentMesh[]): string => JSON.stringify(ms.map((m) => [m.key, m.size[2]]));
  return [
    [`body-${distRu} (distribution) depth ${DIST_DEPTH_M}`, near(depthOf(`body-${distRu}`), DIST_DEPTH_M), `got ${depthOf(`body-${distRu}`)}`],
    [`body-${shelfRu} (shelf tray) depth ${SHELF_DEPTH_M}`, near(depthOf(`body-${shelfRu}`), SHELF_DEPTH_M), `got ${depthOf(`body-${shelfRu}`)}`],
    [`exactly 2 cheek-${shelfRu}- meshes`, cheeks.length === 2, depths(cheeks)],
    [`exactly ${EXPECTED_MODULES_FITTED} module-body-${shelfRu}- solids, each ${MODULE_DEPTH_M} deep`,
      modules.length === EXPECTED_MODULES_FITTED && modules.every((m) => near(m.size[2], MODULE_DEPTH_M)), depths(modules)],
    [`every body-/module-body- depth >= ${MIN_BODY_DEPTH_M}`,
      solids.length > 0 && solids.every((m) => m.size[2] >= MIN_BODY_DEPTH_M), depths(solids)],
    ["overDeepSlots(el) === []", overDeep.length === 0, JSON.stringify(overDeep)],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-602 §8.A equipment rack depth probe against ${BASE_URL}`);
  await leg("RA-602a", "GET /api/v1/components lists the three 0080 rows with their catalogue depths", legA);
  await leg("RA-602b", "the RA-593c form carries derived demand; anonymous rack and spatial optimize return 200", legB);
  await leg("RA-602c", "the client's rebridge puts the module depth on the shelf slot only", legC);
  await leg("RA-602d", "the rack draws the shelf tray, five Flatpack S module solids and the distribution body at catalogue depth in every quality mode", legD);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-602 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
