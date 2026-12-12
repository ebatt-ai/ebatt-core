/**
 * EBATT-624 (ENCLUI) §8.A Runtime Acceptance: "Separate enclosed cabinets" end to end on a REAL Workers preview
 * (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml). The client's own
 * runEquipmentGeneratePath runs through scripts/lib/ebatt-608-generate-shim.ts against the live routes; the
 * selection persists through the Worker's strict PATCH parse and local D1. No vitest, no mocks.
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no Cookie, no retry, a fresh anon id each).
 * Design: 8 × 6 × 3 m, 48 V, "balanced", DEFAULT_CLEARANCES; 16 VRLA blocks 173 × 330 × 220 mm, 12 V, 30 kg.
 *   RA-624a  live components hold a 48 V module and both profiles validate; the Library enclosure is the first
 *            enclosed cabinet row (id order) whose overflowCabinetCount for the design is 1..6 (FAIL names the rows).
 *   RA-624b  floor-24u-600 + the Library row, count "": calls [equipment-racks 200, spatial 200], one anon spatial
 *            use, 1 + F units (F = computeLayout), invariants [], no enclosure in the keep-out, one cabinet BOM line × F.
 *   RA-624c  as RA-624b on wall-12u-600 with Custom 600 × 600 × 1200 (keep-out front "north"/"east" by turn).
 *   RA-624d  DP5 on Custom 600 (floor-24u-600): F ≥ 2; count F + 1 → { fit F, chosen F + 1 }, 2 + F units;
 *            count "1" → chosen F, 1 + F units.
 *   RA-624e  no template → SEPARATE_ENCLOSURE_PICK_ERROR; Custom 200 × 200 × 300 → separateFitsNoneError; 0 calls each.
 *   RA-624f  (E2E session, own project) PATCH the RA-624d selection → 200; GET deep-equal; it restores "separate",
 *            count "", custom and the dims; a redraw from the restored form gives the same placements.
 *   RA-624g  (same project) an in-cabinet RA-606 selection → 200 and byte-equal; no batteryEnclosure restored; a
 *            redraw equals a fresh run (no `separate`, same count/overflow and placements, one spatial call each).
 *   RA-624f/g live in scripts/lib/ebatt-624-enclui-persist-legs.ts (the 300-line cap).
 *   RA-624B1 (Tester-run, ENCLUI_BROWSER=1; SKIP printed otherwise, as RA-614B1) Chromium: "Separate enclosed
 *            cabinets" → `fit F, chosen C` → Generate → one spatial POST 200 → enclui-plan.png + enclui-rack-3d.png
 *            (scripts/lib/ebatt-624-enclui-browser-leg.ts; the VISUAL-SHADOW judgement is the Tester's).
 *
 * NEVER SELF-SKIPS: without E2E_SESSION_COOKIE, RA-624f and RA-624g print FAIL and the probe exits 1.
 * Writes: 1 POST + 2 PATCHes as the shared E2E user; 16 anon_calc_quota rows per run (8 generate runs: b, c,
 * d×3, f, g×2; one `equipmentrack` and one `spatial` use each). RA-624a and RA-624e write nothing.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-624-enclui
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { encluiBrowserLeg } from "./lib/ebatt-624-enclui-browser-leg";
import {
  BLOCK, CUSTOM_600, EXPECTED_CALLS, REQUIRED, VOLTS, runPersistLegs, separateForm, sepRun, type Check, type SepRun,
} from "./lib/ebatt-624-enclui-persist-legs";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import { modulesForVoltage, validateEquipmentDesignForm } from "../src/app/room-layout-3d/equipment-mode";
import { DEFAULT_CLEARANCES, cabinetRowToTemplate, type CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import { overflowCabinetCount } from "../src/lib/3d/battery-in-cabinet";
import { computeLayout } from "../src/lib/3d/layout-calculator";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import { generateBom } from "../src/lib/3d/bom-generator";
import { equipmentSlotM } from "../src/lib/3d/equipment-scene-bridge";
import { SEPARATE_ENCLOSURE_PICK_ERROR, separateFitsNoneError } from "../src/lib/3d/separate-enclosures";
import { equipmentKeepOut } from "../src/lib/spatial/keep-out";
import { slotHitsObstacle } from "../src/lib/spatial/obstacle-placement";
import { isTurned } from "../src/lib/spatial/wall-mount-layout";
import type { WallUnitFront } from "../src/lib/spatial/wall-mount-rules";
import type { CabinetRow } from "../src/lib/cabinets/types";
import type { PowerComponentInput } from "../src/lib/components/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const R = { length: 8, width: 6, height: 3 } as const;
/** spec §8.A: the Library row's overflowCabinetCount for the design must be in 1..MAX_LIBRARY_ENCLOSURES. */
const MAX_LIBRARY_ENCLOSURES = 6;
/** Built as RoomLayout3DClient.tsx's customCabinetTemplate builds it (height < 1000 ⇒ wall_mount). */
const CUSTOM_200: CabinetTemplate = { ...CUSTOM_600, name: "Custom (200×200×300)", type: "wall_mount", width: 200, depth: 200, height: 300 };

let failures = 0;
const rows: PowerComponentInput[] = [];
let libraryRow: CabinetRow | null = null;
/** RA-624d's count "" run: RA-624f's first run. */
let firstRun: SepRun | null = null;

/** One `PASS  RA-624x — …` / `FAIL  RA-624x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** One anonymous GET (no Origin, no Cookie, no retry): status and the parsed `result`, or null. */
async function get<T>(path: string): Promise<{ status: number; result: T | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, undefined, { label: `ebatt-624 GET ${path}`, retries: 0 });
  try {
    return { status: r.status, result: (JSON.parse(r.text) as { result?: T }).result ?? null };
  } catch {
    return { status: r.status, result: null }; // a non-JSON body fails the leg on its status
  }
}

/** computeLayout's cabinet count for every block in `t` (spec §8.A: counts = computeLayout). */
const fitOf = (t: CabinetTemplate): number => computeLayout({
  cabinet: t, totalBatteryCount: REQUIRED, clearances: DEFAULT_CLEARANCES,
  battery: { width: BLOCK.widthMm, height: BLOCK.heightMm, depth: BLOCK.depthMm, weight_kg: 30 },
}).cabinetsRequired;

/** RA-624b/c: the run's shape, the anon use, the scene, the keep-out and the BOM for a separate run of `t`. */
function separateChecks(run: SepRun, t: CabinetTemplate, profileId: string, wall: boolean): Check[] {
  const f = fitOf(t);
  const scene = run.sink.scenes.at(-1);
  const best = run.result?.bestCandidate;
  const q = run.quotas;
  const checks: Check[] = [
    ["calls [equipment-racks 200, spatial 200]", isDeepStrictEqual(run.calls, EXPECTED_CALLS), JSON.stringify(run.calls)],
    ["one anon spatial use: one setAnonQuota, remaining = limit − 1", q.length === 1 && q[0].remaining === q[0].limit - 1,
      JSON.stringify(q)],
    ["no error", run.sink.errors.length === 0, JSON.stringify(run.sink.errors)],
  ];
  if (!scene || !best) return [...checks, ["a committed scene and a best candidate", false, `scenes ${run.sink.scenes.length}`]];
  const turned = isTurned(best, equipmentSlotM(EQUIPMENT_RACK_PROFILES.find((p) => p.id === profileId)!).widthM);
  const front: WallUnitFront | null = wall ? (turned ? "east" : "north") : null;
  const p0 = best.positions[0];
  const zone = equipmentKeepOut({ x: p0.x, y: p0.y, width: best.effectiveRackWidth, depth: best.effectiveRackDepth, height: 1 },
    R, VOLTS, front);
  const foot = best.enclosureFootprint;
  const hits = foot ? best.positions.slice(1).filter((p) => slotHitsObstacle(p, foot.width, foot.depth, zone)) : best.positions;
  const bom = generateBom(scene).lineItems;
  const cab = bom.filter((l) => l.category === "cabinet");
  const inv = checkSceneInvariants(scene, { count: 1 + f, candidate: best });
  return [...checks,
    [`1 + F = ${1 + f} units (F = computeLayout ${f})`, scene.cabinets.length === 1 + f, `${scene.cabinets.length} units`],
    [`summary.separate = { fit ${f}, chosen ${f} }`,
      isDeepStrictEqual(scene.equipmentRack?.batteriesInCabinet?.separate, { fit: f, chosen: f }),
      JSON.stringify(scene.equipmentRack?.batteriesInCabinet?.separate)],
    ["checkSceneInvariants [] (validated ±1 mm, one orientation)", inv.length === 0, inv.join("; ")],
    [`no enclosure in the cabinet's keep-out (front ${front ?? "floor rule"})`, foot !== undefined && hits.length === 0,
      `footprint ${JSON.stringify(foot)}, hits ${hits.map((p) => `${p.rackId}@(${p.x}, ${p.y})`).join(" ")}`],
    [`one cabinet BOM line: ${t.name} × ${f}`, cab.length === 1 && cab[0].model === t.name && cab[0].quantity === f,
      JSON.stringify(cab.map((l) => [l.model, l.quantity]))],
    ["no \"in equipment cabinet\" BOM line", !bom.some((l) => l.description.includes("in equipment cabinet"))],
  ];
}

async function legA(): Promise<Check[]> {
  const comp = await get<{ components?: PowerComponentInput[] }>("/api/v1/components?review_status=all");
  rows.push(...(comp.result?.components ?? []));
  const v = ["floor-24u-600", "wall-12u-600"].map((id) => validateEquipmentDesignForm(separateForm(id, ""), rows));
  const cat = await get<{ cabinets?: CabinetRow[] }>("/api/v1/cabinets?is_open_frame=all");
  const enclosed = (cat.result?.cabinets ?? []).filter((r) => r.is_open_frame !== 1).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const counts = enclosed.map((r) => [r.id, overflowCabinetCount(cabinetRowToTemplate(r), BLOCK, REQUIRED, DEFAULT_CLEARANCES)] as const);
  const pick = counts.find(([, n]) => n >= 1 && n <= MAX_LIBRARY_ENCLOSURES);
  libraryRow = pick ? enclosed.find((r) => r.id === pick[0]) ?? null : null;
  return [
    ["GET components 200 with a 48 V module", comp.status === 200 && modulesForVoltage(rows, VOLTS).length > 0,
      `status ${comp.status}, ${rows.length} rows, ${modulesForVoltage(rows, VOLTS).length} 48 V modules`],
    ["validateEquipmentDesignForm ok for floor-24u-600 and wall-12u-600", v.every((r) => r.ok),
      v.map((r) => (r.ok ? "ok" : r.error)).join(" | ")],
    ["GET cabinets?is_open_frame=all 200", cat.status === 200, `status ${cat.status}, ${enclosed.length} enclosed rows`],
    [`a Library row with overflowCabinetCount 1..${MAX_LIBRARY_ENCLOSURES}`, libraryRow !== null,
      libraryRow ? `${libraryRow.id} (${libraryRow.name}), F ${pick?.[1]}` : `rows: ${counts.map(([id, n]) => `${id}=${n}`).join(", ")}`],
  ];
}

async function legB(): Promise<Check[]> {
  if (!libraryRow || rows.length === 0) return [["prerequisite (RA-624a: rows and a Library row)", false]];
  const t = cabinetRowToTemplate(libraryRow);
  const form = { ...separateForm("floor-24u-600", ""), cabinetId: libraryRow.id };
  return separateChecks(await sepRun(form, rows, () => t), t, "floor-24u-600", false);
}

async function legC(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-624a: rows)", false]];
  return separateChecks(await sepRun(separateForm("wall-12u-600", "", true), rows, () => CUSTOM_600), CUSTOM_600, "wall-12u-600", true);
}

/** RA-624d: one count's run: the summary's `separate` and the unit count and invariants it implies. */
async function dpRun(count: string, fit: number, chosen: number): Promise<[SepRun, Check[]]> {
  const run = await sepRun(separateForm("floor-24u-600", count, true), rows, () => CUSTOM_600);
  const scene = run.sink.scenes.at(-1);
  const sep = scene?.equipmentRack?.batteriesInCabinet?.separate;
  const inv = scene && run.result?.bestCandidate
    ? checkSceneInvariants(scene, { count: 1 + chosen, candidate: run.result.bestCandidate }) : ["no scene or best"];
  return [run, [
    [`count "${count}": calls and no error`, isDeepStrictEqual(run.calls, EXPECTED_CALLS) && run.sink.errors.length === 0,
      `${JSON.stringify(run.calls)} ${JSON.stringify(run.sink.errors)}`],
    [`count "${count}": separate { fit ${fit}, chosen ${chosen} }, ${1 + chosen} units, invariants []`,
      isDeepStrictEqual(sep, { fit, chosen }) && scene?.cabinets.length === 1 + chosen && inv.length === 0,
      `separate ${JSON.stringify(sep)}, units ${scene?.cabinets.length}, ${inv.join("; ")}`],
  ]];
}

async function legD(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-624a: rows)", false]];
  const run = await sepRun(separateForm("floor-24u-600", "", true), rows, () => CUSTOM_600);
  const f = run.sink.scenes.at(-1)?.equipmentRack?.batteriesInCabinet?.separate?.fit ?? 0;
  if (run.sink.errors.length === 0 && run.sink.patches.length === 1) firstRun = run;
  const checks: Check[] = [[`F ≥ 2 for Custom 600 (S1 case 4 pins 3); F = ${f}`, f >= 2,
    `calls ${JSON.stringify(run.calls)}, errors ${JSON.stringify(run.sink.errors)}`]];
  if (f < 2) return checks;
  const [, more] = await dpRun(String(f + 1), f, f + 1);
  const [, one] = await dpRun("1", f, f);
  return [...checks, ...more, ...one];
}

async function legE(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-624a: rows)", false]];
  const none = await sepRun(separateForm("floor-24u-600", "", true), rows, () => undefined);
  const tiny = await sepRun(separateForm("floor-24u-600", "", true), rows, () => CUSTOM_200);
  const want = separateFitsNoneError(CUSTOM_200.name);
  return [
    ["no template → SEPARATE_ENCLOSURE_PICK_ERROR, 0 calls",
      isDeepStrictEqual(none.sink.errors, [SEPARATE_ENCLOSURE_PICK_ERROR]) && none.calls.length === 0,
      `${JSON.stringify(none.sink.errors)}, calls ${none.calls.length}`],
    [`${CUSTOM_200.name} → separateFitsNoneError, 0 calls`, isDeepStrictEqual(tiny.sink.errors, [want]) && tiny.calls.length === 0,
      `${JSON.stringify(tiny.sink.errors)}, calls ${tiny.calls.length}`],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-624 §8.A separate enclosed battery cabinets probe against ${BASE_URL}`);
  await leg("RA-624a", "live catalogue: a 48 V module, both profiles validate, and a Library enclosure for the design", legA);
  await leg("RA-624b", "floor cabinet + Library enclosures: one anon spatial use, 1 + F validated units outside the keep-out, one BOM line", legB);
  await leg("RA-624c", "wall cabinet + Custom 600 enclosures: 1 + F validated units outside the wall front keep-out", legC);
  await leg("RA-624d", "the typed count raises the enclosures above the fit and never lowers them (DP5)", legD);
  await leg("RA-624e", "a missing or too-small enclosure errors before any metered POST", legE);
  await runPersistLegs({ leg, rows, firstRun });
  if (process.env.ENCLUI_BROWSER === "1") {
    const result = await encluiBrowserLeg(BASE_URL).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-624B1  ${result.skip}`);
    else await leg("RA-624B1", "browser: Separate enclosed cabinets → fit line, one spatial POST, Plan and Rack 3D captures written", async () => result.checks);
  } else {
    console.log("SKIP  RA-624B1  set ENCLUI_BROWSER=1");
  }
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-624 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-624 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
