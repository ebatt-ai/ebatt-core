/**
 * RA-820A3 for the EBATT-826 §8.A probe (scripts/verify-escape-path-cell-gap.ts). Split out only
 * to keep that probe under the 300-line cap (spec operator amendment 7; the
 * scripts/lib/ebatt-624-enclui-browser-leg.ts precedent). Part of the same §8.A artefact, no other
 * caller.
 *
 * Imports nothing from src/: every selector and literal below is copied from the public studio
 * markup, never imported from the code under test.
 *
 *   RA-820A3  equipment mode, batteries in the equipment cabinet, VRLA → the EN 50272-2:2001
 *             cl. 10.3.1 5 mm between-blocks warning. The equipment gate is the tenant catalogue
 *             (design-studio/page.tsx:39-60): a missing toggle FAILS by name, because a closed gate
 *             is not a pass.
 */
import type { Page } from "@playwright/test";
import { chooseStudioMode, studioModeControl } from "../../e2e/fixtures/studio-mode";
import type { LegVerdict } from "./probe-kit";

const STUDIO_PATH = "/design-studio";
const INCLUDE_BATTERIES = '[data-testid="equipment-batteries-in-cabinet"]';
const EQUIPMENT_CHEMISTRY = "#equipment-battery-chemistry";
const GAP_ID = "design-field-between-blocks-mm";
const GAP_WARNING = '[data-testid="between-blocks-warning"]';
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;

/** Opens `baseUrl + STUDIO_PATH`, then clicks the "Design" tab when it shows (exact: "Design Room" also matches). */
async function openDesign(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}${STUDIO_PATH}`, { timeout: NAV_TIMEOUT_MS });
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/** Opens the "Clearances (mm)" details so its inputs are visible. */
async function openClearances(page: Page): Promise<void> {
  await page.locator("summary", { hasText: "Clearances (mm)" }).first().click({ timeout: VALUE_TIMEOUT_MS });
}

/** Waits for `selector` to reach `state`; returns whether it did before the timeout. */
async function reached(page: Page, selector: string, state: "visible" | "detached"): Promise<boolean> {
  return page.locator(selector).waitFor({ state, timeout: VALUE_TIMEOUT_MS }).then(() => true, () => false);
}

/** RA-820A3: the equipment-mode cl. 10.3.1 warning, including operator amendments 4(a) and 4(b). */
export async function equipmentModeGapLeg(page: Page, baseUrl: string): Promise<LegVerdict> {
  await openDesign(page, baseUrl);
  const shown = await studioModeControl(page, "equipment")
    .waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS }).then(() => true, () => false);
  if (!shown) return "equipment toggle absent — catalogue gate closed (the tenant shows no rectifier_module rows)";
  await chooseStudioMode(page, "equipment");
  await page.locator(INCLUDE_BATTERIES).check({ timeout: VALUE_TIMEOUT_MS });
  await openClearances(page);
  await page.fill(`#${GAP_ID}`, "4");

  // Amendment 4(a): with the equipment chemistry still Unknown the field holds "4" and nothing warns.
  const readBack = await page.locator(`#${GAP_ID}`).inputValue();
  if (readBack !== "4") return `the gap field reads ${JSON.stringify(readBack)}; expected "4"`;
  const before = await page.locator(GAP_WARNING).count();
  if (before !== 0) return `${before} between-blocks-warning element(s) rendered with unknown equipment chemistry; expected 0`;

  await page.locator(EQUIPMENT_CHEMISTRY).selectOption("VRLA");
  if (!(await reached(page, GAP_WARNING, "visible"))) return "the gap warning did not render at 4 mm with VRLA in equipment mode";
  const text = (await page.locator(GAP_WARNING).textContent()) ?? "";
  if (!text.includes("5 mm") || !text.includes("10.3.1")) {
    return `the equipment-mode gap warning reads ${JSON.stringify(text)}; expected it to name 5 mm and 10.3.1`;
  }

  await page.locator(EQUIPMENT_CHEMISTRY).selectOption("VLA");
  if (!(await reached(page, GAP_WARNING, "detached"))) return "the gap warning is still shown with VLA in equipment mode";

  await page.locator(EQUIPMENT_CHEMISTRY).selectOption("VRLA");
  if (!(await reached(page, GAP_WARNING, "visible"))) return "the gap warning did not return when VRLA was selected again";
  await page.fill(`#${GAP_ID}`, "5");
  if (!(await reached(page, GAP_WARNING, "detached"))) return "the gap warning is still shown at 5 mm in equipment mode";

  // Amendment 4(b): the warning returns at 4 mm, then "Include batteries" unticked closes the surface.
  await page.fill(`#${GAP_ID}`, "4");
  if (!(await reached(page, GAP_WARNING, "visible"))) return "the gap warning did not return after resetting the gap to 4 mm";
  await page.locator(INCLUDE_BATTERIES).uncheck({ timeout: VALUE_TIMEOUT_MS });
  if (!(await reached(page, GAP_WARNING, "detached"))) return "the gap warning is still shown with 'Include batteries' unticked";
  return null;
}
