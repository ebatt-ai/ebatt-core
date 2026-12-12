/**
 * EBATT-461 §8.A runtime acceptance (Sprint 6, FINAL) — IEEE 485-2020 Table 1
 * temperature correction on a real Workers preview.
 *
 * Sprints 1-3 pin the new evaluator under vitest, which MOCKS the Workers
 * runtime. `.claude/rules/quality-gates.md` treats mock-green as not-done: the
 * Design Studio drawings-500 (#304) passed every mock and 500'd on the live
 * Worker. This probe POSTs the same 500 W / 8 h / 48 V VRLA case anonymously to
 * a REAL preview at four temperatures and asserts the numbers the deployed edge
 * returns, so the temperature change has a live-edge leg and not only a mocked
 * one.
 *
 * THE DIRECTION IS NOT UNIFORMLY UP, and RA-3 is the leg to read first. The
 * retired closed form `1 / (1 − 0.01 × ΔT)` and the ADR-018 (k) clamp cross at
 * T ≈ 1.923 °C: above it the old form UNDERSIZED (10 °C 141 → 143); below it
 * the old form OVER-sized and the clamp LOWERS capacity (0 °C 160 → 156,
 * −40 °C 343 → 156). Cold rows getting smaller is the correct consequence of
 * the owner's ruling — IEEE 485 has no row below 4.4 °C and inventing one is
 * forbidden — and a "fix" restoring 160/343 is precisely the regression this
 * probe exists to catch.
 *
 * Expected values are NOT re-derived here. Every literal below is the same
 * literal a shipped, green Sprint 3 pin asserts:
 *   - capacities 25 °C → 120, 10 °C → 143, 0 °C → 156, −40 °C → 156
 *     — src/__tests__/calculations/ieee485-characterization-matrix.test.ts:141-145
 *   - the 1.300 clamp — src/__tests__/server-side-api.test.ts:468
 *   - BELOW_TABLE_PREFIX — copied byte-for-byte from BELOW_TABLE_WARNING_PREFIX
 *     (src/lib/calculations/server/temperature-correction.ts:35-36)
 * If the edge disagrees with one of them, that is a FINDING — the pins and the
 * deployed Worker have diverged, which is exactly what this spec exists to
 * detect. Do NOT edit an expected literal to match the edge.
 *
 * No `src/` imports, by design (probe convention). Importing the constants
 * would make the probe agree with itself and hide an edge-vs-unit divergence.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * `power: 500` would size the battery 1000x and redden every leg for the wrong
 * reason.
 *
 * EXACTLY FOUR cookie-free POSTs, and no cookie is threaded between them. The
 * route is authenticateRequestAllowAnon with ANON_CALC_FREE_USES_BY_SCOPE
 * .ieee485 = 3 (src/lib/quota/anon-calc-quota.ts:44). Each cookie-free POST
 * mints its OWN anon id and consumes 1 of THAT id's 3 free uses — four fresh
 * ids, one use each. Threading Set-Cookie would put all four on one id and the
 * fourth would return 429 against a perfectly healthy edge. `retries` stays at
 * the probeFetch default of 0 for the same reason: a retry burns another free
 * use. Do not "fix" either.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-459
 * step — which already sits after the preview start and after the local D1
 * migration step, this probe's two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-temperature
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** The spec's stated case in wire form — 500 W / 8 h / 48 V VRLA, margin 1.15.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  never reads it. Identical to verify-ieee485-baseline-runtime.ts:70-89 apart
 *  from `temperature`, which each leg supplies. */
const BASE_BODY = {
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
      description: "EBATT-461 temperature probe",
    },
  ],
  batteryType: "vrla",
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

const bodyAt = (temperature: number): Record<string, unknown> => ({
  ...BASE_BODY,
  temperature,
});

/** Sources, so a future reader re-derives rather than re-guesses: capacities
 *  from ieee485-characterization-matrix.test.ts:141-145 (VRLA @ 480 min,
 *  margin 1.15); the 1.3 clamp from server-side-api.test.ts:468. `was*` are the
 *  retired closed form's outputs, asserted as inequalities by RA-5 — a sub-25 °C
 *  figure that did NOT move is evidence the change never took effect.
 *
 *  Exact equality is correct for 1, 1.19 and 1.3: all three round-trip exactly
 *  through Math.round(x*100)/100 and through JSON. Do NOT soften these to an
 *  epsilon comparison — that would hide a 4th-decimal regression the spec pins
 *  as exact. */
const EXPECTED = {
  warm: { t: 25, factor: 1, ah: 120 },
  inTable: {
    t: 10,
    factor: 1.19,
    ah: 143,
    wasFactor: 1.1764705882352942,
    wasAh: 141,
  },
  clamped: {
    t: 0,
    factor: 1.3,
    ah: 156,
    wasFactor: 1.3333333333333333,
    wasAh: 160,
  },
  floor: {
    t: -40,
    factor: 1.3,
    ah: 156,
    wasFactor: 2.857142857142857,
    wasAh: 343,
  },
} as const;

/** Byte-for-byte from BELOW_TABLE_WARNING_PREFIX
 *  (src/lib/calculations/server/temperature-correction.ts:35-36). The "(4.4 °C)"
 *  is an ASCII space followed by U+00B0; a transcription slip here fails RA-4
 *  against a healthy edge. */
const BELOW_TABLE_PREFIX =
  "Ambient temperature is below the coldest IEEE 485-2020 Table 1 row (4.4 °C)";

/** The §6.3.2 attribution the engine emits for an in-standard factor
 *  (engine-ieee485.ts:603-606, IEEE485_TEMPERATURE_CLAUSE = "§6.3.2"). It must
 *  be ABSENT below 4.4 °C, where the factor is a clamp rather than a table
 *  read, and PRESENT at 10 °C. */
const TEMPERATURE_CLAUSE_NOTE = /Temperature correction factor .* per §6\.3\.2/;

/** Tokens the below-table warning must NOT contain: the value is not from the
 *  standard, so it may carry no clause attribution and no method claim. */
const FORBIDDEN_IN_WARNING = ["§6.3.2", "Peukert", "per IEEE 485"] as const;

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. See the header for why no cookie is threaded and why
 *  `retries` stays at the default 0. */
async function post(body: unknown): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-461 temperature POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }` (route.ts:138-144). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function warningsOf(r: ProbeResult): string[] {
  const w = resultOf(r).warnings;
  return Array.isArray(w) ? (w as string[]) : [];
}

function notesOf(r: ProbeResult): string[] {
  const n = resultOf(r).complianceNotes;
  return Array.isArray(n) ? (n as string[]) : [];
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-461 IEEE 485 Table 1 temperature correction against ${BASE_URL}`,
  );

  // Exactly four POSTs, sequential. RA-0/RA-1 share the 25 °C response; RA-4
  // and RA-5 re-read the 10 °C and 0 °C responses. Do NOT issue a fifth.
  const warm = await post(bodyAt(EXPECTED.warm.t));
  const inTable = await post(bodyAt(EXPECTED.inTable.t));
  const clamped = await post(bodyAt(EXPECTED.clamped.t));
  const floor = await post(bodyAt(EXPECTED.floor.t));

  // ── RA-0: the responses arrived and carry the shape every later leg reads.
  // Strict equality with 200, not "2xx" and not "< 500": a 429 means the anon
  // quota engaged and the arithmetic never ran, so a loose check would pass
  // while proving nothing about the numbers.
  const statuses: Array<[string, ProbeResult]> = [
    ["25 °C", warm],
    ["10 °C", inTable],
    ["0 °C", clamped],
    ["−40 °C", floor],
  ];
  for (const [label, res] of statuses) {
    check(
      `RA-0 ${label} status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
      res.status === 200,
      slice(res),
    );
  }
  const warmResult = resultOf(warm);
  check(
    `RA-0 25 °C result.temperatureFactor is a number`,
    typeof warmResult.temperatureFactor === "number",
    `got ${JSON.stringify(warmResult.temperatureFactor)}; ${slice(warm)}`,
  );
  check(
    `RA-0 25 °C result.warnings is an array`,
    Array.isArray(warmResult.warnings),
    `got ${JSON.stringify(warmResult.warnings)}; ${slice(warm)}`,
  );

  // ── RA-1: the warm end did not move. ADR-017 (h.2) rules the flat 1.0 at and
  // above 25 °C CONFORMING, and the table's sub-1.0 rows are unreachable
  // because the `T >= 25` guard runs first. This is that ruling, observed live.
  check(
    `RA-1a 25 °C → temperatureFactor === ${EXPECTED.warm.factor}`,
    warmResult.temperatureFactor === EXPECTED.warm.factor,
    `got ${JSON.stringify(warmResult.temperatureFactor)}`,
  );
  check(
    `RA-1b 25 °C → requiredCellCapacity === ${EXPECTED.warm.ah}`,
    warmResult.requiredCellCapacity === EXPECTED.warm.ah,
    `got ${JSON.stringify(warmResult.requiredCellCapacity)}`,
  );

  // ── RA-2: inside the table. 10 °C is a tabulated row, and the value the edge
  // returns must be the ROUNDED table read (1.19), not the retired closed
  // form's 1.1764705882352942 — asserted as its own check so a CI failure names
  // which of the two is wrong.
  const inTableResult = resultOf(inTable);
  check(
    `RA-2a 10 °C → temperatureFactor === ${EXPECTED.inTable.factor}`,
    inTableResult.temperatureFactor === EXPECTED.inTable.factor,
    `got ${JSON.stringify(inTableResult.temperatureFactor)}`,
  );
  check(
    `RA-2b 10 °C → temperatureFactor !== ${EXPECTED.inTable.wasFactor} (the retired closed form)`,
    inTableResult.temperatureFactor !== EXPECTED.inTable.wasFactor,
    `got ${JSON.stringify(inTableResult.temperatureFactor)}`,
  );
  check(
    `RA-2c 10 °C → requiredCellCapacity === ${EXPECTED.inTable.ah}`,
    inTableResult.requiredCellCapacity === EXPECTED.inTable.ah,
    `got ${JSON.stringify(inTableResult.requiredCellCapacity)}`,
  );
  check(
    `RA-2d 10 °C → no below-table warning (10 °C is inside Table 1)`,
    !warningsOf(inTable).some((w) => w.startsWith(BELOW_TABLE_PREFIX)),
    `warnings=${JSON.stringify(warningsOf(inTable))}`,
  );

  // ── RA-3: THE LEG TO READ FIRST. Below 4.4 °C the factor is clamped to the
  // coldest row (1.300) and capacity goes DOWN relative to the retired form,
  // because that form was OVER-sizing there. −40 °C and 0 °C land on the SAME
  // capacity — that identity is the clamp's signature, and it is unreachable
  // for any extrapolating formula.
  const clampedResult = resultOf(clamped);
  const floorResult = resultOf(floor);
  check(
    `RA-3a 0 °C → temperatureFactor === ${EXPECTED.clamped.factor} (clamped)`,
    clampedResult.temperatureFactor === EXPECTED.clamped.factor,
    `got ${JSON.stringify(clampedResult.temperatureFactor)}`,
  );
  check(
    `RA-3b 0 °C → requiredCellCapacity === ${EXPECTED.clamped.ah}`,
    clampedResult.requiredCellCapacity === EXPECTED.clamped.ah,
    `got ${JSON.stringify(clampedResult.requiredCellCapacity)}`,
  );
  check(
    `RA-3c −40 °C → temperatureFactor === ${EXPECTED.floor.factor} (same clamp, no extrapolation)`,
    floorResult.temperatureFactor === EXPECTED.floor.factor,
    `got ${JSON.stringify(floorResult.temperatureFactor)}`,
  );
  check(
    `RA-3d −40 °C → requiredCellCapacity === ${EXPECTED.floor.ah}`,
    floorResult.requiredCellCapacity === EXPECTED.floor.ah,
    `got ${JSON.stringify(floorResult.requiredCellCapacity)}`,
  );
  check(
    `RA-3e −40 °C → requiredCellCapacity !== ${EXPECTED.floor.wasAh} (the retired form's extrapolation)`,
    floorResult.requiredCellCapacity !== EXPECTED.floor.wasAh,
    `got ${JSON.stringify(floorResult.requiredCellCapacity)}`,
  );

  // ── RA-4: the disclosure, and the attribution that must NOT accompany it.
  // The clamped 1.300 is not an IEEE 485 value, so the warning names the limit
  // and defers to the manufacturer while carrying no clause attribution, and
  // the "per §6.3.2" compliance note is withheld. The 10 °C POSITIVE at the end
  // is what stops this whole leg passing vacuously: delete the note entirely
  // and both negatives below still pass. Do not drop it.
  const clampedWarnings = warningsOf(clamped).filter((w) =>
    w.startsWith(BELOW_TABLE_PREFIX),
  );
  check(
    `RA-4a 0 °C → exactly one below-table warning`,
    clampedWarnings.length === 1,
    `matched ${clampedWarnings.length}; warnings=${JSON.stringify(warningsOf(clamped))}`,
  );
  const belowTableWarning = clampedWarnings[0] ?? "";
  check(
    `RA-4b below-table warning names the 4.4 limit`,
    belowTableWarning.includes("4.4"),
    `got ${JSON.stringify(belowTableWarning)}`,
  );
  check(
    `RA-4c below-table warning defers to the manufacturer`,
    belowTableWarning.includes("manufacturer"),
    `got ${JSON.stringify(belowTableWarning)}`,
  );
  for (const token of FORBIDDEN_IN_WARNING) {
    check(
      `RA-4d below-table warning does NOT contain "${token}"`,
      !belowTableWarning.includes(token),
      `got ${JSON.stringify(belowTableWarning)}`,
    );
  }
  check(
    `RA-4e 0 °C → complianceNotes carries NO "per §6.3.2" temperature attribution`,
    !notesOf(clamped).some((n) => TEMPERATURE_CLAUSE_NOTE.test(n)),
    `notes=${JSON.stringify(notesOf(clamped))}`,
  );
  check(
    `RA-4f 10 °C → complianceNotes DOES carry the "per §6.3.2" attribution (non-vacuity)`,
    notesOf(inTable).some((n) => TEMPERATURE_CLAUSE_NOTE.test(n)),
    `notes=${JSON.stringify(notesOf(inTable))}`,
  );

  // ── RA-5: the numbers actually moved. A sub-25 °C figure still sitting on the
  // retired form's output is evidence the change did not take effect on the
  // edge, even if every equality above somehow passed.
  console.log(
    `INFO  10 °C requiredCellCapacity ${EXPECTED.inTable.wasAh} → ${JSON.stringify(inTableResult.requiredCellCapacity)} (expected ${EXPECTED.inTable.ah}, up: the retired form undersized above T ≈ 1.923 °C)`,
  );
  console.log(
    `INFO  0 °C requiredCellCapacity ${EXPECTED.clamped.wasAh} → ${JSON.stringify(clampedResult.requiredCellCapacity)} (expected ${EXPECTED.clamped.ah}, DOWN: the retired form over-sized below the crossover)`,
  );
  check(
    `RA-5a 10 °C → requiredCellCapacity !== ${EXPECTED.inTable.wasAh} (the retired form's value)`,
    inTableResult.requiredCellCapacity !== EXPECTED.inTable.wasAh,
    `got ${JSON.stringify(inTableResult.requiredCellCapacity)}`,
  );
  check(
    `RA-5b 0 °C → requiredCellCapacity !== ${EXPECTED.clamped.wasAh} (the retired form's value)`,
    clampedResult.requiredCellCapacity !== EXPECTED.clamped.wasAh,
    `got ${JSON.stringify(clampedResult.requiredCellCapacity)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-461 IEEE 485 temperature correction assertions passed.",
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
