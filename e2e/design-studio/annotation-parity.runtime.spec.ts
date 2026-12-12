/**
 * EBATT-293 §8.A runtime acceptance (Sprint 2) — the demo and spatial render
 * paths of /design-studio against a REAL Workers runtime (opennextjs preview /
 * wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL).
 *
 * The parity pair (tests/snapshots/design-studio-annotation-parity.spec.ts)
 * runs mocked under `next dev` and proves pixels; this spec proves the
 * user-observable surface is alive end-to-end on workerd, where
 * `POST /api/v1/spatial/optimize` reads its env from
 * `Symbol.for('__cloudflare-context__')` (absent under `next dev`) — the
 * drawings-500 (#304) class of check that vitest mocks cannot provide.
 *
 * Prerequisites (mirrors e2e/ebatt-269-expert-reply.runtime.spec.ts; the
 * e2e-runtime-acceptance CI job runs these before its Playwright step):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-reply-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided — a
 * `next dev` run cannot populate the cloudflare context and proves nothing.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
// Relative (not "@/") imports: no e2e spec relies on the tsconfig path alias.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-expert-reply-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH_RE = /\/api\/v1\/spatial\/optimize$/;

/**
 * Locate a DesignNumberField input by its label text. The component renders
 * `<div><label>{label}</label><input/></div>` with no htmlFor/id association,
 * so getByLabel() cannot resolve it; anchor on the label's parent instead.
 */
function fieldInput(page: Page, label: string): Locator {
  return page.locator(`div:has(> label:text-is("${label}"))`).locator("input");
}

test("[S2-8A] /design-studio demo + spatial render paths alive on the Workers runtime (R1-R3)", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // R3 collector — registered before any navigation.
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  // POST /api/v1/spatial/optimize is auth-gated (optimize/route.ts): forge the
  // seeded opaque session cookie so R2's POST is authenticated. The CI job (and
  // the operator seed step) inserts this session row before running this spec.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // ── R1: route 200 + demo render path alive on workerd ─────────────────────
  const response = await page.goto("/design-studio");
  expect(
    response?.status(),
    "GET /design-studio must respond 200 on the Workers runtime",
  ).toBe(200);

  await page.getByRole("button", { name: "Demo Fixtures" }).click();
  await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
  await testInfo.attach("demo-mode", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // ── R2: spatial render path end-to-end (real optimize POST, no mocks) ─────
  await page.getByRole("button", { name: "Design Room" }).click();

  // Explicit dims rather than trusting form defaults (pre-authorized by the
  // spec's §8.A UNVERIFIED note): room 10×8×3 m, default battery 137×228×213 mm.
  await fieldInput(page, "Length (m)").fill("10");
  await fieldInput(page, "Width (m)").fill("8");
  await fieldInput(page, "Height (m)").fill("3");
  await fieldInput(page, "Width (mm)").fill("137");
  await fieldInput(page, "Depth (mm)").fill("228");
  await fieldInput(page, "Height (mm)").fill("213");

  const optimizeResponsePromise = page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      OPTIMIZE_PATH_RE.test(new URL(resp.url()).pathname),
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const optimizeStatus = (await optimizeResponsePromise).status();

  // HARD GATE (always): a 5xx here is the drawings-500 regression class this
  // §8.A exists for — reject to builder with the response body.
  expect(
    optimizeStatus,
    `POST /api/v1/spatial/optimize returned ${optimizeStatus} — a 5xx on the ` +
      "live Worker is the drawings-500 (#304) regression class.",
  ).toBeLessThan(500);

  // 2xx gate with one documented carve-out: the local opennext preview mangles
  // the browser's same-origin Origin header, which can 403 authenticated POSTs
  // (see the .github/workflows/e2e-runtime-acceptance.yml header — preview-only
  // artifact, does NOT occur in production). Against an external
  // E2E_PREVIEW_BASE_URL the 2xx gate is unconditional.
  const targetHost = new URL(baseURL).hostname;
  const isLocalPreview =
    !process.env.E2E_PREVIEW_BASE_URL ||
    targetHost === "localhost" ||
    targetHost === "127.0.0.1";

  if (optimizeStatus === 403 && isLocalPreview) {
    testInfo.annotations.push({
      type: "warning",
      description:
        "optimize POST returned 403 on the local opennext preview — the " +
        "documented preview-only CORS-Origin artifact, not a Worker failure. " +
        "The not-5xx invariant held; 2xx is enforced against external previews.",
    });
  } else {
    expect(
      optimizeStatus,
      `POST /api/v1/spatial/optimize returned ${optimizeStatus} (expected 2xx)`,
    ).toBeGreaterThanOrEqual(200);
    expect(optimizeStatus).toBeLessThan(300);
    // Spatial render path alive end-to-end: the generated scene mounts.
    await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
  }

  await testInfo.attach("design-mode", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // ── R3: zero uncaught page errors across R1–R2 ─────────────────────────────
  expect(
    pageErrors,
    `uncaught page errors during R1-R2: ${pageErrors.map(String).join("; ")}`,
  ).toEqual([]);
});
