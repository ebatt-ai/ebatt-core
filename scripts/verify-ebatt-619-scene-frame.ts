/**
 * EBATT-619 §8.A Runtime Acceptance (#1505): every mode's committed scene draws each unit on the footprint the
 * live spatial route validated, on a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated
 * by e2e-runtime-acceptance.yml). Each leg sends the client's own request body to the live route and bridges the
 * live result with the production bridge (RA-605/606); RA-619d runs the client's generate path (608 shim).
 *
 * onSlot(scene, slots), per unit by rackId: unitFootprint(unit) + (L/2, W/2) is centred on [p.x, p.x + effW] ×
 * [p.y, p.y + effD] and inside it (±1 mm); a unit that fills its slot also has sceneToRoomPlan xM/yM = p.x/p.y.
 *
 * Legs (browser-free; every POST anonymous: no Origin, no Cookie, no retry): RA-619a cabinet mode (declared: EBATT-632; 5 × 4 × 3,
 * 600 × 800 cabinet, 48 V; rotation 0 iff eff width 0.6); RA-619b open rack (racks/optimize → frame from
 * /api/v1/cabinets?is_open_frame=true → spatial); RA-619c DC (row 12956; charger plan corner = optimizer corner);
 * RA-619d equipment generate, floor-24u-600 and wall-12u-600; RA-619e overflow battery cabinets (floor-42u-800, declared: EBATT-632);
 * RA-619f GET /design-studio → 200 text/html.
 *
 * Writes: nine anon_calc_quota rows per run (six `spatial`, three `equipmentrack`), each under a fresh anon id.
 * racks/optimize is anonymous and unmetered. Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-619-scene-frame
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { generate } from "./lib/ebatt-608-generate-shim";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import type { RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";
import type { RackConfigResult } from "../src/lib/calculations/shared/rack-config-types";
import { buildOptimizeBody } from "../src/app/room-layout-3d/sector-wiring";
import { buildRackOptimizeBody, deriveRackSpatialInputs, type ValidatedRackInputs } from "../src/app/room-layout-3d/rack-mode";
import { deriveDcSpatialInputs } from "../src/app/room-layout-3d/dc-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import {
  INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, validateEquipmentDesignForm, type EquipmentFormState,
} from "../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { bridgeRackCandidateToScene } from "../src/lib/3d/rack-scene-bridge";
import { bridgeDcCandidateToScene } from "../src/lib/3d/dc-scene-bridge";
import { bridgeEquipmentElevationToScene, equipmentSlotM } from "../src/lib/3d/equipment-scene-bridge";
import {
  fitBatteriesBelowEquipment, overflowCabinetTemplate, withBatteriesInCabinet, withOverflowCabinets,
} from "../src/lib/3d/battery-in-cabinet";
import { unitFootprint } from "../src/lib/3d/scene-invariants";
import { sceneToRoomPlan } from "../src/lib/3d/scene-to-room-plan";
import { footprintOf } from "../src/lib/3d/placement-overrides";
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { CabinetRow } from "../src/lib/cabinets/types";
import type { DcRecommendedSystemPayload } from "../src/lib/dc-systems/types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { BatteryPosition, LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VOLTS = 48;
const PRESET = "balanced"; // INITIAL_FORM.sectorPreset (DesignFormPanel.tsx), not imported: a React module
const TOL_M = 0.001;
const R5 = { length: 5, width: 4, height: 3 };
const R8 = { length: 8, width: 6, height: 3 };
/** The cabinet-mode 600 × 800 cabinet (spec §3 step 1), as cabinetRowToTemplate would build it. */
const CABINET_600x800: CabinetTemplate = { name: "ebatt-619 600 × 800 cabinet", type: "floor_standing", width: 600, height: 2000, depth: 800, wall_thickness: 2 };
const CABINET_BATTERY_MM = { width: 137, height: 213, depth: 228 };
/** verify-rack-mode-runtime.ts J1 battery: 210 × 175 × 260 mm, 25 kg, 110 blocks; room 8 × 6 × 3. */
const RACK_INPUTS: ValidatedRackInputs = { roomLength: 8, roomWidth: 6, roomHeight: 3, batteryWidthMm: 210,
  batteryDepthMm: 175, batteryHeightMm: 260, batteryCount: 110, batteryWeightKg: 25 };
/** Copy of scene-golden-inputs.ts DC_REC (dc_systems row 12956; not exported before Sprint 3). */
const DC_REC: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750, chargerEnclosureHeightMm: 2100,
    chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600, chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44", chargerInputSupply: 3, chargerInputMcbPolesCount: 3,
    chargerInputMcbPolesRating: 40, vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037, totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08, typicalHeatLoadW: 1234, footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1, deliveryCostFactor: 1.05, estimatedLandedCost: 40425,
  landedCostCurrency: "AUD", reviewStatus: "unreviewed", dataVintage: "2019-2020", priceIndicative: true,
};
/** verify-ebatt-614-wall-mount.ts GEN_FORM (6 kW / 48 V / n+1, 5 × 4 × 3), with the profile varied. */
const ID = { module: "eltek-flatpack-s-48-1800-he", shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single" } as const;
const genForm = (profileId: string): Partial<FormState> => ({
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId, moduleComponentId: ID.module, subrackComponentId: ID.shelf,
    panelQuantities: { [ID.dist]: "1" } },
  roomLength: "5", roomWidth: "4", roomHeight: "3", sectorPreset: PRESET,
});
const EXPECTED_CALLS = ["/api/v1/equipment-racks/optimize", "/api/v1/spatial/optimize"];
/** verify-ebatt-606 RA-606c: floor-42u-800; under data-centre clearances the four 12 V blocks fill the space below the
 *  equipment and the rest of the string (1 on the live elevation) overflows into one cabinet (BUGFIX-1655 split string). */
const OVERFLOW_EQ: EquipmentFormState = { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6",
  voltageDc: String(VOLTS), redundancy: "n+1", batteriesInCabinet: true, batteryChemistry: "VRLA" };
const OVERFLOW_BATTERY_FORM = { batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "4", batteryNominalVoltage: "12" };
const DATA_CENTRE_CL: typeof DEFAULT_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15,
  shelf_thickness: 10, between_cabinets: 10 };
const BLOCK_NOMINAL_V = 12;

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string } }
/** The validated slots: the optimizer corners and the placed (quarter-turn-aware) slot dims. */
interface Slots { positions: readonly BatteryPosition[]; effW: number; effD: number }

let failures = 0;
const rows: PowerComponentInput[] = [];

/** One `PASS  RA-619x — …` / `FAIL  RA-619x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** One anonymous request (no Origin, no Cookie, no retry); the parsed envelope, or null for a non-JSON body. */
async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; env: Envelope<T> | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, body === undefined ? undefined : {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }, { label: `ebatt-619 ${method} ${path}`, retries: 0 });
  try {
    return { status: r.status, env: JSON.parse(r.text) as Envelope<T> };
  } catch {
    return { status: r.status, env: null };
  }
}

/** POST /api/v1/spatial/optimize → [result, best candidate, status check]. */
async function spatial(body: unknown): Promise<[LayoutOptimizationResult | null, LayoutCandidate | null, Check]> {
  const { status, env } = await call<LayoutOptimizationResult>("POST", "/api/v1/spatial/optimize", body);
  const result = status === 200 && env?.success === true && env.result ? env.result : null;
  const best = result ? result.bestCandidate ?? result.candidates[0] ?? null : null;
  return [result, best, ["spatial/optimize 200 with ≥ 1 candidate", best !== null,
    `status ${status}${env?.error?.message ? `: ${env.error.message}` : ""}, ${result?.candidates.length ?? 0} candidates`]];
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_M;
const show = (v: number[]): string => v.map((n) => n.toFixed(3)).join(", ");
const slotsOf = (c: LayoutCandidate): Slots => ({ positions: c.positions, effW: c.effectiveRackWidth, effD: c.effectiveRackDepth });

/** Per unit: drawn footprint centred on and inside its validated slot; slot-filling ⇒ plan corner = optimizer corner. */
function onSlot(scene: SceneData, slots: Slots): Check[] {
  const byId = new Map(slots.positions.map((p) => [p.rackId, p]));
  const plan = new Map(sceneToRoomPlan(scene).cabinets.map((c) => [c.rackId, c]));
  const [hl, hw] = [scene.room.length / 2, scene.room.width / 2];
  const checks: Check[] = [["scene has ≥ 1 unit", scene.cabinets.length > 0, `${scene.cabinets.length} units`]];
  for (const u of scene.cabinets) {
    const p = byId.get(u.rackId);
    if (!p) { checks.push([`${u.rackId} has a validated position`, false]); continue; }
    const [x0, x1, z0, z1] = unitFootprint(u);
    const d = [x0 + hl, x1 + hl, z0 + hw, z1 + hw];
    const s = [p.x, p.x + slots.effW, p.y, p.y + slots.effD];
    const centred = near(d[0] + d[1], s[0] + s[1]) && near(d[2] + d[3], s[2] + s[3]);
    const inside = d[0] >= s[0] - TOL_M && d[1] <= s[1] + TOL_M && d[2] >= s[2] - TOL_M && d[3] <= s[3] + TOL_M;
    const fp = footprintOf(u);
    const fills = near(fp.width, slots.effW) && near(fp.depth, slots.effD);
    const pl = plan.get(u.rackId);
    const planOk = !fills || (pl !== undefined && near(pl.xM, p.x) && near(pl.yM, p.y));
    checks.push([`${u.rackId} (${u.kind}) centred in and inside its slot${fills ? "; plan corner = optimizer corner" : " (smaller than its slot)"}`,
      centred && inside && planOk, `drawn [${show(d)}], slot [${show(s)}]${fills ? `, plan (${show([pl?.xM ?? NaN, pl?.yM ?? NaN])})` : ""}`]);
  }
  return checks;
}

/** The W / plan-N gaps of a unit's drawn plan footprint, mm (informational: 914 at 48 V when the corner is 0.914). */
function gapsMm(scene: SceneData, rackId: string): string {
  const pl = sceneToRoomPlan(scene).cabinets.find((c) => c.rackId === rackId);
  return pl ? `W ${Math.round(pl.xM * 1000)} mm, N ${Math.round(pl.yM * 1000)} mm` : "no plan unit";
}

async function legA(): Promise<Check[]> {
  const body = buildOptimizeBody({ room: R5, batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 0.213, batteryCount: 2,
    systemVoltage: VOLTS, sectorPreset: PRESET, enclosed: true });
  const [result, best, st] = await spatial(body);
  if (!result || !best) return [st];
  const scene = bridgeCandidateToScene(best, R5, CABINET_BATTERY_MM, 8, result.roomAnalysis, CABINET_600x800);
  const rotation = near(best.effectiveRackWidth, 0.6) ? 0 : Math.PI / 2;
  const p0 = best.positions[0];
  return [st, ...onSlot(scene, slotsOf(best)),
    [`every unit at rotation ${rotation.toFixed(4)} (eff ${best.effectiveRackWidth} × ${best.effectiveRackDepth})`,
      scene.cabinets.every((u) => u.rotation === rotation), scene.cabinets.map((u) => u.rotation.toFixed(4)).join(", ")],
    ["positions[0] (informational)", true, `(${p0.x}, ${p0.y}); drawn ${gapsMm(scene, p0.rackId)}`]];
}

async function legB(): Promise<Check[]> {
  const racks = await call<RackConfigResult>("POST", "/api/v1/racks/optimize", buildRackOptimizeBody(RACK_INPUTS, VOLTS, PRESET));
  const config = racks.env?.result?.candidates[0];
  const checks: Check[] = [["racks/optimize 200 with ≥ 1 config", racks.status === 200 && config !== undefined,
    `status ${racks.status}, frame ${config?.frameId}`]];
  if (!config) return checks;
  const cat = await call<{ cabinets?: CabinetRow[] }>("GET", "/api/v1/cabinets?is_open_frame=true");
  const frame = cat.env?.result?.cabinets?.find((r) => r.id === config.frameId);
  checks.push(["GET cabinets?is_open_frame=true 200 holding the config's frame", cat.status === 200 && frame !== undefined,
    `status ${cat.status}`]);
  if (!frame) return checks;
  const [result, best, st] = await spatial(buildOptimizeBody(deriveRackSpatialInputs(config, frame, RACK_INPUTS, VOLTS, PRESET)));
  checks.push(st);
  if (!result || !best) return checks;
  const room = { length: RACK_INPUTS.roomLength, width: RACK_INPUTS.roomWidth, height: RACK_INPUTS.roomHeight };
  const battery = { width: RACK_INPUTS.batteryWidthMm, height: RACK_INPUTS.batteryHeightMm, depth: RACK_INPUTS.batteryDepthMm };
  const scene = bridgeRackCandidateToScene(best, room, battery, RACK_INPUTS.batteryCount, result.roomAnalysis, config, frame);
  return [...checks, ...onSlot(scene, slotsOf(best))];
}

async function legC(): Promise<Check[]> {
  const body = buildOptimizeBody(deriveDcSpatialInputs(DC_REC, { roomLength: 8, roomWidth: 6, roomHeight: 3 }, PRESET));
  const [result, best, st] = await spatial(body);
  if (!result || !best) return [st];
  const scene = bridgeDcCandidateToScene(best, R8, DC_REC, result.roomAnalysis);
  const plan = sceneToRoomPlan(scene).cabinets;
  const charger = scene.cabinets.find((u) => u.kind === "dcEnclosure" && u.role === "charger");
  const cp = best.positions.find((p) => p.rackId === charger?.rackId);
  const cpl = plan.find((c) => c.rackId === charger?.rackId);
  return [st, ...onSlot(scene, slotsOf(best)),
    ["charger plan corner = its optimizer corner", cp !== undefined && cpl !== undefined && near(cpl.xM, cp.x) && near(cpl.yM, cp.y),
      `optimizer (${cp?.x}, ${cp?.y}), plan (${cpl?.xM}, ${cpl?.yM})`],
    ["two enclosures drawn (charger + battery)", scene.cabinets.length === 2, scene.cabinets.map((u) => u.rackId).join(", ")]];
}

async function legD(): Promise<Check[]> {
  const cat = await call<{ components?: PowerComponentInput[] }>("GET", "/api/v1/components?review_status=all");
  rows.push(...(cat.env?.result?.components ?? []));
  const checks: Check[] = [["components 200 with rows", cat.status === 200 && rows.length > 0, `status ${cat.status}, ${rows.length} rows`]];
  if (rows.length === 0) return checks;
  for (const id of ["floor-24u-600", "wall-12u-600"]) {
    const [sink, calls] = await generate(genForm(id), "ebatt-619-probe", rows);
    const scene = sink.scenes.length === 1 ? sink.scenes[0] : null;
    const placements = sink.patches.at(-1)?.cabinetPlacements as BatteryPosition[] | undefined;
    checks.push(
      [`${id}: both POSTs 2xx, in order`, JSON.stringify(calls.map(([u]) => u)) === JSON.stringify(EXPECTED_CALLS)
        && calls.every(([, s]) => s >= 200 && s < 300), JSON.stringify(calls)],
      [`${id}: no error message`, sink.errors.length === 0, JSON.stringify(sink.errors)],
      [`${id}: exactly one committed scene with captured cabinetPlacements`, scene !== null && (placements?.length ?? 0) > 0,
        `scenes ${sink.scenes.length}, patches ${sink.patches.length}`],
    );
    const unit = scene?.cabinets[0];
    if (!scene || !placements || !unit) continue;
    const prof = EQUIPMENT_RACK_PROFILES.find((r) => r.id === id);
    if (!prof) throw new Error(`profile ${id} missing from EQUIPMENT_RACK_PROFILES`);
    const slot = equipmentSlotM(prof);
    const turned = Math.abs(Math.sin(unit.rotation)) > 0.5;
    const slots: Slots = { positions: placements, effW: turned ? slot.depthM : slot.widthM, effD: turned ? slot.widthM : slot.depthM };
    checks.push(...onSlot(scene, slots).map(([l, ok, d]): Check => [`${id}: ${l}`, ok, d]),
      [`${id}: drawn gaps (informational)`, true, `corner (${placements[0].x}, ${placements[0].y}); ${gapsMm(scene, unit.rackId)}`]);
  }
  return checks;
}

async function legE(): Promise<Check[]> {
  if (rows.length === 0) return [["component rows from RA-619d", false, "skipped: RA-619d read no rows"]];
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: OVERFLOW_EQ }, rows);
  const bic = inCabinetBatteryInputs({ ...OVERFLOW_BATTERY_FORM, equipment: OVERFLOW_EQ });
  if (!v.ok || !bic?.ok) return [["design and battery inputs valid", false, `${v.ok ? "" : v.error} ${bic && !bic.ok ? bic.error : ""}`]];
  const ru = await call<RuSlottingResult>("POST", "/api/v1/equipment-racks/optimize", v.inputs.body);
  const el = ru.env?.result?.candidates[0];
  if (ru.status !== 200 || !el) return [["equipment-racks/optimize 200 with candidates[0]", false, `status ${ru.status}`]];
  const fit = fitBatteriesBelowEquipment({
    profile: v.inputs.profile, occupiedStartRus: el.slots.map((s) => s.startRu), equipmentWeightKg: el.totalWeightKg,
    battery: bic.battery, clearances: DATA_CENTRE_CL, required: bic.required, stringSize: bic.stringSize,
    stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry });
  const [result, , st] = await spatial(equipmentSpatialBody(R8, v.inputs.profile, VOLTS, PRESET, 2, undefined, true));
  const c = result?.candidates.find((k) => k.positions.length === 2);
  if (!result || !c) return [st, ["a 2-position candidate", false, JSON.stringify(result?.candidates.map((k) => k.positions.length))]];
  // The client's rebridge composition (equipment-generate.ts commitEquipmentScene; verify-ebatt-606 compose).
  const base = bridgeEquipmentElevationToScene(c, R8, el, v.inputs.profile, v.inputs.components, result.roomAnalysis,
    v.inputs.body.demand.derived);
  const withFit = withBatteriesInCabinet(base, fit, bic.battery, DATA_CENTRE_CL, BLOCK_NOMINAL_V);
  const scene = withOverflowCabinets(withFit, c, R8, result.roomAnalysis, bic.battery, overflowCabinetTemplate(v.inputs.profile), DATA_CENTRE_CL);
  const overflow = scene.cabinets.filter((u) => u.kind === "cabinet").length;
  return [st, ["≥ 1 overflow battery cabinet", overflow >= 1, `fit overflow ${fit.overflow}, ${overflow} cabinets`],
    ...onSlot(scene, slotsOf(c))];
}

async function legF(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-619 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-619 §8.A scene-frame probe against ${BASE_URL}`);
  await leg("RA-619a", "cabinet mode draws every cabinet on its validated slot, turned only when the optimizer turned it", legA);
  await leg("RA-619b", "open-rack mode draws every rack on its validated slot", legB);
  await leg("RA-619c", "DC mode: the charger fills its slot, the battery enclosure is centred in its slot", legC);
  await leg("RA-619d", "the client's equipment generate path draws floor and wall cabinets on their validated slots", legD);
  await leg("RA-619e", "overflow battery cabinets are drawn on their validated slots", legE);
  await leg("RA-619f", "anonymous GET /design-studio returns 200 text/html", legF);
  console.log(failures > 0 ? `${failures} leg(s) failed` : "all EBATT-619 legs passed");
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-619 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
