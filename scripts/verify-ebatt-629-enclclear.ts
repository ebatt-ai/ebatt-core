/**
 * EBATT-629 §8.A Runtime Acceptance: enclosed-cabinet clearance (ENCLCLEAR, #1567), against a REAL Workers preview
 * (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml). The live POST
 * /api/v1/spatial/optimize places declared enclosed units back-to-wall under the front-working-space rule, keeps both
 * composers' rack-1 on its own rule, meters once, rejects a malformed declaration, and answers undeclared bodies
 * byte-identically. No mocks. The absent-path legs pin the undeclared literal bodies G1–G6, not "cabinet mode": no
 * body is built with equipmentSpatialBody or buildOptimizeBody, so client changes cannot alter them.
 *
 * Legs (browser-free; every POST anonymous: no Origin, no retry, no Cookie except RA-629a's replay). R8 = 8 × 6 × 3
 * at 48 V, "balanced"; C600 = EBATT-624 CUSTOM_600 (0.6 × 0.6 × 1.2), count 3. Leg table: SPEC.md §8.A.
 *   RA-629a  G3 + DECL then G1 + DECL on the minted ebatt_anon_sid: 200, 200; remaining limit − 1, then limit − 2.
 *   RA-629b  G1 + DECL: one abutting row at y = 0.1, front clear, isValid, no open-rack type; equals in-process.
 *   RA-629c  G2 + DECL: rack-1 rear-flush on the wall rule; units 1..2 at the rear gap, front clear; equals in-process.
 *   RA-629d  G3 + DECL vs G3: same rack-1 on today's rule; enclosures on the grid, out of the keep-out, nearer.
 *   RA-629e  G1–G6 undeclared: sha256(JSON.stringify(result)) equals the pre-change golden and in-process.
 *   RA-629f  G1 + { kind: "open" } / {} / { kind: "enclosed", extra: 1 }: 400 validation_error on batteryUnits.
 *   RA-629g  3 × 1.2 × 3, count 2: declared ⇒ working_space only ("front working space"); undeclared ⇒ maintenance.
 * Writes: one anon_calc_quota row per fresh anon id (about 16 per run, all `spatial`; RA-629a reuses one id).
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-629-enclclear
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { createHash } from "node:crypto";
import { probeFetch } from "./lib/probe-fetch";
import { optimizationInputSchema, type BatteryPlacement, type OptimizationInput } from "../src/lib/spatial/schemas";
import { optimizeLayout } from "../src/lib/spatial/layout-optimizer";
import { isTurned, optimizeWallMountLayout } from "../src/lib/spatial/wall-mount-layout";
import { optimizeEnclosureLayout } from "../src/lib/spatial/enclosure-layout";
import { ENCLOSED_REAR_GAP_M, NEC_110_26_A2_MIN_WIDTH_M, frontBand, frontClearDepthM } from "../src/lib/spatial/enclosed-rules";
import { validateWithWallUnit, wallUnitWorkingSpaceM, type WallUnit, type WallUnitFront } from "../src/lib/spatial/wall-mount-rules";
import { equipmentKeepOut } from "../src/lib/spatial/keep-out";
import { slotHitsObstacle } from "../src/lib/spatial/obstacle-placement";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TOL_M = 0.001;
const VOLTS = 48;
const R8 = { length: 8, width: 6, height: 3 };
const BAL = { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 }; // sector-presets.ts "balanced"
const C600 = { width: 0.6, depth: 0.6, height: 1.2 }; // EBATT-624 CUSTOM_600
const WALL = { batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.7, systemVoltage: VOLTS, weights: BAL };
const CAB = { batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.2, batteryCount: 1, systemVoltage: VOLTS };
const DECL = { kind: "enclosed" } as const;
const G1 = { room: R8, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 1.2, batteryCount: 6, systemVoltage: VOLTS,
  weights: BAL };
const G2 = { room: R8, ...WALL, batteryCount: 3, firstUnit: { mount: "wall" } };
const G3 = { room: R8, ...CAB, weights: BAL, enclosures: { footprint: C600, count: 3 } };
const G4 = { room: R8, ...WALL, batteryCount: 1, firstUnit: { mount: "wall" }, enclosures: { footprint: C600, count: 3 } };
const G5 = { room: R8, batteryWidth: 1.0, batteryDepth: 0.45, batteryHeight: 1.1, batteryCount: 4, systemVoltage: VOLTS,
  unitWeightKg: 420, weights: BAL };
const G6 = { room: R8, ...CAB, weights: BAL, enclosures: { footprint: { width: 1.0, depth: 0.45, height: 1.1 }, count: 2 } };
/** Pre-change hashes, copied from src/__tests__/spatial/obstacle-placement.test.ts "EBATT-629 goldens" (S1). */
const GOLDENS: [name: string, body: object, sha: string][] = [
  ["G1", G1, "86cffcddc707739620cc6f1015ec74f516ed671c8af9770e4bff83cd9b0f34ab"],
  ["G2", G2, "954ada6933c3cc069b5034731cc79a295d06cd4e8a39cb844dcf0c92f9ba75e7"],
  ["G3", G3, "0bb395a67a7fa8e632a189feeb49ca1e73cc4068c2f88ce3bc321e5dfdbb8cb3"],
  ["G4", G4, "13f3fb84b5e297eee26748c00c0a3fbf7dd12605494ba9aa381044b5b35ebed8"],
  ["G5", G5, "d17bbe413af3d110a4869da17a8e19c1c6ffe770a1609b25ad0ae561367885e5"],
  ["G6", G6, "8fd2330633f83d37f810a686a6874495931d5f1da60392db09d4964aab1d4824"],
];
/** Row pitch at 48 V: unit depth + the front working space (S3 test 3: rows 0.1, 1.614, 3.128). */
const PITCH = 0.6 + wallUnitWorkingSpaceM(VOLTS);
/** Mirrors ANON_COOKIE_NAME (src/lib/auth/anon-session.ts:14), as verify-ebatt-623-enclsrv.ts does. */
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const OPEN_RACK = ["maintenance_access", "aisle_width", "side_clearance"];

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope {
  success?: boolean; result?: LayoutOptimizationResult; error?: { type?: string; details?: { issues?: { path: string }[] } };
}
interface Live { status: number; headers: Headers; json: Envelope | null; result: LayoutOptimizationResult | null; detail: string }

let failures = 0;

/** One `PASS  RA-629x — …` / `FAIL  RA-629x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try { checks = await run(); } catch (e: unknown) { checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]]; }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** One anonymous POST /api/v1/spatial/optimize: no Origin, no retry, a Cookie only when given. */
async function post(body: unknown, cookie?: string): Promise<Live> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const r = await probeFetch(`${BASE_URL}/api/v1/spatial/optimize`, {
    method: "POST", headers, body: JSON.stringify(body),
  }, { label: "ebatt-629 POST spatial/optimize", retries: 0 });
  let json: Envelope | null = null;
  try { json = JSON.parse(r.text) as Envelope; } catch { json = null; } // a non-JSON body is reported via `detail`
  const result = r.status === 200 && json?.success === true && json.result ? json.result : null;
  return { status: r.status, headers: r.headers, json, result, detail: `status ${r.status}: ${r.text.slice(0, 200)}` };
}

/** The route's dispatch (route.ts), in-process. */
function engineOf(body: object): LayoutOptimizationResult {
  const b: OptimizationInput = optimizationInputSchema.parse(body);
  const { enclosures } = b;
  return enclosures ? optimizeEnclosureLayout({ ...b, enclosures })
    : b.firstUnit?.mount === "wall" ? optimizeWallMountLayout(b) : optimizeLayout(b);
}

const sha = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const close = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_M;
const onGrid = (v: number, step: number): boolean => close(v, 0.1 + Math.round((v - 0.1) / step) * step);
const xy = (p: { x: number; y: number }): string => `(${p.x}, ${p.y})`;
const same = (live: LayoutOptimizationResult, body: object): Check => {
  const local = JSON.stringify(engineOf(body));
  return ["result JSON equals the in-process engine", JSON.stringify(live) === local,
    `live ${JSON.stringify(live).length} chars, in-process ${local.length} chars`];
};

/** The candidate's placements: rack-1 at the effective rack size, units 1..n at the enclosure footprint if any. */
function placementsOf(c: LayoutCandidate): BatteryPlacement[] {
  return c.positions.map((p, i) => {
    const f = i > 0 && c.enclosureFootprint ? c.enclosureFootprint
      : { width: c.effectiveRackWidth, depth: c.effectiveRackDepth };
    return { x: p.x, y: p.y, width: f.width, depth: f.depth, height: 1, label: p.rackId };
  });
}

/** Units `from`..n of `c`: rear on the outward grid, abutting, front space deep and wide enough, no open-rack type. */
function enclosedChecks(c: LayoutCandidate, from: number, front: WallUnitFront, rows: "row0" | "grid"): Check[] {
  const pl = placementsOf(c);
  const units = pl.map((q, i) => ({ q, i })).filter(({ i }) => i >= from);
  const need = wallUnitWorkingSpaceM(VOLTS);
  const bad = (f: (q: BatteryPlacement, i: number) => boolean): string =>
    units.filter(({ q, i }) => !f(q, i)).map(({ q }) => `${q.label}@${xy(q)}`).join(" ");
  const rear = bad((q) => (rows === "row0" ? close(front === "north" ? q.y : q.x, ENCLOSED_REAR_GAP_M)
    : onGrid(front === "north" ? q.y : q.x, PITCH)));
  const grid = bad((q) => onGrid(front === "north" ? q.x : q.y, 0.6));
  const depth = bad((_, i) => frontClearDepthM(R8, pl, i, front) >= need - TOL_M);
  const width = bad((q) => {
    const b = frontBand(R8, q, front);
    return b.a1 - b.a0 >= Math.max(NEC_110_26_A2_MIN_WIDTH_M, front === "north" ? q.width : q.depth) - TOL_M;
  });
  const open = c.violations.filter((v) => v.placementIndex >= from && OPEN_RACK.includes(v.type));
  return [
    [`${c.id}: units ${from}.. rears at ${rows === "row0" ? "the rear gap 0.1" : "0.1 + r·1.514"} (front ${front})`,
      units.length > 0 && rear === "", rear],
    [`${c.id}: units on the abutting grid 0.1 + i·0.6`, grid === "", grid],
    [`${c.id}: front working space ≥ ${need} m clear`, depth === "", depth],
    [`${c.id}: front band ≥ max(0.762, unit) wide`, width === "", width],
    [`${c.id}: no ${OPEN_RACK.join(" / ")} on units ${from}..`, open.length === 0,
      open.map((v) => `${v.type}@${v.placementIndex}`).join(" ")],
  ];
}

/** Rack-1's violations equal validateWithWallUnit's index-0 entries for the same placements. */
function rack1Check(c: LayoutCandidate, wall: WallUnit | null): Check {
  const want = validateWithWallUnit({ room: { ...R8, doors: [], obstacles: [] }, placements: placementsOf(c),
    systemVoltage: VOLTS }, wall).filter((v) => v.placementIndex === 0);
  const got = c.violations.filter((v) => v.placementIndex === 0);
  return [`${c.id}: rack-1 keeps ${wall ? "the wall" : "today's"} rule`, JSON.stringify(got) === JSON.stringify(want),
    `${got.length} vs ${want.length} violations`];
}

/** Mean enclosure-centre distance to rack-1's centre. */
const meanDist = (c: LayoutCandidate): number => {
  const [k, ...rest] = placementsOf(c);
  return rest.reduce((s, q) => s + Math.hypot(q.x + q.width / 2 - k.x - k.width / 2, q.y + q.depth / 2 - k.y - k.depth / 2),
    0) / rest.length;
};

async function legA(): Promise<Check[]> {
  const first = await post({ ...G3, batteryUnits: DECL });
  const limit = Number(first.headers.get("x-anon-quota-limit"));
  const rem1 = first.headers.get("x-anon-quota-remaining");
  const minted = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(first.headers.get("set-cookie") ?? "")?.[1];
  const checks: Check[] = [
    ["call 1 (G3 + DECL, no cookie): 200", first.result !== null, first.detail],
    ["X-Anon-Quota-Limit is a positive integer", Number.isInteger(limit) && limit > 0, String(limit)],
    ["call 1: X-Anon-Quota-Remaining = limit − 1", rem1 === String(limit - 1), `remaining ${rem1}, limit ${limit}`],
    [`call 1 minted ${ANON_COOKIE_NAME}`, minted !== undefined, String(first.headers.get("set-cookie")).slice(0, 80)],
  ];
  if (!minted) return checks;
  const second = await post({ ...G1, batteryUnits: DECL }, `${ANON_COOKIE_NAME}=${minted}`);
  const rem2 = second.headers.get("x-anon-quota-remaining");
  return [...checks, ["call 2 (G1 + DECL, replayed cookie): 200", second.result !== null, second.detail],
    ["call 2: X-Anon-Quota-Remaining = limit − 2", rem2 === String(limit - 2), `remaining ${rem2}, limit ${limit}`]];
}

async function legB(): Promise<Check[]> {
  const body = { ...G1, batteryUnits: DECL };
  const live = await post(body);
  const best = live.result?.bestCandidate;
  if (!live.result || !best) return [["POST 200 with a best candidate", false, live.detail]];
  const xs = best.positions.map((p) => p.x);
  const types = live.result.candidates.flatMap((c) => c.violations.map((v) => v.type));
  return [
    ["best: one row-0 run abutting from x = 0.1, no gap", xs.every((x, i) => close(x, 0.1 + i * 0.6)), JSON.stringify(xs)],
    ...enclosedChecks(best, 0, "north", "row0"),
    ["best.isValid", best.isValid, `${best.violations.length} violations`],
    ["no candidate carries maintenance_access / aisle_width",
      !types.includes("maintenance_access") && !types.includes("aisle_width"), [...new Set(types)].join(" ")],
    same(live.result, body),
  ];
}

async function legC(): Promise<Check[]> {
  const body = { ...G2, batteryUnits: DECL };
  const live = await post(body);
  const best = live.result?.bestCandidate;
  if (!live.result || !best) return [["POST 200 with a best candidate", false, live.detail]];
  const turned = isTurned(best, G2.batteryWidth);
  const [front, p0]: [WallUnitFront, BatteryPosition] = [turned ? "east" : "north", best.positions[0]];
  return [
    ["rack-1 rear-flush (y ≤ 1 mm unturned, x ≤ 1 mm turned)", (turned ? p0.x : p0.y) <= TOL_M, xy(p0)],
    rack1Check(best, { index: 0, front }),
    ...enclosedChecks(best, 1, front, "row0"),
    same(live.result, body),
  ];
}

async function legD(): Promise<Check[]> {
  const [decl, undecl] = [await post({ ...G3, batteryUnits: DECL }), await post(G3)];
  const [best, ref] = [decl.result?.bestCandidate, undecl.result?.bestCandidate];
  if (!decl.result || !best || !ref) return [["both POSTs 200 with a best candidate", false, `${decl.detail} | ${undecl.detail}`]];
  const keepOut = equipmentKeepOut(placementsOf(best)[0], R8, VOLTS, null);
  const hits = best.positions.slice(1).filter((p) => slotHitsObstacle(p, C600.width, C600.depth, keepOut));
  const types = decl.result.candidates.flatMap((c) => c.violations.filter((v) => v.placementIndex >= 1).map((v) => v.type));
  const [dm, um] = [meanDist(best), meanDist(ref)];
  return [
    ["declared rack-1 equals undeclared rack-1 (D1, rule 3)",
      JSON.stringify(best.positions[0]) === JSON.stringify(ref.positions[0]), xy(best.positions[0])],
    rack1Check(best, null),
    ...enclosedChecks(best, 1, isTurned(best, G3.batteryWidth) ? "east" : "north", "grid"),
    ["no enclosure inside equipmentKeepOut(rack-1, R8, 48, null)", hits.length === 0, hits.map(xy).join(" ")],
    ["no maintenance_access / aisle_width at index ≥ 1 on any candidate",
      !types.includes("maintenance_access") && !types.includes("aisle_width"), [...new Set(types)].join(" ")],
    ["nearer: declared mean enclosure-to-cabinet distance < undeclared", dm < um, `${dm.toFixed(3)} vs ${um.toFixed(3)}`],
    ["declared scores carry wallAdjacency and proximity",
      best.scores.wallAdjacency !== undefined && best.scores.proximity !== undefined, JSON.stringify(best.scores)],
    ["undeclared scores carry neither", !("wallAdjacency" in ref.scores) && !("proximity" in ref.scores),
      JSON.stringify(ref.scores)],
  ];
}

async function legE(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const [name, body, pinned] of GOLDENS) {
    const live = await post(body);
    const got = live.result ? sha(live.result) : live.detail;
    checks.push([`${name}: 200, sha256 equals the pre-change golden`, got === pinned, String(got).slice(0, 64)],
      [`${name}: equals in-process engineOf`, sha(engineOf(body)) === pinned, ""]);
  }
  return checks;
}

async function legF(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const units of [{ kind: "open" }, {}, { kind: "enclosed", extra: 1 }]) {
    const r = await post({ ...G1, batteryUnits: units });
    const paths = (r.json?.error?.details?.issues ?? []).map((i) => i.path);
    checks.push([`batteryUnits ${JSON.stringify(units)}: 400 validation_error on batteryUnits`,
      r.status === 400 && r.json?.error?.type === "validation_error" && paths.some((p) => p.startsWith("batteryUnits")),
      `${r.detail.slice(0, 120)} paths ${JSON.stringify(paths)}`]);
  }
  return checks;
}

async function legG(): Promise<Check[]> {
  const body = { room: { length: 3, width: 1.2, height: 3 }, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 1.2,
    batteryCount: 2, systemVoltage: VOLTS };
  const [decl, undecl] = [await post({ ...body, batteryUnits: DECL }), await post(body)];
  const [v, u] = [decl.result?.bestCandidate?.violations ?? [], undecl.result?.bestCandidate?.violations ?? []];
  return [
    ["declared: 200 with at least one violation", v.length > 0, decl.detail.slice(0, 60)],
    ["declared: every violation is working_space", v.every((x) => x.type === "working_space"),
      [...new Set(v.map((x) => x.type))].join(" ")],
    ["declared: no suggestion or placementLabel mentions maintenance",
      v.every((x) => !/maintenance/i.test(x.suggestion) && !/maintenance/i.test(x.placementLabel ?? "")), ""],
    ["declared: every suggestion names the front working space",
      v.every((x) => x.suggestion.includes("front working space")), v.map((x) => x.suggestion).join(" | ").slice(0, 160)],
    ["undeclared: at least one maintenance_access (open-rack rule still applied)",
      u.some((x) => x.type === "maintenance_access"), `${undecl.detail.slice(0, 30)} ${u.map((x) => x.type).join(" ")}`],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-629 §8.A enclosed-cabinet clearance probe against ${BASE_URL}`);
  await leg("RA-629a", "a declared request spends exactly one anonymous spatial use (G3, then G1 on the same id)", legA);
  await leg("RA-629b", "declared plain units stand back-to-wall in one abutting row with only the enclosed rule", legB);
  await leg("RA-629c", "a declared wall cabinet keeps the wall rule; its overflow units stand back-to-wall", legC);
  await leg("RA-629d", "declared enclosures stand back-to-wall nearer the unchanged equipment cabinet", legD);
  await leg("RA-629e", "every undeclared body G1–G6 is byte-identical to the pre-change golden", legE);
  await leg("RA-629f", "a malformed batteryUnits declaration is rejected 400 validation_error", legF);
  await leg("RA-629g", "a short front reports front working space only when declared, maintenance when not", legG);
  if (failures > 0) { console.log(`${failures} leg(s) failed`); process.exit(1); }
  console.log("all EBATT-629 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-629 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
