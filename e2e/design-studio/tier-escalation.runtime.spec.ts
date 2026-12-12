/**
 * EBATT-684 Sprint 4 (spec §5 Sprint 4 case 13) — non-gating browser fidelity for the Equipment
 * pre-fill from an escalated standard system's productRefs, against a REAL Workers runtime.
 *
 *   1. The project read is route-stubbed (the ebatt-330 page.route pattern): a 48 V escalated
 *      snapshot whose productRefs.charger is the 0080 row `eltek-flatpack-s-48-1000-he`.
 *   2. /design-studio?projectId=… opens in DC mode from the origin → Equipment rack → the module
 *      select shows the pre-filled rectifier → Generate Layout.
 *   3. The BOM (bom-outputs) has exactly one row whose Model cell is 241122.105 and whose
 *      Description contains "Flatpack S 48/1000 HE rectifier module".
 *
 * Only the project read (and its PATCH auto-save) is stubbed. POST equipment-racks/optimize and
 * spatial/optimize are REAL (never mocked to fake a BOM line). The spec SKIPs-WITH-NOTE when the
 * Equipment segment never renders (server-side catalogue gate: a preview D1 without the 0080 rows),
 * when the pre-filled module is not in the preview catalogue, or when an optimize POST is 403'd under
 * plain `npm run preview` (No-Smoke/iwo-dbos-stack#46). The deterministic §8.A verdict is the
 * Sprint 6 browser-free probe (scripts/verify-tier-escalation.ts, RA-684a).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided.
 */
import { test, expect, type Route } from "@playwright/test";
import { chooseStudioMode, studioModeControl } from "../fixtures/studio-mode";
import { REC_12956, REQUIREMENT } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PROJECT_ID = "e2e-684-tier-escalation";
const MODULE_ID = "eltek-flatpack-s-48-1000-he";
const MODULE_MODEL = "241122.105";
const MODULE_DESCRIPTION = "Flatpack S 48/1000 HE rectifier module";
const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const ESCALATED_AT = "2026-11-10T00:00:00.000Z";
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
const NOTE_403 =
  "403s only under plain npm run preview (the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); " +
  "returns 2xx under npm run preview:local. The Sprint 6 probe (RA-684a) carries the deterministic verdict.";

/** A 48 V variant of the seeded pick: REC_12956 is 108 V, outside EQUIPMENT_VOLTAGES_DC. */
const PICK_48V = {
  ...REC_12956,
  system: { ...REC_12956.system, batteryVoltage: 48, chargerAmps: 50, batteryCapacityAmpHours: 600 },
};

const PROJECT = {
  id: PROJECT_ID,
  name: "EBATT-684 tier escalation",
  stage: 9,
  stageStatuses: {},
  application: null,
  roomDimensions: null,
  temperatureRangeC: null,
  cabinetPlacements: null,
  studioSelection: null,
  selectedCandidateIndex: null,
  dcOrigin: { standardSystemId: REC_12956.system.id, version: 1 },
  dcSystemResult: {
    requirement: REQUIREMENT, cheapest: PICK_48V, smallest: null, candidateCount: 1, input: null,
    savedAt: ESCALATED_AT, choice: "cheapest", escalatedAt: ESCALATED_AT,
    productRefs: { charger: { componentId: MODULE_ID, voltageDc: 48 }, battery: null },
  },
};

const fulfilJson = (route: Route, result: unknown): Promise<void> =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, result }) });

test("[EBATT-684] escalated 48 V system pre-fills Equipment and the BOM lists its rectifier — live Worker", async ({
  page,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.setTimeout(120_000);

  // Single `*` does not cross `/`: the list and the single read are separate globs (ebatt-330:195-235).
  await page.route("**/api/v1/projects*", (route) =>
    route.request().method() === "GET"
      ? fulfilJson(route, { projects: [{ id: PROJECT_ID, name: PROJECT.name, stage: 9, updatedAt: ESCALATED_AT }] })
      : route.fallback(),
  );
  await page.route("**/api/v1/projects/*", (route) => {
    const method = route.request().method();
    return method === "GET" || method === "PATCH" ? fulfilJson(route, { project: PROJECT }) : route.fallback();
  });

  const waitForPost = (pathname: string): Promise<number | null> =>
    page
      .waitForResponse(
        (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === pathname,
        { timeout: POST_TIMEOUT_MS },
      )
      .then((resp) => resp.status())
      .catch(() => null);

  await page.goto(`/design-studio?projectId=${PROJECT_ID}`);
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
  await expect(page.getByRole("button", { name: "Remove DC system" }), "opens in DC mode from the origin").toBeVisible({
    timeout: SEGMENT_TIMEOUT_MS,
  });

  const segmentShown = await studioModeControl(page, "equipment")
    .waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  test.skip(
    !segmentShown,
    "The Equipment rack segment never rendered: the gate is server-side (the tenant's rectifier_module " +
      "rows), and this preview's D1 may lack the 0080 rows. RA-684a carries the deterministic verdict.",
  );
  await chooseStudioMode(page, "equipment");

  const moduleSelect = page.getByTestId("equipment-module");
  const moduleShown = await moduleSelect
    .waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  test.skip(!moduleShown, "No 48 V rectifier module in this preview's catalogue (equipment-no-module).");
  test.skip(
    (await moduleSelect.locator(`option[value="${MODULE_ID}"]`).count()) === 0,
    `${MODULE_ID} is not in this preview's catalogue (0080 seed missing).`,
  );
  await expect(moduleSelect, "the pre-filled rectifier module").toHaveValue(MODULE_ID);
  await expect(page.getByTestId("equipment-voltage")).toHaveValue("48");

  const generate = page.getByRole("button", { name: "Generate Layout" });
  await expect(generate).toBeEnabled({ timeout: CATALOGUE_TIMEOUT_MS });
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
  const moduleRows = bom.locator("tr").filter({
    has: page.locator("td:nth-child(2)", { hasText: new RegExp(`^${MODULE_MODEL.replace(".", "\\.")}$`) }),
  });
  await expect(moduleRows, `exactly one BOM row with Model ${MODULE_MODEL}`).toHaveCount(1);
  await expect(moduleRows.locator("td:nth-child(3)")).toContainText(MODULE_DESCRIPTION);
});
