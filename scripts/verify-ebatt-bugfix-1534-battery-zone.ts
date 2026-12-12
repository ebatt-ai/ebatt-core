/**
 * EBATT-BUGFIX-1534 §8.A Runtime Acceptance (#1534): the H2 battery zone is the union of the drawn battery-holding
 * units' footprints in the calculator frame (corner origin, north y = W, EBATT-779), on a REAL Workers preview (opennextjs-cloudflare preview + the
 * local D1 migrated by e2e-runtime-acceptance.yml). Each leg sends the cabinet-mode client's own request body to the
 * live spatial route and bridges the live result with the production bridge (the RA-619a body and bridge).
 *
 * Legs (browser-free; every POST anonymous: no Origin, no Cookie, no retry):
 *   RA-1534a — undeclared body: batteryZoneFromScene = the union of the battery-holding validated slots mirrored in
 *              y (y2D = W − y_opt − d, ±1 mm); deriveBatteryZoneBounds(best.positions) reads (x, y) as the optimizer's
 *              minimum corner; the route accepts the zone.
 *   RA-1534b — `enclosed: true`: every unit is flagged and one sits back-to-wall (corner y ≤ 0.11), else FAIL
 *              (ENCLCLEAR/EBATT-632 not live); the zone's far edge ≤ W and = W − min p.y; the route accepts the zone.
 *   RA-1534c — no network: one applyOverridesToScene drag on RA-1534a's scene moves the zone to the dragged footprint,
 *              in the calculator frame.
 *
 * Does not POST /api/v1/h2-zones/calculate (auth-gated, route.ts:56-62); validates in-process with the route's own
 * h2VisualizationInputSchema and its two room-bound checks (D4).
 *
 * Writes: two anonymous `spatial` rows in `anon_calc_quota` per run (RA-1534a, RA-1534b), each under a fresh anon id.
 * Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1534-battery-zone
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { applyOverridesToScene, footprintOf } from "../src/lib/3d/placement-overrides";
import { batteryZoneFromScene, holdsBatteries } from "../src/lib/3d/scene-battery-zone";
import { deriveBatteryZoneBounds } from "../src/lib/project-context/calculator-hydrate";
import { h2VisualizationInputSchema } from "../src/lib/h2-visualization/schemas";
import type { BatteryZone } from "../src/lib/h2-visualization/types";
import type { CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VOLTS = 48;
const PRESET = "balanced"; // INITIAL_FORM.sectorPreset (DesignFormPanel.tsx), not imported: a React module
const TOL_M = 0.001;
/** EBATT-632 back-to-wall: the enclosed rear sits 0.10 m off y = 0 (ADR-043); 0.11 allows 1 cm of slack. */
const BACK_TO_WALL_MAX_Y = 0.11;
/** The old centre reading's half of the 0.6 m fallback square (informational line only). */
const OLD_HALF_FALLBACK_M = 0.3;
const R5 = { length: 5, width: 4, height: 3 };
/** The cabinet-mode 600 × 800 cabinet, as cabinetRowToTemplate would build it (RA-619a). */
const CABINET_600x800: CabinetTemplate = { name: "ebatt-1534 600 × 800 cabinet", type: "floor_standing", width: 600, height: 2000, depth: 800, wall_thickness: 2 };
const CABINET_BATTERY_MM = { width: 137, height: 213, depth: 228 };

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string } }
type Box = [x0: number, y0: number, x1: number, y1: number];

let failures = 0;
/** RA-1534a's scene and zone, reused by RA-1534c (no network). */
let sceneA: SceneData | null = null;
let zoneA: BatteryZone | null = null;

/** One `PASS  RA-1534x — …` / `FAIL  RA-1534x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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
  }, { label: "ebatt-1534 POST /api/v1/spatial/optimize", retries: 0 });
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

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_M;
const show = (v: readonly number[]): string => v.map((n) => n.toFixed(3)).join(", ");
const edges = (z: BatteryZone): Box => [z.x, z.y, z.x + z.width, z.y + z.depth];
const nearBox = (a: Box, b: Box): boolean => a.every((v, i) => near(v, b[i]));
const union = (boxes: Box[]): Box => [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
/** Optimizer corner box → calculator-frame box (y mirrored: y2D = W − y_opt − d). */
const toCalc = (b: Box, room: { width: number }): Box => [b[0], room.width - b[3], b[2], room.width - b[1]];

/** The route's in-process acceptance: its schema (schemas.ts) plus its two room-bound checks (route.ts:92-102). */
function routeAccepts(zone: BatteryZone, room: typeof R5): Check {
  const parsed = h2VisualizationInputSchema.safeParse({ room, batteryZone: zone,
    ventilationPorts: [{ id: "p1", wall: "north", offset: 1, type: "outlet" }], hydrogenProductionRate: 0.01, airChangesPerHour: 1 });
  const inRoom = zone.x + zone.width <= room.length && zone.y + zone.depth <= room.width;
  return ["h2-zones schema + room-bound checks accept the zone", parsed.success && inRoom,
    `schema ${parsed.success ? "ok" : "rejected"}, far edges (${show([zone.x + zone.width, zone.y + zone.depth])}) in ${room.length} × ${room.width}`];
}

/** The cabinet-mode body (RA-619a) without / with the EBATT-632 `enclosed` flag, bridged as the client bridges it. */
async function cabinetScene(enclosed: boolean): Promise<[SceneData | null, LayoutCandidate | null, Check]> {
  const body = buildOptimizeBody({ room: R5, batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 0.213, batteryCount: 2,
    systemVoltage: VOLTS, sectorPreset: PRESET, ...(enclosed ? { enclosed: true } : {}) });
  const [result, best, st] = await spatial(body);
  if (!result || !best) return [null, null, st];
  return [bridgeCandidateToScene(best, R5, CABINET_BATTERY_MM, 8, result.roomAnalysis, CABINET_600x800), best, st];
}

async function legA(): Promise<Check[]> {
  const [scene, best, st] = await cabinetScene(false);
  if (!scene || !best) return [st];
  const holders = new Set(scene.cabinets.filter((u) => holdsBatteries(u, scene)).map((u) => u.rackId));
  const slots = best.positions.filter((p) => holders.has(p.rackId));
  const zone = batteryZoneFromScene(scene);
  sceneA = scene;
  zoneA = zone;
  const checks: Check[] = [st, ["≥ 1 battery-holding validated slot", slots.length > 0, `${slots.length} of ${best.positions.length}`],
    ["batteryZoneFromScene is non-null", zone !== null]];
  if (!zone || slots.length === 0) return checks;
  const expected = toCalc(union(slots.map((p): Box => [p.x, p.y, p.x + best.effectiveRackWidth, p.y + best.effectiveRackDepth])), R5);
  checks.push(["zone = union of the battery-holding validated slots (±1 mm)", nearBox(edges(zone), expected),
    `zone [${show(edges(zone))}], slots [${show(expected)}]`]);
  const minX = Math.min(...best.positions.map((p) => p.x));
  const minY = Math.min(...best.positions.map((p) => p.y));
  const d = deriveBatteryZoneBounds([...best.positions]);
  checks.push(["deriveBatteryZoneBounds(best.positions) origin = minimum corner (±1 mm)",
    d !== null && near(d.x, minX) && near(d.y, minY), `derived (${show([d?.x ?? NaN, d?.y ?? NaN])}), corner (${show([minX, minY])})`]);
  checks.push(routeAccepts(zone, R5));
  return checks;
}

async function legB(): Promise<Check[]> {
  const [scene, best, st] = await cabinetScene(true);
  if (!scene || !best) return [st];
  const minPy = Math.min(...best.positions.map((p) => p.y));
  const checks: Check[] = [st,
    ["every unit carries enclosed (ENCLCLEAR/EBATT-632 not live otherwise)", scene.cabinets.length > 0 && scene.cabinets.every((u) => u.enclosed === true),
      `${scene.cabinets.filter((u) => u.enclosed === true).length} of ${scene.cabinets.length} flagged`],
    [`≥ 1 unit back-to-wall, corner y ≤ ${BACK_TO_WALL_MAX_Y} (ENCLCLEAR/EBATT-632 not live otherwise)`,
      best.positions.some((p) => p.y <= BACK_TO_WALL_MAX_Y), `min p.y ${minPy.toFixed(3)}`]];
  const zone = batteryZoneFromScene(scene);
  if (!zone) return [...checks, ["batteryZoneFromScene is non-null", false]];
  // Back-to-wall at optimizer y ≈ 0.1 is the calculator's far edge, never past the room (EBATT-779).
  checks.push(["zone far edge ≤ room width and = W − min p.y (±1 mm)",
    zone.y + zone.depth <= R5.width && near(zone.y + zone.depth, R5.width - minPy),
    `far edge ${(zone.y + zone.depth).toFixed(3)}, W − min p.y ${(R5.width - minPy).toFixed(3)}`]);
  checks.push(routeAccepts(zone, R5));
  checks.push(["old centre-reading origin (informational)", true, `old centre-reading origin y = ${(minPy - OLD_HALF_FALLBACK_M).toFixed(3)}`]);
  return checks;
}

async function legC(): Promise<Check[]> {
  const scene = sceneA;
  if (!scene || !zoneA) return [["RA-1534a produced a scene and zone", false, "no scene from RA-1534a"]];
  const holders = scene.cabinets.filter((u) => holdsBatteries(u, scene));
  const u = holders.at(-1);
  if (!u) return [["≥ 1 battery-holding unit", false]];
  const fp = footprintOf(u);
  const o = { x: R5.length - fp.width / 2, y: R5.width - fp.depth / 2 };
  const moved = applyOverridesToScene(scene, { [u.rackId]: o }, VOLTS);
  const [hl, hw] = [scene.room.length / 2, scene.room.width / 2];
  const rest = holders.filter((h) => h.rackId !== u.rackId).map((h): Box => {
    const f = footprintOf(h);
    return [h.position.x - f.width / 2 + hl, hw - (h.position.z + f.depth / 2), h.position.x + f.width / 2 + hl, hw - (h.position.z - f.depth / 2)];
  });
  const expected = union([toCalc([o.x - fp.width / 2, o.y - fp.depth / 2, o.x + fp.width / 2, o.y + fp.depth / 2], R5), ...rest]);
  const zone = batteryZoneFromScene(moved);
  if (!zone) return [["batteryZoneFromScene(moved) is non-null", false]];
  return [
    [`${u.rackId} dragged to centre (${show([o.x, o.y])}): zone = dragged footprint ∪ the rest (±1 mm)`, nearBox(edges(zone), expected),
      `zone [${show(edges(zone))}], expected [${show(expected)}]`],
    ["the zone moved from RA-1534a's", !nearBox(edges(zone), edges(zoneA)), `before [${show(edges(zoneA))}]`],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1534 §8.A battery-zone probe against ${BASE_URL}`);
  await leg("RA-1534a", "the drawn zone is the union of the battery-holding validated slots and the route accepts it", legA);
  await leg("RA-1534b", "a back-to-wall enclosed layout derives a non-negative zone origin the route accepts", legB);
  await leg("RA-1534c", "a drag applied to the drawn scene moves the zone to the dragged footprint", legC);
  console.log(failures > 0 ? `${failures} leg(s) failed` : "all EBATT-BUGFIX-1534 legs passed");
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1534 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
