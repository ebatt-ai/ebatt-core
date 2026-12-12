/**
 * EBATT-409 §8.A runtime acceptance (Sprint 3) — the deployed edge must honour a
 * user-set AC inverter efficiency.
 *
 * Sprints 1-2 restored the `Inverter Eff.` control and pinned the arithmetic
 * under vitest, which MOCKS the Workers runtime. `.claude/rules/quality-gates.md`
 * treats mock-green as not-done: the Design Studio drawings-500 (#304) passed
 * every mock and 500'd on the live Worker. This probe POSTs two bodies that
 * differ in ONE field — `inverterEfficiency` — anonymously to a REAL Workers
 * preview and asserts the two different numbers the deployed edge returns.
 *
 * Expected values are NOT re-derived here. Every literal below is the same
 * literal the shipped, green Sprint 2 suite asserts against the running engine:
 *   - efficiency 1.0 → requiredCellCapacity 2396
 *     — src/__tests__/calculations/ieee485-inverter-efficiency.test.ts:119
 *   - efficiency 0.8 → requiredCellCapacity 2995  (same file, :128)
 * If the edge disagrees with one of them, that is a FINDING — the pins and the
 * deployed Worker have diverged, which is exactly what this spec exists to
 * detect. Do NOT edit the expected literal to match the edge.
 *
 * `power` is KILOVOLT-AMPS for an AC step. convertLoadToDCCurrent
 * (engine-ieee485.ts:48-49) computes (power * powerFactor * 1000) /
 * (systemVoltage * inverterEfficiency), so a 10 kVA load is `power: 10`. Do NOT
 * copy the KILOWATTS `power: 0.5` convention from
 * scripts/verify-ieee485-baseline-runtime.ts:75 — that probe pins a DC load,
 * whose branch (engine-ieee485.ts:45-46) ignores efficiency entirely.
 * `current: 0` is legal (schemas.ts:15 is `.nonnegative()`) and the engine never
 * reads it for a power-typed load.
 *
 * QUOTA, PRECISELY. Both POSTs are cookie-free and neither threads the other's
 * Set-Cookie, so each mints its OWN anon id and spends 1 of that id's own 3 free
 * uses — two fresh ids, one use each. That is why this probe cannot starve the
 * sibling EBATT-363 step: quota is session-keyed and these sessions are new
 * every run. Keep probeFetch at its default `retries: 0`: a retry would burn a
 * free use of the SAME id and could turn a 200 into a 429, the one status R1
 * must never see. Do not "fix".
 *
 * R6 IS DELIBERATELY NOT A CHECK IN THIS PROBE. The spec's §5 defines R6 as a
 * `git diff --stat` scope fence, and §8.A item 1 loosely says the probe exits 0
 * with "R1-R6". A git-diff assertion inside a probe that runs in CI is VACUOUS —
 * the Actions checkout is clean, so it would pass unconditionally and report
 * green while asserting nothing, the same "skip rendered as a pass" failure mode
 * verify-ieee485-baseline-runtime.ts:250-251 warns against. R6 is executed as an
 * explicit git command by the builder and re-run by the tester, with the output
 * pasted into their handoffs as evidence. Do not "complete" R1-R6 by adding a
 * fake check here. This probe emits R1-R5 plus U1 (§8.A item 2's UI leg,
 * promoted from a manual curl so it runs in CI on every PR; namespaced away from
 * R1-R5 so the spec's numbering stays intact).
 *
 * The route is authenticateRequestAllowAnon (route.ts:6, :39), so a cookie-free
 * POST is served and metered rather than 401'd; Node `fetch` sends no Origin
 * header, so the CORS check that 403s in-browser session POSTs never runs
 * (auth-middleware.ts:93-106).
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-407
 * baseline step — which already sits after the preview start and after the local
 * D1 migration step, this probe's two ordering constraints.
 *
 * Prereqs: `npm ci`; `npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc` (incl. 0073); `npm run preview:local -- --port 8788`; then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-inverter-eff`.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
/** The Cosmic calculator route that renders the restored control (§8.A item 2). */
const UI_PATH = "/tools/ieee-485-battery-sizing";

/** 10 kVA AC / PF 1 / 480 min / 48 V VRLA at 25 °C — the §2.5 worked example.
 *  Literal per the probe convention: no src/ imports in a probe. */
const BASE = {
  loads: [
    {
      id: 1,
      type: "ac",
      power: 10,
      current: 0,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-409 baseline",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The identical system with a user-set efficiency. Spread rather than retyped
 *  so the ONLY difference from BASE stays the field under test. */
const DERATED = {
  ...BASE,
  loads: [
    {
      ...BASE.loads[0],
      inverterEfficiency: 0.8,
      description: "EBATT-409 derated",
    },
  ],
} as const;

const EXPECTED_BASE_CAPACITY_AH = 2396;
const EXPECTED_DERATED_CAPACITY_AH = 2995;
/** 1/0.8 — asserted on uncorrectedCellSize because Math.ceil (engine-ieee485.ts:296)
 *  breaks the exact ratio on requiredCellCapacity (2995/2396 = 1.2499999…). */
const EXPECTED_RATIO = 1.25;
const RATIO_TOLERANCE = 1e-9;
/** ANON_CALC_FREE_USES_BY_SCOPE.ieee485 (src/lib/quota/anon-calc-quota.ts:44).
 *  A STRING because Headers.get returns a string — comparing to the number 3
 *  would fail against a healthy edge. */
const EXPECTED_QUOTA_LIMIT = "3";

interface ProbeResult {
  status: number;
  body: unknown;
  limit: string | null;
}

/** One cookie-free POST. See the header for why `retries` stays at its default 0. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label },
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
    limit: res.headers.get("x-anon-quota-limit"),
  };
}

/** `result` is TOP-LEVEL, not nested under `data`: apiSuccess emits
 *  `{ success, result, metadata }` (src/lib/api/response.ts:42-55, route.ts:138-144). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-409 IEEE 485 inverter-efficiency gate against ${BASE_URL}`,
  );

  const base = await post(BASE, "§8.A EBATT-409 baseline POST (efficiency 1.0)");
  const baseResult = resultOf(base);

  // R1 asserts strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means
  // the anon quota engaged and the sizing arithmetic never ran, so a loose check
  // would pass while proving nothing about the number.
  check(
    `R1 baseline status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    base.status === 200,
    slice(base),
  );
  check(
    `R2 efficiency 1.0 → result.requiredCellCapacity === ${EXPECTED_BASE_CAPACITY_AH}`,
    baseResult.requiredCellCapacity === EXPECTED_BASE_CAPACITY_AH,
    `got ${JSON.stringify(baseResult.requiredCellCapacity)}; ${slice(base)}`,
  );

  const derated = await post(
    DERATED,
    "§8.A EBATT-409 derated POST (efficiency 0.8)",
  );
  const deratedResult = resultOf(derated);

  check(
    `R3a derated status === 200 (not 429 — see R1)`,
    derated.status === 200,
    slice(derated),
  );
  // R3b is the load-bearing assertion of the whole spec: the same duty cycle,
  // one field changed, a 599 Ah difference the deployed edge can only produce by
  // honouring the user's efficiency.
  check(
    `R3b efficiency 0.8 → result.requiredCellCapacity === ${EXPECTED_DERATED_CAPACITY_AH}`,
    deratedResult.requiredCellCapacity === EXPECTED_DERATED_CAPACITY_AH,
    `got ${JSON.stringify(deratedResult.requiredCellCapacity)}; ${slice(derated)}`,
  );

  // R4 proves the proportionality itself, which survives any future change to
  // the aging/margin defaults that R2/R3b's absolute pins would not. Both
  // operands are guarded finite and > 0 first: a missing field would otherwise
  // divide to NaN/Infinity and report as a confusing arithmetic failure rather
  // than the missing-field failure it actually is.
  const baseUncorrected = baseResult.uncorrectedCellSize;
  const deratedUncorrected = deratedResult.uncorrectedCellSize;
  const operandsUsable =
    typeof baseUncorrected === "number" &&
    Number.isFinite(baseUncorrected) &&
    baseUncorrected > 0 &&
    typeof deratedUncorrected === "number" &&
    Number.isFinite(deratedUncorrected) &&
    deratedUncorrected > 0;
  check(
    `R4 uncorrectedCellSize ratio within ${RATIO_TOLERANCE} of ${EXPECTED_RATIO}`,
    operandsUsable &&
      Math.abs(
        (deratedUncorrected as number) / (baseUncorrected as number) -
          EXPECTED_RATIO,
      ) < RATIO_TOLERANCE,
    `base=${JSON.stringify(baseUncorrected)} derated=${JSON.stringify(deratedUncorrected)}` +
      `${operandsUsable ? "" : " — at least one operand is missing or not a positive finite number"}`,
  );

  // R5: the probe's own metering is visible, so a future change that silently
  // stops metering anonymous calculations reddens here.
  check(
    `R5 X-Anon-Quota-Limit === "${EXPECTED_QUOTA_LIMIT}"`,
    base.limit === EXPECTED_QUOTA_LIMIT,
    `got ${JSON.stringify(base.limit)}`,
  );

  // U1 (§8.A item 2): the calculator route still serves, proving the Sprint 1
  // component compiles into the Worker bundle. A GET costs no anon quota.
  const ui = await probeFetch(
    `${BASE_URL}${UI_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-409 calculator route GET" },
  );
  check(
    `U1 GET ${UI_PATH} === 200`,
    ui.status === 200,
    `got ${ui.status}, ${ui.bytes} bytes`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-409 inverter-efficiency runtime assertions passed.",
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
