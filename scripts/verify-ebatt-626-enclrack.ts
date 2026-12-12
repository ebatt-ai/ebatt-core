/**
 * EBATT-626 (ENCLRACK) §8.A Runtime Acceptance: "Separate open racks" end to end on a REAL Workers preview
 * (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml, with the 0062 open-frame rows).
 * The client's own runEquipmentGeneratePath runs through scripts/lib/ebatt-608-generate-shim.ts with
 * `extra = { rackFrames, setAnonQuota }` against the live routes; the selection persists through the Worker's strict
 * PATCH parse and local D1. No vitest, no mocks.
 *
 * Legs (browser-free; every request anonymous unless stated: no Origin, no Cookie, no retry, a fresh anon id each).
 * Design: 8 × 6 × 3 m, 48 V, "balanced", DEFAULT_CLEARANCES; 16 VRLA blocks 173 × 330 × 220 mm, 12 V, 30 kg.
 *   RA-626a  live components hold a 48 V module; the catalogue lists ≥ 1 open-frame row; the probe's own racks/optimize
 *            POST (the S3 body) is 200 with ≥ 1 candidate whose racksNeeded is 1..6 and NO X-Anon-Quota-* header.
 *   RA-626b  floor-24u-600, family "Auto": calls [racks 200, equipment-racks 200, spatial 200], one anon spatial use,
 *            1 + K units (K = RA-626a's filterConfigs(…, "")[0].racksNeeded), openRack units of that frameId,
 *            invariants [], no rack in the keep-out, one frame BOM line × K, 16 blocks, the rack sentence. When fewer
 *            than K place, the "P of K placed" sentence and the unseated note are asserted instead of 1 + K.
 *   RA-626c  wall-12u-600, the first open-frame row (id order) with a configuration: firstUnit and enclosures in the
 *            spatial body, every rack of that family turned with the cabinet, invariants [].
 *   RA-626d  refusals spend no metered use: weight "" → validateRackDesignForm's error, calls []; cab-sub-cd-rack-2t1r
 *            (UBC Zone 2) with "UBC Zone 4" → "No feasible rack configuration — …", calls [racks 200]; no rackFrames
 *            → RACK_FRAME_MISSING_ERROR, calls [racks 200].
 *   RA-626e  (E2E session, own project) the RA-626b selection persists, restores "racks" and redraws the same placements.
 *   RA-626f  (same project) an ENCLUI separate save keeps its bytes; separateRacks with separateEnclosures, or false → 400.
 *   RA-626e/f live in scripts/lib/ebatt-626-enclrack-persist-legs.ts (the 300-line cap).
 *   RA-626B1 (Tester-run, ENCLRACK_BROWSER=1; SKIP printed otherwise, as RA-624B1) Chromium: "Separate open racks" →
 *            weight 30 → the family select lists the catalogue → RACKS_SIZED_ON_GENERATE → Generate → one racks POST 200
 *            and one spatial POST 200 → enclrack-plan.png + enclrack-rack-3d.png
 *            (scripts/lib/ebatt-626-enclrack-browser-leg.ts; the VISUAL-SHADOW judgement is the Tester's).
 *
 * NEVER SELF-SKIPS: without E2E_SESSION_COOKIE, RA-626e and RA-626f print FAIL and the probe exits 1.
 * Writes: 1 POST + 4 PATCHes as the shared E2E user (RA-626e/f, two of them deliberate 400s); 6 anon_calc_quota rows
 * per run (3 generate runs: b, c, e; one `equipmentrack` and one `spatial` use each). RA-626a and RA-626d write no
 * quota rows (racks/optimize is unmetered).
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-626-enclrack
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { enclrackBrowserLeg } from "./lib/ebatt-626-enclrack-browser-leg";
import {
  EXPECTED_RACK_CALLS, RACKS_PATH, REQUIRED, SPATIAL_PATH, VOLTS, rackRun, racksForm, runPersistLegs,
  type Check, type RackRun,
} from "./lib/ebatt-626-enclrack-persist-legs";
import { modulesForVoltage, validateEquipmentDesignForm } from "../src/app/room-layout-3d/equipment-mode";
import { buildRackOptimizeBody, filterConfigs, validateRackDesignForm } from "../src/app/room-layout-3d/rack-mode";
import { RACK_FRAME_MISSING_ERROR } from "../src/app/room-layout-3d/generate-paths/separate-racks-sizing";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { inCabinetSizingSentence } from "../src/lib/3d/bom-battery-in-cabinet";
import { generateBom } from "../src/lib/3d/bom-generator";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import { racksUnseatedNote, rackFootprintM } from "../src/lib/3d/separate-racks";
import { equipmentKeepOut } from "../src/lib/spatial/keep-out";
import { slotHitsObstacle } from "../src/lib/spatial/obstacle-placement";
import type { RackConfigCandidate, RackConfigResult } from "../src/lib/calculations/shared/rack-config-types";
import type { CabinetRow } from "../src/lib/cabinets/types";
import type { PowerComponentInput } from "../src/lib/components/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const R = { length: 8, width: 6, height: 3 } as const;
/** spec §8.A RA-626a: a candidate's racksNeeded must be in 1..MAX_RACKS. */
const MAX_RACKS = 6;
/** RA-626d: seeded 'UBC Zone 2' (migrations/0062), below a "UBC Zone 4" requirement (SEISMIC_RANK). */
const ZONE2_FRAME = "cab-sub-cd-rack-2t1r";

let failures = 0;
const rows: PowerComponentInput[] = [];
const frames: CabinetRow[] = [];
let auto: RackConfigCandidate | null = null;
let family: { row: CabinetRow; config: RackConfigCandidate } | null = null;
/** RA-626b's run: RA-626e's saved placements. */
let firstRun: RackRun | null = null;

/** One `PASS  RA-626x — …` / `FAIL  RA-626x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** One anonymous request (no Origin, no Cookie, no retry): status, headers and the parsed `result`, or null. */
async function anon<T>(path: string, body?: unknown): Promise<{ status: number; headers: Headers; result: T | null }> {
  const init: RequestInit = body === undefined ? {}
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const r = await probeFetch(`${BASE_URL}${path}`, init, { label: `ebatt-626 ${path}`, retries: 0 });
  try {
    return { status: r.status, headers: r.headers, result: (JSON.parse(r.text) as { result?: T }).result ?? null };
  } catch {
    return { status: r.status, headers: r.headers, result: null }; // a non-JSON body fails the leg on its status
  }
}

const byId = (a: CabinetRow, b: CabinetRow): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

async function legA(): Promise<Check[]> {
  const comp = await anon<{ components?: PowerComponentInput[] }>("/api/v1/components?review_status=all");
  rows.push(...(comp.result?.components ?? []));
  const v = validateEquipmentDesignForm(racksForm("floor-24u-600"), rows);
  const cat = await anon<{ cabinets?: CabinetRow[] }>("/api/v1/cabinets?is_open_frame=all");
  frames.push(...(cat.result?.cabinets ?? []).filter((r) => r.is_open_frame === 1).sort(byId));
  const rv = validateRackDesignForm(racksForm("floor-24u-600") as FormState);
  if (!rv.ok) return [["validateRackDesignForm ok for the design", false, rv.error]];
  const sized = await anon<RackConfigResult>(RACKS_PATH, buildRackOptimizeBody(rv.inputs, VOLTS, "balanced"));
  const cands = sized.result?.candidates ?? [];
  const quotaHeaders = [...sized.headers.keys()].filter((k) => k.toLowerCase().startsWith("x-anon-quota-"));
  auto = filterConfigs(cands, "")[0] ?? null;
  const pick = frames.find((r) => filterConfigs(cands, r.id).length > 0);
  family = pick ? { row: pick, config: filterConfigs(cands, pick.id)[0] } : null;
  const inRange = cands.filter((c) => c.racksNeeded >= 1 && c.racksNeeded <= MAX_RACKS);
  return [
    ["GET components 200 with a 48 V module and the design validates", comp.status === 200
      && modulesForVoltage(rows, VOLTS).length > 0 && v.ok,
      `status ${comp.status}, ${rows.length} rows, ${modulesForVoltage(rows, VOLTS).length} 48 V modules, ${v.ok ? "ok" : v.error}`],
    ["GET cabinets?is_open_frame=all 200 with ≥ 1 open-frame row", cat.status === 200 && frames.length > 0,
      `status ${cat.status}, ${frames.length} open-frame rows`],
    [`POST racks/optimize 200 with a candidate whose racksNeeded is 1..${MAX_RACKS}`, sized.status === 200 && inRange.length > 0,
      `status ${sized.status}, ${cands.length} candidates, racksNeeded ${JSON.stringify(cands.map((c) => c.racksNeeded))}, `
        + `stats ${JSON.stringify(sized.result?.stats)}`],
    ["no X-Anon-Quota-* header (unmetered)", quotaHeaders.length === 0, quotaHeaders.join(", ")],
    ["an open-frame family with a configuration (RA-626c)", family !== null,
      family ? `${family.row.id}, K ${family.config.racksNeeded}` : `frames ${frames.map((r) => r.id).join(", ")}`],
  ];
}

/** The run's request shape and its one spatial body: calls, the one quota reading, no error. */
function runChecks(run: RackRun): Check[] {
  const q = run.quotas;
  return [
    ["calls [racks 200, equipment-racks 200, spatial 200]", isDeepStrictEqual(run.calls, EXPECTED_RACK_CALLS), JSON.stringify(run.calls)],
    ["one anon spatial use: one setAnonQuota, remaining = limit − 1", q.length === 1 && q[0].remaining === q[0].limit - 1,
      JSON.stringify(q)],
    ["no error", run.sink.errors.length === 0, JSON.stringify(run.sink.errors)],
  ];
}

async function legB(): Promise<Check[]> {
  if (!auto || rows.length === 0) return [["prerequisite (RA-626a: rows and a configuration)", false]];
  const frame = frames.find((r) => r.id === auto!.frameId);
  const run = await rackRun(racksForm("floor-24u-600"), rows, frames);
  const scene = run.sink.scenes.at(-1);
  const best = run.result?.bestCandidate;
  if (!scene || !best || !frame) return [...runChecks(run), ["a committed scene, a best candidate and the frame row", false]];
  if (run.sink.errors.length === 0 && run.sink.patches.length === 1) firstRun = run;
  const K = auto.racksNeeded;
  const racks = scene.cabinets.slice(1);
  const placed = racks.length;
  const seated = racks.reduce((n, u) => n + u.batteryCount, 0);
  const p0 = best.positions[0];
  const zone = equipmentKeepOut({ x: p0.x, y: p0.y, width: best.effectiveRackWidth, depth: best.effectiveRackDepth, height: 1 },
    R, VOLTS, null);
  const foot = best.enclosureFootprint;
  const hits = foot ? best.positions.slice(1).filter((p) => slotHitsObstacle(p, foot.width, foot.depth, zone)) : best.positions;
  const bom = generateBom(scene).lineItems;
  const frameLines = bom.filter((l) => l.category === "frame");
  const blocks = bom.find((l) => l.description === "Battery (on open racks)")?.quantity ?? 0;
  const summary = scene.equipmentRack?.batteriesInCabinet;
  const sentence = summary ? inCabinetSizingSentence(summary) : "";
  const inv = checkSceneInvariants(scene, { count: 1 + placed, candidate: best });
  const spatialBody = run.bodies.find(([p]) => p === SPATIAL_PATH)?.[1] as Record<string, unknown> | undefined;
  const allPlaced: Check[] = placed === K
    ? [[`1 + K = ${1 + K} units, 16 blocks seated`, scene.cabinets.length === 1 + K && seated === REQUIRED, `${seated} seated`]]
    : [[`P of K: "; ${placed} of ${K} placed" and the unseated note (UNVERIFIED premise: all K place)`,
      sentence.endsWith(`; ${placed} of ${K} placed`) && (summary?.notes ?? []).includes(racksUnseatedNote(REQUIRED - seated, REQUIRED, placed)),
      `${placed} of ${K} placed, ${seated} seated; "${sentence}"; notes ${JSON.stringify(summary?.notes)}`]];
  return [...runChecks(run), ...allPlaced,
    ["spatial body: enclosures { rack footprint, K }, no firstUnit", spatialBody !== undefined && !("firstUnit" in spatialBody)
      && isDeepStrictEqual(spatialBody.enclosures, { footprint: rackFootprintM({ config: auto, frame }), count: K }),
      JSON.stringify(spatialBody?.enclosures)],
    [`units 2..${1 + placed} are openRack of ${auto.frameId}`,
      placed > 0 && racks.every((u) => u.kind === "openRack" && u.rack.frameId === auto!.frameId),
      racks.map((u) => u.kind).join(",")],
    ["checkSceneInvariants [] (validated ±1 mm, one orientation)", inv.length === 0, inv.join("; ")],
    ["no rack in the cabinet's keep-out (floor rule)", foot !== undefined && hits.length === 0,
      `footprint ${JSON.stringify(foot)}, hits ${hits.map((p) => `${p.rackId}@(${p.x}, ${p.y})`).join(" ")}`],
    [`one frame BOM line × ${placed}; battery line ${seated}`,
      frameLines.length === 1 && frameLines[0].quantity === placed && blocks === seated,
      `${JSON.stringify(frameLines.map((l) => [l.model, l.quantity]))}, battery ${blocks}`],
    [`sentence starts "16 blocks on separate open racks: ${K} × "`,
      sentence.startsWith(`16 blocks on separate open racks: ${K} × `), sentence],
  ];
}

async function legC(): Promise<Check[]> {
  if (!family || rows.length === 0) return [["prerequisite (RA-626a: rows and a family)", false]];
  const { row, config } = family;
  const run = await rackRun(racksForm("wall-12u-600", row.id), rows, frames);
  const scene = run.sink.scenes.at(-1);
  const best = run.result?.bestCandidate;
  const body = run.bodies.find(([p]) => p === SPATIAL_PATH)?.[1] as Record<string, unknown> | undefined;
  const checks: Check[] = [...runChecks(run),
    ["spatial body: firstUnit { mount: \"wall\" } and enclosures { rack footprint, K }",
      body !== undefined && isDeepStrictEqual(body.firstUnit, { mount: "wall" })
        && isDeepStrictEqual(body.enclosures, { footprint: rackFootprintM({ config, frame: row }), count: config.racksNeeded }),
      JSON.stringify({ firstUnit: body?.firstUnit, enclosures: body?.enclosures })],
  ];
  if (!scene || !best) return [...checks, ["a committed scene and a best candidate", false]];
  const cab = scene.cabinets[0];
  const racks = scene.cabinets.slice(1);
  const inv = checkSceneInvariants(scene, { count: scene.cabinets.length, candidate: best });
  return [...checks,
    [`every rack is ${row.id}, turned with the cabinet (rotation ${cab.rotation})`, racks.length > 0
      && racks.every((u) => u.kind === "openRack" && u.rack.frameId === row.id && u.rotation === cab.rotation),
      `${racks.length} of K ${config.racksNeeded} placed: `
        + racks.map((u) => `${u.kind}:${u.kind === "openRack" ? u.rack.frameId : "-"}@${u.rotation}`).join(" ")],
    ["checkSceneInvariants []", inv.length === 0, inv.join("; ")],
  ];
}

async function legD(): Promise<Check[]> {
  if (rows.length === 0) return [["prerequisite (RA-626a: rows)", false]];
  const noWeight = racksForm("floor-24u-600", "", { batteryWeightKg: "" });
  const rv = validateRackDesignForm(noWeight as FormState);
  const want = rv.ok ? "(validateRackDesignForm accepted weight \"\")" : rv.error;
  const w = await rackRun(noWeight, rows, frames);
  const z = await rackRun(racksForm("floor-24u-600", ZONE2_FRAME, { seismicRequirement: "UBC Zone 4" }), rows, frames);
  const none = await rackRun(racksForm("floor-24u-600"), rows, []);
  const racksOnly: [string, number][] = [[RACKS_PATH, 200]];
  return [
    ["weight \"\" → validateRackDesignForm's error, calls []", isDeepStrictEqual(w.sink.errors, [want]) && w.calls.length === 0,
      `${JSON.stringify(w.sink.errors)}, calls ${JSON.stringify(w.calls)}`],
    [`${ZONE2_FRAME} (UBC Zone 2) with "UBC Zone 4" → "No feasible rack configuration — …", calls [racks 200]`,
      z.sink.errors.length === 1 && z.sink.errors[0].startsWith("No feasible rack configuration — ")
        && isDeepStrictEqual(z.calls, racksOnly), `${JSON.stringify(z.sink.errors)}, calls ${JSON.stringify(z.calls)}`],
    ["no rackFrames → RACK_FRAME_MISSING_ERROR, calls [racks 200]",
      isDeepStrictEqual(none.sink.errors, [RACK_FRAME_MISSING_ERROR]) && isDeepStrictEqual(none.calls, racksOnly),
      `${JSON.stringify(none.sink.errors)}, calls ${JSON.stringify(none.calls)}`],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-626 §8.A separate open battery racks probe against ${BASE_URL}`);
  await leg("RA-626a", "live catalogue: a 48 V module, open-frame rows, and an unmetered racks/optimize with a 1..6-rack configuration", legA);
  await leg("RA-626b", "floor cabinet + Auto family: racks → equipment-racks → spatial, one anon spatial use, 1 + K validated racks, BOM and sentence", legB);
  await leg("RA-626c", "wall cabinet + a named family: firstUnit and enclosures in one body, racks of that family turned with the cabinet", legC);
  await leg("RA-626d", "a missing weight, no feasible configuration and no frame rows refuse with no metered POST", legD);
  await runPersistLegs({ leg, rows, frames, firstRun });
  if (process.env.ENCLRACK_BROWSER === "1") {
    const result = await enclrackBrowserLeg(BASE_URL).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-626B1  ${result.skip}`);
    else await leg("RA-626B1", "browser: Separate open racks → status line, one racks and one spatial POST, Plan and Rack 3D captures written", async () => result.checks);
  } else {
    console.log("SKIP  RA-626B1  set ENCLRACK_BROWSER=1");
  }
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-626 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-626 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
