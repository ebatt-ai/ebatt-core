/**
 * EBATT-465 §8.A runtime acceptance (Sprint 5, FINAL) — the DCSC capacity
 * rating factor as a piecewise-linear curve, observed on a real Workers preview.
 *
 * Sprints 1-4 replaced the ported four-step band lookup with a four-anchor
 * piecewise-linear curve (CAPACITY_RATING_KNOTS, tables.ts:92-97), registered
 * the 62 fixtures that move, and closed the load-selection question — all
 * pinned only by vitest, which MOCKS the Workers runtime.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done: the Design
 * Studio drawings-500 (#304) passed every mock and 500'd on the live Worker.
 * This probe POSTs to a REAL preview at nine durations plus one out-of-domain
 * duration and asserts what the deployed edge returns.
 *
 * NO CONSTANT IS IMPORTED FROM THE ENGINE, deliberately twice over: tables.ts:8
 * carries `import "server-only"` (which throws outside a react-server
 * condition), AND a probe importing the constant it asserts proves only that
 * the constant equals itself, saying nothing about what the Worker computed. So
 * every expected value below is hardcoded and cited to its source line. If the
 * edge disagrees, that is a FINDING — do NOT edit a literal to match the edge
 * (SPEC §8.A states this twice). In particular a 1440-minute reading of
 * 1.198738 means reading (b) of D12 shipped, which is an OWNER-RULING REVERSAL
 * (ADR-017 (c.3), ruled (a) on 2026-09-03) and an escalation, not a pin to fix.
 * `SESSION_CONFIG` IS imported, but it is request plumbing (a cookie name),
 * never an asserted value.
 *
 * THE LEG THAT IS NOT A RESTATEMENT OF THE UNIT PINS: RA-6/RA-7/RA-8 read
 * `optimumBatteryCapacityAh` off TWO responses differing only in
 * `loads[0].durationMinutes` and assert the ruling's property directly — a
 * longer duty needs MORE capacity. Under the retired step table a duty moving
 * from 180 to 180.1 minutes DROPPED required capacity by 8.282 %; that is the
 * defect ADR-017 (c.3) rules on. These three must never be re-expressed as
 * factor literals — reading the sized capacity off deployed output is the leg.
 *
 * AUTHENTICATION. Like the EBATT-462/463 DCSC probes (and unlike the ieee485
 * ones, whose route allows anon), the DCSC calculate route is strict
 * `authenticateRequest` with no anon path (calculate/route.ts:38-44), so a
 * cookie-free POST is always 401. The cookie is threaded exactly as those
 * probes do: `ebatt_session=<session id>` and NO Origin header —
 * auth-middleware.ts runs the CORS check only when Origin is present, and
 * Node's fetch sends none. Keep BASE_URL on `localhost`, not `127.0.0.1`: that
 * check is a prefix match. The id comes from E2E_SESSION_COOKIE, minted by the
 * EBATT-340 seed step and exported to $GITHUB_ENV; that step hard-fails when
 * the name is missing (#785), so an absent cookie here is a BROKEN JOB, not a
 * skip — RA-1 emits FAIL and exits rather than letting ten legs report a
 * misleading 401 cascade. This route consumes NO anon calculation quota
 * (SPEC §8.A Method), so the ten POSTs below are safe to issue back to back.
 *
 * The eleven legs (SPEC §8.A):
 *   RA-1  every one of the nine base-body POSTs returns 200
 *   RA-2  480 min  → capacityRatingFactor 1.1     (top anchor; 200 of 430 fixtures)
 *   RA-3  1440 min → capacityRatingFactor 1.1     (the D12 discriminator)
 *   RA-4  240 min  → capacityRatingFactor 1.18    (max-delta group, +7.2727 %)
 *   RA-5  60/120/180 → 1.3 / 1.25 / 1.2 exactly   (anchors survive the wire)
 *   RA-6  capacity(60.1)  > capacity(60)          (3.686 % inversion gone)
 *   RA-7  capacity(120.1) > capacity(120)         (3.920 % inversion gone)
 *   RA-8  capacity(180.1) > capacity(180)         (8.282 % cliff gone)
 *   RA-9  180.1 min → factor strictly in (1.1, 1.2)  (interpolating, not re-banded)
 *   RA-10 capacityRatingFactor present and finite on every response (non-vacuity)
 *   RA-11 100 000 min → 400 validation_error, never 500 and never 200
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:dcsc-capacity-curve
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit, after the EBATT-464 step — which already sits after the
 * preview start and after the EBATT-340 seed, this probe's two ordering
 * constraints. Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/dc-systems/calculate";
const SESSION = process.env.E2E_SESSION_COOKIE;

/* ────────────────────────────────────────────────────────────────────────────
 * Expected values. Every one is re-derived from the SHIPPED knots
 * (tables.ts:92-97) by hand-evaluating capacityRatingFactorFor (tables.ts:192),
 * not copied from SPEC.md — GA-14 requires re-derivation over restatement.
 *
 *   knots: (60, 1.3) (120, 1.25) (180, 1.2) (480, 1.1)
 *   x <= 60          → 1.3            (bottom clamp)
 *   x >= 480         → 1.1            (flat to the 99 999 domain ceiling, D12(a))
 *   at a knot        → the knot's own literal, returned structurally
 *   otherwise        → lower.factor + (x - lower.d)/(upper.d - lower.d) * (upper.f - lower.f)
 *
 * All four anchors round-trip through JSON exactly, so `===` is sound for them.
 * The interpolated values below are the exact doubles that expression produces:
 *
 *   |  duration | factor               | duration x factor (∝ capacity) |
 *   |    60     | 1.3                  |  78                            |
 *   |    60.1   | 1.2999166666666666   |  78.12499166666666             |
 *   |   120     | 1.25                 | 150                            |
 *   |   120.1   | 1.2499166666666666   | 150.11499166666664             |
 *   |   180     | 1.2                  | 216                            |
 *   |   180.1   | 1.1999666666666666   | 216.11399666666665             |
 *   |   240     | 1.18                 | 283.2                          |
 *   |   480     | 1.1                  | 528                            |
 *   |  1440     | 1.1                  | 1584.0000000000002             |
 *
 * optimumBatteryCapacityAh is (designEnergyDemandWh x aging x temperature x
 * capacityRatingFactor) / (voltage x DoD) (engine.ts:81-85) and
 * designEnergyDemandWh is linear in duration (engine.ts:73-77), so with every
 * other input held fixed capacity ∝ duration x factor — which is why the three
 * products in the fourth column being strictly increasing is exactly what
 * RA-6/RA-7/RA-8 assert on the live edge.
 * ──────────────────────────────────────────────────────────────────────────── */

/** tables.ts:96 — the top knot, held flat to the ceiling (D12(a), owner-ruled). */
const TOP_ANCHOR_MINUTES = 480;
const TOP_ANCHOR_FACTOR = 1.1;

/** Well past the top knot but inside the 99 999 domain (dc-system-schemas.ts:24).
 *  1.1 here proves reading (a); 1.198738 would mean (b) shipped. */
const FLAT_TAIL_MINUTES = 1440;

/** Interpolated on the 180 → 480 segment. The max-delta fixture group: +7.2727 %
 *  against the retired step table's 1.1. */
const MAX_DELTA_MINUTES = 240;
const MAX_DELTA_FACTOR = 1.18;

/** tables.ts:93-95 — the three lower knots, each returned as its own literal. */
const KNOT_ANCHORS = [
  { durationMinutes: 60, factor: 1.3 },
  { durationMinutes: 120, factor: 1.25 },
  { durationMinutes: 180, factor: 1.2 },
] as const;

/** The three inversion pairs. `after` is 0.1 min past the knot at `before`;
 *  under the retired step table the factor fell off a cliff there and the sized
 *  capacity DROPPED. `dropPercent` is the historical drop, quoted in the leg
 *  name so a CI log says what the leg is defending. */
const INVERSION_PAIRS = [
  { leg: "RA-6", before: 60, after: 60.1, dropPercent: "3.686" },
  { leg: "RA-7", before: 120, after: 120.1, dropPercent: "3.920" },
  { leg: "RA-8", before: 180, after: 180.1, dropPercent: "8.282" },
] as const;

/** RA-9's open interval. 180.1 must interpolate strictly between the 480-min
 *  and 180-min anchors — a re-banded step would land exactly on one of them. */
const INTERPOLATED_MINUTES = 180.1;

/** RA-11: one past the schema ceiling (dc-system-schemas.ts:24,
 *  `positive().max(99_999)`), so zod rejects and route.ts:53-64 answers 400. */
const OUT_OF_DOMAIN_MINUTES = 100_000;

/** Every duration the nine base-body POSTs use, in issue order. */
const BASE_DURATIONS = [60, 60.1, 120, 120.1, 180, 180.1, 240, 480, 1440] as const;

/** The spec's production case in wire form — 500 W continuous at 48 V, 25 °C,
 *  75 % DoD, 10 % recharge, no growth and no margin. Field names from
 *  dcSystemCalculateInputSchema (dc-system-schemas.ts:30-47); its :43-46 refine
 *  requires EXACTLY ONE continuous load, and 25 °C is a tabulated value
 *  (:12), so no temperature clamp notice fires to confound a leg. Only
 *  `loads[0].durationMinutes` varies across the ten POSTs — engine.ts:64 keys
 *  the factor on the first (and only) continuous load. */
const BASE_BODY = {
  nominalBatteryVoltage: 48,
  futureGrowthContingencyPercent: 0,
  designMarginPercent: 0,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  batteryTemperatureDegreesC: 25,
} as const;

const bodyAt = (durationMinutes: number): Record<string, unknown> => ({
  ...BASE_BODY,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes }],
});

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One authenticated POST. `retries` stays at the probeFetch default of 0 —
 *  the house convention for every probe in this job. */
async function post(body: unknown, cookie: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-465 DCSC capacity curve POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `requirement`: apiSuccess emits
 *  `{ success, result, metadata }` (response.ts:32-47) and the route passes the
 *  demand result straight through (calculate/route.ts:69-73). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  const result = (r.body as { result?: unknown })?.result;
  return result && typeof result === "object"
    ? (result as Record<string, unknown>)
    : {};
}

/** Returns null when the field is absent or not a finite number, so a leg can
 *  report "field missing" separately from "wrong value" — otherwise a 401 reads
 *  as "expected 1.1, got undefined" and hides the real cause. */
function numberField(r: ProbeResult, field: string): number | null {
  const v = resultOf(r)[field];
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
    `[§8.A] EBATT-465 DCSC capacity rating factor curve against ${BASE_URL}`,
  );

  // ── Precondition, before any network call. Not a skip — the EBATT-340 seed
  // step guarantees this name or fails the job (#785), so an absence here is a
  // broken job. It is reported ON RA-1's line and bails immediately, so the ten
  // remaining legs cannot report a misleading 401 cascade.
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  if (!sessionPresent) {
    check(
      "RA-1: E2E_SESSION_COOKIE present (seeded by EBATT-340) then nine POSTs → 200",
      false,
      "E2E_SESSION_COOKIE absent — the DCSC calculate route is authenticateRequest " +
        "with NO anon path (calculate/route.ts:38-44), so every leg would 401. " +
        "This is a broken seed step, not a legitimate skip.",
    );
    bail();
  }
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

  // Nine POSTs on the same base body, sequential, varying only the duration.
  // Every leg below re-reads one of these; RA-11 issues the tenth.
  const responses = new Map<number, ProbeResult>();
  for (const durationMinutes of BASE_DURATIONS) {
    responses.set(durationMinutes, await post(bodyAt(durationMinutes), cookie));
  }
  const at = (durationMinutes: number): ProbeResult => {
    const r = responses.get(durationMinutes);
    /* istanbul ignore next — every lookup below uses a BASE_DURATIONS member. */
    if (!r) throw new Error(`no response recorded for ${durationMinutes} min`);
    return r;
  };
  const factorAt = (durationMinutes: number): number | null =>
    numberField(at(durationMinutes), "capacityRatingFactor");
  const capacityAt = (durationMinutes: number): number | null =>
    numberField(at(durationMinutes), "optimumBatteryCapacityAh");

  // ── RA-1: the arithmetic actually ran on the edge. A 401 means the cookie did
  // not authenticate; a 400 means the body drifted from the schema; a 429 means
  // a quota this route is not supposed to consume; a 500 is the #304 class this
  // whole gate exists to catch. Named per-duration in the detail so a CI log
  // reports the cause, not the symptom.
  const nonOk = BASE_DURATIONS.filter((d) => {
    const s = at(d).status;
    return s < 200 || s >= 300;
  });
  check(
    `RA-1: all ${BASE_DURATIONS.length} base-body POSTs → 2xx (not 401 cookie, not 400 schema, not 429 quota, not 500)`,
    nonOk.length === 0,
    nonOk.map((d) => `${d} min: ${slice(at(d))}`).join(" | "),
  );

  // ── RA-2: the top anchor, live. 200 of the 430 golden fixtures sit at or past
  // 480 min and are UNCHANGED by this spec; a different value here means the
  // production case moved, which the ruling does not authorise.
  check(
    `RA-2: ${TOP_ANCHOR_MINUTES} min → capacityRatingFactor === ${TOP_ANCHOR_FACTOR} (top knot, tables.ts:96 — the production case, unchanged)`,
    factorAt(TOP_ANCHOR_MINUTES) === TOP_ANCHOR_FACTOR,
    `got ${JSON.stringify(factorAt(TOP_ANCHOR_MINUTES))}; ${slice(at(TOP_ANCHOR_MINUTES))}`,
  );

  // ── RA-3: THE D12 DISCRIMINATOR. Past the top knot the curve is FLAT to the
  // 99 999-minute domain ceiling — the two are different things (tables.ts:99-102,
  // capacityRatingFactorFor's `>= last` clamp). Reading (b) would extrapolate the
  // 180→480 slope and return 1.198738 here. The owner ruled (a) on 2026-09-03
  // (ADR-017 (c.3), spec GA-8): a 1.198738 reading is a RULING REVERSAL to
  // escalate, never a literal to adjust.
  check(
    `RA-3: ${FLAT_TAIL_MINUTES} min → capacityRatingFactor === ${TOP_ANCHOR_FACTOR} (flat past the top knot; 1.198738 here would mean D12 reading (b) shipped — escalate, do NOT edit this literal)`,
    factorAt(FLAT_TAIL_MINUTES) === TOP_ANCHOR_FACTOR,
    `got ${JSON.stringify(factorAt(FLAT_TAIL_MINUTES))}; ${slice(at(FLAT_TAIL_MINUTES))}`,
  );

  // ── RA-4: the largest fixture movement in the corpus. Interpolated on the
  // 180 → 480 segment: 1.2 + (240-180)/300 * (1.1-1.2) = 1.18, which is +7.2727 %
  // against the retired step table's 1.1 for this duty. 8 fixtures.
  check(
    `RA-4: ${MAX_DELTA_MINUTES} min → capacityRatingFactor === ${MAX_DELTA_FACTOR} (interpolated on the 180→480 segment; +7.2727 % vs the retired step table)`,
    factorAt(MAX_DELTA_MINUTES) === MAX_DELTA_FACTOR,
    `got ${JSON.stringify(factorAt(MAX_DELTA_MINUTES))}; ${slice(at(MAX_DELTA_MINUTES))}`,
  );

  // ── RA-5: the three lower anchors survive the wire byte-exact. The curve is
  // required to reproduce the ported table AT the knots — only between them does
  // it move — so any drift here is a knot-table regression, not a rounding story.
  const knotMisses = KNOT_ANCHORS.filter(
    (k) => factorAt(k.durationMinutes) !== k.factor,
  );
  check(
    `RA-5: ${KNOT_ANCHORS.map((k) => `${k.durationMinutes}→${k.factor}`).join(", ")} each exactly (tables.ts:93-95)`,
    knotMisses.length === 0,
    knotMisses
      .map(
        (k) =>
          `${k.durationMinutes} min: expected ${k.factor}, got ${JSON.stringify(factorAt(k.durationMinutes))}`,
      )
      .join(" | "),
  );

  // ── RA-6/RA-7/RA-8: THE LEGS THAT ARE NOT A RESTATEMENT OF THE UNIT PINS.
  // Two responses differing ONLY in duration, compared on the SIZED CAPACITY the
  // user is quoted. Under the retired step table each pair inverted — 0.1 minute
  // more duty, materially LESS battery — and RA-8's 8.282 % is the ruling's worst
  // case. Deliberately NOT re-expressed as factor literals: reading
  // optimumBatteryCapacityAh off deployed output is the whole point of the leg.
  for (const pair of INVERSION_PAIRS) {
    const beforeAh = capacityAt(pair.before);
    const afterAh = capacityAt(pair.after);
    const bothNumeric = beforeAh !== null && afterAh !== null;
    check(
      `${pair.leg}: optimumBatteryCapacityAh(${pair.after} min) > (${pair.before} min) — the ${pair.dropPercent} % inversion is gone`,
      bothNumeric && afterAh > beforeAh,
      bothNumeric
        ? `got ${afterAh} vs ${beforeAh} (delta ${afterAh - beforeAh}); a longer duty must never need LESS capacity`
        : `optimumBatteryCapacityAh not a finite number on one or both responses: ` +
          `${JSON.stringify(beforeAh)} / ${JSON.stringify(afterAh)}; ` +
          `${slice(at(pair.before))} | ${slice(at(pair.after))}`,
    );
  }

  // ── RA-9: strictly interpolating, not merely re-banded. A step table with new
  // edges could satisfy RA-6/RA-7/RA-8 by returning a knot literal here; an open
  // interval cannot be satisfied that way. Expected 1.1999666666666666 —
  // asserted as a RANGE, not that double, so the leg survives a knot edit that
  // the ruling permits while still failing any step-shaped implementation.
  const interpolated = factorAt(INTERPOLATED_MINUTES);
  check(
    `RA-9: ${INTERPOLATED_MINUTES} min → capacityRatingFactor strictly between ${TOP_ANCHOR_FACTOR} and ${KNOT_ANCHORS[2].factor} (interpolating, not a re-banded step)`,
    interpolated !== null &&
      interpolated > TOP_ANCHOR_FACTOR &&
      interpolated < KNOT_ANCHORS[2].factor,
    `got ${JSON.stringify(interpolated)}; ${slice(at(INTERPOLATED_MINUTES))}`,
  );

  // ── RA-10: NON-VACUITY. Every leg above reads `capacityRatingFactor` or a
  // capacity derived from it; a build that dropped the field from the wire
  // contract would make several of them fail with a confusing "got undefined"
  // rather than saying the field is gone. This is also the field both read-back
  // surfaces render (DcRecommendationCards.tsx, DcSystemConfigReportPDF.tsx).
  const missingField = BASE_DURATIONS.filter((d) => factorAt(d) === null);
  check(
    `RA-10: result.capacityRatingFactor present and a finite number on all ${BASE_DURATIONS.length} responses (the field both read-back surfaces render)`,
    missingField.length === 0,
    missingField
      .map(
        (d) =>
          `${d} min: ${JSON.stringify(resultOf(at(d)).capacityRatingFactor)}`,
      )
      .join(" | "),
  );

  // ── RA-11: the tenth POST — the domain ceiling at the edge. 100 000 min is one
  // past dc-system-schemas.ts:24's `.max(99_999)`, so zod rejects and
  // calculate/route.ts:53-64 answers 400. It must fail on a 500 (the #304 class:
  // an engine throw escaping as a server error) AND on a 200 (the ceiling
  // silently removed). `error.type`, NEVER `error.code` — the shipped envelope
  // has no `code` key (response.ts:61-96); the 463 probe carries the same
  // invariant at :392-400.
  const overDomain = await post(bodyAt(OUT_OF_DOMAIN_MINUTES), cookie);
  const errorType = (overDomain.body as { error?: { type?: unknown } })?.error
    ?.type;
  check(
    `RA-11: ${OUT_OF_DOMAIN_MINUTES} min → 400 with error.type === "validation_error" (never 500, never 200 — the domain ceiling holds)`,
    overDomain.status === 400 && errorType === "validation_error",
    `${slice(overDomain)}; error.type=${JSON.stringify(errorType)} ` +
      "(the envelope has NO `code` key — response.ts:61-96)",
  );

  if (failures.length > 0) bail();
  console.log("\n[§8.A] all EBATT-465 DCSC capacity curve assertions passed.");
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
