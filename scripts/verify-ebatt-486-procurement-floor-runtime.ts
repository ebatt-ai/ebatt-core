/**
 * EBATT-486 §8.A runtime acceptance (Sprint 4, FINAL) — the PRD §9.2 procurement
 * floor, observed on a real Workers preview.
 *
 * WHAT THIS PROBE PROVES. Sprint 3 added PROCUREMENT_FLOOR_WARNING, rendered by
 * the Add Charger drawer when the DCSC's computed requirement falls strictly
 * below the IEEE 485 figure (AddChargerPanel.tsx:134-135). That condition reads
 * ONE number off the wire — `result.requirement.optimumBatteryCapacityAh` from
 * POST /api/v1/dc-systems/recommend. This probe proves, against a real edge with
 * real seeded catalogue data, that (a) the route answers 200 for two legal
 * bodies, (b) that field is on the wire as a finite number, and (c) the
 * sub-floor branch is REACHABLE — two legal bodies land on opposite sides of a
 * threshold. That last point is the one no mock can establish, and it is the
 * whole reason Sprint 3's warning is not dead code.
 *
 * WHAT IT DOES NOT PROVE — do not cite it otherwise (#304). This probe observes
 * the DCSC RECOMMEND ROUTE and nothing else. It NEVER sees the Add Charger
 * drawer: that drawer is a client React component inside a `Modal`, behind an
 * auth gate, mounted only on user interaction, so its rendered text is in no
 * document a browser-free probe can fetch, and chunk scanning is rejected
 * house-wide (verify-ebatt-483-accuracy-notice-runtime.ts:17-31). No probe in
 * this repository asserts on rendered React output. The drawer's rendered copy —
 * the procurement-figure line, the DESIGN_AID_NOTE disclosure, and the sub-floor
 * warning's presence AND absence, including the strict-`<` boundary at exact
 * equality — is discharged by the NINE cases of
 * src/components/tools/__tests__/add-charger-procurement-truth.test.tsx, NOT by
 * this file. Those cases are descriptively named and UNNUMBERED; SPEC §8.A's
 * "cases 1-10" and §10's "Cases 6-12" are both stale, so this header cites the
 * suite by PATH and count. Citing case numbers that do not exist would itself be
 * a Claim<->Effect Parity defect (.claude/rules/quality-gates.md).
 *
 * IEEE485_FIGURE IS A THRESHOLD, NOT AN EXPECTED VALUE — read this before
 * trusting RA-4. The real drawer compares the DCSC requirement against the IEEE
 * 485 sizing result the user actually computed (`prefill.requiredCapacityAh`),
 * which is not an output of this route and cannot be obtained here. So the
 * literal below is a PROBE-LOCAL straddling threshold, chosen after computing
 * what the two bodies produce, not a figure re-derived from the standard. That
 * choice is deliberate and is NOT a breach of expected-value discipline: that
 * rule governs literals the edge is asserted to REPRODUCE (RA-6's note text),
 * not a threshold used to demonstrate that two branches are both reachable.
 * What RA-4 detects is DRIFT — if the engine changes so both bodies land on the
 * same side, or the two converge, RA-4 goes red. It does NOT validate the IEEE
 * 485 figure itself, and no handoff or as-built may word it as if it did.
 *
 * NO ABSOLUTE Ah VALUE IS PINNED HERE, deliberately. The Sprint 4 plan quotes
 * ~665.6 Ah for the HIGH body from verify-dc-recommend-runtime.ts:76. That
 * figure is PRE-ADR-017 (c.3): the capacity-rating factor became a piecewise-
 * linear curve (tables.ts:92-97, guarded by dc-system-band-notation.test.ts:113
 * — 90 min -> 1.275), which moves the 300-minute factor 1.1 -> 1.16 and the HIGH
 * body with it, to ~701.9 Ah. That sibling script is off-registry so its
 * staleness cannot red CI; it is recorded here so the next reader does not paste
 * 665.6 into an assertion. Pinning either number would make this probe rot on
 * the next legitimate curve ruling while proving nothing RA-4 does not already
 * prove. The two approximations below are arithmetic from tables.ts + engine.ts,
 * shown as orientation for the threshold, and are asserted by nothing.
 *
 * AUTHENTICATION. The recommend route is STRICT authenticateRequest with no anon
 * path (recommend/route.ts:53-58) — a cookie-free POST is always 401. The cookie
 * is threaded exactly as the EBATT-462 probe does against the sibling calculate
 * route (verify-ebatt-462-dcsc-temperature-runtime.ts:182): `ebatt_session=<id>`
 * and NO Origin header — auth-middleware.ts runs the CORS check only when Origin
 * is present, and Node's fetch sends none. Keep BASE_URL on `localhost`, not
 * `127.0.0.1`: that check is a prefix match. The id comes from
 * E2E_SESSION_COOKIE, minted by the EBATT-340 seed step and exported to
 * $GITHUB_ENV, which hard-fails when the name is missing (#785) — so an absent
 * cookie here is a BROKEN JOB, not a skip. RA-1 emits FAIL and exits rather than
 * letting the later legs report a misleading 401 cascade.
 *
 * SESSION_CONFIG is imported, but it is request plumbing (a cookie name), never
 * an asserted value. RA-6's note literal is HARDCODED, never imported from src/
 * (the probe convention, verify-ebatt-466-dcsc-design-aid-runtime.ts:308): a
 * probe importing the constant it asserts proves only that the constant equals
 * itself. Its em dash is U+2014, not a hyphen
 * (reference-only-parameters.ts:69-70). If the edge disagrees with it, that is a
 * FINDING — do NOT edit the literal to match the edge (SPEC §9).
 *
 * NOTHING IS ASSERTED ABOUT `result.recommendation`. `requirement` is computed
 * and returned INDEPENDENTLY of catalogue selection (recommend/route.ts:82-127),
 * so `recommendation.cheapest` / `.smallest` may legitimately be null inside a
 * 200 when no catalogue system matches. Every leg below reads `requirement`
 * only; a leg on `cheapest` would redden on a catalogue change that has nothing
 * to do with this spec.
 *
 * Leg numbering vs the Sprint 4 plan: the plan's five assertions are emitted as
 * six legs, because the seeded-cookie precondition is split out as its own
 * failing leg exactly as the EBATT-462 donor does (plan RA-1 -> RA-1 + RA-2;
 * plan RA-2 -> RA-3; plan RA-3 -> RA-4; plan RA-4 -> RA-5; plan RA-5 -> RA-6).
 * This also makes the workflow comment's "RA-1 treats an absent cookie as a
 * broken job" literally true of the shipped file.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:procurement-floor
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressor of any
 * kind) in this same commit, after the EBATT-485 step — which already sits after
 * the preview start and after the EBATT-340 seed, this probe's two ordering
 * constraints. Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** 8788, matching the port CI starts the preview on and the default every
 *  sibling probe in this job carries. */
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/dc-systems/recommend";
const SESSION = process.env.E2E_SESSION_COOKIE;

/**
 * The straddling threshold, Ah. See the scope note in the header: probe-local,
 * chosen to sit between the two bodies below with a wide margin on each side
 * (~3.2x above LOW, ~1.75x below HIGH), NOT re-derived from IEEE 485.
 */
const IEEE485_FIGURE = 400;

/**
 * RA-6's expected note, byte-exact, em dash U+2014
 * (src/lib/calculations/shared/reference-only-parameters.ts:69-70). Hardcoded,
 * NOT imported — see the header.
 */
const DESIGN_AID_NOTE_LITERAL =
  "Design aid only — not the procurement figure. Procure against the IEEE 485 sizing result.";

/**
 * Wire shape per dcSystemRecommendInputSchema (src/lib/dc-systems/schemas.ts):
 * the calculation nests one level under `calculation`. The `/calculate` bodies
 * the sibling probes use are NOT directly reusable here.
 *
 * Schema bounds a violation of which is a 400, not a 500, and would redden RA-2
 * for the wrong reason (dc-system-schemas.ts:12,29-46):
 * batteryTemperatureDegreesC must be one of [-5,0,5,10,15,20,25,30,35] (exact
 * lookup, no interpolation); EXACTLY ONE load may carry isContinuous: true;
 * powerWatts in (0, 10_000_000]; durationMinutes in (0, 99_999].
 */
const SHARED_INPUT = {
  nominalBatteryVoltage: 108,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
} as const;

/**
 * HIGH body — the proven /recommend fixture (verify-dc-recommend-runtime.ts:41-54)
 * verbatim: -5 °C, 5 kW continuous for 300 min, 8 kW non-continuous for 1 min.
 * engine.ts:80-91 puts it at
 * (25133.33 x 1.2 x 1.25 x 1.3 x 1.16) / (108 x 0.75) ~= 701.9 Ah — orientation
 * only, asserted by nothing (see the header's no-absolute-pin note).
 */
const HIGH_BODY = {
  calculation: {
    ...SHARED_INPUT,
    batteryTemperatureDegreesC: -5,
    loads: [
      { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
      { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
    ],
  },
  landedCostCurrency: "USD",
} as const;

/**
 * LOW body — the SAME fixture with two independent capacity knobs turned down,
 * so the difference cannot be an artefact of one factor:
 *   - 25 °C instead of -5 °C: correction factor 1.0 instead of 1.3 (tables.ts:44,50);
 *   - continuous duration 60 min instead of 300: divides the energy demand by
 *     five (engine.ts:80-83), partly offset by the capacity-rating factor rising
 *     1.16 -> 1.3 (CAPACITY_RATING_KNOTS, tables.ts:92-97).
 * Net: (5133.33 x 1.2 x 1.25 x 1.0 x 1.3) / (108 x 0.75) ~= 123.6 Ah —
 * orientation only, asserted by nothing.
 */
const LOW_BODY = {
  calculation: {
    ...SHARED_INPUT,
    batteryTemperatureDegreesC: 25,
    loads: [
      { isContinuous: true, powerWatts: 5000, durationMinutes: 60 },
      { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
    ],
  },
  landedCostCurrency: "USD",
} as const;

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One authenticated POST. `retries` stays at probeFetch's default of 0
 *  (scripts/lib/probe-fetch.ts:42-43) — POST is non-idempotent and the house
 *  convention for every probe in this job is no retry. Do not "fix" that. */
async function post(body: unknown, cookie: string, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    { label: `§8.A EBATT-486 recommend POST (${label})` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** apiSuccess emits `{ success, result, metadata }` (response.ts). On /recommend
 *  the engine output sits ONE LEVEL DEEPER, under `result.requirement`
 *  (recommend/route.ts:116-118) — unlike /calculate, where it IS `result`. */
function requirementOf(r: ProbeResult): Record<string, unknown> {
  const top = (r.body as { result?: unknown })?.result as
    | Record<string, unknown>
    | undefined;
  const req = top?.requirement;
  return req && typeof req === "object" ? (req as Record<string, unknown>) : {};
}

/** Returns null when the field is absent or not a finite number, so a leg can
 *  report "field missing" separately from "wrong value" — otherwise a 401 reads
 *  as "expected a number, got undefined" and hides the real cause. */
function capacityOf(r: ProbeResult): number | null {
  const v = requirementOf(r).optimumBatteryCapacityAh;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

function bail(): never {
  console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
  process.exit(1);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-486 IEEE 485 procurement floor vs DCSC requirement — recommend route only, against ${BASE_URL}`,
  );

  // ── RA-1: runs before any network call. Not a skip — the EBATT-340 seed step
  // guarantees this name or fails the job (#785), so an absence here is a broken
  // job. Both a FAIL line AND a hard exit, so no later leg can report a
  // misleading 401 cascade.
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  check(
    "RA-1: E2E_SESSION_COOKIE present (seeded by the EBATT-340 step, which hard-fails on absence — #785)",
    sessionPresent,
    "absent — the recommend route is authenticateRequest with NO anon path " +
      "(recommend/route.ts:53-58), so every later leg would 401. This is a " +
      "broken seed step, not a legitimate skip.",
  );
  if (!sessionPresent) bail();
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

  // Exactly two POSTs, sequential. Every leg below re-reads one of them.
  const low = await post(LOW_BODY, cookie, "LOW");
  const high = await post(HIGH_BODY, cookie, "HIGH");

  // ── RA-2: the arithmetic actually ran on the edge, for BOTH bodies. Strictly
  // 200 — not "2xx", not "< 500". A 401 means the cookie did not authenticate; a
  // 400 means a body drifted from the schema; a 429 means the arithmetic never
  // ran; a 500 is the #304 class this whole gate exists to catch.
  check(
    `RA-2: POST ${URL_PATH} → status exactly 200 for BOTH bodies (not 401 cookie, not 400 schema, not 429, not 500)`,
    low.status === 200 && high.status === 200,
    `LOW ${slice(low)} | HIGH ${slice(high)}`,
  );

  // ── RA-3: the field the drawer's condition reads is on the wire, as a finite
  // number, on both responses. If the route stops returning it, the drawer's
  // comparison silently becomes `undefined < n` → false: a warning that can
  // never fire, and a vitest suite with a hand-made fixture would never notice.
  // This is the SPEC §0.4 failure mode, on the data side.
  const lowAh = capacityOf(low);
  const highAh = capacityOf(high);
  check(
    "RA-3: result.requirement.optimumBatteryCapacityAh is a finite number on both responses (the field AddChargerPanel.tsx:134-135 compares)",
    lowAh !== null && highAh !== null,
    `LOW ${JSON.stringify(requirementOf(low).optimumBatteryCapacityAh)} / HIGH ${JSON.stringify(requirementOf(high).optimumBatteryCapacityAh)}; ` +
      `LOW ${slice(low)} | HIGH ${slice(high)}`,
  );

  // ── RA-4: THE LEG A REVIEWER SHOULD READ FIRST. The sub-floor branch is
  // REACHABLE on a real edge: two legal bodies straddle the threshold. BOTH
  // halves are required and both are asserted here — a probe that only proved
  // the warning CAN fire could not detect a change that makes it ALWAYS fire,
  // and one that only proved the bodies differ could not detect convergence.
  // See the header: IEEE485_FIGURE is a threshold, not a derived expected value.
  const straddles =
    lowAh !== null &&
    highAh !== null &&
    lowAh < IEEE485_FIGURE &&
    highAh >= IEEE485_FIGURE &&
    lowAh !== highAh;
  check(
    `RA-4: the PRD §9.2 sub-floor condition is reachable — LOW < ${IEEE485_FIGURE} Ah ≤ HIGH, and the two differ (both branches live, no convergence)`,
    straddles,
    lowAh === null || highAh === null
      ? "one or both capacities unusable — see RA-3"
      : `LOW ${lowAh} Ah, HIGH ${highAh} Ah, threshold ${IEEE485_FIGURE} Ah: ` +
        `below=${lowAh < IEEE485_FIGURE} atOrAbove=${highAh >= IEEE485_FIGURE} differ=${lowAh !== highAh}`,
  );

  // ── RA-5: the drawer's own comparison, made here on live values, and REPORTED
  // per body — so a reviewer sees both branches exercised against the edge
  // rather than inferring them from RA-4's conjunction. Strict `<`, matching
  // AddChargerPanel.tsx:134-135: equality is NOT a violation (a requirement
  // exactly at the figure satisfies the floor, and warning there would train
  // engineers to ignore the line). The drawer's RENDERING of this branch is not
  // observed here — see the header's scope statement.
  const lowWouldWarn = lowAh !== null && lowAh < IEEE485_FIGURE;
  const highWouldWarn = highAh !== null && highAh < IEEE485_FIGURE;
  check(
    // The leg NAME states the CLAIM only; the observed values live in the detail.
    // Interpolating them into the name would make a FAIL line read as an
    // assertion its own detail contradicts — a Claim<->Effect Parity defect in
    // the probe's own output (.claude/rules/quality-gates.md).
    `RA-5: evaluating the drawer's strict \`<\` against ${IEEE485_FIGURE} Ah on the live values puts LOW in the warn branch and HIGH in the no-warn branch (both branches exercised on the edge)`,
    lowWouldWarn && !highWouldWarn,
    `LOW warns=${lowWouldWarn} (${lowAh} Ah), HIGH warns=${highWouldWarn} (${highAh} Ah), threshold ${IEEE485_FIGURE} Ah`,
  );

  // ── RA-6: the ADR-017 (e) design-aid contract is intact on the recommend
  // route. engine.ts:115 sets capacityBasisNote unconditionally and it survives
  // the spread onto `requirement`, so anything other than the exact literal
  // means the disclosure changed or never reached the edge. Byte-exact, both
  // halves: "Design aid only" without "not the procurement figure" is a
  // truncated disclosure and must fail here.
  const note = requirementOf(high).capacityBasisNote;
  check(
    "RA-6: result.requirement.capacityBasisNote === DESIGN_AID_NOTE byte-exact (reference-only-parameters.ts:69-70, em dash U+2014 — hardcoded here, NOT imported)",
    note === DESIGN_AID_NOTE_LITERAL,
    `expected ${JSON.stringify(DESIGN_AID_NOTE_LITERAL)}, observed ${JSON.stringify(note)} (typeof ${typeof note}); ${slice(high)}`,
  );

  if (failures.length > 0) bail();
  console.log("\n[§8.A] all EBATT-486 procurement-floor assertions passed.");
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
