/**
 * EBATT-466 §8.A runtime acceptance (Sprint 6, FINAL) — the DCSC capacity is a
 * design aid, not the procurement figure, and the disclosure is on the wire.
 *
 * Sprints 1-5 put `capacityBasisNote` into the engine output (engine.ts:110,
 * set unconditionally before any branch) and onto four customer surfaces, all
 * pinned only by vitest, which MOCKS the Workers runtime.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every mock and 500'd on the live Worker.
 * This probe POSTs to a REAL preview on TWO routes and asserts what the
 * deployed edge returns.
 *
 * NO CONSTANT IS IMPORTED FROM THE ENGINE. `DESIGN_AID_NOTE` lives in
 * reference-only-parameters.ts, but a probe importing the constant it asserts
 * proves only that the constant equals itself, saying nothing about what the
 * Worker served. So RA-3/RA-4's needles are hardcoded below and cited to their
 * source line, and RA-6's byte-identity compares two LIVE responses to each
 * other rather than to any literal. If the edge disagrees, that is a FINDING —
 * do NOT edit a needle to match the edge. `SESSION_CONFIG` IS imported, but it
 * is request plumbing (a cookie name), never an asserted value.
 *
 * THE LEGS THAT ARE NOT A RESTATEMENT OF THE UNIT PINS are RA-5/RA-6 — the
 * D8(a) fence. Rationale at their call sites below, not duplicated here.
 *
 * AUTHENTICATION. Like the EBATT-462/463/465 DCSC probes (and unlike the
 * ieee485 ones, whose route allows anon), both DCSC routes are strict
 * `authenticateRequest` with no anon path (calculate/route.ts:38,
 * recommend/route.ts:53), so a cookie-free POST is always 401. The cookie is
 * threaded exactly as those probes do: `ebatt_session=<session id>` and NO
 * Origin header — auth-middleware.ts runs the CORS check only when Origin is
 * present, and Node's fetch sends none. Keep BASE_URL on `localhost`, not
 * `127.0.0.1`: that check is a prefix match. The id comes from
 * E2E_SESSION_COOKIE, minted by the EBATT-340 seed step; that step hard-fails
 * when the name is missing (#785), so an absent cookie here is a BROKEN JOB,
 * not a skip — RA-1 emits FAIL and exits rather than letting seven legs report
 * a misleading 401 cascade.
 *
 * RA-8 IS A REGRESSION TRIPWIRE, NOT A STRONG SCAN — stated plainly because
 * describing it otherwise would be a claim/effect mismatch under
 * `.claude/rules/quality-gates.md`. It ports D-2's three attribution patterns
 * verbatim, and those patterns want PROSE: pattern 1 needs `capacity\s+rating`
 * with real whitespace, which a JSON body never contains (`capacityRatingFactor`
 * has none), and patterns 2-3 need conformance phrasing JSON does not carry.
 * Measured by hand and by GB-0 against a realistic body: 0 un-negated hits, and
 * it would report 0 even if the leg were subtly broken. It earns its place the
 * day `capacityBasisNote` is reworded to name the standard un-negated — not
 * before. Do not read a green RA-8 as evidence the wire is prose-clean.
 *
 * The eight legs (SPEC §8.A):
 *   RA-1  E2E_SESSION_COOKIE present (seeded by EBATT-340) — else bail
 *   RA-2  authenticated POST to /calculate at 25 °C → 2xx (not 500/401/400)
 *   RA-3  result.capacityBasisNote is a non-empty string containing "design aid"
 *   RA-4  the same string also contains "not the procurement figure"
 *   RA-5  at 25 °C the note is present while warnings.length === 0
 *   RA-6  at −5 °C the note is BYTE-IDENTICAL to RA-3's while warnings.length === 1
 *   RA-7  /recommend → 2xx and result.requirement.capacityBasisNote === RA-3's
 *   RA-8  no un-negated attribution frame in either body (tripwire, see above)
 *
 * NOT REACHABLE FROM A BROWSER-FREE PROBE — named so the gap is explicit rather
 * than silent (SPEC §8.A items 1-3). Each is covered by a REQUIRED context:
 *   1. The rendered label in DcRequirementPanel — the configurator is
 *      client-rendered and the server chrome carries no result. Covered by
 *      Sprint 2 cases 7-10 and Sprint 5 A-2/A-3 in `unit-tests`.
 *   2. The PDF text — @react-pdf/renderer output is client-side. Sprint 2
 *      cases 11-12 and A-2/A-3.
 *   3. The RFQ title as a supplier receives it — needs an authenticated
 *      multi-step quote flow. Sprint 4 cases 18-19 and A-2.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:dcsc-design-aid
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit, at the tail of the probe sequence — after the EBATT-465
 * step, which already sits after the preview start and after the EBATT-340
 * seed, this probe's two ordering constraints. Exit 0 = every assertion
 * passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_PATH = "/api/v1/dc-systems/calculate";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const SESSION = process.env.E2E_SESSION_COOKIE;

/* ────────────────────────────────────────────────────────────────────────────
 * Expected values. HARDCODED, NOT IMPORTED — see the header. Both needles are
 * substrings of DESIGN_AID_NOTE (reference-only-parameters.ts:69-70):
 *
 *   "Design aid only — not the procurement figure. Procure against the
 *    IEEE 485 sizing result."
 *
 * They are ASCII-only and deliberately EXCLUDE the em dash (U+2014) that sits
 * between them, so a punctuation normalisation pass cannot turn a correct
 * response red. Both are matched against the LOWER-CASED note, which is why
 * "design aid" is written lower-case here while the shipped note capitalises
 * it. Requiring BOTH halves is the point: a truncated note that says only
 * "Design aid only" fails RA-4 rather than passing RA-3 and calling it done.
 * ──────────────────────────────────────────────────────────────────────────── */
const NEEDLE_DESIGN_AID = "design aid";
const NEEDLE_NOT_PROCUREMENT = "not the procurement figure";

/** tables.ts:252's TEMPERATURE_TABLE_FLOOR_DEGREES_C, restated for the leg
 *  names only — no assertion reads it, so this is a label, not an imported
 *  expectation. The engine applies it at tables.ts:261-269. */
const TABLE_FLOOR_DEGREES_C = 4.4;

/** A tabulated temperature at or above that floor, so
 *  temperatureCorrectionNoticeFor returns null and `warnings` is EMPTY. */
const IN_TABLE_DEGREES_C = 25;

/** Below that floor, so the clamp notice fires and `warnings` has EXACTLY ONE
 *  entry (engine.ts:95-97 pushes only that notice). The schema admits only the
 *  nine tabulated values (dc-system-schemas.ts:12), so −5 and 0 are the only
 *  sub-floor options; −5 is the furthest from the floor. */
const SUB_FLOOR_DEGREES_C = -5;

/** The spec's production case in wire form — 500 W continuous for 480 min at
 *  48 V, 75 % DoD, no growth and no margin. Identical to EBATT-462's BASE_BODY
 *  (verify-ebatt-462-dcsc-temperature-runtime.ts:91-98) so the two DCSC probes
 *  describe the same physical system. Field names from
 *  dcSystemCalculateInputSchema (dc-system-schemas.ts:29-46); its :43-46 refine
 *  requires EXACTLY ONE continuous load. Only the temperature varies below,
 *  which is what makes RA-6's byte-identity comparison sound. */
const BASE_BODY = {
  nominalBatteryVoltage: 48,
  futureGrowthContingencyPercent: 0,
  designMarginPercent: 0,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
} as const;

const bodyAt = (batteryTemperatureDegreesC: number): Record<string, unknown> => ({
  ...BASE_BODY,
  batteryTemperatureDegreesC,
});

/** dcSystemRecommendInputSchema (dc-systems/schemas.ts:20-29) NESTS the
 *  calculate body under `calculation` (it is a ZodEffects and cannot be
 *  .extend()ed). `landedCostCurrency` defaults to "USD" and `delivery` is
 *  optional, so both are omitted. */
const recommendBody = (): Record<string, unknown> => ({
  calculation: bodyAt(IN_TABLE_DEGREES_C),
});

interface ProbeResult {
  status: number;
  body: unknown;
  text: string;
}

/** One authenticated POST. `retries` stays at the probeFetch default of 0 —
 *  the house convention for every probe in this job. */
async function post(
  path: string,
  body: unknown,
  cookie: string,
): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-466 DCSC design-aid POST ${path}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed, text: res.text };
}

/** apiSuccess emits `{ success, result, metadata }` (response.ts:42-55). On
 *  /calculate `result` IS the engine output (calculate/route.ts:69); on
 *  /recommend the same object sits one level deeper under `requirement`
 *  (recommend/route.ts:116-128), which is what `nested` selects. */
function resultOf(r: ProbeResult, nested?: string): Record<string, unknown> {
  const top = (r.body as { result?: unknown })?.result;
  const obj = nested
    ? (top as Record<string, unknown> | undefined)?.[nested]
    : top;
  return obj && typeof obj === "object" ? (obj as Record<string, unknown>) : {};
}

/** Returns null when the note is absent or not a non-empty string, so a leg can
 *  report "field missing" separately from "wrong value" — otherwise a 401 reads
 *  as "expected the note, got undefined" and hides the real cause. */
function noteOf(r: ProbeResult, nested?: string): string | null {
  const v = resultOf(r, nested).capacityBasisNote;
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Returns null when `warnings` is not an array AT ALL, so RA-5/RA-6 report
 *  "channel absent" separately from "wrong length" — the two must never look
 *  alike (donor: 462's warningsOf at :141-145). */
function warningsOf(r: ProbeResult): string[] | null {
  const w = resultOf(r).warnings;
  return Array.isArray(w) ? (w as string[]) : null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 300)}`;
}

function bail(): never {
  console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
  process.exit(1);
}

/* ── RA-8's ported scanner. Copied VERBATIM from D-2
 * (dcsc-standard-attribution-guard.test.ts:114-126) — same three patterns, same
 * `g` flags, same LAZY windows, same window-scoped negation, same `m.index + 1`
 * restart. A non-global regex or a line-scoped negation is the documented way
 * to get this wrong (SCOPING point 3). Frames, never bare tokens: a chunk hash
 * can contain "485" and this job is REQUIRED. See the header for why this leg
 * is a tripwire rather than a strong scan. ─────────────────────────────────── */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];

/** Applied to the MATCHED WINDOW only, never the whole line — a negation
 *  elsewhere must not launder a real attribution (guard test :127-128). */
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Every un-negated attribution match in `text`, reported with its window.
 *  Regexes are cloned because `lastIndex` is mutated and the patterns are
 *  shared (donor: verify-ebatt-463-dcsc-attribution-runtime.ts:255-270). */
function attributionHits(where: string, text: string): string[] {
  const hits: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const [pattern, label] of ATTRIBUTION_PATTERNS) {
      const scanner = new RegExp(pattern.source, pattern.flags);
      let m: RegExpExecArray | null;
      while ((m = scanner.exec(line)) !== null) {
        if (!NEGATION.test(m[0])) {
          hits.push(`${where}:${i + 1} [${label}] matched ${JSON.stringify(m[0])}`);
        }
        scanner.lastIndex = m.index + 1; // overlapping restart — strictly increasing
      }
    }
  });
  return hits;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-466 DCSC capacity design-aid disclosure against ${BASE_URL}`,
  );

  // ── RA-1: precondition, before any network call. Not a skip — the EBATT-340
  // seed step guarantees this name or fails the job (#785), so an absence here
  // is a broken job. Reported on RA-1's line and bails immediately, so the
  // seven remaining legs cannot report a misleading 401 cascade.
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  if (!sessionPresent) {
    check(
      "RA-1: E2E_SESSION_COOKIE present (seeded by EBATT-340)",
      false,
      "E2E_SESSION_COOKIE absent — the EBATT-340 seed step did not export it; " +
        "both DCSC routes are authenticateRequest with NO anon path " +
        "(calculate/route.ts:38, recommend/route.ts:53), so every leg would " +
        "401. This is a broken job, not a legitimate skip.",
    );
    bail();
  }
  check("RA-1: E2E_SESSION_COOKIE present (seeded by EBATT-340)", true, "");
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

  const inTable = await post(CALCULATE_PATH, bodyAt(IN_TABLE_DEGREES_C), cookie);
  const subFloor = await post(CALCULATE_PATH, bodyAt(SUB_FLOOR_DEGREES_C), cookie);
  const recommend = await post(RECOMMEND_PATH, recommendBody(), cookie);

  // ── RA-2: the arithmetic actually ran on the edge. A 401 means the cookie did
  // not authenticate; a 400 means the body drifted from the schema; a 500 is the
  // #304 class this whole gate exists to catch.
  check(
    `RA-2: POST ${CALCULATE_PATH} at ${IN_TABLE_DEGREES_C} °C → 2xx (not 401 cookie, not 400 schema, not 500)`,
    inTable.status >= 200 && inTable.status < 300,
    slice(inTable),
  );

  // ── RA-3: the disclosure is on the wire at all. engine.ts:110 sets it
  // unconditionally, so a null here means the field never reached the edge.
  const note = noteOf(inTable);
  check(
    `RA-3: result.capacityBasisNote is a non-empty string containing ${JSON.stringify(NEEDLE_DESIGN_AID)} (reference-only-parameters.ts:69-70 — hardcoded, NOT imported)`,
    note !== null && note.toLowerCase().includes(NEEDLE_DESIGN_AID),
    note === null
      ? `capacityBasisNote is ${JSON.stringify(resultOf(inTable).capacityBasisNote)} (typeof ${typeof resultOf(inTable).capacityBasisNote}); ${slice(inTable)}`
      : `observed ${JSON.stringify(note)}`,
  );

  // ── RA-4: BOTH halves of the owner's ruling. "Design aid only" without
  // "not the procurement figure" is a truncated disclosure, and it must fail
  // here rather than ride through on RA-3.
  check(
    `RA-4: the same string also contains ${JSON.stringify(NEEDLE_NOT_PROCUREMENT)} (both halves of the ADR-017 (e) ruling — a truncated note fails)`,
    note !== null && note.toLowerCase().includes(NEEDLE_NOT_PROCUREMENT),
    note === null ? "capacityBasisNote absent (see RA-3)" : `observed ${JSON.stringify(note)}`,
  );

  // ── RA-5: the note is present while the warnings channel is EMPTY. Half of
  // the D8(a) fence: it proves the disclosure does not ride on A02's
  // conditional temperature-warning channel.
  const inTableWarnings = warningsOf(inTable);
  check(
    `RA-5: at ${IN_TABLE_DEGREES_C} °C the note is present while result.warnings is an EMPTY array (the disclosure is static, not routed through the conditional warning channel)`,
    note !== null && inTableWarnings !== null && inTableWarnings.length === 0,
    inTableWarnings === null
      ? `result.warnings is NOT AN ARRAY — channel absent, not merely empty: ${JSON.stringify(resultOf(inTable).warnings)}; ${slice(inTable)}`
      : `warnings.length=${inTableWarnings.length} ${JSON.stringify(inTableWarnings).slice(0, 200)}; note=${JSON.stringify(note)}`,
  );

  // ── RA-6: THE D8(a) RUNTIME FENCE. Same body, sub-floor temperature, so the
  // clamp notice fires and warnings has exactly one entry — and the note must
  // be BYTE-IDENTICAL to RA-3's. This compares two LIVE responses to each
  // other, so it needs no imported constant. A build that emitted the note only
  // alongside a warning, or reworded it under one, fails here and nowhere else.
  const subFloorNote = noteOf(subFloor);
  const subFloorWarnings = warningsOf(subFloor);
  const subFloorOk =
    subFloor.status >= 200 &&
    subFloor.status < 300 &&
    note !== null &&
    subFloorNote === note &&
    subFloorWarnings !== null &&
    subFloorWarnings.length === 1;
  check(
    `RA-6: at ${SUB_FLOOR_DEGREES_C} °C (below the ${TABLE_FLOOR_DEGREES_C} °C table floor, tables.ts:252) → 2xx, capacityBasisNote BYTE-IDENTICAL to RA-3's, warnings.length === 1`,
    subFloorOk,
    subFloorWarnings === null
      ? `result.warnings is NOT AN ARRAY — channel absent, not merely wrong-length: ${JSON.stringify(resultOf(subFloor).warnings)}; ${slice(subFloor)}`
      : `warnings.length=${subFloorWarnings.length}; ${IN_TABLE_DEGREES_C} °C note=${JSON.stringify(note)} vs ${SUB_FLOOR_DEGREES_C} °C note=${JSON.stringify(subFloorNote)}; ${slice(subFloor)}`,
  );

  // ── RA-7: §4.4's whole-object spread survives on a SECOND route, one level
  // deeper. Asserts ONLY 2xx plus the nested note: `recommendation.cheapest`
  // and `.smallest` are legitimately null on an unseeded catalog and the route
  // still returns 2xx with a full `requirement` (recommend/route.ts:84-128,
  // computeDcSystemDemand runs before any D1 read), so asserting on them would
  // make this leg fail for a reason that has nothing to do with the disclosure.
  const recommendNote = noteOf(recommend, "requirement");
  check(
    `RA-7: POST ${RECOMMEND_PATH} → 2xx and result.requirement.capacityBasisNote identical to RA-3's (the disclosure survives the whole-object spread on a second route)`,
    recommend.status >= 200 &&
      recommend.status < 300 &&
      note !== null &&
      recommendNote === note,
    `${slice(recommend)}; requirement.capacityBasisNote=${JSON.stringify(recommendNote)} vs calculate's ${JSON.stringify(note)}`,
  );

  // ── RA-8: no un-negated attribution frame on either body. A TRIPWIRE, not a
  // strong scan — see the header. Both bodies scanned are the 25 °C ones; the
  // −5 °C body is deliberately excluded because its clamp notice quotes
  // "IEEE 485-2020 Table 1" as legitimate prose, which is A02's contract to
  // define and not this leg's to police.
  const hits = [
    ...attributionHits("calculate", inTable.text),
    ...attributionHits("recommend", recommend.text),
  ];
  check(
    "RA-8: no un-negated attribution frame in either 25 °C response body (D-2's three patterns ported verbatim; a REGRESSION TRIPWIRE — low power against JSON, see the file header)",
    hits.length === 0,
    hits.join(" | "),
  );

  if (failures.length > 0) bail();
  console.log(
    "\n[§8.A] all EBATT-466 DCSC design-aid disclosure assertions passed.",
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
