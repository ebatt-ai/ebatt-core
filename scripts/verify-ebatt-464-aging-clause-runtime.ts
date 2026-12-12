/**
 * EBATT-464 §8.A runtime acceptance (Sprint 3, FINAL) — the IEEE 485 aging
 * factor's clause mapping, observed on a real Workers preview.
 *
 * WHAT THIS PROBE DOES NOT PROVE — read this before citing it anywhere.
 * The spec's user-visible fix is a bullet in the PAID PDF, and that PDF is
 * React-PDF behind `dynamic(..., { ssr: false })` (.claude/rules/project-stack.md).
 * Its rendered text is therefore in NO document a browser-free probe can fetch.
 * Scanning the HTML or `/_next/static/chunks/*.js` for `6.3.4` was considered and
 * REJECTED, on this house's own measured precedent: chunk file names carry hashes
 * that can contain the literal substring `485`
 * (verify-ebatt-463-dcsc-attribution-runtime.ts:57-64), so a token scan over raw
 * HTML is a coin-flip red on a REQUIRED context, and the EBATT-459 step comment
 * (e2e-runtime-acceptance.yml, `§8.A ebatt-459 …`) rules identically on an
 * identical `ssr:false` case.
 *
 * The PDF text is proved by exactly two things, and by nothing else:
 *   - src/__tests__/reports/ieee485-pdf-claim-content.test.ts — a real
 *     renderToBuffer + unpdf extraction, running in `unit-tests`, a REQUIRED
 *     context. This is the PRIMARY, blocking discharge for the rendered text.
 *   - e2e/ebatt-413-ieee485-aging-claims.runtime.spec.ts RA-7/RA-8 — a real
 *     browser downloading from a real edge, in `ebatt-269-browser`, which is
 *     path-filtered and `continue-on-error: true`, therefore NON-blocking.
 * Do not word a leg below, or a handoff, to imply this probe covers that text.
 * Over-citing a probe is the drawings-500 (#304) failure mode.
 *
 * WHAT IT DOES PROVE. The engine emits the clause→factor mapping on a
 * machine-readable surface too: engine-ieee485.ts:597 pushes
 * `Design margin of N% applied per §6.3.3.` into `result.complianceNotes`, and
 * the engine emits NO aging-clause note at all. So the edge can be asked, over
 * `POST /api/v1/calculate/ieee485`, whether it attributes the design margin
 * positively to §6.3.3 (RA-3a) and whether it has started pairing the aging
 * factor with that same clause (RA-3b/RA-3c) — the exact misattribution ADR-017
 * §3.11.1 rules a DEFECT. Plus the route-health and no-behaviour-change legs
 * GATE AMENDMENT 2 requires.
 *
 * RA-3b/RA-3c WERE ALREADY TRUE BEFORE EBATT-464, stated plainly rather than
 * implied otherwise: they are absence assertions and they are REGRESSION GUARDS
 * on the edge, not evidence that Sprint 1 changed anything. RA-3a is the positive
 * anchor that stops the pair passing over a response that emits no notes at all.
 *
 * Expected values are NOT re-derived here — each is the same literal a shipped,
 * green pin already asserts:
 *   - agingFactor 1.25 for `vrla` — src/lib/calculations/server/tables/battery-specs.ts:23-24
 *     (the engine reads `agingFactorOverride ?? batterySpec.agingFactor`,
 *     engine-ieee485.ts:779; this probe sends no override)
 *   - requiredCellCapacity 120 Ah for this exact body —
 *     src/__tests__/calculations/ieee485-characterization-matrix.test.ts
 *     (vrla / 480 min / margin 1.15, K_temp 1.0 at 25 °C), the same value
 *     verify-ebatt-461-temperature-runtime.ts pins as EXPECTED.warm.ah
 * NO CONSTANT IS IMPORTED FROM `src/`, twice over: battery-specs.ts sits under
 * src/lib/calculations/server/ which carries `import "server-only"` and throws
 * outside a react-server condition, AND a probe importing the constant it
 * asserts proves only that the constant equals itself
 * (verify-ebatt-463-dcsc-attribution-runtime.ts:19-25). If the edge disagrees
 * with a literal below, that is a FINDING — do NOT edit the literal to match it.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:41-50) computes
 * (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`. `power: 500`
 * would size the battery 1000x and redden every value leg for the wrong reason.
 *
 * EXACTLY TWO cookie-free POSTs and one cookie-free GET (EBATT-484 Sprint 4
 * added the second — see RA-7). The compute route is
 * authenticateRequestAllowAnon with ANON_CALC_FREE_USES_BY_SCOPE.ieee485 = 3
 * (src/lib/quota/anon-calc-quota.ts), and each cookie-free POST mints its OWN
 * anon id, so each spends 1 of a FRESH id's 3 rather than 2 of one id's 3 — the
 * quota headroom per POST is unchanged by the addition. `retries` stays at the
 * probeFetch default of 0 for the same reason: a retry burns another free use.
 * Node `fetch` sends no Origin header, so the wrangler-route Host/Origin
 * simulation that 403s in-browser session POSTs (auth-middleware.ts:93-106)
 * does not engage.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-aging-clause
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit, at the tail of the §8.A step sequence — after the preview
 * start, its only ordering constraint (it needs no seeded cookie).
 *
 * Fifteen legs, one `PASS  RA-` line each. Exit 0 = every assertion passed;
 * exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_PATH = "/api/v1/calculate/ieee485";
const PAGE_PATH = "/tools/ieee-485-battery-sizing";

/** The spec's stated case in wire form — 500 W / 8 h / 48 V VRLA, margin 1.15,
 *  25 °C. Identical to verify-ebatt-461-temperature-runtime.ts:80-98 at its warm
 *  leg. `current` is display-only; the engine never reads it. NO
 *  `agingFactor` key: the point of RA-4a is the CHEMISTRY DEFAULT reaching the
 *  edge unchanged, and an override would assert only that the override survived. */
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
      description: "EBATT-464 aging-clause probe",
    },
  ],
  batteryType: "vrla",
  designMargin: 1.15,
  systemVoltage: 48,
  temperature: 25,
} as const;

/** See the header for the sourcing of each. Exact equality is correct: both
 *  round-trip exactly through JSON and through the engine's rounding. */
const EXPECTED_AGING_FACTOR = 1.25;
const EXPECTED_REQUIRED_AH = 120;

/** The POSITIVE attribution the engine emits for the design margin
 *  (engine-ieee485.ts:597, IEEE485_DESIGN_MARGIN_CLAUSE = "§6.3.3"). Since
 *  EBATT-484 the percent is `marginFactorToPercent(designMargin)`
 *  (constants-public.ts:206-208) rather than `((designMargin - 1) * 100).toFixed(0)`,
 *  so `\d+` rather than a pinned 15 — this leg is about the CLAUSE, and pinning
 *  the number here would duplicate RA-4b's job while adding a second way to go red.
 *
 *  `\d+` deliberately does NOT match a fractional percent such as `12.5`. That is
 *  not a gap: BODY's margin is 1.15, an integer percent, and the fractional case
 *  is exercised by RA-7 against its own separate request. Widening this pattern to
 *  `[\d.]+` would make RA-7b's job ambiguous and is not wanted. */
const DESIGN_MARGIN_NOTE = /Design margin of \d+% applied per §6\.3\.3\./;

/** EBATT-484 RA-7. The exact sentence a 1.125 margin must render post-hunk-3, and
 *  the two renderings it must never carry: `13%` is the retired 0 dp output, and
 *  a trailing `.0` is the `.toFixed(1)` failure mode spec §4.3 forbids. Written as
 *  literals — a probe that rebuilds its needle from the constant the edge renders
 *  proves only that the constant equals itself
 *  (verify-ebatt-463-dcsc-attribution-runtime.ts:19-25). */
const FRACTIONAL_MARGIN = 1.125;
const EXPECTED_FRACTIONAL_NOTE = "Design margin of 12.5% applied per §6.3.3.";
const EXPECTED_INTEGER_NOTE = "Design margin of 15% applied per §6.3.3.";
const RETIRED_ROUNDED_PERCENT = "13%";
const FORBIDDEN_TRAILING_ZERO = /\d+\.0%/;

/** The recombined sentence EBATT-464 removed from the PDF. Absence, on the
 *  machine-readable surface. */
const RECOMBINED_NOTE = /Design margin and aging/i;

/** The misattribution itself: the aging factor paired with the DESIGN-MARGIN
 *  clause inside one sentence. `[^.]` keeps the window from straddling the
 *  sentence boundary between the design-margin note and a neighbouring one —
 *  without it, two adjacent notes concatenated in a future refactor would read
 *  as a match and turn a REQUIRED job red for nothing. */
const AGING_MISATTRIBUTION = /aging[^.]{0,80}§6\.3\.3/i;

/** The h1 the page server-renders, OUTSIDE the ssr:false calculator surface:
 *  src/app/tools/ieee-485-battery-sizing/page.tsx:88-90. RA-6's job is to prove
 *  RA-5's 200 was the real page and not an error shell — it is NOT a claim about
 *  the calculator, whose markup is not in this document at all. */
const PAGE_ANCHOR = "IEEE 485 Battery Sizing Calculator";

/** The rendered <h1> element (page.tsx:88-90). JSX trims the wrapping newlines, so the server emits
 *  `<h1 class="…">IEEE 485 Battery Sizing Calculator</h1>`; the <title> ends "— Free Online Tool…". */
const H1_ANCHOR_RE = new RegExp(`<h1\\b[^>]*>\\s*${PAGE_ANCHOR}\\s*</h1>`);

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
    { label: "§8.A EBATT-464 aging-clause POST" },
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
    { label: `§8.A EBATT-464 GET ${path}` },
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

function notesOf(r: ProbeResult): string[] {
  const n = resultOf(r).complianceNotes;
  return Array.isArray(n) ? (n as string[]) : [];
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
  console.log(
    `[§8.A] EBATT-464 IEEE 485 aging-factor clause mapping against ${BASE_URL}`,
  );

  const calc = await post(BODY);

  // ── RA-1: the compute landed. Strict equality with 200, not "2xx" and not
  // "< 500": a 429 means the anon quota engaged and the arithmetic never ran, so
  // a loose check would pass while proving nothing about anything below.
  check(
    "RA-1: POST /api/v1/calculate/ieee485 → 200 (not 500 — the #304 class check — and not 429, which would mean the arithmetic never ran)",
    calc.status === 200,
    slice(calc),
  );

  // ── RA-2: NON-VACUITY, before any absence assertion. RA-3b/RA-3c both pass
  // trivially over an empty notes array, and RA-4 over an absent number.
  const notes = notesOf(calc);
  check(
    "RA-2a: result.complianceNotes is a non-empty array (non-vacuity for RA-3)",
    notes.length > 0,
    `got ${JSON.stringify(resultOf(calc).complianceNotes)}; ${slice(calc)}`,
  );
  const requiredAh = resultOf(calc).requiredCellCapacity;
  check(
    "RA-2b: result.requiredCellCapacity is a number (non-vacuity for RA-4)",
    typeof requiredAh === "number",
    `got ${JSON.stringify(requiredAh)}; ${slice(calc)}`,
  );

  // ── RA-3: the clause→factor mapping on the machine-readable surface.
  // RA-3a is POSITIVE and is what stops RA-3b/RA-3c passing over a response that
  // emits no attribution at all. RA-3b/RA-3c were already true before EBATT-464
  // (header) — they are regression guards on the edge, not evidence of the fix.
  check(
    "RA-3a: complianceNotes attributes the DESIGN MARGIN to §6.3.3 (engine-ieee485.ts:597)",
    notes.some((n) => DESIGN_MARGIN_NOTE.test(n)),
    `no note matched ${DESIGN_MARGIN_NOTE}; notes=${JSON.stringify(notes)}`,
  );
  check(
    'RA-3b: no note recombines the two factors ("Design margin and aging")',
    !notes.some((n) => RECOMBINED_NOTE.test(n)),
    `ADR-017 §3.11.1 rules one clause for two factors a DEFECT. Fix the STRING, ` +
      `do not relax the pattern. notes=${JSON.stringify(notes)}`,
  );
  check(
    "RA-3c: no note pairs the aging factor with the design-margin clause (§6.3.3)",
    !notes.some((n) => AGING_MISATTRIBUTION.test(n)),
    `the aging factor's clause is §6.3.4 (IEEE485-SOURCES.md:153-158), not ` +
      `§6.3.3. notes=${JSON.stringify(notes)}`,
  );

  // ── RA-4: SPEC §7's "no runtime behaviour change", live. EBATT-464 splits a
  // rendered bullet and adopts a constant; it must move no number. A change here
  // means the claim is false, which is a materially different spec.
  check(
    `RA-4a: result.agingFactor === ${EXPECTED_AGING_FACTOR} (the vrla chemistry default, battery-specs.ts:23-24)`,
    resultOf(calc).agingFactor === EXPECTED_AGING_FACTOR,
    `got ${JSON.stringify(resultOf(calc).agingFactor)}`,
  );
  check(
    `RA-4b: result.requiredCellCapacity === ${EXPECTED_REQUIRED_AH} (unchanged from the pre-EBATT-464 pin)`,
    requiredAh === EXPECTED_REQUIRED_AH,
    `got ${JSON.stringify(requiredAh)}`,
  );

  // ── RA-5/RA-6: the page that hosts the calculator still serves. GATE
  // AMENDMENT 2's stated minimum. RA-6 anchors RA-5 on the SERVER-RENDERED h1 —
  // the calculator itself is ssr:false and is not in this document.
  const page = await get(PAGE_PATH);
  check(
    `RA-5: GET ${PAGE_PATH} → 200 (not 500)`,
    page.status === 200,
    slice(page),
  );
  check(
    `RA-6: that response carries the server-rendered <h1>${PAGE_ANCHOR}</h1> element (page.tsx:88-90) — RA-5's non-vacuity anchor`,
    H1_ANCHOR_RE.test(page.text),
    `status ${page.status}, ${page.text.length} bytes, no <h1> element with that text`,
  );

  // ── RA-7: EBATT-484 spec §8.A "RA-4" — the design margin's PRECISION on the
  // edge. Named RA-7 here, not RA-4, because this file already ships legs called
  // RA-4a/RA-4b (the aging-factor and capacity no-change pair above); two
  // different assertions under one name would make the probe's own output
  // ambiguous. The spec's RA-4a…RA-4e map to RA-7a…RA-7e in order.
  //
  // This issues a SECOND request rather than retargeting BODY. BODY.designMargin
  // must stay 1.15: DESIGN_MARGIN_NOTE's `\d+` cannot match `12.5`, so moving
  // BODY would turn RA-3a red for a reason that has nothing to do with this spec.
  const fractional = await post({ ...BODY, designMargin: FRACTIONAL_MARGIN });
  check(
    `RA-7a: POST at designMargin ${FRACTIONAL_MARGIN} → 200 (not 500, not 429)`,
    fractional.status === 200,
    slice(fractional),
  );
  const fractionalNotes = notesOf(fractional);
  check(
    `RA-7b: a note reads exactly "${EXPECTED_FRACTIONAL_NOTE}" (#717 — the engine now agrees with both paid PDFs)`,
    fractionalNotes.includes(EXPECTED_FRACTIONAL_NOTE),
    `notes=${JSON.stringify(fractionalNotes)}`,
  );
  check(
    `RA-7c: no note carries the retired 0 dp rendering "${RETIRED_ROUNDED_PERCENT}"`,
    !fractionalNotes.some((n) => n.includes(RETIRED_ROUNDED_PERCENT)),
    `the pre-EBATT-484 engine rendered 1.125 as 13%. notes=${JSON.stringify(fractionalNotes)}`,
  );
  check(
    "RA-7d: no note renders a trailing .0 percent (the `.toFixed(1)` format spec §4.3 forbids)",
    !fractionalNotes.some((n) => FORBIDDEN_TRAILING_ZERO.test(n)),
    `fix the ENGINE's formatter, not this pattern. notes=${JSON.stringify(fractionalNotes)}`,
  );
  check(
    `RA-7e: the original ${BODY.designMargin} request STILL reads exactly "${EXPECTED_INTEGER_NOTE}" — the byte-identity claim, live`,
    notes.includes(EXPECTED_INTEGER_NOTE),
    `an integer margin must render exactly as it did before hunk 3. notes=${JSON.stringify(notes)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-464 IEEE 485 aging-clause assertions passed " +
      "(15 legs). This does NOT cover the paid PDF's rendered text — see the " +
      "file header.",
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
