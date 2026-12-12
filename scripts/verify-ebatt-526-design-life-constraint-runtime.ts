/**
 * EBATT-526 §8.A runtime acceptance — design life as a user-confirmed constraint
 * (ADR-0009 §Decision.1, both guards) on a real Workers preview; vitest mocks D1.
 *
 * FALSIFIERS. RA-2: under a user-confirmed SOFT 20-year minimum, the 12-year
 * SHORT row still OUTSCORES the oversized 25-year row, yet ranks AFTER it — the
 * requirement orders, it never rescores. RA-3: under a HARD minimum SHORT is not
 * ranked, it is in `excluded` as `design_life_below_required`, and the three
 * survivors keep the composites they had with no requirement.
 *
 * GUARDS (the load-bearing half — never delete one to "simplify" this probe).
 * RA-1: a `template_seeded` value nobody confirmed moves nothing (ADR-0009,
 * second guard). RA-6: a caller-supplied `severity` is ignored; severity is
 * derived from provenance, never supplied.
 *
 * Legs compare FIXTURE rows only, across requests in one run against one D1, so
 * they are SET-INDEPENDENT (as in the EBATT-522 probe). NOT proven: the page
 * rendering (vitest + §8.3) or the AI tools (the ADR guard test covers them).
 *
 * PREREQS:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts                  # tenant + user + session
 *   npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts # the four NiCd rows
 *   npm run preview:local -- --port 8788
 *   npm run verify -- ebatt-526-design-life-constraint-runtime
 *
 * NO `Origin` HEADER ON ANY LEG: `auth-middleware.ts` CORS-checks only when it is
 * present, and RA-7 asserts 401-not-500 with no cookie and no Origin.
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

const { shortLife, longLife, longLifeOversize, longLifeLight } = FIXTURE;
const [SHORT, LONG, OVERSIZE, LIGHT] = [shortLife.modelName, longLife.modelName, longLifeOversize.modelName, longLifeLight.modelName];
type Result = Record<string, unknown>;

interface ProbeResult { status: number; body: unknown }
interface RankedEntry { battery?: { model_name?: unknown }; score?: { composite?: unknown }; reasoning?: unknown }

const HARD = { minimumYears: 20, provenance: "user_confirmed_hard" } as const;
const SOFT = { minimumYears: 20, provenance: "user_confirmed_soft" } as const;
const TEMPLATE = { minimumYears: 20, provenance: "template_seeded" } as const;
const MODELS: readonly string[] = [shortLife, longLife, longLifeOversize, longLifeLight].map((r) => r.modelName);
/** The EBATT-522 fixture request: 100 Ah, 48 V, NiCd, 60 min, maxResults 10. */
const REQ = { ...FIXTURE.request };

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

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

/** The one failure mode a green run must never hide. */
const NOT_SEEDED =
  "the EBATT-522 NiCd fixture is not ranked — run " +
  "`npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts` against the D1 this preview reads " +
  "(without it every comparison below has nothing to compare; a missing entry FAILS each leg)";

/** Fixture model names in ranked order (other rows ignored — set-independent). */
function fixtureOrder(result: Result): string[] {
  return ranked(result).map((e) => String(e.battery?.model_name)).filter((m) => MODELS.includes(m));
}
function indexOfModel(result: Result, model: string): number {
  return fixtureOrder(result).indexOf(model);
}
function sameComposites(a: Result, b: Result, models: readonly string[]): boolean {
  return models.every((m) => eq(compositeOf(a, m), compositeOf(b, m)));
}
function excludedEntry(result: Result, model: string): { cause?: unknown; reason?: unknown } | undefined {
  const ex = Array.isArray(result.excluded) ? (result.excluded as Result[]) : [];
  return ex.find((e) => e.modelName === model) as { cause?: unknown; reason?: unknown } | undefined;
}
function assessmentOf(result: Result): Result | undefined {
  const a = result.designLifeAssessment;
  return a && typeof a === "object" ? (a as Result) : undefined;
}

/** Fixture order, the four composites and the assessment, printed in every leg's detail. */
function observed(result: Result): string {
  const composites = MODELS.map((m) => `${m}=${JSON.stringify(compositeOf(result, m))}`).join(", ");
  return `order: ${JSON.stringify(fixtureOrder(result))}; composites: ${composites}; assessment: ${JSON.stringify(assessmentOf(result))}`;
}

async function selectWith(requirement: Record<string, unknown> | undefined, label: string): Promise<ProbeResult> {
  const body = requirement ? { ...REQ, designLifeRequirement: requirement } : { ...REQ };
  return post(SELECT_PATH, body, `§8.A EBATT-526 ${label} POST /select`);
}

/** RA-0: no requirement — the baseline every later leg compares against. */
async function checkBaseline(): Promise<Result> {
  const q0 = await selectWith(undefined, "Q0 (no requirement)");
  const r0 = resultOf(q0);
  console.log(`[§8.A] Q0 observed ${observed(r0)}`);
  check(
    "RA-0 no requirement: status 200, all four fixture models ranked with a numeric composite, and NO designLifeAssessment key (non-vacuity; the edge half of D7)",
    q0.status === 200 && MODELS.every((m) => compositeOf(r0, m) !== undefined) && !("designLifeAssessment" in r0),
    `${observed(r0)} — ${NOT_SEEDED}; ${slice(q0)}`,
  );
  return r0;
}

/** RA-1: template_seeded moves nothing — GUARD. */
async function checkTemplate(r0: Result): Promise<void> {
  const q1 = await selectWith(TEMPLATE, "Q1 (template_seeded)");
  const r1 = resultOf(q1);
  const order = fixtureOrder(r1);
  check(
    "RA-1 template_seeded: status 200, fixture order and all four composites equal RA-0's, severity 'informational' — GUARD: an unconfirmed value moves nothing",
    q1.status === 200 &&
      order.length === MODELS.length &&
      JSON.stringify(order) === JSON.stringify(fixtureOrder(r0)) &&
      sameComposites(r1, r0, MODELS) &&
      assessmentOf(r1)?.severity === "informational",
    `${observed(r1)}; baseline ${observed(r0)}; status ${q1.status}`,
  );
}

/** RA-2: user_confirmed_soft ranks SHORT down without rescoring it — FALSIFIER. */
async function checkSoft(r0: Result): Promise<void> {
  const q2 = await selectWith(SOFT, "Q2 (user_confirmed_soft)");
  const r2 = resultOf(q2);
  const iShort = indexOfModel(r2, SHORT);
  const iOversize = indexOfModel(r2, OVERSIZE);
  const rankedDown = reasoningOf(r2, SHORT).some((s) => s.includes("Ranked after any candidate that meets it."));
  check(
    "RA-2 user_confirmed_soft: composite(SHORT) > composite(OVERSIZE) AND SHORT ranks after OVERSIZE, LONG and LIGHT; all four composites equal RA-0's; SHORT's reasoning says 'Ranked after any candidate that meets it.' — THE FALSIFIER",
    q2.status === 200 &&
      gt(compositeOf(r2, SHORT), compositeOf(r2, OVERSIZE)) &&
      iOversize >= 0 &&
      iShort > iOversize &&
      [LONG, LIGHT].every((m) => indexOfModel(r2, m) >= 0 && iShort > indexOfModel(r2, m)) &&
      sameComposites(r2, r0, MODELS) &&
      rankedDown,
    `${observed(r2)}; SHORT reasoning ${JSON.stringify(reasoningOf(r2, SHORT))}; status ${q2.status}`,
  );
}

/** RA-3: user_confirmed_hard excludes SHORT; survivors keep their composites — FALSIFIER. */
async function checkHard(r0: Result): Promise<void> {
  const q3 = await selectWith(HARD, "Q3 (user_confirmed_hard)");
  const r3 = resultOf(q3);
  const ex = excludedEntry(r3, SHORT);
  const reason = typeof ex?.reason === "string" ? ex.reason : "";
  const belowCount = assessmentOf(r3)?.belowCount;
  check(
    "RA-3 user_confirmed_hard: SHORT not ranked, excluded as design_life_below_required with a reason naming '12 years' and '20-year'; LONG, OVERSIZE, LIGHT ranked with RA-0's composites; belowCount >= 1 — THE FALSIFIER plus survivor invariance",
    q3.status === 200 &&
      entryOf(r3, SHORT) === undefined &&
      ex?.cause === "design_life_below_required" &&
      reason.includes("12 years") && reason.includes("20-year") &&
      sameComposites(r3, r0, [LONG, OVERSIZE, LIGHT]) &&
      typeof belowCount === "number" && belowCount >= 1,
    `${observed(r3)}; SHORT excluded entry ${JSON.stringify(ex)}; status ${q3.status}`,
  );
}

/** RA-4: the /battery-search page's own endpoint, hard requirement. */
async function checkAdvanced(): Promise<void> {
  const body = { systemVoltage: 48, chemistry: "NiCd", minCapacityAh: 100, dischargeTimeMinutes: 60, maxResults: 10, designLifeRequirement: HARD };
  const q4 = await post(ADVANCED_PATH, body, "§8.A EBATT-526 Q4 (/search/advanced, user_confirmed_hard) POST");
  const r4 = resultOf(q4);
  check(
    "RA-4 /search/advanced user_confirmed_hard: status 200, SHORT excluded as design_life_below_required, LONG ranked with a numeric composite, severity 'excluded'",
    q4.status === 200 &&
      excludedEntry(r4, SHORT)?.cause === "design_life_below_required" &&
      compositeOf(r4, LONG) !== undefined &&
      assessmentOf(r4)?.severity === "excluded",
    `${observed(r4)}; ${slice(q4)}`,
  );
}

/** RA-5: a provenance outside the three is a 400, never a 200 or a 500. */
async function checkInvalidProvenance(): Promise<void> {
  const q5 = await selectWith({ minimumYears: 20, provenance: "model_inferred" }, "Q5 (model_inferred)");
  const err = (q5.body as { error?: { type?: unknown } } | null)?.error;
  check(
    "RA-5 provenance 'model_inferred': status 400 (not 200, not 500), error.type 'validation_error', body names designLifeRequirement.provenance",
    q5.status === 400 &&
      err?.type === "validation_error" &&
      (JSON.stringify(q5.body) ?? "").includes("designLifeRequirement.provenance"),
    slice(q5),
  );
}

/** RA-6: a caller-supplied severity is ignored — GUARD. */
async function checkSuppliedSeverity(): Promise<void> {
  const q6 = await selectWith({ ...TEMPLATE, severity: "excluded" }, "Q6 (template_seeded + severity 'excluded')");
  const r6 = resultOf(q6);
  const a = assessmentOf(r6);
  const requirement = a?.requirement;
  check(
    "RA-6 template_seeded + severity 'excluded': status 200, SHORT ranked, severity 'informational', assessment.requirement has no severity key — GUARD: severity is derived, never supplied",
    q6.status === 200 &&
      compositeOf(r6, SHORT) !== undefined &&
      a?.severity === "informational" &&
      !!requirement && typeof requirement === "object" && !("severity" in requirement),
    `${observed(r6)}; status ${q6.status}`,
  );
}

/** RA-7: the public edge stays a 401. No cookie AND no Origin. */
async function checkUnauthenticated(): Promise<void> {
  const q7 = await post(SELECT_PATH, { ...REQ, designLifeRequirement: HARD }, "§8.A EBATT-526 Q7 (no cookie, no Origin) POST", { cookie: false });
  check("RA-7 status === 401, NOT 500 — authentication rejects before selectBatteries runs", q7.status === 401, slice(q7));
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-526 design life as a user-confirmed constraint, against ${BASE_URL}`);
  const r0 = await checkBaseline();
  await checkTemplate(r0);
  await checkSoft(r0);
  await checkHard(r0);
  await checkAdvanced();
  await checkInvalidProvenance();
  await checkSuppliedSeverity();
  await checkUnauthenticated();

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-526 assertions passed (RA-0..RA-7).");
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
