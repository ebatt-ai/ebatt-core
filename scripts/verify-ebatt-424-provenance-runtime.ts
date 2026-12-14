/**
 * EBATT-424 §7.A runtime acceptance (Sprint 3) — Calculation Record provenance gate.
 *
 * Sprint 3 removes the `Annex A Table A.1` Kt attribution and the superseded
 * `Section 5.2` / `Section 5.3` clause cites from the IEEE 485 engine's
 * `complianceNotes`. Those notes were LIVE in production on 2026-08-19 for all
 * four chemistries, and the vitest suites that pin them MOCK the Workers runtime.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done, so this probe
 * POSTs five cookie-free cases to a REAL Workers preview and asserts the shipped
 * payload.
 *
 * WHAT THIS DOES NOT PROVE. It asserts the JSON API payload — `result.complianceNotes`
 * as the route returns it — and NOT the rendered PDF. The Calculation Record's own
 * strings (`getKtBasisLabel`, `buildAssumptionsRows`) are covered by
 * `src/__tests__/compliance-cert-ieee485.test.ts` under vitest only; no gate in this
 * sprint renders a page. Stated here so the coverage is not overread.
 *
 * ABSENCE ASSERTIONS ARE THE WEAKEST KIND OF PROBE (spec §7.A). RA-1 and RA-3 pass
 * when the claim is gone AND when the ENDPOINT is gone — a 500, an auth redirect, a
 * typo'd path, or reading the wrong response key all yield "no forbidden string
 * found". The spec's author hit the last of those while capturing the production
 * baseline: the payload key is `result`, and a probe written against
 * `data.complianceNotes` read `None` and passed RA-1/RA-3 while the false claim was
 * still live. So this file asserts LIVENESS FIRST — R1..R5, in order, failing loud
 * at each — and only then the absences R6/R7. Steps R1-R5 are what make R6/R7 mean
 * anything; do not reorder them and do not delete one to make a leg green.
 *
 * WHY FIVE LEGS. The retracted A4 read #714 as a chemistry-scope defect and would
 * have licensed the annex cite on the lead-acid arm. A VRLA-only probe passes that
 * retracted reading. L1-L4 run one leg per chemistry so a per-chemistry conditional
 * cannot hide, and L5 is the sub-hour case that exercises the floored branch — the
 * arm the 480-minute legs structurally cannot reach.
 *
 * EBATT-763 (#924) / ADR-016 (j.ii): L1 (`nicad`) and L4 (`lithium`) now prove the
 * IEEE 485 attribution is ABSENT for the two out-of-scope chemistries. Their R4/R5
 * arms assert the generic label is present and no method note, Kt provenance note
 * or IEEE Std 485 / § cite is; the lead-acid legs L2, L3 and L5 are unchanged.
 *
 * ASSERTED TEXT IS IMPORTED, NEVER RETYPED. `IEEE485_METHOD_NOTE` and
 * `IEEE485_KT_PROVENANCE_PREFIX` come from
 * `src/lib/calculations/shared/constants-public.ts` — the same module the engine
 * emits from and the record renders from. That module has ZERO imports and no
 * `server-only`, so it loads cleanly under `tsx`. `GENERIC_ESTIMATE_LABEL` comes
 * from `src/lib/calculations/shared/ieee485-chemistry-scope.ts` (EBATT-763), which
 * is client-safe too: it imports only `./sizing-provenance`, whose own import is
 * type-only. Retyping them here would only compare a literal against itself
 * (verify-ebatt-416-provenance-runtime.ts:20-22). EBATT-782 adds one exception: the
 * per-tier phrase after the prefix is retyped (`TABLE_KT_TAIL`, `ENVELOPE_KT_TAIL`),
 * because importing it would compare the engine's tier choice against its own phrase.
 *
 * ANON QUOTA. `/api/v1/calculate/ieee485` is `authenticateRequestAllowAnon`
 * (route.ts:39) and meters anonymous use per COOKIE-minted anon id
 * (anon-calc-quota.ts, `ieee485: 3`). Every leg below sends no Cookie and threads
 * no Set-Cookie, so each mints its OWN id and spends 1 of that id's own 3. Five
 * legs = five ids × 1 use. A 429 here means the probe is misbuilt, not that the
 * quota is tight — which is why R1 asserts `=== 200` and not "2xx".
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the wrangler-route
 * Host/Origin simulation that 403s in-browser session POSTs (auth-middleware.ts:93-106
 * runs the CORS check only when Origin is present).
 *
 * Prereqs — a 500 from a SKIPPED step is a harness error, not evidence about
 * Sprint 3, and must never be "resolved" by relaxing an assertion:
 *   npm ci                                        # node_modules can be a stale symlink
 *   npx wrangler d1 migrations apply DB --local   # route.ts:73 reads anon quota from D1
 *   npm run preview:local -- --port 8788          # ~3-4 min
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-provenance
 *
 * CI: appended to `.github/workflows/e2e-runtime-acceptance.yml` (job
 * `ebatt-269-runtime`) in this same commit, after the EBATT-419 sub-hour floor
 * step — which already sits after the preview start, this probe's only ordering
 * constraint. Browser-free: no `opennextjs-cloudflare` build needed locally.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a 400-char body slice).
 */

import { probeFetch } from "./lib/probe-fetch";
import {
  IEEE485_METHOD_NOTE,
  IEEE485_KT_PROVENANCE_PREFIX,
} from "../src/lib/calculations/shared/constants-public";
import { GENERIC_ESTIMATE_LABEL } from "../src/lib/calculations/shared/ieee485-chemistry-scope";
import { NICAD_METHOD_NOTE_TABLE } from "../src/lib/calculations/shared/nicad-method";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** RA-3 leg 1 — the fabricated table, in any spacing or case. */
const FORBIDDEN_TABLE = /Annex\s+A\s+Table\s+A\.\d/i;
/** RA-3 leg 2 — the superseded clause numbering (`Section 5.2` / `Section 5.3`). */
const FORBIDDEN_CLAUSE = /per Section 5\.\d/;
/** RA-1 — conformance language in a document that reports a calculation. */
const FORBIDDEN_CONFORMANCE = /certif|COMPLIANT|in accordance with|conformance/i;
/** R4 — the design-margin note, with its corrected §6.3.3 cite. */
const DESIGN_MARGIN_NOTE = /^Design margin of \d+% applied per §6\.3\.3\.$/;
/** R4 (out-of-scope legs, EBATT-763) — the same note with no clause cite. */
const UNCITED_DESIGN_MARGIN_NOTE = /^Design margin of \d+% applied\.$/;
/** R5 (out-of-scope legs, EBATT-763) — any IEEE 485 attribution at all. */
const IEEE485_ATTRIBUTION = /IEEE Std 485|§\s*\d/;
/** R8 — the temperature note, emitted only when `temperature !== 25`. */
const TEMPERATURE_NOTE =
  /^Temperature correction factor \d\.\d{3} applied per §6\.3\.2\.$/;
/**
 * EBATT-782 (#714) — the exact Kt note per scoped leg. The prefix is imported (it is
 * the shipped method clause); each tier phrase is RETYPED, so a drift in the
 * engine's phrase cannot satisfy its own assertion. L2/L3 (480 min) take no bound,
 * so the generic table governs; L5 (30 min) is capped by the class envelope.
 */
const TABLE_KT_TAIL =
  "; values from the generic per-chemistry table, whose source is not recorded";
const ENVELOPE_KT_TAIL =
  "; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue";
const EXPECTED_KT_NOTE: Readonly<Record<string, string>> = {
  "L2 vrla@30°C": `${IEEE485_KT_PROVENANCE_PREFIX}${TABLE_KT_TAIL} (VRLA).`,
  "L3 vla@30°C": `${IEEE485_KT_PROVENANCE_PREFIX}${TABLE_KT_TAIL} (VLA (Flooded)).`,
  "L5 vrla@30min": `${IEEE485_KT_PROVENANCE_PREFIX}${ENVELOPE_KT_TAIL} (VRLA).`,
};

/**
 * One continuous DC load in wire form. `power` is KILOWATTS —
 * `convertLoadToDCCurrent` (engine-ieee485.ts) computes `(power * 1000) / voltage`,
 * so a 5 kW load is `power: 5`. `current` is display-only; the engine recomputes it.
 * `agingFactor` is deliberately OMITTED so the engine applies the chemistry default.
 */
function makeBody(
  batteryType: string,
  durationMinutes: number,
  temperature: number,
  powerKw: number,
) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: powerKw,
        current: (powerKw * 1000) / 48,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${durationMinutes} min load`,
      },
    ],
    batteryType,
    temperature,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

interface Leg {
  /** Short id used in every assertion label for this leg. */
  id: string;
  /** Why this leg exists — printed so a CI log explains itself. */
  why: string;
  /**
   * EBATT-763 / ADR-016 (j.ii): false for the chemistries IEEE 485 does not
   * cover (`nicad`, `lithium`). Selects R4/R5's out-of-scope arms.
   */
  scoped: boolean;
  body: ReturnType<typeof makeBody>;
}

/**
 * L1 reproduces the spec's §7.A production baseline exactly: `nicad` (a chemistry
 * no IEEE 485 table covers at all) at 30 °C (so the temperature note EXISTS) with a
 * single 480-min 5 kW DC load on 48 V. L2-L4 are the same shape on the other three
 * chemistries — the retracted A4 would pass a VRLA-only probe, so running all four
 * is the point. L5 is the sub-hour floored case. Since EBATT-763 (ADR-016 (j.ii)),
 * L1 and L4 prove the IEEE 485 attribution is ABSENT for the out-of-scope
 * chemistries, and L2 is the leg whose §6.3.2 temperature cite R8 reads.
 */
const LEGS: Leg[] = [
  {
    id: "L1 nicad@30°C",
    why: "the §7.A baseline input class — out of IEEE 485 scope, so no IEEE 485 attribution (EBATT-763)",
    scoped: false,
    body: makeBody("nicad", 480, 30, 5),
  },
  {
    id: "L2 vrla@30°C",
    why: "lead-acid is fixed too — the retracted A4 would pass a VRLA-only probe",
    scoped: true,
    body: makeBody("vrla", 480, 30, 5),
  },
  {
    id: "L3 vla@30°C",
    why: "the second lead-acid chemistry the retracted A4 licensed",
    scoped: true,
    body: makeBody("vla", 480, 30, 5),
  },
  {
    id: "L4 lithium@30°C",
    why: "LFP-1 sizing: no compliance notes at all, the lithiumSizing block instead (EBATT-912)",
    scoped: false,
    body: makeBody("lithium", 480, 30, 5),
  },
  {
    id: "L5 vrla@30min",
    why: "RA-2 — the floored branch, unreachable from any 480-minute leg",
    scoped: true,
    body: makeBody("vrla", 30, 25, 0.5),
  },
];

interface ProbeResult {
  status: number;
  body: unknown;
}

/**
 * One cookie-free POST. Retries stay at the default 0: this POST consumes anon
 * quota, so a retry would burn a free use of the same id and could turn a 200 into
 * a 429 — the one status R1 must never see. Do not "fix".
 */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-424 provenance POST ${label}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/**
 * `result` is TOP-LEVEL, not nested under `data`: `src/lib/api/response.ts`
 * `apiSuccess` emits `{ success, result, metadata }` (route.ts:137-144).
 *
 * THIS EXACT MISTAKE PRODUCED A REAL FALSE GREEN. A probe reading
 * `body.data.complianceNotes` gets `undefined`, `notesOf` returns `[]`, and every
 * absence assertion below passes while the false claim is still live in production
 * (spec §7.A). Do not "simplify" this to `data`.
 */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

/** `complianceNotes` as a string array, or [] when the field is absent/malformed. */
function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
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
    `[§8.A] EBATT-424 Calculation Record provenance against ${BASE_URL}`,
  );

  const observed = new Map<string, { result: Record<string, unknown>; notes: string[] }>();

  for (const leg of LEGS) {
    console.log(`\n--- ${leg.id}: ${leg.why} ---`);
    const res = await post(leg.body, leg.id);
    const result = resultOf(res);
    const notes = notesOf(result);
    observed.set(leg.id, { result, notes });

    // ---- LIVENESS (R1-R5). Everything below R5 is an absence check that passes
    // on a dead endpoint, so these five are what give R6/R7 their meaning. ----

    // R1 is strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means the
    // anon quota engaged and the arithmetic never ran; a 500 is the
    // drawings-500/#304 class this gate exists to catch.
    check(
      `R1 ${leg.id} status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
      res.status === 200,
      slice(res),
    );

    check(
      `R2 ${leg.id} result.complianceNotes is an array`,
      Array.isArray(result.complianceNotes),
      `got ${JSON.stringify(result.complianceNotes)}; ${slice(res)}`,
    );

    // L2/L3 emit 4 (method, Kt, margin, temperature @ 30 °C); L5 emits 4 too
    // (method, Kt, margin, floor disclosure @ 25 °C); L1 (nicad) emits 6 (label,
    // IEEE 1115 method, margin, ageing, state of charge, constant potential —
    // EBATT-964 Sprint 5; it carried 4 before that sprint). EBATT-912 Sprint 3:
    // L4 (lithium) emits NO compliance notes at all and carries the LFP-1 block.
    if (leg.id.startsWith("L4")) {
      check(
        `R3 ${leg.id} result.complianceNotes is empty and lithiumSizing is present`,
        notes.length === 0 && "lithiumSizing" in result,
        `notes=${JSON.stringify(notes).slice(0, 400)} hasBlock=${"lithiumSizing" in result}`,
      );
    } else {
      check(
        `R3 ${leg.id} result.complianceNotes has >= 3 entries`,
        notes.length >= 3,
        `got ${notes.length}: ${JSON.stringify(notes).slice(0, 400)}`,
      );
    }

    // R4 — NON-VACUITY. Two notes this sprint did not remove must still be read
    // back off the wire, so "no forbidden string found" cannot mean "no notes read".
    // EBATT-763: on an out-of-scope leg the label stands in for the method note
    // (asserted present, so the absence checks after it read real notes).
    if (leg.id.startsWith("L4")) {
      check(
        `R4 ${leg.id} carries the LFP-1 block and no generic note`,
        notes.length === 0 && "lithiumSizing" in result,
        `notes=${JSON.stringify(notes).slice(0, 400)}`,
      );
    } else if (leg.scoped) {
      check(
        `R4 ${leg.id} notes contain the method note and a §6.3.3 design-margin note`,
        notes.includes(IEEE485_METHOD_NOTE) &&
          notes.some((n) => DESIGN_MARGIN_NOTE.test(n)),
        `notes=${JSON.stringify(notes).slice(0, 400)}`,
      );
    } else {
      check(
        `R4 ${leg.id} notes lead with the generic label, carry no method note, and an uncited design-margin note`,
        notes[0] === GENERIC_ESTIMATE_LABEL &&
          !notes.includes(IEEE485_METHOD_NOTE) &&
          notes.some((n) => UNCITED_DESIGN_MARGIN_NOTE.test(n)),
        `notes=${JSON.stringify(notes).slice(0, 400)}`,
      );
    }

    // R5 — POSITIVE FALSIFIER (§7.A). Absence alone is satisfied by a mangled
    // near-miss such as `Annex A table A1`, which R6 would wave through. This
    // asserts the REAL provenance is present, from the imported constant.
    // EBATT-763: an out-of-scope leg inverts it — no Kt provenance note and no
    // IEEE Std 485 or § cite anywhere (ADR-016 (j.ii)).
    if (leg.scoped) {
      check(
        `R5 ${leg.id} some note carries the imported Kt provenance prefix`,
        notes.some((n) => n.includes(IEEE485_KT_PROVENANCE_PREFIX)),
        `expected a note containing "${IEEE485_KT_PROVENANCE_PREFIX}"; notes=${JSON.stringify(notes).slice(0, 400)}`,
      );
      // EBATT-782: the note at position 2 names exactly the tier this leg used.
      check(
        `R5 ${leg.id} the Kt note names exactly the governing tier`,
        notes[1] === EXPECTED_KT_NOTE[leg.id],
        `expected ${JSON.stringify(EXPECTED_KT_NOTE[leg.id])}; got ${JSON.stringify(notes[1])}`,
      );
    } else {
      const attributed = notes.filter(
        (n) =>
          n.includes(IEEE485_KT_PROVENANCE_PREFIX) ||
          IEEE485_ATTRIBUTION.test(n),
      );
      check(
        `R5 ${leg.id} no note carries the Kt provenance prefix or an IEEE Std 485 / § cite`,
        attributed.length === 0,
        `offending: ${JSON.stringify(attributed).slice(0, 400)}`,
      );
    }

    // ---- ABSENCE (R6 = RA-3, R7 = RA-1). Only meaningful because R1-R5 passed. ----

    const offendingTable = notes.filter((n) => FORBIDDEN_TABLE.test(n));
    check(
      `R6a ${leg.id} RA-3 — no note attributes Kt to an "Annex A Table A.x" (no such table exists, for any chemistry)`,
      offendingTable.length === 0,
      `offending: ${JSON.stringify(offendingTable).slice(0, 400)}`,
    );

    const offendingClause = notes.filter((n) => FORBIDDEN_CLAUSE.test(n));
    check(
      `R6b ${leg.id} RA-3 — no note cites the superseded "Section 5.x" numbering`,
      offendingClause.length === 0,
      `offending: ${JSON.stringify(offendingClause).slice(0, 400)}`,
    );

    const offendingClaim = notes.filter((n) => FORBIDDEN_CONFORMANCE.test(n));
    check(
      `R7 ${leg.id} RA-1 — no note asserts certification, compliance or conformance`,
      offendingClaim.length === 0,
      `offending: ${JSON.stringify(offendingClaim).slice(0, 400)}`,
    );
  }

  // ---- Per-leg specifics. ----

  // R8 (L2) — the temperature note is CONDITIONAL on `temperature !== 25`, so a
  // 30 °C leg is the only input class in which its clause cite is observable at
  // all. A §6.3.2/§5.3 regression is invisible to every 25 °C fixture in the repo.
  // EBATT-763 moved this from L1: nicad no longer carries a clause cite, so L2
  // (vrla@30 °C) is now the leg whose §6.3.2 cite is observable.
  const l2 = observed.get("L2 vrla@30°C");
  const tempNote = l2?.notes.find((n) =>
    n.startsWith("Temperature correction factor"),
  );
  check(
    `R8 L2 emits a temperature note and it cites §6.3.2`,
    tempNote !== undefined && TEMPERATURE_NOTE.test(tempNote),
    `got ${JSON.stringify(tempNote)}; notes=${JSON.stringify(l2?.notes).slice(0, 400)}`,
  );

  // R8b (L1, EBATT-964 Sprint 5) — at 30 °C (at or above the 20 °C NiCd rating
  // basis) no derating factor is applied, so no temperature note exists. Assert
  // the Sprint-5 method note instead, so the absence check is not vacuous.
  const l1 = observed.get("L1 nicad@30°C");
  const l1TempNote = l1?.notes.find((n) =>
    n.startsWith("Temperature correction factor"),
  );
  check(
    `R8b L1 carries the IEEE 1115 method note and no temperature note at 30 °C`,
    l1 !== undefined &&
      l1.notes.includes(NICAD_METHOD_NOTE_TABLE) &&
      l1TempNote === undefined,
    `tempNote=${JSON.stringify(l1TempNote)}; notes=${JSON.stringify(l1?.notes).slice(0, 400)}`,
  );

  // R9 (L5) = RA-2 — the floored branch survives the reword as a BRANCH. Both the
  // flag and the envelope-tier note are asserted: the flag alone would pass if the
  // note text silently dropped its tier, and the note alone would pass on a leg
  // where the floor never fired. EBATT-782 retired the "except where capped"
  // qualifier: the note now names the class envelope itself.
  const l5 = observed.get("L5 vrla@30min");
  const ktNote = l5?.notes.find((n) =>
    n.includes(IEEE485_KT_PROVENANCE_PREFIX),
  );
  check(
    `R9a L5 RA-2 — result.subHourFloorApplied === true (the floored branch actually ran)`,
    l5?.result.subHourFloorApplied === true,
    `got ${JSON.stringify(l5?.result.subHourFloorApplied)}`,
  );
  check(
    `R9b L5 RA-2 — the Kt note names the conservative class envelope`,
    ktNote === EXPECTED_KT_NOTE["L5 vrla@30min"],
    `got ${JSON.stringify(ktNote)}`,
  );
  // R9c (L5) = RA-3 — the negative half. R9b's positive pin is satisfiable by a
  // re-pin of its expected note alone; this leg cannot be, so it is what
  // actually proves the retired wording left the live Worker's response.
  check(
    `R9c L5 RA-3 — the Kt note no longer names the retired provisional floor`,
    ktNote !== undefined && !ktNote.includes("provisional sub-hour floor"),
    `got ${JSON.stringify(ktNote)}`,
  );
  // R9d (L5) — EBATT-782: every L5 period is envelope-capped, so the note must not
  // also name the generic table.
  check(
    `R9d L5 — the Kt note does not name the generic per-chemistry table`,
    ktNote !== undefined && !ktNote.includes("generic per-chemistry table"),
    `got ${JSON.stringify(ktNote)}`,
  );

  // R10 (L5) — CROSS-LANE CANARY for §3.3's emission shape. EBATT-419 owns the
  // floor disclosure's text and its position; Sprint 3 reworded the note that
  // REFERS to it ("…noted below") and must not have moved it. If this goes red on
  // ordering or arity, the defect is in THIS lane's engine, never in that lane's
  // probe or guard — do not fix it there.
  const l5Notes = l5?.notes ?? [];
  check(
    `R10 L5 the floor disclosure is still the LAST note, and the arity is 4`,
    l5Notes.length === 4 &&
      l5Notes[l5Notes.length - 1].startsWith(
        "Conservative envelope bound applied:",
      ),
    `got ${l5Notes.length} entries: ${JSON.stringify(l5Notes).slice(0, 400)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-424 Calculation Record provenance assertions passed.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a deterministic
// exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
