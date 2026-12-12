/**
 * EBATT-437 §8.A runtime acceptance — the IEEE Std 485-2020 §6.4.2 section
 * method, asserted against the deployed edge.
 *
 * HISTORY, so a reader knows which way these legs point. Until EBATT-437
 * Sprint 6 this file was a CENSUS: every leg pinned WRONG behaviour on purpose
 * (1150 Ah, F = 800 Ah, `timeToEnd` keyed to the end of the whole cycle, a
 * discarded negative step, a running max stuck at period 1) so the three §6
 * defects ADR-015 rules on were demonstrably live on the deployed Worker and
 * not merely greppable in source. EBATT-437 Sprints 1–5 landed the section
 * walk and shipped it. The census has therefore been INVERTED, in the sprint
 * that closes the spec: every leg below now asserts the CORRECTED behaviour.
 *
 * What each leg proves, in ADR-015's own terms:
 *   (f.i)   `t` is section-scoped, not keyed to the end of the whole cycle
 *           — RA-3 (`periods[0].timeToEnd` = 30 drives the sub-hour floor).
 *   (f.ii)  a negative load step carries a SIGNED term rather than being
 *           discarded — RA-2, the leg that proves the sign survives
 *           serialisation to the edge and not merely a vitest mock.
 *   (f.iii) `F = max_S F_S` is an argmax over sections, so the governing
 *           section need not be the last — RA-3 (`worstCasePeriod` = 1 with
 *           two periods).
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every vitest mock and 500'd on the edge.
 *
 * Expected values are NOT re-derived here. Every literal is asserted by the
 * shipped, green rows of `src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts`,
 * as they stand after EBATT-448 (P27) widened the VRLA `Kt` envelope band from
 * `[5,60)` to `[5,480]`:
 *   D1 (`:129-154`) — 576 Ah, F ≈ 400.604600, S* = 2, 2 periods, 4 compliance
 *      notes (P2 keys at t=479, inside the widened band, so the floor
 *      disclosure is now appended — this sprint added the D1 block's
 *      `toHaveLength(4)` pin so the note count has an in-suite anchor), and
 *      `periods[1].cellSizeContribution` < 0.
 *   D3 (`:190-223`) — 487 Ah, UNCHANGED — S* = 1 keys at t=30, below the band.
 *   C1 (`:225-236`) — 575 Ah, UNCHANGED — the flat control the fix must NOT move.
 * D1 and C1 narrowed from a 577-vs-575 margin to 576-vs-575 (1 Ah) but still
 * discriminate. A red leg here is otherwise a FINDING about the engine or the
 * API path, still never a literal to edit — EBATT-448 re-baselined D1's three
 * literals above exactly once, for the adjudicated reason stated; any FUTURE
 * red on this file is not re-baselined.
 *
 * THREE POSTS, FIVE LEGS. §8.A needs three distinct inputs — D1 carries RA-1,
 * RA-2 and RA-5; D3 carries RA-3; C1 carries RA-4 — so a single shared
 * response cannot serve them. The legs that must describe ONE consistent
 * calculation (RA-1/RA-2/RA-5) all read the SAME D1 response, so that property
 * is preserved. Quota facts, so the no-429 claim is checkable rather than
 * trusted: each cookie-free POST mints its own anon id
 * (`readAnonCookie(request) ?? generateAnonId()`, `src/lib/api/auth-middleware.ts`,
 * used at `src/app/api/v1/calculate/ieee485/route.ts`),
 * `ANON_CALC_FREE_USES_BY_SCOPE.ieee485` is 3 (`src/lib/quota/anon-calc-quota.ts`)
 * and is keyed on the anon id alone (`consumeAnonCalcQuota(env.DB, anonId,
 * "ieee485")`). This probe sends NO Cookie and `probeFetch` has no cookie jar,
 * so each of the three POSTs spends 1 of its OWN 3 uses and cannot starve a
 * sibling step. Retries stay at probeFetch's default 0: a retry WOULD burn a
 * second use of the SAME id and could turn a 200 into a 429, the one status
 * these legs must never see.
 *
 * `power` is KILOWATTS — `convertLoadToDCCurrent` computes
 * `(power * 1000) / systemVoltage`, so `power: 4800` would size the row 1000×.
 * `result` is TOP-LEVEL, not under `data`: reading `body.data.*` yields
 * `undefined` and produced a real false green in this repo before
 * (`scripts/verify-ebatt-424-provenance-runtime.ts`). Node `fetch` sends no
 * Origin header and the route is authenticateRequestAllowAnon, so a
 * cookie-free POST is served and metered rather than 401'd or 403'd.
 *
 * Prereqs: `npm run preview:local -- --port 8788`, then
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-section-method
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const SYSTEM_VOLTAGE = 48;

/** One duty-cycle step in wire form, mirroring the pin's own `step()` helper so
 *  the payload and the pinned input are literally the same shape. `power` is
 *  KILOWATTS (see header). `current` is required by `loadStepSchema`
 *  (`z.number().nonnegative()`, no default) but display-only — the engine
 *  recomputes it. Literal per the probe convention: no `src/` imports. */
function step(id: number, powerKw: number, startTime: number, endTime: number) {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / SYSTEM_VOLTAGE,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${powerKw} kW [${startTime},${endTime}]`,
  };
}

/** The four fields every body below shares. `agingFactor` is DELIBERATELY
 *  OMITTED — the schema leaves it `.optional()` with no default, so the
 *  chemistry default (1.25) applies, exactly as in the pins' five-argument
 *  engine calls. Adding it here would silently diverge the probe's input from
 *  the pinned input while still returning a plausible number. */
const SHARED_INPUTS = {
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: SYSTEM_VOLTAGE,
};

/** EBATT-414's D1 row: `size([step(1, 4.8, 0, 1), step(2, 2.4, 1, 480)])`.
 *  Decreasing profile governed by the LAST section (S* = 2), whose sum
 *  includes P2's negative term. Carries RA-1, RA-2 and RA-5. */
const D1_BODY = {
  loads: [step(1, 4.8, 0, 1), step(2, 2.4, 1, 480)],
  ...SHARED_INPUTS,
};

/** EBATT-414's D3 row: `size([step(1, 9.6, 0, 30), step(2, 0.48, 30, 480)])`.
 *  The 30-minute inrush sized at its OWN section, where the EBATT-419 sub-hour
 *  floor caps Kt at 0.2955. F_1 > F_2, so the governing section is NOT the
 *  last — a shape a running-total engine cannot produce. Carries RA-3. */
const D3_BODY = {
  loads: [step(1, 9.6, 0, 30), step(2, 0.48, 30, 480)],
  ...SHARED_INPUTS,
};

/** EBATT-414's C1 flat control: `size([step(1, 2.4, 0, 480)])`. One period is
 *  one section, so the section walk reduces to the old arithmetic and this row
 *  must NOT move. Carries RA-4 — the control that proves the fix is scoped. */
const C1_BODY = {
  loads: [step(1, 2.4, 0, 480)],
  ...SHARED_INPUTS,
};

/**
 * D1 hand-derivation (EBATT-448 spec §3.6, `4.8 kW/1 min → 2.4 kW/479 min`,
 * S* = 2 so t is keyed to section 2's end at 480 min):
 *   P1: t = 480 - 0   = 480, loadChange = +100 A, Kt(480) = 1.0000000 (unmoved)
 *       term1 = 100 * (480/60) / 1.0000000        = +800.000000
 *   P2: t = 480 - 1   = 479, loadChange = -50 A,  Kt(479) = 0.9994273 (envelope, spec §3.1)
 *       term2 = -50 * (479/60) / 0.9994273 = -399.166667 / 0.9994273 = -399.395400
 *   F_2 = term1 + term2 = 800.000000 - 399.395400 = 400.604600
 *   requiredCellCapacity = ceil(400.604600 * 1.25 aging * 1.15 margin)
 *                        = ceil(500.755750 * 1.15) = ceil(575.869113) = 576
 */
const EXPECTED_D1_CAPACITY_AH = 576;
const EXPECTED_D1_UNCORRECTED_AH = 400.6046;
const EXPECTED_D1_PERIOD_COUNT = 2;
const EXPECTED_D1_WORST_CASE_PERIOD = 2;
const EXPECTED_D3_CAPACITY_AH = 487;
const EXPECTED_D3_PERIOD_COUNT = 2;
const EXPECTED_D3_WORST_CASE_PERIOD = 1;
const EXPECTED_C1_CAPACITY_AH = 575;
/** §8.A asks for `uncorrectedCellSize ≈ 400.604600` (EBATT-448) at 4 dp, and
 *  `toBeCloseTo(x, 4)` passes when `|diff| < 10^-4 / 2` = 5e-5. This window is
 *  that assertion exactly. The shipped unit pin is TIGHTER still
 *  (`toBeCloseTo(400.6046, 6)`); this probe holds the §8.A window because a
 *  cross-process JSON round-trip is what it is testing, not the last two
 *  decimals of the arithmetic. Do not loosen it. */
const UNCORRECTED_TOLERANCE = 5e-5;
/**
 * EBATT-424 A7 / SPEC §3.5: arity is OPERATIVE, the strings are NOT.
 * EBATT-448 (P27): D1's governing section keys P2 at t = 479 minutes, now
 * inside the widened `[5,480]` band, so `capNotLift` fires and the sub-hour
 * floor disclosure is appended to D1's response — arity moves 3 -> 4. This
 * mirrors `verify-ebatt-442-class-envelope-runtime.ts`'s own arity comment
 * for the floored branch ("method, Kt provenance, design margin, floor" = 4).
 */
const EXPECTED_COMPLIANCE_NOTE_COUNT = 4;

interface ProbeResponse {
  status: number;
  body: unknown;
}

/** One cookie-free POST. See the header for why there are three and why
 *  `retries` stays at probeFetch's default 0. */
async function post(body: unknown, label: string): Promise<ProbeResponse> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    // Stays at the default retries: 0 — see the anon-quota note in the header.
    { label: `§8.A EBATT-437 ${label} POST` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data`: `apiSuccess`
 *  (src/lib/api/response.ts) emits `{ success, result, metadata }`. */
function resultOf(r: ProbeResponse): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function periodsOf(result: Record<string, unknown>): Record<string, unknown>[] {
  const p = result.periods;
  return Array.isArray(p) ? (p as Record<string, unknown>[]) : [];
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** Strict equality with 200, not "2xx" and not "< 500": a 429 means the anon
 *  quota engaged and the sizing arithmetic never ran, so a loose check would
 *  pass while proving nothing. A 400 means the payload was rejected. */
function checkStatus(name: string, r: ProbeResponse): void {
  check(
    `RA-${name} status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    r.status === 200,
    slice(r),
  );
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-437 §6.4.2 section-method runtime acceptance (ADR-015) against ${BASE_URL}`,
  );

  // ---- D1 — the decreasing profile governed by the last section. ----------
  const d1 = await post(D1_BODY, "D1");
  const d1Result = resultOf(d1);
  const d1Periods = periodsOf(d1Result);
  checkStatus("S1 D1", d1);

  // RA-1 — the corrected headline and the corrected F. `periods.length` is
  // asserted here so RA-2 and RA-5 below cannot index into an absent array and
  // report an `undefined === x` mismatch instead of a loud missing-field.
  check(
    `RA-1a D1 result.requiredCellCapacity === ${EXPECTED_D1_CAPACITY_AH}`,
    d1Result.requiredCellCapacity === EXPECTED_D1_CAPACITY_AH,
    `got ${JSON.stringify(d1Result.requiredCellCapacity)}; ${slice(d1)}`,
  );
  const d1Uncorrected = d1Result.uncorrectedCellSize;
  check(
    `RA-1b D1 result.uncorrectedCellSize within ${UNCORRECTED_TOLERANCE} of ${EXPECTED_D1_UNCORRECTED_AH}`,
    typeof d1Uncorrected === "number" &&
      Math.abs(d1Uncorrected - EXPECTED_D1_UNCORRECTED_AH) <
        UNCORRECTED_TOLERANCE,
    `got ${JSON.stringify(d1Uncorrected)}`,
  );
  check(
    `RA-1c D1 result.worstCasePeriod === ${EXPECTED_D1_WORST_CASE_PERIOD} — (f.iii) the argmax advances past period 1`,
    d1Result.worstCasePeriod === EXPECTED_D1_WORST_CASE_PERIOD,
    `got ${JSON.stringify(d1Result.worstCasePeriod)}`,
  );
  check(
    `RA-1d D1 result.periods.length === ${EXPECTED_D1_PERIOD_COUNT}`,
    d1Periods.length === EXPECTED_D1_PERIOD_COUNT,
    `got ${d1Periods.length}; ${slice(d1)}`,
  );

  // RA-2 — (f.ii) fixed IN PRODUCTION. The signed negative term survives
  // serialisation to the edge; a unit test cannot show that. The `loadChange`
  // leg is RA-2's PRECONDITION, kept from the census's C1/C2 discipline: it
  // proves the step really IS a decrease, so a trivially-zero or absent
  // contribution cannot pass RA-2 by accident.
  const d1Second = d1Periods[1];
  check(
    "RA-2a D1 result.periods[1].loadChange < 0 (precondition: the step really is a decrease)",
    typeof d1Second?.loadChange === "number" && d1Second.loadChange < 0,
    `got ${JSON.stringify(d1Second?.loadChange)}`,
  );
  check(
    "RA-2b D1 result.periods[1].cellSizeContribution < 0 — (f.ii) the negative term is carried, not discarded",
    typeof d1Second?.cellSizeContribution === "number" &&
      d1Second.cellSizeContribution < 0,
    `got ${JSON.stringify(d1Second?.cellSizeContribution)}`,
  );

  // RA-5 — the narrative and Kt-provenance surface on the same D1 response.
  // ORDERING IS DELIBERATELY NOT ASSERTED HERE. SPEC §3.5 and EBATT-424 A7
  // rule the `complianceNotes` STRING LITERALS non-operative and the arity and
  // ordering operative; ordering is not checkable from the wire without
  // pinning those literals. Ordering is pinned by the whole-array `toEqual` at
  // `src/__tests__/calculations/ieee485-characterization.test.ts:137-141` and
  // is deliberately not re-pinned here. Asserting "arity and ordering" in a
  // leg that only counts entries would be exactly the claim/effect mismatch
  // this spec exists to retire.
  const notes = d1Result.complianceNotes;
  check(
    `RA-5a D1 result.complianceNotes is an array of ${EXPECTED_COMPLIANCE_NOTE_COUNT} non-empty strings (ordering pinned by the unit characterization, not here)`,
    Array.isArray(notes) &&
      notes.length === EXPECTED_COMPLIANCE_NOTE_COUNT &&
      notes.every((n) => typeof n === "string" && n.trim().length > 0),
    `got ${JSON.stringify(notes)}`,
  );
  // `worstCaseKtPeriod` is the period of the LARGEST TERM inside S*, not
  // period S* itself (ADR-015 D3) — for D1 they differ (1 vs 2), which is why
  // the range is `1..worstCasePeriod` and not an equality.
  const ktPeriod = d1Result.worstCaseKtPeriod;
  const d1WorstCase = d1Result.worstCasePeriod;
  check(
    "RA-5b D1 result.worstCaseKtPeriod is an integer in 1..worstCasePeriod",
    typeof ktPeriod === "number" &&
      Number.isInteger(ktPeriod) &&
      typeof d1WorstCase === "number" &&
      ktPeriod >= 1 &&
      ktPeriod <= d1WorstCase,
    `got worstCaseKtPeriod ${JSON.stringify(ktPeriod)} against worstCasePeriod ${JSON.stringify(d1WorstCase)}`,
  );

  // ---- D3 — the governing section is NOT the last. -----------------------
  const d3 = await post(D3_BODY, "D3");
  const d3Result = resultOf(d3);
  const d3Periods = periodsOf(d3Result);
  checkStatus("S3 D3", d3);

  // RA-3. `periods.length` first, as the precondition for indexing into
  // `periods[1]` below.
  check(
    `RA-3a D3 result.periods.length === ${EXPECTED_D3_PERIOD_COUNT}`,
    d3Periods.length === EXPECTED_D3_PERIOD_COUNT,
    `got ${d3Periods.length}; ${slice(d3)}`,
  );
  check(
    `RA-3b D3 result.requiredCellCapacity === ${EXPECTED_D3_CAPACITY_AH} (was 2300 before the section walk)`,
    d3Result.requiredCellCapacity === EXPECTED_D3_CAPACITY_AH,
    `got ${JSON.stringify(d3Result.requiredCellCapacity)}; ${slice(d3)}`,
  );
  check(
    `RA-3c D3 result.worstCasePeriod === ${EXPECTED_D3_WORST_CASE_PERIOD} — (f.iii) the governing section is NOT the last`,
    d3Result.worstCasePeriod === EXPECTED_D3_WORST_CASE_PERIOD,
    `got ${JSON.stringify(d3Result.worstCasePeriod)}`,
  );
  check(
    "RA-3d D3 result.subHourFloorApplied === true — (f.i) the floor is keyed to the SECTION-scoped t=30, not the 480-minute cycle end",
    d3Result.subHourFloorApplied === true,
    `got ${JSON.stringify(d3Result.subHourFloorApplied)}`,
  );
  check(
    "RA-3e D3 result.periods[1].cumulativeCellSize === 0 (period 2 is outside S*; Sprint 4 renders this as an em dash, never 0.00)",
    d3Periods[1]?.cumulativeCellSize === 0,
    `got ${JSON.stringify(d3Periods[1]?.cumulativeCellSize)}`,
  );

  // ---- C1 — the flat control the fix must not move. ----------------------
  const c1 = await post(C1_BODY, "C1");
  const c1Result = resultOf(c1);
  checkStatus("S4 C1", c1);

  check(
    `RA-4 C1 result.requiredCellCapacity === ${EXPECTED_C1_CAPACITY_AH}, UNCHANGED — the control that proves the fix is scoped`,
    c1Result.requiredCellCapacity === EXPECTED_C1_CAPACITY_AH,
    `got ${JSON.stringify(c1Result.requiredCellCapacity)}; ${slice(c1)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-437 runtime-acceptance legs passed — the corrected " +
      "IEEE Std 485-2020 §6.4.2 section method is live on the edge: " +
      "section-scoped t, signed negative terms, and an argmax over sections.",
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
