/**
 * EBATT-462 Sprint 5c — Probe B, the BROWSER SUPPLEMENT to §8.A (SPEC.md:732).
 *
 * WHAT THIS IS NOT: the §8.A discharge. Gate amendment 2 (SPEC.md:701-708)
 * calls a browser spec "a supplement, never the discharge" (SPEC.md:695), and
 * §8.A was DISCHARGED IN SPRINT 5b by the browser-free probe
 * `scripts/verify-ebatt-462-dcsc-temperature-runtime.ts` (11 legs RA-1…RA-11,
 * registered at e2e-runtime-acceptance.yml:1193 in the REQUIRED job
 * `ebatt-269-runtime`). That probe is untouched by this sprint and remains the
 * discharge. This file runs in `ebatt-269-browser`, which carries
 * `continue-on-error: true` (e2e-runtime-browser.yml:547) and `|| true` (:577)
 * and is DELIBERATELY never a required context — so nothing here gates
 * anything. Reporting a green run of this file as the §8.A pass would be the
 * drawings-500 (#304) failure mode.
 *
 * Legs are labelled `[§8.A B1..B3]` and MUST NOT use an `RA-` prefix: the §8.A
 * floor is a count of `PASS  RA-` lines in the `ebatt-269-runtime` log, and an
 * `RA-` label emitted from this other job cannot raise that floor but can
 * corrupt a cross-log derivation of it. EBATT-462's expected `PASS  RA-` leg
 * count stays exactly 11. (Sprint 5c plan D2; EBATT-459 set the precedent.)
 *
 * What it DOES prove — the one assertion that genuinely needs a DOM:
 *   [§8.A B1] at -5 °C the sub-floor disclosure RENDERS in the requirement
 *             panel, naming the 4.4 °C floor, IEEE 485-2020 Table 1 and the
 *             manufacturer deferral, and claiming no conformance.
 *   [§8.A B2] the "Temperature correction factor" row still reads its number
 *             beside that note — spec case 12: the disclosure QUALIFIES the
 *             value, it never hides it.
 *   [§8.A B3] non-vacuity: at 25 °C the note is absent and the factor reads
 *             1.000. Without B3 a testid typo or a permanently-rendered
 *             container would pass B1 silently. (Not in the spec; added by
 *             Sprint 5c plan Phase 1.6 because B1 alone is a guard nobody has
 *             seen fail.)
 *
 * Anonymous + fully stubbed (plan D4), exactly as ebatt-305 test 3: no cookie
 * forging, no seeded D1. The ENGINE half is already proven by Sprint 5b's
 * authenticated probe; Probe B's subject is the DOM and nothing else.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts:38) or an external preview URL is provided.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import per the e2e house rule; `import type` is erased at
// compile time — no runtime src/ dependency.
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
// Sprint 5 of EBATT-368 owns the counting auth stub and its byte-identical body
// (useAuthCheck.ts:28-45's exact contract), shared with ebatt-305/ebatt-330.
import {
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/dc-system-configurator";
/** Pre-click gate assertion budget — see ebatt-305's [S6-3] comment. */
const GATE_ASSERT_TIMEOUT_MS = 10_000;
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Byte-for-byte what `temperatureCorrectionNoticeFor(-5)` returns
 *  (src/lib/calculations/server/dc-system/tables.ts:165-174), including the
 *  `°C` degree signs and the apostrophe in `table's`. HARDCODED on purpose:
 *  probe convention is no `src/` value imports (verify-dc-recommend-runtime.ts:60)
 *  — a probe that imports the thing it checks cannot catch it changing. */
const SUBFLOOR_NOTICE =
  "Battery temperature -5 °C is below 4.4 °C, the lowest temperature in " +
  "IEEE 485-2020 Table 1. The correction factor is clamped to the table's " +
  "floor value and is NOT an IEEE 485 conformant value; below this limit the " +
  "standard defers to the battery manufacturer. Consult the manufacturer for " +
  "this design.";

type RecPayload = NonNullable<DcRecommendApiResult["recommendation"]["cheapest"]>;

/** Canned catalog payload — duplicated from ebatt-305's own constant by design
 *  (its plan D1: local fixture, distinct ids so two cards render). Irrelevant to
 *  every assertion below; it exists only so the recommend response is
 *  well-formed enough for the page to settle. */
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

/** The requirement the panel renders. `warnings` is the Sprint 3 channel
 *  (DcSystemDisplayOutputs, dc-system-types.ts:71); the other eight numbers are
 *  inert filler for the rows this probe does not assert on. */
function mkRequirement(
  batteryTemperatureCorrectionFactor: number,
  warnings: string[],
): DcRecommendApiResult["requirement"] {
  return {
    batteryAgingFactor: 1.25,
    capacityRatingFactor: 1.1,
    batteryTemperatureCorrectionFactor,
    totalLoadWatts: 5000,
    totalEnergyDemandWh: 25000,
    designEnergyDemandWh: 30250,
    optimumBatteryCapacityAh: 700,
    continuousLoadCurrentA: 104.2,
    optimumChargerContinuousRatingA: 116.4,
    warnings,
  };
}

/** BOTH endpoints must carry the SAME requirement: the debounced calculate
 *  effect fires on every form edit (useDcConfiguratorState.ts:133, which reads
 *  `result` directly) and would otherwise overwrite the recommend payload
 *  (:178-181, which reads `result.requirement`) with a warning-free one. */
async function installStubs(
  page: import("@playwright/test").Page,
  requirement: DcRecommendApiResult["requirement"],
): Promise<Awaited<ReturnType<typeof installAuthCheckCounter>>> {
  const authProbe = await installAuthCheckCounter(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: requirement, metadata: {} }),
    }),
  );
  const recommendResult: DcRecommendApiResult = {
    requirement,
    recommendation: {
      cheapest: mkPayload(12956),
      smallest: mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
      candidateCount: 676,
      deliveryEstimated: true,
    },
    skippedOriginRows: 0,
  };
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: recommendResult, metadata: {} }),
    }),
  );
  return authProbe;
}

/** ebatt-305:186-219's gate sequence, verbatim in shape: the §2.3 defaults leave
 *  exactly these two fields empty, so filling them makes the form valid, which
 *  (with stubbed auth) enables the button. The diagnostics wrapper is what names
 *  a closed gate in 10 s instead of burning the 120 s budget inside `.click()`
 *  on a permanently disabled button. */
async function driveRecommend(
  page: import("@playwright/test").Page,
  authProbe: Awaited<ReturnType<typeof installAuthCheckCounter>>,
): Promise<void> {
  await page.goto(PAGE_PATH);
  await page.locator("#dc-load-power-1").fill("5000");
  await page.locator("#dc-load-duration-1").fill("300");

  await withAuthProbeDiagnostics(
    authProbe,
    async () => {
      await expect(
        page.getByRole("button", { name: "Get recommendations", exact: true }),
        "the recommend button never became enabled — read the settled disjunct (auth, validation, or an in-flight recommend) off the attached failure snapshot",
      ).toBeEnabled({ timeout: GATE_ASSERT_TIMEOUT_MS });
    },
    page,
  );

  await page.getByRole("button", { name: "Get recommendations", exact: true }).click();
}

/** The `<dd>` beside the factor row's `<dt>` — they are siblings inside Row
 *  (DcRecommendationCards.tsx:45-52), so the CSS `+` combinator pins the VALUE
 *  cell rather than any ancestor that merely contains the label text. */
const FACTOR_VALUE = 'dt:text-is("Temperature correction factor") + dd';

test("[§8.A B1] sub-floor disclosure renders in the requirement panel at -5 °C", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const authProbe = await installStubs(page, mkRequirement(1.3, [SUBFLOOR_NOTICE]));
  await driveRecommend(page, authProbe);

  const note = page.getByTestId("dc-requirement-warnings");
  await expect(note).toBeVisible();

  const text = (await note.innerText()).replace(/\s+/g, " ").trim();
  expect(text).toContain("-5");
  expect(text).toContain("4.4");
  expect(text).toContain("IEEE 485-2020 Table 1");
  expect(text).toMatch(/defers to the battery manufacturer/);

  // Mirrors Sprint 3's case 8 AS IMPLEMENTED
  // (dc-system-temperature-table.test.ts:196-206), not as the spec worded it.
  // The spec asks for `not.toMatch(/conform|complies|compliant/i)`, but the
  // notice's own safety wording contains "is NOT an IEEE 485 conformant value"
  // — a negated disclaimer, which matches /conform/i, so that assertion is
  // unsatisfiable against the string it guards. The intent — "it must not CLAIM
  // conformance" — is preserved: require the negated disclaimer, strip that one
  // sanctioned occurrence, then assert no conformance language survives.
  // Weakening the safety wording to satisfy a regex would be backwards.
  expect(text).toMatch(/NOT an IEEE 485 conformant value/);
  expect(text).not.toMatch(/\bcomplies\b|\bcompliant\b/i);
  expect(text.replace("NOT an IEEE 485 conformant value", "")).not.toMatch(/conform/i);
});

test("[§8.A B2] the temperature correction factor still reads 1.300 beside the disclosure", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const authProbe = await installStubs(page, mkRequirement(1.3, [SUBFLOOR_NOTICE]));
  await driveRecommend(page, authProbe);

  // Asserted while the note is in the SAME DOM — spec case 12 is a conjunction
  // ("the disclosure qualifies the value; it never hides it"), so checking the
  // number on a page with no note would prove the wrong thing.
  await expect(page.getByTestId("dc-requirement-warnings")).toBeVisible();
  // EXACT, not a substring. `1.3` would also match `1.300`, `1.375` and `21.3`
  // — it would pass for the wrong reason. The rendered cell is `1.300` because
  // the row is unitless and formatOutput returns `value.toPrecision(4)`
  // (DcRecommendationCards.tsx:194, :197-201); `(1.3).toPrecision(4) === "1.300"`.
  // Sprint 5c plan D1: this is a DEVIATION from SPEC.md:732's literal "1.3",
  // which the shipped renderer does not produce. If this ever reads something
  // else, plan F4 applies — report it, do NOT tune the literal; a mismatch means
  // formatOutput or the stub shape changed, and the pin is doing its job.
  await expect(page.locator(FACTOR_VALUE)).toHaveText("1.300");
});

test("[§8.A B3] non-vacuity — at 25 °C no disclosure renders and the factor reads 1.000", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // 25 °C is above the 4.4 °C floor, so temperatureCorrectionNoticeFor returns
  // null (tables.ts:166) and the engine emits an EMPTY warnings array — the
  // panel's `warnings.length > 0` guard (DcRecommendationCards.tsx:225) must
  // then render nothing at all.
  const authProbe = await installStubs(page, mkRequirement(1.0, []));
  await driveRecommend(page, authProbe);

  // The factor row proves the panel actually rendered, so the count-0 below is
  // a real absence rather than an unrendered page passing trivially.
  await expect(page.locator(FACTOR_VALUE)).toHaveText("1.000");
  await expect(page.getByTestId("dc-requirement-warnings")).toHaveCount(0);
});
