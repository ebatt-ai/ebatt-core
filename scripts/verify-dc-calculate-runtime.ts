/**
 * EBATT-303 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * First end-to-end proof of POST /api/v1/dc-systems/calculate on a real
 * Workers runtime: golden fixture 1 replayed over HTTP at 4 significant
 * figures, the 401/400 contract paths never degrading to 500 (the
 * drawings-500/#304 class), and end-to-end latency. This script's Node fetch
 * sends NO Origin header, so it is immune to the wrangler-route Host/Origin
 * simulation that 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46;
 * the production `routes` binding in wrangler.jsonc makes `wrangler dev` present
 * Host/Origin as `http://ebatt.ai`, defeating the `http://localhost:` escape
 * hatch — `npm run preview:local` avoids it for browser-driven runs). Origin-free
 * requests are allowed either way (auth-middleware.ts:91-104).
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   npm run preview                                   # real Workers runtime
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-dc-calculate-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (the §8.A known-infra live-edge substitute, see
 * iwo-dbos-stack#43) runs ONLY the cookie-free assertion B: A/C/D/E need the
 * FIXTURE session, which exists only in local D1 and must NEVER be seeded
 * into production. Exit 0 = all executed assertions pass; exit 1 = a failure
 * (prints the offending status + body slice; the dc_system_calculate_error
 * log line is in the preview output).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const URL_PATH = "/api/v1/dc-systems/calculate";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/** §8.A-E end-to-end budget, ms (deliberately loose — preview timing is
 *  noisy; the engine's own budget is unit-tested at 250 ms). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** Golden fixture 1 at its derived effective DoD — spec §3 step 1 verbatim. */
const GOLDEN_ROW_1_BODY = {
  nominalBatteryVoltage: 108,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  batteryTemperatureDegreesC: -5,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [
    { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
  ],
} as const;

/** §8.A-A literals — hardcoded per the probe convention (no src/ imports).
 *  Both sides compared via toPrecision(4), the golden-harness idiom:
 *  (30160).toPrecision(4) is "3.016e+4", so a plain-literal string
 *  comparison would be a latent bug. */
const EXPECTED: Record<string, number> = {
  designEnergyDemandWh: 30160,
  // EBATT-467: 665.6 → 701.9 and 112.9 → 116.5. EBATT-465 (acec6ac5) replaced the
  // capacity rating factor's step lookup with piecewise-linear interpolation; this
  // row's 300 min continuous duty is an interpolant between the 180 min (1.2) and
  // 480 min (1.1) knots, so the factor rose 1.1 → 1.16 (ADR-017 (c.3), D12(a)).
  // Both probes were orphaned when EBATT-465 landed, so neither was re-pinned then.
  optimumBatteryCapacityAh: 701.9,
  optimumChargerContinuousRatingA: 116.5,
  continuousLoadCurrentA: 46.3,
  totalLoadWatts: 13000,
  batteryAgingFactor: 1.25,
  // EBATT-462: -5 °C is below IEEE 485-2020 Table 1's 4.4 °C floor, so the factor is
  // clamped to the table's coldest row (tables.ts:43). Was 1.37. Still correct.
  batteryTemperatureCorrectionFactor: 1.3,
  capacityRatingFactor: 1.16,
};

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function post(payload: unknown, cookie?: string): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — probeFetch buffers the body inside the timeout
  // window (so `res.text` is already read), and this POST consumes anon quota on
  // the cookie-free assertion, which a retry would double-spend (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    },
    { label: `§8.A dc-calculate POST ${URL_PATH}` },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body };
}

function resultOf(body: unknown): Record<string, unknown> {
  const result = (body as { result?: unknown })?.result;
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

function errorOf(body: unknown): { type?: unknown; details?: { issues?: unknown } } {
  return (body as { error?: { type?: unknown; details?: { issues?: unknown } } })?.error ?? {};
}

function issuesOf(error: { details?: { issues?: unknown } }): { path?: unknown }[] {
  return Array.isArray(error.details?.issues)
    ? (error.details.issues as { path?: unknown }[])
    : [];
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function skip(name: string): void {
  console.log(
    `SKIPPED (live-substitute mode, iwo-dbos-stack#43): ${name} — requires the FIXTURE session, which exists only in local D1`,
  );
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-303 dc-calculate runtime acceptance against ${BASE_URL}`);

  let happyElapsedMs = 0;
  let happyMetaMs: unknown;

  if (LIVE_CONTRACT_ONLY) {
    skip("A: golden row 1 replay (authenticated 2xx + 4-sig-fig outputs)");
  } else {
    // A: seeded session → 2xx, all 8 outputs match golden fixture 1 at 4 sig figs.
    const t0 = performance.now();
    const happy = await post(GOLDEN_ROW_1_BODY, COOKIE);
    happyElapsedMs = performance.now() - t0;
    const outputs = resultOf(happy.body);
    const mismatches = Object.entries(EXPECTED)
      .filter(([key, want]) => Number(outputs[key]).toPrecision(4) !== want.toPrecision(4))
      .map(([key, want]) => `${key}: got ${String(outputs[key])}, want ~${want}`);
    check(
      "A: golden row 1 → 2xx, all 8 outputs match at 4 significant figures",
      happy.status >= 200 && happy.status < 300 && mismatches.length === 0,
      `${slice(happy)}; mismatches=${JSON.stringify(mismatches)}`,
    );
    happyMetaMs = (happy.body as { metadata?: { responseTimeMs?: unknown } })
      ?.metadata?.responseTimeMs;
  }

  // B: no cookie → 401, never a 500 — runs in BOTH modes (cookie-free, so on
  // the live edge it proves the route's server-only import graph loads).
  const unauth = await post(GOLDEN_ROW_1_BODY);
  check(
    "B: no cookie → 401 authentication_error (never a 500)",
    unauth.status === 401 && errorOf(unauth.body).type === "authentication_error",
    slice(unauth),
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("C: temperature gate (authenticated 400 naming batteryTemperatureDegreesC)");
    skip("D: load-profile gate (authenticated 400 naming loads)");
    skip("E: latency budget (timed around assertion A)");
  } else {
    // C: 22 °C is not tabulated → 400 naming the offending path, never a 500.
    const badTemp = await post({ ...GOLDEN_ROW_1_BODY, batteryTemperatureDegreesC: 22 }, COOKIE);
    const badTempError = errorOf(badTemp.body);
    check(
      "C: temperature 22 °C → 400 validation_error naming batteryTemperatureDegreesC",
      badTemp.status === 400 && badTempError.type === "validation_error" &&
        issuesOf(badTempError).some((i) => i.path === "batteryTemperatureDegreesC"),
      slice(badTemp),
    );

    // D: zero continuous loads → 400 naming loads (the exactly-one refine), never a 500.
    const noContinuousLoads = GOLDEN_ROW_1_BODY.loads.map((l) => ({ ...l, isContinuous: false }));
    const noCont = await post({ ...GOLDEN_ROW_1_BODY, loads: noContinuousLoads }, COOKIE);
    const noContError = errorOf(noCont.body);
    check(
      "D: zero continuous loads → 400 validation_error naming loads",
      noCont.status === 400 && noContError.type === "validation_error" &&
        issuesOf(noContError).some((i) => i.path === "loads"),
      slice(noCont),
    );

    // E: wall-clock around A's fetch under the loose preview budget; the
    // envelope's own responseTimeMs is carried in the PASS/FAIL line.
    check(
      `E: assertion A end-to-end < ${RESPONSE_TIME_BUDGET_MS} ms (wall-clock=${Math.round(happyElapsedMs)} ms, metadata.responseTimeMs=${String(happyMetaMs)})`,
      happyElapsedMs < RESPONSE_TIME_BUDGET_MS,
      `wall-clock=${Math.round(happyElapsedMs)} ms`,
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed dc-calculate runtime acceptance assertions passed.");
}

void main();
