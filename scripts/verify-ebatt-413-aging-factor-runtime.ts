/**
 * EBATT-413 §8.A runtime acceptance (Sprint 3) — browser-free leg.
 *
 * WHY THIS EXISTS. Sprint 3 ships a user-facing control, and a green vitest run
 * provably cannot vouch for it: every existing test file that renders
 * `CosmicIEEE485SizingCalculator` mocks `@/hooks/useIEEE485CalculatorState`
 * wholesale, so there is no real request body under jsdom. This probe runs
 * against a real Workers runtime (`npm run preview:local`, or the deployed
 * edge) in ~10 s with no chromium download, so it fits inside a single agent
 * dispatch.
 *
 * WHAT IT PROVES — exactly two things, and no more:
 *   T1  GET /tools/ieee-485-battery-sizing returns 2xx, not 500. This is the
 *       failure class jsdom cannot see: a server/client-boundary break or a bad
 *       import introduced by the new control renders fine under mocks and 500s
 *       on the edge (the drawings-500 pattern, #304).
 *   T2  POST /api/v1/calculate/ieee485 with agingFactor: 1.5 returns 200 and
 *       echoes result.agingFactor === 1.5 — the value the control produces
 *       actually reaches the engine on the Workers runtime rather than being
 *       silently dropped by Zod's `.optional()` or by the route's body mapping.
 *
 * WHAT IT DOES NOT PROVE, stated so nobody reports it as covered: the control's
 * PRESENCE AND VISIBILITY in a browser. `CosmicIEEE485SizingCalculator` arrives
 * via `dynamic(..., { ssr: false })`, so `input#aging-factor-input` lives in a
 * lazy chunk the served HTML never references — the same limitation
 * `verify-ebatt-412-methodology-runtime.ts` documents at length. Spec §8.A #1
 * and #2 therefore remain Sprint 4's Playwright work. Any agent claiming Sprint
 * 3 satisfied them is overstating the evidence.
 *
 * QUOTA. The POST is cookie-free, so it mints its OWN anon id and spends 1 of
 * that id's 3 free uses. Keep `probeFetch` at its default `retries: 0`: a retry
 * burns a second free use of the SAME id and can turn a 200 into a 429. The
 * compute route is `authenticateRequestAllowAnon`, so a cookie-free POST is
 * served and metered rather than 401'd, and Node `fetch` sends no Origin header
 * so the in-browser CORS check never runs.
 *
 * Prereqs: `npm ci`; `npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`; `npm run preview:local -- --port 8788`; then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-aging`.
 * Against the deployed edge: `BASE_URL=https://ebatt.ai npm run verify:runtime:ieee485-aging`.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const UI_PATH = "/tools/ieee-485-battery-sizing";
const CALC_PATH = "/api/v1/calculate/ieee485";

/**
 * Deliberately NOT the VRLA chemistry default of 1.25 — an override equal to the
 * default would pass whether or not the field was threaded through, which is the
 * whole thing T2 exists to detect. 1.5 is inside the schema's 1.0-2.0 bound.
 */
const AGING_FACTOR_OVERRIDE = 1.5;

/**
 * 10 kVA AC / PF 1 / 480 min / 48 V VRLA at 25 °C, plus the override. Literal
 * per the probe convention: no `src/` imports in a probe. No expected CAPACITY
 * number is pinned here — that baseline belongs to
 * `verify-ieee485-baseline-runtime.ts`; this probe asserts only that the
 * override survives the round trip.
 */
const CALC_BODY = {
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
      description: "EBATT-413 aging factor probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
  agingFactor: AGING_FACTOR_OVERRIDE,
} as const;

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-413 IEEE 485 aging-factor gate against ${BASE_URL}`,
  );

  // ── T1: the calculator route survives the edge with the new control. ──────
  const page = await probeFetch(
    `${BASE_URL}${UI_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-413 calculator route GET" },
  );
  check(
    `T1 GET ${UI_PATH} is 2xx (not 500)`,
    page.status >= 200 && page.status < 300,
    `got ${page.status}, ${page.bytes} bytes`,
  );

  // ── T2: the override reaches the engine and comes back unchanged. ─────────
  const calc = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CALC_BODY),
    },
    { label: "§8.A EBATT-413 anonymous compute POST with agingFactor" },
  );
  let calcBody: unknown = null;
  try {
    calcBody = JSON.parse(calc.text);
  } catch {
    /* a non-JSON body is itself the failure surface asserted below */
  }
  // Strict 200, not "2xx" and not "< 500": a 429 means the anon quota engaged
  // and the sizing arithmetic never ran, so a loose check proves nothing.
  check(
    `T2a POST ${CALC_PATH} === 200 (not 429 — a 429 means the arithmetic never ran)`,
    calc.status === 200,
    `got ${calc.status} ${calc.text.slice(0, 400)}`,
  );
  const result = (calcBody as { result?: Record<string, unknown> })?.result ?? {};
  check(
    `T2b result.agingFactor === ${AGING_FACTOR_OVERRIDE} (the override survived the round trip)`,
    result.agingFactor === AGING_FACTOR_OVERRIDE,
    `got ${JSON.stringify(result.agingFactor)}. A value of 1.25 means the ` +
      "override was dropped and the VRLA chemistry default was applied — the " +
      "field is not reaching the engine",
  );
  const capacity = result.requiredCellCapacity;
  check(
    "T2c result.requiredCellCapacity is a positive finite number",
    typeof capacity === "number" && Number.isFinite(capacity) && capacity > 0,
    `got ${JSON.stringify(capacity)}`,
  );
  if (typeof capacity === "number") {
    // Recorded, not pinned: the numeric baseline is
    // verify-ieee485-baseline-runtime.ts's, and a second copy here would be a
    // second thing to update on any engine change.
    console.log(
      `      observed requiredCellCapacity at agingFactor ${AGING_FACTOR_OVERRIDE}: ${capacity} Ah`,
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] EBATT-413 aging-factor runtime assertions passed (T1, T2). " +
      "The control's on-screen presence is NOT covered here — see the header.",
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
