/**
 * EBATT-524 §8.A runtime acceptance — `score.designLife` and
 * `appliedWeights.designLife` are retired (ADR-0009) on a real Workers preview.
 * Vitest pins the schemas, but it mocks the Workers runtime and D1
 * (`.claude/rules/quality-gates.md`, drawings-500 #304); these legs are the
 * live-edge evidence that neither key reaches the response.
 *
 * FALSIFIERS. RA-1: every ranked entry's `score` has exactly the four
 * SCORE_KEYS (fails before Sprint 3: five keys incl. `designLife`). RA-2:
 * `appliedWeights` has exactly WEIGHT_KEYS and the three weights sum to 1
 * (fails before Sprint 2: `designLife: 0` present).
 *
 * GUARDS (the load-bearing half — never delete one to "simplify" this probe).
 * RA-0: the four EBATT-522 fixture models are ranked, so RA-1 cannot pass over
 * an empty list. RA-3: "Design life: N years." is still in every fixture
 * reasoning and every score value lies in [0, 100] (ADR-0009 §Decision.2).
 * RA-4: the /battery-search page's endpoint returns the same shapes.
 *
 * Key sets are written out as the decision, not imported: re-adding a key to
 * the schema must fail HERE, at the edge. Ranking neutrality is the EBATT-522
 * probe's job (leg 1010); this probe asserts no composite or order.
 * NOT proven: the selection UI, or the AI tools (300 s KV cache; they pass
 * `r.score` through).
 *
 * PREREQS:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts                  # tenant + user + session
 *   npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts # the four NiCd rows
 *   npm run preview:local -- --port 8788
 *   npm run verify -- ebatt-524-design-life-fields-retired-runtime
 *
 * NO `Origin` HEADER ON ANY LEG, and the session cookie on every leg. The
 * unauthenticated 401 is EBATT-522's RA-7.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { FIXTURE } from "./seed-ebatt-522-design-life-unranked-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** The /battery-search page's endpoint (BatterySearchClient.tsx:548). */
const ADVANCED_PATH = "/api/v1/batteries/search/advanced";
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** EBATT-524 §6. Re-adding a key to the schema must fail HERE, at the edge. */
const SCORE_KEYS = ["capacityFit", "composite", "dischargeRateAdequacy", "weightEfficiency"] as const;
const WEIGHT_KEYS = ["capacityFit", "dischargeRate", "source", "weightEfficiency"] as const;
const WEIGHT_SUM_EPSILON = 1e-9;

function sortedKeys(o: unknown): string[] {
  return o && typeof o === "object" ? Object.keys(o).sort() : [];
}
function sameKeys(o: unknown, expected: readonly string[]): boolean {
  const k = sortedKeys(o);
  return k.length === expected.length && k.every((v, i) => v === expected[i]);
}

const SCORE_MIN = 0;
const SCORE_MAX = 100;
const { shortLife, longLife, longLifeOversize, longLifeLight } = FIXTURE;
const ROWS = [shortLife, longLife, longLifeOversize, longLifeLight] as const;
type Result = Record<string, unknown>;

interface ProbeResult { status: number; body: unknown }
interface RankedEntry { battery?: { model_name?: unknown }; score?: Record<string, unknown>; reasoning?: unknown }

/** One POST, always with the session cookie and never with an Origin header. */
async function post(path: string, body: Record<string, unknown>, label: string): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0.
  const headers = { "content-type": "application/json", cookie: COOKIE };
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

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

/** Each fixture's score key set plus the applied weights, so a failing run is diagnosable from the log alone. */
function observed(result: Result): string {
  const keys = ROWS.map((r) => `${r.modelName}=${JSON.stringify(sortedKeys(entryOf(result, r.modelName)?.score))}`).join(", ");
  return `score keys: ${keys}; appliedWeights: ${JSON.stringify(weightsOf(result))}`;
}

function allRanked(result: Result): boolean {
  return ROWS.every((row) => compositeOf(result, row.modelName) !== undefined);
}

/** Every ranked entry (fixture or not) whose score key set is not exactly SCORE_KEYS. */
function offendingScores(result: Result): string {
  return ranked(result)
    .filter((e) => !sameKeys(e.score, SCORE_KEYS))
    .map((e) => `${String(e.battery?.model_name)}=${JSON.stringify(sortedKeys(e.score))}`)
    .join(", ");
}

function allScoresExact(result: Result): boolean {
  const entries = ranked(result);
  return entries.length >= ROWS.length && entries.every((e) => sameKeys(e.score, SCORE_KEYS));
}

/** The one failure mode a green run must never hide. */
const NOT_SEEDED =
  "the EBATT-522 NiCd fixture is not ranked — run " +
  "`npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts` against the D1 this preview reads " +
  "(without it every key-set check below has nothing to check; a missing entry FAILS each leg)";

/** RA-0..RA-3: the default-weights POST to /select. */
async function checkSelect(): Promise<void> {
  const q1 = await post(SELECT_PATH, { ...FIXTURE.request }, "§8.A EBATT-524 Q1 (/select, default weights) POST");
  const r = resultOf(q1);
  const seen = observed(r);
  console.log(`[§8.A] Q1 observed ${seen}`);

  check(
    "RA-0 status === 200 and all four EBATT-522 fixture models are ranked with a numeric score.composite (the non-vacuity guard)",
    q1.status === 200 && allRanked(r),
    `${seen} — ${NOT_SEEDED}; ${slice(q1)}`,
  );

  check(
    `RA-1 every ranked entry's score has exactly ${JSON.stringify(SCORE_KEYS)} (>= ${ROWS.length} entries) — THE FALSIFIER: no score.designLife`,
    allScoresExact(r),
    `${ranked(r).length} ranked; non-matching: ${offendingScores(r) || "(none)"}`,
  );

  const w = weightsOf(r);
  const { capacityFit: cF, dischargeRate: dR, weightEfficiency: wE } = w;
  check(
    `RA-2 appliedWeights has exactly ${JSON.stringify(WEIGHT_KEYS)} AND capacityFit + dischargeRate + weightEfficiency is within 1e-9 of 1 — second falsifier: no appliedWeights.designLife`,
    sameKeys(w, WEIGHT_KEYS) &&
      typeof cF === "number" && typeof dR === "number" && typeof wE === "number" &&
      Math.abs(cF + dR + wE - 1) <= WEIGHT_SUM_EPSILON,
    JSON.stringify(w),
  );

  const disclosed = ROWS.every((row) => {
    const score = entryOf(r, row.modelName)?.score;
    return (
      score !== undefined &&
      reasoningOf(r, row.modelName).includes(`Design life: ${row.designLifeYears} years.`) &&
      Object.values(score).every((v) => typeof v === "number" && v >= SCORE_MIN && v <= SCORE_MAX)
    );
  });
  const reasons = ROWS.map((row) => `${row.modelName}: ${JSON.stringify(reasoningOf(r, row.modelName))}`).join("; ");
  check(
    `RA-3 every fixture reasoning includes 'Design life: N years.' AND every fixture score value is within [${SCORE_MIN}, ${SCORE_MAX}] — GUARD: design life is still disclosed (ADR-0009 §Decision.2)`,
    disclosed,
    `${seen}; reasoning ${reasons}`,
  );
}

/** RA-4: the /battery-search page's own endpoint, substation + critical. */
async function checkAdvanced(): Promise<void> {
  // The advanced route maps minCapacityAh -> requiredCapacityAh (search/advanced/route.ts).
  const { requiredCapacityAh, ...rest } = FIXTURE.request;
  const body = { ...rest, minCapacityAh: requiredCapacityAh, applicationType: "substation", criticality: "critical" };
  const q2 = await post(ADVANCED_PATH, body, "§8.A EBATT-524 Q2 (/search/advanced, substation + critical) POST");
  const r = resultOf(q2);
  const seen = observed(r);
  console.log(`[§8.A] Q2 observed ${seen}`);
  const w = weightsOf(r);
  check(
    "RA-4 /search/advanced: status 200, all four fixture models ranked, every score has exactly SCORE_KEYS, appliedWeights has exactly WEIGHT_KEYS with source 'substation (critical)' — second surface",
    q2.status === 200 &&
      allRanked(r) &&
      allScoresExact(r) &&
      sameKeys(w, WEIGHT_KEYS) &&
      w.source === "substation (critical)",
    `${seen}; non-matching scores: ${offendingScores(r) || "(none)"}; ${slice(q2)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-524 design-life fields retired, against ${BASE_URL}`);
  await checkSelect();
  await checkAdvanced();

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-524 assertions passed (RA-0..RA-4).");
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
