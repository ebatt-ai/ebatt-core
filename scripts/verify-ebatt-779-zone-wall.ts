/**
 * EBATT-779 §8.A Runtime Acceptance — the hydrogen zone map puts the battery on the wall it stands on.
 *
 * batteryZoneFromScene used to map scene z to calculator y as `z + W/2`, so a battery drawn on the wall that
 * carries the Studio's north vents (`wallPortToWorld` north: z = −W/2) was computed against the south wall
 * (y ≈ 0). It now maps `y = W/2 − z`, the frame vent-port-geometry.ts, zone-calculator.ts and H2ZoneOverlay.tsx
 * share (src/lib/3d/scene-battery-zone.ts).
 *
 * Legs (browser-free, against a REAL Workers preview; no model call):
 *   RA-779a  anonymous POST /api/v1/spatial/optimize with the RA-1534b body (5 × 4 × 3 m room, 600 × 800
 *            cabinet, 2 batteries, 48 V, balanced, enclosed) → 200; bridged with the production bridge, one
 *            battery-holding unit is back-to-wall on the north-vent wall (z − d/2 within 0.11 m of −2). The zone
 *            of that one unit lies on the calculator's north edge: W − far edge ≤ 0.2, far edge ≤ W, y ≥ 0.2.
 *   RA-779b  cookie-authed POST /api/v1/h2-zones/calculate (FIXTURE session, no Origin) with the Safety panel's
 *            body shape, RA-779a's zone and one east outlet at offset W/2 (its sink field is symmetric in y)
 *            → 200, success, rows·cols cells; the cell under the unit's drawn centre is strictly hotter than its
 *            mirror cell (rows − 1 − r, same col). FAIL ("no zone from RA-779a") when RA-779a stored no zone.
 *
 * FAIL details carry HTTP status, counts and coordinates only, never a response body.
 *
 * Writes per run: one anonymous `spatial` row in `anon_calc_quota` (RA-779a, a fresh anon id). Nothing else. Reads
 * the design-studio FIXTURE session that shared leg 0250 seeds; the leg file does not re-run the seed (see it).
 *
 *   npx tsx scripts/seed-design-studio-e2e.ts   # standalone only, on a D1 without other legs' FIXTURE rows
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-779-zone-wall
 * Exit 0 = every leg passed; exit 1 = a leg failed or none was recorded (probe-kit `finish()`).
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { footprintOf } from "../src/lib/3d/placement-overrides";
import { batteryZoneFromScene, holdsBatteries } from "../src/lib/3d/scene-battery-zone";
import { wallPortToWorld } from "../src/lib/3d/vent-port-geometry";
import type { BatteryZone, ConcentrationCell, H2VisualizationResult, VentilationPort } from "../src/lib/h2-visualization/types";
import type { CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import type { PositionedUnit, SceneData } from "../src/lib/3d/scene-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const LABEL = "ebatt-779";
const R5 = { length: 5, width: 4, height: 3 };
/** The cabinet-mode 600 × 800 cabinet and battery of RA-619a / RA-1534 (cabinetRowToTemplate's shape). */
const CABINET_600x800: CabinetTemplate = { name: "ebatt-779 600 × 800 cabinet", type: "floor_standing", width: 600, height: 2000, depth: 800, wall_thickness: 2 };
const CABINET_BATTERY_MM = { width: 137, height: 213, depth: 228 };
const BATTERIES_PER_CABINET = 8;
const VOLTS = 48;
const PRESET = "balanced"; // INITIAL_FORM.sectorPreset (DesignFormPanel.tsx), not imported: a React module
/** EBATT-632 back-to-wall: the enclosed rear sits 0.10 m off the wall (ADR-043); 0.11 allows 1 cm of slack. */
const BACK_TO_WALL_TOL_M = 0.11;
/** The zone's far edge may sit at most this far inside the north wall (the 0.10 m rear gap plus slack). */
const FAR_EDGE_MAX_GAP_M = 0.2;
/** Pre-fix the zone started at y ≈ 0.1 (the south wall); after the fix it starts well inside the room. */
const ZONE_MIN_Y_M = 0.2;
const H2_RATE = 0.5;
const ACH = 1;
const EAST_PORT: VentilationPort = { id: "p1", wall: "east", offset: R5.width / 2, type: "outlet" };

interface Envelope<T> { success?: boolean; result?: T }
/** A leg's outcome: whether its assertion held, and the detail printed on its marker line either way. */
type Verdict = [ok: boolean, detail: string];

const probe = createProbe("EBATT-779");
/** RA-779a's back-to-wall unit and its one-unit zone, read by RA-779b. */
let unitA: PositionedUnit | null = null;
let zoneA: BatteryZone | null = null;

async function post<T>(leg: string, path: string, body: unknown, cookie?: string): Promise<{ status: number; env: Envelope<T> | null }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) };
  const res = await probeFetch(`${BASE_URL}${path}`, { method: "POST", headers, body: JSON.stringify(body) },
    { retries: 0, label: `${LABEL} ${leg} POST ${path}` });
  try {
    return { status: res.status, env: JSON.parse(res.text) as Envelope<T> };
  } catch {
    return { status: res.status, env: null };
  }
}

const show = (v: readonly number[]): string => v.map((n) => n.toFixed(3)).join(", ");
/** A unit's drawn z edges, for a FAIL detail that tells "optimizer moved" from "probe wrong". */
const zEdges = (u: PositionedUnit): string => {
  const d = footprintOf(u).depth;
  return `(${show([u.position.z - d / 2, u.position.z + d / 2])})`;
};

async function legA(): Promise<Verdict> {
  const body = buildOptimizeBody({ room: R5, batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 0.213, batteryCount: 2,
    systemVoltage: VOLTS, sectorPreset: PRESET, enclosed: true });
  const { status, env } = await post<LayoutOptimizationResult>("779a", "/api/v1/spatial/optimize", body);
  const result = status === 200 && env?.success === true && env.result ? env.result : null;
  const best = result ? result.bestCandidate ?? result.candidates[0] ?? null : null;
  if (!result || !best) return [false, `spatial/optimize → ${status}, ${result?.candidates.length ?? 0} candidates`];
  const scene: SceneData = bridgeCandidateToScene(best, R5, CABINET_BATTERY_MM, BATTERIES_PER_CABINET, result.roomAnalysis, CABINET_600x800);
  const northZ = wallPortToWorld({ id: "n", wall: "north", offset: R5.length / 2, type: "outlet" }, R5).z;
  const holders = scene.cabinets.filter((u) => holdsBatteries(u, scene));
  const unit = holders.find((u) => Math.abs(u.position.z - footprintOf(u).depth / 2 - northZ) <= BACK_TO_WALL_TOL_M);
  if (!unit) {
    return [false, `no battery unit back-to-wall at z ${northZ} (±${BACK_TO_WALL_TOL_M}); ${holders.length} of ${scene.cabinets.length} hold batteries, z edges ${holders.map(zEdges).join(" ")}`];
  }
  const zone = batteryZoneFromScene({ ...scene, cabinets: [unit] });
  if (!zone) return [false, `batteryZoneFromScene returned null for ${unit.rackId}`];
  const far = zone.y + zone.depth;
  const edges = `zone y ${show([zone.y, far])}, unit ${unit.rackId} z edges ${zEdges(unit)}`;
  if (R5.width - far > FAR_EDGE_MAX_GAP_M) return [false, `far edge ${far.toFixed(3)} more than ${FAR_EDGE_MAX_GAP_M} m inside the north wall; ${edges}`];
  if (far > R5.width) return [false, `far edge ${far.toFixed(3)} past the room width ${R5.width}; ${edges}`];
  if (zone.y < ZONE_MIN_Y_M) return [false, `zone.y ${zone.y} < ${ZONE_MIN_Y_M} (south wall); ${edges}`];
  unitA = unit;
  zoneA = zone;
  return [true, edges];
}

const cellIndex = (v: number, extent: number, n: number): number => Math.min(Math.max(Math.floor(v / (extent / n)), 0), n - 1);

async function legB(): Promise<Verdict> {
  const [unit, zone] = [unitA, zoneA];
  if (!unit || !zone) return [false, "no zone from RA-779a"];
  const body = { room: R5, batteryZone: zone, ventilationPorts: [EAST_PORT], hydrogenProductionRate: H2_RATE, airChangesPerHour: ACH };
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
  const { status, env } = await post<H2VisualizationResult>("779b", "/api/v1/h2-zones/calculate", body, cookie);
  const grid = env?.result?.grid;
  if (status !== 200 || env?.success !== true || !grid || !Array.isArray(grid.cells)) {
    return [false, `h2-zones/calculate → ${status}, success ${String(env?.success)}, grid ${typeof grid}`];
  }
  const { rows, cols, cells } = grid;
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || cells.length !== rows * cols) {
    return [false, `grid ${String(rows)} × ${String(cols)} with ${cells.length} cells`];
  }
  const c = cellIndex(unit.position.x + R5.length / 2, R5.length, cols);
  const r = cellIndex(R5.width / 2 - unit.position.z, R5.width, rows);
  const mr = rows - 1 - r;
  const hot: ConcentrationCell | undefined = cells[r * cols + c];
  const mirror: ConcentrationCell | undefined = cells[mr * cols + c];
  if (!hot || !mirror || hot.row !== r || hot.col !== c || mirror.row !== mr || mirror.col !== c) {
    return [false, `cell index mismatch: expected (${r}, ${c}) and (${mr}, ${c}), got (${hot?.row}, ${hot?.col}) and (${mirror?.row}, ${mirror?.col})`];
  }
  const detail = `under the unit (${r}, ${c}) ${hot.concentration}%, mirror (${mr}, ${c}) ${mirror.concentration}%, grid ${rows} × ${cols}`;
  return [hot.concentration > mirror.concentration, detail];
}

/** Records one leg with its detail on the marker line; a thrown error is a FAIL of this leg only. */
async function runLeg(id: string, fn: () => Promise<Verdict>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    probe.check(id, ok, detail);
  } catch (err) {
    probe.fail(id, `threw: ${errorText(err)}`);
  }
}

async function main(): Promise<void> {
  console.log(`EBATT-779 §8.A zone-wall probe against ${BASE_URL}`);
  await runLeg("779a", legA);
  await runLeg("779b", legB);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-779 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
