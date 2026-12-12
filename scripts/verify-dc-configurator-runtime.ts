/**
 * EBATT-305 §8.A runtime acceptance — reliable, browser-free gate for the
 * DC System Configurator wizard. Proves the user-observable surface on a
 * real Workers runtime: the server-rendered page contract (the phase-gate
 * vintage notice in raw HTML before any JS — the wizard body is ssr:false
 * and deliberately NOT asserted here, that is §8.3's job), the wizard's two
 * API flows with the EXACT bodies the shipped UI sends (Sprint-1 case 1
 * pins buildRecommendBody byte-identical to WIZARD_RECOMMEND_BODY below),
 * and the 401-never-500 auth contract. Node fetch sends NO Origin header —
 * immune to the wrangler-route Host/Origin simulation that 403s in-browser
 * session-auth POSTs (No-Smoke/iwo-dbos-stack#46; the wrangler.jsonc `routes`
 * binding makes `wrangler dev` present Host/Origin as `http://ebatt.ai`,
 * defeating the `http://localhost:` escape hatch — `npm run preview:local`
 * avoids it for browser-driven runs). Origin-free requests are allowed either
 * way (auth-middleware.ts:91-104).
 *
 * Prereqs (spec §8.A): d1 migrations apply --local; seed-design-studio-e2e
 * (FIXTURE session); dc_systems count gate 2183; npm run preview; then
 * BASE_URL=http://localhost:8787 npx tsx scripts/verify-dc-configurator-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (the §8.A known-infra live-edge substitute, see
 * iwo-dbos-stack#43) runs ONLY the cookie-free assertions A and D: B/C need
 * the FIXTURE session, which exists only in local D1 and must NEVER be
 * seeded into production. Exit 0 = all executed assertions pass; exit 1 = a
 * failure (prints the offending status + body slice).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { currentVintage, withFreshClones } from "./lib/dc-fresh-fixture";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const PAGE_PATH = "/tools/dc-system-configurator";
const CALCULATE_PATH = "/api/v1/dc-systems/calculate";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/** End-to-end budget, ms (deliberately loose — preview timing is noisy; the
 *  engine's own budget is unit-tested at 250 ms for the full catalog). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** Golden fixture 1 at its derived effective DoD — byte-identical to
 *  GOLDEN_ROW_1_BODY in verify-dc-calculate-runtime.ts L36–47 and to what
 *  buildCalculationInput produces for the filled wizard (Sprint-1 test). */
const CALCULATION_BODY = {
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

/** The EXACT recommend body the wizard sends for au-sydney delivery
 *  (EBATT-678: now with deliveryCountry) — Sprint-1 case 1 pins
 *  buildRecommendBody to this literal via toStrictEqual (probe convention:
 *  duplicated here, no src/ imports). */
const WIZARD_RECOMMEND_BODY = {
  calculation: CALCULATION_BODY,
  landedCostCurrency: "USD",
  delivery: { latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
  deliveryCountry: "AU",
} as const;

/** Assertion-A page literals. VINTAGE_RANGE carries EN-DASH U+2013 — the
 *  server-rendered page copy (page.tsx L81, deployer-verified live), NOT the
 *  ASCII-hyphen dataVintage payload field asserted in C (plan D2: three
 *  different strings, none may be "fixed"). */
const PAGE_H1 = "DC System Configurator";
const VINTAGE_RANGE = "2019–2020";

/** Assertion-B literals — the executed EBATT-303 gate's full 8-key EXPECTED
 *  table (verify-dc-calculate-runtime.ts L53–62; plan D4 superset, strictly
 *  stronger than the spec's 3-key floor). Both sides via toPrecision(4), the
 *  golden-harness idiom: (30160).toPrecision(4) is "3.016e+4", so a plain
 *  string comparison would be a latent bug. */
const EXPECTED_B: Record<string, number> = {
  designEnergyDemandWh: 30160,
  // EBATT-467 Sprint 2: 665.6 → 701.9 and 112.9 → 116.5, and capacityRatingFactor
  // 1.1 → 1.16 below. EBATT-465 (acec6ac5) replaced the capacity rating factor's
  // step lookup with piecewise-linear interpolation; this row's 300 min continuous
  // duty is an interpolant between the 180 min (1.2) and 480 min (1.1) knots, so
  // the factor rose to 1.16 (ADR-017 (c.3), D12(a)). This probe was orphaned when
  // EBATT-465 landed, so it was not re-pinned then. Kept byte-identical to the
  // EXPECTED table in verify-dc-calculate-runtime.ts, which this one mirrors.
  optimumBatteryCapacityAh: 701.9,
  optimumChargerContinuousRatingA: 116.5,
  continuousLoadCurrentA: 46.3,
  totalLoadWatts: 13000,
  batteryAgingFactor: 1.25,
  // EBATT-462: -5 °C is below IEEE 485-2020 Table 1's 4.4 °C floor, so the
  // factor is clamped to the table's coldest row (tables.ts:43). Was 1.37.
  batteryTemperatureCorrectionFactor: 1.3,
  capacityRatingFactor: 1.16,
};

/** Assertion-C literals — derived from two probe-owned current-vintage clones
 *  (703111 of 12956 at 1000 AUD, 703112 of 12622 at 2000 USD), so C is priced
 *  under both the conditional OD-15 and the unconditional OD-37 rule:
 *  703111 costs 1000 × 0.65 × 1.05 = 682.5 (Sydney centroid ≈6 km from the
 *  Eaton origin, same ≤250 km band) and 703112 costs 2000 × 1 × 1.3 = 2600
 *  (Singapore→Sydney ≈6.3e3 km, same ≤10,000 km band). 703112's battery enclosure
 *  depth is overridden to 700 mm, so its footprint is
 *  600×600 + 1600×700 = 1,480,000 mm² against 703111's 1,800,000 mm² (1800×600 +
 *  1200×600) and the 1,640,000 mm² shared by the 26 least-footprint feasible seeded
 *  rows; it stays `smallest` under EBATT-709's all-rows rule as well as today's
 *  priced-only one. Every priced seeded row costs more than both clones, so they win
 *  `cheapest`/`smallest` under either rule. dataVintage is the clone's current
 *  UTC year; reviewStatus is the template's 'unreviewed' (plan D2). */
const APPROX_C: Record<string, number> = {
  "recommendation.cheapest.estimatedLandedCost": 682.5, // clone 703111: 1000 × 0.65 × 1.05
  "recommendation.smallest.estimatedLandedCost": 2600, // clone 703112: 2000 × 1 × 1.3
};
const EXACT_C: Record<string, number | string | boolean> = {
  "recommendation.deliveryEstimated": true,
  "recommendation.cheapest.system.id": 703111, // clone of Eaton 108 V / 198 A / 750 Ah
  "recommendation.cheapest.deliveryCostFactor": 1.05,
  "recommendation.cheapest.priceIndicative": true,
  "recommendation.cheapest.dataVintage": currentVintage(),
  "recommendation.cheapest.reviewStatus": "unreviewed",
  "recommendation.smallest.system.id": 703112, // clone of Eltek 108 V / 126 A / 750 Ah
  "recommendation.smallest.deliveryCostFactor": 1.3,
  "recommendation.smallest.priceIndicative": true,
  "recommendation.smallest.dataVintage": currentVintage(),
  "recommendation.smallest.reviewStatus": "unreviewed",
};

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function get(path: string): Promise<{ status: number; text: string }> {
  // #557: bounded — probeFetch buffers the body inside the timeout window, so the
  // server-rendered HTML assertion A can read `res.text` without a second await.
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { label: `§8.A dcsc GET ${path}` });
  return { status: res.status, text: res.text };
}

async function post(path: string, payload: unknown, cookie?: string): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — assertion D's cookie-free POST consumes anon
  // quota, which a transport retry would double-spend (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    },
    { label: `§8.A dcsc POST ${path}` },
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

function errorOf(body: unknown): { type?: unknown } {
  return (body as { error?: { type?: unknown } })?.error ?? {};
}

/** Walk a dotted path ("recommendation.cheapest.system.id") into the result. */
function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>(
    (acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined),
    obj,
  );
}

function mismatchesOf(
  result: Record<string, unknown>,
  approx: Record<string, number>,
  exact: Record<string, number | string | boolean>,
): string[] {
  const out: string[] = [];
  for (const [path, want] of Object.entries(approx)) {
    const got = at(result, path);
    if (Number(got).toPrecision(4) !== want.toPrecision(4)) {
      out.push(`${path}: got ${String(got)}, want ~${want}`);
    }
  }
  for (const [path, want] of Object.entries(exact)) {
    const got = at(result, path);
    if (got !== want) out.push(`${path}: got ${String(got)}, want ${String(want)}`);
  }
  return out;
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
  console.log(`[§8.A] EBATT-305 dc-configurator runtime acceptance against ${BASE_URL}`);

  // A: page contract, cookie-free — runs in BOTH modes. The server-rendered
  // h1 + §2.4 vintage notice must be in the raw HTML before any JS loads.
  const pageRes = await get(PAGE_PATH);
  const missing = [PAGE_H1, "indicative", VINTAGE_RANGE].filter(
    (needle) => !pageRes.text.includes(needle),
  );
  check(
    "A: GET /tools/dc-system-configurator → 200 (never a 500) with h1 + vintage notice (en-dash) in raw HTML",
    pageRes.status === 200 && missing.length === 0,
    `got ${pageRes.status}; missing=${JSON.stringify(missing)}; body slice=${pageRes.text.slice(0, 200)}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("B: progressive-feedback calculate (authenticated 2xx + 8 outputs at 4 sig figs)");
    skip("C: wizard recommend flow (authenticated 2xx + verified Sydney-delivery literals)");
  } else {
    await withFreshClones([
      { id: 703111, templateId: 12956, totalPrice: 1000 },
      { id: 703112, templateId: 12622, totalPrice: 2000, batteryEnclosureDepthMm: 700 },
    ], async () => {
      // B: the wizard's debounced progressive-feedback call — golden fixture 1
      // over HTTP, all 8 outputs at 4 significant figures.
      const t0 = performance.now();
      const calc = await post(CALCULATE_PATH, CALCULATION_BODY, COOKIE);
      const elapsedMs = performance.now() - t0;
      const calcOutputs = resultOf(calc.body);
      const bMismatches = Object.entries(EXPECTED_B)
        .filter(([key, want]) => Number(calcOutputs[key]).toPrecision(4) !== want.toPrecision(4))
        .map(([key, want]) => `${key}: got ${String(calcOutputs[key])}, want ~${want}`);
      check(
        `B: calculate golden row 1 → 2xx + 8 outputs at 4 sig figs, < ${RESPONSE_TIME_BUDGET_MS} ms (wall-clock=${Math.round(elapsedMs)} ms, metadata.responseTimeMs=${String((calc.body as { metadata?: { responseTimeMs?: unknown } })?.metadata?.responseTimeMs)})`,
        calc.status >= 200 && calc.status < 300 &&
          bMismatches.length === 0 && elapsedMs < RESPONSE_TIME_BUDGET_MS,
        `${slice(calc)}; mismatches=${JSON.stringify(bMismatches)}`,
      );

      // C: the wizard recommend flow — the EXACT body the UI sends (Sprint-1
      // case 1), au-sydney delivery → the two clone literals.
      const rec = await post(RECOMMEND_PATH, WIZARD_RECOMMEND_BODY, COOKIE);
      const cMismatches = mismatchesOf(resultOf(rec.body), APPROX_C, EXACT_C);
      check(
        "C: recommend with au-sydney delivery → 2xx + ids 703111/703112, factors 1.05/1.3, gate fields",
        rec.status >= 200 && rec.status < 300 && cMismatches.length === 0,
        `${slice(rec)}; mismatches=${JSON.stringify(cMismatches)}`,
      );
    });
  }

  // D: auth contract, cookie-free — runs in BOTH modes: the same recommend
  // POST without the cookie must 401 (never a 500, the drawings-500/#304
  // class); on the live edge this proves the route's server-only import
  // graph loads on the real Worker.
  const unauth = await post(RECOMMEND_PATH, WIZARD_RECOMMEND_BODY);
  check(
    "D: recommend without cookie → 401 authentication_error (never a 500)",
    unauth.status === 401 && errorOf(unauth.body).type === "authentication_error",
    slice(unauth),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed dc-configurator runtime acceptance assertions passed.");
}

void main();
