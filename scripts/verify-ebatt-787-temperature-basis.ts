/**
 * EBATT-787 §8.A runtime acceptance (Sprint 1) — ADR-019 (b.2) charge-voltage temperature
 * compensation in the IEEE 485 result (#829, ruling G).
 *
 * POSTs five cookie-free sizings to a REAL Workers preview and asserts the shipped
 * `result.chargeVoltageCompensation`, `cellsInSeries` and `warnings`:
 *   - RA-787a: VRLA at 25 °C is compensated, float 2.25, reference 25, 24 cells, 120 Ah;
 *   - RA-787b: the same at 5 °C floats at 2.31, keeps RA-787a's cell count, and the
 *     IEEE 485 Table 1 correction raises the capacity above RA-787a's;
 *   - RA-787c: with equalize 2.35 and maximum 56.4 at 25 °C the bound holds and no
 *     cold-equalize warning is emitted;
 *   - RA-787d: the same at 5 °C compensates equalize to 2.41, breaks the bound at
 *     57.84 V, leaves the reference-temperature window check satisfied and the cell
 *     count at 24, and the last warning is the cold-equalize warning;
 *   - RA-787e: LiFePO4 (lithium) emits NO `chargeVoltageCompensation` at all — it
 *     is sized by LFP-2 and carries `lithiumSizing.methodVersion === "LFP-2"`
 *     (EBATT-912 Sprint 3);
 *   - RA-787f: RA-787d's `chargeVoltageCompensation` has exactly the nine
 *     compensated-arm keys.
 * RA-787b and RA-787d compare against RA-787a's and RA-787c's live results; when the
 * earlier leg produced nothing, the dependent leg FAILS with that reason.
 *
 * WHAT IS IMPORTED. Nothing from `src/lib/calculations/`: every expected number and the
 * warning prefix are literals here, so the probe cannot agree with a wrong engine by
 * construction. Request values are named constants shared by the body and the predicate.
 * `result` is TOP-LEVEL (`{ success, result, metadata }`), not `data`.
 *
 * ANON QUOTA. No Cookie is sent and no Set-Cookie threaded, so each POST mints its own
 * anon id and spends 1 of its 3 uses; none can 429. No seed, no D1 write, no git range.
 *
 * Prereqs:
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-787-temperature-basis
 *
 * Exit 0 = every leg passed; exit 1 = a leg failed or none was recorded (`finish()`).
 */

import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

type Json = Record<string, unknown>;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const HTTP_OK = 200;

const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;
const LOAD_KW = 0.5;
const LOAD_MINUTES = 480;
const LEAD_ACID_EODV = 1.85;
const LITHIUM_EODV = 2.8;
const EQUALIZE_VPC = 2.35;
const MAX_CHARGE_V = 56.4;
const REFERENCE_C = 25;
const COLD_C = 5;

/** Expected values, written out by hand (spec §2 and §4.4 arithmetic). */
const FLOAT_AT_REFERENCE = 2.25;
const FLOAT_AT_COLD = 2.31;
const EQUALIZE_AT_COLD = 2.41;
const CELLS = 24;
const CAPACITY_AT_REFERENCE_AH = 120;
const COLD_STRING_V = 57.84;
const COLD_WARNING_PREFIX = "At the lowest expected electrolyte temperature";
/** Sorted by code unit, as `Object.keys(...).sort()` returns them ("tempco" < "temper"). */
const COMPENSATED_KEYS = [
  "equalizeVpc",
  "equalizeVpcAtReference",
  "floatVpc",
  "floatVpcAtReference",
  "kind",
  "referenceTemperatureC",
  "tempcoVPerCellPerC",
  "temperatureC",
  "upperBoundAtTemperature",
];

function makeBody(
  batteryType: "vrla" | "lithium",
  temperature: number,
  voltages: Json,
): Json {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: LOAD_KW,
        current: (LOAD_KW * 1000) / SYSTEM_VOLTAGE,
        startTime: 0,
        endTime: LOAD_MINUTES,
        duration: LOAD_MINUTES,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `${LOAD_KW} kW for ${LOAD_MINUTES} min`,
      },
    ],
    batteryType,
    temperature,
    designMargin: DESIGN_MARGIN,
    systemVoltage: SYSTEM_VOLTAGE,
    ...voltages,
  };
}

const LEAD_ACID = { endOfDischargeVoltage: LEAD_ACID_EODV };
const WITH_EQUALIZE = {
  endOfDischargeVoltage: LEAD_ACID_EODV,
  equalizeVoltage: EQUALIZE_VPC,
  maxChargeVoltage: MAX_CHARGE_V,
};

const probe = createProbe("[§8.A] EBATT-787 temperature basis");

interface Observed {
  status: number;
  /** The top-level `result`, or null when the body is not `{ result: {...} }`. */
  result: Json | null;
}

const asObject = (v: unknown): Json | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : null;

/** One cookie-free POST; the payload is read from the top-level `result` key. */
async function size(leg: string, body: Json): Promise<Observed> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-787 POST ${leg}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    parsed = null; // a non-JSON body leaves `result` null, which fails the leg
  }
  return { status: res.status, result: asObject(asObject(parsed)?.result) };
}

/** The live result, or a FAIL reason naming the status only. */
function liveResult(o: Observed): Json | string {
  if (o.status !== HTTP_OK) return `status=${o.status}`;
  if (o.result === null) return `status=${o.status} but no result object`;
  return o.result;
}

const compOf = (r: Json): Json | null => asObject(r.chargeVoltageCompensation);
const boundOf = (r: Json): Json | null => asObject(compOf(r)?.upperBoundAtTemperature);
const warningsOf = (r: Json): string[] =>
  Array.isArray(r.warnings) ? r.warnings.map((w) => String(w)) : [];
const show = (v: unknown): string => JSON.stringify(v) ?? "undefined";

let resultA: Json | null = null;
let resultC: Json | null = null;
let resultD: Json | null = null;

async function legA(): Promise<string | null> {
  const r = liveResult(await size("787a", makeBody("vrla", REFERENCE_C, LEAD_ACID)));
  if (typeof r === "string") return r;
  resultA = r;
  const c = compOf(r);
  const ok =
    c?.kind === "compensated" &&
    c.floatVpc === FLOAT_AT_REFERENCE &&
    c.referenceTemperatureC === REFERENCE_C &&
    r.cellsInSeries === CELLS &&
    r.requiredCellCapacity === CAPACITY_AT_REFERENCE_AH;
  return ok
    ? null
    : `kind=${show(c?.kind)} floatVpc=${show(c?.floatVpc)} referenceTemperatureC=${show(c?.referenceTemperatureC)} cellsInSeries=${show(r.cellsInSeries)} requiredCellCapacity=${show(r.requiredCellCapacity)}`;
}

async function legB(): Promise<string | null> {
  const r = liveResult(await size("787b", makeBody("vrla", COLD_C, LEAD_ACID)));
  if (typeof r === "string") return r;
  if (resultA === null) return "RA-787a produced no result to compare";
  const c = compOf(r);
  const factor = r.temperatureFactor;
  const capacity = r.requiredCellCapacity;
  const ok =
    c?.floatVpc === FLOAT_AT_COLD &&
    r.cellsInSeries === resultA.cellsInSeries &&
    typeof factor === "number" &&
    factor > 1 &&
    typeof capacity === "number" &&
    typeof resultA.requiredCellCapacity === "number" &&
    capacity > resultA.requiredCellCapacity;
  return ok
    ? null
    : `floatVpc=${show(c?.floatVpc)} cellsInSeries=${show(r.cellsInSeries)} vs ${show(resultA.cellsInSeries)} temperatureFactor=${show(factor)} requiredCellCapacity=${show(capacity)} vs ${show(resultA.requiredCellCapacity)}`;
}

async function legC(): Promise<string | null> {
  const r = liveResult(await size("787c", makeBody("vrla", REFERENCE_C, WITH_EQUALIZE)));
  if (typeof r === "string") return r;
  resultC = r;
  const cold = warningsOf(r).filter((w) => w.startsWith(COLD_WARNING_PREFIX)).length;
  const satisfied = boundOf(r)?.satisfied;
  const ok = r.cellsInSeries === CELLS && satisfied === true && cold === 0;
  return ok
    ? null
    : `cellsInSeries=${show(r.cellsInSeries)} upperBoundAtTemperature.satisfied=${show(satisfied)} coldWarnings=${cold}`;
}

async function legD(): Promise<string | null> {
  const r = liveResult(await size("787d", makeBody("vrla", COLD_C, WITH_EQUALIZE)));
  if (typeof r === "string") return r;
  resultD = r;
  if (resultC === null) return "RA-787c produced no result to compare";
  const c = compOf(r);
  const bound = boundOf(r);
  const windowBound = asObject(asObject(r.voltageWindow)?.upperBound);
  const last = warningsOf(r).at(-1) ?? "";
  const lastIsCold = last.startsWith(COLD_WARNING_PREFIX) && last.includes(`${COLD_STRING_V} V`);
  const ok =
    r.cellsInSeries === CELLS &&
    r.cellsInSeries === resultC.cellsInSeries &&
    c?.equalizeVpc === EQUALIZE_AT_COLD &&
    bound?.satisfied === false &&
    bound.stringVoltage === COLD_STRING_V &&
    bound.limitVoltage === MAX_CHARGE_V &&
    windowBound?.satisfied === true &&
    lastIsCold;
  return ok
    ? null
    : `cellsInSeries=${show(r.cellsInSeries)} equalizeVpc=${show(c?.equalizeVpc)} satisfied=${show(bound?.satisfied)} stringVoltage=${show(bound?.stringVoltage)} limitVoltage=${show(bound?.limitVoltage)} voltageWindow.upperBound.satisfied=${show(windowBound?.satisfied)} lastWarningIsCold=${lastIsCold}`;
}

async function legE(): Promise<string | null> {
  const body = makeBody("lithium", COLD_C, { endOfDischargeVoltage: LITHIUM_EODV });
  const r = liveResult(await size("787e", body));
  if (typeof r === "string") return r;
  const hasCompensation = "chargeVoltageCompensation" in r;
  const block = asObject(r.lithiumSizing);
  const methodVersion = block?.methodVersion;
  const ok = !hasCompensation && methodVersion === "LFP-2";
  return ok
    ? null
    : `hasChargeVoltageCompensation=${hasCompensation} lithiumSizing.methodVersion=${show(methodVersion)}`;
}

async function legF(): Promise<string | null> {
  if (resultD === null) return "RA-787d produced no result to read";
  const c = compOf(resultD);
  if (c === null) return "RA-787d's result has no chargeVoltageCompensation object";
  const keys = Object.keys(c).sort();
  const ok = keys.length === COMPENSATED_KEYS.length && keys.every((k, i) => k === COMPENSATED_KEYS[i]);
  return ok ? null : `keys=${keys.join(",")}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-787 temperature basis against ${BASE_URL}`);
  // `leg()` turns a thrown error (an unreachable preview) into a FAIL of that leg,
  // so every later leg still runs and `finish()` computes the exit status.
  await probe.leg("787a", legA);
  await probe.leg("787b", legB);
  await probe.leg("787c", legC);
  await probe.leg("787d", legD);
  await probe.leg("787e", legE);
  await probe.leg("787f", legF);
  probe.finish();
}

void main().catch((err: unknown) => {
  console.error(`\n[§8.A] EBATT-787 FAILED: error before all legs ran — ${String(err)}`);
  process.exit(1);
});
