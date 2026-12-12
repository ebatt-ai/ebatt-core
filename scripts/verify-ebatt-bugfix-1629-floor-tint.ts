/**
 * EBATT-BUGFIX-1629 §8.A Runtime Acceptance (#1629): the 3D/Plan floor tint follows the clearance rule, on a REAL
 * Workers preview (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml). Each leg sends
 * the cabinet-mode client's own request body to the live spatial route and bridges the live result with the production
 * bridge (the RA-619a body and bridge), then runs the production floorTint on the scene.
 *
 * Legs (browser-free; every POST anonymous: no Origin, no Cookie, no retry):
 *   RA-1629a — `enclosed: true`: every unit is flagged, else FAIL (ENCLCLEAR/EBATT-632 not live); floorTint drops the
 *              inset and draws one band per unit; each band equals one projectRoomPlan CLEARANCE hatch region
 *              (mm → m, centre origin, ±1 mm, one-to-one) with the 914 mm working-space depth, and its rear edge is
 *              its unit's front plane (±1 mm).
 *   RA-1629b — the same body, undeclared: floorTint is today's tint, `{ inset: true, bands: [] }`.
 *   RA-1629c — no network: RA-1629a's scene with unit 0's flag removed keeps the inset and draws n − 1 bands.
 *
 * Writes: two anonymous `spatial` rows in `anon_calc_quota` per run (RA-1629a, RA-1629b), each under a fresh anon id.
 * Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1629-floor-tint
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { footprintOf } from "../src/lib/3d/placement-overrides";
import { floorTint, type FloorTintBand } from "../src/lib/3d/floor-tint";
import { sceneToRoomPlan } from "../src/lib/3d/scene-to-room-plan";
import { projectRoomPlan, ROOM_PLAN_LAYERS } from "../src/lib/drawings/project-room-plan";
import type { CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VOLTS = 48;
const PRESET = "balanced"; // INITIAL_FORM.sectorPreset (DesignFormPanel.tsx), not imported: a React module
const TOL_M = 0.001;
const MM_PER_M = 1000;
/** IEEE 484 front working space; at 48 V the NEC 480 band does not exceed it. */
const WORKING_SPACE_M = 0.914;
const R5 = { length: 5, width: 4, height: 3 };
/** The cabinet-mode 600 × 800 cabinet, as cabinetRowToTemplate would build it (RA-619a). */
const CABINET_600x800: CabinetTemplate = { name: "ebatt-1629 600 × 800 cabinet", type: "floor_standing", width: 600, height: 2000, depth: 800, wall_thickness: 2 };
const CABINET_BATTERY_MM = { width: 137, height: 213, depth: 228 };

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string } }

let failures = 0;
/** RA-1629a's scene, reused by RA-1629c (no network). */
let sceneA: SceneData | null = null;

/** One `PASS  RA-1629x — …` / `FAIL  RA-1629x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** POST /api/v1/spatial/optimize anonymously (no Origin, no Cookie, no retry) → [result, best candidate, status check]. */
async function spatial(body: unknown): Promise<[LayoutOptimizationResult | null, LayoutCandidate | null, Check]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/spatial/optimize`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }, { label: "ebatt-1629 POST /api/v1/spatial/optimize", retries: 0 });
  let env: Envelope<LayoutOptimizationResult> | null = null;
  try {
    env = JSON.parse(r.text) as Envelope<LayoutOptimizationResult>;
  } catch {
    env = null;
  }
  const result = r.status === 200 && env?.success === true && env.result ? env.result : null;
  const best = result ? result.bestCandidate ?? result.candidates[0] ?? null : null;
  return [result, best, ["spatial/optimize 200 with ≥ 1 candidate", best !== null,
    `status ${r.status}${env?.error?.message ? `: ${env.error.message}` : ""}, ${result?.candidates.length ?? 0} candidates`]];
}

/** The cabinet-mode body (RA-619a) without / with the EBATT-632 `enclosed` flag, bridged as the client bridges it. */
async function cabinetScene(enclosed: boolean): Promise<[SceneData | null, Check]> {
  const body = buildOptimizeBody({ room: R5, batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 0.213, batteryCount: 2,
    systemVoltage: VOLTS, sectorPreset: PRESET, ...(enclosed ? { enclosed: true } : {}) });
  const [result, best, st] = await spatial(body);
  if (!result || !best) return [null, st];
  return [bridgeCandidateToScene(best, R5, CABINET_BATTERY_MM, 8, result.roomAnalysis, CABINET_600x800), st];
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_M;
const show = (b: FloorTintBand): string => [b.x, b.z, b.width, b.depth].map((n) => n.toFixed(3)).join(", ");
const same = (a: FloorTintBand, b: FloorTintBand): boolean => near(a.x, b.x) && near(a.z, b.z) && near(a.width, b.width) && near(a.depth, b.depth);

/** The oracle: the issued drawing's CLEARANCE hatch regions (mm, corner origin) in the scene frame (m, centre origin).
 *  The issued hatches are drawn north-up (EBATT-BUGFIX-2373: south wall at y = 0), so a region maps back with
 *  z = W/2 − y; with that the hatches match the 3D floor tint as ADR-035 D1 requires. */
function hatchBands(scene: SceneData): FloorTintBand[] {
  const [hl, hw] = [scene.room.length / 2, scene.room.width / 2];
  return projectRoomPlan(sceneToRoomPlan(scene, VOLTS)).view.hatches
    .filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance)
    .map(({ region: r }) => ({ x: (r.x + r.w / 2) / MM_PER_M - hl, z: hw - (r.y + r.h / 2) / MM_PER_M, width: r.w / MM_PER_M, depth: r.h / MM_PER_M }));
}

/** Band i's rear edge against unit i's front plane, and its depth along the facing (a quarter turn faces +x). */
function frontChecks(scene: SceneData, bands: FloorTintBand[]): Check[] {
  return bands.map((b, i): Check => {
    const u = scene.cabinets[i];
    const fp = footprintOf(u);
    const turned = Math.abs(Math.sin(u.rotation)) > 0.5;
    const [rear, plane, depth] = turned
      ? [b.x - b.width / 2, u.position.x + fp.width / 2, b.width]
      : [b.z - b.depth / 2, u.position.z + fp.depth / 2, b.depth];
    return [`${u.rackId}: band depth ${WORKING_SPACE_M} m and rear edge = front plane (±1 mm)`,
      near(depth, WORKING_SPACE_M) && near(rear, plane), `depth ${depth.toFixed(3)}, rear ${rear.toFixed(3)}, front ${plane.toFixed(3)}`];
  });
}

async function legA(): Promise<Check[]> {
  const [scene, st] = await cabinetScene(true);
  if (!scene) return [st];
  sceneA = scene;
  const n = scene.cabinets.length;
  const checks: Check[] = [st, ["every unit carries enclosed (ENCLCLEAR/EBATT-632 not live otherwise)",
    n > 0 && scene.cabinets.every((u) => u.enclosed === true), `${scene.cabinets.filter((u) => u.enclosed === true).length} of ${n} flagged`]];
  const t = floorTint(scene, VOLTS);
  checks.push(["floorTint drops the uniform inset", t.inset === false, `inset ${t.inset}`]);
  checks.push(["one band per unit", t.bands.length === n, `${t.bands.length} bands, ${n} units`]);
  const regions = hatchBands(scene);
  const idx = t.bands.map((b) => regions.findIndex((r) => same(b, r)));
  checks.push(["every band = one projectRoomPlan CLEARANCE hatch region, one-to-one (±1 mm)",
    idx.length > 0 && !idx.includes(-1) && new Set(idx).size === idx.length && regions.length === t.bands.length,
    `bands [${t.bands.map(show).join(" | ")}], hatches [${regions.map(show).join(" | ")}]`]);
  return [...checks, ...frontChecks(scene, t.bands)];
}

async function legB(): Promise<Check[]> {
  const [scene, st] = await cabinetScene(false);
  if (!scene) return [st];
  const t = floorTint(scene, VOLTS);
  return [st,
    ["no unit carries enclosed", scene.cabinets.every((u) => u.enclosed === undefined), `${scene.cabinets.length} units`],
    ["floorTint is today's tint { inset: true, bands: [] }", t.inset === true && t.bands.length === 0, `inset ${t.inset}, ${t.bands.length} bands`]];
}

async function legC(): Promise<Check[]> {
  const scene = sceneA;
  if (!scene || scene.cabinets.length === 0) return [["RA-1629a produced a scene", false, "RA-1629a produced no scene"]];
  // Drop the flag by destructuring (_e is unused by design).
  const { enclosed: _e, ...u0 } = scene.cabinets[0];
  const mixed: SceneData = { ...scene, cabinets: [u0 as SceneData["cabinets"][number], ...scene.cabinets.slice(1)] };
  const n = scene.cabinets.length;
  const t = floorTint(mixed, VOLTS);
  return [["unit 0 unflagged: the inset is kept", t.inset === true, `inset ${t.inset}`],
    ["n − 1 bands", t.bands.length === n - 1, `${t.bands.length} bands, ${n} units`]];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1629 §8.A floor-tint probe against ${BASE_URL}`);
  await leg("RA-1629a", "an all-enclosed layout tints each unit's front working space, the region the drawing hatches", legA);
  await leg("RA-1629b", "an undeclared layout keeps today's uniform inset and no band", legB);
  await leg("RA-1629c", "a mixed layout keeps the inset and bands only the enclosed units", legC);
  console.log(failures > 0 ? `${failures} leg(s) failed` : "all EBATT-BUGFIX-1629 legs passed");
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1629 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
