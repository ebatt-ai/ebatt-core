/**
 * EBATT-BUGFIX-1655 §8.A Runtime Acceptance: a single series string larger than the space below the equipment
 * fills that space and only the rest goes to a battery cabinet; the one split string is stated in the sizing
 * sentence and gets exactly one inter-cabinet link line in the BOM. Run on a REAL Workers preview
 * (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml). Like RA-606c
 * (scripts/verify-ebatt-606-batteries-in-cabinet.ts) and RA-617b (scripts/verify-ebatt-617-integcopy.ts), it
 * sends the bodies the client builds, with the client's own modules (equipment-mode.ts, equipment-generate.ts's
 * equipmentSpatialBody, battery-in-cabinet.ts, equipment-scene-bridge.ts, bom-generator.ts,
 * bom-battery-in-cabinet.ts), to the live routes over the live 0080/0083 rows. It never imports
 * DesignFormPanel.tsx (a "use client" React module): the clearance preset is declared locally.
 *
 * Design: room 8 × 6 × 3 m; floor-42u-800, 6 kW, 48 V DC, n+1, module and sub-rack Auto; "Batteries in this
 * cabinet" ticked, VRLA; FOUR 173 × 330 × 220 mm 12 V blocks, 30 kg each — ONE string of 4 (48 V / 12 V);
 * data-centre clearances (300 mm above the terminals, 1 block across), so the space holds fewer than 4.
 *
 * Leg (browser-free and anonymous only: no seed, no session cookie; the metered POSTs send content-type JSON,
 * NO Origin and NO Cookie, so each mints a fresh anon id; retries stay 0):
 *   RA-1655a GET /api/v1/components?review_status=all → 200; validateEquipmentDesignForm → ok;
 *            POST /api/v1/equipment-racks/optimize → 200, candidates[0]; the fit: precondition
 *            0 < capacity < 4 and one string of 4; count = capacity; overflow = 4 − capacity;
 *            "split-string" with splitBlocks = count % 4 > 0; k = overflowCabinetCount ≥ 1;
 *            POST /api/v1/spatial/optimize with the declared equipmentSpatialBody(…, 1 + k) → 200; the
 *            client's rebridge composition holds ≥ 1 battery cabinet and summary.overflowCabinets ≥ 1; the
 *            sizing sentence contains "1 string is split" and not "strings are not split"; the BOM has
 *            exactly one "cable" line with the link description.
 *
 * Writes: two anon_calc_quota rows per run (one `equipmentrack`, one `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1655-split-string
 *
 * Exit 0 = the leg passed; exit 1 = it failed (detail printed, with the observed fit).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, validateEquipmentDesignForm, type EquipmentFormState,
} from "../src/app/room-layout-3d/equipment-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import {
  fitBatteriesBelowEquipment, overflowCabinetCount, overflowCabinetTemplate, withBatteriesInCabinet,
  withOverflowCabinets, type InCabinetFit,
} from "../src/lib/3d/battery-in-cabinet";
import { inCabinetSizingSentence, SPLIT_STRING_LINK_DESCRIPTION } from "../src/lib/3d/bom-battery-in-cabinet";
import { generateBom } from "../src/lib/3d/bom-generator";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import type { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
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
/** A typical 12 V 100 Ah-class AGM VRLA block envelope (fixture constants, NOT a catalogue row); one string of 4. */
const BATTERY_FORM = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "4", batteryNominalVoltage: "12",
};
/** CLEARANCE_PRESETS.data_centre plus the client's fixed between_cabinets (RoomLayout3DClient currentClearances). */
const DATA_CENTRE_CL: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const BLOCK_NOMINAL_V = 12;
const REQUIRED = 4;

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string; type?: string } }

/** JSON envelope or null: a non-JSON body (an HTML 500 page) is reported by the status check, never thrown. */
function parseEnvelope<T>(text: string): Envelope<T> | null {
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return null;
  }
}

async function postJson<T>(path: string, body: unknown, label: string): Promise<{ status: number; env: Envelope<T> | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { label, retries: 0, timeoutMs: TIMEOUT_MS });
  return { status: r.status, env: parseEnvelope<T>(r.text) };
}

const statusDetail = (status: number, env: Envelope<unknown> | null): string =>
  `got ${status}${env?.error?.message ? `: ${env.error.message}` : ""}`;

/** The observed fit, printed on every fit check so a mismatch is diagnosable from the CI log. */
function observed(el: RackElevation, f: InCabinetFit): string {
  return `L ${Math.min(...el.slots.map((s) => s.startRu))}, equipment ${el.totalWeightKg} kg, capacity ${f.capacity}, ` +
    `count ${f.count}, perTier ${JSON.stringify(f.perTier)}, stringSize ${f.stringSize}, limitingFactor ${f.limitingFactor}, ` +
    `stringIntegrity ${f.stringIntegrity}, splitBlocks ${f.splitBlocks}, overflow ${f.overflow}`;
}

/** The fit checks: the precondition first, then the BUGFIX-1655 rule. */
function fitChecks(f: InCabinetFit, obs: string): Check[] {
  return [
    [`precondition: 0 < capacity < ${REQUIRED}, one string of ${REQUIRED}`,
      f.capacity > 0 && f.capacity < REQUIRED && f.stringSize === REQUIRED, obs],
    ["count = capacity", f.count === f.capacity, obs],
    [`overflow = ${REQUIRED} − capacity`, f.overflow === REQUIRED - f.capacity, obs],
    ['"split-string" with splitBlocks = count % stringSize > 0', f.stringIntegrity === "split-string"
      && f.splitBlocks === f.count % f.stringSize && (f.splitBlocks ?? 0) > 0, obs],
  ];
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined,
    { label: "ebatt-1655 GET components", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["GET components 200", false, `got ${r.status}`]];
  const rows: PowerComponentInput[] = parseEnvelope<{ components?: PowerComponentInput[] }>(r.text)?.result?.components ?? [];
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: EQUIPMENT }, rows);
  const bic = inCabinetBatteryInputs({ ...BATTERY_FORM, equipment: EQUIPMENT });
  if (!v.ok || !bic?.ok) {
    return [["GET components 200", true], ["design and battery inputs valid", false,
      `${v.ok ? "" : v.error} ${bic && !bic.ok ? bic.error : bic ? "" : "null: box not ticked"}`]];
  }
  const rack = await postJson<RuSlottingResult>("/api/v1/equipment-racks/optimize", v.inputs.body, "ebatt-1655 POST equipment-racks");
  const el = rack.env?.result?.candidates[0];
  if (rack.status !== 200 || !el) return [["equipment-racks/optimize 200 with candidates[0]", false, statusDetail(rack.status, rack.env)]];
  const f = fitBatteriesBelowEquipment({
    profile: v.inputs.profile, occupiedStartRus: el.slots.map((s) => s.startRu), equipmentWeightKg: el.totalWeightKg,
    battery: bic.battery, clearances: DATA_CENTRE_CL, required: bic.required, stringSize: bic.stringSize,
    stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry,
  });
  const template = overflowCabinetTemplate(v.inputs.profile);
  const k = overflowCabinetCount(template, bic.battery, f.overflow, DATA_CENTRE_CL);
  const checks: Check[] = [
    ["GET components 200", true], ["equipment-racks/optimize 200 with candidates[0]", true],
    ...fitChecks(f, observed(el, f)), ["overflowCabinetCount ≥ 1", k >= 1, `got ${k}`],
  ];
  if (k < 1) return checks;
  const sp = await postJson<LayoutOptimizationResult>("/api/v1/spatial/optimize",
    equipmentSpatialBody(ROOM, v.inputs.profile, VOLTAGE_DC, SECTOR_PRESET, 1 + k, undefined, true), "ebatt-1655 POST spatial");
  const result = sp.env?.result;
  checks.push(["spatial/optimize 200 with ≥ 1 candidate", sp.status === 200 && (result?.candidates.length ?? 0) > 0,
    statusDetail(sp.status, sp.env)]);
  if (sp.status !== 200 || !result || result.candidates.length === 0) return checks;
  // The client's rebridge composition (equipment-generate.ts commitEquipmentScene; verify-ebatt-606 compose).
  const c: LayoutCandidate = result.bestCandidate ?? result.candidates[0];
  const base = bridgeEquipmentElevationToScene(c, ROOM, el, v.inputs.profile, v.inputs.components, result.roomAnalysis,
    v.inputs.body.demand.derived);
  const scene = withOverflowCabinets(withBatteriesInCabinet(base, f, bic.battery, DATA_CENTRE_CL, BLOCK_NOMINAL_V),
    c, ROOM, result.roomAnalysis, bic.battery, template, DATA_CENTRE_CL);
  const summary = scene.equipmentRack?.batteriesInCabinet;
  const cabs = scene.cabinets.filter((u) => u.kind === "cabinet");
  const sentence = summary ? inCabinetSizingSentence(summary) : "";
  const links = generateBom(scene).lineItems.filter((l) => l.category === "cable");
  return [
    ...checks,
    ["scene: ≥ 1 battery cabinet and summary.overflowCabinets ≥ 1", cabs.length >= 1 && (summary?.overflowCabinets ?? 0) >= 1,
      `${scene.cabinets.map((u) => `${u.kind}:${u.batteryCount}`).join(", ")}; overflowCabinets ${summary?.overflowCabinets}`],
    ['sentence contains "1 string is split" and not "strings are not split"',
      sentence.includes("1 string is split") && !sentence.includes("strings are not split"), sentence],
    ["BOM: exactly one inter-cabinet link line", links.length === 1 && links[0].description === SPLIT_STRING_LINK_DESCRIPTION
      && links[0].quantity === 1, JSON.stringify(links)],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1655 §8.A split-string probe against ${BASE_URL}`);
  let checks: Check[];
  try {
    checks = await legA();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  console.log(`${passed ? "PASS" : "FAIL"}  RA-1655a — one string larger than the space below the equipment fills it and splits once, with one link`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!passed) process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1655 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
