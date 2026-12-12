/**
 * EBATT-304 §8.A runtime acceptance — reliable, browser-free gate. First
 * end-to-end proof of POST /api/v1/dc-systems/recommend on a real Workers
 * runtime: the golden-derived recommendation, the delivery-band variant, the
 * 401 contract for BOTH new routes (/recommend and /import), and the nested
 * Zod path.
 *
 * EBATT-703 (OD-37): every seeded 0064 row is 2019-2020 vintage, so the
 * price-age rule withholds all of them and no seeded row can be a priced pick.
 * The probe therefore inserts two probe-owned current-vintage clones of the
 * rows its golden literals derive from — 703141 (clone of 12956, 1 AUD) and
 * 703142 (clone of 12622, 2,500 USD) through scripts/lib/dc-fresh-fixture.ts —
 * and removes them in `finally`. The clone block (703100-703199) is cleared
 * before insert, so a run killed by `timeout` cannot leak a row into the next
 * leg. Heat load, surplus and the delivery band factors are unchanged (the
 * clones copy those columns); 703142's footprint is overridden to 700 mm
 * battery depth (1,480,000 mm², below every feasible seeded row and its
 * 703141 sibling), so it is `smallest` under the priced-only rule and
 * EBATT-709's all-rows rule alike; only the ids, the vintages, the landed
 * costs and `candidateCount` (676 + 2) move. A third assertion proves
 * the flip: the aged seeded rows are still served, as price-on-request options
 * with vintage "2019-2020" and no price key at either level. Node fetch sends
 * NO Origin header — immune to the wrangler-route Host/Origin simulation that
 * 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46; the
 * wrangler.jsonc `routes` binding makes `wrangler dev` present Host/Origin as
 * `http://ebatt.ai`, defeating the `http://localhost:` escape hatch —
 * `npm run preview:local` avoids it for browser-driven runs). Origin-free
 * requests are allowed either way (auth-middleware.ts:91-104).
 *
 * Prereqs (spec §8.A): d1 migrations apply --local; seed-design-studio-e2e
 * (FIXTURE, shared leg 0250); opennext build; preview on :8788; then
 * BASE_URL=http://localhost:8788 npx tsx scripts/verify-dc-recommend-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (the §8.A known-infra live-edge substitute, see
 * iwo-dbos-stack#43) runs ONLY the cookie-free assertion B: A/A2/C need the
 * FIXTURE session, which exists only in local D1 and must NEVER be seeded
 * into production. Exit 0 = all executed assertions pass; exit 1 = a failure
 * (prints the offending status + body slice; the dc_system_recommend_error
 * log line is in the preview output).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { currentVintage, withFreshClones } from "./lib/dc-fresh-fixture";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const IMPORT_PATH = "/api/v1/dc-systems/import";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/** End-to-end budget, ms (deliberately loose — preview timing is noisy; the
 *  engine's own budget is unit-tested at 250 ms for the full catalog). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** Golden fixture 1 at its derived effective DoD — the deployed calculate
 *  probe's exact body (verify-dc-calculate-runtime.ts L36–47), nested per
 *  dcSystemRecommendInputSchema. */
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

const RECOMMEND_BODY = { calculation: CALCULATION_BODY, landedCostCurrency: "USD" } as const;

/** The Eaton origin (seed id 12956) — distance 0 → band factor 1.05;
 *  Eltek Singapore→Sydney ≈ 6,296 km → factor 1.3. */
const DELIVERY = { latitudeDeg: -33.92101, longitudeDeg: 151.184037 } as const;

/** EBATT-703 OD-37: the only priced rows in the seeded catalog are these
 *  probe-owned current-vintage clones (703100-703199 block, A3.2). Prices are
 *  distinct from every other leg's clone of the same template. */
const CLONES = [
  { id: 703141, templateId: 12956, totalPrice: 1 },
  { id: 703142, templateId: 12622, totalPrice: 2500, batteryEnclosureDepthMm: 700 },
] as const;
const CLONE_CHEAPEST_ID = 703141;
const CLONE_SMALLEST_ID = 703142;
const FRESH_VINTAGE = currentVintage();

/** A price-on-request option must carry no price key at either level. */
const PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
] as const;

/** §8.A-A literals — hardcoded per the probe convention (no src/ imports).
 *  APPROX_* sides are compared via toPrecision(4), the golden-harness idiom:
 *  (25030).toPrecision(4) is "2.503e+4", so a plain-literal string comparison
 *  would be a latent bug. EXACT_* sides (ids, counts, footprint, band
 *  factors, gate fields) are === — 4-sig-fig comparison would let a
 *  neighbouring catalog id pass. */
const APPROX_A: Record<string, number> = {
  // Provenance (EBATT-702 Sprint 4; re-derived, NOT copied from this probe's response — SPEC N3).
  // Two intended product commits moved these literals:
  //   EBATT-462: -5 °C is below IEEE 485-2020 Table 1's 4.4 °C floor → the temperature
  //     correction factor clamps to 1.3 (was 1.37), tables.ts:43.
  //   EBATT-465 (acec6ac5a, #881; ADR-017 (c.3)): the 300-min step lookup became
  //     piecewise-linear over CAPACITY_RATING_KNOTS (tables.ts:92-97, interpolator :192):
  //     1.2 + (300−180)/300 × (1.1−1.2) = 1.16 (was 1.1).
  // Derivation from engine.ts:88-95 and the 0064 seed:
  //   designEnergyDemandWh = (5000×300/60 + 8000×1/60) × 1.2 = 30160 Wh
  //   capacity = 30160 × 1.25 (tables.ts:12) × 1.3 × 1.16 / (108 × 0.75) = 701.8716 Ah
  //   charger  = 701.8716 × 0.10 + 5000/108 = 116.4835 A
  //   candidateCount 678 = the 676 feasible 0064 rows (2183 with 108 V, charger
  //     ≥ 116.4835 A and capacity ≥ 701.8716 Ah) + the two fresh clones; clone
  //     703141 of 12956 (750 Ah) is cheapest, clone 703142 of 12622 (126 A) smallest.
  //   surplus = 1 − requirement/rating: 1 − 701.8716/750 = 0.064171 (12956 clone);
  //     1 − 116.4835/126 = 0.075528 (12622 clone).
  //   landed cost of the 703141 clone = 1 AUD × 0.65 × factor (1.0 / 1.05);
  //     703142 clone = 2,500 USD × 1.0 × factor (1.0 / 1.3).
  //   703142's battery enclosure depth is overridden to 700 mm: footprint 600×600 + 1600×700
  //     = 1,480,000 mm² is below the 1,640,000 mm² shared by the 26 least-footprint feasible
  //     seeded rows (lowest id 12574) and below 703141's 1,800,000, so it stays `smallest`
  //     under the priced-only rule and under EBATT-709's all-rows rule alike.
  // Registered by .github/ra-legs/2650-dc-recommend.sh (EBATT-702, #886).
  "requirement.optimumBatteryCapacityAh": 701.8716,
  "requirement.optimumChargerContinuousRatingA": 116.4835,
  "recommendation.cheapest.estimatedLandedCost": 0.65, // 1 × 0.65 × 1.0
  "recommendation.cheapest.landedCostCurrencyConversion": 0.65,
  "recommendation.cheapest.typicalHeatLoadW": 2673, // 198 × 135 × 0.1
  "recommendation.cheapest.surplusBatteryCapacity": 0.064171,
  "recommendation.smallest.typicalHeatLoadW": 1701, // 126 × 135 × 0.1
  "recommendation.smallest.surplusChargingCapacity": 0.075528,
};
const EXACT_A: Record<string, number | string | boolean> = {
  "recommendation.candidateCount": 678,
  "recommendation.deliveryEstimated": false,
  skippedOriginRows: 0,
  "recommendation.cheapest.system.id": CLONE_CHEAPEST_ID, // clone of Eaton 108 V / 198 A / 750 Ah
  "recommendation.cheapest.landedCostCurrency": "USD",
  "recommendation.cheapest.reviewStatus": "unreviewed",
  "recommendation.cheapest.dataVintage": FRESH_VINTAGE,
  "recommendation.cheapest.priceIndicative": true,
  "recommendation.smallest.system.id": CLONE_SMALLEST_ID, // clone of Eltek 108 V / 126 A / 750 Ah
  "recommendation.smallest.footprintSqMm": 1480000, // 600×600 + 1600×700
  "recommendation.smallest.reviewStatus": "unreviewed",
  "recommendation.smallest.dataVintage": FRESH_VINTAGE,
  "recommendation.smallest.priceIndicative": true,
};

const APPROX_A2: Record<string, number> = {
  "recommendation.cheapest.estimatedLandedCost": 0.6825, // 1 × 0.65 × 1.05
  "recommendation.smallest.estimatedLandedCost": 3250, // 2,500 × 1.0 × 1.3
};
const EXACT_A2: Record<string, number | boolean> = {
  "recommendation.deliveryEstimated": true,
  "recommendation.cheapest.system.id": CLONE_CHEAPEST_ID,
  "recommendation.cheapest.deliveryCostFactor": 1.05,
  "recommendation.smallest.system.id": CLONE_SMALLEST_ID,
  "recommendation.smallest.deliveryCostFactor": 1.3,
};

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function post(path: string, payload: unknown, cookie?: string): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(payload),
  });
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
  console.log(`[§8.A] EBATT-304 dc-recommend runtime acceptance against ${BASE_URL}`);

  if (LIVE_CONTRACT_ONLY) {
    skip("A: golden-derived recommendation (authenticated 2xx + verified literals)");
    skip("A2: delivery variant (band factors 1.05/1.3)");
  } else {
    // EBATT-703: the fresh clones are the only priced rows (OD-37 withholds
    // every 2019-2020 seeded row); they are inserted for A/A2 and removed here.
    await withFreshClones(CLONES, async () => {
      // A: seeded session, no delivery → 2xx, every verified literal matches.
      const t0 = performance.now();
      const happy = await post(RECOMMEND_PATH, RECOMMEND_BODY, COOKIE);
      const elapsedMs = performance.now() - t0;
      const happyResult = resultOf(happy.body);
      const aMismatches = mismatchesOf(happyResult, APPROX_A, EXACT_A);
      check(
        `A: recommend without delivery → 2xx + verified literals, < ${RESPONSE_TIME_BUDGET_MS} ms (wall-clock=${Math.round(elapsedMs)} ms, metadata.responseTimeMs=${String((happy.body as { metadata?: { responseTimeMs?: unknown } })?.metadata?.responseTimeMs)})`,
        happy.status >= 200 && happy.status < 300 &&
          aMismatches.length === 0 && elapsedMs < RESPONSE_TIME_BUDGET_MS,
        `${slice(happy)}; mismatches=${JSON.stringify(aMismatches)}`,
      );

      // A-OD37: the flip this sprint ships — aged seeded rows are still served,
      // after the two priced clones, as price-on-request options with no price
      // key at either level (the first withheld row on fit is seed 12622).
      const options = at(happyResult, "recommendation.options");
      const withheld = Array.isArray(options)
        ? (options[2] as Record<string, unknown> | undefined)
        : undefined;
      const withheldSystem =
        withheld && typeof withheld.system === "object"
          ? (withheld.system as Record<string, unknown>)
          : undefined;
      const leaked = PRICE_KEYS.filter(
        (key) => withheld?.[key] !== undefined || withheldSystem?.[key] !== undefined,
      );
      check(
        "A-OD37: aged seeded rows are price-on-request options (id 12622, vintage 2019-2020, no price key at either level)",
        withheld?.priceOnRequest === true &&
          withheld?.dataVintage === "2019-2020" &&
          withheldSystem?.id === 12622 &&
          withheldSystem?.totalPrice === undefined &&
          withheldSystem?.currencyType === undefined &&
          leaked.length === 0,
        `options=${JSON.stringify(options)?.slice(0, 400)}; leaked=${JSON.stringify(leaked)}`,
      );

      // A2: same body + delivery at the Eaton origin → band factors 1.05/1.3.
      const delivered = await post(RECOMMEND_PATH, { ...RECOMMEND_BODY, delivery: DELIVERY }, COOKIE);
      const a2Mismatches = mismatchesOf(resultOf(delivered.body), APPROX_A2, EXACT_A2);
      check(
        "A2: recommend with delivery at the Eaton origin → deliveryEstimated + factors 1.05/1.3",
        delivered.status >= 200 && delivered.status < 300 && a2Mismatches.length === 0,
        `${slice(delivered)}; mismatches=${JSON.stringify(a2Mismatches)}`,
      );
    });
  }

  // B: no cookie → 401, never a 500 — runs in BOTH modes against BOTH new
  // routes (cookie-free, so on the live edge it proves each route's
  // server-only import graph loads on the Worker).
  const unauthRecommend = await post(RECOMMEND_PATH, RECOMMEND_BODY);
  check(
    "B: /recommend without cookie → 401 authentication_error (never a 500)",
    unauthRecommend.status === 401 &&
      errorOf(unauthRecommend.body).type === "authentication_error",
    slice(unauthRecommend),
  );
  const unauthImport = await post(IMPORT_PATH, RECOMMEND_BODY);
  check(
    "B: /import without cookie → 401 authentication_error (never a 500)",
    unauthImport.status === 401 &&
      errorOf(unauthImport.body).type === "authentication_error",
    slice(unauthImport),
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("C: temperature gate (authenticated 400 naming calculation.batteryTemperatureDegreesC)");
  } else {
    // C: 22 °C is not tabulated → 400 naming the NESTED path (the recommend
    // schema nests the calculation object — plan D4), never a 500.
    const badTemp = await post(
      RECOMMEND_PATH,
      { ...RECOMMEND_BODY, calculation: { ...CALCULATION_BODY, batteryTemperatureDegreesC: 22 } },
      COOKIE,
    );
    const badTempError = errorOf(badTemp.body);
    check(
      "C: temperature 22 °C → 400 validation_error naming calculation.batteryTemperatureDegreesC",
      badTemp.status === 400 && badTempError.type === "validation_error" &&
        issuesOf(badTempError).some(
          (i) => i.path === "calculation.batteryTemperatureDegreesC",
        ),
      slice(badTemp),
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed dc-recommend runtime acceptance assertions passed.");
}

void main();
