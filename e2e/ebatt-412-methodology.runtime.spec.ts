/**
 * EBATT-412 §8.A runtime acceptance (Sprint 3) — proves, on a REAL Workers edge
 * (not a vitest mock), that the five restored IEEE 485 method popovers mount,
 * open, and carry the CORRECT temperature formula.
 *
 * Sprints 1-2 are pinned by ~40 vitest cases, but vitest mocks the Workers
 * runtime: `.claude/rules/quality-gates.md` treats mock-green as not-done
 * (drawings-500, #304 — server-side render passed every mock, 500'd live).
 * `MethodPopover` pulls in `@floating-ui/react` and mounts a `FloatingPortal`
 * into a `document.body` child created in a `useEffect`; none of that is
 * exercised by jsdom the way a real browser exercises it, and the whole
 * component tree arrives via `dynamic(..., { ssr: false })`.
 *
 *   A1 structural   — all five `method-hint-*` triggers render.
 *   A2 behavioural  — THE regression assertion: the temperature popover opens
 *                     and describes the IEEE 485-2020 §6.3.2 `Table 1` lookup
 *                     the engine performs, never the retired closed-form
 *                     `1 - 0.01` and never Legacy's false `0.0043`; Escape
 *                     closes it. (Retargeted by EBATT-461 Sprint 4b: Sprint 3
 *                     replaced the closed form with the Table 1 lookup, so the
 *                     old anchor pinned copy the engine no longer honoured.)
 *   A3 a11y         — each trigger's accessible name is "How … is calculated",
 *                     not "?" (the glyph `<span>` is aria-hidden, so this must
 *                     assert on the parent BUTTON, never on the testid span).
 *   A4 lazy render  — no popover is in the DOM before a click; the bodies are
 *                     not always-mounted, which is what keeps this prose out of
 *                     the printed report (spec §7).
 *   A5 no-regression— a real compute still returns 200 and still renders a
 *                     positive capacity, and the duty-cycle body carries no
 *                     fabricated clause citation.
 *
 * A2/A3 on the temperature and design-margin hints are also the FIRST
 * real-browser evidence for a nesting the Sprint 2 reviewer flagged and
 * assessed non-blocking: those two triggers are a `<button>` inside a
 * `<label htmlFor=…>` (`CosmicIEEE485SizingCalculator.tsx:1217`, `:1244`). If
 * clicking the `?` activates the associated input instead of opening the
 * popover, A2 fails — that is a REAL finding to report, not something to work
 * around by retargeting the locator.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. A SKIPPED run is not an
 * acceptance: the report must read "5 passed", not "5 skipped".
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 *
 * Route: `/tools/ieee-485-battery-sizing`. Cosmic is the default variant
 * (`IEEE485SizingCalculator.tsx:32`), so a bare goto renders it. Anonymous — no
 * auth, no seeded D1.
 */
import { test, expect } from "@playwright/test";
// EBATT-371 Sprint 2: the shared owner of the "was the compute accepted?"
// verdict, so the specs driving this calculator cannot drift apart.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/**
 * The five anchors, with the accessible name `MethodHint` derives from each
 * entry's title (`` `How ${title} is calculated` ``,
 * `CosmicIEEE485SizingCalculator.tsx:142`). Kept as data so A1 and A3 cannot
 * disagree about which five exist.
 */
const HINTS = [
  {
    key: "ieee485-k-factor",
    label: "How Capacity rating factor (Kt) is calculated",
  },
  { key: "ieee485-aging-factor", label: "How Aging factor is calculated" },
  { key: "ieee485-design-margin", label: "How Design margin is calculated" },
  {
    key: "ieee485-temperature-correction",
    label: "How Temperature correction factor is calculated",
  },
  {
    key: "ieee485-duty-cycle-method",
    label: "How Duty cycle method is calculated",
  },
] as const;

const POPOVER = '[data-testid="method-popover"]';

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

async function gotoCalculator(
  page: import("@playwright/test").Page,
): Promise<void> {
  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `${PAGE_PATH} returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

test("[§8.A A1] all five IEEE 485 method-hint triggers render on the live edge", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoCalculator(page);

  for (const { key } of HINTS) {
    await expect(
      page.getByTestId(`method-hint-${key}`),
      `the "${key}" hint did not render — if ALL FIVE are missing the edge is ` +
        "serving a Worker without EBATT-412 (route to the deployer to " +
        "re-publish), not a Sprint 3 defect",
    ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  }
});

test("[§8.A A2] the temperature popover opens with the CORRECT formula and Escape closes it", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoCalculator(page);

  // Click the BUTTON, not the aria-hidden glyph span. This trigger is nested
  // inside <label htmlFor="temperature-input"> — see the header. A failure here
  // means the label swallowed the activation; report it.
  const trigger = page.getByRole("button", {
    name: "How Temperature correction factor is calculated",
  });
  await expect(trigger).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await trigger.click();

  const popover = page.locator(POPOVER);
  await expect(
    popover,
    "the temperature popover did not open — @floating-ui's FloatingPortal " +
      "mounts into a useEffect-created document.body child, which only a real " +
      "browser exercises",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // The whole point of the spec: the shipped copy describes what the engine
  // does. RETARGETED, EBATT-461 Sprint 4b — this asserted the closed-form
  // `1 - 0.01` until Sprint 3 replaced that arithmetic with the IEEE 485-2020
  // §6.3.2 Table 1 lookup (engine-ieee485.ts:262 ->
  // evaluateTemperatureCorrection), which made the assertion pin a false claim.
  await expect(popover).toContainText("Table 1");
  await expect(
    popover,
    "the popover still shows the retired closed-form correction — the edge is " +
      "serving pre-EBATT-461 copy",
  ).not.toContainText("1 - 0.01");
  await expect(
    popover,
    "the popover shows Legacy's verified-false coefficient 0.0043 — the edge " +
      "is serving pre-EBATT-412 copy, or the false claim was reintroduced",
  ).not.toContainText("0.0043");

  await page.keyboard.press("Escape");
  await expect(
    popover,
    "Escape did not dismiss the popover (useDismiss escapeKey, MethodPopover.tsx:60)",
  ).toHaveCount(0, { timeout: VISIBLE_TIMEOUT_MS });
});

test("[§8.A A3] every trigger exposes a descriptive accessible name, not a bare glyph", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoCalculator(page);

  for (const { key, label } of HINTS) {
    // Asserted on the BUTTON by role+name. The data-testid lives on an
    // aria-hidden span (CosmicIEEE485SizingCalculator.tsx:144-146), so a
    // testid-based a11y assertion would prove nothing about the accessible name.
    await expect(
      page.getByRole("button", { name: label }),
      `the "${key}" trigger no longer exposes the accessible name "${label}" ` +
        '— a screen reader would announce the bare "?" glyph',
    ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  }
});

test("[§8.A A4] popover bodies are lazily mounted — nothing in the DOM before a click", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoCalculator(page);

  // Wait for the tree to actually be hydrated before asserting an ABSENCE,
  // otherwise this passes vacuously against an empty page.
  await expect(page.getByTestId(`method-hint-${HINTS[0].key}`)).toBeVisible({
    timeout: VISIBLE_TIMEOUT_MS,
  });

  await expect(
    page.locator(POPOVER),
    "a method popover is mounted before any click — the bodies became " +
      "always-rendered, which puts this prose into the printed report (spec §7)",
  ).toHaveCount(0);
});

test("[§8.A A5] a real compute still succeeds and the duty-cycle body cites no fabricated clause", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoCalculator(page);

  // EBATT-371 §2.3: `+ Add Load` appends a SECOND row seeded at zero power,
  // which the server refuses at `loads.1.power`, leaving the result unmounted.
  // Fill both rows. The fixture awaits the POST and throws unless it is 200.
  await page.getByRole("button", { name: "+ Add Load" }).click();
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  await page.locator('input[id^="load-power-"]').last().fill("10");
  await clickCalculateAndAssertAccepted(page);

  // Sprint 3 adds no runtime code, so the honest assertion is "a positive,
  // finite capacity still renders", recorded for the handoff. A hardcoded
  // number here would duplicate the EBATT-407 characterization baseline, which
  // is plan items P11/P15's to move — a second copy is a second thing to update.
  const rendered = await page.locator("body").innerText();
  const match = rendered.match(/([\d,]+)\s*Ah/);
  expect(
    match,
    "no `<n> Ah` capacity readout rendered after an accepted compute — the " +
      "result block did not mount",
  ).not.toBeNull();
  const capacity = Number(match![1].replace(/,/g, ""));
  expect(
    Number.isFinite(capacity) && capacity > 0,
    `the rendered capacity parsed to ${capacity}`,
  ).toBe(true);
  console.log(`[§8.A A5] observed required capacity: ${capacity} Ah`);

  const trigger = page.getByRole("button", {
    name: "How Duty cycle method is calculated",
  });
  await trigger.click();
  const popover = page.locator(POPOVER);
  await expect(popover).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  // Spec §2.5: the removed copy cited clauses the standard does not contain.
  await expect(
    popover,
    "the duty-cycle body cites a standards clause again — every sentence must " +
      "trace to engine-ieee485.ts, not to an invented section number",
  ).not.toContainText("Section 6");
});
