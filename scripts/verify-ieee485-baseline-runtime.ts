/**
 * EBATT-407 §8.A runtime acceptance (Sprint 4) — browser-free characterization gate.
 *
 * Sprints 1-3 pin both engines under vitest, which MOCKS the Workers runtime.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every mock and 500'd on the live Worker.
 * This probe POSTs the Sprint 1 pinned case anonymously to a REAL Workers
 * preview and asserts the headline number the deployed edge returns, so the
 * characterization suite has a live-edge leg and not only a mocked one.
 *
 * Expected values are NOT re-derived here. Every literal below is the same
 * literal the shipped, green Sprint 1/2 suites assert:
 *   - requiredCellCapacity 120, cellsInSeries 24, agingFactor 1.25,
 *     energyCapacity 5.8 (#709), uncorrectedCellSize 83.33333333333333
 *     — src/__tests__/calculations/ieee485-characterization.test.ts
 *   - agingFactor 1.5 override → requiredCellCapacity 144
 *     — src/__tests__/calculations/ieee485-characterization-matrix.test.ts
 * If the edge disagrees with one of them, that is a FINDING — the pins and the
 * deployed Worker have diverged, which is exactly what this spec exists to
 * detect. Do NOT edit the expected literal to match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * Do NOT copy the `power: 500` literal from
 * scripts/verify-ebatt-363-anon-quota-runtime.ts:57 — that probe asserts status
 * codes only; this one asserts a number, and 500 would size the battery 1000x.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * The route is authenticateRequestAllowAnon, so a cookie-free POST is served
 * and metered rather than 401'd.
 *
 * DCSC IS DELIBERATELY NOT PROBED HERE. POST /api/v1/dc-systems/calculate uses
 * authenticateRequest with NO anonymous path, so a cookie-free probe gets 401
 * and proves nothing about the arithmetic. Seeding a session for it would pull
 * scripts/seed-design-studio-e2e.ts into this item's blast radius for no gain —
 * the DCSC live edge is already exercised by scripts/verify-dc-send-runtime.ts
 * and e2e/ebatt-330-dcsc-persistence.runtime.spec.ts. The omission is printed
 * as an explicit SKIP line below so it is visible in CI rather than silent.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-363
 * anon-quota step — which already sits after the preview start and after the
 * local D1 migration step, this probe's two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0073
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-baseline
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ieee485-baseline-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** The Sprint 1 pinned case in wire form — 500 W / 8 h / 48 V VRLA.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  never reads it, and it is kept only for fidelity with the Sprint 1 fixture.
 *  Literal per the probe convention — no src/ imports. */
const PINNED_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 0.5,
      current: 10.416667,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-407 baseline",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The same system plus the #638 override. The wire field is `agingFactor`
 *  (ieee485InputSchema, schemas.ts:36, bounds 1.0-2.0); route.ts:116-126 passes
 *  it as the 6th positional arg `agingFactorOverride`. Spread rather than
 *  retyped so the only difference from PINNED_BODY stays the override. */
const OVERRIDE_BODY = { ...PINNED_BODY, agingFactor: 1.5 } as const;

const EXPECTED_CAPACITY_AH = 120;
const EXPECTED_ENERGY_KWH = 5.8; // #709: from the ceiled 120 Ah (was 5.7)
const EXPECTED_CELLS_IN_SERIES = 24;
const EXPECTED_AGING_FACTOR = 1.25;
const EXPECTED_UNCORRECTED_AH = 83.33333333333333;
const UNCORRECTED_TOLERANCE = 1e-9;
const EXPECTED_OVERRIDE_CAPACITY_AH = 144;
const EXPECTED_OVERRIDE_AGING_FACTOR = 1.5;
/** ANON_CALC_FREE_USES_BY_SCOPE.ieee485 (src/lib/quota/anon-calc-quota.ts:44).
 *  A STRING because Headers.get returns a string — comparing to the number 3
 *  would fail against a healthy edge. */
const EXPECTED_QUOTA_LIMIT = "3";
/** src/lib/auth/anon-session.ts:14 */
const ANON_COOKIE_NAME = "ebatt_anon_sid";

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  limit: string | null;
}

/** One cookie-free POST. Both calls send NO Cookie header and neither threads
 *  the other's Set-Cookie, so each mints its OWN anon id and consumes 1 of that
 *  id's own 3 free uses — two fresh ids, one use each, two anon_calc_quota rows
 *  per run. That is why this probe cannot starve the sibling EBATT-363 step's
 *  budget: quota is session-keyed, and these sessions are new every run. */
async function post(body: unknown): Promise<ProbeResponse> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    // Stays at the default retries: 0. This POST consumes anon quota, so a
    // retry would burn a free use of the same id and could turn a 200 into a
    // 429 — the one status R1 must never see. Do not "fix".
    { label: "§8.A IEEE 485 baseline POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body: parsed,
    setCookie: res.headers.get("set-cookie"),
    limit: res.headers.get("x-anon-quota-limit"),
  };
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }` (route.ts:138-144). */
function resultOf(r: ProbeResponse): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-407 IEEE 485 characterization baseline against ${BASE_URL}`,
  );

  const pinned = await post(PINNED_BODY);
  const result = resultOf(pinned);

  // R1 asserts strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means
  // the anon quota engaged and the sizing arithmetic never ran, so a loose
  // check would pass while proving nothing about the number.
  check(
    `R1 status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    pinned.status === 200,
    slice(pinned),
  );

  // R2 is the load-bearing assertion: the live edge agrees with the Sprint 1
  // pin. ceil(83.3333… × 1.0 × 1.25 × 1.15) = ceil(119.79166666666664) = 120.
  check(
    `R2 result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH}`,
    result.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(result.requiredCellCapacity)}; ${slice(pinned)}`,
  );

  // R3 is emitted as one check() per clause so a CI failure names which field
  // moved rather than reporting a single &&-ed boolean.
  check(
    `R3a result.energyCapacity === ${EXPECTED_ENERGY_KWH}`,
    result.energyCapacity === EXPECTED_ENERGY_KWH,
    `got ${JSON.stringify(result.energyCapacity)}`,
  );
  check(
    `R3b result.cellsInSeries === ${EXPECTED_CELLS_IN_SERIES}`,
    result.cellsInSeries === EXPECTED_CELLS_IN_SERIES,
    `got ${JSON.stringify(result.cellsInSeries)}`,
  );
  check(
    `R3c result.agingFactor === ${EXPECTED_AGING_FACTOR}`,
    result.agingFactor === EXPECTED_AGING_FACTOR,
    `got ${JSON.stringify(result.agingFactor)}`,
  );

  // R4 proves the duty-cycle arithmetic crossed the wire intact, not just the
  // ceiled headline: 120 would still be reached from a range of raw values.
  const uncorrected = result.uncorrectedCellSize;
  check(
    `R4 result.uncorrectedCellSize within ${UNCORRECTED_TOLERANCE} of ${EXPECTED_UNCORRECTED_AH}`,
    typeof uncorrected === "number" &&
      Math.abs(uncorrected - EXPECTED_UNCORRECTED_AH) < UNCORRECTED_TOLERANCE,
    `got ${JSON.stringify(uncorrected)}`,
  );

  // R5: the probe's own metering is visible. Set-Cookie is emitted only when no
  // valid cookie arrived (route.ts:60-67), which a cookie-free POST guarantees.
  check(
    `R5a Set-Cookie contains ${ANON_COOKIE_NAME}=`,
    (pinned.setCookie ?? "").includes(`${ANON_COOKIE_NAME}=`),
    `set-cookie=${String(pinned.setCookie)}`,
  );
  check(
    `R5b X-Anon-Quota-Limit === "${EXPECTED_QUOTA_LIMIT}"`,
    pinned.limit === EXPECTED_QUOTA_LIMIT,
    `got ${JSON.stringify(pinned.limit)}`,
  );

  // R6: the #638 override still reaches the edge — ceil(83.3333… × 1.5 × 1.15)
  // = 144, a 24 Ah gap from R2's 120 that only the override can produce.
  const override = await post(OVERRIDE_BODY);
  const overrideResult = resultOf(override);
  check(
    `R6a agingFactor 1.5 → result.requiredCellCapacity === ${EXPECTED_OVERRIDE_CAPACITY_AH}`,
    override.status === 200 &&
      overrideResult.requiredCellCapacity === EXPECTED_OVERRIDE_CAPACITY_AH,
    `got ${JSON.stringify(overrideResult.requiredCellCapacity)}; ${slice(override)}`,
  );
  check(
    `R6b agingFactor 1.5 → result.agingFactor === ${EXPECTED_OVERRIDE_AGING_FACTOR}`,
    overrideResult.agingFactor === EXPECTED_OVERRIDE_AGING_FACTOR,
    `got ${JSON.stringify(overrideResult.agingFactor)}`,
  );

  // NOT a check() and NOT a PASS — a skip rendered as a pass is how a suite
  // goes green while asserting nothing. See the header for why DCSC is omitted.
  console.log("SKIP (by design): DCSC calculate — auth-gated, see header");

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-407 IEEE 485 characterization baseline assertions passed.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
