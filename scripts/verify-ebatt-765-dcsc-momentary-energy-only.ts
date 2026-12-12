/**
 * EBATT-765 §8.A Runtime Acceptance — the DC System Configurator says momentary loads count as
 * energy only (owner ruling I, option 1, #701), and the deployed engine behaves as that sentence
 * says.
 *
 * The sentence (src/lib/dc-systems/dc-persistence.ts, MOMENTARY_LOAD_NOTE) makes two engine
 * claims: a momentary row's energy reaches the energy demand while its discharge rate is not
 * modelled, and the capacity rating factor and the continuous load current come from the
 * continuous row alone. RA-765c and RA-765d assert both against POST
 * /api/v1/dc-systems/calculate on a real preview. If either goes red the sentence is false: do
 * NOT edit a needle or a tolerance to match the edge; escalate.
 *
 * NOTHING ASSERTED IS IMPORTED FROM src/. The two needles below are hardcoded, cited to
 * dc-persistence.ts MOMENTARY_LOAD_NOTE; a probe importing the constant it looks for would prove
 * only that the constant equals itself. `SESSION_CONFIG` is imported, but it is request plumbing
 * (the cookie name), never an asserted value.
 *
 * AUTHENTICATION, as the EBATT-462/466 DCSC probes do it: /calculate is strict
 * `authenticateRequest` with no anon path, so the cookie is `ebatt_session=<E2E_SESSION_COOKIE>`
 * (minted by the EBATT-340 seed) and NO Origin header is sent. Keep BASE_URL on `localhost`. A
 * missing cookie is a broken job: RA-765a fails and every later leg is recorded FAIL "no cookie"
 * rather than a misleading 401 cascade.
 *
 * Legs (browser-free; no write, no seed):
 *   RA-765a  E2E_SESSION_COOKIE is set.
 *   RA-765b  continuous 500 W × 480 min → 2xx, success true, the nine numeric outputs finite.
 *   RA-765c  + momentary 2,000 W × 1 min → 2xx; capacityRatingFactor and continuousLoadCurrentA
 *            === RA-765b's; totalLoadWatts = b + 2000; |totalEnergyDemandWh − (b + 2000/60)| ≤
 *            1e-9; capacity ratio c/b equals energy ratio c/b within 1e-12 relative.
 *   RA-765d  + momentary 200 W × 10 min (same energy, a tenth of the rate) → 2xx;
 *            optimumBatteryCapacityAh equals RA-765c's within 1e-12 relative.
 *   RA-765e  GET /tools/dc-system-configurator → 200 text/html; the reachable-chunk walk is not
 *            capped and at least one walked chunk contains BOTH needles.
 *
 * NOT VISIBLE TO THIS PROBE, named so the gap is explicit: the configurator and the report are
 * client-rendered, so (1) the DOM fact that the panel line renders only while a momentary row is
 * present, and (2) the PDF text, cannot be asserted browser-free. (1) is covered by
 * src/components/tools/__tests__/dc-momentary-energy-only.test.tsx cases 2–5 and the B1–B3
 * browser supplement (e2e/ebatt-765-dcsc-momentary-energy-only.runtime.spec.ts); (2) by case 6;
 * the saved flag following the recommended loads by dcsc-momentary-save-flag.test.tsx.
 *
 * FAIL messages carry HTTP status and field values only, never a response body.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export ')"
 *   npm run preview:local -- --port 8788
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-765-dcsc-momentary-energy-only
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, reachableChunks } from "./lib/served-chunks";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const CALCULATE_PATH = "/api/v1/dc-systems/calculate";
const PAGE_PATH = "/tools/dc-system-configurator";
const LABEL = "ebatt-765";

/** Hardcoded from dc-persistence.ts MOMENTARY_LOAD_NOTE; each sits inside one source literal. */
const NEEDLE_ENERGY = "count as energy only";
const NEEDLE_RATE = "discharge rate is not modelled";

const ENERGY_TOLERANCE_WH = 1e-9;
const RELATIVE_TOLERANCE = 1e-12;
const MINUTES_PER_HOUR = 60;

interface Load {
  isContinuous: boolean;
  powerWatts: number;
  durationMinutes: number;
}
const CONTINUOUS: Load = { isContinuous: true, powerWatts: 500, durationMinutes: 480 };
const SHORT_HIGH: Load = { isContinuous: false, powerWatts: 2000, durationMinutes: 1 };
const LONG_LOW: Load = { isContinuous: false, powerWatts: 200, durationMinutes: 10 };

const NUMERIC_KEYS = [
  "batteryAgingFactor",
  "capacityRatingFactor",
  "batteryTemperatureCorrectionFactor",
  "totalLoadWatts",
  "totalEnergyDemandWh",
  "designEnergyDemandWh",
  "optimumBatteryCapacityAh",
  "continuousLoadCurrentA",
  "optimumChargerContinuousRatingA",
] as const;
type Outputs = Record<(typeof NUMERIC_KEYS)[number], number>;

const probe = createProbe("EBATT-765");

function requestBody(loads: Load[]): string {
  return JSON.stringify({
    nominalBatteryVoltage: 48,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    futureGrowthContingencyPercent: 0,
    designMarginPercent: 0,
    loads,
  });
}

function relativeDifference(a: number, b: number): number {
  return Math.abs(a - b) / Math.abs(b);
}

/** POSTs `loads` to /calculate; returns the nine outputs, or throws naming status / bad field. */
async function calculate(loads: Load[]): Promise<Outputs> {
  const label = `${LABEL} POST ${CALCULATE_PATH}`;
  const res = await probeFetch(
    `${BASE_URL}${CALCULATE_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
      body: requestBody(loads),
    },
    { retries: 0, label },
  ).catch((err: unknown) => {
    throw new Error(`${label}: ${errorText(err)}`);
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`status ${res.status}, expected 2xx`);
  let body: { success?: unknown; result?: Record<string, unknown> };
  try {
    body = JSON.parse(res.text) as typeof body;
  } catch {
    throw new Error(`status ${res.status}, body is not JSON`);
  }
  if (body.success !== true) throw new Error(`success is ${JSON.stringify(body.success)}, expected true`);
  const out = {} as Outputs;
  for (const key of NUMERIC_KEYS) {
    const value = body.result?.[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`result.${key} is ${typeof value === "number" ? String(value) : typeof value}, expected a finite number`);
    }
    out[key] = value;
  }
  return out;
}

function legC(b: Outputs, c: Outputs): LegVerdict {
  const problems: string[] = [];
  if (c.capacityRatingFactor !== b.capacityRatingFactor) {
    problems.push(`capacityRatingFactor ${c.capacityRatingFactor} !== ${b.capacityRatingFactor}`);
  }
  if (c.continuousLoadCurrentA !== b.continuousLoadCurrentA) {
    problems.push(`continuousLoadCurrentA ${c.continuousLoadCurrentA} !== ${b.continuousLoadCurrentA}`);
  }
  if (c.totalLoadWatts !== b.totalLoadWatts + SHORT_HIGH.powerWatts) {
    problems.push(`totalLoadWatts ${c.totalLoadWatts} !== ${b.totalLoadWatts} + ${SHORT_HIGH.powerWatts}`);
  }
  const expectedWh = b.totalEnergyDemandWh + (SHORT_HIGH.powerWatts * SHORT_HIGH.durationMinutes) / MINUTES_PER_HOUR;
  if (Math.abs(c.totalEnergyDemandWh - expectedWh) > ENERGY_TOLERANCE_WH) {
    problems.push(`totalEnergyDemandWh ${c.totalEnergyDemandWh} vs expected ${expectedWh}`);
  }
  const capacityRatio = c.optimumBatteryCapacityAh / b.optimumBatteryCapacityAh;
  const energyRatio = c.totalEnergyDemandWh / b.totalEnergyDemandWh;
  if (relativeDifference(capacityRatio, energyRatio) > RELATIVE_TOLERANCE) {
    problems.push(`capacity ratio ${capacityRatio} vs energy ratio ${energyRatio}`);
  }
  return problems.length === 0 ? null : problems.join("; ");
}

function legD(c: Outputs, d: Outputs): LegVerdict {
  const diff = relativeDifference(d.optimumBatteryCapacityAh, c.optimumBatteryCapacityAh);
  return diff <= RELATIVE_TOLERANCE
    ? null
    : `optimumBatteryCapacityAh ${d.optimumBatteryCapacityAh} (200 W × 10 min) vs ${c.optimumBatteryCapacityAh} (2000 W × 1 min), relative difference ${diff}`;
}

async function legE(): Promise<LegVerdict> {
  const label = `${LABEL} GET ${PAGE_PATH}`;
  const res = await probeFetch(`${BASE_URL}${PAGE_PATH}`, {}, { retries: 1, label }).catch((err: unknown) => {
    throw new Error(`${label}: ${errorText(err)}`);
  });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) return `GET ${PAGE_PATH} → ${res.status} ${type}, expected 200 text/html`;
  const walk = await reachableChunks(BASE_URL, res.text, { label: LABEL });
  if (walk.capped) return `chunk walk from ${PAGE_PATH} hit the cap at ${walk.bodies.size} chunks`;
  const rateHits = new Set(chunksContaining(walk.bodies, NEEDLE_RATE));
  const both = chunksContaining(walk.bodies, NEEDLE_ENERGY).filter((path) => rateHits.has(path));
  if (both.length === 0) {
    return `0 of ${walk.bodies.size} walked chunks (${walk.failed.size} non-200) contain both "${NEEDLE_ENERGY}" and "${NEEDLE_RATE}"`;
  }
  console.log(`NOTE  ${both.length} of ${walk.bodies.size} walked chunks carry both needles: ${both.join(", ")}`);
  return null;
}

async function main(): Promise<void> {
  console.log(`EBATT-765 §8.A momentary-load energy-only probe against ${BASE_URL}`);
  if (SESSION === "") {
    probe.fail("765a", "E2E_SESSION_COOKIE is not set (the EBATT-340 seed step mints it)");
    for (const id of ["765b", "765c", "765d", "765e"]) probe.fail(id, "no cookie (RA-765a failed)");
    probe.finish();
    return;
  }
  probe.pass("765a", "E2E_SESSION_COOKIE present");

  let base: Outputs | null = null;
  let momentary: Outputs | null = null;
  await probe.leg("765b", async () => {
    base = await calculate([CONTINUOUS]);
    return null;
  });
  const b = base as Outputs | null;
  let cPassed = false;
  if (b) {
    cPassed = await probe.leg("765c", async () => {
      momentary = await calculate([CONTINUOUS, SHORT_HIGH]);
      return legC(b, momentary);
    });
  } else {
    probe.fail("765c", "no baseline (RA-765b failed)");
  }
  const c = momentary as Outputs | null;
  if (b && c && cPassed) {
    await probe.leg("765d", async () => legD(c, await calculate([CONTINUOUS, LONG_LOW])));
  } else {
    probe.fail("765d", "no baseline (RA-765b or RA-765c failed)");
  }
  await probe.leg("765e", legE);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-765 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
