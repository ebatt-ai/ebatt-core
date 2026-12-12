/**
 * EBATT-442 §8.A runtime acceptance (Sprint 5) — the per-class Kt envelope, originally EVIDENCE
 * ONLY. EBATT-448 (P27) has since wired it in for `vrla` over `[5,480]`, so RA-3's 200-minute
 * mid band now moves with it (see the RA-3 comments below); RA-1/RA-2/RA-5 remain unmoved by
 * this item and stay the item's evidence-only claim for the bands they cover.
 *
 * EBATT-442 derives a per-class conservative rating-factor envelope and commits it as a script,
 * a pin test and two records. It ships NO `src/lib/` change, and originally moved NO
 * customer-visible number: the production 480-minute case still returns 120 Ah at `Kt` 1.0
 * (RA-1), the sub-hour band still resolves to the EBATT-419 floor VALUE (0.1698) — the envelope
 * has since been wired in there too (EBATT-447/P26), but envelope and floor coincide below 60 min
 * (RA-2) — and the floor's customer-facing disclosure is intact (RA-4).
 * RA-3 (200 min) no longer belongs to that "moved nothing" set — EBATT-448 wires the envelope in
 * for that band, and RA-3's literals were re-baselined for it (see below).
 *
 * A RED LEG IS NOT A PROBE DEFECT AND IS NEVER RE-BASELINED, with ONE ADJUDICATED EXCEPTION:
 * EBATT-448 (P27) widened the per-class envelope's governing band from `[5,60)` to `[5,480]`,
 * which means the envelope this item ships now GOVERNS the 200-minute mid band RA-3 exercises
 * (previously "evidence only" — the envelope existed but nothing consumed it there). RA-3's two
 * literals below were re-baselined exactly once, by EBATT-448, for that adjudicated reason. Any
 * FUTURE red on this file, on these or any other literal, is still never re-baselined — the
 * response is to find the offending change, never to adjust the expected number.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data` — `apiSuccess` (src/lib/api/response.ts) emits
 * `{ success, result, metadata }`, so a probe reading `body.data.*` gets `undefined` and goes
 * green while the claim is live (a real EBATT-424 false green).
 *
 * Every leg asserts `status === 200`, never merely 2xx or `< 500`: the route is
 * `authenticateRequestAllowAnon` metering `ANON_CALC_FREE_USES` = 3 free uses per COOKIE-minted
 * anon id, so a 429 means the probe is misbuilt and must not be read as a pass. EXACTLY FOUR
 * POSTs are issued (RA-1, RA-2, RA-3, RA-5) and NO cookie is threaded between them — each mints
 * its own anon id and spends 1 of its own 3. RA-4 re-reads RA-2's already-parsed response rather
 * than issuing a request of its own. Do not add retries and do not thread cookies: either turns
 * a 200 into a 429.
 *
 * EBATT-446 Sprint 6 adds RA-5 (45 min): the one duration that discriminates the EBATT-419 floor
 * (`0.4879`, governed at the time this leg was written) from the per-class envelope's RAW
 * aggregate fallback (`0.5190`). EBATT-447 (P26) has since wired the envelope in, and this leg is
 * PRESERVED INTACT, not inverted: below 60 minutes the monotone-repaired aggregate and the
 * EBATT-419 floor it replaces are the SAME function (max |Δ| = 0 over `(0,60)`, spec §3.1), so
 * `0.4879` is unchanged — it is now sourced from the repaired envelope rather than the floor
 * table. RA-5d still discriminates: it is the runtime guard that goes red if a successor drops
 * `monotone: true` and the raw, unrepaired aggregate (`0.5190`) leaks through instead.
 *
 * RA-4 MATCHES A SUBSTRING OF THE FLOOR NOTE, NOT THE ~600-CHARACTER LITERAL — DO NOT "FIX" IT.
 * `engine-ieee485.ts:340-342` states the operative rule: arity, ordering, conditionality and
 * assertion strength bind; the note LITERALS do not. Spec §8.A records that P25 will REWORD this
 * note, so a second verbatim copy here would make P25 update two probes for one reword. The
 * byte-exact pin already runs in this same CI job — `verify-ebatt-419-sub-hour-floor-runtime.ts`
 * asserts the literal against a live preview. What is asserted here instead is what this item
 * needs: the arity is still 4, the floor notice is still LAST, and the period reports
 * `ktFloorApplied`.
 *
 * Run after `npx wrangler d1 migrations apply DB --local` + `npm run preview:local -- --port 8788`:
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-class-envelope`.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** RA-1 — the EBATT-407/P01 production pin (`ieee485-characterization-matrix.test.ts:111`). */
const EXPECTED_480_CAPACITY = 120;
/** RA-1 — 480 min hits the high clamp. */
const EXPECTED_480_KT = 1.0;
/**
 * RA-2 — the INTERIM EBATT-419 floor value, `SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla[15]`
 * (`kt-floor-lead-acid.ts:103`, "measured at this duration (n=113)"). EBATT-447/P26 wired the
 * per-class envelope into this band too, so this is no longer evidence that no envelope is
 * consulted — it is a non-regression pin on the VALUE: below 60 min the monotone-repaired
 * aggregate and the EBATT-419 floor it replaces are the same function (max |Δ| = 0 over `(0,60)`,
 * spec §3.1), and at t=15 specifically the RAW and monotone-repaired aggregate curves already
 * coincide (`AGGREGATE_CONSERVATIVE_CURVE[15] = 0.1698` unrepaired), so RA-2 cannot discriminate a
 * repair regression the way RA-5d does at 45 min. It still catches any drift in the resolved value
 * itself, which is the property `capNotLift` and the disclosure guard (RA-4) both depend on.
 *
 * NOTE `vrla[10]` is ALSO `0.1698` (a CONSTRUCTED bound borrowed from 15 min), so the Kt value
 * alone cannot prove the right duration was requested — `selectSolePeriod` asserts the returned
 * period's `duration` for exactly that reason.
 */
const EXPECTED_15_KT = 0.1698;
/**
 * RA-3 — the mid band. Re-baselined by EBATT-448 (P27): the envelope now governs `[5,480]`
 * for `vrla`, so 200 min moved from the shipped table (`ieee485-characterization-matrix.test.ts:110`
 * pre-P27) to the monotone-repaired envelope row (spec §3.1: `0.8141413` at t=200), which
 * `kt-class-envelope-resolve.ts:36` also states directly.
 *
 * Hand-derivation (single 500 W / 48 V / 200 min load, EBATT-448 spec §3.3):
 *   loadChange = 500 / 48 = 10.416667 A
 *   uncorrectedCellSize = loadChange * (200/60) / Kt = 10.416667 * 3.333333 / 0.8141413
 *                       = 34.722222 / 0.8141413 = 42.648890
 *   requiredCellCapacity = ceil(42.648890 * 1.25 aging * 1.15 margin)
 *                        = ceil(53.311113 * 1.15) = ceil(61.307779) = 62
 */
const EXPECTED_200_CAPACITY = 62;
const EXPECTED_200_KT = 0.8141413;
/** RA-4 — arity at 25 °C with the floor applied: method, Kt provenance, design margin, floor. */
const EXPECTED_FLOORED_NOTE_COUNT = 4;
/** RA-4 — a short discriminating opening of `SUB_HOUR_FLOOR_NOTE`; see the header. */
const FLOOR_NOTE_OPENING = "Conservative envelope bound applied";
/**
 * RA-5 — 45 min, the duration EBATT-446 Sprint 6's plan hand-derives as the
 * one that discriminates the EBATT-419 floor from the per-class envelope's
 * RAW aggregate fallback. `SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla[45]`
 * (`kt-floor-lead-acid.ts`) is `0.4879` exactly (an exact grid key, not an
 * interpolation). `requiredCellCapacity` = `ceil((500/48) * 0.75 / 0.4879 *
 * 1.0 * 1.25 * 1.15)` = `ceil(23.0179724...)` = `24`. If the envelope's RAW,
 * unrepaired `AGGREGATE_CONSERVATIVE_CURVE[45]` (`0.5190`) governed instead,
 * Kt and the resulting capacity would both differ — that is this leg's
 * falsifiable claim. EBATT-447 (P26) has since wired the envelope in and
 * this leg is PRESERVED INTACT, not inverted: below 60 minutes the
 * monotone-repaired aggregate equals the floor it replaces (spec §3.1).
 */
const EXPECTED_45_CAPACITY = 24;
const EXPECTED_45_KT = 0.4879;

/**
 * Kt tolerance. `0.9587897` is an interpolated value, so `===` on a float that crossed a JSON
 * round-trip is brittle. `1e-7` is TIGHTER than the 6-dp `toBeCloseTo` the characterization
 * matrix uses at `:139` and is orders of magnitude below any envelope value that could be
 * substituted here (the nearest per-class bound to `0.1698` is `OPzV@15` = `0.1343`), so it
 * cannot mask the move this probe exists to detect.
 */
const KT_TOLERANCE = 1e-7;

/**
 * One continuous DC load. `power` is KILOWATTS — `convertLoadToDCCurrent` computes
 * `(power * 1000) / voltage`, so 500 W is `power: 0.5`, not `500`. `agingFactor` is
 * deliberately OMITTED so the engine applies the VRLA chemistry default (1.25); supplying it
 * changes `requiredCellCapacity` and breaks RA-1.
 */
function makeBody(durationMinutes: number) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 500 / 48,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${durationMinutes} min load`,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

type ProbeResult = { status: number; body: unknown };

/**
 * One cookie-free POST. Retries stay at the default 0: this POST consumes anon quota, so a
 * retry burns a free use of the same id and could turn a 200 into a 429 — the one status the
 * liveness assertions must never see. Do not "fix".
 */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-442 class envelope POST ${label}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data` — see the header's false-green warning. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<string, unknown>;
}

/** `complianceNotes` as a string array, or [] when the field is absent/malformed. */
function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
}

type Period = { duration?: unknown; Kt?: unknown; ktFloorApplied?: unknown };

function periodsOf(result: Record<string, unknown>): Period[] {
  return Array.isArray(result.periods) ? (result.periods as Period[]) : [];
}

/**
 * Resolve the governing period EXPLICITLY rather than indexing `[0]`.
 *
 * A single load spanning `0 → D` yields exactly one period: `buildDutyCyclePeriods` builds its
 * time points from `{0, startTime, endTime}`, which collapses to `[0, D]`, so the loop emits one
 * row of `duration === D` (`engine-ieee485.ts:135-179`). Both facts are asserted rather than
 * assumed — a probe that silently indexes `[0]` of an unexpectedly-shaped array is how a false
 * green is built, and the duration check is what proves the requested duration is the one that
 * came back (see `EXPECTED_15_KT`).
 *
 * Returns `null` when the shape is wrong; the caller reports that as the failure it is.
 */
function selectSolePeriod(
  result: Record<string, unknown>,
  durationMinutes: number,
): Period | null {
  const periods = periodsOf(result);
  if (periods.length !== 1) return null;
  if (periods[0].duration !== durationMinutes) return null;
  return periods[0];
}

function ktOf(period: Period | null): number | null {
  return typeof period?.Kt === "number" ? period.Kt : null;
}

function near(actual: number | null, expected: number): boolean {
  return actual !== null && Math.abs(actual - expected) < KT_TOLERANCE;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** Printed on any period-shape failure so a red leg is diagnosable without a re-run. */
function periodDump(result: Record<string, unknown>): string {
  return `periods=${JSON.stringify(periodsOf(result)).slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-442 per-class Kt envelope (now governing [5,480] for vrla — EBATT-448), against ${BASE_URL}`);

  // --- RA-1: the production case — 500 W / 480 min / 48 V / VRLA / 25 °C / margin 1.15. ---
  console.log("\n--- RA-1: production 480 min (the P01 pin) ---");
  const a = await post(makeBody(480), "RA-1 480 min");
  const aResult = resultOf(a);
  const aPeriod = selectSolePeriod(aResult, 480);

  check(
    "RA-1a status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)",
    a.status === 200,
    slice(a),
  );
  check(
    `RA-1b result.requiredCellCapacity === ${EXPECTED_480_CAPACITY} (an artifact cannot move the P01 pin)`,
    aResult.requiredCellCapacity === EXPECTED_480_CAPACITY,
    `got ${JSON.stringify(aResult.requiredCellCapacity)}; ${slice(a)}`,
  );
  check(
    "RA-1c exactly one period returned, of duration 480 (the selection, asserted not assumed)",
    aPeriod !== null,
    periodDump(aResult),
  );
  check(
    `RA-1d that period's Kt === ${EXPECTED_480_KT} (the 480-min high clamp is unmoved)`,
    near(ktOf(aPeriod), EXPECTED_480_KT),
    `got ${JSON.stringify(ktOf(aPeriod))}; ${periodDump(aResult)}`,
  );

  // --- RA-2: the sub-hour band — the INTERIM EBATT-419 floor must still govern. ---
  console.log("\n--- RA-2: 15 min (the interim floor, NOT a per-class envelope value) ---");
  const b = await post(makeBody(15), "RA-2 15 min");
  const bResult = resultOf(b);
  const bPeriod = selectSolePeriod(bResult, 15);

  check("RA-2a status === 200", b.status === 200, slice(b));
  check(
    "RA-2b exactly one period returned, of duration 15 (vrla[10] is ALSO 0.1698 — the Kt value alone cannot prove the duration)",
    bPeriod !== null,
    periodDump(bResult),
  );
  check(
    `RA-2c that period's Kt === ${EXPECTED_15_KT} — SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla[15], not any per-class envelope bound`,
    near(ktOf(bPeriod), EXPECTED_15_KT),
    `got ${JSON.stringify(ktOf(bPeriod))}; ${periodDump(bResult)}`,
  );

  // --- RA-3: the mid band — moved by EBATT-448 (P27), which wires the envelope in here. ---
  console.log("\n--- RA-3: 200 min (the mid band, now governed by the envelope — EBATT-448) ---");
  const c = await post(makeBody(200), "RA-3 200 min");
  const cResult = resultOf(c);
  const cPeriod = selectSolePeriod(cResult, 200);

  check("RA-3a status === 200", c.status === 200, slice(c));
  check(
    `RA-3b result.requiredCellCapacity === ${EXPECTED_200_CAPACITY}`,
    cResult.requiredCellCapacity === EXPECTED_200_CAPACITY,
    `got ${JSON.stringify(cResult.requiredCellCapacity)}; ${slice(c)}`,
  );
  check(
    "RA-3c exactly one period returned, of duration 200",
    cPeriod !== null,
    periodDump(cResult),
  );
  check(
    `RA-3d that period's Kt === ${EXPECTED_200_KT} (the envelope now governs this band — EBATT-448)`,
    near(ktOf(cPeriod), EXPECTED_200_KT),
    `got ${JSON.stringify(ktOf(cPeriod))}; ${periodDump(cResult)}`,
  );

  // --- RA-4: the floor's customer-facing disclosure, re-read off RA-2's response. ---
  // NO fourth POST: ANON_CALC_FREE_USES is 3 and this probe has already spent 3 anon ids.
  console.log("\n--- RA-4: the floor disclosure on RA-2's response (no fourth POST) ---");
  const bNotes = notesOf(bResult);

  check(
    `RA-4a result.complianceNotes has exactly ${EXPECTED_FLOORED_NOTE_COUNT} entries (25 °C ⇒ no temperature note; floored ⇒ +1)`,
    bNotes.length === EXPECTED_FLOORED_NOTE_COUNT,
    `got ${bNotes.length}: ${JSON.stringify(bNotes).slice(0, 600)}`,
  );
  // Substring, deliberately — see the header. The byte-exact pin lives in
  // verify-ebatt-419-sub-hour-floor-runtime.ts and runs in this same CI job.
  check(
    "RA-4b the LAST note is the sub-hour floor disclosure (ordering binds; the literal does not)",
    bNotes.length > 0 && bNotes[bNotes.length - 1].includes(FLOOR_NOTE_OPENING),
    `got ${JSON.stringify(bNotes[bNotes.length - 1])}`,
  );
  check(
    "RA-4c the 15-min period reports ktFloorApplied === true (the floored branch actually ran)",
    bPeriod?.ktFloorApplied === true,
    `got ${JSON.stringify(bPeriod?.ktFloorApplied)}; ${periodDump(bResult)}`,
  );

  // --- RA-5: 45 min — the leg that discriminates the floor from the envelope's aggregate fallback. ---
  console.log(
    "\n--- RA-5: 45 min (discriminates the EBATT-419 floor from the envelope's raw aggregate) ---",
  );
  const e = await post(makeBody(45), "RA-5 45 min");
  const eResult = resultOf(e);
  const ePeriod = selectSolePeriod(eResult, 45);
  const eNotes = notesOf(eResult);

  check("RA-5a status === 200", e.status === 200, slice(e));
  check(
    `RA-5b result.requiredCellCapacity === ${EXPECTED_45_CAPACITY} (floor-governed; the envelope's aggregate fallback would price this differently)`,
    eResult.requiredCellCapacity === EXPECTED_45_CAPACITY,
    `got ${JSON.stringify(eResult.requiredCellCapacity)}; ${slice(e)}`,
  );
  check(
    "RA-5c exactly one period returned, of duration 45",
    ePeriod !== null,
    periodDump(eResult),
  );
  check(
    `RA-5d that period's Kt === ${EXPECTED_45_KT} — the envelope's monotone-repaired aggregate bound (identical to the EBATT-419 floor it replaces), not the RAW AGGREGATE_CONSERVATIVE_CURVE[45] (0.5190)`,
    near(ktOf(ePeriod), EXPECTED_45_KT),
    `got ${JSON.stringify(ktOf(ePeriod))}; ${periodDump(eResult)}`,
  );
  check(
    `RA-5e result.complianceNotes has exactly ${EXPECTED_FLOORED_NOTE_COUNT} entries (25 °C ⇒ no temperature note; floored ⇒ +1)`,
    eNotes.length === EXPECTED_FLOORED_NOTE_COUNT,
    `got ${eNotes.length}: ${JSON.stringify(eNotes).slice(0, 600)}`,
  );
  check(
    "RA-5f the LAST note is the sub-hour floor disclosure (ordering binds; the literal does not)",
    eNotes.length > 0 && eNotes[eNotes.length - 1].includes(FLOOR_NOTE_OPENING),
    `got ${JSON.stringify(eNotes[eNotes.length - 1])}`,
  );
  check(
    "RA-5g the 45-min period reports ktFloorApplied === true (the bound is now sourced from the envelope, not the applySubHourFloor path — which Sprint 3 retires — the flag name predates EBATT-448 but the assertion is unchanged)",
    ePeriod?.ktFloorApplied === true,
    `got ${JSON.stringify(ePeriod?.ktFloorApplied)}; ${periodDump(eResult)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-442 per-class envelope assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
