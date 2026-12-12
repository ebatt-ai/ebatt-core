/**
 * EBATT-614 §8.A Runtime Acceptance: a wall-mounted equipment cabinet hangs rear-flush on a wall. Runs
 * against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml): the live POST /api/v1/spatial/optimize dispatches `firstUnit: { mount: "wall" }`
 * to the wall-mount layout, floor profiles keep the battery engine, and the client's own equipment generate
 * path commits a scene whose cabinet's rear face lies on a wall plane. No vitest, no mocks.
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no Cookie, no retry):
 *   RA-614a  For 5 × 4 × 3, 2.4 × 2.0 × 2.6 and 8 × 3 × 3: POST equipmentSpatialBody(room, wall-12u-600, 48,
 *            "balanced") → 200, ≥ 1 candidate, best position 0 rear-flush (y ≤ 1 mm when 0.6 wide, x ≤ 1 mm
 *            when 0.45), no placementIndex-0 maintenance_access / aisle_width, isValid. Then slotCount 3 in
 *            5 × 4 × 3 → 3 positions, and positions 1..2 outside the cabinet's keep-out zone.
 *   RA-614b  floor-24u-600: the body has no firstUnit; POST → 200 and best position 0 equals the in-process
 *            optimizeLayout result (the binding rule-6 check) and (0.914, 0.914), today's 48 V wall offset.
 *   RA-614c  GET /api/v1/components → rows; runEquipmentGeneratePath (the 608 shim) with wall-12u-600 in
 *            5 × 4 × 3: both POSTs 2xx, one scene, a wallMounted equipmentRack whose rear face is on a wall
 *            plane, no maintenance_access, the ADR-035 invariants hold, and the patch's cabinetPlacements[0]
 *            has rear gap 0.
 *   RA-614d  anonymous GET /design-studio → 200 text/html.
 *   RA-614B1 Tester-run (WALLMOUNT_BROWSER=1): scripts/lib/ebatt-614-wall-mount-browser-leg.ts.
 *
 * Writes: six anon_calc_quota rows per run (five `spatial`, one `equipmentrack`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-614-wall-mount
 * Exit 0 = every leg passed (or RA-614B1 skipped); exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { generate } from "./lib/ebatt-608-generate-shim";
import { wallMountBrowserLeg } from "./lib/ebatt-614-wall-mount-browser-leg";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import type { EquipmentRackProfile } from "../src/lib/calculations/shared/ru-slotting-types";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { checkSceneInvariants, unitFootprint } from "../src/lib/3d/scene-invariants";
import { optimizationInputSchema, type BatteryPlacement } from "../src/lib/spatial/schemas";
import { optimizeLayout } from "../src/lib/spatial/layout-optimizer";
import { intrudesWallUnitZone, type WallUnitFront } from "../src/lib/spatial/wall-mount-rules";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { PowerComponentInput } from "../src/lib/components/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VOLTS = 48;
const TOL_M = 0.001;
/** Today's 48 V wall offset: the IEEE 484 914 mm working space (spec §8.A RA-614b). */
const FLOOR_OFFSET_M = 0.914;
const NOT_TURNED_WIDTH_M = 0.6;
const ROOMS = [
  { length: 5, width: 4, height: 3 },
  { length: 2.4, width: 2.0, height: 2.6 },
  { length: 8, width: 3, height: 3 },
] as const;
const R1 = ROOMS[0];
const OVERFLOW_SLOTS = 3;
/** Copied from verify-ebatt-608-equipment-persist-runtime.ts ID / EQ_FORM (module constants, not exports):
 *  the design verify-dsc-p4-equipment-scene.ts proves feasible, 6 kW / 48 V / n+1 / wall-12u-600. */
const ID = {
  module: "eltek-flatpack-s-48-1800-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
const EQ_FORM: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, profileId: "wall-12u-600", moduleComponentId: ID.module, subrackComponentId: ID.shelf,
  panelQuantities: { [ID.dist]: "1" },
};
/** verify-ebatt-608-equipment-persist-runtime.ts EQ_SOURCE's form fields, with the 5 × 4 × 3 room. */
const GEN_FORM: Partial<FormState> = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
  equipment: EQ_FORM, roomLength: "5", roomWidth: "4", roomHeight: "3", sectorPreset: "balanced",
};
const EXPECTED_CALLS = ["/api/v1/equipment-racks/optimize", "/api/v1/spatial/optimize"];

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-614x — …` / `FAIL  RA-614x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** One anonymous POST /api/v1/spatial/optimize; the parsed result, or null with the status in `detail`. */
async function optimize(body: unknown): Promise<[LayoutOptimizationResult | null, string]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/spatial/optimize`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }, { label: "ebatt-614 POST spatial/optimize" });
  if (r.status !== 200) return [null, `status ${r.status}: ${r.text.slice(0, 200)}`];
  const json = JSON.parse(r.text) as { success?: boolean; result?: LayoutOptimizationResult };
  return json.success === true && json.result ? [json.result, "status 200"] : [null, `success ${String(json.success)}`];
}

const turned = (c: LayoutCandidate): boolean => Math.abs(c.effectiveRackWidth - NOT_TURNED_WIDTH_M) > TOL_M;

/** Rear-flush in the optimizer frame: y = 0 when not turned, x = 0 when turned. */
function rearGap(c: LayoutCandidate, p: { x: number; y: number }): number {
  return turned(c) ? p.x : p.y;
}

const placementOf = (c: LayoutCandidate, p: BatteryPosition): BatteryPlacement =>
  ({ x: p.x, y: p.y, width: c.effectiveRackWidth, depth: c.effectiveRackDepth, height: 1 });

async function legA(): Promise<Check[]> {
  const wall = profile("wall-12u-600");
  const checks: Check[] = [];
  for (const room of ROOMS) {
    const tag = `${room.length} × ${room.width} × ${room.height}`;
    const [result, status] = await optimize(equipmentSpatialBody(room, wall, VOLTS, "balanced"));
    const best = result?.bestCandidate ?? null;
    if (!result || !best) {
      checks.push([`${tag}: 200 with a best candidate`, false, status]);
      continue;
    }
    const p0 = best.positions[0];
    const banned = best.violations.filter((v) => v.placementIndex === 0 && (v.type === "maintenance_access" || v.type === "aisle_width"));
    checks.push(
      [`${tag}: 200, ≥ 1 candidate`, result.candidates.length >= 1, `${status}, ${result.candidates.length} candidates`],
      [`${tag}: position 0 rear-flush`, rearGap(best, p0) <= TOL_M,
        `(${p0.x}, ${p0.y}), effectiveRackWidth ${best.effectiveRackWidth}`],
      [`${tag}: no placementIndex-0 maintenance_access / aisle_width`, banned.length === 0, JSON.stringify(banned)],
      [`${tag}: best.isValid`, best.isValid, JSON.stringify(best.violations)],
    );
  }
  const [result, status] = await optimize(equipmentSpatialBody(R1, wall, VOLTS, "balanced", OVERFLOW_SLOTS));
  const best = result?.bestCandidate ?? null;
  if (!best) return [...checks, [`slotCount ${OVERFLOW_SLOTS}: 200 with a best candidate`, false, status]];
  const front: WallUnitFront = turned(best) ? "east" : "north";
  const cabinet = placementOf(best, best.positions[0]);
  const intruders = best.positions.slice(1).filter((p) => intrudesWallUnitZone(cabinet, front, placementOf(best, p), VOLTS));
  checks.push(
    [`slotCount ${OVERFLOW_SLOTS}: best has ${OVERFLOW_SLOTS} positions`, best.positions.length === OVERFLOW_SLOTS,
      `${status}, ${JSON.stringify(best.positions.map((p) => [p.x, p.y]))}`],
    [`slotCount ${OVERFLOW_SLOTS}: positions 1..2 outside the cabinet's keep-out zone`, intruders.length === 0,
      JSON.stringify(intruders.map((p) => [p.x, p.y]))],
  );
  return checks;
}

async function legB(): Promise<Check[]> {
  const body = equipmentSpatialBody(R1, profile("floor-24u-600"), VOLTS, "balanced");
  const local = optimizeLayout(optimizationInputSchema.parse(body)).bestCandidate?.positions[0];
  const [result, status] = await optimize(body);
  const p0 = result?.bestCandidate?.positions[0];
  const near = (a: number | undefined, b: number | undefined): boolean =>
    a !== undefined && b !== undefined && Math.abs(a - b) <= TOL_M;
  return [
    ["body has no firstUnit key", !("firstUnit" in body), Object.keys(body).join(", ")],
    ["POST 200 with a best candidate", p0 !== undefined, status],
    ["position 0 equals in-process optimizeLayout", near(p0?.x, local?.x) && near(p0?.y, local?.y),
      `live (${p0?.x}, ${p0?.y}), in-process (${local?.x}, ${local?.y})`],
    [`position 0 is (${FLOOR_OFFSET_M}, ${FLOOR_OFFSET_M})`, near(p0?.x, FLOOR_OFFSET_M) && near(p0?.y, FLOOR_OFFSET_M),
      `(${p0?.x}, ${p0?.y})`],
  ];
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-614 GET components" });
  const rows = r.status === 200
    ? (JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []
    : [];
  const checks: Check[] = [["catalogue 200 with rows", rows.length > 0, `status ${r.status}, ${rows.length} rows`]];
  if (rows.length === 0) return checks;
  const [sink, calls] = await generate(GEN_FORM, "ebatt-614-probe", rows);
  const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
  const unit = scene?.cabinets[0];
  const rack = unit?.kind === "equipmentRack" ? unit : null;
  checks.push(
    ["both POSTs 2xx, in order", JSON.stringify(calls.map(([u]) => u)) === JSON.stringify(EXPECTED_CALLS)
      && calls.every(([, s]) => s >= 200 && s < 300), JSON.stringify(calls)],
    ["no error message", sink.errors.length === 0, JSON.stringify(sink.errors)],
    ["exactly one scene with an equipmentRack unit", rack !== null, `scenes ${sink.scenes.length}, kind ${unit?.kind}`],
  );
  if (!scene || !rack) return checks;
  const [x0, , z0] = unitFootprint(rack);
  const planeGap = rack.rotation === 0 ? Math.abs(z0 + scene.room.width / 2) : Math.abs(x0 + scene.room.length / 2);
  const placements = sink.patches.at(-1)?.cabinetPlacements as BatteryPosition[] | undefined;
  const corner = placements?.[0];
  // The optimizer corner's rear gap: y when drawn at rotation 0 (rear on y = 0), x when quarter-turned (x = 0).
  const cornerGap = corner ? (rack.rotation === 0 ? corner.y : corner.x) : Number.NaN;
  const issues = checkSceneInvariants(scene, { count: 1 });
  const maintenance = rack.violations.filter((v) => v.type === "maintenance_access");
  checks.push(
    ["elevation.wallMounted", rack.elevation.wallMounted === true],
    ["rear face on a wall plane", planeGap <= TOL_M, `rotation ${rack.rotation.toFixed(4)}, footprint x0 ${x0.toFixed(4)}, z0 ${z0.toFixed(4)}`],
    ["no maintenance_access violation", maintenance.length === 0, JSON.stringify(maintenance)],
    ["checkSceneInvariants = []", issues.length === 0, JSON.stringify(issues)],
    ["patch cabinetPlacements[0] rear gap 0", cornerGap <= TOL_M,
      `${sink.patches.length} patches, corner ${JSON.stringify(corner && [corner.x, corner.y])}`],
  );
  return checks;
}

async function legD(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-614 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-614 §8.A wall-mount probe against ${BASE_URL}`);
  await leg("RA-614a", "the live optimize route hangs a wall-12u-600 cabinet rear-flush in three rooms, and keeps overflow units clear", legA);
  await leg("RA-614b", "a floor-24u-600 body has no firstUnit and the live route places it as the battery engine does", legB);
  await leg("RA-614c", "the client's equipment generate path commits the wall cabinet with its rear face on a wall plane", legC);
  await leg("RA-614d", "anonymous GET /design-studio returns 200 text/html", legD);
  if (process.env.WALLMOUNT_BROWSER === "1") {
    const result = await wallMountBrowserLeg(BASE_URL).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-614B1  ${result.skip}`);
    else await leg("RA-614B1", "browser: Generate → Rack 3D and Plan View captures written", async () => result.checks);
  } else {
    console.log("SKIP  RA-614B1  set WALLMOUNT_BROWSER=1");
  }
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-614 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-614 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
