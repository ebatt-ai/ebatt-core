/**
 * J5 — Design Studio reopened from the project shows exactly the saved design. Issue #1131.
 * Fails today: cabinet and clearance preset are not saved; the saved layout is not redrawn.
 */
import { test, expect, ZR } from "./zr-fixture";
import type { Page } from "@playwright/test";

async function selectByPrefix(page: Page, prefix: string): Promise<void> {
  const selects = page.locator("select");
  const n = await selects.count();
  for (let i = 0; i < n; i++) {
    const value = await selects.nth(i).evaluate(
      (s: HTMLSelectElement, p: string) => [...s.options].find((o) => o.text.startsWith(p))?.value ?? null,
      prefix,
    );
    if (value !== null) {
      await selects.nth(i).selectOption(value);
      return;
    }
  }
  throw new Error(`no <select> offers an option starting with "${prefix}"`);
}

async function selectedTexts(page: Page): Promise<string[]> {
  return page.locator("select").evaluateAll((els) =>
    (els as HTMLSelectElement[]).map((s) => s.options[s.selectedIndex]?.text ?? ""),
  );
}

test("J5: cabinet, clearance preset and layout survive leaving and reopening the studio from the project", async ({
  signedIn: page,
}) => {
  test.setTimeout(150_000);
  const studio = `/design-studio?projectId=${ZR.reqsProject}`;
  await page.goto(studio);
  await expect(page.getByText(ZR.reqsProjectName).first()).toBeVisible({ timeout: 20_000 });

  const inputs = page.locator("input");
  await inputs.nth(0).fill("6");
  await inputs.nth(1).fill("8");
  await inputs.nth(2).fill("3");
  await selectByPrefix(page, "XL Outdoor");
  await selectByPrefix(page, "Data Centre");

  const saved = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/v1/projects/${ZR.reqsProject}`) &&
      r.request().method() === "PATCH" &&
      (r.request().postData() ?? "").includes("cabinetPlacements"),
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  expect((await saved).ok(), "layout save PATCH").toBeTruthy();

  // Leave, then come back the way a user does: project page → E4 → Open Design Studio.
  await page.goto(`/projects/${ZR.reqsProject}`);
  await page.getByRole("link", { name: "Open Design Studio" }).first().click();
  await expect(page.getByText(ZR.reqsProjectName).first()).toBeVisible({ timeout: 20_000 });
  await expect(inputs.nth(0)).toHaveValue("6", { timeout: 10_000 });

  const selects = await selectedTexts(page);
  expect(selects.some((t) => t.startsWith("XL Outdoor")), `cabinet restored (selects: ${selects.join(" | ")})`).toBe(true);
  expect(selects, "clearance preset restored").toContain("Data Centre");
  await expect(
    page.getByText('Enter room and battery dimensions, then click "Generate Layout"'),
    "saved layout is drawn without regenerating",
  ).toHaveCount(0);
});
