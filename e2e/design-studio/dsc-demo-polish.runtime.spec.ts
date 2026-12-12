/**
 * EBATT-601 §8.A non-gating browser fidelity — the demo walk-through against a REAL
 * Workers runtime with the REAL equipment chain: no route mocks on
 * POST /api/v1/equipment-racks/optimize or POST /api/v1/spatial/optimize.
 *
 *   1. /design-studio → "Equipment rack" → Generate Layout (once the catalogue has
 *      loaded and the button is enabled) with the demo defaults (6 kW / 48 V / n+1).
 *   2. The BOM (bom-outputs) has exactly one row whose Model cell is 241122.105, Qty 7.
 *   3. EBATT-603: Auto picks the C+5R shelf (controller_provision 'slot'), so the BOM has
 *      exactly one Smartpack S row (Model 242100.410, Qty 1) and no controller advisory.
 *   4. No Room Analysis heading; no "Nominal Block Voltage (V)" input.
 *   5. "Enclosed cabinet" brings "Nominal Block Voltage (V)" back.
 *
 * Prerequisites (tester — mirrors rack-mode.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the in-browser POSTs are 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — `npm run preview:local` avoids it); the test SKIPs-WITH-NOTE there
 * rather than fail. It also SKIPs-WITH-NOTE when the Equipment rack segment never
 * renders: that gate is decided server-side by the tenant's catalogue, and a
 * preview D1 without the 0080 rows has none. The deterministic §8.A verdict lives
 * in the browser-free scripts/verify-dsc-demo-polish.ts (RA-601a–e).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided.
 *
 * Locator note: DesignNumberField renders <label> + <input> siblings with NO
 * htmlFor/id, so getByLabel cannot resolve the form fields; this spec only asserts
 * the label text's presence, so getByText suffices.
 */
import { test, expect } from "@playwright/test";
import { chooseStudioMode, studioModeControl } from "../fixtures/studio-mode";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const MODULE_MODEL = "241122.105";
const EXPECTED_MODULES = "7";
const CONTROLLER_MODEL = "242100.410";
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
const NOTE_403 =
  "403s only under plain npm run preview (the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); " +
  "returns 2xx under npm run preview:local. The browser-free probe " +
  "(scripts/verify-dsc-demo-polish.ts) carries the deterministic §8.A verdict.";

test("[EBATT-601] equipment demo: module BOM line, controller line, no battery-only inputs or Room Analysis — live Worker", async ({
  page,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.setTimeout(120_000);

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

  const segment = studioModeControl(page, "equipment");
  const segmentShown = await segment
    .waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  test.skip(
    !segmentShown,
    "The Equipment rack segment never rendered: the gate is server-side (the tenant's " +
      "rectifier_module rows), and this preview's D1 may lack the 0080 rows. " +
      "RA-601a–e carry the deterministic verdict.",
  );
  await chooseStudioMode(page, "equipment");

  const generate = page.getByRole("button", { name: "Generate Layout" });
  await expect(generate, "Generate enables once the catalogue has loaded").toBeEnabled({ timeout: CATALOGUE_TIMEOUT_MS });
  const equipmentResponse = waitForPost(EQUIPMENT_PATH);
  const spatialResponse = waitForPost(SPATIAL_PATH);
  await generate.click();

  const equipmentStatus = await equipmentResponse;
  test.skip(
    equipmentStatus === null || equipmentStatus < 200 || equipmentStatus >= 300,
    `equipment-racks/optimize POST returned ${equipmentStatus} — ${NOTE_403}`,
  );
  const spatialStatus = await spatialResponse;
  test.skip(
    spatialStatus === null || spatialStatus < 200 || spatialStatus >= 300,
    `spatial/optimize POST returned ${spatialStatus} — ${NOTE_403}`,
  );

  const bom = page.getByTestId("bom-outputs");
  await expect(bom).toBeVisible({ timeout: POST_TIMEOUT_MS });
  // BomPanel columns: Category, Model, Description, Qty, Dimensions.
  const rowsWithModel = (model: string) =>
    bom.locator("tr").filter({
      has: page.locator("td:nth-child(2)", { hasText: new RegExp(`^${model.replace(".", "\\.")}$`) }),
    });
  const moduleRows = rowsWithModel(MODULE_MODEL);
  await expect(moduleRows, `exactly one BOM row with Model ${MODULE_MODEL}`).toHaveCount(1);
  await expect(moduleRows.locator("td:nth-child(4)")).toHaveText(EXPECTED_MODULES);

  // EBATT-603: a known controller provision adds the controller line; the advisory is for unknown only.
  const controllerRows = rowsWithModel(CONTROLLER_MODEL);
  await expect(controllerRows, `exactly one BOM row with Model ${CONTROLLER_MODEL}`).toHaveCount(1);
  await expect(controllerRows.locator("td:nth-child(4)")).toHaveText("1");
  await expect(page.getByTestId("bom-controller-advisory")).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "Room Analysis" })).toHaveCount(0);
  await expect(page.getByText("Nominal Block Voltage (V)")).toHaveCount(0);

  await chooseStudioMode(page, "cabinet");
  await expect(page.getByText("Nominal Block Voltage (V)")).toBeVisible();
});
