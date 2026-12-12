/**
 * EBATT-500 §8.A runtime acceptance — the nominal-voltage WINDOW on a real
 * Workers preview.
 *
 * ============================================================================
 * WHAT THIS PROBE PROVES, AND WHAT IT DOES NOT
 * ============================================================================
 *
 * Sprint 1 replaced `findCompatibleVoltages`'s exact-divisibility test — a 1%
 * tolerance on the RATIO `systemVoltage / batteryVoltage` — with ADR-0008's
 * ±5% window on the REALISED SERIES VOLTAGE `seriesCount × batteryVoltage`, and
 * gave that series count one owner shared with `computeConfiguration`. All of it
 * is pinned by vitest only, and vitest mocks the Workers runtime —
 * `.claude/rules/quality-gates.md` treats mock-green as not-done (the Design
 * Studio drawings-500, #304, passed every mock and 500'd on the live Worker).
 * These legs are the live-edge evidence.
 *
 * The headline falsifier is RA-1a. `metadata.voltageConfigurationsConsidered`
 * was `[]` at 125 V before this spec — and 125 V is `DEFAULTS.SYSTEM_VOLTAGE`
 * (`step-executors.ts:25`), so every project-workflow run that fell back to the
 * default returned zero candidates through the `emptyResult` early return.
 *
 * NOT proven here: the `/battery-search` UI rendering (this probe is
 * browser-free), and the fourth copy of the divisibility idiom in
 * `recommendation-tools.ts:74-75`, which this spec deliberately does not edit
 * (spec §2.4) and which is a recorded follow-up, not a leg.
 *
 * ============================================================================
 * WHY THE GUARD LEGS ARE THE LOAD-BEARING HALF
 * ============================================================================
 *
 * A window is defined as much by what it EXCLUDES as by what it admits, and a
 * tolerance typo widens it silently. RA-3 (24 V) and RA-4 (7 V) are the guards:
 *
 *   - RA-3: at 24 V, 8 × 3.2 = 25.6 V is 6.67% off. ±5% must keep LiFePO4 OUT.
 *     A telecom user must see NO change at all from this spec. If a future edit
 *     raises the tolerance to or past 6.67%, this leg — not a unit test nobody
 *     re-ran — is what says so on the live edge.
 *   - RA-4: 7 V admits nothing at all. The window must not silently widen the
 *     absurd case into "something is better than nothing".
 *
 * Both legs read `metadata.voltageConfigurationsConsidered`, which
 * `selection-engine.ts` assigns from `compatibleVoltages` computed at step 1,
 * BEFORE the D1 query. They are therefore pure engine output and cannot be
 * perturbed by what happens to be seeded. Never delete a guard leg to
 * "simplify" this probe.
 *
 * ============================================================================
 * PREREQS — the fixture is load-bearing, and it is REUSED, never re-seeded
 * ============================================================================
 *
 * CI's local D1 has ZERO batteries. `scripts/seed-ebatt-443-eodv-e2e.ts` seeds
 * three 12.0 V / 100 Ah rows, and 12 V monoblocs are exactly what this spec
 * makes reachable at 110 V and 125 V — so no new seed is needed. `FIXTURE` is
 * imported READ-ONLY; the seed is load-bearing for the EBATT-443 gate and must
 * never be modified from here.
 *
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts     # tenant + user + session
 *   npx tsx scripts/seed-ebatt-443-eodv-e2e.ts    # the battery fixtures
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-500-voltage-window-runtime.ts
 *
 * `FIXTURE.request.systemVoltage` is 48 — a voltage this spec does NOT change.
 * Every leg therefore OVERRIDES it. Spreading `FIXTURE.request` unmodified would
 * test 48 V and pass vacuously at a voltage where nothing moved; RA-0 is the
 * non-vacuity guard against the catalogue being absent, and the explicit
 * override is the guard against testing the wrong voltage.
 *
 * RA-1b/RA-1c assume the fixture-only catalogue CI has. On a developer machine
 * that has run `scripts/import-batteries.ts`, the real catalogue competes for
 * the ranked slot and those two legs can legitimately fail on truncation. That
 * is a local-environment artefact, not a regression — the gate that matters runs
 * in CI against the empty-catalogue baseline. The EBATT-443 probe documents the
 * identical caveat at `:61-65`.
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts:91-104` runs the CORS check
 * only when `Origin` is present and returns 403 for a disallowed one; with no
 * Origin and no cookie, control reaches `:107-113` and returns 401. RA-5 asserts
 * 401-not-500, so an Origin header would muddy exactly the status it reads.
 * Node's `fetch` sends no Origin, so this is the default — do not add one.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { FIXTURE } from "./seed-ebatt-443-eodv-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** Lowercase header name, per verify-candidate-cards-runtime.ts:38. */
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** The fixture's battery voltage. All three seeded rows are 12.0 V monoblocs. */
const FIXTURE_VOLTAGE = 12;
/** DEFAULTS.SYSTEM_VOLTAGE (`step-executors.ts:25`) — the headline case. */
const DEFAULT_SYSTEM_VOLTAGE = 125;
/** 10 × 12 = 120 V, the 4.00% fit — the window's LOWER band edge. */
const SERIES_AT_125 = 10;
/** 9 × 12 = 108 V, the 1.82% fit ADR-0008 §Context describes by hand. */
const SERIES_AT_110 = 9;

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One selection POST. Cookie omitted only by RA-5 (the 401 leg). */
async function post(
  body: Record<string, unknown>,
  label: string,
  opts?: { cookie?: false },
): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0 — selection is a
  // read, but a retry would double the log noise for no diagnostic gain.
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

/** The selection body for one leg.
 *
 *  `systemVoltage` is ALWAYS overridden — `FIXTURE.request.systemVoltage` is 48,
 *  where this spec changes nothing, so spreading it unmodified would make every
 *  leg below pass vacuously. The remaining numbers come from the seed, which is
 *  where the arithmetic that makes the fixture a fixture lives. */
function selectionBody(
  systemVoltage: number,
  chemistry = "VRLA",
): Record<string, unknown> {
  return {
    ...FIXTURE.request,
    systemVoltage,
    chemistry,
  };
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`
 *  (`src/lib/api/response.ts:38-54`). The envelope's own `metadata` carries the
 *  API version and request id; the SELECTION metadata is `result.metadata`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function metadataOf(r: ProbeResult): Record<string, unknown> {
  return ((resultOf(r) as { metadata?: Record<string, unknown> }).metadata ??
    {}) as Record<string, unknown>;
}

/** `metadata.voltageConfigurationsConsidered` — the engine's compatible set,
 *  assigned from step 1's `compatibleVoltages` BEFORE the D1 query, so it is
 *  catalogue-independent. This is the field the window directly moves. */
function consideredVoltages(r: ProbeResult): number[] {
  const v = metadataOf(r).voltageConfigurationsConsidered;
  return Array.isArray(v) ? (v as number[]) : [];
}

/** The echoed request voltage. Read by RA-0b so a leg cannot silently test the
 *  fixture's own 48 V if the override is ever dropped. */
function echoedSystemVoltage(r: ProbeResult): unknown {
  const criteria = metadataOf(r).criteriaUsed as
    | { systemVoltage?: unknown }
    | undefined;
  return criteria?.systemVoltage;
}

function candidatesEvaluated(r: ProbeResult): number {
  const n = metadataOf(r).candidatesEvaluated;
  return typeof n === "number" ? n : -1;
}

interface RankedRow {
  battery?: { model_name?: string; nominal_voltage?: number };
  configuration?: { cellsInSeries?: number };
}

function recommendationOf(r: ProbeResult): RankedRow | null {
  const rec = (resultOf(r) as { recommendation?: RankedRow | null })
    .recommendation;
  return rec ?? null;
}

/** JSON round-trips these exactly, but an epsilon costs nothing and removes the
 *  whole float-representation class of false reds. */
function near(value: unknown, expected: number): boolean {
  return typeof value === "number" && Math.abs(value - expected) < 1e-9;
}

/** Set equality on the compatible-voltage list, order-independent. */
function sameVoltages(actual: number[], expected: number[]): boolean {
  if (actual.length !== expected.length) return false;
  const sortedActual = [...actual].sort((a, b) => a - b);
  const sortedExpected = [...expected].sort((a, b) => a - b);
  return sortedActual.every((v, i) => near(v, sortedExpected[i]));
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
  "the EBATT-443 battery fixture is not in the local D1 — run " +
  "`npm run seed:ebatt-443-eodv` (CI's D1 has NO batteries until it does, and " +
  "the ranked-candidate assertions below would pass vacuously against an empty catalogue)";

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-500 nominal-voltage window against ${BASE_URL}`,
  );
  console.log(
    "[§8.A] SCOPE: the compatible set and the realised series count on the wire, " +
      "at the voltages ADR-0008 moves (125/110 V) AND at the two it must NOT " +
      "move (24/7 V). NOT proven here: the /battery-search UI rendering, or " +
      "recommendation-tools.ts's separate copy of the old idiom (spec §2.4).",
  );

  // --------------------------------------------------------------- RA-1 ---
  // The headline: a 125 V VRLA selection. Before this spec findCompatibleVoltages
  // returned [] here and selectBatteries returned through emptyResult — at the
  // DEFAULT system voltage, so a project-workflow run got nothing, unexplained.
  const at125 = await post(
    selectionBody(DEFAULT_SYSTEM_VOLTAGE),
    `§8.A EBATT-500 RA-1 (VRLA at ${DEFAULT_SYSTEM_VOLTAGE} V) POST`,
  );

  check(
    "RA-1 status === 200 for an authenticated 125 V VRLA selection (a 401 means the seeded session did not resolve; a 500 means the window rewrite threw on the edge)",
    at125.status === 200,
    slice(at125),
  );

  // RA-0 runs on RA-1's response: without the fixture the ranked legs below are
  // vacuous, so name that cause ONCE and loudly rather than letting several
  // assertions fail with misleading details.
  check(
    "RA-0 the seeded catalogue is visible to the engine (the non-vacuity precondition for the ranked legs below)",
    candidatesEvaluated(at125) > 0,
    `metadata.candidatesEvaluated === ${candidatesEvaluated(at125)} — ${NOT_SEEDED}`,
  );

  // The second non-vacuity guard: FIXTURE.request.systemVoltage is 48, and this
  // spec changes NOTHING at 48 V. If the override is ever dropped, every leg
  // would pass against the wrong voltage; this makes that a named failure.
  check(
    `RA-0b the request under test really is ${DEFAULT_SYSTEM_VOLTAGE} V, not the fixture's own 48 V (the override guard — at 48 V this spec changes nothing and every leg would pass vacuously)`,
    near(echoedSystemVoltage(at125), DEFAULT_SYSTEM_VOLTAGE),
    `metadata.criteriaUsed.systemVoltage === ${JSON.stringify(echoedSystemVoltage(at125))}`,
  );

  check(
    `RA-1a metadata.voltageConfigurationsConsidered contains ${FIXTURE_VOLTAGE} — THE FALSIFIER: this list was [] at ${DEFAULT_SYSTEM_VOLTAGE} V before EBATT-500, and ${DEFAULT_SYSTEM_VOLTAGE} is DEFAULTS.SYSTEM_VOLTAGE. ${SERIES_AT_125} x ${FIXTURE_VOLTAGE} = 120 V is 4.00% off, inside the +/-5% window`,
    consideredVoltages(at125).some((v) => near(v, FIXTURE_VOLTAGE)),
    `got ${JSON.stringify(consideredVoltages(at125))}; ${slice(at125)}`,
  );

  // The ranked winner is NOT a scoring coin-flip, which is why naming it is
  // safe. Both VRLA fixture rows are 12 V / 100 Ah, but the DIFFERENTIAL is
  // excluded by the EBATT-443 discharge gate (80 A published at the adjudicated
  // 1.85 V/cell against a 100 A per-string requirement → cause
  // "discharge_below_required"), leaving the CONTROL as the only adequate VRLA
  // candidate. Verified against a live preview, not inferred. If a later spec
  // legitimately moves scoring, the surviving invariant is the 12 V voltage —
  // relax to that rather than deleting the leg.
  const rec125 = recommendationOf(at125);
  check(
    `RA-1b recommendation !== null at ${DEFAULT_SYSTEM_VOLTAGE} V and is ${FIXTURE.control.modelName}, a ${FIXTURE_VOLTAGE} V monobloc — the default system voltage stops returning nothing (ADR-0008 §Consequences). It wins deterministically: the differential is excluded by the EBATT-443 discharge gate, so it is the only adequate VRLA row`,
    rec125 !== null &&
      rec125.battery?.model_name === FIXTURE.control.modelName &&
      near(rec125.battery?.nominal_voltage, FIXTURE_VOLTAGE),
    `recommendation = ${JSON.stringify(rec125)}. If it is null, ${NOT_SEEDED}`,
  );

  check(
    `RA-1c recommendation.configuration.cellsInSeries === ${SERIES_AT_125} — ${SERIES_AT_125} x ${FIXTURE_VOLTAGE} = 120 V, the 4.00% fit. Proves the WINDOW's count reached Configuration, i.e. resolveSeriesCount is shared by both and cannot drift`,
    rec125?.configuration?.cellsInSeries === SERIES_AT_125,
    `got ${JSON.stringify(rec125?.configuration)}; ${slice(at125)}`,
  );

  // --------------------------------------------------------------- RA-2 ---
  // The 108 V bank. Before this spec 110 V admitted 2.0 V cells only, so the
  // 6 V and 12 V monoblocs the field actually installs were unreachable.
  const at110 = await post(
    selectionBody(110),
    "§8.A EBATT-500 RA-2 (VRLA at 110 V) POST",
  );

  check(
    "RA-2 status === 200 for a 110 V VRLA selection",
    at110.status === 200,
    slice(at110),
  );
  check(
    `RA-2a metadata.voltageConfigurationsConsidered contains ${FIXTURE_VOLTAGE} at 110 V — before EBATT-500 this list was [2.0] only`,
    consideredVoltages(at110).some((v) => near(v, FIXTURE_VOLTAGE)),
    `got ${JSON.stringify(consideredVoltages(at110))}; ${slice(at110)}`,
  );

  const rec110 = recommendationOf(at110);
  check(
    `RA-2b recommendation.configuration.cellsInSeries === ${SERIES_AT_110} at 110 V — ${SERIES_AT_110} x ${FIXTURE_VOLTAGE} = 108 V, the exact bank ADR-0008 §Context describes by hand (1.82% off a nominal LABEL, not a float artifact)`,
    rec110?.configuration?.cellsInSeries === SERIES_AT_110,
    `recommendation = ${JSON.stringify(rec110)}. If it is null, ${NOT_SEEDED}`,
  );

  // --------------------------------------------------------------- RA-3 ---
  // THE GUARD LEG. 8 x 3.2 = 25.6 V is 6.67% off 24 V, which is the window's
  // UPPER band edge. +/-5% must keep LiFePO4 out, so a 24 V telecom user sees
  // no change whatsoever from this spec. A tolerance typo that widened the
  // window past 6.67% would pass every leg above and fail only here.
  const at24 = await post(
    selectionBody(24),
    "§8.A EBATT-500 RA-3 (VRLA at 24 V — the invariant) POST",
  );

  check(
    "RA-3 status === 200 for a 24 V VRLA selection",
    at24.status === 200,
    slice(at24),
  );
  check(
    "RA-3a metadata.voltageConfigurationsConsidered equals [2, 6, 12] at 24 V and does NOT contain 3.2 — THE GUARD: 8 x 3.2 = 25.6 V is 6.67% off, outside +/-5%. If this leg goes red the tolerance was widened past the band's upper bound (spec §2.2) and LiFePO4 is now silently admitted at 24 V",
    sameVoltages(consideredVoltages(at24), [2, 6, 12]),
    `got ${JSON.stringify(consideredVoltages(at24))}; ${slice(at24)}`,
  );

  // --------------------------------------------------------------- RA-4 ---
  // The second guard: an impossible nominal still yields nothing. 7 V is 14.29%
  // from 2 x 2 = 4 V's nearest realisable bank at every catalogue voltage.
  const at7 = await post(
    selectionBody(7),
    "§8.A EBATT-500 RA-4 (VRLA at 7 V — the impossible nominal) POST",
  );

  check(
    "RA-4 status === 200 for a 7 V VRLA selection (an empty result is still a well-formed 200, never a 500)",
    at7.status === 200,
    slice(at7),
  );
  check(
    "RA-4a metadata.voltageConfigurationsConsidered is [] and recommendation is null at 7 V — the window does not silently widen the absurd case into 'something is better than nothing'",
    consideredVoltages(at7).length === 0 && recommendationOf(at7) === null,
    `voltages = ${JSON.stringify(consideredVoltages(at7))}, recommendation = ${JSON.stringify(recommendationOf(at7))}`,
  );

  // --------------------------------------------------------------- RA-5 ---
  // The public edge stays a 401. No cookie AND no Origin — see the header.
  const unauth = await post(
    selectionBody(DEFAULT_SYSTEM_VOLTAGE),
    "§8.A EBATT-500 RA-5 (no cookie, no Origin) POST",
    { cookie: false },
  );
  check(
    "RA-5 status === 401, NOT 500 — the strict authenticateRequest rejects before selectBatteries runs, so the window rewrite can never surface as a 500 on the public edge",
    unauth.status === 401,
    slice(unauth),
  );
  const errorType = (unauth.body as { error?: { type?: string } })?.error?.type;
  check(
    'RA-5a error.type === "authentication_error"',
    errorType === "authentication_error",
    `got ${JSON.stringify(errorType)}; ${slice(unauth)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    `\n[§8.A] all EBATT-500 assertions passed: ${DEFAULT_SYSTEM_VOLTAGE} V admits the ${FIXTURE_VOLTAGE} V monobloc ` +
      `and ranks it at ${SERIES_AT_125} in series (120 V, 4.00%) where it returned NOTHING before; 110 V reports ` +
      `${SERIES_AT_110} in series (108 V, 1.82%); 24 V is unchanged at [2, 6, 12] with LiFePO4 still excluded; ` +
      "7 V still yields nothing; an unauthenticated POST is 401, not 500. NOT proven here: the /battery-search " +
      "UI rendering, or recommendation-tools.ts's separate copy of the old idiom.",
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
