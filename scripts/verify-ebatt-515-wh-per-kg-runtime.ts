/**
 * EBATT-515 §8.A runtime acceptance — `weightEfficiency` ranks specific energy
 * (Wh/kg), not Ah/kg, on a real Workers preview.
 *
 * ============================================================================
 * WHAT THIS PROBE PROVES, AND WHAT IT DOES NOT
 * ============================================================================
 *
 * Before this spec the selector's weight term normalised `nominal_capacity_ah /
 * weight_kg` per unit. Ampere-hours only compare units of equal voltage, so a
 * 12 V monobloc scored six times too low against a 2 V cell of identical
 * energy per kilogram. Sprint 2 moves both call sites in `selectBatteries` to
 * the single helper `specificEnergyWhPerKg` (Ah × V / kg). It is pinned by
 * vitest, and vitest mocks the Workers runtime and D1 —
 * `.claude/rules/quality-gates.md` treats mock-green as not-done (drawings-500,
 * #304). These legs are the live-edge evidence.
 *
 * The headline falsifier is RA-1 (PRD acceptance #3): a 12 V block and a 2 V
 * cell of equal Wh/kg score equally. On the Ah/kg engine the isolated fixture
 * scores them 100 vs 0 (the Sprint 1 preview baseline was 100 / 0 / 76 / 4 for
 * cellEqual / blockEqual / cellLow / blockHigh). RA-2 is the second falsifier:
 * Ah/kg ranks the 20 Wh/kg cell (76) above the 25 Wh/kg block (0).
 *
 * NOT proven here: the selection UI (browser-free probe) or the AI tools, which
 * call the same engine and cache its output for up to 300 s (spec §9.3).
 *
 * ============================================================================
 * WHY THE GUARD LEGS ARE THE LOAD-BEARING HALF
 * ============================================================================
 *
 *   - RA-3: strict order blockHigh > blockEqual and cellEqual > cellLow, plus
 *     [0, 100] bounds. A degenerate implementation (every row scored alike, or
 *     the two call sites on different bases) can pass RA-1 and fails here.
 *   - RA-4: at 110 V the series count changes (blockEqual 4 → 9) and no score
 *     does. The basis is per unit, not per configuration (spec §2.2).
 *
 * Every leg is SET-INDEPENDENT: RA-1 compares identical inputs to one
 * normaliser, RA-2/RA-3 are strict orderings, RA-4 compares two runs of one
 * set. The fixture cannot be crowded out of `recommendation` + `alternatives`
 * by the OPzS seed either: the request's `requiredCapacityAh: 8` gives a
 * [0.8, 40] Ah candidate window, and every OPzS model is at least 59 Ah, so
 * the four fixtures are the whole VLA candidate set. The exact values
 * 50 / 50 / 0 / 100 are pinned in vitest, where the set is
 * controlled — never here. The observed values are logged once per POST on
 * every run, and repeated in the detail of any leg that FAILs.
 * Never delete a guard leg to "simplify" this probe.
 *
 * ============================================================================
 * PREREQS
 * ============================================================================
 *
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # tenant + user + session
 *   npx tsx scripts/seed-ebatt-515-wh-per-kg-e2e.ts  # the four VLA rows
 *   npm run preview:local -- --port 8788
 *   npm run verify -- ebatt-515-wh-per-kg-runtime
 *
 * The fixture is VLA on purpose: chemistry isolation keeps these rows out of
 * EBATT-509's and EBATT-500's VRLA candidate sets, and theirs out of this one;
 * the [0.8, 40] Ah window of its 8 Ah request keeps the 59 Ah-and-up OPzS rows
 * out of this one too.
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts` runs the CORS check only
 * when `Origin` is present; with no Origin and no cookie the answer is 401.
 * RA-5 asserts 401-not-500, so an Origin header would muddy the status it reads.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { FIXTURE, FIXTURE_ROWS } from "./seed-ebatt-515-wh-per-kg-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** Lowercase header name, per verify-candidate-cards-runtime.ts:38. */
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** ADR-0008's window admits 2 V (55 in series) and 12 V (9 in series, 108 V) here. */
const SYSTEM_VOLTAGE_MIXED = 110;
/** blockEqual's series count at 110 V; it is 4 at 48 V. */
const BLOCK_SERIES_AT_110 = 9;
const SCORE_MIN = 0;
const SCORE_MAX = 100;

const { cellEqual, blockEqual, cellLow, blockHigh } = FIXTURE;

interface ProbeResult {
  status: number;
  body: unknown;
}

interface RankedEntry {
  battery?: { model_name?: unknown };
  score?: { weightEfficiency?: unknown };
  configuration?: { cellsInSeries?: unknown };
}

/** One selection POST. Cookie omitted only by RA-5 (the 401 leg). */
async function post(
  body: Record<string, unknown>,
  label: string,
  opts?: { cookie?: false },
): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0 — a retry would
  // double the log noise for no diagnostic gain.
  const res = await probeFetch(
    `${BASE_URL}${SELECT_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(opts?.cookie === false ? {} : { cookie: COOKIE }),
      },
      body: JSON.stringify(body),
    },
    { label },
  );
  return { status: res.status, body: parseJson(res.text) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-JSON body is itself an assertion failure surface below.
    return null;
  }
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

/** `[recommendation, ...alternatives]`, nulls dropped. */
function entriesOf(result: Record<string, unknown>): RankedEntry[] {
  const rec = result.recommendation;
  const alts = Array.isArray(result.alternatives) ? (result.alternatives as RankedEntry[]) : [];
  return [...(rec && typeof rec === "object" ? [rec as RankedEntry] : []), ...alts];
}

function entryOf(result: Record<string, unknown>, modelName: string): RankedEntry | undefined {
  return entriesOf(result).find((e) => e.battery?.model_name === modelName);
}

/** `score.weightEfficiency` of one model, or `undefined` when absent / non-numeric. */
function weightOf(result: Record<string, unknown>, modelName: string): number | undefined {
  const w = entryOf(result, modelName)?.score?.weightEfficiency;
  return typeof w === "number" ? w : undefined;
}

function cellsInSeriesOf(result: Record<string, unknown>, modelName: string): number | undefined {
  const n = entryOf(result, modelName)?.configuration?.cellsInSeries;
  return typeof n === "number" ? n : undefined;
}

/** Strict `a > b` that is false (never vacuously true) when either side is missing. */
function gt(a: number | undefined, b: number | undefined): boolean {
  return a !== undefined && b !== undefined && a > b;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** The four observed weights, printed in every leg's detail for diagnosis. */
function observed(result: Record<string, unknown>): string {
  return FIXTURE_ROWS.map((r) => `${r.modelName}=${JSON.stringify(weightOf(result, r.modelName))}`).join(", ");
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

/** The one failure mode a green run must never hide. */
const NOT_SEEDED =
  "the EBATT-515 VLA fixture is not ranked — run " +
  "`npx tsx scripts/seed-ebatt-515-wh-per-kg-e2e.ts` against the D1 this preview reads " +
  "(without it every comparison below has nothing to compare)";

/** RA-0..RA-3: one 48 V POST on the isolated VLA fixture. */
async function checkAt48(): Promise<Record<string, unknown>> {
  const at48 = await post({ ...FIXTURE.request }, "§8.A EBATT-515 RA-0..RA-3 (VLA at 48 V) POST");
  const r = resultOf(at48);
  const seen = observed(r);
  console.log(`[§8.A] observed weightEfficiency at 48 V: ${seen}`);

  check(
    "RA-0 status === 200 and all four EBATT-515 fixture models are ranked with a numeric score.weightEfficiency (the non-vacuity guard)",
    at48.status === 200 && FIXTURE_ROWS.every((row) => weightOf(r, row.modelName) !== undefined),
    `${seen} — ${NOT_SEEDED}; ${slice(at48)}`,
  );

  const block = weightOf(r, blockEqual.modelName);
  const cell = weightOf(r, cellEqual.modelName);
  check(
    "RA-1 weightEfficiency(12 V block, 25 Wh/kg) === weightEfficiency(2 V cell, 25 Wh/kg) — THE FALSIFIER, PRD acceptance #3 (Ah/kg scores them 100 vs 0)",
    block !== undefined && cell !== undefined && block === cell,
    seen,
  );

  check(
    "RA-2 weightEfficiency(12 V block, 25 Wh/kg) > weightEfficiency(2 V cell, 20 Wh/kg) — second falsifier (Ah/kg reverses it, 0 < 76)",
    gt(block, weightOf(r, cellLow.modelName)),
    seen,
  );

  const inBounds = FIXTURE_ROWS.every((row) => {
    const w = weightOf(r, row.modelName);
    return w !== undefined && w >= SCORE_MIN && w <= SCORE_MAX;
  });
  check(
    `RA-3 blockHigh > blockEqual AND cellEqual > cellLow AND every fixture score is within [${SCORE_MIN}, ${SCORE_MAX}] — GUARD: a degenerate or half-migrated engine fails here`,
    gt(weightOf(r, blockHigh.modelName), block) && gt(cell, weightOf(r, cellLow.modelName)) && inBounds,
    seen,
  );

  return r;
}

/** RA-4: the guard — the series count changes at 110 V and no score does. */
async function checkAt110(r48: Record<string, unknown>): Promise<void> {
  const at110 = await post(
    { ...FIXTURE.request, systemVoltage: SYSTEM_VOLTAGE_MIXED },
    `§8.A EBATT-515 RA-4 (VLA at ${SYSTEM_VOLTAGE_MIXED} V — the guard) POST`,
  );
  const r110 = resultOf(at110);
  console.log(`[§8.A] observed weightEfficiency at ${SYSTEM_VOLTAGE_MIXED} V: ${observed(r110)}`);
  const series = cellsInSeriesOf(r110, blockEqual.modelName);
  const unchanged = FIXTURE_ROWS.every((row) => {
    const w48 = weightOf(r48, row.modelName);
    return w48 !== undefined && weightOf(r110, row.modelName) === w48;
  });
  check(
    `RA-4 at ${SYSTEM_VOLTAGE_MIXED} V every fixture model's weightEfficiency equals its 48 V value AND blockEqual's cellsInSeries === ${BLOCK_SERIES_AT_110} — GUARD: the basis is per unit, not per configuration`,
    at110.status === 200 && unchanged && series === BLOCK_SERIES_AT_110,
    `48 V: ${observed(r48)}; ${SYSTEM_VOLTAGE_MIXED} V: ${observed(r110)}; ` +
      `blockEqual cellsInSeries = ${JSON.stringify(series)}; status ${at110.status}`,
  );
}

/** RA-5: the public edge stays a 401. No cookie AND no Origin. */
async function checkUnauthenticated(): Promise<void> {
  const unauth = await post(
    { ...FIXTURE.request },
    "§8.A EBATT-515 RA-5 (no cookie, no Origin) POST",
    { cookie: false },
  );
  check(
    "RA-5 status === 401, NOT 500 — authentication rejects before selectBatteries runs",
    unauth.status === 401,
    slice(unauth),
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-515 weightEfficiency Wh/kg basis against ${BASE_URL}`);
  console.log(
    "[§8.A] SCOPE: score.weightEfficiency on the wire for the four-row VLA fixture " +
      `at 48 V and ${SYSTEM_VOLTAGE_MIXED} V, plus an unauthenticated POST. NOT proven ` +
      "here: the selection UI or the AI tools.",
  );

  const r48 = await checkAt48();
  await checkAt110(r48);
  await checkUnauthenticated();

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-515 assertions passed: a 12 V block and a 2 V cell of equal " +
      "Wh/kg score equally, the higher-Wh/kg block outranks the higher-Ah/kg cell, " +
      `order and bounds hold, ${SYSTEM_VOLTAGE_MIXED} V changes the series count but no ` +
      "score, and an unauthenticated POST is 401, not 500.",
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
