/**
 * EBATT-321 §8.A runtime acceptance (Sprint 4) — the cross-stage artifact that
 * proves, on a REAL Workers preview, that the discoverability sweep works on the
 * live edge, not just under vitest mocks:
 *
 *   RA-1 (public): the Sprint-1 tools-index cards route to LIVE routes on
 *         workerd — unit tests mock next/link and cannot prove the targets
 *         resolve (2xx, not 404/500).
 *   RA-2 (public): the Sprint-4 "How it works" strip ships on the default
 *         (cosmic) landing surface.
 *   RA-3 (seeded expert session): the Sprint-2 Expert Queue nav gate and the
 *         route's server-side isExpertQueueRole allowlist AGREE for a real
 *         expert session — the exact green-CI-but-broken-edge class §8.A exists
 *         to catch (nav link present AND /expert-queue serves 2xx, not a bounce
 *         to /).
 *
 * This spec drives a REAL Chromium against a REAL Workers runtime (opennextjs
 * preview / wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL). It
 * MUST NOT run against the default `next dev` config; it self-skips unless the
 * Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided.
 *
 * Prerequisites (Phase 4 / tester):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-reply-e2e.ts   (RA-3 expert session only)
 *   npm run test:e2e:runtime                   (uses playwright.preview.config.ts)
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path
// alias here, matching the ebatt-269 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-expert-reply-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const ok = (status: number): boolean => status >= 200 && status < 400;

test("[RA-1] /tools cards route to live 2xx pages on the Worker runtime", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const toolsResp = await page.goto("/tools");
  expect(toolsResp, "GET /tools returned no response").not.toBeNull();
  expect(
    ok(toolsResp!.status()),
    `GET /tools returned ${toolsResp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // Both new Sprint-1 cards render with their live hrefs.
  await expect(
    page.locator('a[href="/tools/dc-system-configurator"]').first(),
  ).toBeVisible();
  await expect(
    page.locator('a[href="/hybrid-calculator"]').first(),
  ).toBeVisible();

  // Direct navigation → a real document response we can status-check. Clicking
  // a next/link <Link> triggers App-Router client navigation (an RSC fetch),
  // which never produces a resourceType() === "document" response, so the
  // status of the destination must be sampled with a hard navigation.
  const dcscResp = await page.goto("/tools/dc-system-configurator");
  expect(
    dcscResp,
    "GET /tools/dc-system-configurator returned no response",
  ).not.toBeNull();
  expect(
    ok(dcscResp!.status()),
    `DCSC page returned ${dcscResp!.status()} (expected 2xx, not 404/500)`,
  ).toBe(true);

  // The card leg: from /tools, the card renders AND clicking it lands on the
  // configurator (client-side navigation — assert the destination, not a
  // document response that App Router never issues for a <Link> click).
  await page.goto("/tools");
  await page.locator('a[href="/tools/dc-system-configurator"]').first().click();
  await expect(page).toHaveURL(/\/tools\/dc-system-configurator$/, {
    timeout: 30_000,
  });
  expect(new URL(page.url()).pathname).toBe("/tools/dc-system-configurator");
});

test("[RA-2] landing '/' ships the How it works strip on the cosmic surface", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const homeResp = await page.goto("/");
  expect(homeResp, "GET / returned no response").not.toBeNull();
  expect(
    ok(homeResp!.status()),
    `GET / returned ${homeResp!.status()} (expected 2xx, not 5xx)`,
  ).toBe(true);

  const strip = page.locator("section#how-it-works");
  await expect(strip).toBeVisible();

  // All six phase titles render inside the strip.
  for (const title of [
    "Requirements",
    "Electrical",
    "Selection",
    "Mechanical",
    "RFQ",
    "Package",
  ]) {
    await expect(strip.getByText(title, { exact: true })).toBeVisible();
  }

  // The sign-up CTA is present on the strip.
  await expect(strip.locator('a[href="/auth/signup"]')).toBeVisible();
});

test("[RA-3] seeded expert sees the Expert Queue nav entry → /expert-queue serves 2xx (not bounced to /)", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Forge the expert session by setting the seeded opaque session cookie. The
  // header and the route resolve it via getSession() against the seeded
  // user_sessions row — the FIXTURE provisions an `expert`-role user.
  await context.addCookies([
    {
      name: SESSION_CONFIG.COOKIE_NAME,
      value: FIXTURE.sessionId,
      url: baseURL,
    },
  ]);

  await page.goto("/");

  // Sprint-2 nav gate: the Expert Queue link renders for a resolved expert.
  const expertLink = page.locator('a[href="/expert-queue"]').first();
  await expect(expertLink).toBeVisible({ timeout: 30_000 });

  // Direct navigation → a real document response we can status-check. Clicking a
  // next/link <Link> triggers App-Router client navigation (an RSC fetch), which
  // never produces a resourceType() === "document" response, so the status of the
  // destination must be sampled with a hard navigation (EBATT-355 Sprint 3; same
  // defect and same fix as [RA-1] above, EBATT-356 Sprint 2 / bd8338dd).
  //
  // MEASURED on an opennextjs-cloudflare preview (EBATT-355 Sprint 3): a
  // server-component redirect("/") does NOT emit a 3xx + Location here. It emits
  // HTTP 200 carrying <meta id="__next-page-redirect" http-equiv="refresh"
  // content="1;url=/">. So neither the status NOR a URL snapshot taken right
  // after goto() is a sound bounce detector — the snapshot would race that
  // meta-refresh's 1s timer and could read "/expert-queue" while a bounce to "/"
  // was still pending. ok() still accepts 3xx so a genuine redirect status would
  // be judged by its destination rather than failing on the code.
  //
  // The marker is asserted against the CAPTURED RESPONSE BODY, not the live DOM
  // (EBATT-355 Sprint 5). `expect(locator).toHaveCount(0)` is auto-retrying, so
  // in a genuine bounce it SELF-SATISFIES: the meta is present at t=0, the
  // meta-refresh navigates to "/" at t≈1s, the element leaves the DOM, count
  // reaches 0 and the assertion passes on the very page it exists to catch.
  //
  // The body is what the SERVER SENT, so it cannot be edited by that timer, and
  // it is read here immediately after goto() resolves (at "load") — before the
  // 1s refresh can fire. Note the failure direction, which is the point: if the
  // body were ever unavailable, text() REJECTS and the test fails loudly. The
  // defect being fixed failed the other way, passing silently on a real bounce.
  const queueResp = await page.goto("/expert-queue");
  expect(queueResp, "GET /expert-queue returned no response").not.toBeNull();
  expect(
    ok(queueResp!.status()),
    `/expert-queue returned ${queueResp!.status()} (expected 2xx/3xx, not a 5xx)`,
  ).toBe(true);
  expect(
    await queueResp!.text(),
    "seeded expert was bounced off /expert-queue — nav gate and route allowlist disagree",
  ).not.toContain("__next-page-redirect");
  expect(new URL(page.url()).pathname).toBe("/expert-queue");

  // The nav gate itself: from "/", the link renders AND clicking it LANDS on
  // /expert-queue — assert the destination, not a document response App Router
  // never issues for a <Link> click.
  await page.goto("/");
  await expect(expertLink).toBeVisible({ timeout: 30_000 });
  await expertLink.click();
  await expect(page).toHaveURL(/\/expert-queue$/, { timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe("/expert-queue");
});
