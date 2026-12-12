/**
 * EBATT-450 §8.A runtime acceptance (Sprint 6, FINAL) — Sprints 1/3's datasheet
 * rating-factor modules (`kt-datasheet-derive.ts`, `kt-datasheet-resolve.ts`) were
 * UNWIRED when this probe was authored. EBATT-455 (P23c) Sprint 1 wired
 * `engine-ieee485.ts` to `kt-datasheet-resolve`, so "nothing imports them" is no
 * longer true — but no production caller supplies a curve until EBATT-455 Sprint 3,
 * so this probe's own no-`batteryId` legs still exercise only the no-model path and
 * their numbers stay unchanged. This probe proves the deployed calculator's numbers
 * are UNCHANGED on that no-model path against a REAL Workers preview — every
 * literal below already belongs to P27/EBATT-448, not to this item. It graduates
 * into EBATT-455 §8.A's RA-4 no-model non-regression fence once that item's own
 * probe lands (Sprint 6).
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data`. `Kt`/`ktFloorApplied` are read off the SOLE
 * PERIOD, never off `result` (different names there; a wrong-level read is `undefined`
 * and silently fails rather than errors). `power` is KILOWATTS (500 W -> `power: 0.5`);
 * `agingFactor` omitted for the chemistry default. `status === 200` always, never 2xx
 * (anon quota meters this route). Kt uses `near()`/`KT_TOLERANCE`, never `===`.
 *
 * THREE cookie-free POSTs, no retries: each mints its own anon id and spends one of its
 * own free uses, so none can 429 another (`verify-ebatt-448-envelope-band-runtime.ts`).
 *
 * RA-1 (480 min -> 120 Ah, Kt 1.0) is spec §8.A's NAMED STOP SIGNAL. RA-2 (200 min) is
 * load-bearing — the mid band P27 flipped. RA-3 (30 min) asserts the sub-hour floor
 * disclosure by PREFIX only, not the byte-exact `SUB_HOUR_FLOOR_NOTE` (a copy would be a
 * seventh unpinned literal; the floor-notice guard pins four named probes and does not
 * walk `scripts/`). Arity is not asserted — that is EBATT-424's lane.
 *
 * A red leg is NEVER re-baselined — these are P27's numbers asserted unchanged, not this
 * item's; escalate instead.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-datasheet-inertness
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure prints the
 * status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const KT_TOLERANCE = 1e-7;
const FLOOR_NOTE_PREFIX = "Conservative envelope bound applied:";

const LEGS = [
  { id: "RA-1", minutes: 480, capacity: 120, kt: 1.0, floor: false, lastNote: false },
  { id: "RA-2", minutes: 200, capacity: 62, kt: 0.8141413, floor: true, lastNote: false },
  { id: "RA-3", minutes: 30, capacity: 26, kt: 0.2955, floor: true, lastNote: true },
] as const;

/** One continuous DC load, vrla only (all three legs). `power` is KILOWATTS. */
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

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. Retries stay at the default 0. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-450 datasheet inertness POST ${label}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<string, unknown>;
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

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-450 datasheet derivation moves no number on the no-model path (wired by EBATT-455/P23c, unreachable until its Sprint 3), against ${BASE_URL}`,
  );

  for (const leg of LEGS) {
    console.log(`\n--- ${leg.id}: vrla ${leg.minutes} min ---`);
    const r = await post(makeBody(leg.minutes), `${leg.id} vrla ${leg.minutes} min`);
    const result = resultOf(r);
    const period = selectSolePeriod(result, leg.minutes);
    const notes = notesOf(result);

    check(`${leg.id}a status === 200 (not 500, and not 429)`, r.status === 200, slice(r));
    check(`${leg.id}b requiredCellCapacity === ${leg.capacity}`, result.requiredCellCapacity === leg.capacity,
      `got ${JSON.stringify(result.requiredCellCapacity)}; ${slice(r)}`);
    check(`${leg.id}c exactly one period, duration ${leg.minutes}`, period !== null, periodDump(result));
    check(`${leg.id}d that period's Kt ~= ${leg.kt}`, near(ktOf(period), leg.kt),
      `got ${JSON.stringify(ktOf(period))}; ${periodDump(result)}`);
    if (leg.floor) {
      check(`${leg.id}e that period reports ktFloorApplied === true`, period?.ktFloorApplied === true,
        `got ${JSON.stringify(period?.ktFloorApplied)}; ${periodDump(result)}`);
    }
    if (leg.lastNote) {
      const last = notes[notes.length - 1];
      check(`${leg.id}f LAST complianceNotes entry starts with the provisional-floor prefix`,
        typeof last === "string" && last.startsWith(FLOOR_NOTE_PREFIX),
        `notes=${JSON.stringify(notes).slice(0, 600)}`);
    }
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-450 datasheet inertness assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
