/**
 * EBATT-522 §8.A runtime acceptance — design life leaves the composite
 * (ADR-0009) on a real Workers preview. Vitest pins the new weights, but it
 * mocks the Workers runtime and D1 (`.claude/rules/quality-gates.md`,
 * drawings-500 #304); these legs are the live-edge evidence.
 *
 * FALSIFIERS. RA-1: two rows identical in every scored input but design life
 * score the SAME composite (Sprint 1 baseline, isolated set: 47.5 vs 67.5).
 * RA-2: a correctly sized 12-year unit outranks an oversized 25-year one
 * (baseline 47.5 < 53.09).
 *
 * GUARDS (the load-bearing half — never delete one to "simplify" this probe).
 * RA-3: applied default weights are exactly 7/16, 5/16, 4/16 with no
 * design-life share, so an engine that splits the share some other way fails.
 * RA-4: substation + critical keeps weightEfficiency at 1/7 (ADR-0009
 * §Context's collapse zeroed it), so the lighter row outranks its twin.
 * RA-6: "Design life: N years." is still in every reasoning.
 *
 * Every leg is SET-INDEPENDENT (identical inputs, equal Wh/kg and discharge
 * score, or min-max monotonicity), so more NiCd rows in CI's shared D1 cannot
 * flip one. Exact composites are pinned in vitest (Sprint 3), never here.
 * NEVER reads `score.designLife`, and reads `appliedWeights.designLife` only
 * via `designLifeWeightOf`: P05 deletes both fields and these legs must
 * survive it. NOT proven: the selection UI, or the AI tools (300 s cache).
 *
 * PREREQS:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts                  # tenant + user + session
 *   npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts # the four NiCd rows
 *   npm run preview:local -- --port 8788
 *   npm run verify -- ebatt-522-design-life-unranked-runtime
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts` runs the CORS check only
 * when `Origin` is present; with no Origin and no cookie the answer is 401.
 * RA-7 asserts 401-not-500, so an Origin header would muddy the status it reads.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { FIXTURE } from "./seed-ebatt-522-design-life-unranked-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** The /battery-search page's endpoint (BatterySearchClient.tsx:551). */
const ADVANCED_PATH = "/api/v1/batteries/search/advanced";
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** EBATT-522 §4.1, written as the decision, not imported: a later edit to the constants must fail here. */
const EXPECTED_DEFAULT = { capacityFit: 7 / 16, dischargeRate: 5 / 16, weightEfficiency: 4 / 16 } as const;
const EXPECTED_SUBSTATION_CRITICAL = {
  capacityFit: 3 / 7 - 0.1, dischargeRate: 3 / 7 + 0.1, weightEfficiency: 1 / 7,
} as const;
/** JSON round-trips these doubles exactly; the epsilon removes a whole class of false reds (verify-ebatt-443…ts:191-196). */
const WEIGHT_EPSILON = 1e-9;

/**
 * 0 when absent OR zero. P05 deletes `appliedWeights.designLife`; reading
 * "absent" as 0 keeps these legs green across P05 instead of forcing it to
 * remove a leg (which would mean lowering .github/ra-floor.json).
 */
function designLifeWeightOf(w: Record<string, unknown>): number {
  return typeof w.designLife === "number" ? w.designLife : 0;
}

const SCORE_MIN = 0;
const SCORE_MAX = 100;
const { shortLife, longLife, longLifeOversize, longLifeLight } = FIXTURE;
const ROWS = [shortLife, longLife, longLifeOversize, longLifeLight] as const;
type Result = Record<string, unknown>;
type Weights = Record<keyof typeof EXPECTED_DEFAULT, number>;

interface ProbeResult { status: number; body: unknown }
interface RankedEntry { battery?: { model_name?: unknown }; score?: { composite?: unknown }; reasoning?: unknown }

/** One POST. Cookie omitted only by RA-7 (the 401 leg). */
async function post(path: string, body: Record<string, unknown>, label: string, opts?: { cookie?: false }): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0.
  const headers = { "content-type": "application/json", ...(opts?.cookie === false ? {} : { cookie: COOKIE }) };
  const res = await probeFetch(`${BASE_URL}${path}`, { method: "POST", headers, body: JSON.stringify(body) }, { label });
  return { status: res.status, body: parseJson(res.text) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null; // A non-JSON body is itself an assertion failure surface below.
  }
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`. */
function resultOf(r: ProbeResult): Result {
  return ((r.body as { result?: Result })?.result ?? {}) as Result;
}

/** `[recommendation, ...alternatives]`, a null recommendation dropped. */
function ranked(result: Result): RankedEntry[] {
  const rec = result.recommendation;
  const alts = Array.isArray(result.alternatives) ? (result.alternatives as RankedEntry[]) : [];
  return [...(rec && typeof rec === "object" ? [rec as RankedEntry] : []), ...alts];
}

function entryOf(result: Result, modelName: string): RankedEntry | undefined {
  return ranked(result).find((e) => e.battery?.model_name === modelName);
}

/** `score.composite` of one model, or `undefined` when absent / non-numeric. */
function compositeOf(result: Result, modelName: string): number | undefined {
  const c = entryOf(result, modelName)?.score?.composite;
  return typeof c === "number" && !Number.isNaN(c) ? c : undefined;
}

function reasoningOf(result: Result, modelName: string): string[] {
  const r = entryOf(result, modelName)?.reasoning;
  return Array.isArray(r) ? r.filter((s): s is string => typeof s === "string") : [];
}

/** `body.result.metadata.appliedWeights` (inside the SelectionResult) — NOT the apiSuccess envelope metadata. */
function weightsOf(result: Result): Result {
  const meta = result.metadata;
  const w = meta && typeof meta === "object" ? (meta as Result).appliedWeights : undefined;
  return w && typeof w === "object" ? (w as Result) : {};
}

function weightsMatch(w: Result, expected: Weights): boolean {
  return (Object.keys(expected) as (keyof Weights)[]).every((k) => {
    const v = w[k];
    return typeof v === "number" && Math.abs(v - expected[k]) <= WEIGHT_EPSILON;
  });
}

/** Strict comparisons that are false (never vacuously true) when either side is missing. */
function eq(a: number | undefined, b: number | undefined): boolean {
  return typeof a === "number" && typeof b === "number" && a === b;
}
function gt(a: number | undefined, b: number | undefined): boolean {
  return typeof a === "number" && typeof b === "number" && a > b;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** The four observed composites plus the applied weights, printed in every leg's detail. */
function observed(result: Result): string {
  const composites = ROWS.map((r) => `${r.modelName}=${JSON.stringify(compositeOf(result, r.modelName))}`).join(", ");
  return `composites: ${composites}; appliedWeights: ${JSON.stringify(weightsOf(result))}`;
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

function allRanked(result: Result): boolean {
  return ROWS.every((row) => compositeOf(result, row.modelName) !== undefined);
}

/** The one failure mode a green run must never hide. */
const NOT_SEEDED =
  "the EBATT-522 NiCd fixture is not ranked — run " +
  "`npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts` against the D1 this preview reads " +
  "(without it every comparison below has nothing to compare; a missing entry FAILS each leg)";

/** RA-0..RA-3 and RA-6: the default-weights POST to /select. */
async function checkDefault(): Promise<void> {
  const q1 = await post(SELECT_PATH, { ...FIXTURE.request }, "§8.A EBATT-522 Q1 (default weights) POST");
  const r = resultOf(q1);
  const seen = observed(r);
  console.log(`[§8.A] Q1 observed ${seen}`);

  check(
    "RA-0 status === 200 and all four EBATT-522 fixture models are ranked with a numeric score.composite (the non-vacuity guard)",
    q1.status === 200 && allRanked(r),
    `${seen} — ${NOT_SEEDED}; ${slice(q1)}`,
  );

  const short = compositeOf(r, shortLife.modelName);
  check(
    "RA-1 composite(SHORT-12Y) === composite(LONG-25Y) — THE FALSIFIER, ADR-0009 §Decision (baseline 47.5 vs 67.5)",
    eq(short, compositeOf(r, longLife.modelName)),
    seen,
  );

  check(
    "RA-2 composite(SHORT-12Y) > composite(LONG-25Y-OVERSIZE) — second falsifier: a correctly sized shorter-lived unit outranks an oversized longer-lived one (baseline 47.5 < 53.09)",
    gt(short, compositeOf(r, longLifeOversize.modelName)),
    seen,
  );

  const w = weightsOf(r);
  check(
    "RA-3 appliedWeights === 7/16, 5/16, 4/16 (±1e-9), designLife weight 0, source 'default' — GUARD: design life's share went by proportional rescale",
    weightsMatch(w, EXPECTED_DEFAULT) && designLifeWeightOf(w) === 0 && w.source === "default",
    `${seen}; expected ${JSON.stringify(EXPECTED_DEFAULT)}`,
  );

  const disclosed = ROWS.every((row) => {
    const c = compositeOf(r, row.modelName);
    return (
      reasoningOf(r, row.modelName).includes(`Design life: ${row.designLifeYears} years.`) &&
      c !== undefined && c >= SCORE_MIN && c <= SCORE_MAX
    );
  });
  const reasons = ROWS.map((row) => `${row.modelName}: ${JSON.stringify(reasoningOf(r, row.modelName))}`).join("; ");
  check(
    `RA-6 every fixture reasoning includes 'Design life: N years.' AND every fixture composite is within [${SCORE_MIN}, ${SCORE_MAX}] — GUARD: design life is still disclosed (ADR-0009 §Decision.2)`,
    disclosed,
    `${seen}; reasoning ${reasons}`,
  );
}

/** RA-4: substation + critical on /select — the collapse is gone. */
async function checkSubstationCritical(): Promise<void> {
  const q2 = await post(
    SELECT_PATH,
    { ...FIXTURE.request, applicationType: "substation", criticality: "critical" },
    "§8.A EBATT-522 Q2 (substation + critical) POST",
  );
  const r = resultOf(q2);
  const seen = observed(r);
  console.log(`[§8.A] Q2 observed ${seen}`);
  const long = compositeOf(r, longLife.modelName);
  const w = weightsOf(r);
  check(
    "RA-4 substation+critical: composite(SHORT) === composite(LONG) AND composite(LONG-25Y-LIGHT) > composite(LONG-25Y) AND appliedWeights === 3/7−0.1, 3/7+0.1, 1/7 (±1e-9), designLife weight 0, source 'substation (critical)' — GUARD: weightEfficiency no longer collapses (baseline 45 vs 85; LIGHT = LONG = 85)",
    q2.status === 200 &&
      eq(compositeOf(r, shortLife.modelName), long) &&
      gt(compositeOf(r, longLifeLight.modelName), long) &&
      weightsMatch(w, EXPECTED_SUBSTATION_CRITICAL) &&
      designLifeWeightOf(w) === 0 &&
      w.source === "substation (critical)",
    `${seen}; expected ${JSON.stringify(EXPECTED_SUBSTATION_CRITICAL)}; status ${q2.status}`,
  );
}

/** RA-5: the /battery-search page's own endpoint. */
async function checkAdvanced(): Promise<void> {
  // The advanced route maps minCapacityAh -> requiredCapacityAh (search/advanced/route.ts).
  const { requiredCapacityAh, ...rest } = FIXTURE.request;
  const body = { ...rest, minCapacityAh: requiredCapacityAh, applicationType: "substation", criticality: "critical" };
  const q3 = await post(ADVANCED_PATH, body, "§8.A EBATT-522 Q3 (/search/advanced, substation + critical) POST");
  const r = resultOf(q3);
  const seen = observed(r);
  console.log(`[§8.A] Q3 observed ${seen}`);
  const short = compositeOf(r, shortLife.modelName);
  check(
    "RA-5 /search/advanced: status 200, all four fixture models ranked, composite(SHORT) === composite(LONG) AND composite(SHORT) > composite(OVERSIZE) — second surface (baseline 45 vs 85; 45 < 72.65)",
    q3.status === 200 &&
      allRanked(r) &&
      eq(short, compositeOf(r, longLife.modelName)) &&
      gt(short, compositeOf(r, longLifeOversize.modelName)),
    `${seen}; ${slice(q3)}`,
  );
}

/** RA-7: the public edge stays a 401. No cookie AND no Origin. */
async function checkUnauthenticated(): Promise<void> {
  const q4 = await post(SELECT_PATH, { ...FIXTURE.request }, "§8.A EBATT-522 Q4 (no cookie, no Origin) POST", { cookie: false });
  check("RA-7 status === 401, NOT 500 — authentication rejects before selectBatteries runs", q4.status === 401, slice(q4));
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-522 design life leaves the composite, against ${BASE_URL}`);
  await checkDefault();
  await checkSubstationCritical();
  await checkAdvanced();
  await checkUnauthenticated();

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-522 assertions passed (RA-0..RA-7).");
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
