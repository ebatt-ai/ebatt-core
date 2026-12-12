/**
 * EBATT-416 §8.A runtime acceptance — the discharge-provenance badges in a REAL
 * browser DOM. Sprint 4 (final).
 *
 * WHAT THIS PROVES. The Sprint 2 badges reach the rendered DOM of
 * `/batteries/{id}`, on the row they describe, byte-exact — driven by a real
 * Chromium against a real Workers origin. Sprint 3's browser-free probe
 * (`scripts/verify-ebatt-416-provenance-runtime.ts`) proves the three copy
 * strings are present in the shipped client chunk; its own header says,
 * correctly, that string-presence is not render-proof. This file supplies that
 * missing half: a string can sit in a chunk that never mounts, or mount on the
 * wrong row.
 *
 * WHAT THIS DOES NOT PROVE, stated plainly because the temptation to overstate
 * it is the failure mode this spec has already been reviewed for:
 *
 *   - Run with `E2E_PREVIEW_BASE_URL=https://ebatt.ai`, it exercises the
 *     **DEPLOYED** bundle — Sprint 2, merged as PR #736 — NOT the working tree
 *     this file is committed on. It is evidence about production, not a build
 *     gate on this branch. Only the `preview:local` mode of
 *     `playwright.preview.config.ts` covers the tree, and that mode stands up
 *     `opennextjs-cloudflare build`, which is the multi-minute path that
 *     false-halted #333 — so it is CI's job, not an in-dispatch gate.
 *   - It asserts nothing about layout. SPEC §8's manual browser checklist item 4
 *     (narrow viewport: the badge must wrap inside the sticky first column and
 *     not force a horizontal scroll) is NOT covered here or anywhere else, and
 *     is recorded as an outstanding operator action in
 *     `docs/architecture-status/EBATT-416-provenance-surface.md`.
 *   - It asserts nothing about the detector's verdicts. Those are EBATT-408's
 *     and are covered by its own suite (SPEC §8, "Not tested here, by design").
 *
 * NO D1 ROW IS INVOLVED. The classification runs client-side, in the browser,
 * over data the page already fetched (`DischargeRateTable.tsx:76-79` calls
 * `classifyRateMap` in a `useMemo`). Intercepting `/api/v1/batteries/1` at the
 * browser therefore exercises the ENTIRE code path under test on the real
 * runtime, with deterministic input, and needs no seeded lithium battery — which
 * is what makes this runnable against any origin.
 *
 * Self-skips unless the Workers-runtime config ran it. The default
 * `playwright.config.ts` testMatch (`**\/*.spec.ts`) is a SUPERSET that also
 * collects this file against `next dev`, so the guard is load-bearing, not
 * decorative.
 */
import { test, expect, type Page, type Locator } from "@playwright/test";

import {
  SYNTHESISED_SERIES_BADGE,
  UNVERIFIED_SERIES_BADGE,
  NON_MEASURED_SERIES_FOOTNOTE,
} from "../src/lib/batteries/badge-copy";
import { AUTH_OK_BODY } from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** The detail route renders `BatteryDetailClient`, which mounts, probes auth,
 *  then fetches. Generous but bounded — a 5xx is caught earlier by the A1 goto
 *  guard, so a timeout here means "mounted but never populated", not "route
 *  broken". */
const HYDRATION_TIMEOUT_MS = 45_000;

/**
 * Fixtures reused VERBATIM from the Sprint 2 jsdom matrix
 * (`src/components/batteries/__tests__/discharge-provenance-badge.test.tsx:52-53`),
 * whose header records that these verdicts were PRINTED by `classifyRateSeries`,
 * not hand-derived:
 *
 *   CONSTANT_AH_GROUP  delivered Ah 100/100/100 -> "derived"  (badge expected)
 *   RISING_AH_GROUP    delivered Ah 100/110/120 -> "measured" (no badge)
 *
 * Reused rather than reinvented so the two suites cannot disagree about what the
 * detector says. Deliberately only two series: a third (`unknown`) row would add
 * a second badged row and complicate A4's "exactly one footnote" without adding
 * coverage the jsdom matrix does not already have.
 */
const CONSTANT_AH_GROUP = { "60": 100, "120": 50, "240": 25 };
const RISING_AH_GROUP = { "60": 100, "120": 55, "240": 30 };

/**
 * `formatEndVoltage` (`DischargeRateTable.tsx:25-29`) renders key `"0"` as the
 * literal `LiFePO4` (the legitimate lithium sentinel, SPEC §2) and `"1.75"` as
 * `1.75 V/cell`. Those two labels are mutually non-substring, which is what makes
 * the row filters below unambiguous.
 */
const LITHIUM_ROW_LABEL = "LiFePO4";
const MEASURED_ROW_LABEL = "1.75 V/cell";

/** Shape = `batteryRowSchema` (`src/lib/batteries/schemas.ts:57-78`). Every
 *  required field is populated even though `BatteryDetailClient` performs NO zod
 *  validation (`:46-49` checks `json.success` and destructures), so the fixture
 *  stays valid if a later sprint adds parsing. */
const FIXTURE_BATTERY = {
  id: 1,
  manufacturer: "E2E Cells",
  model_name: "E2E-LFP-0416",
  product_range: null,
  chemistry: "LiFePO4",
  nominal_voltage: 51.2,
  cell_count: 16,
  nominal_capacity_ah: 100,
  weight_kg: 45,
  dimensions: { length_mm: 442, width_mm: 420, height_mm: 220 },
  design_life_years: 10,
  has_discharge_data: true,
} as const;

/** The `apiSuccess` envelope (`src/lib/api/response.ts:42-53`) — `success`,
 *  `result`, `metadata`. `BatteryDetailClient` reads `json.success` then
 *  `json.result`, so an envelope-shaped body is required; a bare result object
 *  would silently render the error branch. */
const BATTERY_DETAIL_ENVELOPE = {
  success: true,
  result: {
    battery: FIXTURE_BATTERY,
    discharge_rates: { "0": CONSTANT_AH_GROUP, "1.75": RISING_AH_GROUP },
  },
  metadata: {
    standard: "IEEE 485",
    apiVersion: "v1",
    calculatedAt: "2026-08-16T00:00:00.000Z",
    responseTimeMs: 0,
    requestId: "e2e-ebatt-416",
  },
};

/**
 * Rows of the discharge table specifically, anchored on its own header cell
 * (`DischargeRateTable.tsx:113-115`) rather than a bare `table tbody tr` — the
 * page's spec card is a `<dl>`, but anchoring here keeps the locator correct if
 * a future layout adds a table elsewhere on the route.
 */
function dischargeRows(page: Page): Locator {
  return page.locator('table:has(th:text-is("End V/cell")) tbody tr');
}

test("[§8.A] /batteries/1 renders the provenance badge on the derived row only, byte-exact", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // BOTH routes registered BEFORE goto — BatteryDetailClient probes auth in a
  // mount effect (`:26-30`), so a handler installed after navigation loses the
  // race and the page falls to the anonymous sign-in CTA.
  //
  // AUTH_OK_BODY is the house fixture (`e2e/fixtures/dcsc-auth-probe.ts:47-50`)
  // and costs nothing to reuse — but NOT because the client reads its shape.
  // SPEC §8.A step 1 claims BatteryDetailClient "gates its fetch on this shape";
  // it does not. `:28` is `setIsAuthenticated(res.ok)` — the gate is the HTTP
  // STATUS only and the body is ignored. Recorded rather than absorbed.
  await page.route("**/api/auth/check", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: AUTH_OK_BODY,
    }),
  );

  await page.route("**/api/v1/batteries/1", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(BATTERY_DETAIL_ENVELOPE),
    }),
  );

  // ---- A1: the route answers at all (the drawings-500 class check, #304).
  // No runtime spec covers /batteries/{id} today, so this is its first edge
  // assertion.
  const response = await page.goto("/batteries/1");
  expect(response, "navigation to /batteries/1 produced no response").not.toBeNull();
  const status = response!.status();
  expect(status, `GET /batteries/1 returned HTTP ${status}`).toBeGreaterThanOrEqual(200);
  expect(status, `GET /batteries/1 returned HTTP ${status} (5xx = the #304 class)`).toBeLessThan(400);

  // ---- A6: NON-VACUITY SENTINEL. Every negative below (A3, A5) is only
  // meaningful if the search space was actually reached; on a blank page, an
  // unmounted client bundle, or the anonymous sign-in CTA, they would all pass
  // trivially. This spec's one blocking review finding to date was exactly that
  // shape. So: prove BOTH rows exist BEFORE asserting anything is absent.
  const rows = dischargeRows(page);
  const lithiumRow = rows.filter({ hasText: LITHIUM_ROW_LABEL });
  const measuredRow = rows.filter({ hasText: MEASURED_ROW_LABEL });

  await expect(
    lithiumRow,
    "A6 sentinel: the LiFePO4 row never rendered — every absence assertion below would be vacuous",
  ).toHaveCount(1, { timeout: HYDRATION_TIMEOUT_MS });
  await expect(
    measuredRow,
    "A6 sentinel: the 1.75 V/cell row never rendered — A3 would be vacuous",
  ).toHaveCount(1);

  // ---- A2: the derived row carries the synthesised badge, byte-exact.
  // `exact: true` is what makes this a byte-exactness assertion rather than a
  // substring check; the constant is IMPORTED, never retyped, so the assertion
  // cannot be made circular by editing this file.
  await expect(
    lithiumRow.getByText(SYNTHESISED_SERIES_BADGE, { exact: true }),
    "A2: the LiFePO4 (derived) row is missing the synthesised badge",
  ).toHaveCount(1);

  // ---- A3: the measured row carries NEITHER badge. This is the falsifier — it
  // is what separates "the badge rendered on the right row" from "the string is
  // somewhere on the page". A document-wide search would pass with the badge on
  // the wrong row. The row scoping IS the test. Paired with the A6 sentinel
  // above, which proved this row exists.
  await expect(
    measuredRow.getByText(SYNTHESISED_SERIES_BADGE, { exact: true }),
    "A3: the measured 1.75 V/cell row is wrongly carrying the synthesised badge",
  ).toHaveCount(0);
  await expect(
    measuredRow.getByText(UNVERIFIED_SERIES_BADGE, { exact: true }),
    "A3: the measured 1.75 V/cell row is wrongly carrying the unverified badge",
  ).toHaveCount(0);

  // ---- A4: one footnote per TABLE, not one per flagged row
  // (`DischargeRateTable.tsx:156-160`). `toHaveCount(1)` rather than
  // `toBeVisible()`, which would pass with duplicates.
  await expect(
    page.getByText(NON_MEASURED_SERIES_FOOTNOTE, { exact: true }),
    "A4: the non-measured footnote should render exactly once for the table",
  ).toHaveCount(1);

  // ---- A5: the unverified badge appears ZERO times page-wide. This fixture has
  // no `unknown` series, so any occurrence means the two strings were
  // interchanged — the claim↔effect defect SPEC §2 exists to prevent (`derived`
  // is fabrication, `unknown` is a localized datasheet defect; copy that
  // conflates them is itself a defect). Non-vacuous because A2 and A4 just
  // proved this page renders badge and footnote text at all.
  await expect(
    page.getByText(UNVERIFIED_SERIES_BADGE, { exact: true }),
    "A5: the unverified badge rendered for a fixture with no unknown series — the two strings are interchanged",
  ).toHaveCount(0);
});
