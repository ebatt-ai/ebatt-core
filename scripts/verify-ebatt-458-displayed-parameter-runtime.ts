/**
 * EBATT-458 §8.A runtime acceptance (Sprint 6, FINAL) — Sprints 1-5 corrected
 * the copy around `maxDOD`/`peukertN`/margin (now "reference-only") and
 * shipped a static guard. Nothing in the sizing arithmetic changed. Proves,
 * against a REAL Workers preview:
 *   RA-1: production pin (vrla, 480 min, margin 1.15) — capacity 120, no warn.
 *   RA-2: sub-60 floor path (vrla, 30 min, margin 1.15) — Kt~=0.2955,
 *         ktFloorApplied true, capacity 26, floor disclosure present.
 *   RA-3: vrla vs vla, 480 min, margin 1.15 — `effectiveEfficiency` DIFFERS
 *         (0.95/0.93, proves the chemistry switch reached the engine) while
 *         requiredCellCapacity is IDENTICAL.
 *   RA-4: vrla vs vla, 480 min, margin 1.10 — maxDOD checked-not-sized: vrla
 *         warns (achieved 72.5% > rated 70.0%), vla does not, capacity is
 *         IDENTICAL regardless — the runtime truth-check on Sprint 3/4 copy.
 *
 * `result` is TOP-LEVEL, not under `data`. `power` is KILOWATTS (500 W ->
 * `power: 0.5`). Every POST is cookie-free — the route mints a fresh anon id
 * per call (`ANON_CALC_FREE_USES_BY_SCOPE.ieee485 === 3`,
 * `src/lib/quota/anon-calc-quota.ts:43-44`), so 6 POSTs do not 429. Never
 * forward `Set-Cookie` between legs, never add a cookie jar.
 *
 * RA-3/RA-4 MUST run at exactly 480 minutes — the ONLY tabulated duration
 * where `CAPACITY_RATING_FACTORS.vrla[480] === vla[480]` (both 1.0,
 * `tables/kt-factors.ts:12-15`); any other duration fails the equality for
 * reasons unrelated to maxDOD. Do NOT retune — plan §2.2.
 *
 * DEVIATION (plan §3): spec's RA-3 wants a capacity that "differs only by
 * agingFactor and efficiency" — unsatisfiable as written, since vrla/vla
 * share agingFactor 1.25 and `efficiency` is reported as
 * `effectiveEfficiency`, never multiplied into capacity
 * (engine-ieee485.ts:821), so the two capacities are IDENTICAL. RA-3 here is
 * the honest form: sibling of EBATT-457 RA-4 (already asserts this equality)
 * but stronger — it first asserts `effectiveEfficiency` differs so the
 * equality cannot pass vacuously against an engine that ignored
 * `batteryType`.
 *
 * `MAX_DOD_WARNING_PREFIX`/`FLOOR_NOTE_PREFIX` are local literals — a runtime
 * probe must not import the server-only depth-of-discharge module.
 *
 * Known limitation: the corrected sentences (Sprints 2-4) are React/
 * `@react-pdf/renderer` output, not in this JSON — covered by Sprint 5's
 * static guard and Sprint 4's browser leg. This probe is the NUMERIC half
 * only, the half that could move a customer's procurement.
 *
 * Prereqs:
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-displayed-parameter
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_URL_PATH = "/api/v1/calculate/ieee485";
const KT_TOLERANCE = 1e-7;

/** Local literal — source of truth: src/lib/calculations/server/depth-of-discharge.ts:11-12 */
const MAX_DOD_WARNING_PREFIX = "Depth of discharge exceeds the rated maximum";
/** Local literal — source of truth: the SUB_HOUR_FLOOR_NOTE sentence (mirrors 453:38). */
const FLOOR_NOTE_PREFIX = "Conservative envelope bound applied:";

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. Retries stay at the default 0. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${CALC_URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-458 displayed-parameter POST ${label}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** vrla/vla, 500 W (0.5 kW), 48 V, 25°C — varying only battery type + margin + duration. */
function makeBody(
  batteryType: "vrla" | "vla",
  designMargin: number,
  durationMinutes: number,
): unknown {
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
    designMargin,
    systemVoltage: 48,
  };
}

/** `result` is TOP-LEVEL, not nested under `data`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<
    string,
    unknown
  >;
}

function warningsOf(result: Record<string, unknown>): string[] {
  const warnings = result.warnings;
  return Array.isArray(warnings) ? warnings.map((w) => String(w)) : [];
}

function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
}

type Period = { duration?: unknown; Kt?: unknown; ktFloorApplied?: unknown };
function periodsOf(result: Record<string, unknown>): Period[] {
  return Array.isArray(result.periods) ? (result.periods as Period[]) : [];
}

/** Resolve the governing period EXPLICITLY rather than indexing `[0]`. */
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
function notesDump(notes: string[]): string {
  return `notes=${JSON.stringify(notes).slice(0, 600)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-458 displayed-parameter → engine-read guard: the copy corrections moved no number, and maxDOD is checked-not-sized, against ${BASE_URL}`,
  );

  // ---- RA-1: the pinned production case (margin 1.15) still holds ----
  console.log("\n--- RA-1: vrla, 480 min, margin 1.15 — the production pin did not move ---");
  const ra1 = await post(makeBody("vrla", 1.15, 480), "RA-1 vrla 480 min margin 1.15");
  const ra1Result = resultOf(ra1);
  const ra1Warnings = warningsOf(ra1Result);
  check("RA-1a status === 200", ra1.status === 200, slice(ra1));
  check(
    "RA-1b requiredCellCapacity === 120 (69.4% achieved vs 70.0% rated)",
    ra1Result.requiredCellCapacity === 120,
    `got ${JSON.stringify(ra1Result.requiredCellCapacity)}; ${slice(ra1)}`,
  );
  check(
    "RA-1c no warning starts with MAX_DOD_WARNING_PREFIX",
    !ra1Warnings.some((w) => w.startsWith(MAX_DOD_WARNING_PREFIX)),
    `warnings=${JSON.stringify(ra1Warnings)}; ${slice(ra1)}`,
  );

  // ---- RA-2: the sub-60 floor path (30 min) is untouched ----
  console.log("\n--- RA-2: vrla, 30 min, margin 1.15 — the sub-60 floor path is untouched ---");
  const ra2 = await post(makeBody("vrla", 1.15, 30), "RA-2 vrla 30 min margin 1.15");
  const ra2Result = resultOf(ra2);
  const ra2Period = selectSolePeriod(ra2Result, 30);
  const ra2Notes = notesOf(ra2Result);
  check("RA-2a status === 200", ra2.status === 200, slice(ra2));
  check(
    "RA-2b requiredCellCapacity === 26",
    ra2Result.requiredCellCapacity === 26,
    `got ${JSON.stringify(ra2Result.requiredCellCapacity)}; ${slice(ra2)}`,
  );
  check("RA-2c exactly one period, duration 30", ra2Period !== null, periodDump(ra2Result));
  check(
    "RA-2d that period's Kt ~= 0.2955",
    near(ktOf(ra2Period), 0.2955),
    `got ${JSON.stringify(ktOf(ra2Period))}; ${periodDump(ra2Result)}`,
  );
  check(
    "RA-2e that period reports ktFloorApplied === true",
    ra2Period?.ktFloorApplied === true,
    `got ${JSON.stringify(ra2Period?.ktFloorApplied)}; ${periodDump(ra2Result)}`,
  );
  check(
    "RA-2f complianceNotes still contains the provisional-floor disclosure",
    ra2Notes.some((n) => n.startsWith(FLOOR_NOTE_PREFIX)),
    notesDump(ra2Notes),
  );

  // ---- RA-3: vrla vs vla, 480 min, margin 1.15 — capacity identical, ----
  // ---- effectiveEfficiency differs (non-vacuity discriminator, plan §3) ----
  // MUST run at 480 min — see file header and plan §2.2. Do not retune.
  console.log(
    "\n--- RA-3: vrla vs vla, 480 min, margin 1.15 — a displayed parameter cannot be moving the number ---",
  );
  const ra3Vrla = await post(makeBody("vrla", 1.15, 480), "RA-3 vrla 480 min margin 1.15");
  const ra3Vla = await post(makeBody("vla", 1.15, 480), "RA-3 vla 480 min margin 1.15");
  const ra3VrlaResult = resultOf(ra3Vrla);
  const ra3VlaResult = resultOf(ra3Vla);
  const ra3VrlaCapacity = ra3VrlaResult.requiredCellCapacity;
  const ra3VlaCapacity = ra3VlaResult.requiredCellCapacity;
  const ra3VrlaFinite = typeof ra3VrlaCapacity === "number" && Number.isFinite(ra3VrlaCapacity) && ra3VrlaCapacity > 0;
  const ra3VlaFinite = typeof ra3VlaCapacity === "number" && Number.isFinite(ra3VlaCapacity) && ra3VlaCapacity > 0;
  const ra3VrlaEff = ra3VrlaResult.effectiveEfficiency;
  const ra3VlaEff = ra3VlaResult.effectiveEfficiency;
  check("RA-3a status === 200 (vrla)", ra3Vrla.status === 200, slice(ra3Vrla));
  check("RA-3b status === 200 (vla)", ra3Vla.status === 200, slice(ra3Vla));
  check(
    "RA-3c effectiveEfficiency DIFFERS across chemistries (0.95 vs 0.93 — non-vacuity discriminator, plan §3)",
    typeof ra3VrlaEff === "number" &&
      typeof ra3VlaEff === "number" &&
      ra3VrlaEff !== ra3VlaEff,
    `vrla=${JSON.stringify(ra3VrlaEff)} vla=${JSON.stringify(ra3VlaEff)}`,
  );
  check(
    "RA-3d vrla requiredCellCapacity is a finite number > 0",
    ra3VrlaFinite,
    `got ${JSON.stringify(ra3VrlaCapacity)}; ${slice(ra3Vrla)}`,
  );
  check(
    "RA-3e vla requiredCellCapacity is a finite number > 0",
    ra3VlaFinite,
    `got ${JSON.stringify(ra3VlaCapacity)}; ${slice(ra3Vla)}`,
  );
  check(
    "RA-3f vrla and vla requiredCellCapacity are IDENTICAL (maxDOD/peukertN not wired into sizing)",
    ra3VrlaFinite && ra3VlaFinite && ra3VrlaCapacity === ra3VlaCapacity,
    `vrla=${JSON.stringify(ra3VrlaCapacity)} vla=${JSON.stringify(ra3VlaCapacity)}`,
  );

  // ---- RA-4: vrla vs vla, 480 min, margin 1.10 — maxDOD moves a warning, ----
  // ---- never the number (the runtime truth-check on Sprint 3/4's copy) ----
  // MUST run at 480 min — see file header and plan §2.2. Do not retune.
  console.log(
    "\n--- RA-4: vrla vs vla, 480 min, margin 1.10 — maxDOD is checked-not-sized: it moves a warning, never requiredCellCapacity ---",
  );
  const ra4Vrla = await post(makeBody("vrla", 1.1, 480), "RA-4 vrla 480 min margin 1.10");
  const ra4Vla = await post(makeBody("vla", 1.1, 480), "RA-4 vla 480 min margin 1.10");
  const ra4VrlaResult = resultOf(ra4Vrla);
  const ra4VlaResult = resultOf(ra4Vla);
  const ra4VrlaWarnings = warningsOf(ra4VrlaResult);
  const ra4VlaWarnings = warningsOf(ra4VlaResult);
  const ra4VrlaMatches = ra4VrlaWarnings.filter((w) => w.startsWith(MAX_DOD_WARNING_PREFIX));
  const ra4VrlaCapacity = ra4VrlaResult.requiredCellCapacity;
  const ra4VlaCapacity = ra4VlaResult.requiredCellCapacity;
  const ra4VrlaFinite = typeof ra4VrlaCapacity === "number" && Number.isFinite(ra4VrlaCapacity) && ra4VrlaCapacity > 0;
  const ra4VlaFinite = typeof ra4VlaCapacity === "number" && Number.isFinite(ra4VlaCapacity) && ra4VlaCapacity > 0;
  check("RA-4a status === 200 (vrla)", ra4Vrla.status === 200, slice(ra4Vrla));
  check("RA-4b status === 200 (vla)", ra4Vla.status === 200, slice(ra4Vla));
  check(
    "RA-4c vrla warnings contains exactly one entry starting with MAX_DOD_WARNING_PREFIX",
    ra4VrlaMatches.length === 1,
    `warnings=${JSON.stringify(ra4VrlaWarnings)}; ${slice(ra4Vrla)}`,
  );
  const ra4VrlaWarning = ra4VrlaMatches[0] ?? "";
  const ra4PctMatch = ra4VrlaWarning.match(/achieved ([\d.]+)%, rated ([\d.]+)%/);
  check(
    "RA-4d vrla's warning names a rated percentage that reads 70.0%",
    ra4PctMatch !== null && ra4PctMatch[2] === "70.0",
    `warning=${JSON.stringify(ra4VrlaWarning)}`,
  );
  check(
    "RA-4e vla warnings contains NO entry starting with MAX_DOD_WARNING_PREFIX",
    !ra4VlaWarnings.some((w) => w.startsWith(MAX_DOD_WARNING_PREFIX)),
    `warnings=${JSON.stringify(ra4VlaWarnings)}; ${slice(ra4Vla)}`,
  );
  check(
    "RA-4f vrla requiredCellCapacity is a finite number > 0",
    ra4VrlaFinite,
    `got ${JSON.stringify(ra4VrlaCapacity)}; ${slice(ra4Vrla)}`,
  );
  check(
    "RA-4g vla requiredCellCapacity is a finite number > 0",
    ra4VlaFinite,
    `got ${JSON.stringify(ra4VlaCapacity)}; ${slice(ra4Vla)}`,
  );
  check(
    "RA-4h vrla and vla requiredCellCapacity are IDENTICAL despite the warning divergence (expected 115 each)",
    ra4VrlaFinite && ra4VlaFinite && ra4VrlaCapacity === ra4VlaCapacity,
    `vrla=${JSON.stringify(ra4VrlaCapacity)} vla=${JSON.stringify(ra4VlaCapacity)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-458 displayed-parameter assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it so the failure is a labelled [§8.A] line and a deterministic exit
// 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
