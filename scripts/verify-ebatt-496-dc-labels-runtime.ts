/**
 * EBATT-496 §8.A runtime acceptance — browser-free gate for the demo-label fix.
 *
 * EBATT-496 is a PRESENTATION-ONLY spec: it relabels five strings and must move
 * ZERO numbers. So this probe does not assert a new behaviour — it asserts that
 * nothing moved, and that the PREMISE of the label fix holds against real
 * catalogue data rather than a fixture.
 *
 * The defect: `DcRecommendationCards.tsx` rendered `chargerInputSupply` as
 * `` `${n} V supply` ``, so every recommendation card read "2 V supply" or
 * "3 V supply". That column is a phase/pole count — across all 2,183 rows of
 * migrations/0064_dc-systems-catalog-seed.sql it holds only 2 or 3, always
 * equal to `charger_input_mcb_poles_count`. Assertion C re-checks that premise
 * on the live catalogue: if a returned system ever carries a value outside
 * {2, 3}, the phase labelling is wrong at the root and this needs the owner,
 * not a code change (plan §10 "definition of failure").
 *
 * Node's `fetch` sends NO Origin header, so this is immune to the wrangler-route
 * Host/Origin simulation that 403s in-browser session-auth POSTs
 * (No-Smoke/iwo-dbos-stack#46). No Chromium, and NO `opennext build` in the
 * gating dispatch — the on-screen strings are proved by the non-blocking
 * Playwright lane (`e2e/ebatt-496-demo-labels.runtime.spec.ts`) and the spec
 * §8.C human checklist, not here.
 *
 * Prereqs (mirroring verify-dc-configurator-runtime.ts):
 *   d1 migrations apply --local; seed-design-studio-e2e (FIXTURE session);
 *   npm run preview:local; then
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-ebatt-496-dc-labels-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 runs ONLY the cookie-free assertion E: A–D need the
 * FIXTURE session, which exists only in local D1 and must NEVER be seeded into
 * production. Exit 0 = all executed assertions pass; exit 1 = a failure.
 *
 * EBATT-703 (OD-37): B and C now assert a probe-owned current-vintage clone of
 * template 12956 (id 703121, 2 AUD) instead of relying on a seeded row being
 * priced. It is inserted through `scripts/lib/dc-fresh-fixture.ts` and removed in
 * `finally`, so the leg holds before and after the price-age rule flip. The
 * live-substitute mode still skips A–D.
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";
import { withFreshClones } from "./lib/dc-fresh-fixture";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/**
 * Spec §8.B, driven by hand against production on 2026-09-21: 500 W for 480 min,
 * 108 V nominal, 85% DoD, 25 °C, 10% future growth, 10% design margin, 10%
 * recharge rate, Sydney delivery.
 *
 * `batteryTemperatureDegreesC` must be one of [-5,0,5,10,15,20,25,30,35] and the
 * schema `.refine`s that exactly one load is continuous — both satisfied.
 * `landedCostCurrency` is left defaulted ("USD"); it affects no assertion here.
 */
const DEMO_BODY = {
  calculation: {
    nominalBatteryVoltage: 108,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 85,
    rechargeRatePercent: 10,
    loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
  },
  delivery: { latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
} as const;

/**
 * Spec §8.B expected outputs. EXACT on the two energies, ±0.1 on the two derived
 * amperages. Field names VERIFIED against src/lib/calculations/shared/dc-system-types.ts
 * (the spec's `optimumChargerRatingA` does not exist — the real name is
 * `optimumChargerContinuousRatingA`, and all four are nested under `requirement`).
 *
 * ANY deviation means this presentation-only spec broke something real. Per spec
 * §8.B the tester must HALT rather than adjust an expectation here.
 */
const EXACT_ENERGIES: Record<string, number> = {
  totalEnergyDemandWh: 4000,
  designEnergyDemandWh: 4800,
};
const APPROX_AMPS: Record<string, number> = {
  optimumBatteryCapacityAh: 71.9,
  optimumChargerContinuousRatingA: 11.8,
};
const AMP_TOLERANCE = 0.1;
/**
 * The energies are still asserted EXACT — this epsilon absorbs IEEE-754
 * representation noise ONLY. `designEnergyDemandWh` is computed additively as
 * `total * (1 + growth + margin)` (engine.ts L37–39), and 4000 * (1 + 0.1 + 0.1)
 * evaluates to 4800.000000000001 in double precision. The failure mode this
 * assertion exists to catch — the compounded `total * 1.1 * 1.1` form — yields
 * 4840, missing by 40, i.e. seven orders of magnitude beyond this epsilon. So
 * the HALT condition is untouched; only the false positive is removed.
 */
const ENERGY_TOLERANCE = 1e-6;

/** The only values `charger_input_supply` may hold (spec §2, 2,183-row census). */
const VALID_INPUT_SUPPLY = new Set([2, 3]);

interface ProbeResult {
  status: number;
  body: unknown;
}

async function post(payload: unknown, cookie?: string): Promise<ProbeResult> {
  // #557: bounded, non-retrying. NOT for an anon-quota reason — this route has
  // none: `authenticateRequest` rejects a cookie-free POST with 401 before any
  // quota is consulted (recommend/route.ts:56-62, auth-middleware.ts:108-115),
  // which is exactly what leg E asserts. Non-retrying because a transport retry
  // would turn a single 401 verdict into an ambiguous burst and would mask a
  // genuine 500 behind a later success.
  const res = await probeFetch(
    `${BASE_URL}${RECOMMEND_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    },
    { label: `§8.A ebatt-496 POST ${RECOMMEND_PATH}` },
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
    (acc, key) =>
      acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined,
    obj,
  );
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

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-496 demo-label runtime acceptance against ${BASE_URL}`);

  if (LIVE_CONTRACT_ONLY) {
    skip("A: recommend → 200 (never 500/503)");
    skip("B: at least one recommended system");
    skip("C: every returned chargerInputSupply ∈ {2,3} (the label fix's premise)");
    skip("D: the four §8.B numbers are unchanged");
  } else {
    // EBATT-703 (A3.2): a probe-owned current-vintage clone of 12956 at 2 AUD is priced
    // under both the conditional OD-15 rule and the unconditional OD-37 rule, and wins
    // `cheapest` under both. Price 2 keeps it distinct from leg 0200's clone (price 1).
    const served = await withFreshClones(
      [{ id: 703121, templateId: 12956, totalPrice: 2 }],
      async () => {
        const rec = await post(DEMO_BODY, COOKIE);

        // A — the #304-class rule: a contract failure is a 4xx, never a 500.
        check(
          "A: recommend with the §8.B demo payload → 200 (never 500/503)",
          rec.status === 200,
          slice(rec),
        );

        const result = resultOf(rec.body);
        const cheapest = at(result, "recommendation.cheapest");
        const candidateCount = at(result, "recommendation.candidateCount");

        // B — there is something to render a card for.
        check(
          "B: at least one recommended system (recommendation.cheapest is non-null)",
          cheapest !== null && cheapest !== undefined,
          slice(rec),
        );
        check(
          "B: recommend serves the probe-owned current-vintage clone (cheapest id 703121)",
          cheapest !== null && cheapest !== undefined &&
            Number(at(result, "recommendation.cheapest.system.id")) === 703121,
          slice(rec),
        );

        // Spec §8.B recorded 978 matching systems on 2026-09-21. The catalogue may
        // legitimately grow, so this is logged for drift visibility and gated only
        // on > 0 (plan R5) — NOT pinned to 978.
        console.log(`      candidateCount=${String(candidateCount)} (spec §8.B recorded 978)`);
        check(
          "B2: candidateCount > 0",
          typeof candidateCount === "number" && candidateCount > 0,
          `got ${String(candidateCount)}`,
        );

        // C — the PREMISE of the whole label fix, checked against real catalogue
        // data. NOTE: the response returns only `cheapest` and `smallest`, not all
        // ~978 matches, so this covers the TWO systems a user actually sees on a
        // card — not the full catalogue. Stated plainly so the guarantee is not
        // over-read (plan F6).
        const supplies = [
          ["cheapest", at(result, "recommendation.cheapest.system.chargerInputSupply")],
          ["smallest", at(result, "recommendation.smallest.system.chargerInputSupply")],
        ].filter(([, v]) => v !== null && v !== undefined) as [string, unknown][];
        const badSupplies = supplies.filter(([, v]) => !VALID_INPUT_SUPPLY.has(Number(v)));
        check(
          `C: every returned chargerInputSupply ∈ {2,3} — the phase-label premise (checked on ${supplies.length} returned system(s), not the full catalogue)`,
          supplies.length > 0 && badSupplies.length === 0,
          `values=${JSON.stringify(supplies)}; outside {2,3}=${JSON.stringify(badSupplies)}`,
        );

        return { rec, result };
      },
    );
    const { rec, result } = served;

    // D — ZERO numeric change is the hard constraint (spec §1.3). A moved number
    // means this presentation-only spec broke something: HALT, do not re-pin.
    const mismatches: string[] = [];
    for (const [key, want] of Object.entries(EXACT_ENERGIES)) {
      const raw = at(result, `requirement.${key}`);
      const got = Number(raw);
      // The finiteness guard is load-bearing: a missing field gives NaN, and
      // `Math.abs(NaN) > eps` is FALSE — an epsilon alone would pass silently
      // on an absent number, which the previous strict `!==` did catch.
      if (!Number.isFinite(got) || Math.abs(got - want) > ENERGY_TOLERANCE) {
        mismatches.push(`${key}: got ${String(raw)}, want exactly ${want} (±${ENERGY_TOLERANCE})`);
      }
    }
    for (const [key, want] of Object.entries(APPROX_AMPS)) {
      const got = Number(at(result, `requirement.${key}`));
      if (!Number.isFinite(got) || Math.abs(got - want) > AMP_TOLERANCE) {
        mismatches.push(`${key}: got ${String(got)}, want ${want} ±${AMP_TOLERANCE}`);
      }
    }
    check(
      `D: the four §8.B numbers are unchanged (4000/4800 exact ±${ENERGY_TOLERANCE} float noise; 71.9/11.8 ±${AMP_TOLERANCE})`,
      mismatches.length === 0,
      `${slice(rec)}; mismatches=${JSON.stringify(mismatches)}`,
    );
  }

  // E — auth contract, cookie-free: runs in BOTH modes. On the live edge this
  // proves the route's server-only import graph loads on the real Worker at all
  // (the drawings-500 / #304 class), which is the part of §8.A a mock cannot give.
  const unauth = await post(DEMO_BODY);
  check(
    "E: recommend without cookie → 401 authentication_error (never a 500)",
    unauth.status === 401 && errorOf(unauth.body).type === "authentication_error",
    slice(unauth),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed EBATT-496 runtime acceptance assertions passed.");
}

void main();
