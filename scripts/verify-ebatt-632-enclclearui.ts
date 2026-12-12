/**
 * EBATT-632 (ENCLCLEARUI) §8.A Runtime Acceptance, Sprints 4–5: equipment and cabinet mode declare their enclosed units, on a
 * REAL Workers preview (opennextjs-cloudflare preview + the local D1 e2e-runtime-acceptance.yml migrates). The client's
 * own runEquipmentGeneratePath runs via scripts/lib/ebatt-608-generate-shim.ts with a globalThis.fetch body recorder
 * (the EBATT-626 rackRun pattern). No mocks. Metered POSTs are anonymous: no Origin, no Cookie, no retry, a fresh anon
 * id each. R8 = 8 × 6 × 3 m, 48 V, "balanced"; ws = wallUnitWorkingSpaceM(48). Leg table: SPEC.md §8.A.
 *   RA-632a  "Separate enclosed cabinets" (floor-24u-600, Custom 600 × F): declared body with enclosures.count F, one
 *            anon use, units 1..F flagged, rears at 0.1 + r·(d + ws), front ≥ ws, no open-rack type, T1 = violations.
 *   RA-632b  floor-42u-800 in-cabinet overflow (data-centre clearances): enclosures { slot, k }, batteryCount 1, declared.
 *   RA-632c  wall-12u-600 overflow, k ≥ 2 (FAIL if not): firstUnit, batteryCount 1 + k, declared; rack-1 keeps the wall rule.
 *   RA-632d  the undeclared bodies (S1 CAB/RACK/DC, S3 floor, wall 1 + 8, open racks) keep their pins, answer as the
 *            in-process engine and bridge unflagged: scripts/lib/ebatt-632-enclclearui-pins-leg.ts (FB4-2 again).
 *   RA-632e  cabinet mode, Custom 600 + CHG-1 (the hook's body, declared): every unit flagged, back-to-wall, abutting, front
 *            ≥ ws, T1; a drag into rack-1's front reports front working space. RA-632f: the undeclared body keeps the
 *            open-rack rule and drag. Both: scripts/lib/ebatt-632-enclclearui-cabinet-legs.ts (FB4-2, a third time).
 *   RA-632g  (E2E session, own project) drawings prepare and the enclosedFront hatch: scripts/lib/ebatt-632-enclclearui-
 *            drawings-leg.ts (FB4-2, the 300-line cap).
 *   RA-632h  4 × 1.2 × 3 (FB4-3: 3 × 1.2 gives 0 candidates for every declared equipment body; the undeclared separate
 *            body needs 4.0), equipment and cabinet shapes: declared ⇒ front working space only; undeclared ⇒
 *            maintenance_access; FLOOR text clean.
 *   RA-632B1 Tester-run (ENCLCLEARUI_BROWSER=equipment,cabinet; SKIP printed otherwise): scripts/lib/ebatt-632-enclclearui-
 *            browser-leg.ts (equipment) and …-cabinet-browser-leg.ts (cabinet).
 * NEVER SELF-SKIPS: without E2E_SESSION_COOKIE, RA-632g and RA-632h FAIL. Writes: 20 anon_calc_quota rows (a–c: one
 * `equipmentrack` + one `spatial` each; d: 6, e: 1, f: 1 and h: 6 `spatial`); as the shared E2E user 1 project + 4 prepare POSTs.
 * node: imports are fine: a Node script outside src/ (guard:worker scans src/ only).
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-632-enclclearui        Exit 0 = every leg passed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { generate, type Sink } from "./lib/ebatt-608-generate-shim";
import { BLOCK, CUSTOM_600, EXPECTED_CALLS, VOLTS, separateForm, type Check } from "./lib/ebatt-624-enclui-persist-legs";
import { drawingsLeg, type DrawingsState } from "./lib/ebatt-632-enclclearui-drawings-leg";
import { pinsLeg, type Live } from "./lib/ebatt-632-enclclearui-pins-leg";
import { cabinetLegE, cabinetLegF, placementsOf, rearsCheck, rearsOf } from "./lib/ebatt-632-enclclearui-cabinet-legs";
import { enclclearuiBrowserLeg, parseModes } from "./lib/ebatt-632-enclclearui-browser-leg";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import { INITIAL_EQUIPMENT_FORM } from "../src/app/room-layout-3d/equipment-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import type { AnonQuotaState } from "../src/app/room-layout-3d/generate-paths/generate-context";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { equipmentSlotM } from "../src/lib/3d/equipment-scene-bridge";
import { overflowCabinetCount, overflowCabinetTemplate } from "../src/lib/3d/battery-in-cabinet";
import { placedEnclosed } from "../src/lib/3d/spatial-bridge";
import { enclosedUnitsOf, sceneToValidationInput, wallUnitOf } from "../src/lib/3d/placement-overrides";
import { isTurned } from "../src/lib/spatial/wall-mount-layout";
import { frontClearDepthM, validateWithEnclosedUnits } from "../src/lib/spatial/enclosed-rules";
import { validateWithWallUnit, wallUnitWorkingSpaceM, type WallUnitFront } from "../src/lib/spatial/wall-mount-rules";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { PowerComponentInput } from "../src/lib/components/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const TOL_M = 0.001;
const R8 = { length: 8, width: 6, height: 3 };
/** FB4-3: the smallest length on the 3.0 → 4.0 m (0.25 m) grid at which all four RA-632h bodies return a candidate. */
const RH = { length: 4, width: 1.2, height: 3 };
const WS = wallUnitWorkingSpaceM(VOLTS);
const DECL = { kind: "enclosed" } as const;
const OPEN_RACK = ["maintenance_access", "aisle_width"];
const P = (id: string): (typeof EQUIPMENT_RACK_PROFILES)[number] => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id)!;
/** CLEARANCE_PRESETS.data_centre + the client's between_cabinets (ebatt-1530-battery-persist-legs.ts, module-private). */
const DATA_CENTRE_CL: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
/** The EBATT-621/1530 in-cabinet design (ebatt-1530-battery-persist-legs.ts BAT_EQUIPMENT + BATTERY_FORM, copied). */
const OVERFLOW_42: Partial<FormState> = {
  ...separateForm("floor-42u-800", ""), batteryCount: "4", clearancePreset: "data_centre",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6", voltageDc: "48",
    redundancy: "n+1", batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
const { batteryEnclosure: _sep, enclosureCount: _count, ...WALL_EQ } = separateForm("wall-12u-600", "").equipment!;
/** The ENCLUI design's 16 blocks in-cabinet on the wall profile (enclosure-generate.test.ts case 15: 1 + 8 slots). */
const OVERFLOW_WALL: Partial<FormState> = { ...separateForm("wall-12u-600", ""), equipment: WALL_EQ };

type Body = Record<string, unknown>;
interface Run { sink: Sink; calls: [string, number][]; result: LayoutOptimizationResult | null; quotas: AnonQuotaState[]; body: Body | null }

let failures = 0;
const rows: PowerComponentInput[] = [];
const drawings: DrawingsState = { floorText: null };

/** One `PASS  RA-632x — …` / `FAIL  RA-632x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

const j = JSON.stringify;

/** One manual equipment run against the preview; records the spatial body the client sent (the rackRun pattern). */
async function run(form: Partial<FormState>, clearances = DEFAULT_CLEARANCES): Promise<Run> {
  const r: Omit<Run, "sink" | "calls"> = { result: null, quotas: [], body: null };
  const native = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (new URL(String(input)).pathname === SPATIAL_PATH && typeof init?.body === "string") r.body = JSON.parse(init.body) as Body;
    return native(input, init);
  }) as typeof fetch;
  try {
    const [sink, calls] = await generate(form, "ra-632-probe", rows, clearances, {
      getSelectedCabinetTemplate: () => CUSTOM_600,
      setResult: (x) => { r.result = x; }, setAnonQuota: (q) => { if (q) r.quotas.push(q); },
    });
    return { ...r, sink, calls };
  } finally {
    globalThis.fetch = native;
  }
}

/** One anonymous spatial POST (no Origin, no Cookie, no retry). */
async function post(body: unknown): Promise<Live> {
  const r = await probeFetch(`${BASE_URL}${SPATIAL_PATH}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: j(body) }, { label: "ebatt-632 POST spatial/optimize", retries: 0 });
  let result: LayoutOptimizationResult | null = null;
  try { result = r.status === 200 ? (JSON.parse(r.text) as { result?: LayoutOptimizationResult }).result ?? null : null; }
  catch { result = null; } // a non-JSON body fails the leg on `detail`
  return { status: r.status, result, detail: `status ${r.status}: ${r.text.slice(0, 160)}` };
}

/** The run's shape: calls, no error, one anon use, and the declared spatial body. */
function runChecks(r: Run): Check[] {
  const q = r.quotas;
  return [
    ["calls [equipment-racks 200, spatial 200], no error", isDeepStrictEqual(r.calls, EXPECTED_CALLS) && r.sink.errors.length === 0,
      `${j(r.calls)} ${j(r.sink.errors)}`],
    ["one anon spatial use: X-Anon-Quota-Remaining = limit − 1", q.length === 1 && q[0].remaining === q[0].limit - 1, j(q)],
    ["the spatial body declares batteryUnits { kind: \"enclosed\" }", isDeepStrictEqual(r.body?.batteryUnits, DECL), j(r.body?.batteryUnits)],
  ];
}

/** Units 1..k of the committed scene and its best candidate: flags, rears, front space, open-rack types, T1. */
function enclosedChecks(r: Run, k: number, slotWidth: number): Check[] {
  const scene = r.sink.scenes.at(-1);
  const best = r.result?.bestCandidate;
  if (!scene || !best) return [["a committed scene and a best candidate", false, `scenes ${r.sink.scenes.length}`]];
  const front: WallUnitFront = isTurned(best, slotWidth) ? "east" : "north";
  const pl = placementsOf(best);
  const flags = scene.cabinets.map((c) => c.enclosed === true);
  const units = enclosedUnitsOf(scene);
  const rears = rearsOf(pl.slice(1), front, WS);
  const shallow = pl.map((_, i) => i).filter((i) => i >= 1 && frontClearDepthM(R8, pl, i, front) < WS - TOL_M);
  const open = best.violations.filter((v) => v.placementIndex >= 1 && OPEN_RACK.includes(v.type));
  const t1 = validateWithEnclosedUnits(sceneToValidationInput(scene, VOLTS), wallUnitOf(scene), units);
  return [
    [`${1 + k} units; enclosed on units 1..${k} only, the equipmentRack unflagged`, scene.cabinets.length === 1 + k
      && scene.cabinets[0].kind === "equipmentRack" && isDeepStrictEqual(flags, flags.map((_, i) => i >= 1)), j(flags)],
    [`every enclosed unit faces ${front} (the cabinet's turn)`, units.length === k && units.every((u) => u.front === front), j(units)],
    rearsCheck(rears, k, WS),
    [`front working space ≥ ${WS} m on units 1..${k} (best isValid ${best.isValid})`, shallow.length === 0, j(shallow)],
    ["no maintenance_access / aisle_width on units 1..", open.length === 0, open.map((v) => `${v.type}@${v.placementIndex}`).join(" ")],
    ["T1: validateWithEnclosedUnits(scene) deep-equals best.violations", isDeepStrictEqual(t1, best.violations),
      `${t1.length} vs ${best.violations.length}: ${j(t1.map((v) => `${v.type}@${v.placementIndex}`))}`],
  ];
}

async function legA(): Promise<Check[]> {
  const comp = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-632 GET components", retries: 0 });
  try { rows.push(...((JSON.parse(comp.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? [])); }
  catch { rows.length = 0; } // a non-JSON body fails below on its status
  if (comp.status !== 200 || rows.length === 0) return [["GET components 200 with rows", false, `status ${comp.status}`]];
  const r = await run(separateForm("floor-24u-600", "", true));
  const f = r.sink.scenes.at(-1)?.equipmentRack?.batteriesInCabinet?.separate?.chosen ?? 0;
  return [...runChecks(r),
    [`enclosures.count F = the scene's chosen ${f} (F ≥ 1)`, f >= 1 && (r.body?.enclosures as { count?: number })?.count === f, j(r.body?.enclosures)],
    ...enclosedChecks(r, f, equipmentSlotM(P("floor-24u-600")).widthM)];
}

/** RA-632b/c: k from the client's overflowCabinetCount on the committed summary. */
function overflowK(r: Run, profileId: string, cl: typeof DEFAULT_CLEARANCES): [number, Check] {
  const s = r.sink.scenes.at(-1)?.equipmentRack?.batteriesInCabinet;
  const k = s ? overflowCabinetCount(overflowCabinetTemplate(P(profileId)), BLOCK, s.overflow, cl) : 0;
  return [k, [`k = overflowCabinetCount = summary.overflowCabinets = ${k}`, s !== undefined && s.overflowCabinets === k, j(s && [s.overflow, s.overflowCabinets])]];
}

async function legB(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-632a: rows)", false]];
  const r = await run(OVERFLOW_42, DATA_CENTRE_CL);
  const [k, kc] = overflowK(r, "floor-42u-800", DATA_CENTRE_CL);
  const s = equipmentSlotM(P("floor-42u-800"));
  return [...runChecks(r), kc,
    ["enclosures { footprint: equipmentSlotM, count: k ≥ 1 }, batteryCount 1, no firstUnit", k >= 1 && isDeepStrictEqual(r.body?.enclosures,
      { footprint: { width: s.widthM, depth: s.depthM, height: s.heightM }, count: k }) && r.body?.batteryCount === 1
      && !(r.body && "firstUnit" in r.body), `${j(r.body?.enclosures)} batteryCount ${r.body?.batteryCount}`],
    ...enclosedChecks(r, k, s.widthM)];
}

async function legC(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-632a: rows)", false]];
  const r = await run(OVERFLOW_WALL);
  const [k, kc] = overflowK(r, "wall-12u-600", DEFAULT_CLEARANCES);
  const best = r.result?.bestCandidate;
  const checks: Check[] = [...runChecks(r), kc, [`k ≥ 2 (the fixture overflows into ≥ 2 cabinets)`, k >= 2, `k ${k}`],
    ["firstUnit wall, batteryCount 1 + k, no enclosures", isDeepStrictEqual(r.body?.firstUnit, { mount: "wall" })
      && r.body?.batteryCount === 1 + k && !(r.body && "enclosures" in r.body), `batteryCount ${r.body?.batteryCount}`]];
  if (!best || k < 2) return [...checks, ["a best candidate", best !== undefined && best !== null]];
  const slotW = equipmentSlotM(P("wall-12u-600")).widthM;
  const front: WallUnitFront = isTurned(best, slotW) ? "east" : "north";
  const want = validateWithWallUnit({ room: { ...R8, doors: [], obstacles: [] }, placements: placementsOf(best), systemVoltage: VOLTS },
    { index: 0, front }).filter((v) => v.placementIndex === 0);
  const got = best.violations.filter((v) => v.placementIndex === 0);
  return [...checks, ["rack-1's violations equal validateWithWallUnit's index-0 entries (the wall rule kept)",
    isDeepStrictEqual(got, want), `${got.length} vs ${want.length}`], ...enclosedChecks(r, k, slotW)];
}

async function legH(): Promise<Check[]> {
  // [name, body, first flagged index]: the equipment shapes leave the equipment cabinet (0) out; cabinet flags every unit.
  const shapes: [string, (e: boolean) => unknown, number][] = [
    ["separate", (e) => equipmentSpatialBody(RH, P("floor-24u-600"), VOLTS, "balanced", 1, { footprint: { width: 0.6, depth: 0.6, height: 1.2 }, count: 2 }, e), 1],
    ["floor overflow", (e) => equipmentSpatialBody(RH, P("floor-42u-800"), VOLTS, "balanced", 2, undefined, e), 1],
    ["cabinet", (e) => buildOptimizeBody({ room: RH, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 0.22, batteryCount: 3,
      systemVoltage: VOLTS, sectorPreset: "balanced", enclosed: e }), 0],
  ];
  const checks: Check[] = [];
  for (const [name, body, firstFlagged] of shapes) {
    const [decl, undecl] = [await post(body(true)), await post(body(false))];
    const [d, u] = [decl.result?.bestCandidate ?? decl.result?.candidates[0], undecl.result?.bestCandidate ?? undecl.result?.candidates[0]];
    const counts = `candidates declared ${decl.result?.candidates.length ?? decl.detail}, undeclared ${undecl.result?.candidates.length ?? undecl.detail}`;
    if (!d || !u) { checks.push([`${name}: both bodies return ≥ 1 candidate in ${RH.length} × ${RH.width} (FB4-3)`, false, counts]); continue; }
    const flagged = placedEnclosed(d) ? d.violations.filter((v) => v.placementIndex >= firstFlagged) : [];
    checks.push(
      [`${name}: declared ⇒ placedEnclosed and ≥ 1 violation on a flagged index`, flagged.length > 0, counts],
      [`${name}: every flagged violation is working_space naming the front working space`,
        flagged.every((v) => v.type === "working_space" && v.suggestion.includes("front working space")), j(flagged.map((v) => v.suggestion))],
      [`${name}: no flagged suggestion or placementLabel mentions maintenance`,
        flagged.every((v) => !/maintenance/i.test(v.suggestion) && !/maintenance/i.test(v.placementLabel ?? "")), ""],
      [`${name}: undeclared ⇒ ≥ 1 maintenance_access`, u.violations.some((v) => v.type === "maintenance_access"),
        j(u.violations.map((v) => `${v.type}@${v.placementIndex}`))]);
  }
  checks.push(["RA-632g's keyed FLOOR sheet text has no \"maintenance\"", drawings.floorText !== null && !/maintenance/i.test(drawings.floorText),
    drawings.floorText === null ? "RA-632g produced no FLOOR sheet" : ""]);
  return checks;
}

async function main(): Promise<void> {
  console.log(`EBATT-632 §8.A enclosed-cabinet clearance in the studio (Sprint 5: equipment and cabinet mode) against ${BASE_URL}`);
  await leg("RA-632a", "Separate enclosed cabinets declare their units; they stand back-to-wall, flagged and re-validated as placed", legA);
  await leg("RA-632b", "a floor cabinet's in-cabinet overflow goes as declared enclosures and stands back-to-wall", legB);
  await leg("RA-632c", "a wall cabinet's overflow units are declared; rack-1 keeps the wall rule", legC);
  await leg("RA-632d", "every undeclared body keeps its pre-change bytes, answers as in-process, and bridges unflagged", () => pinsLeg(post));
  await leg("RA-632e", "cabinet mode with CHG-1 declares every unit; back-to-wall, abutting, flagged, re-validated as placed, and a drag reports front working space",
    () => cabinetLegE(post));
  await leg("RA-632f", "an undeclared cabinet body keeps the open-rack rule and the open-rack drag", () => cabinetLegF(post));
  await leg("RA-632g", "drawings: the enclosedFront key hatches the front working space only; no key keeps the bytes", () => drawingsLeg(drawings));
  await leg("RA-632h", "declared equipment and cabinet bodies report front working space only; undeclared report maintenance access", legH);
  const modes = parseModes(process.env.ENCLCLEARUI_BROWSER);
  if (modes.length === 0) console.log("SKIP  RA-632B1  set ENCLCLEARUI_BROWSER=equipment,cabinet");
  else {
    const result = await enclclearuiBrowserLeg(BASE_URL, modes).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-632B1  ${result.skip}`);
    else await leg("RA-632B1", `browser (${modes.join(",")}): before/after Generate, one spatial POST each, A1 placement, Plan captures`,
      async () => result.checks);
  }
  if (failures > 0) { console.log(`${failures} leg(s) failed`); process.exit(1); }
  console.log("all EBATT-632 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-632 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
