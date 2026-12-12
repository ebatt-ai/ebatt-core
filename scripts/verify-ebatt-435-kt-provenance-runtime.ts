/**
 * EBATT-435 §8.A runtime acceptance (Sprint 6) — ADR-016 Kt-provenance basis gate.
 *
 * ADR-016 is DOCUMENTATION ONLY: it rules on where the IEEE 485 capacity rating factors come from and
 * what may be claimed about them, prescribing no literal and changing no arithmetic. This probe proves
 * on a REAL Workers preview — not a vitest mock (quality-gates.md, #304) — that the item moved NO
 * customer-visible number (RA-1) and NO claim string (RA-2/RA-3). A red RA-1 is not a probe defect and
 * is never re-baselined: it means a ruling was implemented rather than recorded (spec §8.A: revert).
 *
 * `result` IS TOP-LEVEL, NOT UNDER `data` — `apiSuccess` (src/lib/api/response.ts) emits
 * `{ success, result, metadata }`, so a probe reading `body.data.*` gets `undefined`, finds no
 * forbidden string and goes green while the claim is live (a real EBATT-424 false green). RA-3 is an
 * absence check and absence passes on a dead endpoint, so RA-1/RA-2 assert positive facts first, and
 * every leg asserts `status === 200`, not 2xx: the route is `authenticateRequestAllowAnon` metering 3
 * free uses per COOKIE-minted anon id, so a 429 means the probe is misbuilt (each cookie-free leg
 * mints its own id and spends 1 of its own 3).
 *
 * RA-2 asserts PREFIX + SUFFIX, never the whole note — ADR-017's cross-ADR contract (quoted in ADR-016
 * Sprint 5) makes the note STRING LITERALS non-operative while arity, ordering and the whole-array
 * `toEqual` at `ieee485-characterization.test.ts:122-126` are operative. The prefix is IMPORTED from
 * `constants-public.ts`, the module the engine emits from: zero imports, no `server-only`, loads under
 * `tsx`.
 *
 * RA-4 IS A SUBSTRING, NOT `=== SUB_HOUR_FLOOR_NOTE` — DO NOT "FIX" IT. `kt-floor-lead-acid.ts:53` is
 * `import "server-only"`, so that constant is not importable under `tsx` and no client-safe re-export
 * exists; and the byte-exact pin it reaches for ALREADY RUNS in this same CI job —
 * `verify-ebatt-419-sub-hour-floor-runtime.ts` asserts the literal verbatim against a live preview,
 * kept from drifting by `ieee485-floor-notice-surface-guard.test.ts`. A retype here would be a second
 * unpinned copy for zero new live coverage; RA-4's purpose — proving RA-2's arity check discriminates
 * rather than always passing — is served by the 3 → 4 transition.
 *
 * Run after `npx wrangler d1 migrations apply DB --local` + `npm run preview:local -- --port 8788`:
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-kt-basis`.
 */

import { probeFetch } from "./lib/probe-fetch";
import { IEEE485_KT_PROVENANCE_PREFIX } from "../src/lib/calculations/shared/constants-public";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** RA-1 — the EBATT-407/P01 characterization pin. Documentation cannot move this. */
const EXPECTED_CELL_CAPACITY = 120;
/** RA-2 — the engine appends ` (${batterySpec.name}).`; `vrla` → `VRLA`. */
const VRLA_SUFFIX = " (VRLA).";
/** RA-3 — ruling (l): no note may attribute Kt to an IEEE 485 Annex A. */
const FORBIDDEN_ANNEX = /Annex\s+A/i;
/** RA-4 — the clause of SUB_HOUR_FLOOR_NOTE that names THIS ADR as the ratifier. */
const FLOOR_RATIFIED = /ratified by ADR-016/i;

/**
 * One continuous DC load. `power` is KILOWATTS — `convertLoadToDCCurrent` computes
 * `(power * 1000) / voltage`, so 500 W is `power: 0.5`, not `500`. `agingFactor` is
 * deliberately OMITTED so the engine applies the chemistry default.
 */
function makeBody(durationMinutes: number) {
  const load = {
    id: 1, type: "dc", power: 0.5, current: 500 / 48,
    startTime: 0, endTime: durationMinutes, duration: durationMinutes,
    powerFactor: 1, inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
  return {
    loads: [load], batteryType: "vrla", temperature: 25,
    designMargin: 1.15, systemVoltage: 48,
  };
}

type ProbeResult = { status: number; body: unknown };

/**
 * One cookie-free POST. Retries stay at the default 0: this POST consumes anon quota, so a
 * retry burns a free use of the same id and could turn a 200 into a 429 — the one status
 * the liveness assertions must never see. Do not "fix".
 */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-435 Kt provenance POST ${label}` },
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

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-435 ADR-016 Kt provenance basis against ${BASE_URL}`);

  // --- Leg A: production case — 500 W / 480 min / 48 V / VRLA / 25 °C / margin 1.15. ---
  console.log("\n--- A: production case (RA-1, RA-2, RA-3) ---");
  const a = await post(makeBody(480), "A production 480 min");
  const aResult = resultOf(a);
  const aNotes = notesOf(aResult);
  const aKt = aNotes[1];

  check(
    "RA-1a A status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)",
    a.status === 200,
    slice(a),
  );
  check(
    `RA-1b A result.requiredCellCapacity === ${EXPECTED_CELL_CAPACITY} (the P01 pin has not moved)`,
    aResult.requiredCellCapacity === EXPECTED_CELL_CAPACITY,
    `got ${JSON.stringify(aResult.requiredCellCapacity)}; ${slice(a)}`,
  );
  check(
    "RA-2a A result.complianceNotes has exactly 3 entries",
    aNotes.length === 3,
    `got ${aNotes.length}: ${JSON.stringify(aNotes).slice(0, 400)}`,
  );
  check(
    'RA-2b A notes[1] starts with the imported Kt provenance prefix and ends " (VRLA)."',
    aKt !== undefined && aKt.startsWith(IEEE485_KT_PROVENANCE_PREFIX) && aKt.endsWith(VRLA_SUFFIX),
    `expected prefix + "${VRLA_SUFFIX}"; got ${JSON.stringify(aKt)}`,
  );
  // Only meaningful because RA-2b passed — that is what proves a real note was read.
  check(
    "RA-3 A notes[1] does not attribute Kt to an IEEE 485 Annex A",
    aKt !== undefined && !FORBIDDEN_ANNEX.test(aKt),
    `offending: ${JSON.stringify(aKt)}`,
  );

  // --- Leg B: 30-minute VRLA negative control — proves RA-2a's arity discriminates. ---
  console.log("\n--- B: 30 min sub-hour VRLA negative control (RA-4) ---");
  const b = await post(makeBody(30), "B sub-hour 30 min");
  const bResult = resultOf(b);
  const bNotes = notesOf(bResult);

  check("RA-4a B status === 200", b.status === 200, slice(b));
  check(
    "RA-4b B result.subHourFloorApplied === true (the floored branch actually ran)",
    bResult.subHourFloorApplied === true,
    `got ${JSON.stringify(bResult.subHourFloorApplied)}; ${slice(b)}`,
  );
  check(
    "RA-4c B result.complianceNotes has exactly 4 entries (3 → 4 is what makes RA-2a discriminating)",
    bNotes.length === 4,
    `got ${bNotes.length}: ${JSON.stringify(bNotes).slice(0, 400)}`,
  );
  // Substring, deliberately — see the header. The byte-exact pin lives in
  // verify-ebatt-419-sub-hour-floor-runtime.ts and runs in this same CI job.
  check(
    "RA-4d B the LAST note is the conservative envelope bound disclosure naming ADR-016 as the ratifier",
    bNotes.length > 0 && FLOOR_RATIFIED.test(bNotes[bNotes.length - 1]),
    `got ${JSON.stringify(bNotes[bNotes.length - 1])}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-435 ADR-016 Kt provenance assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status. Catch it so the
// failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
