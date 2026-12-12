/**
 * EBATT-410 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview (not a vitest mock), that the three IEEE 485 deliverables
 * remounted by Sprints 1-2 reach the DEFAULT production path of the Cosmic
 * calculator and actually work in a browser.
 *
 * Green vitest is structurally insufficient here: all three components render
 * `@react-pdf/renderer` in the browser through a freshly added `next/dynamic`
 * boundary, and a client-side PDF render that fails only on the real bundle is
 * precisely the drawings-500 (#304) shape this gate exists for.
 *
 *   RA-1 (surface, authed, DEFAULT variant — the load-bearing case): after a
 *        real sizing, "Download Calculation Record", "Download Single-Line
 *        Diagram" and (given E2E_PROJECT_ID) [data-testid="sld-save-button"]
 *        are visible. Proves the remount reached the path users are served.
 *   RA-2 (the download really produces a PDF): clicking the calculation-record
 *        button fires a browser `download` event whose suggested filename matches
 *        /^ieee485-calculation-record-\d+\.pdf$/
 *        (IEEE485ComplianceCertDownload.tsx, built from
 *        CALCULATION_RECORD_FILENAME_SLUG) and the button never enters its
 *        "Error Generating Calculation Record" state. No jsdom test can claim this.
 *        Labels renamed by EBATT-424 Sprint 2 (PRD §10.1); this spec is the only
 *        runtime consumer of those strings, so it moves in the same commit.
 *   RA-3 (the gate holds on the live edge): with NO session cookie, none of the
 *        three affordances is present. A leak here is the §2.2 payment bypass —
 *        this is the only assertion that would catch it in production shape.
 *   RA-4 (no collateral damage): GET /tools/ieee-485-battery-sizing returns
 *        HTTP 200 and the calculator renders, evidencing that the new
 *        dynamic-import boundaries did not break the Cosmic chunk.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). RA-1/RA-2 are authenticated (the deliverables are
 * gated on `authentication.isAuthenticated`, CosmicIEEE485SizingCalculator.tsx
 * :806/:818/:832) so they also require E2E_SESSION_COOKIE; RA-1's Save-SLD leg
 * additionally requires E2E_PROJECT_ID. Auto-discovered by the
 * `**\/*.runtime.spec.ts` glob. The browser workflow runs it NON-BLOCKING
 * (continue-on-error + `|| true`), so a green CI run is NOT evidence that §8.A
 * passed — the Tester must run it and read the per-case result. A run where
 * every case skipped is `outcome: "partial"`, not success.
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-323/335 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const PROJECT_ID = process.env.E2E_PROJECT_ID;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. The deliverables are auth-gated, so RA-1/RA-2 cannot run without it.";

/** User-facing labels — asserted instead of the `ieee485-*-mount` wrappers on
 *  purpose: the wrappers are jsdom's handle, these strings are what the user
 *  actually sees (IEEE485ComplianceCertDownload.tsx:74, SingleLineDiagramDownload.tsx:78). */
const CERT_LABEL = "Download Calculation Record";
const SLD_LABEL = "Download Single-Line Diagram";
const SAVE_TESTID = "sld-save-button";
const CERT_ERROR_LABEL = "Error Generating Calculation Record";
const CALC_BUTTON = "Calculate Battery Capacity";

// Playwright defaults `acceptDownloads` to true; pinned explicitly so RA-2 does
// not silently depend on that default. Set HERE, not in the shared
// playwright.preview.config.ts — editing that shared config is out of scope for
// this sprint.
test.use({ acceptDownloads: true });

/** Navigate and assert the response is not a 5xx — a route-2xx is itself part
 *  of the §8.A guard (green CI ≠ live edge). */
async function gotoAndAssertOk(page: Page, path: string): Promise<number> {
  const resp = await page.goto(path);
  expect(resp, `GET ${path} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${path} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
  return status;
}

/** Drive a minimal full-span sizing (start 0, end 180 spans the whole cycle).
 *  Prefix/role locators keep this fragile UI leg resilient to markup churn —
 *  the ebatt-323/335 idiom. */
async function runSizing(page: Page): Promise<void> {
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  await page.getByRole("button", { name: CALC_BUTTON }).click();
}

test("[RA-1] authed default variant → all three deliverables are visible after a sizing", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  // DELIBERATELY NO `ui` COOKIE. Its absence IS the assertion: it proves the
  // DEFAULT path serves these three controls, not a variant nobody is served.
  // Do NOT add `ui=cosmic` "for determinism" — that would silently void the
  // entire point of this spec (EBATT-410 §5, RA-1).
  //
  // `?projectId=` is what activates ProjectContextProvider (:295), and the
  // Save-SLD button is additionally gated on `pcProject?.id`
  // (CosmicIEEE485SizingCalculator.tsx:832) — so the param is required for that
  // leg, and only that leg. It is not a UI-variant override.
  await gotoAndAssertOk(
    page,
    PROJECT_ID ? `${PAGE_PATH}?projectId=${encodeURIComponent(PROJECT_ID)}` : PAGE_PATH,
  );

  await runSizing(page);

  await expect(page.getByText(CERT_LABEL)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(SLD_LABEL)).toBeVisible({ timeout: 60_000 });

  if (PROJECT_ID) {
    await expect(page.getByTestId(SAVE_TESTID)).toBeVisible({ timeout: 60_000 });
  } else {
    // Not a silent pass: state plainly that this leg did not execute.
    test.info().annotations.push({
      type: "skipped-assertion",
      description:
        "Save-SLD leg not asserted — E2E_PROJECT_ID unset, so no project is active " +
        "and the button is correctly absent. Set E2E_PROJECT_ID to cover it.",
    });
  }
});

test("[RA-2] clicking the calculation-record button downloads a real PDF", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  await gotoAndAssertOk(page, PAGE_PATH); // again: no `ui` cookie
  await runSizing(page);

  // PDFDownloadLink renders the button DISABLED with the label
  // "Generating Calculation Record..." until the blob is ready
  // (IEEE485ComplianceCertDownload.tsx:66,74). Waiting for the enabled final
  // label is what keeps the click from racing the client-side @react-pdf render.
  const certButton = page.getByRole("button", { name: CERT_LABEL });
  await expect(certButton).toBeVisible({ timeout: 60_000 });
  await expect(certButton).toBeEnabled({ timeout: 60_000 });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    certButton.click(),
  ]);

  expect(
    download.suggestedFilename(),
    "downloaded file should be the timestamped calculation record",
  ).toMatch(/^ieee485-calculation-record-\d+\.pdf$/);

  // The client-side render must not have failed on the real bundle — the
  // drawings-500 (#304) shape.
  await expect(page.getByText(CERT_ERROR_LABEL)).toHaveCount(0);
});

test("[RA-3] anonymous → none of the three deliverables leaks", async ({
  page,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // No session cookie is added, and no `ui` cookie either.
  await gotoAndAssertOk(page, PAGE_PATH);

  // Non-vacuity guard: prove the calculator actually rendered before asserting
  // absence. Without this, a blank page or a 500 would "pass" RA-3 trivially.
  await expect(page.getByRole("button", { name: CALC_BUTTON })).toBeVisible({
    timeout: 60_000,
  });

  // Run the anonymous calculation path. It may be quota-gated (EBATT-363); the
  // assertion below holds either way, because the deliverables are gated on
  // `authentication.isAuthenticated`, not on whether a result exists.
  await runSizing(page);

  await expect(page.getByText(CERT_LABEL)).toHaveCount(0);
  await expect(page.getByText(SLD_LABEL)).toHaveCount(0);
  await expect(page.getByTestId(SAVE_TESTID)).toHaveCount(0);
});

test("[RA-4] GET /tools/ieee-485-battery-sizing is 200 and the calculator renders", async ({
  page,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  const status = await gotoAndAssertOk(page, PAGE_PATH);
  expect(status, "the calculator route should be a plain 200").toBe(200);

  // Evidence the new next/dynamic boundaries did not break the Cosmic chunk:
  // the client bundle must hydrate far enough to paint the calculate action.
  await expect(page.getByRole("button", { name: CALC_BUTTON })).toBeVisible({
    timeout: 60_000,
  });
});
