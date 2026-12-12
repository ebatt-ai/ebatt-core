/**
 * EBATT-419 §8.A runtime acceptance (Sprint 6) — sub-hour VRLA Kt floor gate.
 *
 * Sprints 3-5 pin the floor under vitest, which MOCKS the Workers runtime.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every mock and 500'd on the live Worker.
 * This probe POSTs two cases anonymously to a REAL Workers preview and asserts
 * that the floor behaves on the live edge exactly as the merged unit pins say:
 *
 *   Leg 1 (30-minute VRLA cycle)  — the floor FIRES: requiredCellCapacity is
 *     raised from the pre-floor 11 Ah to 26 Ah, `subHourFloorApplied` is true,
 *     and the conservative-envelope-bound disclosure is present in
 *     `complianceNotes` (EBATT-484 Sprint 2 retired the word "provisional"
 *     from that note — R13 below now pins its absence).
 *   Leg 2 (480-minute production) — the floor is SILENT: the pinned production
 *     number 120 Ah is untouched, `subHourFloorApplied` is false, and no
 *     disclosure is attached.
 *
 * Expected values are NOT re-derived here. Every literal below is the same
 * literal the shipped, green suites assert:
 *   - ["vrla", 30, 25, 1.15, 0.2955, 26] — floored, was Kt 0.711 → 11 Ah
 *     — src/__tests__/calculations/ieee485-characterization-matrix.test.ts:95
 *   - requiredCellCapacity 120 for the 480-minute production case
 *     — src/__tests__/calculations/ieee485-characterization.test.ts:93
 * If the edge disagrees with one of them, that is a FINDING — the pins and the
 * deployed Worker have diverged, which is exactly what this spec exists to
 * detect. Do NOT edit an expected literal to match the edge.
 *
 * LEG 2 MUST STAY A SINGLE LOAD SPANNING [0, 480]. The floor's condition is per
 * PERIOD, keyed on `timeToEnd = totalDuration - periodStart`
 * (kt-floor-lead-acid.ts:148-153), so an 8-hour duty cycle whose LAST step ends
 * inside the final hour is keyed sub-hour and legitimately DOES emit the note
 * (EBATT-396/#502's end pulse: 176 Ah → 198 Ah). Splitting leg 2 into multiple
 * steps would turn R8/R9 red for a correct reason. Do not "enrich" this body.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * `agingFactor` is deliberately OMITTED from both bodies — the merged fixtures
 * omit the override, so the engine applies the VRLA chemistry default 1.25.
 * Sending it would change leg 1's answer away from the pinned 26.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * The route is authenticateRequestAllowAnon (route.ts:39), so a cookie-free
 * POST is served and metered rather than 401'd.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-334
 * vendor-docs step — which already sits after the preview start, this probe's
 * only ordering constraint.
 *
 * Prereqs:
 *   npm ci
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-floor
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-419-sub-hour-floor-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/**
 * One continuous 500 W DC load held for `durationMinutes`, in wire form.
 * Mirrors `makeLoad` in ieee485-floor-notice-surface-guard.test.ts:83-96 and
 * the matrix fixture. `current` is display-only; the engine recomputes it from
 * `power`, and it is kept only for fidelity with the merged fixtures.
 * Literal per the probe convention — no src/ imports.
 */
function makeBody(durationMinutes: number, description: string) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 10.416667,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

/** Leg 1 — sub-hour. Matches the matrix row ["vrla", 30, …, 26]. */
const SUB_HOUR_BODY = makeBody(30, "Continuous 30 min load");
/** Leg 2 — production. Matches PRODUCTION_LOAD (characterization.test.ts:45-56). */
const PRODUCTION_BODY = makeBody(480, "Continuous load (full autonomy)");

/** matrix.test.ts:95 — the floored value the edge must return. */
const EXPECTED_SUB_HOUR_CAPACITY_AH = 26;
/** matrix.test.ts:95 trailing comment — the pre-floor Annex A value. R3 asserts
 *  the raise independently of R2, so a regression that reverted the floor to the
 *  uncapped Kt would be named as such rather than as "26 !== 11". */
const PRE_FLOOR_CAPACITY_AH = 11;
/** characterization.test.ts:93 — the production number customers already receive. */
const EXPECTED_PRODUCTION_CAPACITY_AH = 120;

/** EBATT-484 §8.A RA-6. Sourced from verify-ebatt-487-workflow-unit-parity
 *  -runtime.ts:49-50, which pins the same value and tolerance for the identical
 *  request shape (0.5 kW on 48 V). 0.5 × 1000 / 48 = 10.416̄ A. */
const PEAK_CURRENT_A = 10.416666666666666;
const PEAK_TOLERANCE = 1e-9;

/** EBATT-484 §8.A RA-1 — the reworded opening. Kept separate from
 *  EXPECTED_FLOOR_NOTE (below), whose one-line byte-identity is pinned by
 *  ieee485-floor-notice-surface-guard.test.ts and must not be disturbed.
 *  The RETIRED opening is deliberately NOT stored here: reintroducing that
 *  literal anywhere under scripts/ would defeat the repo-wide grep that proves
 *  the old wording is gone. */
const FLOOR_NOTE_OPENING = "Conservative envelope bound applied:";

/**
 * Byte-identical to `SUB_HOUR_FLOOR_NOTE`
 * (search: `export const SUB_HOUR_FLOOR_NOTE` in
 * src/lib/calculations/server/tables/kt-floor-lead-acid.ts). It cannot
 * be imported: that module is `import "server-only"`, whose default export
 * condition throws outside a react-server condition, and a plain tsx process has
 * no `vi.mock("server-only")` equivalent. Drift is pinned instead by
 * `src/__tests__/scripts/ieee485-floor-notice-surface-guard.test.ts`, which
 * compares this file's text against the imported constant — keep this literal on
 * ONE line or that pin goes red.
 */
const EXPECTED_FLOOR_NOTE =
  "Conservative envelope bound applied: for VRLA duty cycle periods keyed under 480 minutes from the end of the governing section this battery was sized on (the t-to-section-end column of the duty cycle table, not the end of your duty cycle), the capacity rating factor has been capped at a bound read from a conservative envelope over the measured manufacturer catalogue discharge series, which raises or lowers the required capacity depending on the shape of the duty cycle. That bound is at or below the shipped catalogue factor at every point under 480 minutes, and the two agree exactly at 480 minutes, so periods keyed under that anchor are no longer capped at the same values as before. The shipped sub-hour factors are not supported by that catalogue data. This bound is an interim conservative bound ratified by ADR-016 (ruling l.i); it is not a cell-specific manufacturer value.";

interface ProbeResult {
  status: number;
  body: unknown;
}

/**
 * One cookie-free POST. Both legs send NO Cookie header and neither threads the
 * other's Set-Cookie, so each mints its OWN anon id and consumes 1 of that id's
 * own 3 free uses (anon-calc-quota.ts) — two fresh ids, one use each. That is
 * why this probe cannot starve the sibling anon-quota step's budget, and why a
 * 429 here would mean the probe is misbuilt rather than the quota being tight.
 */
async function post(body: unknown): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    // Stays at the default retries: 0. This POST consumes anon quota, so a
    // retry would burn a free use of the same id and could turn a 200 into a
    // 429 — the one status R1/R6 must never see. Do not "fix".
    { label: "§8.A EBATT-419 sub-hour floor POST" },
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
 *  `apiSuccess` emits `{ success, result, metadata }` (route.ts:137-144). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

/** `complianceNotes` as a string array, or [] when the field is absent/malformed. */
function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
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
    `[§8.A] EBATT-419 sub-hour VRLA Kt floor against ${BASE_URL}`,
  );

  // ---- Leg 1: 30-minute VRLA cycle — the floor must FIRE. ----
  const subHour = await post(SUB_HOUR_BODY);
  const subHourResult = resultOf(subHour);
  const subHourNotes = notesOf(subHourResult);

  // R1 asserts strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means
  // the anon quota engaged and the sizing arithmetic never ran, so a loose
  // check would pass while proving nothing about the number. A 500 is the
  // drawings-500/#304 class this gate exists to catch.
  check(
    `R1 sub-hour status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    subHour.status === 200,
    slice(subHour),
  );

  // R2 is the load-bearing assertion: the live edge agrees with the Sprint 4
  // pin. 0.5 kW × 1000 / 48 V = 10.416̄ A; (10.416̄ × 30) / 60 / 0.2955 = 17.625
  // Ah; × 1.0 temp × 1.25 aging × 1.15 margin = 25.34 → ceil = 26.
  check(
    `R2 sub-hour result.requiredCellCapacity === ${EXPECTED_SUB_HOUR_CAPACITY_AH}`,
    subHourResult.requiredCellCapacity === EXPECTED_SUB_HOUR_CAPACITY_AH,
    `got ${JSON.stringify(subHourResult.requiredCellCapacity)}; ${slice(subHour)}`,
  );

  // R3 asserts the RAISE independently of R2's exact value, so a revert to the
  // uncapped Annex A Kt 0.711 (→ 11 Ah) is reported as "the floor stopped
  // firing" rather than only as a number mismatch.
  const subHourCapacity = subHourResult.requiredCellCapacity;
  check(
    `R3 sub-hour result.requiredCellCapacity > ${PRE_FLOOR_CAPACITY_AH} (the pre-floor Annex A value)`,
    typeof subHourCapacity === "number" &&
      subHourCapacity > PRE_FLOOR_CAPACITY_AH,
    `got ${JSON.stringify(subHourCapacity)}`,
  );

  check(
    `R4 sub-hour result.subHourFloorApplied === true`,
    subHourResult.subHourFloorApplied === true,
    `got ${JSON.stringify(subHourResult.subHourFloorApplied)}`,
  );

  // R5 is exact string equality against SOME element, not a substring match on
  // the joined array: a truncated or reworded note must fail, and a note that is
  // merely a prefix of the shipped one must not pass.
  check(
    `R5 sub-hour result.complianceNotes contains the floor disclosure verbatim`,
    subHourNotes.includes(EXPECTED_FLOOR_NOTE),
    `notes=${JSON.stringify(subHourNotes).slice(0, 400)}`,
  );

  // ---- Leg 2: 480-minute production cycle — the floor must stay SILENT. ----
  const production = await post(PRODUCTION_BODY);
  const productionResult = resultOf(production);
  const productionNotes = notesOf(productionResult);

  check(
    `R6 production status === 200 (not 500, and not 429)`,
    production.status === 200,
    slice(production),
  );

  // R7: if this returns anything other than 120, the FLOOR IS MIS-SCOPED — it is
  // reaching a cycle it must never touch. That is a Sprint 4 defect surfacing on
  // the live edge, NOT a wrong expectation here. Do not edit this literal and do
  // not patch the floor from this sprint; stop and escalate (spec §8.A closing).
  check(
    `R7 production result.requiredCellCapacity === ${EXPECTED_PRODUCTION_CAPACITY_AH} (a miss here means the floor is MIS-SCOPED, not that the probe is wrong)`,
    productionResult.requiredCellCapacity === EXPECTED_PRODUCTION_CAPACITY_AH,
    `got ${JSON.stringify(productionResult.requiredCellCapacity)}; ${slice(production)}`,
  );

  check(
    `R8 production result.subHourFloorApplied === false`,
    productionResult.subHourFloorApplied === false,
    `got ${JSON.stringify(productionResult.subHourFloorApplied)}`,
  );

  check(
    `R9 production result.complianceNotes omits the floor disclosure`,
    !productionNotes.includes(EXPECTED_FLOOR_NOTE),
    `notes=${JSON.stringify(productionNotes).slice(0, 400)}`,
  );


  // R10 backstops R9. `notesOf` returns [] for an absent OR malformed field, so
  // R9's `!includes(...)` is trivially true on an empty array — an absence
  // assertion passes both when the thing is gone and when the response carrying
  // it is gone. R6/R7/R8 prove `result` is live; none of them proves this KEY is.
  //
  // The gap this closes is the TRANSPORT leg, not the engine. Engine-side arity
  // is already pinned under vitest — ieee485-characterization.test.ts:111
  // (`toEqual` on the 3-element array) and ieee485-floor-notice-surface-guard
  // .test.ts:143 (`toHaveLength(3)`) — and note-building is pure logic that
  // behaves identically under a mock, so those pins genuinely catch an engine
  // arity break. What no mocked engine test exercises is route.ts:116 computing
  // `result` and :139 handing it to apiSuccess: complianceNotes can vanish
  // between a correct engine and the wire with every mocked pin still green.
  //
  // The literal 3 is LIVE-MEASURED against https://ebatt.ai from two independent
  // sessions, NOT read off the mocked pin: the temperature note
  // (engine-ieee485.ts:259) is conditional and unemitted at 25 °C, so 3 not 4.
  check(
    `R10 production result.complianceNotes has exactly 3 entries (R9's absence claim is vacuous on an empty array)`,
    productionNotes.length === 3,
    `got ${productionNotes.length} entries: ${JSON.stringify(productionNotes).slice(0, 400)}`,
  );

  // ---- EBATT-484 Sprint 1 §8.A legs (RA-1, RA-6). ----

  // RA-1 (R11): the reworded opening reaches the live edge. R5 already asserts
  // full-note equality and would also catch a reword, but R11 is the leg that
  // NAMES this spec's user-visible change, so a regression is reported as "the
  // opening reverted" rather than as an opaque whole-note mismatch.
  //
  // Deliberately order-INDEPENDENT: the floor note is pushed at
  // engine-ieee485.ts:614 and three CONDITIONAL notes (:617 datasheet, :622
  // long-end clamp, :642 class degrade) can follow it, so pinning it as the
  // LAST entry would couple this leg to which of those happen not to fire for
  // this fixture and could false-red the required ebatt-269-runtime job.
  // Not vacuous on an absent/malformed field: `notesOf` returns [] there and
  // `some` on [] is false, so this leg FAILS rather than passing emptily.
  check(
    `R11 sub-hour result.complianceNotes carries an entry opening "${FLOOR_NOTE_OPENING}"`,
    subHourNotes.some((n) => n.startsWith(FLOOR_NOTE_OPENING)),
    `notes=${JSON.stringify(subHourNotes).slice(0, 400)}`,
  );

  // RA-6 — "the sizing numbers are unmoved". This is a TEXT-ONLY change, so the
  // arithmetic must be byte-for-byte what it was before EBATT-484.
  //
  // Half of RA-6 is already discharged by pins that predate this spec and are
  // deliberately NOT duplicated here: R2 asserts requiredCellCapacity === 26 on
  // the sub-hour leg and R7 asserts === 120 on the production leg. Those two
  // literals were pinned before this spec touched anything, so their continued
  // passing IS the proof that requiredCellCapacity did not move.
  //
  // What verify-ebatt-419 never asserted is peakCurrent, so R12 adds only that.
  // The value is SOURCED, not invented: verify-ebatt-487-workflow-unit-parity
  // -runtime.ts:49-50 pins the same 10.416666666666666 with a 1e-9 tolerance for
  // the identical request shape (0.5 kW on 48 V — makeBody at :76-97 above), and
  // it matches R2's own derivation at :205 (0.5 × 1000 / 48 = 10.416̄).
  // Tolerance comparison, never `===`: this is a float off the wire.
  const subHourPeak = subHourResult.peakCurrent;
  check(
    `R12 sub-hour result.peakCurrent within ${PEAK_TOLERANCE} of ${PEAK_CURRENT_A} (RA-6: a text-only change must not move the arithmetic)`,
    typeof subHourPeak === "number" &&
      Math.abs(subHourPeak - PEAK_CURRENT_A) < PEAK_TOLERANCE,
    `got ${JSON.stringify(subHourPeak)}; ${slice(subHour)}`,
  );

  // ---- EBATT-484 Sprint 2 §8.A leg (RA-2). ----

  // RA-2 (R13): the customer-visible truthfulness assertion this programme
  // exists to make — after Sprint 2 the floor note names nothing provisional,
  // and still names the ADR that ratified the bound.
  // Not vacuous on an absent/malformed field: `find` returns undefined there
  // and the guard below FAILS rather than passing emptily.
  const floorNote = subHourNotes.find((n) => n.startsWith(FLOOR_NOTE_OPENING));
  check(
    `R13 the "${FLOOR_NOTE_OPENING}" note does not match /provisional/i and contains "ADR-016" (RA-2)`,
    typeof floorNote === "string" &&
      !/provisional/i.test(floorNote) &&
      floorNote.includes("ADR-016"),
    `got ${JSON.stringify(floorNote)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-419 sub-hour VRLA Kt floor assertions passed.",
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
