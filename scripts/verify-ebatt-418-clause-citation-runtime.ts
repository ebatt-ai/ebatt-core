/**
 * EBATT-418 §8.A runtime acceptance (Sprint 6) — clause-citation gate for ADR-017.
 *
 * ADR-017 is a documentation-only deliverable. This probe gives it a live-edge
 * leg so its central claims rest on the deployed Worker rather than on a source
 * grep, and so a reviewer can see that recording the rulings moved nothing.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every vitest mock and 500'd on the edge.
 *
 * ============================================================================
 * HOW TO READ THE EXPECTATIONS BELOW — legs A/B and leg C are NOT the same kind
 * ============================================================================
 *
 * Legs A and B pin the CORRECTED engine strings (`§6.3.3`, `§6.3.2`). Those are
 * right, and if the edge disagrees, the edge is wrong.
 *
 * Leg C, as of EBATT-457 Sprint 4, pins the CORRECTED taxonomy state: `taxonomy.ts`
 * no longer attributes End-of-Discharge Voltage or Temperature Coefficient to
 * `IEEE 485-2020 §5.2`/`§5.3` — ADR-017 §3.11 ruled those a misattribution.
 * Temperature Coefficient now carries `IEEE 485-2020 §6.3.2` (IEEE485_TEMPERATURE_CLAUSE,
 * corroborated by IEEE485-SOURCES.md:60). End-of-Discharge Voltage carries no
 * `ieeeRef` at all — ADR-019 ruling (a) keys EODV to duty profile / application
 * class, not a standard clause, so no replacement citation is admissible; see
 * `src/lib/batteries/taxonomy.ts:524` and the EBATT-457 Sprint 4 as-built doc
 * (`docs/architecture-status/EBATT-457-reference-only-parameters.md`) for the
 * full reasoning. Leg C is a CENSUS PIN, proving the correction is live on the
 * deployed edge, not merely greppable in source — the same role it played
 * before the fix, inverted.
 *
 * => A future correction to either of these two terms' `ieeeRef` moves leg C's
 *    expected values IN THE SAME COMMIT AS THE FIX, citing the new ruling as
 *    justification. A maintainer who "fixes" leg C on its own has silently
 *    deleted the evidence this probe exists to hold.
 *
 * Expected values are NOT re-derived here. Every literal is already asserted by
 * a shipped, green suite or read directly from the source of truth:
 *   - the three-note array and requiredCellCapacity 120
 *     — src/__tests__/calculations/ieee485-characterization.test.ts:119-123
 *   - IEEE485_TEMPERATURE_CLAUSE "§6.3.2", IEEE485_DESIGN_MARGIN_CLAUSE "§6.3.3"
 *     — src/lib/calculations/shared/constants-public.ts:302 and :305
 *   - the corrected/absent ieeeRefs — src/lib/batteries/taxonomy.ts:524 (absent)
 *     and :552 (`§6.3.2`, sourced from IEEE485_TEMPERATURE_CLAUSE)
 * If the edge disagrees with one of them, that is a FINDING — a merged pin and
 * the deployed Worker have diverged. Do NOT edit the expected literal to match
 * the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * A copied `power: 500` would size the battery 1000x — the same trap
 * scripts/verify-ieee485-baseline-runtime.ts:22-26 warns about.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * /api/v1/calculate/ieee485 is authenticateRequestAllowAnon, so a cookie-free
 * POST is served and metered rather than 401'd; /api/v1/taxonomy is public with
 * no auth at all (src/app/api/v1/taxonomy/route.ts:1-4).
 *
 * ANON QUOTA: ANON_CALC_FREE_USES_BY_SCOPE.ieee485 is 3 and is session-keyed
 * (src/lib/quota/anon-calc-quota.ts:44). Legs A and B each send NO Cookie and
 * neither threads the other's Set-Cookie, so each mints its OWN anon id and
 * spends 1 of that id's own 3 free uses. Retries stay at probeFetch's default
 * of 0: a retry would burn a second free use of the same id and could turn a
 * 200 into a 429, the one status legs A and B must never see. Do not "fix".
 * Leg C is an idempotent unauthenticated GET and consumes no quota at all.
 *
 * The 480-minute production case does NOT trip EBATT-419's sub-hour Kt floor,
 * so no `subHourFloorApplied` note is emitted: leg A expects 3 notes, leg B 4.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, after the EBATT-424 provenance step
 * — which already sits after the preview start and the local D1 migration, this
 * probe's two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-418-clause-citation-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_PATH = "/api/v1/calculate/ieee485";
const TAXONOMY_PATH = "/api/v1/taxonomy";

/** The P01 pinned production case in wire form — 500 W / 8 h / 48 V VRLA.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  never reads it, and it is kept only for fidelity with the P01 fixture.
 *  Literal per the probe convention — no src/ imports. */
const PINNED_BODY = {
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
      description: "EBATT-418 clause-citation probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The same system at 10 °C. Spread rather than retyped so the only difference
 *  from PINNED_BODY stays the temperature. */
const COLD_BODY = { ...PINNED_BODY, temperature: 10 } as const;

const EXPECTED_CAPACITY_AH = 120;

/** The exact-array pin from ieee485-characterization.test.ts:119-123, which is
 *  in P01's MERGED baseline. Under EBATT-424 A7 the LITERALS are non-operative
 *  in that test — but here they are the assertion: this probe's job is to show
 *  the deployed edge emits what the merged pin says it emits. */
const EXPECTED_NOTES_AT_25C: readonly string[] = [
  "Method: IEEE Std 485-2020 §6 duty-cycle method.",
  // EBATT-782: no period took a bound, so the Kt note names the generic table.
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).",
  "Design margin of 15% applied per §6.3.3.",
];

/** IEEE 485-2020 Table 1 at 10 °C. EBATT-461 Sprint 3 / ADR-017 (h.1): this
 *  probe previously pinned 1.1764705882352942 — the retired closed form
 *  `1 / (1 − 0.01 × (25 − 10))` — and was authored deliberately to prove ruling
 *  (h.1)'s defect was LIVE on the edge. The defect is now fixed, so the pin is
 *  RETARGETED (not weakened) onto the normative tabulated value. 10 °C is an
 *  exact Table 1 row, so this is a table read, not an interpolation. Expires
 *  with EBATT-461 / ADR-017 (h.1). */
const EXPECTED_COLD_TEMPERATURE_FACTOR = 1.19;
/** engine-ieee485.ts — emitted ONLY when temperature !== 25 AND the factor came
 *  from the standard (EBATT-461: not below the 4.4 °C table floor; 10 °C is
 *  in-table, so it still fires). `1.190` is
 *  EXPECTED_COLD_TEMPERATURE_FACTOR.toFixed(3); `§6.3.2` is
 *  IEEE485_TEMPERATURE_CLAUSE (constants-public.ts:305). */
const EXPECTED_COLD_TEMPERATURE_NOTE =
  "Temperature correction factor 1.190 applied per §6.3.2.";
const EXPECTED_COLD_NOTE_COUNT = 4;

/** Leg C — the terms ADR-017 §3.11 ruled on. `ieeeRef: null` means the term
 *  MUST carry no ieeeRef at all (EODV — ADR-019 ruling (a)); see the
 *  interpretation rule in the header before changing either value. */
const CENSUS_TERMS: readonly { canonical: string; ieeeRef: string | null }[] = [
  // taxonomy.ts:517 / :524 — no ieeeRef (ADR-017 §3.11.1; ADR-019 ruling (a))
  { canonical: "End-of-Discharge Voltage", ieeeRef: null },
  // taxonomy.ts:545 / :552 — corrected to IEEE485_TEMPERATURE_CLAUSE
  { canonical: "Temperature Coefficient", ieeeRef: "IEEE 485-2020 §6.3.2" },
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

/** Unauthenticated idempotent GET — no cookie, no quota, no D1 write. */
async function get(path: string, label: string): Promise<ProbeResult> {
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { label });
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
    `[§8.A] EBATT-418 / ADR-017 clause-citation gate against ${BASE_URL}`,
  );

  // ---------------------------------------------------------------- LEG A ---
  // The documentation-only spec moved nothing, and the corrected engine notes
  // are what the edge actually serves.
  const warm = await post(PINNED_BODY, "§8.A EBATT-418 leg A (25 °C) POST");
  const warmResult = resultOf(warm);
  const warmNotes = notesOf(warm);

  // Strict === 200, NOT "2xx" and NOT "< 500". A 429 means the anon quota
  // engaged and the sizing arithmetic never ran, so a loose check would pass
  // while proving nothing about the notes.
  check(
    "A1 status === 200 (a 429 means the arithmetic never ran)",
    warm.status === 200,
    slice(warm),
  );
  check(
    `A2 result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH} — this docs-only ADR moved no headline number`,
    warmResult.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(warmResult.requiredCellCapacity)}; ${slice(warm)}`,
  );
  // Whole-array equality, matching the merged pin's strictness. A `toContain`
  // here would pass while an extra or reordered note went unnoticed.
  check(
    `A3 result.complianceNotes equals the ${EXPECTED_NOTES_AT_25C.length}-note array pinned at ieee485-characterization.test.ts:119-123`,
    warmNotes.length === EXPECTED_NOTES_AT_25C.length &&
      EXPECTED_NOTES_AT_25C.every((n, i) => warmNotes[i] === n),
    `got ${JSON.stringify(warmNotes)}`,
  );

  // ---------------------------------------------------------------- LEG B ---
  // The load-bearing engine leg: the conditional emitter fires only off 25 °C,
  // and the cold-side factor really is Table 1's 1.190 on the deployed edge —
  // EBATT-461 Sprint 3 closed ruling (h.1)'s defect, and this leg is the live
  // evidence of the fix rather than of the defect.
  const cold = await post(COLD_BODY, "§8.A EBATT-418 leg B (10 °C) POST");
  const coldResult = resultOf(cold);
  const coldNotes = notesOf(cold);

  check("B1 status === 200", cold.status === 200, slice(cold));
  check(
    `B2 result.temperatureFactor === ${EXPECTED_COLD_TEMPERATURE_FACTOR} (IEEE 485-2020 Table 1 at 10 °C — ruling (h.1) applied)`,
    coldResult.temperatureFactor === EXPECTED_COLD_TEMPERATURE_FACTOR,
    `got ${JSON.stringify(coldResult.temperatureFactor)}`,
  );
  // Arity is asserted separately from content so a CI failure says whether the
  // conditional note failed to fire or fired with the wrong text.
  check(
    `B3 result.complianceNotes.length === ${EXPECTED_COLD_NOTE_COUNT} (the temperature note fires only when temperature !== 25)`,
    coldNotes.length === EXPECTED_COLD_NOTE_COUNT,
    `got ${coldNotes.length}: ${JSON.stringify(coldNotes)}`,
  );
  check(
    `B4 the 4th note is exactly "${EXPECTED_COLD_TEMPERATURE_NOTE}"`,
    coldNotes[EXPECTED_COLD_NOTE_COUNT - 1] === EXPECTED_COLD_TEMPERATURE_NOTE,
    `got ${JSON.stringify(coldNotes[EXPECTED_COLD_NOTE_COUNT - 1])}`,
  );

  // ---------------------------------------------------------------- LEG C ---
  // The census leg. READ THE INTERPRETATION RULE IN THE HEADER before touching
  // these expectations: they pin the CORRECTED state (EBATT-457 Sprint 4).
  const taxonomy = await get(TAXONOMY_PATH, "§8.A EBATT-418 leg C taxonomy GET");
  const terms = (resultOf(taxonomy).terms ?? []) as {
    canonical?: string;
    ieeeRef?: string;
  }[];

  check("C1 status === 200", taxonomy.status === 200, slice(taxonomy));
  // Guards the per-term checks below against going vacuous: `find` on an empty
  // array yields undefined, and an assertion about a term that was never
  // served proves nothing about the deployed edge.
  check(
    "C2 the taxonomy response carries terms (a vacuous list would make the per-term checks meaningless)",
    Array.isArray(terms) && terms.length > 0,
    slice(taxonomy),
  );

  let legIndex = 3;
  for (const expected of CENSUS_TERMS) {
    const term = terms.find((t) => t.canonical === expected.canonical);
    // Non-vacuity FIRST, and separately from the ieeeRef comparison: without
    // this, a `ieeeRef: null` expectation passes vacuously if the term were
    // deleted from the taxonomy outright — `undefined?.ieeeRef === undefined`
    // is indistinguishable from "term found, ieeeRef absent" otherwise.
    check(
      `C${legIndex} "${expected.canonical}" was found in the served terms (a missing term would make the ieeeRef check below vacuous)`,
      term !== undefined,
      `"${expected.canonical}" not present in taxonomy response`,
    );
    legIndex += 1;

    const actualIeeeRef = term?.ieeeRef ?? null;
    check(
      `C${legIndex} "${expected.canonical}".ieeeRef === ${JSON.stringify(expected.ieeeRef)} — CORRECTED (ADR-017 §3.11${expected.ieeeRef === null ? "; ADR-019 ruling (a) — no replacement citation is admissible" : ""}); if this fails, the merged pin and the deployed Worker have diverged`,
      actualIeeeRef === expected.ieeeRef,
      `got ${JSON.stringify(actualIeeeRef)} for canonical=${JSON.stringify(term?.canonical)}`,
    );
    legIndex += 1;
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-418 clause-citation assertions passed (legs A/B corrected engine notes; leg C the corrected taxonomy state, EBATT-457 Sprint 4).",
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
