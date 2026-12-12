/**
 * EBATT-459 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview rather than a vitest mock, that the corrected Legacy
 * "IEEE 485 Methodology" accordion reaches a real browser.
 *
 * WHY THIS FILE HAS TO EXIST. `LegacyIEEE485SizingCalculator` arrives through
 * `dynamic(..., { ssr: false })`, so NONE of the accordion copy is in the HTML
 * the server returns. A `curl … | grep` against the preview finds nothing and
 * that absence is meaningless in either direction (spec §3 step 2) — reporting
 * it as a failure would be a false finding, and reporting the grep as "done"
 * would be the skip-rendered-as-a-pass failure mode. Sprints 1-2 shipped the
 * copy fix and a static source guard (G12/G13); both are mock-green, and
 * `.claude/rules/quality-gates.md` treats mock-green as NOT done (drawings-500,
 * #304).
 *
 *   A1 — the page serves under `ui=legacy`: 2xx/3xx (not 500) and
 *        `<html data-ui="legacy">`. Asserted first; it gates everything else,
 *        because without the variant assertion a cookie regression silently
 *        converts this whole file into a Cosmic test that passes for the wrong
 *        reason.
 *   A2 — the CORRECTED copy is VISIBLE after expanding the accordion.
 *        A2a is the durable pin (the T < 25 °C one-sidedness prose);
 *        A2b is the spec-mandated numeric pin on the closed form, and it
 *        carries a MANDATORY expiry comment — see below.
 *   A3 — the RETIRED claims are ABSENT from the live DOM, asserted
 *        NON-VACUITY FIRST (the `ebatt-413` discipline): a text floor plus the
 *        known-good `IEEE 485-2020 Duty Cycle Method` anchor must hold before
 *        any absence is read, or an empty render / hydration failure / 500 page
 *        reports as a pass.
 *   A4 — the Cosmic path is unaffected: no cookie ⇒ `data-ui="cosmic"`, no 500.
 *        Proves the scope boundary at runtime rather than by inspection. It
 *        deliberately asserts NOTHING about Cosmic's copy — this spec did not
 *        touch it.
 *   A5 — output parity: a real compute still returns 200 and still renders a
 *        positive, finite required capacity. EBATT-459 is copy-only.
 *
 * ─── WHAT THIS FILE DOES **NOT** PROVE — do not report it as covered ─────────
 *
 * The paid PDF surface (`IEEE485PDFReport.tsx`) is a `@react-pdf/renderer`
 * node. It NEVER enters the DOM, so no `page.locator` or body-text assertion
 * can reach it; the download is gated on authentication AND a credit balance
 * besides. It was cleaned by EBATT-413 and its coverage is the static guard
 * `src/__tests__/scripts/ieee485-pdf-claim-parity.test.ts`. Spec §8.A forbids
 * adding a runtime leg that appears to cover it: an assertion that cannot
 * execute the surface it names reads as coverage while proving nothing.
 *
 * A5 does not pin an expected capacity CONSTANT. The engine is
 * `import 'server-only'`, so no value could be derived without a running
 * preview, and inventing one would be worse than omitting it. The parity claim
 * rests instead on a STATIC proof quoted in the Sprint 3 handoff:
 * `git diff 8265cb22..HEAD -- src/lib/calculations src/hooks/useIEEE485CalculatorState.ts`
 * is EMPTY, so no arithmetic moved. This is plan fallback F1, taken
 * deliberately and declared — not a silently weakened assertion.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. **A run in which every case
 * SKIPPED is NOT an acceptance** — the report must read "5 passed", not
 * "5 skipped".
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 *
 * Anon compute budget: A5 spends exactly ONE of the 3 free computes per anon
 * cookie jar (`ANON_CALC_FREE_USES_BY_SCOPE.ieee485 === 3`). Every other case
 * performs no compute. `retries: 0` (`playwright.preview.config.ts:45`) means
 * that budget cannot silently triple.
 */
import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
// EBATT-371 Sprint 2: the shared owner of the "was the compute accepted?"
// verdict, so the specs driving this calculator cannot drift apart. Legacy's
// submit control carries the same accessible name as Cosmic's
// (`LegacyIEEE485SizingCalculator.tsx:1401`), so the fixture applies unchanged.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

/**
 * The accordion body runs to ~1080 rendered characters (four panels of prose
 * plus two code blocks). Below this floor an "does not contain 0.0043"
 * assertion would be passing because nothing rendered, not because the claim is
 * gone — the vacuity mode `ebatt-413` labels NON-VACUITY FIRST.
 */
const MIN_ACCORDION_TEXT_CHARS = 400;

/**
 * The known-good anchor. Its presence is what makes A3's absence assertions
 * mean something: an empty render, a failed hydration or a 500 page cannot
 * satisfy it. Spec §8.A A3 names this exact precondition. It is also the
 * heading `ieee485-cosmic-legacy-delta.test.ts` pins, so it is a deliberately
 * stable string (spec §4.3).
 */
const DUTY_CYCLE_ANCHOR = "IEEE 485-2020 Duty Cycle Method";

/**
 * The four retired claims (spec §4.1). Case-insensitive, because a
 * reintroduction under different casing is the same defect.
 *
 * Scoped to the accordion region, NOT to the whole page: the page legitimately
 * renders `Manufacturer` in the battery-model card, and a whole-body substring
 * scan of this family is red-on-arrival against correct, out-of-scope code —
 * the exact failure mode spec §4.3 warns about. `0.0043` is the one literal
 * unambiguous enough to also check page-wide (see A3's second half).
 */
const RETIRED_CLAIMS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "the fabricated Kt coefficient 0.0043", pattern: /0\.0043/i },
  { label: "the invented `TRF` symbol", pattern: /TRF/i },
  { label: '"Adjusted Peukert"', pattern: /Adjusted\s+Peukert/i },
  { label: '"Effective Peukert"', pattern: /Effective\s+Peukert/i },
];

/**
 * A2a — the DURABLE pin. ADR-017 ruling (h.2) rules the flat `1.0` at and above
 * 25 °C CONFORMING and explicitly retracts the earlier "defect"
 * characterisation, so this sentence must keep being true even after Table 1
 * interpolation lands. `\s+` throughout because JSX joins the wrapped source
 * lines with a single space and the `°` is U+00B0.
 */
const ONE_SIDEDNESS_PROSE =
  /At\s+or\s+above\s+25\s*°?\s*C\s+no\s+correction\s+is\s+applied/i;

/**
 * A2b — the SPEC-MANDATED numeric pin (spec §8.A A2). Whitespace-tolerant per
 * plan fallback F5: the shipped text is `1 / [1 - 0.01 × (25 - T)]` where `×`
 * is U+00D7 (NOT ASCII `x`) and the source's `&lt;` renders as a literal `<`.
 * A literal-space regex breaks on all of that without the copy being wrong.
 */
const CLOSED_FORM_PIN = /1\s*\/\s*\[?\s*1\s*-\s*0\.01/;

/**
 * The same claim asserted in full, which is strictly stronger than
 * CLOSED_FORM_PIN: it also pins the multiplication sign and the `(25 - T)`
 * term, so a partial regression (e.g. back to a coefficient-only form) cannot
 * satisfy it.
 */
const CLOSED_FORM_FULL = /1\s*\/\s*\[\s*1\s*-\s*0\.01\s*×\s*\(\s*25\s*-\s*T\s*\)\s*\]/;

/** Navigate and assert the response is not a 5xx — a route-2xx IS the first
 *  leg of §8.A (green CI ≠ live edge). */
async function gotoAndAssertOk(page: Page): Promise<void> {
  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${PAGE_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

/**
 * Content-anchored locators, never line numbers.
 *
 * `Accordion` (`LegacyIEEE485SizingCalculator.tsx:121-162`) renders
 *   <div>                                    <- the root this returns
 *     <button><div><Icon/><span>{title}</span></div><Chevron/></button>
 *     <div class="… max-h-0 opacity-0 | max-h-[3000px] opacity-100">
 *       <div class="p-5 pt-0 …">{children}</div>
 *     </div>
 *   </div>
 * The `> button` in the `:has()` makes the match unique to the Accordion root —
 * an ancestor cannot satisfy a DIRECT-child constraint.
 */
function accordionRoot(page: Page, title: string): Locator {
  return page.locator(`div:has(> button:has(span:text-is("${title}")))`);
}

/**
 * Expand an accordion and return its body.
 *
 * The click is NOT optional. The collapsed wrapper is `overflow-hidden` +
 * `max-h-0 opacity-0` (`:156-158`), so in a real browser its box has zero
 * height and Playwright reports every child NOT visible — even though
 * `textContent` is readable. In jsdom the same text is findable with no click
 * at all, which is exactly why a browser leg is required here. **Every
 * `toBeVisible()` in this file comes after this click.**
 */
async function expandAccordion(page: Page, title: string): Promise<Locator> {
  const header = page.getByRole("button", { name: title });
  await expect(
    header,
    `the "${title}" accordion header did not render on the live edge. If the ` +
      "rest of the calculator IS present the accordion was removed; if NOTHING " +
      "renders, the edge is serving a Worker without EBATT-459 Sprint 1 — " +
      "route to the deployer, this is not a Sprint 3 defect.",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await header.click();

  const body = accordionRoot(page, title).locator("> div");
  await expect(
    body,
    `the "${title}" accordion did not expand after clicking its header`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  return body;
}

/** Put the Legacy variant on screen and prove it IS the Legacy variant. */
async function gotoLegacy(
  page: Page,
  context: BrowserContext,
  baseURL: string,
): Promise<void> {
  // The cookie idiom from ebatt-422-design-margin-claim.runtime.spec.ts:247.
  await context.addCookies([{ name: "ui", value: "legacy", url: baseURL }]);
  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "the ui=legacy cookie did not select the Legacy variant, so this case " +
      "would have tested Cosmic and passed for the wrong reason",
  ).toHaveAttribute("data-ui", "legacy");
}

test("[§8.A A1] Legacy (ui=legacy): the calculator page serves on the live edge, not a 500", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await gotoLegacy(page, context, baseURL);

  // Not merely "the HTML shell arrived": the ssr:false chunk must have
  // hydrated, or A2/A3 below would be reading a pre-hydration page.
  await expect(
    page.getByRole("button", { name: "IEEE 485 Methodology" }),
    "the methodology accordion never mounted, so the client bundle did not " +
      "hydrate — that is the failure, not anything about the copy",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
});

test("[§8.A A2] Legacy: the CORRECTED temperature-correction copy is visible in a real browser", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await gotoLegacy(page, context, baseURL);
  const body = await expandAccordion(page, "IEEE 485 Methodology");

  // The heading lost its `(Kt)` suffix in Sprint 1 (spec §4.1) — pin the
  // heading itself so a wholesale panel deletion cannot pass A2a vacuously.
  await expect(
    body.getByRole("heading", { name: "Temperature Correction", exact: true }),
    "the Temperature Correction panel is gone from the accordion",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // ── A2a — the DURABLE pin (ADR-017 ruling (h.2)). ──────────────────────────
  const prose = await body.innerText();
  expect(
    prose,
    "the one-sidedness sentence is gone. ADR-017 (h.2) rules the flat 1.0 at " +
      "and above 25 °C CONFORMING, so this claim must keep being made — it is " +
      "the pin that survives Table 1 interpolation. Got: " +
      JSON.stringify(prose.slice(0, 400)),
  ).toMatch(ONE_SIDEDNESS_PROSE);

  // ── A2b — the SPEC-MANDATED numeric pin. ──────────────────────────────────
  // EXPIRY — ADR-017 ruling (h.1). The closed form `1 / [1 - 0.01 × (25 - T)]`
  // is ADJUDICATED DEFECTIVE: IEEE 485-2020 Table 1 (§6.3.2) is normative, this
  // form does not reproduce it, and it undersizes below 25 °C (20 °C: 1.0526 vs
  // 1.056; 4.4 °C: 1.2594 vs 1.300). When Table 1 interpolation ships, this
  // panel's copy changes and THIS PIN MUST MOVE WITH IT — it is not a defence
  // of the coefficient. The durable pin is A2a (the T < 25 °C one-sidedness,
  // ruled CONFORMING by (h.2)).
  // Do NOT implement Table 1 interpolation here; EBATT-459 is copy-parity only.
  const formula = body.locator("code").first();
  await expect(
    formula,
    "the temperature-correction formula block did not render",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const formulaText = await formula.innerText();
  expect(
    formulaText,
    "spec §8.A A2 requires the shipped correction factor to read " +
      "`1 / [1 - 0.01 …]`. Got: " +
      JSON.stringify(formulaText),
  ).toMatch(CLOSED_FORM_PIN);
  expect(
    formulaText,
    "the formula matched the loose pin but not the full shipped form " +
      "`1 / [1 - 0.01 × (25 - T)]` (× is U+00D7). A partial regression to a " +
      `coefficient-only form is still a regression. Got: ${JSON.stringify(formulaText)}`,
  ).toMatch(CLOSED_FORM_FULL);
});

test("[§8.A A3] Legacy: the four retired claims are absent from the live DOM (non-vacuity first)", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await gotoLegacy(page, context, baseURL);
  const body = await expandAccordion(page, "IEEE 485 Methodology");
  const accordionText = await body.innerText();

  // ── NON-VACUITY FIRST (1/2): a text floor. ────────────────────────────────
  expect(
    accordionText.length,
    `the methodology accordion rendered only ${accordionText.length} ` +
      "characters, so every absence assertion below would pass vacuously. " +
      "The panel did not render — THAT is the failure, not the absence.",
  ).toBeGreaterThan(MIN_ACCORDION_TEXT_CHARS);

  // ── NON-VACUITY FIRST (2/2): the known-good anchor. ───────────────────────
  expect(
    accordionText,
    `the "${DUTY_CYCLE_ANCHOR}" heading is missing, so the accordion is not ` +
      "rendering the content this case claims to inspect (spec §8.A A3 names " +
      "this precondition explicitly)",
  ).toContain(DUTY_CYCLE_ANCHOR);

  // ── Only NOW is an absence meaningful. ────────────────────────────────────
  for (const { label, pattern } of RETIRED_CLAIMS) {
    expect(
      accordionText,
      `${label} is STILL rendered in the Legacy methodology accordion on the ` +
        "live edge. Sprint 1 removed it from source and Sprint 2 pinned that " +
        "with G12/G13, so a hit here means the edge is serving a pre-EBATT-459 " +
        "bundle (route to the deployer) or the claim was reintroduced.",
    ).not.toMatch(pattern);
  }

  // `0.0043` is unambiguous enough to check PAGE-WIDE, which the other three
  // are not (`Manufacturer`/`TRF`-shaped substrings occur legitimately
  // elsewhere — spec §4.3). Spec §1.2's business-value row claims "surfaces
  // still carrying the 0.0043 claim in src/: 0"; this is that claim, at
  // runtime.
  const pageText = await page.locator("body").innerText();
  expect(
    pageText,
    "the fabricated coefficient 0.0043 appears somewhere on the rendered " +
      "Legacy page, outside the accordion this spec cleaned",
  ).not.toMatch(/0\.0043/);
});

test("[§8.A A4] Cosmic (no cookie): the default variant is untouched by this spec", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // No cookie is added: the Playwright `page` fixture gives each test its own
  // fresh context, so this is genuinely the default path.
  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "the cookie-free request did not resolve to the Cosmic variant — the " +
      "EBATT-459 scope boundary (FR-cutover-2) is stated in the plan and this " +
      "is its runtime proof",
  ).toHaveAttribute("data-ui", "cosmic");

  // Deliberately asserts NOTHING about Cosmic's methodology copy: EBATT-459
  // did not touch it, and an assertion here would claim coverage this spec
  // never earned. Cosmic's own copy is covered by
  // `cosmic-ieee485-methodology.test.tsx` and by ebatt-412's runtime spec.
});

test("[§8.A A5] Legacy: a real compute still returns 200 and still renders a positive capacity", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await gotoLegacy(page, context, baseURL);

  // The seeded default duty cycle is a single DC load, 10 kW, 0-60 min
  // (`useIEEE485CalculatorState.ts:192-205`), which the server accepts as-is.
  // Nothing is filled: Legacy's load-row power/start/end inputs carry NO `id`
  // (only `load-watts-*` does), so the `input[id^="load-power-"]` locators the
  // Cosmic-facing specs use do not exist here. Driving the defaults is both
  // simpler and less brittle than reconstructing those locators by label.
  //
  // This spends compute 1 of the 3 free per anon jar. `retries: 0`.
  await clickCalculateAndAssertAccepted(page);

  // `calculateCapacity` auto-expands the "results" section on success
  // (`useIEEE485CalculatorState.ts:830-831`), so no click is needed here.
  const card = page.locator(
    'div:has(> div > span:text-is("Required Battery Capacity"))',
  );
  await expect(
    card,
    "the compute was accepted (200) but the Required Battery Capacity card " +
      "never rendered — `calculatedCapacity` stayed null, so the result " +
      "accordion did not mount",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const cardText = await card.innerText();
  const match = cardText.match(/([\d,]+)\s*Ah/);
  expect(
    match,
    `no "<number> Ah" readout inside the Required Battery Capacity card. ` +
      `Card text was: ${JSON.stringify(cardText)}`,
  ).not.toBeNull();

  const capacity = Number(match![1].replace(/,/g, ""));
  expect(
    Number.isFinite(capacity) && capacity > 0,
    `the rendered capacity parsed to ${capacity}`,
  ).toBe(true);
  console.log(`[§8.A A5] observed required capacity: ${capacity} Ah`);

  // NO expected constant is pinned here — see the file header. The parity claim
  // ("EBATT-459 moved no number") rests on the STATIC proof quoted in the
  // Sprint 3 handoff: the engine and the calculator hook are byte-identical
  // across the whole EBATT-459 range. Plan fallback F1, taken deliberately.
});
