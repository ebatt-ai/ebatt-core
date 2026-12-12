/**
 * EBATT-623 §8.A Runtime Acceptance: one request places the equipment cabinet and its separate battery
 * enclosures. Runs against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml): the live POST /api/v1/spatial/optimize dispatches `enclosures` to the composer
 * ahead of the EBATT-614 `firstUnit` branch, meters it once, numbers the units server-side, keeps the
 * enclosures out of the cabinet's keep-out zone, and leaves obstacle-free bodies byte-identical. No vitest, no mocks.
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no retry, no Cookie except RA-623a's replay).
 * R = 8 × 6 × 3 at 48 V; ENCL = 3 enclosures of 0.8 × 0.6 × 2.0.
 *   RA-623a  floor-24u-600 + ENCL, no cookie → 200, X-Anon-Quota-Remaining = limit − 1; then wall-12u-600 + ENCL
 *            replaying the minted ebatt_anon_sid → 200, limit − 2. One `spatial` use per enclosures request (D4).
 *   RA-623b  floor-24u-600 + ENCL → 200: the cabinet equals the in-process solo optimizeLayout best (±1 mm) and is
 *            (0.914, 0.914); every candidate shares it (D1); rack-1..n / rackIndex 0..n−1 (D2); no enclosure hits
 *            equipmentKeepOut (D3); every enclosureFootprint is the cabinet's turn (DP2); rackCount = requestedCount
 *            = 4; the result JSON equals in-process optimizeEnclosureLayout.
 *   RA-623c  wall-12u-600 + ENCL → 200: the cabinet equals in-process optimizeWallMountLayout (±1 mm) and is
 *            rear-flush; numbering, keep-out (front "north"/"east" by turn) and single orientation as RA-623b;
 *            rackCount 4.
 *   RA-623d  floor-24u-600, no enclosures → 200: the result JSON equals in-process optimizeLayout; no candidate
 *            carries enclosureFootprint.
 *   RA-623e  10 × 8 × 3, 0.6 × 0.4 × 0.5, 10 units, 125 V, one 0.3 × 0.3 obstacle at (1, 1) → 200: the result JSON
 *            equals in-process optimizeLayout; no slot hits the obstacle by > 1 mm; best.rackCount 10 (DP4).
 *   RA-623f  ENCL with batteryCount 2, then ENCL with count 0 → both 400 validation_error; the first on batteryCount.
 *
 * Writes: seven anon_calc_quota rows per run (all `spatial`; RA-623a reuses one anon id for two calls). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-623-enclsrv
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import type { EquipmentRackProfile } from "../src/lib/calculations/shared/ru-slotting-types";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { optimizationInputSchema } from "../src/lib/spatial/schemas";
import { optimizeLayout } from "../src/lib/spatial/layout-optimizer";
import { isTurned, optimizeWallMountLayout } from "../src/lib/spatial/wall-mount-layout";
import { optimizeEnclosureLayout } from "../src/lib/spatial/enclosure-layout";
import { equipmentKeepOut } from "../src/lib/spatial/keep-out";
import { slotHitsObstacle } from "../src/lib/spatial/obstacle-placement";
import type { WallUnitFront } from "../src/lib/spatial/wall-mount-rules";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const R = { length: 8, width: 6, height: 3 } as const;
const VOLTS = 48;
const TOL_M = 0.001;
/** The 48 V floor wall offset: the IEEE 484 914 mm working space (S3 test 1). */
const FLOOR_OFFSET_M = 0.914;
const ENCL = { footprint: { width: 0.8, depth: 0.6, height: 2.0 }, count: 3 } as const;
/** The cabinet plus ENCL.count enclosures in 8 × 6 (S3 tests 1–3). */
const EXPECTED_UNITS = 1 + ENCL.count;
const OBSTACLE = { x: 1.0, y: 1.0, width: 0.3, depth: 0.3 } as const;
/** spec §8.A RA-623e: the S1 obstacle body (obstacle-placement.test.ts); rackCount 10 confirmed in-process by S1. */
const OBSTACLE_BODY = {
  room: { length: 10, width: 8, height: 3, obstacles: [OBSTACLE] },
  batteryWidth: 0.6, batteryDepth: 0.4, batteryHeight: 0.5, batteryCount: 10, systemVoltage: 125,
} as const;
/** Mirrors ANON_COOKIE_NAME (src/lib/auth/anon-session.ts:14), as verify-dsc-p2-ru-slotting.ts does. */
const ANON_COOKIE_NAME = "ebatt_anon_sid";

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope {
  success?: boolean;
  result?: LayoutOptimizationResult;
  error?: { type?: string; details?: { issues?: { path: string }[] } };
}
interface Live { status: number; headers: Headers; json: Envelope | null; result: LayoutOptimizationResult | null; detail: string }

let failures = 0;

/** One `PASS  RA-623x — …` / `FAIL  RA-623x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

function profile(id: string): EquipmentRackProfile {
  const p = EQUIPMENT_RACK_PROFILES.find((r) => r.id === id);
  if (!p) throw new Error(`profile ${id} missing from EQUIPMENT_RACK_PROFILES`);
  return p;
}

/** One anonymous POST /api/v1/spatial/optimize: no Origin, no retry, a Cookie only when given. */
async function post(body: unknown, cookie?: string): Promise<Live> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const r = await probeFetch(`${BASE_URL}/api/v1/spatial/optimize`, {
    method: "POST", headers, body: JSON.stringify(body),
  }, { label: "ebatt-623 POST spatial/optimize", retries: 0 });
  let json: Envelope | null = null;
  try {
    json = JSON.parse(r.text) as Envelope;
  } catch {
    json = null; // a non-JSON body is reported through `detail` below
  }
  const result = r.status === 200 && json?.success === true && json.result ? json.result : null;
  return { status: r.status, headers: r.headers, json, result, detail: `status ${r.status}: ${r.text.slice(0, 200)}` };
}

const floorBody = (): ReturnType<typeof equipmentSpatialBody> =>
  equipmentSpatialBody(R, profile("floor-24u-600"), VOLTS, "balanced");
const wallBody = (): ReturnType<typeof equipmentSpatialBody> =>
  equipmentSpatialBody(R, profile("wall-12u-600"), VOLTS, "balanced");

/** The in-process composer result for an `enclosures` body (the route's own call). */
function composerOf(body: unknown): LayoutOptimizationResult {
  const parsed = optimizationInputSchema.parse(body);
  if (!parsed.enclosures) throw new Error("body has no enclosures");
  return optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures });
}

const near = (a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined): boolean =>
  a !== undefined && b !== undefined && Math.abs(a.x - b.x) <= TOL_M && Math.abs(a.y - b.y) <= TOL_M;
const xy = (p: { x: number; y: number } | undefined): string => (p ? `(${p.x}, ${p.y})` : "none");
const numbered = (c: LayoutCandidate): boolean =>
  c.positions.every((p, i) => p.rackId === `rack-${i + 1}` && p.rackIndex === i);

/** Enclosure positions (rackIndex ≥ 1) of `c` inside the keep-out zone recomputed from its own cabinet. */
function keepOutHits(c: LayoutCandidate, front: WallUnitFront | null): BatteryPosition[] {
  const f = c.enclosureFootprint;
  const p0 = c.positions[0];
  const cabinet = { x: p0.x, y: p0.y, width: c.effectiveRackWidth, depth: c.effectiveRackDepth, height: 1 };
  const zone = equipmentKeepOut(cabinet, R, VOLTS, front);
  return f ? c.positions.slice(1).filter((p) => slotHitsObstacle(p, f.width, f.depth, zone)) : c.positions.slice(1);
}

/** D1, D2, D3 and DP2 on every candidate of a live `enclosures` result; `wall` derives the front by turn. */
function enclosureChecks(result: LayoutOptimizationResult, cabinetWidth: number, wall: boolean): Check[] {
  const best = result.bestCandidate;
  if (!best) return [["a best candidate", false, `${result.candidates.length} candidates`]];
  const turned = isTurned(best, cabinetWidth);
  const front: WallUnitFront | null = wall ? (turned ? "east" : "north") : null;
  const f = ENCL.footprint;
  const want = turned ? { width: f.depth, depth: f.width, height: f.height } : { ...f };
  const p0 = JSON.stringify(best.positions[0]);
  const hits = result.candidates.flatMap((c) => keepOutHits(c, front).map((p) => `${c.id}:${p.rackId}@${xy(p)}`));
  const feet = result.candidates.map((c) => JSON.stringify(c.enclosureFootprint));
  return [
    ["≥ 1 candidate", result.candidates.length >= 1, `${result.candidates.length} candidates, turned ${turned}`],
    ["every candidate's positions[0] is the same cabinet (D1)",
      result.candidates.every((c) => JSON.stringify(c.positions[0]) === p0), p0],
    ["every candidate numbered rack-1..n, rackIndex 0..n−1 (D2)", result.candidates.every(numbered),
      JSON.stringify(best.positions.map((p) => [p.rackId, p.rackIndex]))],
    [`no enclosure inside the cabinet's keep-out (D3, front ${front ?? "floor rule"})`, hits.length === 0, hits.join(" ")],
    ["every enclosureFootprint is the cabinet's turn (DP2, single orientation)",
      feet.every((s) => s === JSON.stringify(want)), `want ${JSON.stringify(want)}, got ${[...new Set(feet)].join(" ")}`],
    [`best.rackCount === ${EXPECTED_UNITS}`, best.rackCount === EXPECTED_UNITS, `rackCount ${best.rackCount}`],
  ];
}

async function legA(): Promise<Check[]> {
  const first = await post({ ...floorBody(), enclosures: ENCL });
  const limit = Number(first.headers.get("x-anon-quota-limit"));
  const rem1 = first.headers.get("x-anon-quota-remaining");
  const minted = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(first.headers.get("set-cookie") ?? "")?.[1];
  const checks: Check[] = [
    ["call 1 (floor + ENCL, no cookie): 200", first.result !== null, first.detail],
    ["X-Anon-Quota-Limit is a positive integer", Number.isInteger(limit) && limit > 0,
      String(first.headers.get("x-anon-quota-limit"))],
    ["call 1: X-Anon-Quota-Remaining = limit − 1", rem1 === String(limit - 1), `remaining ${rem1}, limit ${limit}`],
    [`call 1 minted ${ANON_COOKIE_NAME}`, minted !== undefined, String(first.headers.get("set-cookie")).slice(0, 80)],
  ];
  if (!minted) return checks;
  const second = await post({ ...wallBody(), enclosures: ENCL }, `${ANON_COOKIE_NAME}=${minted}`);
  const rem2 = second.headers.get("x-anon-quota-remaining");
  return [
    ...checks,
    ["call 2 (wall + ENCL, replayed cookie): 200", second.result !== null, second.detail],
    ["call 2: X-Anon-Quota-Remaining = limit − 2", rem2 === String(limit - 2), `remaining ${rem2}, limit ${limit}`],
  ];
}

async function legB(): Promise<Check[]> {
  const base = floorBody();
  const body = { ...base, enclosures: ENCL };
  const live = await post(body);
  if (!live.result?.bestCandidate) return [["POST 200 with a best candidate", false, live.detail]];
  const best = live.result.bestCandidate;
  const solo = optimizeLayout(optimizationInputSchema.parse(base)).bestCandidate?.positions[0];
  const local = JSON.stringify(composerOf(body));
  return [
    ["POST 200 with a best candidate", true, live.detail.slice(0, 10)],
    ["cabinet equals the in-process solo optimizeLayout best (±1 mm)", near(best.positions[0], solo),
      `live ${xy(best.positions[0])}, in-process ${xy(solo)}`],
    [`cabinet at (${FLOOR_OFFSET_M}, ${FLOOR_OFFSET_M})`, near(best.positions[0], { x: FLOOR_OFFSET_M, y: FLOOR_OFFSET_M }),
      xy(best.positions[0])],
    ...enclosureChecks(live.result, base.batteryWidth, false),
    [`best.requestedCount === ${EXPECTED_UNITS}`, best.requestedCount === EXPECTED_UNITS, `requestedCount ${best.requestedCount}`],
    ["result JSON equals in-process optimizeEnclosureLayout", JSON.stringify(live.result) === local,
      `live ${JSON.stringify(live.result).length} chars, in-process ${local.length} chars`],
  ];
}

async function legC(): Promise<Check[]> {
  const base = wallBody();
  const live = await post({ ...base, enclosures: ENCL });
  if (!live.result?.bestCandidate) return [["POST 200 with a best candidate", false, live.detail]];
  const best = live.result.bestCandidate;
  const solo = optimizeWallMountLayout(optimizationInputSchema.parse(base)).bestCandidate?.positions[0];
  const p0 = best.positions[0];
  const rearGap = isTurned(best, base.batteryWidth) ? p0.x : p0.y;
  return [
    ["body carries firstUnit wall", base.firstUnit?.mount === "wall", JSON.stringify(base.firstUnit)],
    ["cabinet equals the in-process optimizeWallMountLayout best (±1 mm)", near(p0, solo), `live ${xy(p0)}, in-process ${xy(solo)}`],
    ["cabinet rear-flush (y ≤ 1 mm unturned, x ≤ 1 mm turned)", rearGap <= TOL_M,
      `${xy(p0)}, effectiveRackWidth ${best.effectiveRackWidth}`],
    ...enclosureChecks(live.result, base.batteryWidth, true),
  ];
}

async function legD(): Promise<Check[]> {
  const body = floorBody();
  const live = await post(body);
  if (!live.result) return [["POST 200", false, live.detail]];
  const local = JSON.stringify(optimizeLayout(optimizationInputSchema.parse(body)));
  return [
    ["body has no enclosures key", !("enclosures" in body), Object.keys(body).join(", ")],
    ["result JSON equals in-process optimizeLayout (byte-identical)", JSON.stringify(live.result) === local,
      `live ${JSON.stringify(live.result).length} chars, in-process ${local.length} chars`],
    ["no candidate carries enclosureFootprint", live.result.candidates.every((c) => !("enclosureFootprint" in c))],
  ];
}

async function legE(): Promise<Check[]> {
  const live = await post(OBSTACLE_BODY);
  if (!live.result?.bestCandidate) return [["POST 200 with a best candidate", false, live.detail]];
  const local = JSON.stringify(optimizeLayout(optimizationInputSchema.parse(OBSTACLE_BODY)));
  const hits = live.result.candidates.flatMap((c) => c.positions
    .filter((p) => slotHitsObstacle(p, c.effectiveRackWidth, c.effectiveRackDepth, OBSTACLE))
    .map((p) => `${c.id}:${p.rackId}@${xy(p)}`));
  const count = live.result.bestCandidate.rackCount;
  return [
    ["result JSON equals in-process optimizeLayout", JSON.stringify(live.result) === local,
      `live ${JSON.stringify(live.result).length} chars, in-process ${local.length} chars`],
    ["no slot of any candidate hits the obstacle by > 1 mm", hits.length === 0, hits.join(" ")],
    [`best.rackCount === ${OBSTACLE_BODY.batteryCount}`, count === OBSTACLE_BODY.batteryCount, `rackCount ${count}`],
  ];
}

async function legF(): Promise<Check[]> {
  const two = await post({ ...floorBody(), batteryCount: 2, enclosures: ENCL });
  const zero = await post({ ...floorBody(), enclosures: { ...ENCL, count: 0 } });
  const paths = (two.json?.error?.details?.issues ?? []).map((i) => i.path);
  return [
    ["batteryCount 2 + ENCL: 400 validation_error", two.status === 400 && two.json?.error?.type === "validation_error", two.detail],
    ["batteryCount 2 + ENCL: issue path batteryCount", paths.includes("batteryCount"), JSON.stringify(paths)],
    ["enclosures.count 0: 400 validation_error", zero.status === 400 && zero.json?.error?.type === "validation_error", zero.detail],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-623 §8.A enclosure placement probe against ${BASE_URL}`);
  await leg("RA-623a", "an enclosures request spends exactly one anonymous spatial use (floor, then wall on the same id)", legA);
  await leg("RA-623b", "a floor cabinet stays at its solo best and three enclosures are placed around its keep-out", legB);
  await leg("RA-623c", "a wall cabinet stays rear-flush at its solo best and three enclosures are placed around its keep-out", legC);
  await leg("RA-623d", "a body without enclosures is answered byte-identically by the battery engine", legD);
  await leg("RA-623e", "a body with a room obstacle gets slots that avoid it", legE);
  await leg("RA-623f", "an invalid enclosures body is rejected 400 validation_error", legF);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-623 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-623 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
