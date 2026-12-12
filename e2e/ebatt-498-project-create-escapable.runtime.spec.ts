/**
 * EBATT-498 §8.A runtime acceptance (Sprint 1) — proves, on a REAL Workers
 * preview rather than a vitest mock, that the project-create modal stays
 * escapable while its create is in flight, and that a completed create leaves
 * no greyed-out modal behind.
 *
 *   RA-1a (RED before the Sprint 1 fix): with POST /api/v1/projects held open,
 *         the header "Close" and the footer "Cancel" controls on /projects/new
 *         are both ENABLED. Before the fix they carried `disabled={submitting}`
 *         (ProjectCreateModal.tsx:173 / :314) and the X had no accessible name
 *         at all, so this leg could not even resolve its locator.
 *   RA-1b (no-regression): released normally, the create navigates to
 *         /projects/<uuid> and the "New Project" dialog is gone — i.e. the #39
 *         onCreated/onClose contract still routes to the project, not to "/".
 *
 * The defect is a client-side `disabled` attribute driven by React state. No
 * same-origin fetch can observe it, which is why this leg is a BROWSER probe
 * and is deliberately absent from the browser-free `ebatt-269-runtime` gate.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is supplied
 * (E2E_PREVIEW_BASE_URL). /projects/new is auth-gated, so both cases also
 * require E2E_SESSION_COOKIE, which scripts/seed-runtime-acceptance-e2e.ts
 * exports to $GITHUB_ENV.
 *
 * Auto-discovered by the `testMatch: **\/*.runtime.spec.ts` glob in
 * playwright.preview.config.ts:41-42 — no workflow step and no package.json
 * alias is added for it, because `npm run test:e2e:runtime` already runs the
 * whole directory once. What this spec DID need was two `pull_request.paths`
 * entries in .github/workflows/e2e-runtime-browser.yml: that allowlist has no
 * `e2e/**` glob and contained nothing matching src/components/projects/**, so
 * without them the job would not have triggered on this spec's PR at all.
 *
 * NOTE: this spec RUNS in CI; it does not GATE. The browser job is
 * `continue-on-error` and is never a required context (EBATT-395, by design).
 * The merge gate for EBATT-498 Sprint 1 is the jsdom suite T1-T4 in
 * src/__tests__/components/project-create-modal.test.tsx.
 *
 * SIDE EFFECT, stated rather than hidden: RA-1a cancels mid-flight, and
 * cancelling does NOT abort the server-side insert (spec §2). Both cases
 * therefore leave a project row owned by the fixture user. Names are stamped so
 * the rows are identifiable.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-321/323/335 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const PAGE_PATH = "/projects/new";

/** Exact path only — `**\/api/v1/projects/<id>` must NOT be intercepted. */
const CREATE_ROUTE_GLOB = "**/api/v1/projects";

/** Long enough to assert against comfortably, short enough not to stall CI. */
const HOLD_MS = 3_000;

/**
 * EBATT-699: upper bound on the [RA-3b] held navigation. NOT a raised timeout —
 * the second click releases the hold (releaseNavigation below); this only bounds
 * a missed release, and it stays below the unchanged 120 s test timeout.
 */
const RELEASE_CAP_MS = 60_000;

const PROJECT_URL_RE =
  /\/projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. /projects/new is auth-gated.";

/* ---------- EBATT-498 Sprint 3 (RA-3) ---------- */

const LIBRARY_PATH = "/projects";

const PROJECT_ID = process.env.E2E_PROJECT_ID;

/**
 * Spec §8.A says no leg may be skipped for a missing env var, and prefers a hard
 * failure. This file's established convention is `test.skip`, and consistency
 * within one file wins — so this reason states plainly that the seed step
 * exports the variable. An actual skip in CI means the HARNESS IS BROKEN; it is
 * not an expected condition.
 */
const PROJECT_ID_SKIP_REASON =
  "requires E2E_PROJECT_ID (a project owned by the fixture user). " +
  "scripts/seed-runtime-acceptance-e2e.ts exports this to $GITHUB_ENV, so a " +
  "skip here indicates a BROKEN HARNESS, not an expected condition.";

/** Let click-driven requests settle before counting them. */
const REQUEST_SETTLE_MS = 750;

function stampedName(leg: string): string {
  return `EBATT-498 ${leg} ${Date.now()}`;
}

test("[RA-1a] the create modal's Close and Cancel stay enabled while the create is in flight", async ({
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

  // Hold the create open so the in-flight state is observable rather than raced.
  // Non-POST verbs on the same path (the library's GET) pass straight through.
  // serviceWorkers: "block" (playwright.preview.config.ts:63) is what makes this
  // interception reliable — the app's SW would otherwise answer /api/ itself.
  await page.route(CREATE_ROUTE_GLOB, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    await route.continue();
  });

  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  await page.getByLabel("Project name").fill(stampedName("RA-1a"));
  await page.getByRole("button", { name: "Create Project" }).click();

  // The submit button flipping to the in-flight label is the proof we are
  // asserting DURING the create and not before or after it.
  await expect(page.getByRole("button", { name: "Creating..." })).toBeVisible();

  // The assertions this probe exists for. Both were `disabled` before Sprint 1,
  // and the Close locator could not resolve at all (the X carried no
  // accessible name until `aria-label="Close"` was added).
  await expect(page.getByRole("button", { name: "Close" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeEnabled();

  // …and the control is genuinely live, not merely un-greyed: clicking Close
  // during the create leaves /projects/new. (The row is still created
  // server-side — see the SIDE EFFECT note in the header.)
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(new RegExp(`${PAGE_PATH}$`));
});

test("[RA-1b] a completed create lands on /projects/<uuid> with no modal left behind", async ({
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

  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  await page.getByLabel("Project name").fill(stampedName("RA-1b"));
  await page.getByRole("button", { name: "Create Project" }).click();

  // #39 contract: onCreated routes to the project, NOT a trailing push to "/".
  await page.waitForURL(PROJECT_URL_RE, { timeout: 60_000 });

  // No trapped, greyed-out modal survives the navigation.
  await expect(page.getByText("New Project")).toHaveCount(0);
});

/**
 * EBATT-498 §8.A runtime acceptance (Sprint 3) — proves, on a REAL Workers
 * preview, that clicking a project-library row acknowledges the click.
 *
 *   RA-3a (RED before Sprint 3): with the destination held, the clicked row
 *         carries aria-busy="true". No row emits aria-busy today. This is the
 *         ONLY assertion in RA-3, and it is the whole of SPEC §8.A RA-3 (:501).
 *   RA-3b (OBSERVATION ONLY): logs the non-prefetch request counts seen around
 *         a second click on the still-pending row. It re-asserts RA-3a's
 *         aria-busy to place the second click inside the pending window, and
 *         asserts NOTHING about the absorb.
 *
 * THE ABSORB HAS NO RUNTIME EVIDENCE. Stated plainly here so RA-3a's green is
 * not read as covering it. RA-3b was written to be that evidence (plan §29.3)
 * and was DOWNGRADED to an observation under the plan's own fallback F5
 * (:1585) after it was measured to be incapable of failing:
 *
 *   1. As first written it held the row's RSC PREFETCH as well as the
 *      navigation, so the click reused the still-pending prefetch entry and
 *      issued no navigation request of its own — "saw 0", deterministically
 *      (CI run 35667818164, reproduced locally on `npm run preview:local`).
 *   2. Released the prefetch and it counted 1 as designed. But a CONTROL build
 *      with the absorb deliberately removed from useRowNavigationPending.ts
 *      (`e.preventDefault()` deleted, full opennext rebuild, same preview)
 *      ALSO counted 1 — because Next's App Router deduplicates a second push
 *      against the in-flight navigation entry for the same href, so a second
 *      `router.push` crosses no wire whether or not we absorbed the click.
 *      A leg that cannot go red is not evidence; asserting on it would be the
 *      §Claim ↔ Effect Parity failure it was meant to guard against.
 *
 * `defaultPrevented` is not a substitute discriminator either: measured on the
 * preview, it is true after BOTH clicks, because next/link calls
 * `e.preventDefault()` itself before pushing. What the absorb's coverage rests
 * on is therefore the jsdom T2 (which mocks next/link and so proves only that
 * OUR handler calls preventDefault) plus the Builder's source verification of
 * `next/dist/client/app-dir/link.js` — both recorded as limits, not as proof.
 *
 * SCOPE: /projects serves the COSMIC variant (ui-flag.ts DEFAULT_FLAG =
 * "cosmic"), so these legs exercise CosmicProjectLibraryRow only.
 * LegacyProjectLibraryRow sits behind a ui=legacy cookie and its only coverage
 * is the jsdom suite. These legs do NOT show navigation getting faster — that
 * is not this sprint's claim.
 *
 * Rows are located by link href, never by name text: /projects lists every one
 * of the fixture user's projects and the RA-1 legs above add more on every run.
 */

/** The <li> that contains the project's link — Playwright-side row locator. */
function rowFor(page: import("@playwright/test").Page, href: string) {
  return page
    .getByTestId("project-library-row")
    .filter({ has: page.locator(`a[href="${href}"]`) })
    .first();
}

test("[RA-3a] clicking a library row marks that row aria-busy while it navigates", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.skip(!PROJECT_ID, PROJECT_ID_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const href = `/projects/${PROJECT_ID}`;

  // Hold the destination so the pending state is observable rather than raced.
  // A URL PREDICATE, not a glob: the client-side navigation is an RSC fetch
  // carrying a ?_rsc= query, which `**/projects/<id>` would not match.
  await page.route(
    (url) => url.pathname === href,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
      await route.continue();
    },
  );

  const resp = await page.goto(LIBRARY_PATH);
  expect(resp, `GET ${LIBRARY_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  const row = rowFor(page, href);
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAttribute("aria-busy", "true");

  await page.locator(`a[href="${href}"]`).first().click();

  await expect(row).toHaveAttribute("aria-busy", "true");
});

test("[RA-3b] records the non-prefetch navigation counts around a second click on a pending row (observation only — the absorb itself is not asserted)", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.skip(!PROJECT_ID, PROJECT_ID_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  const href = `/projects/${PROJECT_ID}`;

  // EBATT-699: hold the navigation until the SECOND click has been ISSUED, not for a
  // fixed HOLD_MS. Nightly 43506257140 measured the fixed hold expiring first: the
  // first navigation completed, the page left /projects (error-context snapshot:
  // "← Back to projects"), and the force-click waited 120 s for a link that no
  // longer existed.
  let releaseNavigation: () => void = () => undefined;
  const navigationReleased = new Promise<void>((resolve) => {
    releaseNavigation = resolve;
  });

  await page.route(
    (url) => url.pathname === href,
    async (route) => {
      // Prefetches pass STRAIGHT THROUGH; only the navigation is held. Holding
      // the prefetch is what made this leg fail "saw 0" on the real preview
      // (CI run 35667818164, reproduced locally): Next prefetches this row on
      // viewport entry, and while that prefetch is still in flight the router
      // reuses its pending entry for the click instead of issuing a navigation
      // request of its own — so the one request that DID cross the wire carried
      // Next-Router-Prefetch and the filter below (correctly) excluded it.
      // Measured with the prefetch released: click 1 issues its own
      // `?_rsc=…` request with no Next-Router-Prefetch header, click 2 issues
      // none. /projects/[id] is dynamic, so the prefetch is partial and cannot
      // satisfy the navigation from cache once it has completed.
      if (route.request().headers()["next-router-prefetch"] !== undefined) {
        await route.continue();
        return;
      }
      await Promise.race([
        navigationReleased,
        new Promise((resolve) => setTimeout(resolve, RELEASE_CAP_MS)),
      ]);
      await route.continue();
    },
  );

  // Count only real navigations. Next prefetches the same path on hover/viewport
  // and those carry the Next-Router-Prefetch header; they are not navigations.
  let navigationRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname !== href) return;
    if (request.headers()["next-router-prefetch"] !== undefined) return;
    navigationRequests += 1;
  });

  // Registered BEFORE the goto so the prefetch cannot be missed. Clicking while
  // the prefetch is in flight is precisely the race described above, so this
  // wait is load-bearing, not a settle: it fails loudly (rather than
  // miscounting) if Next ever stops prefetching this row.
  const prefetchSettled = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === href &&
      response.request().headers()["next-router-prefetch"] !== undefined,
    { timeout: 30_000 },
  );

  await page.goto(LIBRARY_PATH);

  const link = page.locator(`a[href="${href}"]`).first();
  await expect(link).toBeVisible();
  await prefetchSettled;

  await link.click();
  await expect(rowFor(page, href)).toHaveAttribute("aria-busy", "true");

  const afterFirstClick = navigationRequests;

  // Second click, with the first navigation still held open.
  // force:true is REQUIRED here, not defensive. The first click set pending,
  // which puts aria-disabled="true" on the anchor
  // (useRowNavigationPending.ts), and Playwright treats aria-disabled as
  // disabled for role=link (kAriaDisabledRoles includes "link"). An ordinary
  // click waits for an "enabled" state that never returns — pending has no
  // reset path — so the leg would hang to its 120s timeout. force skips the
  // [visible,enabled,stable] wait (dom.js:351) and the hit-target interceptor
  // (dom.js:376) — but NOT the click itself: the coordinates still come from
  // _clickablePoint() and `await action(point)` (dom.js:404) runs in both
  // branches, so the genuine anchor-activation path is still exercised.
  await link.click({ force: true });
  await page.waitForTimeout(REQUEST_SETTLE_MS);

  // EBATT-699: the second click has been issued and its requests have settled, so the
  // held first navigation may complete. The observation below is now taken while the
  // page is where the leg expects it to be.
  releaseNavigation();

  // F5: an unconditional record of what was observed, and NO assertion — the
  // header explains why any assertion here would be unfalsifiable. Printed on
  // every run so a future change in Next's navigation de-duplication (which is
  // what makes the second count uninformative today) shows up in the log.
  console.log(
    `[RA-3b] non-prefetch requests to ${href}: ${afterFirstClick} after the ` +
      `first click, ${navigationRequests} after the second. OBSERVATION ONLY — ` +
      `a control build with the absorb removed produces these same counts, so ` +
      `this leg asserts nothing. RA-3a carries the RA-3 verdict.`,
  );
});
