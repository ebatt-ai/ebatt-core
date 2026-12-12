/**
 * J6 — every Library → project open completes, or fails visibly, within NAV_BUDGET_MS; a row is never
 * stuck on "Opening…". Issue #963 (production: 4/20 opens never arrived; the row stays aria-busy).
 *
 * J6a is a regression guard (passes locally today — the production hang did not reproduce on localhost).
 * J6b guards EBATT-534's reset: a client-side open whose RSC response never completes must clear "Opening…"
 * on the Library itself within NAV_BUDGET_MS and take the next click. EBATT-563 (#1252) holds the row's own
 * RSC prefetch, which the click's navigation reuses, instead of the document request (vacuous in EBATT-557).
 */
import { test, expect, ZR, NAV_BUDGET_MS } from "./zr-fixture";
import type { Page } from "@playwright/test";

const OPENS = 20;

function row(page: Page) {
  return page.getByRole("link", { name: ZR.reqsProjectName, exact: true }).first();
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

test("J6a: 20 consecutive Library opens all arrive, p95 under the budget", async ({ signedIn: page }) => {
  test.setTimeout(OPENS * 15_000);
  const times: number[] = [];
  for (let i = 0; i < OPENS; i++) {
    await page.goto("/projects");
    await row(page).waitFor();
    const t0 = Date.now();
    await row(page).click({ noWaitAfter: true });
    await page.waitForURL(`**/projects/${ZR.reqsProject}`, { timeout: NAV_BUDGET_MS });
    await expect(page.getByRole("heading", { level: 1, name: ZR.reqsProjectName })).toBeVisible({ timeout: NAV_BUDGET_MS });
    times.push(Date.now() - t0);
  }
  const sorted = [...times].sort((a, b) => a - b);
  expect(percentile(sorted, 0.95), `open times ms: ${times.join(",")}`).toBeLessThan(NAV_BUDGET_MS);
});

test("J6b: a navigation whose response never completes still resolves visibly within the budget", async ({
  signedIn: page,
}) => {
  test.setTimeout(30_000);

  // Production's stuck opens (#963): a client-side RSC navigation whose response starts but never completes,
  // so the URL stays /projects and the row says "Opening…". Model it by holding every RSC request for the
  // project until the test ends. Click only once the row's viewport prefetch is held: Next 15.5's router then
  // reuses that pending prefetch entry for the navigation (getOrCreatePrefetchCacheEntry) and awaits it. Nothing
  // rejects, so it cannot fall back to a hard navigation. A document request means it did: abort it, record it, fail.
  const held: string[] = [];
  const documents: string[] = [];
  let release = (): void => undefined;
  const released = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  await page.route(
    (url) => url.pathname === `/projects/${ZR.reqsProject}`,
    async (route) => {
      const request = route.request();
      if (request.resourceType() === "document") {
        documents.push(request.url());
        await route.abort("failed");
        return;
      }
      held.push(request.headers()["next-router-prefetch"] ? "prefetch" : "navigation");
      await released;
      await route.abort("aborted").catch(() => undefined);
    },
  );

  const busyRows = page.locator('li[aria-busy="true"]');
  try {
    await page.goto("/projects");
    await row(page).waitFor();
    await expect
      .poll(() => held.length, { message: "the row's RSC prefetch reached the hold", timeout: 10_000 })
      .toBeGreaterThan(0);
    await expect(busyRows).toHaveCount(0);
    await page.evaluate(() => {
      (window as Window & { __j6bDocument?: boolean }).__j6bDocument = true;
    });

    const t0 = Date.now();
    await row(page).click({ noWaitAfter: true });
    await expect(busyRows, "the click marked the row Opening… (aria-busy)").toHaveCount(1, { timeout: 1_000 });

    // Fixed means: within the budget, on the SAME document, the row is usable again.
    // D7 (rev 2.1): a fixed 50 ms poll. Locator toHaveCount backs off to ~1 s and skips the deadline.
    await expect
      .poll(() => busyRows.count(), {
        message: `stuck rows ${NAV_BUDGET_MS} ms after the click (row still says "Opening…")`,
        intervals: [50],
        timeout: Math.max(1, t0 + NAV_BUDGET_MS - Date.now()),
      })
      .toBe(0);
    expect(documents, "the open fell back to a hard navigation").toEqual([]);
    expect(new URL(page.url()).pathname, `still on the Library, not an error page: url=${page.url()}`).toBe(
      "/projects",
    );
    expect(
      await page.evaluate(() => (window as Window & { __j6bDocument?: boolean }).__j6bDocument),
      "same document as before the click",
    ).toBe(true);

    // The next click is taken, not swallowed: it starts a new navigation, so the row is pending again.
    await row(page).click({ noWaitAfter: true, timeout: 1_000 });
    await expect(busyRows, "the next click was absorbed").toHaveCount(1, { timeout: 1_000 });
    expect(documents, "the retry fell back to a hard navigation").toEqual([]);
    expect(new URL(page.url()).pathname, `retry left the Library: url=${page.url()}`).toBe("/projects");
  } finally {
    console.log(`J6b held: ${held.join(", ") || "none"}; document requests: ${documents.length}`);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    release();
  }
});
