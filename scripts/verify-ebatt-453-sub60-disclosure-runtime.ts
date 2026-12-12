/**
 * EBATT-453 §8.A runtime acceptance — the sub-60 disclosure correction (Sprint 1) reworded
 * `SUB_HOUR_FLOOR_NOTE` so it no longer claims the sub-60 bound equals the retired interim
 * floor table. This probe proves the DEPLOYED note text and every number are what §4.1
 * describes, against a REAL Workers preview — RA-1/RA-2/RA-3's literals belong to `P27`/
 * `EBATT-448`, not to this item.
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data`. `Kt`/`ktFloorApplied` are read off the SOLE
 * PERIOD, never off `result`. `power` is KILOWATTS (500 W -> `power: 0.5`). `status === 200`
 * always, never 2xx. Kt uses `near()`/`KT_TOLERANCE`, never `===`.
 *
 * THREE cookie-free POSTs, no retries — each mints its own anon id. RA-4 asserts against
 * RA-3's response; it is not a fourth request.
 *
 * The disclosure is asserted by SUBSTRING, never byte-exact — a full-text copy would be a
 * fifth carrier requiring a fifth pin in the already-shipped surface guard (Sprint 1).
 *
 * A red leg is NEVER re-baselined — these are P27's numbers asserted unchanged, or the
 * corrected wording asserted present; escalate instead.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-453-sub60-disclosure-runtime.ts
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
const CORRECTED_CLAUSE = "at or below the shipped catalogue factor";
const RETIRED_CLAUSE = "unchanged from the interim floor table";

const LEGS = [
  { id: "RA-1", minutes: 480, capacity: 120, kt: 1.0, floor: false },
  { id: "RA-2", minutes: 200, capacity: 62, kt: 0.8141413, floor: true },
  { id: "RA-3", minutes: 30, capacity: 26, kt: 0.2955, floor: true },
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
    { label: `§8.A EBATT-453 sub60 disclosure POST ${label}` },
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
function notesDump(notes: string[]): string {
  return `notes=${JSON.stringify(notes).slice(0, 600)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-453 sub-60 disclosure correction — deployed note text and numbers, against ${BASE_URL}`,
  );

  let ra3Notes: string[] = [];

  for (const leg of LEGS) {
    console.log(`\n--- ${leg.id}: vrla ${leg.minutes} min ---`);
    const r = await post(makeBody(leg.minutes), `${leg.id} vrla ${leg.minutes} min`);
    const result = resultOf(r);
    const period = selectSolePeriod(result, leg.minutes);
    const notes = notesOf(result);
    if (leg.id === "RA-3") ra3Notes = notes;

    check(`${leg.id}a status === 200 (not 500, and not 429)`, r.status === 200, slice(r));
    check(`${leg.id}b requiredCellCapacity === ${leg.capacity}`, result.requiredCellCapacity === leg.capacity,
      `got ${JSON.stringify(result.requiredCellCapacity)}; ${slice(r)}`);
    check(`${leg.id}c exactly one period, duration ${leg.minutes}`, period !== null, periodDump(result));
    check(`${leg.id}d that period's Kt ~= ${leg.kt}`, near(ktOf(period), leg.kt),
      `got ${JSON.stringify(ktOf(period))}; ${periodDump(result)}`);
    check(`${leg.id}e that period reports ktFloorApplied === ${leg.floor}`, period?.ktFloorApplied === leg.floor,
      `got ${JSON.stringify(period?.ktFloorApplied)}; ${periodDump(result)}`);

    if (leg.id === "RA-1") {
      check(`${leg.id}f the sub-60 disclosure is absent from complianceNotes`,
        !notes.some((n) => n.startsWith(FLOOR_NOTE_PREFIX)), notesDump(notes));
    }
    if (leg.id === "RA-3") {
      const last = notes[notes.length - 1];
      check(`${leg.id}f LAST complianceNotes entry starts with the provisional-floor prefix`,
        typeof last === "string" && last.startsWith(FLOOR_NOTE_PREFIX), notesDump(notes));
      check(`${leg.id}g LAST entry states the corrected clause`,
        typeof last === "string" && last.includes(CORRECTED_CLAUSE), notesDump(notes));
      check(`${leg.id}h LAST entry does NOT state the retired clause`,
        typeof last === "string" && !last.includes(RETIRED_CLAUSE), notesDump(notes));
    }
  }

  check("RA-4a complianceNotes.length === 4", ra3Notes.length === 4, notesDump(ra3Notes));
  const ra3Last = ra3Notes[ra3Notes.length - 1];
  check("RA-4b the disclosure is the LAST entry",
    typeof ra3Last === "string" && ra3Last.startsWith(FLOOR_NOTE_PREFIX), notesDump(ra3Notes));

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-453 sub-60 disclosure assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
