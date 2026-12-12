/**
 * EBATT-445 §8.A runtime acceptance (Sprint 5) — long-end Kt clamp disclosure
 * gate (ADR-020 ruling (m), option L1).
 *
 * Sprints 1-4 pin the disclosure under vitest, which MOCKS the Workers
 * runtime. `.claude/rules/quality-gates.md` treats mock-green as not-done:
 * the Design Studio drawings-500 (#304) passed every mock and 500'd on the
 * live Worker. This probe POSTs three cookie-free requests to a REAL Workers
 * preview and proves the disclosure reaches the live HTTP response, not just
 * a vitest mock, for the first time in this program.
 *
 * Five RA legs across three POSTs (spec §8.A):
 *   RA-1 (POST, endTime 600)      — single 0.5 kW load past 480 min: the
 *     clamp governs, both flags are true, requiredCellCapacity is 150.
 *   RA-2 (RA-1's response reused) — complianceNotes carries the long-end
 *     disclosure verbatim as its 4th entry.
 *   RA-3 (POST, endTime 480)      — differs from RA-1 in exactly one input:
 *     the strict D1 boundary. Nothing discloses, requiredCellCapacity stays
 *     the unchanged 120 Ah production figure.
 *   RA-4 (POST, two loads)        — a 600-minute cycle whose GOVERNING
 *     section ends at 30 min: the clamp must NOT fire even though the cycle
 *     runs past 480 min, because the disclosure is section-scoped, not
 *     duty-cycle-scoped (spec §2.7). The sub-hour floor DOES fire on this
 *     fixture instead.
 *   RA-5 (RA-1's response reused) — the live note text itself (not the
 *     in-repo constant) names the boundary and the error direction.
 *
 * Expected values are NOT re-derived here. Every literal is already asserted
 * by a shipped, green suite:
 *   - requiredCellCapacity 150 at 600 min, 120 at 480 min (unchanged)
 *     — src/__tests__/calculations/ieee485-long-end-clamp.test.ts:239-251
 *   - GOVERNING_FIRST_LOADS (9.6 kW/[0,30], 0.48 kW/[30,600]) does not clamp,
 *     non-vacuously proven against S* = 1
 *     — src/__tests__/calculations/ieee485-long-end-clamp.test.ts:209-211,262-280
 *   - LONG_END_CLAMP_NOTE, byte-identical to the shipped constant
 *     — src/lib/calculations/server/tables/kt-long-end-clamp.ts:90-100
 * If the edge disagrees with one of them, that is a FINDING — the pins and
 * the deployed Worker have diverged. Do NOT edit an expected literal to
 * match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:135-143)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * A copied `power: 500` would size the battery 1000x — the same trap
 * scripts/verify-ieee485-baseline-runtime.ts:22-26 warns about.
 *
 * The literal note text cannot be imported: `kt-long-end-clamp.ts` carries
 * `import "server-only"`, which throws outside a react-server condition, and
 * a plain tsx process has no `vi.mock("server-only")` equivalent — the same
 * wall `verify-ebatt-419-sub-hour-floor-runtime.ts:113-124` and
 * `verify-ebatt-438-out-of-range-runtime.ts:144-165` document. This file's
 * copy is reproduced on one line; Sprint 6 pins it byte-for-byte against the
 * shipped constant.
 *
 * ANON QUOTA: each of the three POSTs is cookie-free and threads no other
 * leg's Set-Cookie, so each mints its OWN anon id and spends 1 of that id's
 * own 3 free uses (ANON_CALC_FREE_USES_BY_SCOPE.ieee485, pinned "3" at
 * verify-ieee485-baseline-runtime.ts:104-107) — three legs cannot starve
 * each other or a sibling CI step's quota. Retries stay at probeFetch's
 * default of 0: this POST consumes anon quota, so a retry would burn a free
 * use of the same id and could turn a 200 into a 429.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is
 * present). The route is authenticateRequestAllowAnon, so a cookie-free POST
 * is served and metered rather than 401'd.
 *
 * NOT YET CI-WIRED. Sprint 6 adds the `.github/workflows/e2e-runtime-
 * acceptance.yml` step; until then this probe runs only when invoked
 * manually against a local preview.
 *
 * Prereqs:
 *   npm ci
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-long-end
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-445-long-end-clamp-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each
 * failure prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/**
 * One continuous 0.5 kW DC load held for `durationMinutes`, in wire form.
 * Mirrors `makeBody` in verify-ebatt-419-sub-hour-floor-runtime.ts:76-97.
 * `current` is display-only; the engine recomputes it from `power`, and it
 * is kept only for fidelity with the merged fixtures. `agingFactor` is
 * deliberately OMITTED so the engine applies the VRLA chemistry default
 * 1.25 — matching `sizeVrla`'s implicit defaults in
 * ieee485-long-end-clamp.test.ts:185-188. Literal per the probe convention
 * — no `src/` imports.
 */
function makeSingleLoadBody(durationMinutes: number, description: string) {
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

/** RA-1/RA-2/RA-5 — 600 min, past the table's last key: the clamp governs. */
const LONG_BODY = makeSingleLoadBody(600, "§8.A EBATT-445 long-end clamp POST");
/** RA-3 — 480 min, the strict D1 boundary: nothing discloses. */
const PRODUCTION_BODY = makeSingleLoadBody(480, "§8.A EBATT-445 production boundary POST");

/**
 * RA-4 — GOVERNING_FIRST_LOADS, reproduced verbatim in wire form from
 * ieee485-long-end-clamp.test.ts:209-211. A 600-minute cycle whose
 * GOVERNING section (the first, 9.6 kW/[0,30]) ends at 30 min, so the
 * long-end clamp must not fire anywhere even though the cycle runs past
 * 480 min — proven non-vacuous by the "mandatory falsification" leg at
 * ieee485-long-end-clamp.test.ts:262-280 (S* = 1, section 2's period-1 term
 * IS clamped outside S*). The sub-hour floor DOES fire on this fixture
 * instead (period 1 keyed at 30 min, under the 60-minute boundary).
 */
const GOVERNING_FIRST_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 9.6,
      current: (9.6 * 1000) / 48,
      startTime: 0,
      endTime: 30,
      duration: 30,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "§8.A EBATT-445 governing-section-scoped POST, term 1",
    },
    {
      id: 2,
      type: "dc",
      power: 0.48,
      current: (0.48 * 1000) / 48,
      startTime: 30,
      endTime: 600,
      duration: 570,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "§8.A EBATT-445 governing-section-scoped POST, term 2",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
};

/** ieee485-long-end-clamp.test.ts:239-251 — the 600-vs-480-min pin. */
const EXPECTED_LONG_CAPACITY_AH = 150;
/** ieee485-characterization.test.ts:108 — the unchanged production pin. */
const EXPECTED_PRODUCTION_CAPACITY_AH = 120;

/**
 * Byte-identical to `LONG_END_CLAMP_NOTE`
 * (src/lib/calculations/server/tables/kt-long-end-clamp.ts:90-100). It
 * cannot be imported: that module is `import "server-only"`, whose default
 * export condition throws outside a react-server condition, and a plain tsx
 * process has no `vi.mock("server-only")` equivalent. Drift is pinned
 * instead by a Sprint 6 guard addition, which compares this file's text
 * against the imported constant — keep this literal on ONE line or that pin
 * goes red.
 */
const LONG_END_CLAMP_NOTE_LITERAL =
  "Capacity rating factor held at the table's last measured point: this battery was sized on a governing section containing at least one duty cycle period that runs more than 480 minutes to the end of that section (the t-to-section-end column of the duty cycle table, not the end of your duty cycle). The capacity rating factor table ends at 480 minutes, the 8-hour rating basis, and the factor is HELD at that last measured value rather than extrapolated beyond it. The capacity rating factor is a divisor, so holding it OVERSTATES the required capacity for those periods rather than understating it. Extending the table past its last measured point is not adjudicated and is deliberately not done here (ADR-020).";

/**
 * Byte-identical to `SUB_HOUR_FLOOR_NOTE`
 * (search: `export const SUB_HOUR_FLOOR_NOTE` in
 * src/lib/calculations/server/tables/kt-floor-lead-acid.ts), copied
 * from verify-ebatt-419-sub-hour-floor-runtime.ts (search: `const
 * EXPECTED_FLOOR_NOTE`) for RA-4's floor-disclosure assertion. Same import
 * wall as the long-end note above.
 */
const SUB_HOUR_FLOOR_NOTE_LITERAL =
  "Conservative envelope bound applied: for VRLA duty cycle periods keyed under 480 minutes from the end of the governing section this battery was sized on (the t-to-section-end column of the duty cycle table, not the end of your duty cycle), the capacity rating factor has been capped at a bound read from a conservative envelope over the measured manufacturer catalogue discharge series, which raises or lowers the required capacity depending on the shape of the duty cycle. That bound is at or below the shipped catalogue factor at every point under 480 minutes, and the two agree exactly at 480 minutes, so periods keyed under that anchor are no longer capped at the same values as before. The shipped sub-hour factors are not supported by that catalogue data. This bound is an interim conservative bound ratified by ADR-016 (ruling l.i); it is not a cell-specific manufacturer value.";

interface ProbeResult {
  status: number;
  body: unknown;
}

/**
 * One cookie-free POST. See the ANON QUOTA note in the header for why
 * retries stay at probeFetch's default of 0.
 */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label },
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

/** `periods` as an array of records, or [] when the field is absent/malformed. */
function periodsOf(result: Record<string, unknown>): Record<string, unknown>[] {
  const periods = result.periods;
  return Array.isArray(periods) ? (periods as Record<string, unknown>[]) : [];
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
    `[§8.A] EBATT-445 long-end Kt clamp disclosure against ${BASE_URL}`,
  );

  // ---- RA-1/RA-2/RA-5: 600-minute single-period cycle — the clamp GOVERNS. ----
  const long = await post(LONG_BODY, "§8.A EBATT-445 RA-1/2/5 (600 min) POST");
  const longResult = resultOf(long);
  const longNotes = notesOf(longResult);
  const longPeriods = periodsOf(longResult);

  // RA-1 asserts strict equality with 200, NOT "2xx" and NOT "< 500". A 429
  // means the anon quota engaged and the sizing arithmetic never ran, so a
  // loose check would pass while proving nothing about the number. A 500 is
  // the drawings-500/#304 class this gate exists to catch.
  check(
    "RA-1 status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)",
    long.status === 200,
    slice(long),
  );
  check(
    `RA-1 result.requiredCellCapacity === ${EXPECTED_LONG_CAPACITY_AH}`,
    longResult.requiredCellCapacity === EXPECTED_LONG_CAPACITY_AH,
    `got ${JSON.stringify(longResult.requiredCellCapacity)}; ${slice(long)}`,
  );
  check(
    "RA-1 result.worstCaseKt === 1.0",
    longResult.worstCaseKt === 1.0,
    `got ${JSON.stringify(longResult.worstCaseKt)}`,
  );
  check(
    "RA-1 result.periods[0].timeToEnd === 600",
    longPeriods[0]?.timeToEnd === 600,
    `got ${JSON.stringify(longPeriods[0])}`,
  );
  check(
    "RA-1 result.periods[0].ktLongEndClampApplied === true",
    longPeriods[0]?.ktLongEndClampApplied === true,
    `got ${JSON.stringify(longPeriods[0])}`,
  );
  check(
    "RA-1 result.longEndClampApplied === true",
    longResult.longEndClampApplied === true,
    `got ${JSON.stringify(longResult.longEndClampApplied)}`,
  );

  // RA-2 reuses RA-1's response. Exact string equality against SOME element,
  // not a substring match on the joined array: a truncated or reworded note
  // must fail, and a note that is merely a prefix of the shipped one must
  // not pass.
  check(
    "RA-2 result.complianceNotes contains the long-end disclosure verbatim",
    longNotes.includes(LONG_END_CLAMP_NOTE_LITERAL),
    `notes=${JSON.stringify(longNotes).slice(0, 400)}`,
  );
  check(
    "RA-2 result.complianceNotes has exactly 4 entries",
    longNotes.length === 4,
    `got ${longNotes.length} entries: ${JSON.stringify(longNotes).slice(0, 400)}`,
  );

  // ---- RA-3: 480-minute single-period cycle — the strict D1 boundary. ----
  const production = await post(PRODUCTION_BODY, "§8.A EBATT-445 RA-3 (480 min) POST");
  const productionResult = resultOf(production);
  const productionNotes = notesOf(productionResult);
  const productionPeriods = periodsOf(productionResult);

  check(
    "RA-3 status === 200 (not 500, and not 429)",
    production.status === 200,
    slice(production),
  );
  // RA-3 is the load-bearing negative assertion: if this returns anything
  // other than 120, the clamp is MIS-SCOPED — reaching a cycle it must never
  // touch, and no shipped number has moved. Do not edit this literal and do
  // not patch the engine from this sprint; stop and escalate (spec §8.A
  // closing, Fallback B).
  check(
    `RA-3 result.requiredCellCapacity === ${EXPECTED_PRODUCTION_CAPACITY_AH} (unchanged — a miss here means the clamp is MIS-SCOPED, not that the probe is wrong)`,
    productionResult.requiredCellCapacity === EXPECTED_PRODUCTION_CAPACITY_AH,
    `got ${JSON.stringify(productionResult.requiredCellCapacity)}; ${slice(production)}`,
  );
  check(
    "RA-3 result.longEndClampApplied === false",
    productionResult.longEndClampApplied === false,
    `got ${JSON.stringify(productionResult.longEndClampApplied)}`,
  );
  check(
    "RA-3 result.periods[0].ktLongEndClampApplied === false",
    productionPeriods[0]?.ktLongEndClampApplied === false,
    `got ${JSON.stringify(productionPeriods[0])}`,
  );
  check(
    "RA-3 result.complianceNotes has exactly 3 entries and omits the long-end note",
    productionNotes.length === 3 &&
      !productionNotes.includes(LONG_END_CLAMP_NOTE_LITERAL),
    `got ${productionNotes.length} entries: ${JSON.stringify(productionNotes).slice(0, 400)}`,
  );

  // ---- RA-4: governing-section-scoped negative leg. ----
  const governingFirst = await post(
    GOVERNING_FIRST_BODY,
    "§8.A EBATT-445 RA-4 (governing-section-scoped) POST",
  );
  const governingFirstResult = resultOf(governingFirst);
  const governingFirstNotes = notesOf(governingFirstResult);
  const governingFirstPeriods = periodsOf(governingFirstResult);

  check(
    "RA-4 status === 200 (not 500, and not 429)",
    governingFirst.status === 200,
    slice(governingFirst),
  );
  // The proof this is non-vacuous — that section 2's term really does clamp
  // outside the governing section — lives in the unit suite
  // (ieee485-long-end-clamp.test.ts:262-280, S* = 1), not re-derived here.
  check(
    "RA-4 result.longEndClampApplied === false (governing section ends at 30 min, well under the clamp)",
    governingFirstResult.longEndClampApplied === false,
    `got ${JSON.stringify(governingFirstResult.longEndClampApplied)}`,
  );
  check(
    "RA-4 every result.periods[i].ktLongEndClampApplied === false",
    governingFirstPeriods.length > 0 &&
      governingFirstPeriods.every((p) => p.ktLongEndClampApplied === false),
    `got ${JSON.stringify(governingFirstPeriods)}`,
  );
  check(
    "RA-4 result.complianceNotes contains the sub-hour floor disclosure",
    governingFirstNotes.includes(SUB_HOUR_FLOOR_NOTE_LITERAL),
    `notes=${JSON.stringify(governingFirstNotes).slice(0, 400)}`,
  );

  // ---- RA-5: RA-1's response, read from the string that crossed the wire. ----
  check(
    'RA-5 the live long-end note text contains "480 minutes" and "OVERSTATES"',
    (() => {
      const note = longNotes.find((n) => n === LONG_END_CLAMP_NOTE_LITERAL);
      return (
        note !== undefined &&
        note.includes("480 minutes") &&
        note.includes("OVERSTATES")
      );
    })(),
    `notes=${JSON.stringify(longNotes).slice(0, 400)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-445 long-end Kt clamp disclosure assertions passed.",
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
