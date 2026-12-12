/**
 * EBATT-606 §8.A Runtime Acceptance: batteries in the equipment cabinet, below the power electronics,
 * on a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml). Like RA-602 (scripts/verify-eq3d-rack-depth.ts), it sends the bodies the
 * client builds, with the client's own modules (equipment-mode.ts, equipment-generate.ts's
 * equipmentSpatialBody, battery-in-cabinet.ts, equipment-scene-bridge.ts, scene-invariants.ts,
 * bom-generator.ts, equipment-rack-geometry.ts, project-equipment-rack.ts), to the live routes over the
 * live 0080/0083 rows. It never imports DesignFormPanel.tsx (a "use client" React module): the two
 * clearance presets it needs are declared locally below.
 *
 * Design (spec §8.A): room 8 × 6 × 3 m; floor-42u-800, 6 kW, 48 V DC, n+1, module and sub-rack Auto;
 * "Batteries in this cabinet" ticked, VRLA; four 173 × 330 × 220 mm 12 V blocks, 30 kg each.
 *
 * Legs (browser-free and anonymous only: no seed, no session cookie; the three metered POSTs send
 * content-type JSON, NO Origin and NO Cookie, so each mints a fresh anon id; retries stay 0):
 *   RA-606a  GET /api/v1/components?review_status=all → 200 with ≥ 1 rectifier_module at 48 V and a
 *            compatible subrack; validateEquipmentDesignForm on the design → ok.
 *   RA-606b  POST /api/v1/equipment-racks/optimize → 200, candidates[0]; L = its lowest startRu.
 *            inCabinetBatteryInputs → stringSize 4 from the voltage (operator amendment). The fit under
 *            the form-default clearances: zone (L − 1) × 44.45 mm, ≥ 2 tiers, 2 across, 1 deep, count 4
 *            as [2, 2], limit "none", whole strings, ≥ 180 mm above the terminals, notes [vrlaH2Note(4)].
 *            POST /api/v1/spatial/optimize with equipmentSpatialBody(…, 1) → 200, ≥ 1 candidate. The
 *            client's rebridge composition (equipment-generate.ts) commits 1 unit with tiers [2, 2] and
 *            no invariant failure; the meshes hold 2 shelves and 4 blocks below the lowest slot with
 *            180 mm to spare; the BOM lists the in-cabinet battery line (4) and shelf line (2).
 *   RA-606c  The same elevation (no second RU POST) under the data-centre clearances: the one string of 4
 *            does not fit whole, so (BUGFIX-1655) it is split: count = capacity (0 < c < 4), "split-string",
 *            splitBlocks c, limit "height", overflow 4 − c in 1 battery cabinet; POST
 *            /api/v1/spatial/optimize with the declared (EBATT-632) equipmentSpatialBody(…, 2) → 200 with a 2-position
 *            candidate; the composed scene holds the rack and 1 battery cabinet of 4 − c; the BOM lists the
 *            in-cabinet battery line (c), the cabinet (1), "Battery (in battery cabinets)" (4 − c) and one
 *            "cable" link line; the sizing sentence ends "; 4 − c in 1 separate cabinet".
 *   RA-606d  E-01: projectEquipmentRack on the RA-606b scene has 6 more rects than the same scene
 *            without batteries and a "Batteries: 4 blocks on 2 shelves" caption.
 *
 * Writes: three anon_calc_quota rows per run (one `equipmentrack`, two `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-606-batteries-in-cabinet
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed, with the observed fit).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, modulesForVoltage, validateEquipmentDesignForm,
  type EquipmentFormState, type ValidatedEquipmentInputs,
} from "../src/app/room-layout-3d/equipment-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import {
  fitBatteriesBelowEquipment, overflowCabinetCount, overflowCabinetTemplate, vrlaH2Note, withBatteriesInCabinet,
  withOverflowCabinets, type InCabinetBattery, type InCabinetFit,
} from "../src/lib/3d/battery-in-cabinet";
import { inCabinetSizingSentence, SPLIT_STRING_LINK_DESCRIPTION } from "../src/lib/3d/bom-battery-in-cabinet";
import { generateBom } from "../src/lib/3d/bom-generator";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import { equipmentRackMeshes, slotSpanM } from "../src/lib/3d/equipment-rack-geometry";
import { equipmentDrawingInputsFromScene, projectEquipmentRack } from "../src/lib/drawings/project-equipment-rack";
import type { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import { RU_MM, type RackElevation, type RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const ROOM = { length: 8, width: 6, height: 3 };
const VOLTAGE_DC = 48;
const SECTOR_PRESET = "balanced"; // INITIAL_FORM.sectorPreset (DesignFormPanel.tsx), not imported: a React module
const EQUIPMENT: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6", voltageDc: String(VOLTAGE_DC),
  redundancy: "n+1", batteriesInCabinet: true, batteryChemistry: "VRLA",
};
/** A typical 12 V 100 Ah-class AGM VRLA block envelope (fixture constants, NOT a catalogue row). The
 *  picker's axes: width across the rack, depth (length) front to back. */
const BATTERY_FORM = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "4", batteryNominalVoltage: "12",
};
type Clearances = typeof DEFAULT_CLEARANCES;
/** CLEARANCE_PRESETS.custom = DEFAULT_CLEARANCES, the form default (DesignFormPanel.tsx:39-43, mm). */
const DEFAULT_CL: Clearances = {
  rear: 25, side: 25, above_terminals: 180, between_blocks: 10, shelf_thickness: 10, between_cabinets: 10,
};
/** CLEARANCE_PRESETS.data_centre plus the client's fixed between_cabinets (RoomLayout3DClient currentClearances). */
const DATA_CENTRE_CL: Clearances = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const BLOCK_NOMINAL_V = 12;
const REQUIRED = 4;
/** RU zone heights are integer RUs × 44.45 mm in floating point: compare within a micrometre. */
const MM_TOL = 1e-6;
const M_TOL = 1e-9;

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string; type?: string } }

let failures = 0;
const rows: PowerComponentInput[] = [];
let validated: ValidatedEquipmentInputs | null = null;
let bic: Extract<ReturnType<typeof inCabinetBatteryInputs>, { ok: true }> | null = null;
let elevation: RackElevation | null = null;
let sceneB: SceneData | null = null;
let plainB: SceneData | null = null;

/** One `PASS  RA-606x — …` / `FAIL  RA-606x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

async function postJson<T>(path: string, body: unknown, label: string): Promise<{ status: number; env: Envelope<T> | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { label, retries: 0, timeoutMs: TIMEOUT_MS });
  return { status: r.status, env: parseEnvelope<T>(r.text) };
}

/** JSON envelope or null: a non-JSON body (an HTML 500 page) is reported by the leg's status check,
 *  never thrown out of main. */
function parseEnvelope<T>(text: string): Envelope<T> | null {
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return null;
  }
}

function statusDetail(status: number, env: Envelope<unknown> | null): string {
  return `got ${status}${env?.error?.message ? `: ${env.error.message}` : ""}`;
}

const lowestRu = (el: RackElevation): number => Math.min(...el.slots.map((s) => s.startRu));

/** The observed fit, printed on every fit check so a literal mismatch is diagnosable from the CI log (F6.1). */
function observed(el: RackElevation, f: InCabinetFit): string {
  return `L ${lowestRu(el)}, zoneHeightMm ${f.zoneHeightMm}, tiersMax ${f.tiersMax}, blocksAcross ${f.blocksAcross}, ` +
    `blocksDeep ${f.blocksDeep}, perTierMax ${f.perTierMax}, count ${f.count}, perTier ${JSON.stringify(f.perTier)}, ` +
    `capacity ${f.capacity}, limitingFactor ${f.limitingFactor}, stringIntegrity ${f.stringIntegrity}, ` +
    `splitBlocks ${f.splitBlocks}, overflow ${f.overflow}`;
}

/** The fit the client's runEquipmentGeneratePath computes from the elevation (equipment-generate.ts). */
function fitFor(el: RackElevation, clearances: Clearances): InCabinetFit {
  if (!validated || !bic) throw new Error("no validated design or battery inputs");
  return fitBatteriesBelowEquipment({
    profile: validated.profile, occupiedStartRus: el.slots.map((s) => s.startRu), equipmentWeightKg: el.totalWeightKg,
    battery: bic.battery, clearances, required: bic.required, stringSize: bic.stringSize,
    stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry,
  });
}

/** The client's rebridge closure (equipment-generate.ts commitEquipmentScene), with the chosen candidate. */
function compose(r: LayoutOptimizationResult, fit: InCabinetFit | null, b: InCabinetBattery, clearances: Clearances): SceneData {
  if (!validated || !elevation) throw new Error("no validated design or elevation");
  const c: LayoutCandidate = r.bestCandidate ?? r.candidates[0];
  const scene = bridgeEquipmentElevationToScene(c, ROOM, elevation, validated.profile, validated.components,
    r.roomAnalysis, validated.body.demand.derived);
  if (!fit) return scene;
  const withFit = withBatteriesInCabinet(scene, fit, b, clearances, BLOCK_NOMINAL_V);
  return withOverflowCabinets(withFit, c, ROOM, r.roomAnalysis, b, overflowCabinetTemplate(validated.profile), clearances);
}

async function spatialPost(slotCount: number, label: string): Promise<{ status: number; env: Envelope<LayoutOptimizationResult> | null }> {
  if (!validated) throw new Error("no validated design");
  return postJson<LayoutOptimizationResult>("/api/v1/spatial/optimize",
    equipmentSpatialBody(ROOM, validated.profile, VOLTAGE_DC, SECTOR_PRESET, slotCount, undefined, true), label);
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined,
    { label: "ebatt-606 GET components", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["status 200", false, `got ${r.status}`]];
  rows.push(...(parseEnvelope<{ components?: PowerComponentInput[] }>(r.text)?.result?.components ?? []));
  const modules = modulesForVoltage(rows, VOLTAGE_DC);
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: EQUIPMENT }, rows);
  if (v.ok) validated = v.inputs;
  const subrack = v.ok ? v.inputs.components.find((c) => c.component_type === "subrack") : undefined;
  return [
    ["status 200", true],
    [`≥ 1 rectifier_module at voltage_dc ${VOLTAGE_DC}`, modules.length >= 1, modules.map((m) => m.id).join(", ")],
    ["validateEquipmentDesignForm ok (Auto module and a compatible sub-rack)", v.ok && subrack !== undefined,
      v.ok ? `module ${v.inputs.body.demand.derived?.moduleComponentId}, subrack ${subrack?.id}` : v.error],
  ];
}

async function legB(): Promise<Check[]> {
  if (!validated) return [["validated design", false, "skipped: RA-606a failed"]];
  const parsed = inCabinetBatteryInputs({ ...BATTERY_FORM, equipment: EQUIPMENT });
  if (!parsed?.ok) return [["inCabinetBatteryInputs ok", false, parsed ? parsed.error : "null: box not ticked"]];
  bic = parsed;
  const rack = await postJson<RuSlottingResult>("/api/v1/equipment-racks/optimize", validated.body, "ebatt-606 POST equipment-racks");
  const el = rack.env?.result?.candidates[0];
  if (rack.status !== 200 || !el) return [["equipment-racks/optimize 200 with candidates[0]", false, statusDetail(rack.status, rack.env)]];
  elevation = el;
  const f = fitFor(el, DEFAULT_CL);
  const obs = observed(el, f);
  const sp = await spatialPost(1, "ebatt-606 POST spatial (1 slot)");
  const n = sp.env?.result?.candidates.length ?? 0;
  const checks: Check[] = [
    ["equipment-racks/optimize 200 with candidates[0]", true, `L ${lowestRu(el)}`],
    ["stringSize 4 from the voltage (48 V / 12 V), 4 required", bic.stringSize === 4 &&
      bic.stringSizeSource === "voltage" && bic.required === REQUIRED, `got ${bic.stringSize} ${bic.stringSizeSource}`],
    ["zoneHeightMm = (L − 1) × 44.45", Math.abs(f.zoneHeightMm - (lowestRu(el) - 1) * RU_MM) <= MM_TOL, obs],
    ["tiersMax ≥ 2, 2 across, 1 deep", f.tiersMax >= 2 && f.blocksAcross === 2 && f.blocksDeep === 1, obs],
    ["count 4 as perTier [2, 2]", f.count === 4 && JSON.stringify(f.perTier) === "[2,2]", obs],
    ['limitingFactor "none", "whole-strings"', f.limitingFactor === "none" && f.stringIntegrity === "whole-strings", obs],
    ["clearAboveMm ≥ 180", f.clearAboveMm >= DEFAULT_CL.above_terminals, `got ${f.clearAboveMm}`],
    ["notes = [vrlaH2Note(4)]", JSON.stringify(f.notes) === JSON.stringify([vrlaH2Note(4)]), JSON.stringify(f.notes)],
    ["spatial/optimize (1 slot) 200 with ≥ 1 candidate", sp.status === 200 && n >= 1, `${statusDetail(sp.status, sp.env)}, ${n} candidates`],
  ];
  const result = sp.env?.result;
  if (sp.status !== 200 || !result || n === 0) return checks;
  sceneB = compose(result, f, bic.battery, DEFAULT_CL);
  plainB = compose(result, null, bic.battery, DEFAULT_CL); // the same scene with the box unticked (RA-606d)
  return [...checks, ...sceneChecksB(sceneB)];
}

/** RA-606b scene, meshes and BOM checks on the composed in-cabinet scene. */
function sceneChecksB(scene: SceneData): Check[] {
  const unit = scene.cabinets.find((u) => u.kind === "equipmentRack");
  const el = unit?.kind === "equipmentRack" ? unit.elevation : null;
  const invariants = checkSceneInvariants(scene, { count: 1 });
  const meshes = el && unit?.kind === "equipmentRack" ? equipmentRackMeshes(el, { compliant: unit.isCompliant }) : [];
  const shelves = meshes.filter((m) => m.key.startsWith("battery-shelf-"));
  const blocks = meshes.filter((m) => m.key.startsWith("battery-") && !m.key.startsWith("battery-shelf-"));
  const topBlock = Math.max(...blocks.map((m) => m.position[1] + m.size[1] / 2));
  const lowestSlot = el ? Math.min(...el.slots.map((s) => slotSpanM(el, s).y0)) : NaN;
  const lines = generateBom(scene).lineItems;
  const bat = lines.find((l) => l.description === "Battery (in equipment cabinet) — 2 tiers below the equipment");
  const shelf = lines.find((l) => l.description === "19-inch fixed battery shelf, rated 100 kg (in equipment cabinet)");
  return [
    ["scene: exactly 1 unit, the equipmentRack, tiers [2, 2]",
      scene.cabinets.length === 1 && JSON.stringify(el?.batteryTiers?.perTier) === "[2,2]",
      `${scene.cabinets.map((u) => u.kind).join(", ")}; perTier ${JSON.stringify(el?.batteryTiers?.perTier ?? null)}`],
    ["checkSceneInvariants(scene, { count: 1 }) === []", invariants.length === 0, invariants.join("; ")],
    ["meshes: 2 battery-shelf- and 4 battery blocks", shelves.length === 2 && blocks.length === 4,
      `${shelves.length} shelves, ${blocks.length} blocks`],
    ["top block top + 0.18 m ≤ lowest slot bottom", topBlock + DEFAULT_CL.above_terminals / 1000 <= lowestSlot + M_TOL,
      `top ${topBlock}, lowest slot ${lowestSlot}`],
    ["BOM: in-cabinet battery line qty 4", bat?.quantity === 4, JSON.stringify(bat ?? null)],
    ["BOM: 19-inch shelf line qty 2", shelf?.quantity === 2, JSON.stringify(shelf ?? null)],
  ];
}

async function legC(): Promise<Check[]> {
  if (!validated || !elevation || !bic) return [["elevation from b", false, "skipped: RA-606b failed before the fit"]];
  const { battery } = bic;
  const f = fitFor(elevation, DATA_CENTRE_CL);
  const obs = observed(elevation, f);
  const template = overflowCabinetTemplate(validated.profile);
  const k = overflowCabinetCount(template, battery, f.overflow, DATA_CENTRE_CL);
  const sp = await spatialPost(1 + k, "ebatt-606 POST spatial (1 + k slots)");
  const result = sp.env?.result;
  const twoPos = (result?.candidates ?? []).some((c) => c.positions.length === 2);
  const c = f.capacity;
  const rest = REQUIRED - c;
  const checks: Check[] = [
    // BUGFIX-1655: the space is filled and the one string is split; c is printed in obs (3 at L 42).
    ["precondition: 0 < capacity < 4", c > 0 && c < REQUIRED, obs],
    ['count = capacity, "split-string", splitBlocks = count, limit "height", overflow 4 − count',
      f.count === c && f.stringIntegrity === "split-string" && f.splitBlocks === c && f.limitingFactor === "height"
      && f.overflow === rest, obs],
    ["overflowCabinetCount(overflowCabinetTemplate(profile), …) = 1", k === 1, `got ${k}`],
    ["spatial/optimize (2 slots) 200 with a 2-position candidate", sp.status === 200 && twoPos,
      `${statusDetail(sp.status, sp.env)}, positions ${JSON.stringify((result?.candidates ?? []).map((c) => c.positions.length))}`],
  ];
  if (sp.status !== 200 || !result || result.candidates.length === 0) return checks;
  const scene = compose(result, f, battery, DATA_CENTRE_CL);
  const racks = scene.cabinets.filter((u) => u.kind === "equipmentRack");
  const cabs = scene.cabinets.filter((u) => u.kind === "cabinet");
  const invariants = checkSceneInvariants(scene, { count: 2 });
  const lines = generateBom(scene).lineItems;
  const cabLine = lines.find((l) => l.description === "Battery cabinet beside the equipment cabinet");
  const batLine = lines.find((l) => l.description === "Battery (in battery cabinets)");
  const inLine = lines.find((l) => l.description.startsWith("Battery (in equipment cabinet)"));
  const links = lines.filter((l) => l.category === "cable");
  const summary = scene.equipmentRack?.batteriesInCabinet;
  const sentence = summary ? inCabinetSizingSentence(summary) : "";
  return [
    ...checks,
    [`scene: 1 equipmentRack and 1 battery cabinet holding ${rest}`, racks.length === 1 && cabs.length === 1 && cabs[0].batteryCount === rest,
      `${scene.cabinets.map((u) => `${u.kind}:${u.batteryCount}`).join(", ")}; notes ${JSON.stringify(summary?.notes ?? [])}`],
    ["checkSceneInvariants(scene, { count: 2 }) === []", invariants.length === 0, invariants.join("; ")],
    ["BOM: battery-cabinet line qty 1", cabLine?.quantity === 1, JSON.stringify(cabLine ?? null)],
    [`BOM: "Battery (in battery cabinets)" qty ${rest}`, batLine?.quantity === rest, JSON.stringify(batLine ?? null)],
    [`BOM: in-cabinet battery line qty ${c}`, inLine?.quantity === c, JSON.stringify(inLine ?? null)],
    ["BOM: exactly one inter-cabinet link line", links.length === 1 && links[0].description === SPLIT_STRING_LINK_DESCRIPTION,
      JSON.stringify(links)],
    [`sizing sentence ends "; ${rest} in 1 separate cabinet"`, sentence.endsWith(`; ${rest} in 1 separate cabinet`), sentence],
  ];
}

async function legD(): Promise<Check[]> {
  if (!sceneB || !plainB) return [["scene from b", false, "skipped: RA-606b failed before the scene"]];
  const tiers = equipmentDrawingInputsFromScene(sceneB);
  const plain = equipmentDrawingInputsFromScene(plainB);
  if (!tiers || !plain) return [["equipmentDrawingInputsFromScene non-null", false]];
  const withB = projectEquipmentRack(tiers);
  const without = projectEquipmentRack(plain);
  const caption = withB.labels.find((l) => l.text.startsWith("Batteries: 4 blocks on 2 shelves"));
  return [
    ["6 more rects than the scene without batteries", withB.rects.length === without.rects.length + 6,
      `${withB.rects.length} vs ${without.rects.length}`],
    ['a label starting "Batteries: 4 blocks on 2 shelves"', caption !== undefined,
      JSON.stringify(withB.labels.map((l) => l.text).filter((t) => t.startsWith("Batteries")))],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-606 §8.A batteries-in-cabinet probe against ${BASE_URL}`);
  await leg("RA-606a", "GET /api/v1/components lists a 48 V module and a compatible sub-rack; the design validates", legA);
  await leg("RA-606b", "in-cabinet VRLA under the default clearances: live elevation, fit, scene, meshes and BOM", legB);
  await leg("RA-606c", "data-centre clearances split the string: the space filled, the rest in one battery cabinet beside the rack", legC);
  await leg("RA-606d", "the E-01 front elevation draws the two battery shelves and four blocks with a caption", legD);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-606 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
