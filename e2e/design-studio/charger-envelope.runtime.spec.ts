/**
 * EBATT-405 §8.A — full-browser companion to the browser-free probe
 * `scripts/verify-charger-envelope-runtime.ts`.
 *
 * Auto-collected by playwright.preview.config.ts's runtime-spec glob (`**` +
 * `/*.runtime.spec.ts` — split so the literal does not close this block
 * comment). That config is driven by `npm run test:e2e:runtime`, which runs in
 * the NON-BLOCKING `e2e-runtime-browser` job (`continue-on-error: true` on its
 * Playwright step). It does NOT run in `e2e-runtime-acceptance`: that job is the
 * BLOCKING, fail-loud runtime gate and carries browser-free `npx tsx
 * scripts/verify-*-runtime.ts` probes ONLY.
 *
 * WIRED (#690) — this spec's browser-free counterpart
 * (`scripts/verify-charger-envelope-runtime.ts`) now has a step in
 * `e2e-runtime-acceptance` beside its ~20 siblings, so §8.A is a BLOCKING,
 * fail-loud gate on every pull request rather than a hand-run one. It shipped
 * unwired in EBATT-405 Sprint 4, which is why the live leg (case 1) went unrun
 * across all four sprints and was first closed by hand against production.
 * To run it locally: `npm run preview`, then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:charger-envelope`.
 * This spec must NOT be driven from a tester dispatch — it needs
 * `opennext build` + chromium, and doing so is the #333 false-halt class.
 *
 * HONEST SCOPE — read before extending. Both halves of the charger seam are
 * now covered here, by two tests against two DIFFERENT projects:
 *
 *   Test 1 (EBATT-405) — the FALLBACK half. Navigates to `/design-studio` with
 *   NO `?projectId=`, so `project` is null, `resolveChargerEnvelope` yields
 *   null and `applyChargerEnvelope` is identity. Asserts the cabinet mode still
 *   generates on the live Worker and that NO vendor charger copy appears
 *   anywhere — the clone is never presented as catalog data (spec §1.1/§7
 *   claim↔effect parity).
 *
 *   Test 2 (EBATT-406) — the envelope-PRESENT half. Navigates to
 *   `/design-studio?projectId=<DC_FIXTURE.projectId>`, a project seeded with a
 *   real `dc_system_result_json` by `scripts/seed-charger-envelope-e2e.ts`.
 *   Asserts CHG-1 reaches the BOM at its true catalog dimensions. Before this
 *   test, that chain (resolve → apply → BOM line) was asserted only against the
 *   real modules by the browser-free probe's cases 2–3 — never through the
 *   render layer in a browser.
 *
 * The two cannot cross-talk: they use different projects, and the seed for
 * test 2 deliberately writes a SECOND `project_contexts` row rather than
 * mutating the shared design-studio fixture (six blocking gates in
 * `e2e-runtime-acceptance.yml` re-run that seed).
 *
 * Prerequisites (mirrors annotation-parity.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npx tsx scripts/seed-charger-envelope-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: no e2e spec relies on the tsconfig path alias.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
// EBATT-406: the DC-system-bearing sibling project. Importing is safe — the
// seed's main() is argv-guarded, so this never shells out to wrangler.
import { DC_FIXTURE } from "../../scripts/seed-charger-envelope-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH_RE = /\/api\/v1\/spatial\/optimize$/;

/**
 * Vendor copy that must never appear on the no-DC-system fallback path.
 *
 * Re-verified against the reworded charger provenance (bom-generator.ts
 * `chargerProvenance`): its priced branch still emits "INDICATIVE" and its
 * unpriced/withheld branch emits "price on request" (EBATT-709 read-time rule),
 * so both remain covered.
 * Deliberately NOT extended with the new shared "DC system" phrase — the
 * fallback page legitimately says "DC system" in its own panel copy, so that
 * alternative would fail this assertion on a correct fallback render.
 */
const VENDOR_CLAIM_RE = /INDICATIVE|Charger enclosure|no catalog price|price on request/i;

test("[EBATT-405 §8.A] cabinet-mode charger toggle alive on the Workers runtime; fallback claims no vendor data", async ({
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

  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // ── A1: the route itself is alive (the drawings-500 class) ────────────────
  const response = await page.goto("/design-studio");
  expect(
    response?.status(),
    "GET /design-studio must respond 200 on the Workers runtime",
  ).toBe(200);

  await page.getByRole("button", { name: "Design Room" }).click();

  // ── A2: the charger toggle exists in cabinet mode and generate survives ───
  const chargerToggle = page.locator("#include-charger-checkbox");
  await expect(chargerToggle).toBeVisible();
  await chargerToggle.check();
  await expect(chargerToggle).toBeChecked();

  const optimizeResponsePromise = page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      OPTIMIZE_PATH_RE.test(new URL(resp.url()).pathname),
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const optimizeStatus = (await optimizeResponsePromise).status();

  // HARD GATE: a 5xx is the live-Worker-500 regression class §8.A exists for.
  expect(
    optimizeStatus,
    `POST /api/v1/spatial/optimize returned ${optimizeStatus} — a 5xx on the ` +
      "live Worker is the drawings-500 (#304) regression class.",
  ).toBeLessThan(500);

  // Documented preview-only artifact: the local opennext preview mangles the
  // browser's same-origin Origin header and can 403 authenticated POSTs (see
  // .github/workflows/e2e-runtime-acceptance.yml). Not a Worker failure.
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
        "documented preview-only CORS-Origin artifact. The not-5xx invariant held.",
    });
  } else {
    expect(optimizeStatus).toBeGreaterThanOrEqual(200);
    expect(optimizeStatus).toBeLessThan(300);
    await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });

    // ── A3: claim↔effect — the clone never carries catalog/vendor copy ──────
    // The fixture project has no accepted DC system, so `resolveChargerEnvelope`
    // yields null, `applyChargerEnvelope` is identity, and the BOM must contain
    // no charger-enclosure line and no indicative-price claim.
    await expect(
      page.locator("body"),
      "the no-DC-system fallback must never present the battery-cabinet clone " +
        "as vendor charger data (spec §1.1/§7)",
    ).not.toContainText(VENDOR_CLAIM_RE);
  }

  await testInfo.attach("cabinet-mode-charger-toggle", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  expect(
    pageErrors,
    `uncaught page errors: ${pageErrors.map(String).join("; ")}`,
  ).toEqual([]);
});

test("[EBATT-406 §8.A] cabinet-mode charger renders the catalog envelope when the project has an accepted DC system", async ({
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

  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  // Same session as test 1 — DC_FIXTURE.sessionId IS FIXTURE.sessionId; only
  // the project differs.
  await context.addCookies([
    {
      name: SESSION_CONFIG.COOKIE_NAME,
      value: DC_FIXTURE.sessionId,
      url: baseURL,
    },
  ]);

  // ── B1: the DC-bearing project hydrates and the route is alive ────────────
  const response = await page.goto(
    `/design-studio?projectId=${DC_FIXTURE.projectId}`,
  );
  expect(
    response?.status(),
    "GET /design-studio?projectId=<dc fixture> must respond 200 on the Workers runtime",
  ).toBe(200);

  await page.getByRole("button", { name: "Design Room" }).click();

  const chargerToggle = page.locator("#include-charger-checkbox");
  await expect(chargerToggle).toBeVisible();
  await chargerToggle.check();
  await expect(chargerToggle).toBeChecked();

  const optimizeResponsePromise = page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      OPTIMIZE_PATH_RE.test(new URL(resp.url()).pathname),
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const optimizeStatus = (await optimizeResponsePromise).status();

  // HARD GATE: a 5xx is the live-Worker-500 regression class §8.A exists for.
  expect(
    optimizeStatus,
    `POST /api/v1/spatial/optimize returned ${optimizeStatus} — a 5xx on the ` +
      "live Worker is the drawings-500 (#304) regression class.",
  ).toBeLessThan(500);

  // Same documented preview-only Origin artifact as test 1 — annotate and skip
  // the DOM assertions rather than hard-failing on it.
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
        "documented preview-only CORS-Origin artifact. The not-5xx invariant held.",
    });
  } else {
    expect(optimizeStatus).toBeGreaterThanOrEqual(200);
    expect(optimizeStatus).toBeLessThan(300);
    await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });

    // ── B2: the envelope reached the render layer ───────────────────────────
    // The BOM is derived from the APPLIED scene, so a charger line at the
    // catalog dimensions is only emitted when resolveChargerEnvelope returned
    // an envelope AND applyChargerEnvelope rewrote cabinets[0]'s geometry.
    const bom = page.getByTestId("bom-outputs");
    await expect(bom).toBeVisible({ timeout: 30_000 });

    // Item-cell texts, listed rather than substring-matched so a failure prints
    // exactly which BOM lines the render did produce.
    const itemCells = await bom.locator("tbody tr td:first-child").allInnerTexts();
    expect(
      itemCells,
      "CATEGORY_LABELS['dc-charger'] — no charger line means resolveChargerEnvelope " +
        "returned null (bad seed) or the cabinetTemplate gate at " +
        "useLayoutGeneration.ts:116 was unsatisfied (no cabinet auto-selected).",
    ).toContain("Charger enclosure");
    expect(
      itemCells,
      "the battery cabinet lines must survive — their absence is the dcSystem " +
        "early-return in generateBom being taken on a cabinet-mode scene.",
    ).toContain("Cabinet");

    // The catalog dimensions themselves, `W × D × H` per bom-generator.ts:284.
    // Pinned identically by the browser-free probe's :183 assertion.
    await expect(
      bom,
      "CHG-1 must render at the seeded catalog enclosure dimensions",
    ).toContainText("800 × 600 × 2000 mm");

    // Provenance claim (bom-generator.ts chargerProvenance). Deliberately NOT
    // asserting the landed-cost number: it is locale-formatted and its
    // cheapest-vs-smallest meaning is contested (#689). The seeded pick is
    // 2019-2020, so EBATT-709 withholds its price at read time.
    await expect(
      bom,
      "the charger line must carry its price-on-request provenance qualifier",
    ).toContainText(/price on request/i);
  }

  await testInfo.attach("cabinet-mode-charger-envelope", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  expect(
    pageErrors,
    `uncaught page errors: ${pageErrors.map(String).join("; ")}`,
  ).toEqual([]);
});
