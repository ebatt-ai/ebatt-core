/**
 * EBATT-438 §8.A runtime acceptance (Sprint 6) — out-of-range + DoD gate for ADR-018.
 *
 * ADR-018 is documentation-only. This probe gives it a live-edge leg so its
 * central claims rest on the deployed Worker rather than on a source grep.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every vitest mock and 500'd on the edge.
 *
 * ============================================================================
 * HOW TO READ THE EXPECTATIONS — legs A/B and leg C are NOT the same kind
 * ============================================================================
 *
 * Legs A/B pin CORRECT behaviour: the 480-minute production case still sizes at
 * 120 Ah and still emits the same three-note array. If the edge disagrees, the
 * edge is wrong.
 *
 * Leg C PINNED A DEFECT ON PURPOSE, AND ADR-020 (m) IS WHAT CHANGED IT. A
 * 1,440-minute duty cycle is served the clamped `Kt = 1.0` — the VRLA table
 * ends at 480 min and `interpolateFromTable` (utils-math.ts:40-41) returns the
 * last tabulated value for everything past it. Until EBATT-445 Sprint 3,
 * NOTHING in the response disclosed that the clamp occurred (ADR-018 (k.7)'s
 * silent-by-design finding). ADR-020 ruling (m), option L1, requires the
 * opposite: disclose it. Leg C4 below now pins the DISCLOSURE, not the
 * silence — inverted in the same commit as `engine-ieee485.ts`'s
 * `LONG_END_CLAMP_NOTE` push, per this file's own prior instruction.
 *
 * => Leg C is still a CENSUS PIN, NOT AN ENDORSEMENT: it measures what the live
 *    edge actually returns for this input, it does not argue the input itself
 *    is good practice.
 *
 * LEG C ASSERTS NO CAPACITY LITERAL, DELIBERATELY.
 * scripts/verify-ieee485-longduration-runtime.ts (EBATT-414) already drives a
 * 1,440-minute VRLA cycle and pins `requiredCellCapacity === 1725` — but that
 * body carries `power: 2.4` kW and leg C runs 0.5 kW. No merged suite pins the
 * capacity for THIS load, so a number here would be invented. Leg C asserts the
 * CLAMP instead, which is load-independent: `Kt` is looked up by duration and
 * chemistry only. Do not "restore" a capacity assertion to this leg.
 *
 * Expected values are NOT re-derived here. Every literal is already asserted by
 * a shipped, green suite:
 *   - requiredCellCapacity 120 and the three-note array
 *     — src/__tests__/calculations/ieee485-characterization.test.ts:137-141
 *   - worstCaseKt 1.0, periods[0].Kt 1.0, periods[0].timeToEnd 1440 at 1440 min
 *     — scripts/verify-ieee485-longduration-runtime.ts (EBATT-414 R3/R5/R6)
 * If the edge disagrees with one, that is a FINDING — a merged pin and the
 * deployed Worker have diverged. Do NOT edit the literal to match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:98-107)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * A copied `power: 500` would size the battery 1000x — the same trap
 * scripts/verify-ieee485-baseline-runtime.ts:22-26 warns about.
 *
 * ANON QUOTA: ANON_CALC_FREE_USES_BY_SCOPE.ieee485 is 3 and session-keyed
 * (src/lib/quota/anon-calc-quota.ts:44). This probe sends TWO cookie-free POSTs
 * and neither threads the other's Set-Cookie, so each mints its OWN anon id and
 * spends 1 of that id's own 3 — neither can 429 the other or a sibling step.
 * Retries stay at probeFetch's default of 0: a retry would burn a second free
 * use of the same id and could turn a 200 into a 429, the one status these legs
 * must never see. Do not "fix". Legs A and B share ONE response, per the spec's
 * normative §8.A table, so both groups read one consistent calculation.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * /api/v1/calculate/ieee485 is authenticateRequestAllowAnon, so a cookie-free
 * POST is served and metered rather than 401'd.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, after the EBATT-434 step — which
 * already sits after the preview start and the local D1 migration, this probe's
 * two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-438-out-of-range-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_PATH = "/api/v1/calculate/ieee485";

/** The pinned production case in wire form — 500 W / 8 h / 48 V VRLA.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  never reads it, and it is kept only for fidelity with the pinned fixture.
 *  Literal per the probe convention — no src/ imports. */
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
      description: "EBATT-438 out-of-range probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The same system held 24 hours — 960 minutes past the end of the VRLA Kt
 *  table. Spread rather than retyped so the ONLY difference from BASE_BODY
 *  stays the duration. */
const LONG_BODY = {
  ...BASE_BODY,
  loads: [{ ...BASE_BODY.loads[0], endTime: 1440, duration: 1440 }],
} as const;

const EXPECTED_CAPACITY_AH = 120;
const EXPECTED_CLAMPED_KT = 1.0;
const EXPECTED_LONG_TIME_TO_END = 1440;

/** The exact-array pin from ieee485-characterization.test.ts:137-141, used by
 *  BOTH leg B and leg C — that shared use IS leg C's argument.
 *
 *  Why the array is identical at 1,440 min: engine-ieee485.ts:253-301 pushes
 *  the three notes unconditionally and guards only two more — the temperature
 *  note on `temperature !== 25`, and SUB_HOUR_FLOOR_NOTE on
 *  `subHourFloorApplied` (boundary SUB_HOUR_BOUNDARY_MINUTES = 60, strict `<`).
 *  At 1,440 min / 25 °C / VRLA / margin 1.15 both are false, and `batteryType`
 *  and `designMargin` are unchanged from leg A. So C4 is a whole-array equality
 *  that inherently proves the absence of a disclosure note, rather than a regex
 *  hunt for words that are not there — and it cannot go vacuous. */
const EXPECTED_NOTES: readonly string[] = [
  "Method: IEEE Std 485-2020 §6 duty-cycle method.",
  // EBATT-782: no period took a bound, so the Kt note names the generic table.
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).",
  "Design margin of 15% applied per §6.3.3.",
];

/**
 * EBATT-445 Sprint 3 — literal per this probe's own convention (no `src/`
 * imports; `kt-long-end-clamp.ts` carries `import "server-only"`, which throws
 * outside a react-server condition). This copy IS pinned byte-for-byte against
 * the shipped constant by `src/__tests__/scripts/ieee485-long-end-notice-surface-guard.test.ts`
 * (EBATT-700 / #850), which assembles the concatenation below and compares it
 * to `LONG_END_CLAMP_NOTE`. The 445 probe's `toContain(JSON.stringify(…))` form
 * cannot be reused here because this copy is not a single-line literal, so any
 * edit to LONG_END_CLAMP_NOTE must still be mirrored here by hand — the pin
 * fails in `unit-tests` until it is.
 */
const LONG_END_CLAMP_NOTE_LITERAL =
  "Capacity rating factor held at the table's last measured point: this " +
  "battery was sized on a governing section containing at least one duty " +
  "cycle period that runs more than 480 minutes to the end of that section " +
  "(the t-to-section-end column of the duty cycle table, not the end of your " +
  "duty cycle). The capacity rating factor table ends at 480 minutes, the " +
  "8-hour rating basis, and the factor is HELD at that last measured value " +
  "rather than extrapolated beyond it. The capacity rating factor is a " +
  "divisor, so holding it OVERSTATES the required capacity for those periods " +
  "rather than understating it. Extending the table past its last measured " +
  "point is not adjudicated and is deliberately not done here (ADR-020).";

/** Leg C4's expected array: leg B's 3 notes plus the long-end disclosure. */
const EXPECTED_NOTES_C4: readonly string[] = [
  ...EXPECTED_NOTES,
  LONG_END_CLAMP_NOTE_LITERAL,
];

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. See the ANON QUOTA note in the header for why retries
 *  stay at probeFetch's default of 0. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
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

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function notesOf(r: ProbeResult): string[] {
  const notes = resultOf(r).complianceNotes;
  return Array.isArray(notes) ? (notes as string[]) : [];
}

/** Whole-array equality — length AND element-wise, matching the merged pin's
 *  strictness. A `toContain`-style check would pass over an extra or reordered
 *  note, which is exactly what legs B and C exist to catch. */
function notesMatch(
  actual: string[],
  expected: readonly string[] = EXPECTED_NOTES,
): boolean {
  return (
    actual.length === expected.length &&
    expected.every((n, i) => actual[i] === n)
  );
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
    `[§8.A] EBATT-438 / ADR-018 out-of-range + DoD gate against ${BASE_URL}`,
  );

  // ------------------------------------------------------------ LEGS A + B ---
  // One POST, two assertion groups. The documentation-only spec moved nothing:
  // the headline number and the narrative array are both where they were.
  const pinned = await post(BASE_BODY, "§8.A EBATT-438 legs A+B (480 min) POST");
  const pinnedResult = resultOf(pinned);

  // Strict === 200, NOT "2xx" and NOT "< 500". A 429 means the anon quota
  // engaged and the sizing arithmetic never ran, so a loose check would pass
  // while proving nothing about the capacity or the notes.
  check(
    "A1 status === 200 (a 429 means the arithmetic never ran)",
    pinned.status === 200,
    slice(pinned),
  );
  check(
    `A2 result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH} — this docs-only ADR moved no headline number`,
    pinnedResult.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(pinnedResult.requiredCellCapacity)}; ${slice(pinned)}`,
  );
  // DP-43: ADR-018 did not disturb the array ADR-015/016/017 share.
  check(
    `B1 result.complianceNotes equals the ${EXPECTED_NOTES.length}-note array pinned at ieee485-characterization.test.ts:137-141`,
    notesMatch(notesOf(pinned)),
    `got ${JSON.stringify(notesOf(pinned))}`,
  );

  // ---------------------------------------------------------------- LEG C ---
  // The census leg. READ THE INTERPRETATION RULE IN THE HEADER before touching
  // these expectations: they pin a defect on purpose.
  const long = await post(LONG_BODY, "§8.A EBATT-438 leg C (1440 min) POST");
  const longResult = resultOf(long);
  const periods = (longResult.periods ?? []) as {
    timeToEnd?: number;
    Kt?: number;
  }[];
  const p0 = periods[0];

  // Liveness gate. C4 is an ABSENCE check and would pass on a dead endpoint —
  // C1/C2/C3 are the positive facts that make C4 mean something.
  check("C1 status === 200", long.status === 200, slice(long));
  check(
    `C2 result.worstCaseKt === ${EXPECTED_CLAMPED_KT} — surface 2 is live: the VRLA table ends at 480 min and utils-math.ts:40-41 returns the last value for everything past it`,
    longResult.worstCaseKt === EXPECTED_CLAMPED_KT,
    `got ${JSON.stringify(longResult.worstCaseKt)}`,
  );
  // Reaches the clamp through the real duty-cycle path, not just the summary
  // field, so C4's silence is about the calculation that actually ran.
  check(
    `C3 periods[0].timeToEnd === ${EXPECTED_LONG_TIME_TO_END} and periods[0].Kt === ${EXPECTED_CLAMPED_KT}`,
    p0?.timeToEnd === EXPECTED_LONG_TIME_TO_END &&
      p0?.Kt === EXPECTED_CLAMPED_KT,
    `got ${JSON.stringify(p0)} from ${periods.length} period(s)`,
  );
  check(
    `C4 result.complianceNotes equals leg B's ${EXPECTED_NOTES.length} notes plus the long-end clamp disclosure — ADR-020 (m)/EBATT-445 inverted this leg from a silence pin to a disclosure pin`,
    notesMatch(notesOf(long), EXPECTED_NOTES_C4),
    `got ${JSON.stringify(notesOf(long))}`,
  );
  check(
    "C5 result.longEndClampApplied === true",
    longResult.longEndClampApplied === true,
    `got ${JSON.stringify(longResult.longEndClampApplied)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-438 out-of-range assertions passed (legs A/B the unmoved 480-min case; leg C the disclosed long-end clamp).",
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
