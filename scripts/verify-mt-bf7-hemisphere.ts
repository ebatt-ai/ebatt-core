/**
 * EBATT-644 §8.A runtime acceptance — the offline climate fallback is hemisphere-aware.
 *
 * The defect: `getSolarFallback(latitude)` selected one of five climate zones by
 * `|latitude|` and returned its arrays unchanged. Four zones were written with
 * northern seasons, one (subtropical) with southern seasons, so a southern site
 * got the wrong season in four of five zones and a northern subtropical site got
 * the wrong season in the fifth. The fix writes every zone for the northern
 * hemisphere and rotates both arrays six months for `latitude < 0`.
 *
 * Legs (one `PASS  RA-644x — …` / `FAIL  RA-644x — …` line each):
 *   RA-644a (browser-free) module: for arid ±20, subtropical ±30, temperate
 *           ±41.27 and subarctic ±65, the warmest three months are Jun–Aug north
 *           and Dec–Feb south, and the clearest month follows the same rule.
 *           Tropical: `getSolarFallback(-10)` is the six-month rotation of
 *           `getSolarFallback(10)`.
 *   RA-644b (browser-free) module: northern tropical/arid/temperate/subarctic and
 *           southern subtropical deep-equal the arrays read at 01dc608c5
 *           (unchanged outputs).
 *   RA-644c (browser-free) engine, with a negative control, per Operator
 *           amendment A1: synthesise a year at Nelson (−41.27) with
 *           `aguiarHourlyG0` and compare the DJF/JJA quarter means of the monthly
 *           daylight-hour mean kt. The fixed arrays must peak in Dec–Feb over
 *           Jun–Aug, and the legacy unshifted temperate array must peak in Jun–Aug
 *           over Dec–Feb (otherwise this leg could no longer detect the defect).
 *   RA-644d (needs a preview) anonymous GET /hybrid-calculator?mode=quick-design
 *           returns 200 HTML. The flow is client-only, so the arrays are not in
 *           the HTML and are not asserted here.
 *
 * No network for RA-644a..c (real modules under tsx, no mocks); RA-644d is one
 * anonymous GET. No writes, no session cookie.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-bf7-hemisphere
 *
 * Exit 0 = every run leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { getSolarFallback } from "../src/lib/hybrid-calculator/auto-sizer/solar-fallback";
import { aguiarHourlyG0 } from "../src/lib/hybrid-calculator/engine/synth-solar";
import { mulberry32 } from "../src/lib/hybrid-calculator/engine/prng";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const QUICK_DESIGN_PATH = "/hybrid-calculator?mode=quick-design";

/** Read at the pre-change commit 01dc608c5; identical at b58658916. */
const NORTHERN_TROPICAL_KTM = [0.50, 0.50, 0.50, 0.48, 0.45, 0.43, 0.42, 0.44, 0.47, 0.48, 0.49, 0.50];
const NORTHERN_TROPICAL_TEMP = [27, 27, 27, 27, 26, 25, 25, 25, 26, 27, 27, 27];
const NORTHERN_ARID_KTM = [0.62, 0.63, 0.64, 0.65, 0.66, 0.67, 0.67, 0.66, 0.64, 0.63, 0.62, 0.61];
const NORTHERN_ARID_TEMP = [18, 20, 24, 28, 33, 37, 39, 38, 34, 28, 23, 19];
/** Today's subtropical arrays (southern seasons); the fixed module's southern subtropical output. */
const LEGACY_SUBTROPICAL_KTM = [0.55, 0.54, 0.52, 0.48, 0.44, 0.42, 0.43, 0.46, 0.49, 0.52, 0.54, 0.55];
const LEGACY_SUBTROPICAL_TEMP = [24, 24, 22, 19, 16, 14, 13, 14, 17, 20, 22, 24];
const NORTHERN_TEMPERATE_KTM = [0.38, 0.40, 0.44, 0.47, 0.50, 0.52, 0.53, 0.50, 0.46, 0.42, 0.38, 0.36];
const NORTHERN_TEMPERATE_TEMP = [2, 3, 7, 11, 15, 19, 21, 20, 16, 11, 6, 3];
const NORTHERN_SUBARCTIC_KTM = [0.28, 0.32, 0.38, 0.42, 0.46, 0.48, 0.47, 0.43, 0.38, 0.33, 0.28, 0.25];
const NORTHERN_SUBARCTIC_TEMP = [-15, -12, -6, 1, 7, 13, 16, 14, 8, 1, -6, -12];

const NORTHERN_SUMMER = [5, 6, 7];
const SOUTHERN_SUMMER = [0, 1, 11];

const SEED = 20261106;
const NELSON_LATITUDE = -41.27;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const HOURS_PER_DAY = 24;
const DJF = [11, 0, 1];
const JJA = [5, 6, 7];
/** Today's temperate clearness, unshifted: the negative control. */
const LEGACY_TEMPERATE_KTM = NORTHERN_TEMPERATE_KTM;

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-644x — …` / `FAIL  RA-644x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]> | Check[]): Promise<void> {
  const checks = await Promise.resolve()
    .then(run)
    .catch((error: unknown): Check[] => [
      ["leg ran", false, error instanceof Error ? error.message.split("\n")[0] : String(error)],
    ]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) {
    console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
  }
}

/** Indices of the three highest values, ties broken by lower index, returned sorted. */
function warmestThree(values: number[]): number[] {
  return values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .slice(0, 3)
    .map((entry) => entry.index)
    .sort((a, b) => a - b);
}

/** Index of the first maximum (month index, 0 = January). */
function clearestMonth(values: number[]): number {
  return values.indexOf(Math.max(...values));
}

/** The six-month rotation the module must apply for latitude < 0. */
function shift6(values: readonly number[]): number[] {
  return [...values.slice(6), ...values.slice(0, 6)];
}

function sameArray(actual: readonly number[], expected: readonly number[]): boolean {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function arraysLabel(actual: readonly number[], expected: readonly number[]): string {
  return sameArray(actual, expected)
    ? "equal"
    : `got [${actual.join(",")}] want [${expected.join(",")}]`;
}

/** The 12 per-month means of synthesised hourly kt over daylight hours (G0 > 0). */
function monthlyDaylightKtMeans(monthlyKtm: number[], latitude: number): number[] {
  const { G0, kt } = aguiarHourlyG0([...monthlyKtm], latitude, mulberry32(SEED));
  const means: number[] = [];
  let hour = 0;
  for (const days of DAYS_IN_MONTH) {
    let sum = 0;
    let count = 0;
    for (let h = 0; h < days * HOURS_PER_DAY; h++, hour++) {
      if (G0[hour] > 0) {
        sum += kt[hour];
        count += 1;
      }
    }
    means.push(count > 0 ? sum / count : 0);
  }
  return means;
}

/** Arithmetic mean of the monthly means over the given month indices. */
function quarterMean(means: readonly number[], months: readonly number[]): number {
  return months.reduce((sum, month) => sum + means[month], 0) / months.length;
}

const HEMISPHERE_ZONES: Array<[string, number]> = [
  ["arid", 20],
  ["subtropical", 30],
  ["temperate", 41.27],
  ["subarctic", 65],
];

async function legA(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const [zone, latitude] of HEMISPHERE_ZONES) {
    const north = getSolarFallback(latitude);
    const south = getSolarFallback(-latitude);
    checks.push([
      `${zone} at +${latitude}: warmest three months Jun–Aug`,
      sameArray(warmestThree(north.ambientTemp), NORTHERN_SUMMER),
      `[${warmestThree(north.ambientTemp).join(",")}]`,
    ]);
    checks.push([
      `${zone} at ${-latitude}: warmest three months Dec–Feb`,
      sameArray(warmestThree(south.ambientTemp), SOUTHERN_SUMMER),
      `[${warmestThree(south.ambientTemp).join(",")}]`,
    ]);
    checks.push([
      `${zone} at +${latitude}: clearest month Jun–Aug`,
      NORTHERN_SUMMER.includes(clearestMonth(north.monthlyKtm)),
      `month ${clearestMonth(north.monthlyKtm) + 1}`,
    ]);
    checks.push([
      `${zone} at ${-latitude}: clearest month Dec–Feb`,
      SOUTHERN_SUMMER.includes(clearestMonth(south.monthlyKtm)),
      `month ${clearestMonth(south.monthlyKtm) + 1}`,
    ]);
  }
  const tropicalNorth = getSolarFallback(10);
  const tropicalSouth = getSolarFallback(-10);
  checks.push([
    "tropical at -10: both arrays are the six-month rotation of the +10 arrays",
    sameArray(tropicalSouth.monthlyKtm, shift6(tropicalNorth.monthlyKtm)) &&
      sameArray(tropicalSouth.ambientTemp, shift6(tropicalNorth.ambientTemp)),
    arraysLabel(tropicalSouth.monthlyKtm, shift6(tropicalNorth.monthlyKtm)),
  ]);
  return checks;
}

function legB(): Check[] {
  const unchanged: Array<[string, number, readonly number[], readonly number[]]> = [
    ["tropical", 10, NORTHERN_TROPICAL_KTM, NORTHERN_TROPICAL_TEMP],
    ["arid", 20, NORTHERN_ARID_KTM, NORTHERN_ARID_TEMP],
    ["temperate", 41, NORTHERN_TEMPERATE_KTM, NORTHERN_TEMPERATE_TEMP],
    ["subarctic", 65, NORTHERN_SUBARCTIC_KTM, NORTHERN_SUBARCTIC_TEMP],
    ["subtropical (southern)", -30, LEGACY_SUBTROPICAL_KTM, LEGACY_SUBTROPICAL_TEMP],
  ];
  const checks: Check[] = [];
  for (const [zone, latitude, ktm, temp] of unchanged) {
    const result = getSolarFallback(latitude);
    checks.push([
      `${zone} at ${latitude}: monthlyKtm unchanged`,
      sameArray(result.monthlyKtm, ktm),
      arraysLabel(result.monthlyKtm, ktm),
    ]);
    checks.push([
      `${zone} at ${latitude}: ambientTemp unchanged`,
      sameArray(result.ambientTemp, temp),
      arraysLabel(result.ambientTemp, temp),
    ]);
  }
  return checks;
}

function legC(): Check[] {
  const fixed = monthlyDaylightKtMeans(getSolarFallback(NELSON_LATITUDE).monthlyKtm, NELSON_LATITUDE);
  const legacy = monthlyDaylightKtMeans([...LEGACY_TEMPERATE_KTM], NELSON_LATITUDE);
  const fixedDjf = quarterMean(fixed, DJF);
  const fixedJja = quarterMean(fixed, JJA);
  const legacyDjf = quarterMean(legacy, DJF);
  const legacyJja = quarterMean(legacy, JJA);
  const means = `fixed DJF ${fixedDjf.toFixed(3)} / JJA ${fixedJja.toFixed(3)}; legacy DJF ${legacyDjf.toFixed(3)} / JJA ${legacyJja.toFixed(3)}`;
  const fixedOk = fixedDjf > fixedJja;
  const controlOk = legacyJja > legacyDjf;
  return [
    [
      "fixed Nelson arrays peak in Dec–Feb over Jun–Aug",
      fixedOk,
      fixedOk ? means : `fixed array does not peak in DJF: ${means}`,
    ],
    [
      "negative control: legacy unshifted array peaks in Jun–Aug over Dec–Feb",
      controlOk,
      controlOk ? means : `negative control no longer discriminates: ${means}`,
    ],
  ];
}

async function legD(): Promise<Check[]> {
  const page = await probeFetch(`${BASE_URL}${QUICK_DESIGN_PATH}`, {}, { retries: 1, label: "EBATT-644 GET /hybrid-calculator" });
  const type = page.headers.get("content-type") ?? "";
  return [
    [
      `GET ${QUICK_DESIGN_PATH} → 200 text/html`,
      page.status === 200 && type.includes("text/html"),
      `status ${page.status}, ${type || "no content-type"}`,
    ],
  ];
}

async function main(): Promise<void> {
  await leg("RA-644a", "climate fallback is hemisphere-aware in every zone (module)", legA);
  await leg("RA-644b", "unchanged outputs are byte-identical (module)", legB);
  await leg("RA-644c", "synthesised Nelson clearness peaks in Dec–Feb over Jun–Aug, with negative control (engine)", legC);
  await leg("RA-644d", "preview still serves /hybrid-calculator (anonymous GET)", legD);
  process.exit(failures > 0 ? 1 : 0);
}

void main();
