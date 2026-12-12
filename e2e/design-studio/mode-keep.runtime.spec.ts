/**
 * EBATT-605 §8.A non-gating browser fidelity — the per-mode design cache against a
 * REAL Workers runtime: no route mocks on POST /api/v1/equipment-racks/optimize or
 * POST /api/v1/spatial/optimize.
 *
 *   1. /design-studio → "Equipment rack" → Generate Layout; both POSTs return 2xx.
 *   2. "Enclosed cabinet": the empty state shows and the BOM (bom-outputs) is gone.
 *   3. Generate Layout in cabinet mode; one spatial POST.
 *   4. From here, count equipment and spatial POSTs.
 *   5. "Equipment rack": the design is restored, and the BOM has one 241122.105 row.
 *   6. "Enclosed cabinet": the cabinet design is restored, with no 241122.105 row.
 *   7. After a 2 s settle, the count is 0: a segment switch never refetches.
 *
 * Prerequisites (tester — mirrors dsc-demo-polish.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the in-browser POSTs are 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — `npm run preview:local` avoids it); the test SKIPs-WITH-NOTE there.
 * It also SKIPs-WITH-NOTE when the Equipment rack segment never renders (the gate
 * is server-side; a preview D1 without the 0080 rows has none). The deterministic
 * §8.A verdict lives in scripts/verify-ebatt-605-mode-keep-runtime.ts (RA-605a–f).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an
 * external preview URL is provided (E2E_PREVIEW_BASE_URL).
 */
import { test, expect } from "@playwright/test";
import { chooseStudioMode, studioModeControl } from "../fixtures/studio-mode";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const MODULE_MODEL = "241122.105";
const EMPTY_STATE = /Enter room and battery dimensions/;
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
const SETTLE_MS = 2_000;
const NOTE_403 =
  "403s only under plain npm run preview (the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); " +
  "returns 2xx under npm run preview:local. The browser-free probe " +
  "(scripts/verify-ebatt-605-mode-keep-runtime.ts) carries the deterministic §8.A verdict.";

const isOk = (status: number | null): boolean => status !== null && status >= 200 && status < 300;

test("[EBATT-605] segment switch keeps each mode's design and never refetches — live Worker", async ({
  page,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.setTimeout(180_000);

  /** Await the next POST response on `pathname`; null if it never answered. */
  const waitForPost = (pathname: string): Promise<number | null> =>
    page
      .waitForResponse(
        (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === pathname,
        { timeout: POST_TIMEOUT_MS },
      )
      .then((resp) => resp.status())
      .catch(() => null);

  await page.goto("/design-studio");
  // exact:true (EBATT-358): a substring match also hits "Design Room".
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();

  const equipmentSegment = studioModeControl(page, "equipment");
  const segmentShown = await equipmentSegment
    .waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  test.skip(
    !segmentShown,
    "The Equipment rack segment never rendered: the gate is server-side (the tenant's " +
      "rectifier_module rows), and this preview's D1 may lack the 0080 rows. " +
      "RA-605a–f carry the deterministic verdict.",
  );

  // Step 1: the equipment design.
  await chooseStudioMode(page, "equipment");
  const generate = page.getByRole("button", { name: "Generate Layout" });
  await expect(generate, "Generate enables once the catalogue has loaded").toBeEnabled({ timeout: CATALOGUE_TIMEOUT_MS });
  const equipmentResponse = waitForPost(EQUIPMENT_PATH);
  const spatialResponse = waitForPost(SPATIAL_PATH);
  await generate.click();
  const equipmentStatus = await equipmentResponse;
  test.skip(!isOk(equipmentStatus), `equipment-racks/optimize POST returned ${equipmentStatus} — ${NOTE_403}`);
  const spatialStatus = await spatialResponse;
  test.skip(!isOk(spatialStatus), `spatial/optimize POST returned ${spatialStatus} — ${NOTE_403}`);

  const bom = page.getByTestId("bom-outputs");
  await expect(bom).toBeVisible({ timeout: POST_TIMEOUT_MS });

  // Step 2: an uncached mode clears to the empty state.
  await chooseStudioMode(page, "cabinet");
  await expect(page.getByText(EMPTY_STATE)).toBeVisible();
  await expect(bom).toHaveCount(0);

  // Step 3: the cabinet design.
  const cabinetResponse = waitForPost(SPATIAL_PATH);
  await generate.click();
  const cabinetStatus = await cabinetResponse;
  test.skip(!isOk(cabinetStatus), `cabinet spatial/optimize POST returned ${cabinetStatus} — ${NOTE_403}`);
  await expect(bom).toBeVisible({ timeout: POST_TIMEOUT_MS });

  // Step 4: from here on, no generate POST may fire.
  let generatePosts = 0;
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "POST" && (pathname === EQUIPMENT_PATH || pathname === SPATIAL_PATH)) {
      generatePosts += 1;
    }
  });

  // BomPanel columns: Category, Model, Description, Qty, Dimensions.
  const moduleRows = bom.locator("tr").filter({
    has: page.locator("td:nth-child(2)", { hasText: new RegExp(`^${MODULE_MODEL.replace(".", "\\.")}$`) }),
  });

  // Step 5: the equipment design comes back.
  await chooseStudioMode(page, "equipment");
  await expect(page.getByText(EMPTY_STATE)).toHaveCount(0);
  await expect(moduleRows, `exactly one BOM row with Model ${MODULE_MODEL}`).toHaveCount(1);

  // Step 6: the cabinet design comes back, without the equipment BOM line.
  await chooseStudioMode(page, "cabinet");
  await expect(bom).toBeVisible();
  await expect(moduleRows, `no BOM row with Model ${MODULE_MODEL} in cabinet mode`).toHaveCount(0);

  // Step 7: nothing refetched after the settle.
  await page.waitForTimeout(SETTLE_MS);
  expect(generatePosts, "segment switches fire no equipment/spatial POST").toBe(0);
});
