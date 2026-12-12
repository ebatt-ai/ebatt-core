/**
 * EBATT-412 §8.A runtime acceptance (Sprint 3) — browser-free leg.
 *
 * WHY THIS EXISTS ALONGSIDE THE PLAYWRIGHT SPEC. `e2e-runtime-browser.yml` runs
 * its Playwright step with `continue-on-error: true` AND `|| true`, so a green
 * badge there proves nothing and a red one blocks nothing. This probe is wired
 * into `e2e-runtime-acceptance.yml`, which is UNFILTERED and FAIL-LOUD — it is
 * what makes any part of this spec's §8.A actually gating. It is also runnable
 * in a single agent dispatch (browser-free, no chromium download), which the
 * browser leg is not.
 *
 * BLAST RADIUS. Because that workflow is unfiltered, every assertion below
 * reddens EVERY PR in the repo if it is flaky. T1/T2 are deterministic against
 * a freshly built preview. T3 is a best-effort static crawl of the shipped
 * JS chunks and DEGRADES TO `INCONCLUSIVE` (exit 0) when it cannot discover
 * anything, because `CosmicIEEE485SizingCalculator` arrives via
 * `dynamic(..., { ssr: false })` and its chunk is not one the document names.
 * A crawl that finds nothing is a limitation of THIS PROBE, not evidence of a
 * defect. Reporting it
 * as a pass would be the "skip rendered as a pass" failure mode
 * `verify-ieee485-baseline-runtime.ts:250-251` warns against; reporting it as a
 * failure would redden the whole repo for a bundler detail. It exits 1 only on
 * a POSITIVE wrong finding — the COMPLETE chunk set was enumerated and read,
 * and the shipped copy is demonstrably absent or wrong. Do not "fix" that
 * asymmetry into a hard fail.
 *
 * "Complete" is not a hopeful word here, it is a measured precondition. Next 16
 * ships no webpack runtime chunk-id map (#1833), so the probe walks the served
 * chunks with `reachableChunks` (`scripts/lib/served-chunks.ts`): breadth-first
 * from every chunk the HTML names, following each `static/chunks/*.js` string a
 * fetched chunk carries. The walk is complete when it was not capped and every
 * reachable chunk answered 200; only then may a missing marker fail. A capped
 * walk or a non-200 chunk reports INCONCLUSIVE, never FAIL. An earlier revision
 * of this probe lacked that distinction and went red against a perfectly healthy
 * production edge.
 *
 * THE NEGATIVE CHECK IS WINDOWED, DELIBERATELY. The false coefficient `0.0043`
 * legitimately still ships in `LegacyIEEE485SizingCalculator.tsx:1781` and
 * `IEEE485PDFReport.tsx:432` — both explicitly out of scope (spec §4.1). A
 * whole-asset "no 0.0043 anywhere" assertion, which this sprint's plan proposed,
 * would therefore FAIL against a correct edge as soon as the crawl happened to
 * reach the Legacy or PDF chunk. T3c instead reads a bounded window after the
 * temperature body's own opening words, so it asserts what the spec actually
 * claims: THIS popover does not show 0.0043. Widening it back to whole-asset
 * scope re-creates a false failure in a fail-loud, unfiltered job.
 *
 * WHAT T3b ASSERTS, AS OF EBATT-461 SPRINT 4B. It used to assert the closed-form
 * coefficient `1 - 0.01`. EBATT-461 Sprint 3 replaced that with the IEEE 485-2020
 * §6.3.2 Table 1 lookup, so T3b now asserts `TABLE_LOOKUP_CLAIM` ("Table 1")
 * instead. `TEMPERATURE_BODY_PREFIX` is deliberately UNCHANGED: it is only a
 * locator, and rewording it would churn two CI jobs for no gain. Both literals
 * are now machine-checked against the shipped body by G4b in
 * `src/__tests__/scripts/ieee485-methodology-claims-guard.test.ts` — before this
 * sprint that coupling was comments only, and this probe was consequently missed
 * from the first census of the files Sprint 4b had to touch.
 *
 * QUOTA. The single POST is cookie-free, so it mints its OWN anon id and spends
 * 1 of that id's 3 free uses — it cannot starve the sibling EBATT-363 step,
 * which is session-keyed. Keep `probeFetch` at its default `retries: 0`: a retry
 * burns a second free use of the SAME id and can turn a 200 into a 429.
 *
 * The compute route is `authenticateRequestAllowAnon`, so a cookie-free POST is
 * served and metered rather than 401'd, and Node `fetch` sends no Origin header
 * so the in-browser CORS check never runs.
 *
 * Prereqs: `npm ci`; `npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`; `npm run preview:local -- --port 8788`; then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-methodology`.
 * Against the deployed edge: `BASE_URL=https://ebatt.ai npm run verify:runtime:ieee485-methodology`.
 *
 * Exit 0 = every applicable assertion passed (T3 may be INCONCLUSIVE);
 * exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, reachableChunks, type ChunkFetcher } from "./lib/served-chunks";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const UI_PATH = "/tools/ieee-485-battery-sizing";
const CALC_PATH = "/api/v1/calculate/ieee485";

/**
 * The design-margin sentence, unique to `method-content.tsx` and load-bearing
 * for plan item P09 (see `ieee485-methodology-claims-guard.test.ts` G5). Used
 * as the discovery marker: the chunk containing it is the chunk carrying this
 * spec's copy.
 */
const MODULE_MARKER = "does not change this calculation on its own";

/** ASCII-only prefix of the temperature body — `°` may or may not survive
 *  minification unescaped, so the marker stops before it. */
const TEMPERATURE_BODY_PREFIX = "Below the 25";

/**
 * The claim the temperature body must carry.
 *
 * RETARGETED, EBATT-461 Sprint 4b. This was `CORRECT_COEFFICIENT = "1 - 0.01"`,
 * the closed-form coefficient. EBATT-461 Sprint 3 replaced that arithmetic with
 * the IEEE 485-2020 §6.3.2 Table 1 lookup (`getTemperatureFactor` at
 * `engine-ieee485.ts:262` delegates to `evaluateTemperatureCorrection`), so the
 * old constant made this probe assert a claim the engine had stopped honouring.
 *
 * The name changed with the meaning on purpose: a constant still called
 * `CORRECT_COEFFICIENT` while holding `"Table 1"` is how the next reader gets
 * misled. G4b in `src/__tests__/scripts/ieee485-methodology-claims-guard.test.ts`
 * extracts THIS literal and asserts it is really present in the shipped body, so
 * a rename here without a copy change fails in vitest in milliseconds rather
 * than in an unfiltered CI job after a preview build.
 */
const TABLE_LOOKUP_CLAIM = "Table 1";

/** Legacy's fabricated coefficient. See the header for why this is windowed. */
const FALSE_COEFFICIENT = "0.0043";

/**
 * Characters after `TEMPERATURE_BODY_PREFIX` to inspect. The body is ~230
 * characters of contiguous JSX text plus the `<code>` literal; 800 covers it
 * with slack for minifier string-splitting, while staying far short of any
 * other component's copy.
 */
const WINDOW_CHARS = 800;

/** probeFetch throws on a timeout; a throw here must become a non-200 (partial walk), never exit 1. */
const tolerantFetcher: ChunkFetcher = async (url) => {
  const r = await probeFetch(url, { method: "GET" }, { label: `§8.A EBATT-412 chunk ${url}` }).catch(
    () => null,
  );
  return r ? { status: r.status, text: r.text } : { status: 0, text: "" };
};

/** 10 kVA AC / PF 1 / 480 min / 48 V VRLA at 25 °C. Literal per the probe
 *  convention: no `src/` imports in a probe. No expected NUMBER is pinned here
 *  — that baseline belongs to `verify-ieee485-baseline-runtime.ts`; this probe
 *  asserts only that the compute path still answers. */
const CALC_BODY = {
  loads: [
    {
      id: 1,
      type: "ac",
      power: 10,
      current: 0,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-412 methodology probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function inconclusive(name: string, reason: string): void {
  console.log(`INCONCLUSIVE  ${name} — ${reason}`);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-412 IEEE 485 methodology-content gate against ${BASE_URL}`,
  );

  // ── T1: the calculator route serves at all. ───────────────────────────────
  const page = await probeFetch(
    `${BASE_URL}${UI_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-412 calculator route GET" },
  );
  check(
    `T1 GET ${UI_PATH} === 200`,
    page.status === 200,
    `got ${page.status}, ${page.bytes} bytes`,
  );

  // ── T2: the compute path still answers (no-regression for a copy-only sprint). ──
  const calc = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CALC_BODY),
    },
    { label: "§8.A EBATT-412 anonymous compute POST" },
  );
  let calcBody: unknown = null;
  try {
    calcBody = JSON.parse(calc.text);
  } catch {
    /* a non-JSON body is itself the failure surface asserted below */
  }
  // Strict 200, not "2xx" and not "< 500": a 429 means the anon quota engaged
  // and the sizing arithmetic never ran, so a loose check proves nothing.
  check(
    `T2a POST ${CALC_PATH} === 200 (not 429 — a 429 means the arithmetic never ran)`,
    calc.status === 200,
    `got ${calc.status} ${calc.text.slice(0, 400)}`,
  );
  const capacity = (
    (calcBody as { result?: Record<string, unknown> })?.result ?? {}
  ).requiredCellCapacity;
  check(
    "T2b result.requiredCellCapacity is a positive finite number",
    typeof capacity === "number" && Number.isFinite(capacity) && capacity > 0,
    `got ${JSON.stringify(capacity)}`,
  );
  if (typeof capacity === "number") {
    // Recorded, not pinned: the numeric baseline is
    // verify-ieee485-baseline-runtime.ts's, and a second copy here would be a
    // second thing for plan items P11/P15 to update.
    console.log(`      observed requiredCellCapacity: ${capacity} Ah`);
  }

  // ── T3: did this sprint's COPY actually reach the edge? ───────────────────
  const walk =
    page.status === 200
      ? await reachableChunks(BASE_URL, page.text, { fetcher: tolerantFetcher })
      : null;
  // Complete = every reachable chunk was fetched with a 200 and the walk was not capped.
  const complete = walk !== null && !walk.capped && walk.failed.size === 0;
  console.log(
    `      chunk walk: ${walk?.eager.length ?? 0} eager, ${walk?.bodies.size ?? 0} read, ` +
      `${walk?.failed.size ?? 0} non-200${walk?.capped ? ", CAPPED" : ""} — crawl is ${complete ? "complete" : "partial"}`,
  );
  const markerPath = walk ? chunksContaining(walk.bodies, MODULE_MARKER)[0] : undefined;
  const markerChunk =
    walk && markerPath ? { path: markerPath, text: walk.bodies.get(markerPath) ?? "" } : null;

  if (!walk || walk.eager.length === 0 || walk.bodies.size === 0) {
    inconclusive("T3 shipped methodology copy reached the edge",
      "no served chunk could be read from the document. Nothing was proven either way; exiting 0");
  } else if (!markerChunk && !complete) {
    const reason = walk.capped
      ? "the walk stopped at its chunk cap with chunks still queued"
      : `${walk.failed.size} reachable chunk(s) answered non-200, and an unread chunk may be the one carrying it`;
    inconclusive("T3 shipped methodology copy reached the edge",
      `read ${walk.bodies.size} chunk(s) without finding ${JSON.stringify(MODULE_MARKER)}, but ${reason}. ` +
        "Absence across a PARTIAL walk is not evidence. Exiting 0");
  } else if (!markerChunk) {
    check("T3a the method-content module is present in the shipped bundle", false,
      `walked all ${walk.bodies.size} chunk(s) reachable from the page (complete, uncapped, all 200) and none ` +
        `contains ${JSON.stringify(MODULE_MARKER)}. Either the edge serves a Worker built before EBATT-412, or ` +
        "the design-margin body was reworded without updating this probe and the G5 tripwire");
  } else {
    check("T3a the method-content module is present in the shipped bundle", true, "");
    console.log(`      marker found in ${markerChunk.path}`);

    const at = markerChunk.text.indexOf(TEMPERATURE_BODY_PREFIX);
    if (at === -1) {
      // The module is present but the temperature body is not: a real finding.
      check(
        "T3b the temperature-correction body shipped with the module",
        false,
        `${JSON.stringify(TEMPERATURE_BODY_PREFIX)} is absent from ` +
          `${markerChunk.path}, which DOES carry the design-margin body — the ` +
          "temperature popover copy was removed or reworded",
      );
    } else {
      const window = markerChunk.text.slice(at, at + WINDOW_CHARS);
      check(
        `T3b the temperature body describes the engine's Table 1 lookup (${TABLE_LOOKUP_CLAIM})`,
        window.includes(TABLE_LOOKUP_CLAIM),
        `${JSON.stringify(TABLE_LOOKUP_CLAIM)} is not within ${WINDOW_CHARS} ` +
          `chars after ${JSON.stringify(TEMPERATURE_BODY_PREFIX)} in ` +
          `${markerChunk.path} — the popover no longer states that K_temp is ` +
          "read from IEEE 485-2020 §6.3.2 Table 1, which is what " +
          "evaluateTemperatureCorrection actually does",
      );
      check(
        `T3c the temperature body does NOT carry Legacy's false ${FALSE_COEFFICIENT}`,
        !window.includes(FALSE_COEFFICIENT),
        `${JSON.stringify(FALSE_COEFFICIENT)} appears within ${WINDOW_CHARS} ` +
          `chars after ${JSON.stringify(TEMPERATURE_BODY_PREFIX)} in ` +
          `${markerChunk.path}. Note the window is deliberately narrow: Legacy ` +
          "and the PDF report legitimately still contain 0.0043 elsewhere " +
          "(spec §4.1), so this is scoped to THIS popover's own copy",
      );
    }
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all applicable EBATT-412 methodology runtime assertions passed.",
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
