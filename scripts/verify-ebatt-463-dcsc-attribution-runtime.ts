/**
 * EBATT-463 §8.A runtime acceptance (Sprint 3) — ADR-017 (c.1)/(c.2) for the
 * DCSC capacity rating factor, observed on a real Workers preview.
 *
 * Sprint 1 reworded the band comments and made the (c.2) notation hazard
 * executable; Sprint 2 fenced (c.1) with a source-text guard
 * (src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts). Both are
 * vitest, which MOCKS the Workers runtime, and both read SOURCE. Neither says
 * anything about what the deployed edge computes or serves.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done — the Design
 * Studio drawings-500 (#304) passed every mock and 500'd on the live Worker.
 *
 * This probe POSTs three durations to a REAL preview and GETs the rendered
 * page, asserting (a) the ported band values ship unchanged, and (b) neither
 * the machine-readable response nor the SERVER-RENDERED PAGE CHROME attributes
 * the capacity rating factor to IEEE 485. The rendered results surface is out
 * of reach of any browser-free probe on this route — see invariant 4.
 *
 * NO CONSTANT IS IMPORTED FROM THE ENGINE, deliberately twice over: tables.ts:8
 * carries `import "server-only"` (which throws outside a react-server
 * condition — measured this dispatch, not assumed), AND a probe importing the
 * constant it asserts proves only that the constant equals itself. So 1.3 /
 * 1.25 / 1.1 are hardcoded below with their tables.ts citations, after being
 * re-proved against `capacityRatingFactorFor` itself in an offline harness. If
 * the edge disagrees, that is a FINDING — do NOT edit a literal to match it.
 * `SESSION_CONFIG` IS imported, but it is request plumbing (a cookie name),
 * never an asserted value.
 *
 * THE LEGS
 *   RA-1  E2E_SESSION_COOKIE present               (fail-loud, never a skip)
 *   RA-2  authenticated POST → 2xx                 (the #304 class check)
 *   RA-3  480 min → capacityRatingFactor 1.1
 *   RA-4   90 min → capacityRatingFactor 1.275     (the (c.3) INTERPOLANT — re-pinned)
 *   RA-5   60 min → capacityRatingFactor 1.3       (inclusive band edge: `<=`, not `<`)
 *   RA-6  no attribution frame in the response JSON
 *   RA-7  unauthenticated POST → 401 + error.type  (never 500)
 *   RA-8  GET the configurator page → 200 + anchors present (RA-9's non-vacuity)
 *   RA-9  no attribution frame in the SERVER-RENDERED CHROME's stripped text
 *         (NOT the results surface — see invariant 4)
 *
 * FOUR INVARIANTS. Breaking any one turns a REQUIRED check red for a reason
 * that says nothing about the ruling:
 *
 * 1. `error.type`, NEVER `error.code`. SPEC.md:440/:534-537/:556 specify
 *    `error.code === "authentication_error"`. There is no `code` key in the
 *    envelope: apiError (src/lib/api/response.ts:61-96) emits
 *    `{ success, error: { type, message, details? }, metadata }`. The spec's
 *    form is `undefined === "…"` — permanently red. House form across ~8
 *    probes is `error.type` (verify-dc-configurator-runtime.ts:245-246).
 *
 * 2. NO `Origin` HEADER on RA-7. authenticateRequest
 *    (src/lib/api/auth-middleware.ts:91-106) returns 403, not 401, for an
 *    Origin outside the tenant allow-list, and reaches the 401 branch
 *    (:110-116) only after that check. Node's fetch sends none by default —
 *    keep it that way, and keep BASE_URL on `localhost` (prefix match at :98).
 *
 * 3. RA-9 STRIPS BEFORE IT MATCHES, and matches FRAMES, not bare tokens.
 *    Next.js serves /_next/static/chunks/<name>.<hash>.js and the hashes can
 *    contain the literal substring `485`, so a bare /IEEE|485/ ban over raw
 *    HTML is a coin-flip red. Script/style blocks and all tags go first (which
 *    also removes class/src/href attribute values), then the residue is scanned
 *    with the same three frames Sprint 2 proved against a corpus. RA-9 is
 *    therefore deliberately WEAKER than Sprint 4's Playwright DOM ban, which
 *    can safely use bare tokens because innerText carries no chunk URLs.
 *
 * 4. RA-9 READS A DIFFERENT DOCUMENT THAN SPRINT 4 WILL. It is not merely a
 *    weaker matcher over the same text (invariant 3) — it sees LESS TEXT. The
 *    whole configurator is ssr:false (CosmicDcSystemConfigurator.tsx:315-320),
 *    so the document RA-9 scans is the SERVER-RENDERED CHROME only: page.tsx's
 *    header, h1, vintage notice, JSON-LD and the site nav/footer. None of the
 *    wizard, and in particular NOT the rendered "Capacity rating factor" row
 *    (DcRecommendationCards.tsx:193), which needs both hydration and a completed
 *    calculation. RA-9 therefore CANNOT police the presentation surface where an
 *    ADR-017 (c.1) violation is most likely to be written; that is precisely the
 *    job of Sprint 4's Playwright DOM ban, which is load-bearing for §8.A and
 *    not optional. What RA-9 does buy is real and non-vacuous: the chrome is
 *    where a stray "per IEEE 485" marketing line would land, and RA-8's three
 *    anchors prove the document was actually fetched and rendered. Do not
 *    upgrade this leg's wording to imply results-surface coverage.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:dcsc-attribution
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit, after the EBATT-462 step — which already sits after the
 * preview start and after the EBATT-340 seed, this probe's two ordering
 * constraints. Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_PATH = "/api/v1/dc-systems/calculate";
const PAGE_PATH = "/tools/dc-system-configurator";
const SESSION = process.env.E2E_SESSION_COOKIE;

/** CAPACITY_RATING_KNOTS (tables.ts:92-97), top knot. Golden row 1's duration.
 *  Unchanged by EBATT-465: 480 min IS the top knot, and the curve is flat from
 *  there to the domain ceiling. */
const LONG_DURATION_MINUTES = 480;
const LONG_FACTOR = 1.1;
/** ⚠ RE-PINNED 1.25 → 1.275 by ADR-017 (c.3), owner ruling D12(a), 2026-09-03.
 *
 *  THIS IS NOT "editing a literal to match the edge" — the prohibition this
 *  file opens with (:24-25) guards against masking an UNINTENDED divergence.
 *  Here the divergence IS the ruling: EBATT-465 replaced the four-step lookup
 *  with piecewise-linear interpolation over the same four anchors, so 90 min is
 *  no longer inside a 120-min band returning 1.25 — it interpolates on the
 *  60→120 segment to 1.3 + (90-60)/(120-60) × (1.25-1.3) = 1.275 exactly.
 *
 *  Its sibling assertion was re-pinned the same way and for the same reason in
 *  EBATT-465 Sprint 3 (dc-system-band-notation.test.ts N-3/N-4, which A03 itself
 *  marked "EXPIRES WITH ADR-017 (c.3) / plan item A04 … re-pin it against the
 *  interpolated value, not delete it"). A03 wrote that expiry note on its UNIT
 *  test and not on this probe; that asymmetry is why this pin outlived the flip
 *  and turned the required ebatt-269-runtime job red on PR #881.
 *
 *  The (c.2) hazard this leg used to demonstrate — reading the predicate as
 *  `durationMinutes >= b.maxDurationMinutes` to get 1.3 at 90 min — has no live
 *  site now that the band lookup is gone. It survives as a historical record
 *  against the frozen SHIPPED_STEP_BANDS in dc-system-duration-curve.ts. */
const MID_DURATION_MINUTES = 90;
const MID_FACTOR = 1.275;
/** CAPACITY_RATING_KNOTS (tables.ts:92-97), first knot. The clamp is INCLUSIVE —
 *  tables.ts:207 returns the first knot's factor for `durationMinutes <= 60`.
 *  Unchanged by EBATT-465: 60 min IS a knot, so it returns the anchor exactly. */
const BOUNDARY_DURATION_MINUTES = 60;
const BOUNDARY_FACTOR = 1.3;

/** In-table (tables.ts:47): 20 °C is a printed row, so EBATT-462's sub-floor
 *  clamp notice does NOT fire. Fixed deliberately — that notice contains
 *  "IEEE 485-2020 Table 1", which is a CORRECT temperature attribution and has
 *  nothing to do with the capacity rating factor. Entangling it would make RA-6
 *  red for a reason ADR-017 (c.1) does not cover. */
const IN_TABLE_DEGREES_C = 20;

/** Server-rendered anchors on the configurator page — ALL THREE from the page's
 *  own SERVER component (page.tsx:70-72 h1, :80-82 vintage notice), and all
 *  three the exact set the shipped GREEN EBATT-305 browser-free probe asserts on
 *  this same route in this same job (verify-dc-configurator-runtime.ts:69-70,
 *  :195-205, under "must be in the raw HTML before any JS loads"). VINTAGE_RANGE
 *  carries EN-DASH U+2013, not an ASCII hyphen; page.tsx:77-79 byte-pins that
 *  copy for exactly this reason.
 *
 *  NOTHING FROM THE CONFIGURATOR BODY MAY BE AN ANCHOR. page.tsx:3 imports the
 *  DEFAULT export of CosmicDcSystemConfigurator, and that default export is an
 *  ssr:false wrapper — CosmicDcSystemConfigurator.tsx:315-320,
 *  `dynamic(..., { ssr: false, loading: () => null })`, whose own comment at
 *  :311-314 states the wizard body never server-renders. probeFetch's GET runs
 *  no JavaScript, so every id/label inside that subtree — `dc-env-voltage`
 *  (DcEnvironmentForm.tsx:69-72) among them — is ABSENT from this response by
 *  construction. An earlier revision listed it here; it would have failed RA-8,
 *  cascaded RA-9 into its vacuity branch, and left this REQUIRED job red on
 *  every PR. `dc-env-voltage` is reachable only after hydration, which is why
 *  the two specs that assert it are Playwright
 *  (e2e/ebatt-305-dc-configurator.runtime.spec.ts:138). */
const PAGE_ANCHORS = ["DC System Configurator", "indicative", "2019–2020"] as const;

/** The spec's production case in wire form — 500 W continuous at 48 V, 75 %
 *  DoD, no growth and no margin. Field names from dcSystemCalculateInputSchema
 *  (dc-system-schemas.ts:21-46); its :43-45 refine requires exactly one
 *  continuous load, and :24 bounds durationMinutes as positive().max(99_999),
 *  so 480 / 90 / 60 are all schema-valid. Only the duration differs between the
 *  three POSTs — engine.ts:56 keys the factor on the CONTINUOUS load. */
const BASE_BODY = {
  nominalBatteryVoltage: 48,
  batteryTemperatureDegreesC: IN_TABLE_DEGREES_C,
  futureGrowthContingencyPercent: 0,
  designMarginPercent: 0,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
} as const;

const bodyAt = (durationMinutes: number): Record<string, unknown> => ({
  ...BASE_BODY,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes }],
});

/**
 * Attribution FRAMES, re-derived from the SHIPPED Sprint 2 guard
 * (src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts:97-104), not
 * retyped from SPEC.md:260-264 — Sprint 2's reviewer required the global, lazy,
 * overlapping-restart forms and those are the corrected ones. Each requires an
 * IEEE/485/clause token within the same sentence as a capacity-rating referent.
 *
 * ONE DELIBERATE DIVERGENCE from that guard: the K_t/R_t alternatives carry a
 * LEADING `\b` here. The guard's copy has only the trailing one, so under /i it
 * also matches the "rt"/"kt" TAIL of ordinary words — Suppo|rt, Sta|rt,
 * Repo|rt, Expe|rt. That is survivable in the guard, which scans short SOURCE
 * lines; it is NOT survivable here, because visibleTextOf collapses a React SSR
 * page to essentially ONE line, so the 120-char window sweeps across unrelated
 * chrome.
 *
 * THE DEFECT IS LATENT, NOT RED ON ARRIVAL. Measured this dispatch (node,
 * visibleTextOf's collapse modelled) against the chrome this route ACTUALLY
 * server-renders — CosmicHeader at initial state plus the real Footer.tsx —
 * both forms yield 0 hits, so the `\b` changes no verdict today. It is
 * defence-in-depth, and that is the whole claim.
 *
 * Why it is still worth having: visibleTextOf collapses the page to essentially
 * one line, so the 120-char window sweeps unrelated chrome, and the un-anchored
 * form matches the "rt"/"kt" TAIL of ordinary words (Suppo|rt, Expe|rt,
 * Repo|rt, Sta|rt). The real chrome already carries such words — Footer.tsx:82
 * "Support:", and "Expert Queue" once hydrated — which miss today only on an
 * accident: `[^.\n]` cuts the window at the "." in info@ebatt.ai
 * (Footer.tsx:72) ~112 chars in, before "Support:" is reached. One rt-ending
 * word added to the SSR-visible nav or the footer link list, or one email
 * address removed, would turn this REQUIRED job red on every PR with a FAIL
 * ordering an engineer to "fix the STRING" about a nav item.
 *
 * A retracted revision of this comment claimed the un-anchored form was red on
 * arrival via CosmicHeader.tsx:178's "… IEEE 485 Sizing … Expert Queue …".
 * Neither string server-renders: CosmicHeader.tsx:1 is "use client", and React
 * renders a client component on the server with INITIAL STATE ONLY — useEffect
 * never runs there — so both sit behind falsy initial state (sizingOpen /
 * isMobileMenuOpen useState(false) at :62-63; canSeeExpertQueue false while
 * useAdminAuth is "loading"/null, useAdminAuth.ts:32-33). That was a scan of
 * the .tsx SOURCE where this probe scans SERVED HTML — the same conflation
 * diagnosed correctly for ssr:false twelve lines above. Full exchange and the
 * measurement table: docs/reviews/EBATT-463-sprint3-review-2026-09-02T17-12.md
 * ("Builder addendum — RESOLVED 2026-09-02").
 *
 * Control, same run — the anchored form loses no genuine coverage: "IEEE 485
 * defines K_t", "… defines Kt", "Capacity rating factor per IEEE 485 6.4.3" and
 * "The R_t value is taken from IEEE 485" all still HIT, while "Contact Support
 * for IEEE 485 help" and "Export the IEEE 485 report" correctly do not. The
 * guard's own copy is left untouched on purpose — it scans short source lines
 * where this cannot bite, and fixing it is a separate change with its own
 * review, not something to smuggle in.
 */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];

/** Applied to the MATCHED WINDOW only, never the whole line — a negation
 *  elsewhere must not launder a real attribution (guard test :104, and the
 *  Sprint 2 review finding that made it window-scoped in fact). */
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Every un-negated attribution match in `text`, reported with its window. The
 *  scan restarts one character after each match STARTS, not after it ends, so
 *  overlapping frames on one line are all seen; regexes are cloned because
 *  `lastIndex` is mutated and the patterns are shared (guard test :160-177). */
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

/**
 * HTML → the text a human can actually read. Invariant 3: script and style
 * blocks go INCLUDING their contents (that is where the RSC payload and the
 * chunk URLs live), then comments, then every remaining tag — which takes the
 * class/src/href attribute values with it. Entity decoding is last-in-order for
 * `&amp;` so `&amp;lt;` cannot be double-decoded into a tag.
 */
function visibleTextOf(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "\n")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "\n")
    .replace(/<!--[\s\S]*?-->/g, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&(?:#0*39|apos);/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/[^\S\n]+/g, " ");
}

interface ProbeResult {
  status: number;
  text: string;
  body: unknown;
}

/** One POST. `retries` stays at the probeFetch default of 0 — the house
 *  convention for every probe in this job (probe-fetch.ts:72-74). */
async function post(body: unknown, cookie: string | null): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${CALCULATE_PATH}`,
    {
      method: "POST",
      // Invariant 2: no Origin header, ever — a non-allow-listed one turns the
      // unauthenticated leg's 401 into a 403.
      headers: {
        "content-type": "application/json",
        ...(cookie === null ? {} : { cookie }),
      },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-463 DCSC attribution POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, text: res.text, body: parsed };
}

/** `result` is TOP-LEVEL, not nested: apiSuccess emits `{ success, result,
 *  metadata }` (response.ts:32-47) and the route passes the demand result
 *  straight through (calculate/route.ts:69-73). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  const result = (r.body as { result?: unknown })?.result;
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${r.text.slice(0, 400)}`;
}

function bail(): never {
  console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
  process.exit(1);
}

/** RA-3/RA-4/RA-5 share one shape: POST a duration, read one number back. */
function checkFactor(leg: string, minutes: number, expected: number, r: ProbeResult): void {
  const actual = resultOf(r).capacityRatingFactor;
  check(
    `${leg}: ${minutes} min → result.capacityRatingFactor === ${expected} (CAPACITY_RATING_KNOTS, tables.ts:92-97)`,
    actual === expected,
    `got ${JSON.stringify(actual)}; ${slice(r)}`,
  );
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-463 DCSC capacity-rating-factor values + no-IEEE-485-attribution against ${BASE_URL}`,
  );

  // ── RA-1: runs before any network call. Not a skip — the EBATT-340 seed step
  // (e2e-runtime-acceptance.yml:596-613) guarantees this name or fails the job
  // (#785), so an absence here is a BROKEN SEED, not a legitimate skip. Both a
  // FAIL line AND a hard exit, so no later leg reports a misleading 401 cascade.
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  check(
    "RA-1: E2E_SESSION_COOKIE present (seeded by EBATT-340, workflow :596-613)",
    sessionPresent,
    "absent — the DCSC calculate route is authenticateRequest with NO anon path " +
      "(calculate/route.ts:9,38-44), so every later leg would 401. This is a " +
      "broken seed step, not a legitimate skip.",
  );
  if (!sessionPresent) bail();
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

  const long = await post(bodyAt(LONG_DURATION_MINUTES), cookie);
  const mid = await post(bodyAt(MID_DURATION_MINUTES), cookie);
  const boundary = await post(bodyAt(BOUNDARY_DURATION_MINUTES), cookie);

  // ── RA-2: the authenticated call landed. A 401 means the cookie did not
  // authenticate; a 400 means the body drifted from the schema; a 500 is the
  // #304 class this whole gate exists to catch. Named separately so a CI log
  // reports the cause, not the symptom.
  check(
    `RA-2: authenticated ${LONG_DURATION_MINUTES} min POST → 2xx (not 401 cookie, not 400 schema, not 500)`,
    long.status >= 200 && long.status < 300,
    slice(long),
  );

  // ── RA-3..RA-5: the ported band values, live. Sprint 1's N-3/N-4 pin them in
  // SOURCE under a mocked runtime; these pin them in PRODUCTION OUTPUT.
  checkFactor("RA-3", LONG_DURATION_MINUTES, LONG_FACTOR, long);
  checkFactor("RA-4", MID_DURATION_MINUTES, MID_FACTOR, mid);
  checkFactor("RA-5", BOUNDARY_DURATION_MINUTES, BOUNDARY_FACTOR, boundary);

  // ── RA-6: ADR-017 (c.1) on the machine-readable surface the AI tool and the
  // PDF both consume. The response is JSON — it carries no source comments, so
  // there is no red-on-arrival risk here; this is the cheap half of the ruling.
  const responseHits = attributionHits("response", long.text);
  check(
    "RA-6: the calculate response attributes the capacity rating factor to no standard",
    responseHits.length === 0,
    `ADR-017 (c.1) forbids citing this table to IEEE 485. Fix the STRING, do not ` +
      `relax the pattern:\n${responseHits.join("\n")}`,
  );

  // ── RA-7: SPEC §8.A assertion 3, with invariant 1's correction applied
  // (error.type, never error.code) and invariant 2's rule honoured (no cookie
  // AND no Origin header — an Origin outside the allow-list yields 403).
  const anon = await post(bodyAt(LONG_DURATION_MINUTES), null);
  const anonType = (anon.body as { error?: { type?: unknown } })?.error?.type;
  check(
    'RA-7: unauthenticated POST → 401 with error.type === "authentication_error" (never 500)',
    anon.status === 401 && anonType === "authentication_error",
    `${slice(anon)}; error.type=${JSON.stringify(anonType)} ` +
      "(the envelope has NO `code` key — response.ts:61-96)",
  );

  // ── RA-8: NON-VACUITY FOR RA-9. RA-9 is an absence check and would pass just
  // as happily on a 404, an empty body, or a shell whose server component threw
  // — so RA-9 is worth nothing until the chrome it scans is proven present.
  // The anchors are all server-component literals for the reason in PAGE_ANCHORS:
  // the wizard is ssr:false, so no part of it can serve as a floor here.
  // Cookie-free by design — the route serves 200 to anonymous visitors, which
  // the shipped EBATT-305 probe already asserts cookie-free on this same route
  // in this same job (verify-dc-configurator-runtime.ts:195-205).
  const page = await probeFetch(
    `${BASE_URL}${PAGE_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-463 DCSC page GET" },
  );
  const missingAnchors = PAGE_ANCHORS.filter((needle) => !page.text.includes(needle));
  check(
    `RA-8: GET ${PAGE_PATH} → 200 with ${PAGE_ANCHORS.length} server-rendered anchors present`,
    page.status === 200 && missingAnchors.length === 0,
    `got ${page.status}; missing=${JSON.stringify(missingAnchors)}; ` +
      `body slice=${page.text.slice(0, 200)}`,
  );

  // ── RA-9: the browser-free half of §8.A assertion 2. Evaluated ONLY after
  // RA-8, per invariant 3 — an absence asserted over a 404 body is worthless.
  // Scope per invariant 4: this is the SERVER-RENDERED CHROME, not the results
  // surface. Both branches use the same label so the CI log line is stable.
  const RA9 =
    `RA-9: the stripped SERVER-RENDERED text of ${PAGE_PATH} (page chrome only — ` +
    `the configurator is ssr:false) attributes the capacity rating factor to no standard`;
  if (page.status === 200 && missingAnchors.length === 0) {
    const pageHits = attributionHits("page", visibleTextOf(page.text));
    check(
      RA9,
      pageHits.length === 0,
      `ADR-017 (c.1) forbids presenting this table as IEEE 485 §6.4.3's K_t/R_t. ` +
        `This leg saw only the server-rendered chrome, so the offending string is in ` +
        `page.tsx, the nav or the footer — NOT in the wizard, which never SSRs. ` +
        `Fix the STRING, do not relax the pattern:\n${pageHits.join("\n")}`,
    );
  } else {
    check(
      RA9,
      false,
      "not evaluated — RA-8 failed, so any absence found here would be vacuous",
    );
  }

  if (failures.length > 0) bail();
  console.log("\n[§8.A] all EBATT-463 DCSC attribution assertions passed.");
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
