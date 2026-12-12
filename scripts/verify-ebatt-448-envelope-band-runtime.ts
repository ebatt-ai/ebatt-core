/**
 * EBATT-448 §8.A runtime acceptance (Sprint 4) — the widened per-class Kt
 * envelope now GOVERNS the whole `[5,480]` band for `vrla` (P27), not just
 * the sub-60-minute leg EBATT-447 proved is a no-op. Sprints 1-3 shipped and
 * deployed the band flip (`8d8f3fd2`), the probe re-baseline (`109b7f8d`), and
 * the `applySubHourFloor` retirement (`e747bc50`). This probe is the first
 * runtime leg the mid band `[60,480)` has ever had against a REAL Workers
 * preview — vitest mocks the Workers runtime, so a route can be green in CI
 * and 500 on the live edge (the Design Studio drawings-500, #304).
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data` — `apiSuccess` (src/lib/api/response.ts)
 * emits `{ success, result, metadata }`.
 *
 * Every leg asserts `status === 200`, never merely 2xx or `< 500`: the route
 * is `authenticateRequestAllowAnon`, metered at `ANON_CALC_FREE_USES` = 3
 * free uses per COOKIE-minted anon id (`anon-calc-quota.ts:44`), so a 429
 * means the arithmetic never ran and the probe is misbuilt, not that the band
 * is wrong.
 *
 * FIVE cookie-free POSTs, no retries, no cookie threading — safe by
 * construction. The quota is keyed on the `ebatt_anon_sid` COOKIE, not on IP
 * (`auth-middleware.ts:217-224` mints a fresh id whenever no cookie is sent;
 * `anon-calc-quota.ts:84-99` upserts on `(anon_id, scope)`), so five
 * independent cookie-free POSTs each mint their own id and spend 1 of their
 * own 3 — none can 429 another. `verify-ebatt-424-provenance-runtime.ts`
 * already ships exactly this pattern green in this same CI job. `probeFetch`
 * (`scripts/lib/probe-fetch.ts:73-108`) is cookie-free by construction and
 * retries stay at its default of 0 — a retry would burn a free use of the
 * same id and could turn a 200 into a 429.
 *
 * FIVE RA LEGS (spec §8.A):
 *   RA-1 (POST, vrla, 200 min) — THE POINT OF THIS SPRINT: the first runtime
 *     leg the `[60,480)` mid band has ever had. capacity 62 Ah (not the
 *     pre-flip 53 Ah), Kt ~= 0.8141413, the period's ktFloorApplied === true,
 *     and the widened-band disclosure present in complianceNotes.
 *   RA-2 (POST, vrla, 480 min) — the production anchor is UNCHANGED: capacity
 *     120 Ah, Kt === 1.0, ktFloorApplied === false, and the disclosure is
 *     ABSENT — the observable consequence of the envelope's strict `<`
 *     against an anchor of exactly 1.0000 (spec §3.4). A miss here means the
 *     band is mis-scoped.
 *   RA-3 (POST, vrla, 30 min) — the sub-60 leg is unchanged: capacity 26 Ah,
 *     Kt ~= 0.2955 (corroborated by EBATT-447's own RA-1).
 *   RA-4 (POST, vrla, 600 min) — the band does not leak past 480: capacity
 *     150 Ah, the period's ktLongEndClampApplied === true, and P22's long-end
 *     disclosure still fires.
 *   RA-5 (POST, vla, 60 min) — THE CHEMISTRY GATE: without this leg a
 *     chemistry-blind wiring passes every other leg. Since EBATT-804, `vla` at
 *     60 min resolves its own OPzS envelope (capacity 44 Ah, Kt ~= 0.3468333)
 *     and is proved NOT to take the VRLA aggregate 0.4879.
 *
 * Expected values are NOT re-derived here. Every literal is already pinned by
 * a shipped, currently-green probe:
 *   RA-1: verify-ebatt-442-class-envelope-runtime.ts:99-100 (62 Ah / Kt 0.8141413)
 *   RA-2: verify-ebatt-447-envelope-subsumption-runtime.ts:97-98 (120 Ah / Kt 1.0);
 *         verify-ebatt-445-long-end-clamp-runtime.ts:174 (unchanged production figure)
 *   RA-3: verify-ebatt-447-envelope-subsumption-runtime.ts:74-75 (26 Ah / Kt 0.2955)
 *   RA-4: verify-ebatt-445-long-end-clamp-runtime.ts:172 (150 Ah)
 *   RA-5: verify-ebatt-447-envelope-subsumption-runtime.ts:117-118 (44 Ah / Kt 0.3468333,
 *         EBATT-804's move from 18 Ah / 0.833)
 * If the edge disagrees with one of them, that is a FINDING — the pins and
 * the deployed Worker have diverged. Do NOT edit an expected literal to match
 * the edge; RA-2 failing (480 min != 120 Ah) is spec §8.A's named stop
 * signal.
 *
 * Kt TOLERANCE: `KT_TOLERANCE = 1e-7`, never `===`, matching
 * verify-ebatt-447-envelope-subsumption-runtime.ts:120. The engine emits
 * `0.8141412866414757` at 200 min, and
 * `|0.8141413 - 0.8141412866414757| ~= 1.34e-8`, comfortably inside `1e-7`.
 *
 * FIELD NAMES — PER-PERIOD, NOT PER-RESULT. `ktFloorApplied`
 * (shared/types.ts:45) and `ktLongEndClampApplied` (shared/types.ts:58) are
 * read off the SOLE PERIOD, never off `result` — the result-level rollups are
 * `subHourFloorApplied` (shared/types.ts:139, a residual misnomer after
 * Sprint 3's `applySubHourFloor` retirement: there is no sub-hour floor any
 * more, the envelope governs to 480) and `longEndClampApplied`
 * (shared/types.ts:151). A wrong-level read is `undefined`, and
 * `undefined === true` is false — this probe reads the period.
 *
 * `power` is KILOWATTS. `convertLoadToDCCurrent` (engine-ieee485.ts) computes
 * `(power * 1000) / systemVoltage`, so a 500 W load is `power: 0.5`.
 *
 * THE `SUB_HOUR_FLOOR_NOTE` BYTE-EXACT COPY. It cannot be imported:
 * `kt-floor-lead-acid.ts` carries `import "server-only"`, whose export
 * condition throws outside a react-server condition, and a plain `tsx`
 * process has no `vi.mock("server-only")` equivalent (documented at
 * verify-ebatt-445-long-end-clamp-runtime.ts:176-185 and
 * verify-ebatt-419-sub-hour-floor-runtime.ts:118-124). This is the FOURTH
 * probe to carry the literal (after the EBATT-419, EBATT-432, and EBATT-445
 * probes) — `ieee485-floor-notice-surface-guard.test.ts` gains a fourth pin
 * in this same sprint so the copy cannot drift silently past `npm test`.
 *
 * `ebatt-269-runtime` IS NOT CURRENTLY A REQUIRED CHECK — the workflow states
 * at `:14` it is "deliberately never a required context", pending future
 * branch-protection enrolment. This probe's step carries no failure
 * suppressor regardless (EBATT-395).
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-envelope-band
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** RA-1 — THE POINT OF THIS SPRINT: the mid band's first-ever runtime leg. */
const EXPECTED_200_CAPACITY = 62;
const EXPECTED_200_KT = 0.8141413;
/** RA-2 — the production anchor, unchanged. */
const EXPECTED_480_CAPACITY = 120;
const EXPECTED_480_KT = 1.0;
/** RA-3 — the sub-60 leg, unchanged. */
const EXPECTED_30_CAPACITY = 26;
const EXPECTED_30_KT = 0.2955;
/** RA-4 — the long-end clamp anchor past 480, unchanged. */
const EXPECTED_600_CAPACITY = 150;
/**
 * RA-5 — the chemistry gate. EBATT-804 Sprint 4 moved this pin when `vla` joined
 * `FLOORED_CHEMISTRIES` and took its own OPzS envelope: 0.3468333/44 (was
 * 0.833/18). The extra check below proves it is NOT the VRLA aggregate 0.4879.
 */
const EXPECTED_VLA_60_CAPACITY = 44;
const EXPECTED_VLA_60_KT = 0.3468333;

/**
 * Kt tolerance, matching verify-ebatt-447-envelope-subsumption-runtime.ts:120
 * — tighter than the 6-dp `toBeCloseTo` the characterization matrix uses, and
 * orders of magnitude below the gap between any two candidate source values
 * this probe could conflate.
 */
const KT_TOLERANCE = 1e-7;

/**
 * Byte-identical to `SUB_HOUR_FLOOR_NOTE`
 * (src/lib/calculations/server/tables/kt-floor-lead-acid.ts:232-247), read
 * directly from that file, not transcribed from any plan or prose. It cannot
 * be imported — see the header's `server-only` note. Pinned byte-for-byte by
 * `ieee485-floor-notice-surface-guard.test.ts`'s fourth guard (this sprint) —
 * keep this literal on ONE line or that pin goes red.
 */
const SUB_HOUR_FLOOR_NOTE_LITERAL =
  "Conservative envelope bound applied: for VRLA duty cycle periods keyed under 480 minutes from the end of the governing section this battery was sized on (the t-to-section-end column of the duty cycle table, not the end of your duty cycle), the capacity rating factor has been capped at a bound read from a conservative envelope over the measured manufacturer catalogue discharge series, which raises or lowers the required capacity depending on the shape of the duty cycle. That bound is at or below the shipped catalogue factor at every point under 480 minutes, and the two agree exactly at 480 minutes, so periods keyed under that anchor are no longer capped at the same values as before. The shipped sub-hour factors are not supported by that catalogue data. This bound is an interim conservative bound ratified by ADR-016 (ruling l.i); it is not a cell-specific manufacturer value.";

/**
 * A discriminating substring of `LONG_END_CLAMP_NOTE`
 * (src/lib/calculations/server/tables/kt-long-end-clamp.ts). Byte-exact pin
 * lives only in the EBATT-445 probe
 * (verify-ebatt-445-long-end-clamp-runtime.ts:186-187) and
 * `ieee485-long-end-notice-surface-guard.test.ts:237` — a second byte-exact
 * copy here would be a second unpinned literal, repeating Finding 1 for a
 * different string. Do not promote this to a literal without adding a
 * matching guard pin.
 */
const LONG_END_DISCLOSURE_SUBSTRING = "held at the table's last measured point";

/**
 * One continuous DC load. `power` is KILOWATTS. `agingFactor` is deliberately
 * OMITTED so the engine applies its chemistry default (1.25); margin is
 * expressed as `designMargin`. `batteryType` is parameterised so RA-5 can
 * send `"vla"`. Mirrors
 * verify-ebatt-447-envelope-subsumption-runtime.ts:128-149.
 */
function makeBody(durationMinutes: number, batteryType: string) {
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
    batteryType,
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. Retries stay at the default 0 — see the header's ANON QUOTA note. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-448 envelope band POST ${label}` },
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
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<
    string,
    unknown
  >;
}

/** `complianceNotes` as a string array, or [] when the field is absent/malformed. */
function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
}

type Period = {
  duration?: unknown;
  Kt?: unknown;
  ktFloorApplied?: unknown;
  ktLongEndClampApplied?: unknown;
};

function periodsOf(result: Record<string, unknown>): Period[] {
  return Array.isArray(result.periods) ? (result.periods as Period[]) : [];
}

/**
 * Resolve the governing period EXPLICITLY rather than indexing `[0]` — a
 * single load spanning `0 -> D` yields exactly one period, and asserting its
 * `duration` is what proves the requested duration is the one that came
 * back. Mirrors verify-ebatt-447-envelope-subsumption-runtime.ts:203-208.
 */
function selectSolePeriod(result: Record<string, unknown>, durationMinutes: number): Period | null {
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

function periodDump(result: Record<string, unknown>): string {
  return `periods=${JSON.stringify(periodsOf(result)).slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-448 envelope band [5,480] governs the mid band for vrla, against ${BASE_URL}`,
  );

  // --- RA-1: vrla, 200 min — THE POINT OF THIS SPRINT: the mid band's first-ever runtime leg. ---
  console.log("\n--- RA-1: vrla 200 min (mid band [60,480) — first runtime leg ever) ---");
  const a = await post(makeBody(200, "vrla"), "RA-1 vrla 200 min");
  const aResult = resultOf(a);
  const aPeriod = selectSolePeriod(aResult, 200);
  const aNotes = notesOf(aResult);

  check("RA-1a status === 200 (not 500, and not 429)", a.status === 200, slice(a));
  check(
    `RA-1b result.requiredCellCapacity === ${EXPECTED_200_CAPACITY} (not the pre-flip 53 Ah)`,
    aResult.requiredCellCapacity === EXPECTED_200_CAPACITY,
    `got ${JSON.stringify(aResult.requiredCellCapacity)}; ${slice(a)}`,
  );
  check("RA-1c exactly one period returned, of duration 200", aPeriod !== null, periodDump(aResult));
  check(
    `RA-1d that period's Kt ~= ${EXPECTED_200_KT} (widened envelope governs the mid band)`,
    near(ktOf(aPeriod), EXPECTED_200_KT),
    `got ${JSON.stringify(ktOf(aPeriod))}; ${periodDump(aResult)}`,
  );
  check(
    "RA-1e that period reports ktFloorApplied === true",
    aPeriod?.ktFloorApplied === true,
    `got ${JSON.stringify(aPeriod?.ktFloorApplied)}; ${periodDump(aResult)}`,
  );
  check(
    "RA-1f the widened-band disclosure is present in complianceNotes (byte-exact)",
    aNotes.includes(SUB_HOUR_FLOOR_NOTE_LITERAL),
    `notes=${JSON.stringify(aNotes).slice(0, 600)}`,
  );

  // --- RA-2: vrla, 480 min — the production anchor is UNCHANGED. ---
  console.log("\n--- RA-2: vrla 480 min (production anchor, unchanged) ---");
  const b = await post(makeBody(480, "vrla"), "RA-2 vrla 480 min");
  const bResult = resultOf(b);
  const bPeriod = selectSolePeriod(bResult, 480);
  const bNotes = notesOf(bResult);

  check("RA-2a status === 200 (not 500, and not 429)", b.status === 200, slice(b));
  check(
    `RA-2b result.requiredCellCapacity === ${EXPECTED_480_CAPACITY} (unchanged — a miss here means the band is MIS-SCOPED)`,
    bResult.requiredCellCapacity === EXPECTED_480_CAPACITY,
    `got ${JSON.stringify(bResult.requiredCellCapacity)}; ${slice(b)}`,
  );
  check("RA-2c exactly one period returned, of duration 480", bPeriod !== null, periodDump(bResult));
  check(
    `RA-2d that period's Kt === ${EXPECTED_480_KT}`,
    near(ktOf(bPeriod), EXPECTED_480_KT),
    `got ${JSON.stringify(ktOf(bPeriod))}; ${periodDump(bResult)}`,
  );
  check(
    "RA-2e that period reports ktFloorApplied === false (strict < against the 1.0000 anchor)",
    bPeriod?.ktFloorApplied === false,
    `got ${JSON.stringify(bPeriod?.ktFloorApplied)}; ${periodDump(bResult)}`,
  );
  check(
    "RA-2f the widened-band disclosure is ABSENT at exactly 480 min",
    !bNotes.includes(SUB_HOUR_FLOOR_NOTE_LITERAL),
    `notes=${JSON.stringify(bNotes).slice(0, 600)}`,
  );

  // --- RA-3: vrla, 30 min — the sub-60 leg, unchanged. ---
  console.log("\n--- RA-3: vrla 30 min (sub-60 leg, unchanged) ---");
  const c = await post(makeBody(30, "vrla"), "RA-3 vrla 30 min");
  const cResult = resultOf(c);
  const cPeriod = selectSolePeriod(cResult, 30);

  check("RA-3a status === 200 (not 500, and not 429)", c.status === 200, slice(c));
  check(
    `RA-3b result.requiredCellCapacity === ${EXPECTED_30_CAPACITY}`,
    cResult.requiredCellCapacity === EXPECTED_30_CAPACITY,
    `got ${JSON.stringify(cResult.requiredCellCapacity)}; ${slice(c)}`,
  );
  check("RA-3c exactly one period returned, of duration 30", cPeriod !== null, periodDump(cResult));
  check(
    `RA-3d that period's Kt ~= ${EXPECTED_30_KT}`,
    near(ktOf(cPeriod), EXPECTED_30_KT),
    `got ${JSON.stringify(ktOf(cPeriod))}; ${periodDump(cResult)}`,
  );

  // --- RA-4: vrla, 600 min — the band does not leak past 480. ---
  console.log("\n--- RA-4: vrla 600 min (long-end clamp still governs past 480) ---");
  const d = await post(makeBody(600, "vrla"), "RA-4 vrla 600 min");
  const dResult = resultOf(d);
  const dPeriod = selectSolePeriod(dResult, 600);
  const dNotes = notesOf(dResult);

  check("RA-4a status === 200 (not 500, and not 429)", d.status === 200, slice(d));
  check(
    `RA-4b result.requiredCellCapacity === ${EXPECTED_600_CAPACITY}`,
    dResult.requiredCellCapacity === EXPECTED_600_CAPACITY,
    `got ${JSON.stringify(dResult.requiredCellCapacity)}; ${slice(d)}`,
  );
  check(
    "RA-4c that period reports ktLongEndClampApplied === true (the band did not leak past 480)",
    dPeriod?.ktLongEndClampApplied === true,
    `got ${JSON.stringify(dPeriod?.ktLongEndClampApplied)}; ${periodDump(dResult)}`,
  );
  check(
    "RA-4d a note contains the long-end disclosure substring (P22's ADR-020 disclosure)",
    dNotes.some((n) => n.includes(LONG_END_DISCLOSURE_SUBSTRING)),
    `got ${JSON.stringify(dNotes).slice(0, 600)}`,
  );

  // --- RA-5: vla, 60 min — the CHEMISTRY GATE. ---
  console.log(
    "\n--- RA-5: vla 60 min (CHEMISTRY GATE — vla has its own OPzS envelope since EBATT-804) ---",
  );
  const e = await post(makeBody(60, "vla"), "RA-5 vla 60 min");
  const eResult = resultOf(e);
  const ePeriod = selectSolePeriod(eResult, 60);

  check("RA-5a status === 200 (not 500, and not 429)", e.status === 200, slice(e));
  check(
    `RA-5b result.requiredCellCapacity === ${EXPECTED_VLA_60_CAPACITY} (vla's own OPzS envelope since EBATT-804)`,
    eResult.requiredCellCapacity === EXPECTED_VLA_60_CAPACITY,
    `got ${JSON.stringify(eResult.requiredCellCapacity)}; ${slice(e)}`,
  );
  check("RA-5c exactly one period returned, of duration 60", ePeriod !== null, periodDump(eResult));
  check(
    `RA-5d that period's Kt ~= ${EXPECTED_VLA_60_KT} (without this leg a chemistry-blind wiring passes every other leg)`,
    near(ktOf(ePeriod), EXPECTED_VLA_60_KT),
    `got ${JSON.stringify(ktOf(ePeriod))}; ${periodDump(eResult)}`,
  );
  check(
    "RA-5e that period's Kt is NOT the VRLA aggregate 0.4879 (EBATT-804: vla is on its own curve)",
    Math.abs((ktOf(ePeriod) ?? Number.NaN) - 0.4879) > 1e-6,
    `got ${JSON.stringify(ktOf(ePeriod))}; ${periodDump(eResult)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-448 envelope band [5,480] assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
