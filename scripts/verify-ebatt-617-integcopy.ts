/**
 * EBATT-617 §8.A Runtime Acceptance: the in-cabinet sizing sentence states the space below the equipment and
 * its own binding constraint apart from the placed count, on a REAL Workers preview (opennextjs-cloudflare
 * preview + the local D1 migrated by e2e-runtime-acceptance.yml). It copies the EBATT-606 harness
 * (scripts/verify-ebatt-606-batteries-in-cabinet.ts) and sends the bodies the client builds, with the client's
 * own modules (equipment-mode.ts, equipment-generate.ts's equipmentSpatialBody, battery-in-cabinet.ts,
 * equipment-scene-bridge.ts, bom-battery-in-cabinet.ts), to the live routes over the live 0080/0083 rows. It
 * never imports DesignFormPanel.tsx (a "use client" React module): the clearance presets are declared locally.
 *
 * Design (spec §8.A): room 8 × 6 × 3 m; floor-42u-800, 6 kW, 48 V DC, n+1, module and sub-rack Auto;
 * "Batteries in this cabinet" ticked, VRLA; EIGHT 173 × 330 × 220 mm 12 V blocks, 30 kg each (strings of 4).
 *
 * Legs (browser-free and anonymous only: no seed, no session cookie; the three metered POSTs send
 * content-type JSON, NO Origin and NO Cookie, so each mints a fresh anon id; retries stay 0):
 *   RA-617a  GET /api/v1/components?review_status=all → 200 with ≥ 1 rectifier_module at 48 V;
 *            validateEquipmentDesignForm on the design → ok with a compatible sub-rack.
 *   RA-617b  POST /api/v1/equipment-racks/optimize → 200, candidates[0]; printed preconditions: lowest
 *            startRu L in 38–42 and totalWeightKg ≤ 360 (3 tiers at 530 mm, 4 at 410 mm, cabinet load not
 *            binding). inCabinetBatteryInputs → stringSize 4 from the voltage, 8 required. The fit under P300
 *            (form default, above_terminals 300): capacity 6, tiersMax 3, perTierMax 2, count 6 as [2, 2, 2]
 *            (BUGFIX-1655: 1 whole string and 2 blocks of the split one), limit "height", overflow 2;
 *            overflowCabinetCount = 1; POST /api/v1/spatial/optimize with
 *            the declared (EBATT-632) equipmentSpatialBody(…, 2) → 200 with a 2-position candidate; the composed scene holds 1
 *            equipmentRack and 1 battery cabinet of 2, summary.overflowCabinets 1; the sentence is the
 *            production sentence exactly and does not contain "2 tiers × 2 blocks (limited by height)".
 *   RA-617c  The same elevation (no second RU POST) under the form-default clearances (180 mm): capacity 8,
 *            tiersMax 4, count 8 as [2, 2, 2, 2], limit "none", overflow 0; POST /api/v1/spatial/optimize
 *            with equipmentSpatialBody(…, 1) → 200 with ≥ 1 candidate; the composed scene holds exactly 1
 *            unit with tiers [2, 2, 2, 2]; the sentence is "2 of 2 strings … fit in the cabinet: 4 tiers × 2 blocks".
 *
 * Writes: three anon_calc_quota rows per run (one `equipmentrack`, two `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-617-integcopy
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
  fitBatteriesBelowEquipment, overflowCabinetCount, overflowCabinetTemplate, withBatteriesInCabinet,
  withOverflowCabinets, type InCabinetBattery, type InCabinetFit,
} from "../src/lib/3d/battery-in-cabinet";
import { inCabinetSizingSentence } from "../src/lib/3d/bom-battery-in-cabinet";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import type { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { RackElevation, RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";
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
/** A typical 12 V 100 Ah-class AGM VRLA block envelope (fixture constants, NOT a catalogue row); two strings. */
const BATTERY_FORM = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "8", batteryNominalVoltage: "12",
};
type Clearances = typeof DEFAULT_CLEARANCES;
/** CLEARANCE_PRESETS.custom = DEFAULT_CLEARANCES, the form default (DesignFormPanel.tsx, mm). */
const DEFAULT_CL: Clearances = {
  rear: 25, side: 25, above_terminals: 180, between_blocks: 10, shelf_thickness: 10, between_cabinets: 10,
};
/** The production fixture: the form default with 300 mm above the terminals. */
const P300: Clearances = { ...DEFAULT_CL, above_terminals: 300 };
const BLOCK_NOMINAL_V = 12;
const REQUIRED = 8;
/** Preconditions on the live elevation (spec §8.A): L = 38 still holds 3 tiers at 530 mm and 4 at 410 mm;
 *  ⌊(600 − W) / 30⌋ ≥ 8 keeps the cabinet load from binding in either leg. */
const L_MIN = 38;
const L_MAX = 42;
const MAX_EQUIPMENT_KG = 360;
/** BUGFIX-1655: the space is filled — 1 whole string and 2 blocks of the other, which is split. */
const PRODUCTION_SENTENCE = "Space for 6 blocks below the equipment (3 tiers × 2 blocks, limited by height); 1 whole string of 2 "
  + "(4 × 12 V blocks each) and 2 blocks of another placed in the cabinet: 3 tiers × 2 blocks; 1 string is split: 2 of its 4 "
  + "blocks in the equipment cabinet, 2 in the battery cabinet, joined by an inter-cabinet battery link; 2 in 1 separate cabinet";
const OVERFLOW = 2;
const ALL_FIT_SENTENCE = "2 of 2 strings (4 × 12 V blocks each) fit in the cabinet: 4 tiers × 2 blocks";
const FINDING = "2 tiers × 2 blocks (limited by height)";

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string; type?: string } }

let failures = 0;
const rows: PowerComponentInput[] = [];
let validated: ValidatedEquipmentInputs | null = null;
let bic: Extract<ReturnType<typeof inCabinetBatteryInputs>, { ok: true }> | null = null;
let elevation: RackElevation | null = null;

/** One `PASS  RA-617x — …` / `FAIL  RA-617x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** The observed fit, printed on every fit check so a literal mismatch is diagnosable from the CI log. */
function observed(el: RackElevation, f: InCabinetFit): string {
  return `L ${lowestRu(el)}, equipment ${el.totalWeightKg} kg, zoneHeightMm ${f.zoneHeightMm}, capacity ${f.capacity}, ` +
    `tiersMax ${f.tiersMax}, perTierMax ${f.perTierMax}, count ${f.count}, perTier ${JSON.stringify(f.perTier)}, ` +
    `limitingFactor ${f.limitingFactor}, stringIntegrity ${f.stringIntegrity}, splitBlocks ${f.splitBlocks}, overflow ${f.overflow}`;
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
function compose(r: LayoutOptimizationResult, fit: InCabinetFit, b: InCabinetBattery, clearances: Clearances): SceneData {
  if (!validated || !elevation) throw new Error("no validated design or elevation");
  const c: LayoutCandidate = r.bestCandidate ?? r.candidates[0];
  const scene = bridgeEquipmentElevationToScene(c, ROOM, elevation, validated.profile, validated.components,
    r.roomAnalysis, validated.body.demand.derived);
  const withFit = withBatteriesInCabinet(scene, fit, b, clearances, BLOCK_NOMINAL_V);
  return withOverflowCabinets(withFit, c, ROOM, r.roomAnalysis, b, overflowCabinetTemplate(validated.profile), clearances);
}

async function spatialPost(slotCount: number, label: string): Promise<{ status: number; env: Envelope<LayoutOptimizationResult> | null }> {
  if (!validated) throw new Error("no validated design");
  return postJson<LayoutOptimizationResult>("/api/v1/spatial/optimize",
    equipmentSpatialBody(ROOM, validated.profile, VOLTAGE_DC, SECTOR_PRESET, slotCount, undefined, true), label);
}

const sentenceOf = (scene: SceneData): string => {
  const summary = scene.equipmentRack?.batteriesInCabinet;
  return summary ? inCabinetSizingSentence(summary) : "";
};

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined,
    { label: "ebatt-617 GET components", timeoutMs: TIMEOUT_MS });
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
  if (!validated) return [["validated design", false, "skipped: RA-617a failed"]];
  const parsed = inCabinetBatteryInputs({ ...BATTERY_FORM, equipment: EQUIPMENT });
  if (!parsed?.ok) return [["inCabinetBatteryInputs ok", false, parsed ? parsed.error : "null: box not ticked"]];
  bic = parsed;
  const rack = await postJson<RuSlottingResult>("/api/v1/equipment-racks/optimize", validated.body, "ebatt-617 POST equipment-racks");
  const el = rack.env?.result?.candidates[0];
  if (rack.status !== 200 || !el) return [["equipment-racks/optimize 200 with candidates[0]", false, statusDetail(rack.status, rack.env)]];
  elevation = el;
  const L = lowestRu(el);
  const f = fitFor(el, P300);
  const obs = observed(el, f);
  const k = overflowCabinetCount(overflowCabinetTemplate(validated.profile), bic.battery, f.overflow, P300);
  const sp = await spatialPost(2, "ebatt-617 POST spatial (2 slots)");
  const result = sp.env?.result;
  const twoPos = (result?.candidates ?? []).some((c) => c.positions.length === 2);
  const checks: Check[] = [
    ["equipment-racks/optimize 200 with candidates[0]", true, `L ${L}`],
    [`precondition: lowest startRu L in ${L_MIN}–${L_MAX}`, L >= L_MIN && L <= L_MAX, `L ${L}`],
    [`precondition: equipment totalWeightKg ≤ ${MAX_EQUIPMENT_KG}`, el.totalWeightKg <= MAX_EQUIPMENT_KG, `${el.totalWeightKg} kg`],
    ["stringSize 4 from the voltage (48 V / 12 V), 8 required", bic.stringSize === 4 &&
      bic.stringSizeSource === "voltage" && bic.required === REQUIRED, `got ${bic.stringSize} ${bic.stringSizeSource}, ${bic.required}`],
    ["P300 fit: capacity 6, tiersMax 3, perTierMax 2", f.capacity === 6 && f.tiersMax === 3 && f.perTierMax === 2, obs],
    ['P300 fit: count 6 as [2, 2, 2], "split-string", splitBlocks 2, limit "height", overflow 2', f.count === 6
      && JSON.stringify(f.perTier) === "[2,2,2]" && f.stringIntegrity === "split-string" && f.splitBlocks === 2
      && f.limitingFactor === "height" && f.overflow === OVERFLOW, obs],
    ["overflowCabinetCount(overflowCabinetTemplate(profile), …, 2, P300) = 1", k === 1, `got ${k}`],
    ["spatial/optimize (2 slots) 200 with a 2-position candidate", sp.status === 200 && twoPos,
      `${statusDetail(sp.status, sp.env)}, positions ${JSON.stringify((result?.candidates ?? []).map((c) => c.positions.length))}`],
  ];
  if (sp.status !== 200 || !result || result.candidates.length === 0) return checks;
  const scene = compose(result, f, bic.battery, P300);
  const racks = scene.cabinets.filter((u) => u.kind === "equipmentRack");
  const cabs = scene.cabinets.filter((u) => u.kind === "cabinet");
  const sentence = sentenceOf(scene);
  return [
    ...checks,
    ["scene: 1 equipmentRack and 1 battery cabinet holding 2", racks.length === 1 && cabs.length === 1 && cabs[0].batteryCount === OVERFLOW,
      scene.cabinets.map((u) => `${u.kind}:${u.batteryCount}`).join(", ")],
    ["summary.overflowCabinets = 1", scene.equipmentRack?.batteriesInCabinet?.overflowCabinets === 1,
      `got ${scene.equipmentRack?.batteriesInCabinet?.overflowCabinets}`],
    ["sizing sentence = the production sentence", sentence === PRODUCTION_SENTENCE, sentence],
    [`sizing sentence does not contain "${FINDING}"`, !sentence.includes(FINDING), sentence],
  ];
}

async function legC(): Promise<Check[]> {
  if (!validated || !elevation || !bic) return [["elevation from b", false, "skipped: RA-617b failed before the fit"]];
  const f = fitFor(elevation, DEFAULT_CL);
  const obs = observed(elevation, f);
  const sp = await spatialPost(1, "ebatt-617 POST spatial (1 slot)");
  const result = sp.env?.result;
  const n = result?.candidates.length ?? 0;
  const checks: Check[] = [
    ["default fit: capacity 8, tiersMax 4", f.capacity === 8 && f.tiersMax === 4, obs],
    ['default fit: count 8 as [2, 2, 2, 2], limit "none", overflow 0', f.count === 8
      && JSON.stringify(f.perTier) === "[2,2,2,2]" && f.limitingFactor === "none" && f.overflow === 0, obs],
    ["spatial/optimize (1 slot) 200 with ≥ 1 candidate", sp.status === 200 && n >= 1, `${statusDetail(sp.status, sp.env)}, ${n} candidates`],
  ];
  if (sp.status !== 200 || !result || n === 0) return checks;
  const scene = compose(result, f, bic.battery, DEFAULT_CL);
  const unit = scene.cabinets[0];
  const perTier = unit?.kind === "equipmentRack" ? unit.elevation.batteryTiers?.perTier : undefined;
  const sentence = sentenceOf(scene);
  return [
    ...checks,
    ["scene: exactly 1 unit with tiers [2, 2, 2, 2]", scene.cabinets.length === 1 && JSON.stringify(perTier) === "[2,2,2,2]",
      `${scene.cabinets.map((u) => u.kind).join(", ")}; perTier ${JSON.stringify(perTier ?? null)}`],
    ["sizing sentence = the all-fit sentence", sentence === ALL_FIT_SENTENCE, sentence],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-617 §8.A integcopy probe against ${BASE_URL}`);
  await leg("RA-617a", "GET /api/v1/components lists a 48 V module and a compatible sub-rack; the design validates", legA);
  await leg("RA-617b", "300 mm above the terminals: the sentence states the space limited by height apart from the placed and split strings", legB);
  await leg("RA-617c", "180 mm above the terminals: both strings fit in the cabinet and the sentence says so", legC);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-617 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
