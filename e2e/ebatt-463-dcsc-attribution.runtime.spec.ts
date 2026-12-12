/**
 * EBATT-463 Sprint 4 — the DC System Configurator's capacity rating factor must
 * not be attributed to IEEE 485 in the RENDERED DOM (ADR-017 (c.1), RULING at
 * adr/ADR-017-temperature-voltage-window-procurement.md:349-353).
 *
 * THIS FILE IS A SUPPLEMENT. IT IS NOT THE §8.A DISCHARGE (SPEC.md:526).
 * The blocking cover is, and stays:
 *   - Sprint 2's static guard src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts
 *     (cases D-1…D-6) in the REQUIRED `unit-tests` job; and
 *   - Sprint 3's browser-free probe scripts/verify-ebatt-463-dcsc-attribution-runtime.ts
 *     (legs RA-1…RA-9) in the REQUIRED `ebatt-269-runtime` job, registered
 *     un-suppressed at .github/workflows/e2e-runtime-acceptance.yml:1212.
 * This file runs only in `ebatt-269-browser`, which is path-filtered, is not a
 * required context, and is doubly suppressed — `continue-on-error: true`
 * (e2e-runtime-browser.yml:590) and `|| true` (:620). A red R-1/R-2 therefore
 * fails nothing; that is the deliberate design its own header explains, and it
 * is why no §8.A claim may ever rest on this file (SPEC.md:543-544).
 *
 * WHAT IT ADDS THAT THE PROBE STRUCTURALLY CANNOT. The wizard is `dynamic({
 * ssr: false })`, so the browser-free probe can never see #dc-load-power-1 or
 * #dc-env-voltage and RA-8 is anchored to server-rendered literals instead
 * (scripts/verify-ebatt-463-dcsc-attribution-runtime.ts:146,405-406). Only a
 * real browser can assert the HYDRATED tool region — that asymmetry is this
 * file's whole justification, not a second copy of the probe.
 *
 * DEVIATION 1 FROM SPEC §5 — R-3 IS NOT PORTED. The spec lists R-1/R-2/R-3; R-3
 * (unauthenticated POST /api/v1/dc-systems/calculate → 401) already ships
 * browser-free as RA-7 in the REQUIRED job, carrying two corrections the spec's
 * version lacks (`error.type`, not the non-existent `error.code`; and the
 * no-`Origin` invariant that keeps the leg on 401 rather than 403). Porting it
 * would put the weaker copy in the non-required job.
 *
 * DEVIATION 2 FROM SPEC §5 — FORBIDDEN_ON_PAGE IS SPLIT IN TWO. The spec bans
 * bare tokens /IEEE|485|…/ over page.locator("body").innerText(), on the premise
 * that "nothing on this page should say IEEE at all". That premise is false and
 * the assertion is RED ON ARRIVAL: src/components/layout/Footer.tsx:39 renders
 * the link text "IEEE 485 Battery Sizing" on EVERY page, unconditionally, via
 * src/app/layout.tsx:129. That link is correct — it points at a different, real
 * calculator — and must not be deleted to green a test. So:
 *   Layer A — attribution FRAMES over the whole body (a capacity-rating referent
 *             and a standard token in one sentence). Ported from the probe.
 *   Layer B — the spec's strict bare-token ban, scoped to the tool's own subtree,
 *             which excludes header and footer chrome by construction.
 *   Deviation 3 (EBATT-693) — Layer B's SUBJECT is narrowed the way Deviation 2
 *             above narrows its SCOPE: the EBATT-466 / ADR-017 (e) DESIGN_AID_NOTE
 *             is removed by symbol before the scan, after proving every occurrence
 *             in the region is that node. It names the standard that governs
 *             procurement; it does not attribute the capacity rating factor.
 */
import { test, expect, type Page, type Locator } from "@playwright/test";
// Relative (not "@/") import per the e2e house rule; `import type` is erased at
// compile time, so this adds no runtime src/ dependency.
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
import { SIGN_IN_CTA_TEXT } from "./fixtures/dcsc-gate-state";
import {
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "./fixtures/dcsc-auth-probe";
// Relative value import — the ebatt-413-ieee485-aging-claims.runtime.spec.ts:99
// idiom; this module has no imports and no server-only guard.
import { DESIGN_AID_NOTE } from "../src/lib/calculations/shared/reference-only-parameters";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/dc-system-configurator";
/** Pre-click gate assertion budget — donor idiom (ebatt-305 :52). */
const GATE_ASSERT_TIMEOUT_MS = 10_000;
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const ADR_CITE = "ADR-017 (c.1) ruling, adr/ADR-017-temperature-voltage-window-procurement.md:349-353";

/**
 * Layer A. Behaviourally identical to the shipped probe's scan
 * (scripts/verify-ebatt-463-dcsc-attribution-runtime.ts:220-250) — the SOURCE OF
 * TRUTH for this logic. Do not re-derive it: review rounds 82b14a3f and 1132c60f
 * each corrected a defect here (window-scoped negation; anchored \bK_?t\b so the
 * "rt" TAIL of Support/Expert/Report cannot match). Re-typed rather than imported
 * because the probe is a scripts/ module and no shared e2e module exists; a
 * shared one is registry territory (SPEC §9.2), deliberately not created here.
 */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];

/** Applied to the MATCHED WINDOW only, never the whole line — a negation
 *  elsewhere must not launder a real attribution. */
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Every un-negated attribution match in `text`. The scan restarts one character
 *  after each match STARTS, not after it ends, so overlapping frames on one line
 *  are all seen; regexes are cloned because `lastIndex` is mutated. */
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

/** Layer B — the spec's regex, applied ONLY inside the tool's own subtree. */
const FORBIDDEN_IN_TOOL = /IEEE|485|§\s*6\.4|\bK_?t\b|\bR_?t\b/;

/**
 * The tool's own region. TWO <main> elements are in this DOM: the layout's
 * (src/app/layout.tsx:128) and the page's own (src/app/tools/dc-system-configurator/page.tsx:85),
 * nested inside it. <Footer /> is a SIBLING of the layout <main> (layout.tsx:129),
 * so the INNER one is the only region that excludes global chrome. A bare
 * page.locator("main") also trips Playwright strict mode at 2 matches. The count
 * is asserted so a layout change surfaces HERE, loudly, instead of silently
 * rescoping Layer B to a region that legitimately says "IEEE 485".
 */
async function toolRegion(page: Page): Promise<Locator> {
  const mains = page.locator("main");
  await expect(
    mains,
    "expected exactly 2 <main> elements (layout.tsx:128 + the DCSC page's own at page.tsx:85). " +
      "If this changed, Layer B's scope is no longer trustworthy — re-derive it before editing this count",
  ).toHaveCount(2);
  return mains.last();
}

/**
 * Layer B's precondition, and a hazard the plan did not predict. The EBATT-462
 * sub-floor temperature disclosure renders INSIDE the tool region and
 * legitimately contains the literal "IEEE 485" twice
 * (src/lib/calculations/server/dc-system/tables.ts:196-201, rendered at
 * DcRecommendationCards.tsx:225-234). It is the NEGATION of an attribution — it
 * says the clamped factor is NOT IEEE 485 conformant — and ADR-018 (k) requires
 * it. A bare-token ban cannot tell the two apart, so Layer B is only meaningful
 * over a panel with no disclosure rendered. Both tests stub a payload with no
 * `warnings` (DcRecommendationCards.tsx:208 reads `requirement.warnings ?? []`),
 * so the node is absent by construction. Asserting that explicitly means a future
 * fixture change fails with this explanation attached, instead of reading as an
 * ADR-017 violation and getting "fixed" by deleting a correct safety disclosure.
 */
async function assertTokenBanIsMeaningful(page: Page): Promise<void> {
  await expect(
    page.getByTestId("dc-requirement-warnings"),
    "the EBATT-462 temperature disclosure is rendering; it contains 'IEEE 485' by design and is NOT " +
      "an ADR-017 violation. Layer B's bare-token ban is not valid over it — check whether the stubbed " +
      "payload gained a `warnings` entry before treating any Layer B failure below as a product defect",
  ).toHaveCount(0);
}

/**
 * Layer B's second precondition. EBATT-466 / ADR-017 ruling (e) (adr/ADR-017-…:928)
 * renders DESIGN_AID_NOTE — "…Procure against the IEEE 485 sizing result." — in the
 * requirement panel (`data-testid="dc-capacity-design-aid"`). It names the standard
 * that governs PROCUREMENT; it does not attribute the capacity rating factor to it,
 * and Layer A (whole body, note included) is what judges attribution. Remove the
 * note's text by SYMBOL, only after proving every occurrence in the region is
 * exactly that node, so nothing else can hide behind the removal. Never delete or
 * reword the note to make Layer B pass.
 */
async function regionTextWithoutDesignAidNote(tool: Locator): Promise<string> {
  const text = await tool.innerText();
  const notes = tool.getByTestId("dc-capacity-design-aid");
  const noteCount = await notes.count();
  for (let i = 0; i < noteCount; i += 1) {
    expect(
      (await notes.nth(i).innerText()).trim(),
      "dc-capacity-design-aid no longer renders DESIGN_AID_NOTE verbatim — ADR-017 (e) requires it verbatim",
    ).toBe(DESIGN_AID_NOTE);
  }
  const pieces = text.split(DESIGN_AID_NOTE);
  expect(
    pieces.length - 1,
    "DESIGN_AID_NOTE appears in the region outside its dc-capacity-design-aid node",
  ).toBe(noteCount);
  return pieces.join("\n");
}

/** Canned fixture, copied from the donor e2e/ebatt-305-dc-configurator.runtime.spec.ts:62-124.
 *  PINNED FOR LAYER B: none of these values contains the substring "485" (nor a
 *  bare Kt/Rt), which is exactly why the bare-token ban is not tripped by a
 *  rendered figure. Editing a value to something like 4850 would turn R-2 red for
 *  a reason that has nothing to do with ADR-017. */
type RecPayload = NonNullable<DcRecommendApiResult["recommendation"]["cheapest"]>;
function mkPayload(id: number, overrides: Partial<RecPayload> = {}): RecPayload {
  return {
    system: {
      id,
      batteryVoltage: 108,
      chargerAmps: 198,
      batteryCapacityAmpHours: 750,
      chargerEnclosureHeightMm: 2000,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Freestanding charger cabinet",
      batteryEnclosureHeightMm: 1600,
      batteryEnclosureWidthMm: 800,
      batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Battery stand",
      chargerInputSupply: 415,
      chargerInputMcbPolesCount: 3,
      chargerInputMcbPolesRating: 63,
      vendorDescription: `Vendor system ${id}`,
      countryOfOrigin: "Australia",
      originLatitudeDeg: -33.92101,
      originLongitudeDeg: 151.184037,
      totalPrice: 38500,
      currencyType: "AUD",
    },
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: `GS-${id}`,
    landedCostCurrencyConversion: 0.65,
    deliveryCostFactor: 1.05,
    estimatedLandedCost: 26280,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    ...overrides,
  };
}

const REQUIREMENT: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.37,
  totalLoadWatts: 5000,
  totalEnergyDemandWh: 25000,
  designEnergyDemandWh: 30250,
  optimumBatteryCapacityAh: 700,
  continuousLoadCurrentA: 104.2,
  optimumChargerContinuousRatingA: 116.4,
};

const RECOMMEND_RESULT: DcRecommendApiResult = {
  requirement: REQUIREMENT,
  recommendation: {
    cheapest: mkPayload(12956),
    smallest: mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
    candidateCount: 676,
    deliveryEstimated: true,
  },
  skippedOriginRows: 0,
};

/** Layers B then A against a page already in the state under test. */
async function assertNoStandardAttribution(page: Page, where: string): Promise<void> {
  const tool = await toolRegion(page);
  await assertTokenBanIsMeaningful(page);
  expect(
    await regionTextWithoutDesignAidNote(tool),
    `${where}: the DC System Configurator's own region cites IEEE 485 / §6.4 / K_t / R_t. ` +
      `The ported CAPACITY_RATING_KNOTS table has no standard basis — ${ADR_CITE}`,
  ).not.toMatch(FORBIDDEN_IN_TOOL);
  expect(
    attributionHits(`${where} body`, await page.locator("body").innerText()),
    `${where}: a capacity-rating referent and a standard token appear in one rendered sentence — ${ADR_CITE}`,
  ).toEqual([]);
}

test("[R-1] anonymous first paint — hydrated DCSC region cites no standard for the capacity rating factor", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);
  // Non-vacuity, and the reason this file exists: both fields belong to the
  // `ssr: false` wizard, so their visibility proves HYDRATION — the one thing
  // RA-8 structurally cannot assert. An absence check over an unhydrated shell
  // would pass for the wrong reason.
  await expect(page.locator("#dc-load-power-1")).toBeVisible();
  await expect(page.locator("#dc-env-voltage")).toBeVisible();

  await assertNoStandardAttribution(page, "R-1 first paint");
});

test("[R-2] populated results panel — the Capacity rating factor row renders with no standard attribution", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const authProbe = await installAuthCheckCounter(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: REQUIREMENT, metadata: {} }),
    }),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: RECOMMEND_RESULT, metadata: {} }),
    }),
  );

  await page.goto(PAGE_PATH);
  await page.locator("#dc-load-power-1").fill("5000");
  await page.locator("#dc-load-duration-1").fill("300");

  // Donor idiom (ebatt-305 :208-217): name a closed gate in 10 s rather than
  // burning the 120 s budget inside .click() on a disabled button.
  await withAuthProbeDiagnostics(authProbe, async () => {
    await expect(
      page.getByRole("link", { name: SIGN_IN_CTA_TEXT, exact: true }),
      "DCSC right panel shows the anonymous sign-in CTA despite the stubbed authenticated /api/auth/check — the gate is held by auth, not validation",
    ).toHaveCount(0, { timeout: GATE_ASSERT_TIMEOUT_MS });
    await expect(
      page.getByRole("button", { name: "Get recommendations", exact: true }),
      "the recommend button never became enabled; read the settled disjunct (auth, validation, or an in-flight recommend) off the attached failure snapshot",
    ).toBeEnabled({ timeout: GATE_ASSERT_TIMEOUT_MS });
  }, page);

  await page.getByRole("button", { name: "Get recommendations" }).click();

  // Non-vacuity FIRST — an empty panel passes every absence check ever written.
  // The row label is pinned at src/components/tools/DcRecommendationCards.tsx:193.
  await expect(page.getByText("Capacity rating factor")).toBeVisible();
  await expect(page.getByText("INDICATIVE · 2019-2020")).toHaveCount(2);
  await expect(page.getByText("Review status: unreviewed")).toHaveCount(2);

  // The exception Layer B grants must be exercised, not merely tolerated.
  await expect(page.getByTestId("dc-capacity-design-aid")).toHaveCount(1);

  await assertNoStandardAttribution(page, "R-2 populated panel");
});
