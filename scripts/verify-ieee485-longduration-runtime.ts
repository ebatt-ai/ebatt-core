/**
 * EBATT-414 §8.A runtime acceptance (Sprint 3) — browser-free characterization gate
 * for the `#705` long-duration Kt clamp.
 *
 * Sprints 1-2 pin six duty-cycle SHAPES under vitest, which MOCKS the Workers
 * runtime. `.claude/rules/quality-gates.md` treats mock-green as not-done: the
 * Design Studio drawings-500 (#304) passed every mock and 500'd on the live
 * Worker. This probe POSTs the Sprint 2 L1 case anonymously to a REAL Workers
 * preview and asserts the deployed edge returns the same clamped number, so the
 * shape suite has a live-edge leg and not only a mocked one.
 *
 * THIS IS NOT A CORRECTNESS CLAIM. 1725 Ah is KNOWN-WRONG pending item **P15**
 * (`#705`) and the ADR question (k) in P07: the vrla Kt table ends at 480 min
 * (kt-factors.ts:22) and interpolateFromTable clamps past the last entry
 * (utils-math.ts:40-41), so a 24-hour discharge is sized at Kt = 1.0 exactly as
 * an 8-hour one is. This probe records that behaviour on the live edge; it does
 * not endorse it.
 *
 * Expected values are NOT re-derived here. Every literal below is the same
 * literal the shipped, green Sprint 2 vitest rows assert
 * (src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts — the L1 case at
 * :193-210 and the L1/C1 non-vacuity case at :212-223):
 *   - L1: 2.4 kW held 1440 min → requiredCellCapacity 1725, worstCaseKt 1.0,
 *     periods.length 1, periods[0].timeToEnd 1440, periods[0].Kt 1.0
 *   - C1: the same system over 480 min → requiredCellCapacity 575
 *   - the falsifiable relation: 1725 / 575 === 3, the pure time factor
 * If the edge disagrees with one of them, that is a FINDING — the pins and the
 * deployed Worker have diverged, which is exactly what this spec exists to
 * detect. Do NOT edit the expected literal to match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 2.4 kW load is `power: 2.4`.
 * Writing `power: 2400` would ask for 2400 kW and inflate the row 1000x.
 *
 * The response envelope is `{ success, result, metadata }` — read `body.result.*`,
 * NOT `body.data.*`. `apiSuccess` (src/lib/api/response.ts:42-53) is called at
 * route.ts:138-144. A probe written against `data.*` reads `undefined` and fails
 * against a perfectly HEALTHY edge.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * The route is authenticateRequestAllowAnon, so a cookie-free POST is served
 * and metered rather than 401'd.
 *
 * Quota: each cookie-free POST mints its OWN anon id and spends 1 of that id's
 * 3 free uses (src/lib/quota/anon-calc-quota.ts:44). Two POSTs = two fresh ids,
 * one use each, so this probe cannot starve the sibling EBATT-363/407 steps —
 * quota is session-keyed and these sessions are new every run.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-407
 * baseline step — which already sits after the preview start and after the
 * local D1 migration step, this probe's two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0073
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-longduration
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ieee485-longduration-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** The Sprint 2 L1 row in wire form — 2.4 kW / 1440 min / 48 V VRLA.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  recomputes it, and it is kept only for fidelity with the Sprint 2 fixture's
 *  `step()` helper (shapes test :58-76), which sets it to powerKw*1000/48.
 *  `inverterEfficiency` is sent explicitly as 1 — loadStepSchema would default
 *  it to 0.92 (schemas.ts:20), which a `type: "dc"` load ignores, but sending it
 *  keeps this body byte-identical to the vitest fixture.
 *  Literal per the probe convention — no src/ imports. */
const L1_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 2.4,
      current: 50,
      startTime: 0,
      endTime: 1440,
      duration: 1440,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-414 L1 long-duration pin",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** C1, the Sprint 2 control. Identical to L1 but for the 480-minute window, so
 *  the R8 ratio isolates the clamp and nothing else. Spread rather than retyped
 *  so the only difference from L1_BODY stays the duration. */
const C1_BODY = {
  ...L1_BODY,
  loads: [
    {
      ...L1_BODY.loads[0],
      endTime: 480,
      duration: 480,
      description: "EBATT-414 C1 control",
    },
  ],
} as const;

const EXPECTED_CAPACITY_AH = 1725; // shapes test :208, L1 case
const EXPECTED_CONTROL_CAPACITY_AH = 575; // shapes test :150, C1 control case
const EXPECTED_WORST_CASE_KT = 1.0; // the high clamp (utils-math.ts:40-41)
const EXPECTED_PERIOD_COUNT = 1;
const EXPECTED_TIME_TO_END = 1440;
/** 1440/480 and 1725/575 — the pure time factor. shapes test :222-223. */
const EXPECTED_RATIO = 3;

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
    { label: "§8.A IEEE 485 long-duration POST" },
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

/** One duty-cycle period as it crosses the wire. Only the two fields this probe
 *  asserts are named; the engine returns more (shared/types.ts:22). */
interface WirePeriod {
  timeToEnd?: unknown;
  Kt?: unknown;
}

function periodsOf(result: Record<string, unknown>): WirePeriod[] {
  const p = result.periods;
  return Array.isArray(p) ? (p as WirePeriod[]) : [];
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
    `[§8.A] EBATT-414 IEEE 485 long-duration clamp against ${BASE_URL}`,
  );

  const long = await post(L1_BODY);
  const result = resultOf(long);
  const periods = periodsOf(result);

  // R1 asserts strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means
  // the anon quota engaged and the sizing arithmetic never ran, so a loose
  // check would pass while proving nothing about the number. A 400 would mean
  // an undiscovered duration bound on the calculate path — see plan F4.
  check(
    `R1 status === 200 (not 500, not 400, and not 429 — a 429 means the arithmetic never ran)`,
    long.status === 200,
    slice(long),
  );

  // R2 is the load-bearing assertion: the live edge agrees with the Sprint 2
  // L1 pin. KNOWN-WRONG pending P15 (#705) — record it, do not correct it.
  check(
    `R2 result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH}`,
    result.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(result.requiredCellCapacity)}; ${slice(long)}`,
  );

  // R3: the clamp is what produced R2. Emitted as its own check() so a CI
  // failure names the field that moved rather than reporting an &&-ed boolean.
  check(
    `R3 result.worstCaseKt === ${EXPECTED_WORST_CASE_KT}`,
    result.worstCaseKt === EXPECTED_WORST_CASE_KT,
    `got ${JSON.stringify(result.worstCaseKt)}`,
  );

  check(
    `R4 result.periods.length === ${EXPECTED_PERIOD_COUNT}`,
    periods.length === EXPECTED_PERIOD_COUNT,
    `got ${periods.length}; ${slice(long)}`,
  );

  // R5 proves the 1440-minute input survived ieee485InputSchema ON THE DEPLOYED
  // WORKER — schemas.ts:11-22 bounds duration only with .positive(), never
  // .max(), and this settles that end-to-end rather than by reading the source.
  check(
    `R5 result.periods[0].timeToEnd === ${EXPECTED_TIME_TO_END}`,
    periods[0]?.timeToEnd === EXPECTED_TIME_TO_END,
    `got ${JSON.stringify(periods[0]?.timeToEnd)}`,
  );

  // R6 is the non-degenerate form of R3: worstCaseKt falls back to a literal 1.0
  // when worstCasePeriod <= 0 (engine-ieee485.ts:277), so R3 alone would also be
  // satisfied by a degenerate result. periods[0].Kt can only come from the
  // table lookup and its clamp.
  check(
    `R6 result.periods[0].Kt === ${EXPECTED_WORST_CASE_KT}`,
    periods[0]?.Kt === EXPECTED_WORST_CASE_KT,
    `got ${JSON.stringify(periods[0]?.Kt)}`,
  );

  // R7/R8 go beyond SPEC §8.A's three assertions, deliberately. R2 alone cannot
  // distinguish "the clamp is still there" from "some unrelated constant moved
  // and 1725 happens to still be right". The ratio is the falsifiable RELATION,
  // and it is the live-edge mirror of the Sprint 2 non-vacuity case
  // (shapes test :212-223). Cost: one extra anonymous POST minting its own id.
  const control = await post(C1_BODY);
  const controlResult = resultOf(control);
  check(
    `R7 C1 control (480 min) → status 200 and result.requiredCellCapacity === ${EXPECTED_CONTROL_CAPACITY_AH}`,
    control.status === 200 &&
      controlResult.requiredCellCapacity === EXPECTED_CONTROL_CAPACITY_AH,
    `got ${JSON.stringify(controlResult.requiredCellCapacity)}; ${slice(control)}`,
  );

  // R8: computed from the two LIVE responses, not from the literals above, so it
  // fails if either side moved. If Kt were duration-sensitive past 480 min —
  // precisely what P15 changes — tripling the duration would NOT triple the
  // answer, and this check would go red. That is the intended signal.
  const longAh = result.requiredCellCapacity;
  const controlAh = controlResult.requiredCellCapacity;
  check(
    `R8 live 1440-min / 480-min capacity ratio === ${EXPECTED_RATIO} (the pure time factor)`,
    typeof longAh === "number" &&
      typeof controlAh === "number" &&
      controlAh !== 0 &&
      longAh / controlAh === EXPECTED_RATIO,
    `got ${JSON.stringify(longAh)} / ${JSON.stringify(controlAh)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-414 IEEE 485 long-duration clamp assertions passed.",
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
