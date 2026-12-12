/**
 * EBATT-483 §8.A runtime acceptance (Sprint 2 of 3) — the IEEE 485 accuracy
 * notice, observed on a real Workers preview.
 *
 * WHAT IT DOES PROVE. Sprint 1 replaced the notice copy that claimed an
 * "independent review in progress" and warned of UNDERSIZED/OVERSIZED results
 * with a truthful statement about the capacity rating factor's basis
 * (src/lib/calculations/shared/constants-public.ts:259-268). That copy reaches
 * the calculator page through a SERVER component: page.tsx:95-108 renders
 * `{IEEE485_ACCURACY_NOTICE.heading}` at :103 and `.body` at :106 inside the
 * page's own `<header>`, OUTSIDE the ssr:false calculator surface. It is
 * therefore in the fetched HTML, and a browser-free probe can assert both that
 * the new copy is present (RA-3/RA-4) and that the retired copy is gone
 * (RA-5/RA-6/RA-7). Plus the route-health and no-behaviour-change legs.
 *
 * WHAT THIS PROBE DOES NOT PROVE — read this before citing it anywhere.
 * The spec also changes the paid PDF, the Calculation Record and the SLD export.
 * All three are React-PDF behind `dynamic(..., { ssr: false })`
 * (.claude/rules/project-stack.md), so their rendered text is in NO document
 * this probe can fetch. Scanning `/_next/static/chunks/*.js` for the tokens was
 * considered and REJECTED on this house's measured precedent: chunk filenames
 * carry hashes that can contain the literal substring being searched for
 * (verify-ebatt-463-dcsc-attribution-runtime.ts:57-64), making such a scan a
 * coin-flip red on a REQUIRED context, and verify-ebatt-464-aging-clause-runtime.ts:5-25
 * rules identically on an identical ssr:false case.
 *
 * What covers those three surfaces instead — stated per surface, because they are
 * NOT covered equally, and a docblock that over-credits them is worse than one
 * that cites nothing (SPEC §1.6):
 *   - SLD export: DISCHARGED for rendered text by
 *     src/__tests__/tools/ieee485-sld-accuracy-notice.test.tsx — a real
 *     `renderToBuffer` + `unpdf` extraction that asserts the extracted text
 *     contains `IEEE485_ACCURACY_NOTICE.heading` and four body phrases (:99-118).
 *   - Calculation Record: rendered notice text is NOT asserted anywhere. The
 *     notice is a `<View>` at IEEE485ComplianceCert.tsx:288-289, not a table row,
 *     and calculation-record-content.test.ts checks a DERIVED oracle
 *     (expectedRecordStrings(), ieee485-record-fixture.ts:147-175) that yields
 *     only row `parameter` labels plus METHOD_ITEMS/formatDesignMarginNote/
 *     complianceNotes/warnings.
 *     That oracle discharges the Kt row LABELS (SPEC §8.2) — a different claim.
 *   - Paid PDF: rendered notice text is NOT asserted anywhere either. SEVEN test
 *     files render IEEE485PDFReport (`BatteryReport`, via the `ieee485Document()`
 *     fixture) through the real `renderToBuffer` harness — ieee485-pdf-claim-content,
 *     ieee485-pdf-voltage-window, ieee485-pdf-temperature-copy,
 *     ieee485-footer-overprint, ieee485-table-header-repetition,
 *     ieee485-maxdod-convention and ieee485-report-pagination — and NOT ONE of
 *     them asserts the notice. The robust form of that claim, which does not rot
 *     as renderers are added: `grep -rl IEEE485_ACCURACY_NOTICE src/__tests__/`
 *     returns exactly TWO files repo-wide — the source-text guard below and the
 *     SLD render test above — so no renderer of the paid PDF references the
 *     notice at all. (row-atomicity.test.ts also calls the harness but renders a
 *     synthetic style-importing replica, not IEEE485PDFReport; it is not a
 *     renderer of this surface.)
 * All three DO have a source-text guard —
 * src/__tests__/scripts/ieee485-accuracy-notice-guard.test.ts reads each surface
 * module and requires it to reference `IEEE485_ACCURACY_NOTICE.heading`/`.body`
 * — but that pins STRUCTURAL REACH, not rendered output. RA-3..RA-7 below are
 * claims about the CALCULATOR PAGE ONLY. Do not word a leg, a handoff or an
 * as-built to imply otherwise — over-citing a probe is the drawings-500 (#304)
 * failure mode. (SPEC §8.A line 538 and the Sprint 2 plan step 3 both assert the
 * two-test discharge corrected above; the spec text needs the same fix.)
 *
 * NO CONSTANT IS IMPORTED FROM `src/`. The heading literals below are retyped on
 * purpose: a probe that imports the constant it asserts proves only that the
 * constant equals itself (verify-ebatt-463-dcsc-attribution-runtime.ts:19-25).
 * If the edge disagrees with a literal below, that is a FINDING — do NOT edit
 * the literal to match the edge. `OLD_HEADING` carries an EM DASH (U+2014); a
 * hyphen there would make RA-7 unfalsifiable.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * `power: 500` would size the battery 1000x and redden RA-9 for the wrong reason.
 *
 * EXACTLY ONE cookie-free POST and one cookie-free GET. The compute route is
 * authenticateRequestAllowAnon with ANON_CALC_FREE_USES_BY_SCOPE.ieee485 = 3
 * (src/lib/quota/anon-calc-quota.ts), and a cookie-free POST mints its OWN anon
 * id, so this spends 1 of that fresh id's 3. `retries` is left at probeFetch's
 * default of 0 (probe-fetch.ts:82) rather than passed explicitly, for the same
 * reason: a retry would burn another free use.
 *
 * CI: NOT YET WIRED. Sprint 2 adds this file and its npm script only; the step
 * in .github/workflows/e2e-runtime-acceptance.yml (job `ebatt-269-runtime`) is a
 * Sprint 3 deliverable. Until that lands this probe gates nothing in CI and must
 * be run by hand — stated plainly rather than implied otherwise.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-accuracy-notice
 *
 * Nine legs, one `PASS  RA-` line each. Exit 0 = every assertion passed;
 * exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const CALC_PATH = "/api/v1/calculate/ieee485";

/** The h1 page.tsx server-renders outside the ssr:false calculator
 *  (src/app/tools/ieee-485-battery-sizing/page.tsx:88-90). RA-2's job is to
 *  prove RA-1's 200 was the real page and not an error shell — it is NOT a
 *  claim about the calculator, whose markup is not in this document at all. */
const PAGE_ANCHOR = "IEEE 485 Battery Sizing Calculator";

/** Sprint 1's approved heading (constants-public.ts:260). */
const NEW_HEADING = "Basis of the capacity rating factor";

/** The heading Sprint 1 retired. EM DASH (U+2014), not a hyphen. */
const OLD_HEADING = "Accuracy notice — independent review in progress";

/** The spec's stated case in wire form — 500 W / 480 min / 48 V VRLA, margin
 *  1.15, 25 °C. Identical to verify-ebatt-464-aging-clause-runtime.ts:99-118.
 *  `current` is display-only; the engine never reads it. */
const BODY = {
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
      description: "EBATT-483 accuracy-notice probe",
    },
  ],
  batteryType: "vrla",
  designMargin: 1.15,
  systemVoltage: 48,
  temperature: 25,
} as const;

/** The same literal a shipped, green pin already asserts for this exact body:
 *  src/__tests__/calculations/ieee485-characterization-matrix.test.ts (vrla /
 *  480 min / margin 1.15, K_temp 1.0 at 25 °C), and the value
 *  verify-ebatt-461-temperature-runtime.ts pins as EXPECTED.warm.ah. */
const EXPECTED_REQUIRED_AH = 120;

interface ProbeResult {
  status: number;
  text: string;
  body: unknown;
}

/** One cookie-free POST. See the header for why no cookie is threaded and why
 *  `retries` stays at the default 0. */
async function post(body: unknown): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-483 accuracy-notice POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, text: res.text, body: parsed };
}

async function get(path: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {},
    { label: `§8.A EBATT-483 GET ${path}` },
  );
  return { status: res.status, text: res.text, body: null };
}

/** `result` is TOP-LEVEL, not nested under `data`: apiSuccess emits
 *  `{ success, result, metadata }` (src/lib/api/response.ts). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  const result = (r.body as { result?: unknown })?.result;
  return result && typeof result === "object"
    ? (result as Record<string, unknown>)
    : {};
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${r.text.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-483 IEEE 485 accuracy notice against ${BASE_URL}`);

  const page = await get(PAGE_PATH);

  // ── RA-1: the page that hosts the notice serves at all.
  check(
    `RA-1: GET ${PAGE_PATH} → 200 (not 500 — the #304 class check)`,
    page.status === 200,
    slice(page),
  );

  // ── RA-2: NON-VACUITY for RA-1 — a 200 from an error shell would carry no h1.
  check(
    `RA-2: that response carries the server-rendered h1 "${PAGE_ANCHOR}" (page.tsx:88-90) — RA-1's non-vacuity anchor`,
    page.text.includes(PAGE_ANCHOR),
    `status ${page.status}, ${page.text.length} bytes, no anchor found`,
  );

  // ── RA-3/RA-4: the POSITIVE legs, emitted BEFORE the absence legs on purpose.
  // RA-3 is what stops RA-5/RA-6/RA-7 passing over a document that never
  // contained the notice at all: an absence assertion over an empty page is
  // trivially true and proves nothing.
  check(
    `RA-3: the served document carries the new heading "${NEW_HEADING}"`,
    page.text.includes(NEW_HEADING),
    "the notice block (page.tsx:95-108) is server-rendered, so absence means it " +
      "stopped rendering — NOT that it became client-only. Compare the served " +
      "bytes against constants-public.ts:260; a mismatch is a FINDING, not a " +
      "reason to edit the literal above",
  );
  check(
    'RA-4: the served document carries the VRLA basis claim ("VRLA")',
    page.text.includes("VRLA"),
    "the new body's positive claim (constants-public.ts:262) — absent means the " +
      "notice body is not in this document",
  );

  // ── RA-5..RA-7: the retired copy is gone from the edge, anchored by RA-3.
  // Case-sensitive on the UPPERCASE tokens by design: Next chunk filenames are
  // lowercase, so a filename hash cannot trip these the way
  // verify-ebatt-463-dcsc-attribution-runtime.ts:57-64 warns a lowercase token
  // can. Repo-wide these two tokens now survive only under src/__tests__/,
  // scripts/ and docs/ — none of which is bundled into a served document.
  check(
    "RA-5: no UNDERSIZED claim survives on the edge",
    !page.text.includes("UNDERSIZED"),
    "the retired copy warned results could be UNDERSIZED; it was removed in " +
      "Sprint 1. Fix the STRING, do not relax this leg",
  );
  check(
    "RA-6: no OVERSIZED claim survives on the edge",
    !page.text.includes("OVERSIZED"),
    "the retired copy warned results could be OVERSIZED; it was removed in " +
      "Sprint 1. Fix the STRING, do not relax this leg",
  );
  check(
    `RA-7: the retired heading "${OLD_HEADING}" is gone`,
    !page.text.includes(OLD_HEADING),
    "the claim of an in-progress independent review was false and was retired " +
      "in Sprint 1 (#924). If it is still served, the deploy did not land",
  );

  // ── RA-8/RA-9: SPEC §7's "no behaviour change", live. EBATT-483 is claim-only
  // — it changes strings. A moved number means the claim is false and this is a
  // materially different spec: SPEC §9 says halt and report, never re-pin.
  const calc = await post(BODY);
  check(
    `RA-8: POST ${CALC_PATH} → 200 (not 500, and not 429 — a quota trip would mean the arithmetic never ran)`,
    calc.status === 200,
    slice(calc),
  );
  const requiredAh = resultOf(calc).requiredCellCapacity;
  check(
    `RA-9: result.requiredCellCapacity === ${EXPECTED_REQUIRED_AH} Ah (unchanged from the pre-EBATT-483 pin)`,
    requiredAh === EXPECTED_REQUIRED_AH,
    `got ${JSON.stringify(requiredAh)} — a STOP CONDITION (SPEC §9): halt and ` +
      `report, do not re-pin this literal`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-483 accuracy-notice assertions passed (9 legs). This " +
      "covers the CALCULATOR PAGE only — it does NOT cover the PDF, Calculation " +
      "Record or SLD rendered text. See the file header.",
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
