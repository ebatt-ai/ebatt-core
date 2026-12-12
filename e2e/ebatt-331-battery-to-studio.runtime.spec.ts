/**
 * EBATT-331 §8.A runtime acceptance — Playwright against a REAL Workers runtime
 * (non-blocking CI: e2e-runtime-acceptance.yml picks this file up via the
 * `**\/*.runtime.spec.ts` glob in playwright.preview.config.ts). Models on
 * e2e/ebatt-306-dc-send.runtime.spec.ts.
 *
 * Proves the IEEE 485 → Design Studio battery handoff at the edge (unit tests
 * mock sessionStorage + the DOM; only a real preview proves the button writes
 * under the exact key and the studio's mount effect reads/prefills it — the
 * drawings-500 lesson, #304):
 *
 *   1 — WRITER (route-intercepted, stubbed auth + picker): drive the IEEE 485
 *       calculator's picker to a selected battery, install a sessionStorage
 *       setItem spy that mirrors writes of ebatt:battery-system-send under a
 *       separate spy key (survives window.location.assign, never consumed by the
 *       studio's read-once reader — the EBATT-306 S6-1 pattern), click "Send to
 *       Design Studio", assert the tab lands on /design-studio (2xx, not 500)
 *       and the spied payload is version 1 with the axis-mapped battery dims.
 *   2 — READER, NO PROJECT (deterministic, load-bearing): addInitScript seeds a
 *       fresh ebatt:battery-system-send payload (savedAt = Date.now() at document
 *       init, inside TTL); anonymous (provider `project` stays null → no
 *       hydration race); load /design-studio; assert the confirmation chip text
 *       "Battery from IEEE 485 sizing: {model} · {count} blocks" (middot U+00B7)
 *       is visible and the Battery Count input value equals the payload count.
 *       Does NOT POST /api/v1/spatial/optimize → never hits the wrangler-route
 *       Host/Origin 403 skip (No-Smoke/iwo-dbos-stack#46) → this is the
 *       always-runnable §8.A verdict.
 *
 * The Phase-2 async-overwrite race-fix regression guard (an active project whose
 * battery snapshot must NOT overwrite the explicit handoff) is proven by the
 * jsdom test src/app/room-layout-3d/__tests__/battery-send-reassert.test.tsx
 * (F-2 fallback): the e2e seed (scripts/seed-design-studio-e2e.ts) seeds a
 * project_contexts row with NO battery snapshot, so a preview Assertion 3 cannot
 * be made to exercise the collision; the jsdom test drives a REAL null→project
 * transition (not a mock-flip) and asserts the handoff battery-dim fields survive
 * hydration. See the builder handoff (F-2 disclosed).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided — a
 * `next dev` run cannot populate __cloudflare-context__.
 */
import { test, expect, type Page } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

/* ROUTE CORRECTION (EBATT-362, load-bearing). This spec previously drove
 * `/tools?tab=battery`. `src/app/tools/page.tsx` is a STATIC link-card landing
 * page: it reads no `searchParams` and imports no calculator, so the picker
 * affordance could never appear there and `[S2-1]` burned its full 120s budget
 * (registry row 19, EBATT-347 `:133`; static proof EBATT-354 §3 H3). The IEEE 485
 * calculator renders at `/tools/ieee-485-battery-sizing`
 * (`src/app/tools/ieee-485-battery-sizing/page.tsx:97`) — the same correction
 * `ebatt-335-add-charger.runtime.spec.ts:33-40` documents for this component.
 *
 * COSMIC-ONLY: the "Send to Design Studio" button asserted below exists solely in
 * CosmicIEEE485SizingCalculator (`:986`); LegacyIEEE485SizingCalculator has no
 * send-to-studio bridge at all. Safe by default — `readUiFlag()` returns
 * DEFAULT_FLAG "cosmic" (`src/lib/flags/ui-flag.ts:5`) and Playwright's fresh
 * context sets no `ui` cookie — but a default flip would break this test.
 */
const CALC_PATH = "/tools/ieee-485-battery-sizing";
const STUDIO_PATH = "/design-studio";
const SEND_KEY = "ebatt:battery-system-send";
const SPY_KEY = "ebatt:e2e-battery-send-spy";

/* DIAGNOSABILITY BUDGET (EBATT-362 Sprint 2). Before the route correction above,
 * every failure of [S2-1] looked identical: one anonymous 120s timeout on the
 * picker click. The nine steps past the picker have never executed in any run, so
 * the two constants below bound each leg and each assertion below names the layer
 * a failure implicates. 45_000 + 3 x 15_000 = 90_000ms, inside [S2-1]'s 120s
 * test.setTimeout budget, so a real failure surfaces with its own message rather
 * than being swallowed by the test-level timeout. */

/** The first affordance is hydration-bound: IEEE485SizingCalculator is a
 *  `dynamic(..., { ssr: false, loading: () => null })` import, so nothing renders
 *  until the client chunk loads and hydrates. Generous, but bounded and
 *  attributable — a route that 5xx'd is caught earlier by the goto guard. */
const HYDRATION_TIMEOUT_MS = 45_000;
/** Post-hydration steps are DOM-local (modal open, stubbed fetch, ternary flip).
 *  A slow one is a real defect, not a cold chunk. */
const STEP_TIMEOUT_MS = 15_000;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** A deterministic catalog battery for the writer drive. Shape = BatteryRow
 *  (src/lib/batteries/schemas.ts L57–78). The axis mapping the bridge applies
 *  (spec §2): width_mm→widthMm, length_mm→depthMm, height_mm→heightMm. */
const FIXTURE_BATTERY = {
  id: 4821,
  manufacturer: "E2E Cells",
  model_name: "E2E-BAT-4821",
  product_range: null,
  chemistry: "VRLA",
  nominal_voltage: 2,
  cell_count: 1,
  nominal_capacity_ah: 1500,
  weight_kg: 62,
  dimensions: { length_mm: 400, width_mm: 200, height_mm: 350 },
  design_life_years: 15,
  has_discharge_data: true,
} as const;

const fulfillJson = (payload: unknown): { status: number; contentType: string; body: string } => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(payload),
});

/** Locate the Battery Count number input. DesignNumberField renders an
 *  unassociated `<label>Battery Count</label>` immediately followed by its
 *  `<input type="number">` (DesignFormPanel.tsx L684–693), so select the label's
 *  adjacent-sibling input rather than getByLabel. */
function batteryCountInput(page: Page) {
  return page.locator('label:text-is("Battery Count") + input');
}

test("[S2-1] writer — picker → 'Send to Design Studio' writes a version-1 payload under ebatt:battery-system-send and lands on /design-studio", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // Storage spy: mirror writes of the send key under a spy key that (a) survives
  // the window.location.assign navigation (same tab, same origin) and (b) the
  // studio's read-once-remove reader never consumes (the EBATT-306 S6-1 pattern).
  await page.addInitScript(
    ({ key, spyKey }) => {
      const original = window.sessionStorage.setItem.bind(window.sessionStorage);
      window.sessionStorage.setItem = (k: string, v: string): void => {
        original(k, v);
        if (k === key) original(spyKey, v);
      };
    },
    { key: SEND_KEY, spyKey: SPY_KEY },
  );

  // Stub auth + the picker's catalog list and detail endpoints so the flow reaches
  // a selected battery deterministically (the ebatt-305/306 donor pattern; the exact
  // endpoints are CatalogBatteryTab.tsx L79/L122 — R-2 in the plan). No seeded D1.
  await page.route("**/api/auth/check", (route) =>
    route.fulfill(fulfillJson({
      authenticated: true,
      user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
    })),
  );
  await page.route("**/api/v1/batteries?**", (route) =>
    route.fulfill(fulfillJson({
      success: true,
      result: {
        batteries: [FIXTURE_BATTERY],
        pagination: { page: 1, limit: 50, total: 1, total_pages: 1 },
      },
    })),
  );
  await page.route(`**/api/v1/batteries/${FIXTURE_BATTERY.id}`, (route) =>
    route.fulfill(fulfillJson({
      success: true,
      result: { battery: FIXTURE_BATTERY, discharge_rates: {} },
    })),
  );

  // A route-2xx here is itself part of the §8.A guard (green CI ≠ live edge) and
  // is what separates "the document was never served" from "served but never
  // hydrated" (EBATT-354 H2) in the next assertion. Idiom copied verbatim from
  // e2e/ebatt-335-add-charger.runtime.spec.ts:119-126, which drives this same route.
  const resp = await page.goto(CALC_PATH);
  expect(resp, `GET ${CALC_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Open the battery picker, pick the fixture battery → the Selected Battery panel
  // (with the send button) renders. (The Cosmic calculator reaches selectedBattery
  // via the picker; "Find Best Battery" is only an on-error retry — plan R-2.)
  const pickerButton = page.getByRole("button", { name: "Select Battery Model" });
  await expect(
    pickerButton,
    `the picker affordance never appeared at ${CALC_PATH}. The route-status guard ` +
      "above passed, so the document WAS served — suspect the client layer: the " +
      "ssr:false calculator chunk never loaded or never hydrated (EBATT-354 H2), " +
      'or readUiFlag() did not return "cosmic" (src/lib/flags/ui-flag.ts:5).',
  ).toBeVisible({ timeout: HYDRATION_TIMEOUT_MS });
  await pickerButton.click();

  const catalogRow = page.getByText(FIXTURE_BATTERY.model_name);
  await expect(
    catalogRow,
    `the picker modal opened but "${FIXTURE_BATTERY.model_name}" never appeared in ` +
      "the catalog. Suspect the stub layer: the `**/api/v1/batteries?**` route stub " +
      "did not populate CatalogBatteryTab (CatalogBatteryTab.tsx:79), or the modal " +
      'did not open on the "catalog" tab.',
  ).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  await catalogRow.click();

  const sendButton = page.getByRole("button", { name: "Send to Design Studio" });
  await expect(
    sendButton,
    "a battery was selected but the send affordance is absent. Suspect the UI " +
      "variant: LegacyIEEE485SizingCalculator has NO send-to-studio bridge at all " +
      "(the button exists only in CosmicIEEE485SizingCalculator:986) — check the " +
      "`ui` cookie and DEFAULT_FLAG. Otherwise the `**/api/v1/batteries/" +
      `${FIXTURE_BATTERY.id}\` detail stub did not reach handleBatterySelected.`,
  ).toBeVisible({ timeout: STEP_TIMEOUT_MS });

  await sendButton.click();
  await page
    .waitForURL(`**${STUDIO_PATH}`, { timeout: STEP_TIMEOUT_MS })
    .catch((error: unknown) => {
      // Rethrow with the layer named — a bare waitForURL timeout says only that a
      // URL did not match, which is the least useful half of the story.
      throw new Error(
        `the send button was clicked but the tab never landed on ${STUDIO_PATH} ` +
          `within ${STEP_TIMEOUT_MS}ms. Suspect the bridge layer: ` +
          "writeBatterySendPayload threw, or window.location.assign " +
          `("${STUDIO_PATH}") (CosmicIEEE485SizingCalculator:975-982) did not fire. ` +
          `Underlying: ${error instanceof Error ? error.message : String(error)}`,
      );
    });

  const spied = await page.evaluate((spyKey) => window.sessionStorage.getItem(spyKey), SPY_KEY);
  expect(spied, "the send click writes the payload before navigating").not.toBeNull();
  const payload = JSON.parse(spied as string) as {
    version: number;
    battery: { widthMm: number; depthMm: number; heightMm: number; count: number };
  };
  expect(payload.version).toBe(1);
  // Axis mapping (spec §2): width_mm→widthMm, length_mm→depthMm, height_mm→heightMm.
  expect(payload.battery.widthMm).toBe(FIXTURE_BATTERY.dimensions.width_mm);
  expect(payload.battery.depthMm).toBe(FIXTURE_BATTERY.dimensions.length_mm);
  expect(payload.battery.heightMm).toBe(FIXTURE_BATTERY.dimensions.height_mm);
  // Count is systemVoltage-derived when no selection engine ran (picker path):
  // round(systemVoltage / nominalVoltage), clamped ≥ 1 — a finite positive integer.
  expect(Number.isFinite(payload.battery.count)).toBe(true);
  expect(payload.battery.count).toBeGreaterThanOrEqual(1);
});

test("[S2-2] reader (no project) — seeded payload renders the confirmation chip and prefills Battery Count on /design-studio", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const MODEL = "E2E-BRIDGE-7";
  const COUNT = 42;
  // Pre-seed the one-shot send payload before any studio script runs; savedAt
  // stamps in-browser at document-init → always inside the 30-min TTL.
  await page.addInitScript(
    ({ key, model, count }) => {
      window.sessionStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          systemVoltageV: 48,
          battery: {
            model,
            manufacturer: "E2E",
            chemistry: "VRLA",
            capacityAh: 1500,
            widthMm: 200,
            depthMm: 400,
            heightMm: 350,
            nominalVoltageV: 2,
            count,
          },
        }),
      );
    },
    { key: SEND_KEY, model: MODEL, count: COUNT },
  );

  await page.goto(STUDIO_PATH);

  // The mount effect reads-once the payload → design mode + confirmation chip.
  // Middot is U+00B7, single-spaced on each side (matches the reader chip JSX).
  await expect(
    page.getByText(`Battery from IEEE 485 sizing: ${MODEL} · ${COUNT} blocks`),
  ).toBeVisible({ timeout: 30_000 });
  await expect(batteryCountInput(page)).toHaveValue(String(COUNT));
});
