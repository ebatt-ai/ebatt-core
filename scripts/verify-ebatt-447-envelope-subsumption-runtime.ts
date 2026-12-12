/**
 * EBATT-447 §8.A runtime acceptance (Sprint 3, FINAL) — the per-class envelope's below-60-min
 * subsumption of the EBATT-419 floor is a NO-OP over `(0,60)`. EBATT-448 (P27) has since widened
 * the envelope's GOVERNING band to `[5,480]` for `vrla` — the mid band `(60,480)` now moves (see
 * `verify-ebatt-442-class-envelope-runtime.ts`'s RA-3) — so this probe's claim is scoped to the
 * sub-60 leg of that wider band, not to the whole item. Below 60 minutes, when `cls` resolves
 * through the envelope's "unknown" aggregate branch — every call this probe exercises, since no
 * production caller supplies a class until P23b3 (EBATT-453/P23b2) — it remains exactly the no-op
 * this file proves.
 *
 * EBATT-447 Sprint 1 wired `resolveKtAt` to source the sub-hour VRLA Kt from the EBATT-442/446
 * per-class conservative envelope instead of the EBATT-419 interim floor table. Spec §3.1 proves
 * that below 60 minutes, for the "unknown" aggregate resolution every caller uses today, the
 * monotone-repaired aggregate and the EBATT-419 floor are the SAME function (max |Δ| = 0 over
 * `(0,60)`), so the substitution is a customer-invisible no-op there. A matched class cell
 * (P23b3, not yet wired) bypasses monotone repair and breaks that equivalence.
 * This probe proves that on a REAL Workers preview — not a vitest mock (quality-gates.md, #304) —
 * that nothing customer-visible moved below 60 minutes: the no-op holds at an ordinary grid point (RA-1), at the exact
 * point EBATT-442's own probe uses to discriminate the floor from the envelope's *raw* aggregate
 * (RA-2), the production high-clamp anchor is untouched (RA-3), the long-end clamp's disclosure
 * still fires above 480 minutes (RA-4), and — the chemistry gate, without which a chemistry-blind
 * wiring would pass every other leg — the `vla` anchor resolves its OWN OPzS envelope and is not
 * the VRLA aggregate (RA-5; EBATT-804 moved this pin off the pre-wiring 0.833/18).
 *
 * THIS PROBE'S ENTIRE CLAIM IS "NOTHING MOVED BELOW 60 MINUTES." A RED LEG ON A VALUE IS NEVER
 * RE-BASELINED: it means Sprint 1's wiring exceeded its band or its chemistry gate — a defect in
 * the wiring this file exercises, not a consequence of EBATT-448 widening the band elsewhere.
 * Stop and escalate. `verify-ebatt-442-class-envelope-runtime.ts`'s header states the same rule,
 * amended for the one adjudicated re-baseline EBATT-448 made to ITS mid-band literals. This file's
 * only re-baseline is EBATT-804's VLA pin (RA-5), adjudicated by that item and mirrored in the
 * characterization matrix; every VRLA literal here is unchanged.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data` — `apiSuccess` (src/lib/api/response.ts) emits
 * `{ success, result, metadata }`.
 *
 * Every leg asserts `status === 200`, never merely 2xx or `< 500`: the route is
 * `authenticateRequestAllowAnon`, metered at `ANON_CALC_FREE_USES` = 3 free uses per
 * COOKIE-minted anon id (`anon-calc-quota.ts:44`), so a 429 means the probe is misbuilt.
 *
 * FIVE cookie-free POSTs, no retries, no cookie threading — safe by construction. The quota is
 * keyed on the `ebatt_anon_sid` COOKIE, not on IP (`auth-middleware.ts:217-224` mints a fresh id
 * whenever no cookie is sent; `anon-calc-quota.ts:84-99` upserts on `(anon_id, scope)`), so five
 * independent cookie-free POSTs each mint their own id and spend 1 of their own 3 — none can 429
 * another. `verify-ebatt-424-provenance-runtime.ts:144-170` already ships exactly this pattern
 * (5 cookie-free POSTs in a loop, `:238-240`) green in this same CI job. `probeFetch`
 * (`scripts/lib/probe-fetch.ts:73-108`) is cookie-free by construction and retries stay at its
 * default of 0 — a retry would burn a free use of the same id and could turn a 200 into a 429.
 *
 * RA-2 and RA-4 MATCH A DISCRIMINATING SUBSTRING, NOT THE ~600-CHARACTER LITERAL — DO NOT "FIX"
 * THIS. Neither `SUB_HOUR_FLOOR_NOTE` (`kt-floor-lead-acid.ts`) nor `LONG_END_CLAMP_NOTE`
 * (`kt-long-end-clamp.ts`) can be imported here: both modules `import "server-only"`, whose
 * export condition throws outside a react-server condition, and a plain `tsx` process has no
 * `vi.mock("server-only")` equivalent (documented verbatim at
 * `verify-ebatt-445-long-end-clamp-runtime.ts:176-185` and
 * `verify-ebatt-419-sub-hour-floor-runtime.ts:118-124`). A fourth byte-exact copy here would be a
 * fourth site P27 must reword in lockstep and, unless a fourth guard pin were added too (a 5th
 * file), an UNPINNED copy free to drift silently. The byte-exact pins are vitest guards (run by
 * `npm test`, not by this e2e CI job): `ieee485-floor-notice-surface-guard.test.ts:236` pins
 * SUB_HOUR_FLOOR_NOTE against the 419 probe's own literal, and `:263` pins the same
 * SUB_HOUR_FLOOR_NOTE copy inside the 445 probe; `ieee485-long-end-notice-surface-guard.test.ts:237`
 * separately pins LONG_END_CLAMP_NOTE against the 445 probe. Spec §8.A RA-2 asks only that
 * the disclosure be "still present in `complianceNotes`" — a substring assertion satisfies that
 * literally. RA-2's substring names the envelope as the source (Sprint 2's whole point,
 * byte-exact pin in the 419 probe via the floor guard's `:236`); RA-4's substring names the
 * long-end hold point (byte-exact pin in the 445 probe via the long-end guard's `:237`).
 *
 * Run after `npx wrangler d1 migrations apply DB --local` + `npm run preview:local -- --port 8788`:
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-envelope-subsumption`.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** RA-1 — an ordinary grid point (`ieee485-characterization-matrix.test.ts:108`). */
const EXPECTED_30_CAPACITY = 26;
const EXPECTED_30_KT = 0.2955;
/**
 * RA-2 — 45 min, the exact duration `verify-ebatt-442-class-envelope-runtime.ts` uses to
 * discriminate the EBATT-419 floor (`0.4879`) from the envelope's RAW aggregate fallback
 * (`0.5190`, `442:83-90`). Below 60 minutes, for the "unknown" aggregate resolution this probe
 * exercises, the monotone-repaired aggregate and the floor are the SAME function (spec §3.1), so
 * this Kt must be unchanged at `0.4879` — the value now sourced
 * from the repaired envelope rather than the floor table, not the raw `0.5190` a chemistry- or
 * band-blind wiring would produce.
 */
const EXPECTED_45_KT = 0.4879;
/** RA-2 — arity at 25 °C with the floor-equivalent band applied: method, Kt provenance, design margin, disclosure. */
const EXPECTED_45_NOTE_COUNT = 4;
/**
 * RA-2 — a discriminating substring of `SUB_HOUR_FLOOR_NOTE`
 * (`src/lib/calculations/server/tables/kt-floor-lead-acid.ts`), naming the envelope as the
 * source — Sprint 2's whole point. Byte-exact pin: `verify-ebatt-419-sub-hour-floor-runtime.ts`
 * and `ieee485-floor-notice-surface-guard.test.ts:236`. See the header — do not promote this to
 * a literal without adding a matching guard pin (FB-3).
 */
const SUB_HOUR_DISCLOSURE_SUBSTRING =
  "conservative envelope over the measured manufacturer catalogue discharge series";
/** RA-3 — the production high-clamp anchor (`ieee485-characterization-matrix.test.ts:111`). */
const EXPECTED_480_CAPACITY = 120;
const EXPECTED_480_KT = 1.0;
/**
 * RA-4 — a discriminating substring of `LONG_END_CLAMP_NOTE`
 * (`src/lib/calculations/server/tables/kt-long-end-clamp.ts`). Byte-exact pin:
 * `verify-ebatt-445-long-end-clamp-runtime.ts:186-187` and
 * `ieee485-long-end-notice-surface-guard.test.ts:237`. See the header — do not promote this to a
 * literal without adding a matching guard pin (FB-3).
 */
const LONG_END_DISCLOSURE_SUBSTRING = "held at the table's last measured point";
/**
 * RA-5 — the chemistry gate. EBATT-804 Sprint 4 moved this pin when `vla` joined
 * `FLOORED_CHEMISTRIES`: `vla` now resolves its own OPzS envelope
 * (`ieee485-characterization-matrix.test.ts:114`, 0.3468333/44; it was 0.833/18).
 * The leg still discriminates a chemistry-blind wiring, and the extra check below
 * proves the value is NOT the VRLA aggregate 0.4879.
 */
const EXPECTED_VLA_60_CAPACITY = 44;
const EXPECTED_VLA_60_KT = 0.3468333;

/**
 * Kt tolerance, matching `verify-ebatt-442-class-envelope-runtime.ts:101` — tighter than the
 * 6-dp `toBeCloseTo` the characterization matrix uses, and orders of magnitude below the gap
 * between any two candidate source values this probe could conflate.
 */
const KT_TOLERANCE = 1e-7;

/**
 * One continuous DC load. `power` is KILOWATTS. `agingFactor` is deliberately OMITTED so the
 * engine applies its chemistry default (1.25); margin is expressed as `designMargin`.
 * `batteryType` is parameterised so RA-5 can send `"vla"` — the only shape change from the
 * `verify-ebatt-442-class-envelope-runtime.ts:109-130` helper this is copied from.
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

type ProbeResult = { status: number; body: unknown };

/**
 * One cookie-free POST. Retries stay at the default 0 — see the header's ANON QUOTA note.
 */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-447 envelope subsumption POST ${label}` },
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
 * Resolve the governing period EXPLICITLY rather than indexing `[0]` — see
 * `verify-ebatt-442-class-envelope-runtime.ts:175-195` for why: a single load spanning `0 → D`
 * yields exactly one period, and asserting its `duration` is what proves the requested duration
 * is the one that came back.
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
    `[§8.A] EBATT-447 envelope subsumption below 60 min is a no-op (the sub-60 leg of EBATT-448's [5,480] band), against ${BASE_URL}`,
  );

  // --- RA-1: vrla, 30 min — the no-op at an ordinary grid point. ---
  console.log("\n--- RA-1: vrla 30 min (ordinary grid point) ---");
  const a = await post(makeBody(30, "vrla"), "RA-1 vrla 30 min");
  const aResult = resultOf(a);
  const aPeriod = selectSolePeriod(aResult, 30);

  check("RA-1a status === 200 (not 500, and not 429)", a.status === 200, slice(a));
  check(
    `RA-1b result.requiredCellCapacity === ${EXPECTED_30_CAPACITY}`,
    aResult.requiredCellCapacity === EXPECTED_30_CAPACITY,
    `got ${JSON.stringify(aResult.requiredCellCapacity)}; ${slice(a)}`,
  );
  check("RA-1c exactly one period returned, of duration 30", aPeriod !== null, periodDump(aResult));
  check(
    `RA-1d that period's Kt === ${EXPECTED_30_KT} (the no-op holds at this grid point)`,
    near(ktOf(aPeriod), EXPECTED_30_KT),
    `got ${JSON.stringify(ktOf(aPeriod))}; ${periodDump(aResult)}`,
  );

  // --- RA-2: vrla, 45 min — the repaired point + the disclosure survived Sprint 2's reword. ---
  console.log("\n--- RA-2: vrla 45 min (the repaired point the 442 probe discriminates on) ---");
  const b = await post(makeBody(45, "vrla"), "RA-2 vrla 45 min");
  const bResult = resultOf(b);
  const bPeriod = selectSolePeriod(bResult, 45);
  const bNotes = notesOf(bResult);

  check("RA-2a status === 200 (not 500, and not 429)", b.status === 200, slice(b));
  check(
    `RA-2b that period's Kt === ${EXPECTED_45_KT} (repaired envelope, not the raw 0.5190 fallback)`,
    near(ktOf(bPeriod), EXPECTED_45_KT),
    `got ${JSON.stringify(ktOf(bPeriod))}; ${periodDump(bResult)}`,
  );
  check(
    "RA-2c the 45-min period reports ktFloorApplied === true",
    bPeriod?.ktFloorApplied === true,
    `got ${JSON.stringify(bPeriod?.ktFloorApplied)}; ${periodDump(bResult)}`,
  );
  check(
    `RA-2d result.complianceNotes has exactly ${EXPECTED_45_NOTE_COUNT} entries`,
    bNotes.length === EXPECTED_45_NOTE_COUNT,
    `got ${bNotes.length}: ${JSON.stringify(bNotes).slice(0, 600)}`,
  );
  check(
    "RA-2e a note contains the sub-hour disclosure substring (still present per spec §8.A RA-2 — see header)",
    bNotes.some((n) => n.includes(SUB_HOUR_DISCLOSURE_SUBSTRING)),
    `got ${JSON.stringify(bNotes).slice(0, 600)}`,
  );

  // --- RA-3: vrla, 480 min — the production high-clamp anchor is untouched. ---
  console.log("\n--- RA-3: vrla 480 min (production anchor, untouched) ---");
  const c = await post(makeBody(480, "vrla"), "RA-3 vrla 480 min");
  const cResult = resultOf(c);
  const cPeriod = selectSolePeriod(cResult, 480);

  check("RA-3a status === 200 (not 500, and not 429)", c.status === 200, slice(c));
  check(
    `RA-3b result.requiredCellCapacity === ${EXPECTED_480_CAPACITY}`,
    cResult.requiredCellCapacity === EXPECTED_480_CAPACITY,
    `got ${JSON.stringify(cResult.requiredCellCapacity)}; ${slice(c)}`,
  );
  check("RA-3c exactly one period returned, of duration 480", cPeriod !== null, periodDump(cResult));
  check(
    `RA-3d that period's Kt === ${EXPECTED_480_KT} (the production anchor did not move)`,
    near(ktOf(cPeriod), EXPECTED_480_KT),
    `got ${JSON.stringify(ktOf(cPeriod))}; ${periodDump(cResult)}`,
  );

  // --- RA-4: vrla, 600 min — the long-end clamp disclosure still fires above 480 min. ---
  console.log("\n--- RA-4: vrla 600 min (long-end clamp disclosure, untouched by Sprint 1) ---");
  const d = await post(makeBody(600, "vrla"), "RA-4 vrla 600 min");
  const dResult = resultOf(d);
  const dPeriod = selectSolePeriod(dResult, 600);
  const dNotes = notesOf(dResult);

  check("RA-4a status === 200 (not 500, and not 429)", d.status === 200, slice(d));
  check(
    "RA-4b the 600-min period reports ktLongEndClampApplied === true",
    dPeriod?.ktLongEndClampApplied === true,
    `got ${JSON.stringify(dPeriod?.ktLongEndClampApplied)}; ${periodDump(dResult)}`,
  );
  check(
    "RA-4c a note contains the long-end disclosure substring (P22's ADR-020 disclosure survived — see header)",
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
    `RA-5d that period's Kt === ${EXPECTED_VLA_60_KT} (without this leg a chemistry-blind wiring passes every other leg)`,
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
  console.log("\n[§8.A] all EBATT-447 envelope subsumption (sub-60-min no-op) assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
