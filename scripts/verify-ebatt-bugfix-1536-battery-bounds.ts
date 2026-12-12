/**
 * EBATT-BUGFIX-1536 §8.A Runtime Acceptance (#1536): the Generate gate (inCabinetBatteryInputs) refuses
 * every battery input the save schema (studioBatteriesInCabinetSchema, reached through buildStudioSelection)
 * cannot store, so a design that generates also saves a non-null studio selection. Browser-free and
 * anonymous, like RA-606: it uses the client's own modules (equipment-mode.ts, studio-selection.ts) and
 * never imports DesignFormPanel.tsx (a "use client" React module); the form fixture is declared locally.
 *
 * Design: the RA-606 design (verify-ebatt-606-batteries-in-cabinet.ts). Room 8 × 6 × 3 m; floor-42u-800,
 * 6 kW, 48 V DC, n+1, module and sub-rack Auto; "Batteries in this cabinet" ticked, VRLA, in-cabinet;
 * four 173 × 330 × 220 mm 12 V blocks, 30 kg each. Cabinet fields as the 1530 legs' BAT_SOURCE.
 *
 * Legs:
 *   RA-1536a  (no network) the design with a blank nominal voltage: inCabinetBatteryInputs refuses with
 *             IN_CABINET_NOMINAL_V_ERROR, whose text names "1500 V", and buildStudioSelection on the same
 *             form returns null. The two gates agree.
 *   RA-1536b  GET /api/v1/components?review_status=all → 200 and validateEquipmentDesignForm ok; the design
 *             as is is accepted by the gate (12 V blocks, stringSize 4) and buildStudioSelection returns a
 *             non-null selection with nominalVoltageV 12; ONE anonymous POST /api/v1/equipment-racks/optimize
 *             (content-type JSON, no Origin, no Cookie, retries 0) → 200 with ≥ 1 candidate.
 *
 * Writes: one anon_calc_quota row (`equipmentrack`) per run. No seed, no session, nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1536-battery-bounds
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  INITIAL_EQUIPMENT_FORM, IN_CABINET_NOMINAL_V_ERROR, inCabinetBatteryInputs, validateEquipmentDesignForm,
  type EquipmentFormState, type InCabinetFormSource,
} from "../src/app/room-layout-3d/equipment-mode";
import { buildStudioSelection, type StudioSelectionSource } from "../src/app/room-layout-3d/studio-selection";
import type { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BLOCK_NOMINAL_V = 12;
const STRING_SIZE = 4; // 48 V DC / 12 V blocks
const EQUIPMENT: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6", voltageDc: "48",
  redundancy: "n+1", batteriesInCabinet: true, batteryChemistry: "VRLA", batteryEnclosure: "in-cabinet",
};
const BATTERY_FORM = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "4", batteryNominalVoltage: String(BLOCK_NOMINAL_V),
};
/** The form both gates read; the 1530 legs' BAT_SOURCE cabinet fields (scripts/lib/ebatt-1530-battery-persist-legs.ts). */
type Form = StudioSelectionSource & InCabinetFormSource;
const SOURCE: Form = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
  equipment: EQUIPMENT, ...BATTERY_FORM,
};
/** CLEARANCE_PRESETS.data_centre plus the client's fixed between_cabinets (mm), matching clearancePreset. */
const DATA_CENTRE_CL: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> { success?: boolean; result?: T; error?: { message?: string; type?: string } }

let failures = 0;

/** One `PASS  RA-1536x — …` / `FAIL  RA-1536x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** JSON envelope or null: a non-JSON body (an HTML 500 page) is reported by the status check, never thrown. */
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

async function legA(): Promise<Check[]> {
  const form: Form = { ...SOURCE, batteryNominalVoltage: "" };
  const gate = inCabinetBatteryInputs(form);
  const selection = buildStudioSelection(form, DATA_CENTRE_CL);
  return [
    ["inCabinetBatteryInputs refuses with IN_CABINET_NOMINAL_V_ERROR",
      gate?.ok === false && gate.error === IN_CABINET_NOMINAL_V_ERROR, JSON.stringify(gate)],
    ['the refusal names the save schema\'s range "1500 V"', IN_CABINET_NOMINAL_V_ERROR.includes("1500 V"),
      IN_CABINET_NOMINAL_V_ERROR],
    ["buildStudioSelection on the same form is null (the gates agree)", selection === null,
      selection === null ? "null" : "non-null"],
  ];
}

async function legB(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined,
    { label: "ebatt-bugfix-1536 GET components", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["GET components 200", false, `got ${r.status}`]];
  const rows: PowerComponentInput[] = parseEnvelope<{ components?: PowerComponentInput[] }>(r.text)?.result?.components ?? [];
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: EQUIPMENT }, rows);
  if (!v.ok) return [["GET components 200", true], ["validateEquipmentDesignForm ok", false, v.error]];
  const gate = inCabinetBatteryInputs(SOURCE);
  const selection = buildStudioSelection(SOURCE, DATA_CENTRE_CL);
  const storedV = selection?.equipment?.batteriesInCabinet?.nominalVoltageV;
  const checks: Check[] = [
    ["GET components 200", true, `${rows.length} rows`],
    ["validateEquipmentDesignForm ok", true, `module ${v.inputs.body.demand.derived?.moduleComponentId}`],
    [`inCabinetBatteryInputs ok, ${BLOCK_NOMINAL_V} V blocks, stringSize ${STRING_SIZE}`,
      gate?.ok === true && gate.blockNominalV === BLOCK_NOMINAL_V && gate.stringSize === STRING_SIZE, JSON.stringify(gate)],
    [`buildStudioSelection non-null with nominalVoltageV ${BLOCK_NOMINAL_V}`, storedV === BLOCK_NOMINAL_V,
      selection === null ? "null" : `nominalVoltageV ${storedV}`],
  ];
  if (!checks.every(([, ok]) => ok)) return checks; // spend the metered POST only on an accepted design
  const rack = await probeFetch(`${BASE_URL}/api/v1/equipment-racks/optimize`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v.inputs.body),
  }, { label: "ebatt-bugfix-1536 POST equipment-racks", retries: 0, timeoutMs: TIMEOUT_MS });
  const env = parseEnvelope<RuSlottingResult>(rack.text);
  const n = env?.result?.candidates.length ?? 0;
  return [...checks, ["POST equipment-racks/optimize 200 with ≥ 1 candidate", rack.status === 200 && n >= 1,
    `${statusDetail(rack.status, env)}, ${n} candidates`]];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1536 §8.A battery-bounds probe against ${BASE_URL}`);
  await leg("RA-1536a", "a blank nominal voltage is refused by the Generate gate and by the save (no network)", legA);
  await leg("RA-1536b", "the 12 V design passes both gates and the live Worker optimises it", legB);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1536 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
