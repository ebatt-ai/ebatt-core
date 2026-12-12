/**
 * J2 — IEEE 485 opened from a project: saving keeps the project's requirements intact and reopening
 * shows the saved result. Issues #1126 (temperature range overwritten), #1127 (result not restored).
 */
import { test, expect, ZR, getProject } from "./zr-fixture";

async function calculateAndSave(page: import("@playwright/test").Page): Promise<void> {
  await page.goto(`/tools/ieee-485-battery-sizing?projectId=${ZR.reqsProject}`);
  await expect(page.getByText(ZR.reqsProjectName).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Calculate Battery Capacity" }).click();
  const save = page.getByRole("button", { name: "Save to project" });
  await expect(save).toBeVisible({ timeout: 30_000 });
  const patched = page.waitForResponse(
    (r) => r.url().includes(`/api/v1/projects/${ZR.reqsProject}`) && r.request().method() === "PATCH",
  );
  await save.click();
  expect((await patched).ok()).toBeTruthy();
  await expect(page.getByText(/Saved to .* as Rev/)).toBeVisible({ timeout: 15_000 });
}

test("J2a: saving an IEEE 485 result does not overwrite the project's temperature range", async ({ signedIn: page }) => {
  test.setTimeout(120_000);
  const before = await getProject(page, ZR.reqsProject!);
  expect(before.temperatureRangeC, "seeded range").toEqual({ min: 15, max: 30 });

  await calculateAndSave(page);

  const after = await getProject(page, ZR.reqsProject!);
  expect(after.temperatureRangeC, "temperature range after the IEEE save").toEqual({ min: 15, max: 30 });
});

test("J2b: reopening the calculator from the project shows the saved result without recalculating", async ({ signedIn: page }) => {
  test.setTimeout(120_000);
  await calculateAndSave(page);
  const savedAh = ((await getProject(page, ZR.reqsProject!)).ieee485Result as { requiredCellCapacity?: number })
    ?.requiredCellCapacity;
  expect(savedAh, "saved requiredCellCapacity").toBeGreaterThan(0);

  await page.goto(`/tools/ieee-485-battery-sizing?projectId=${ZR.reqsProject}`);
  await expect(page.getByText(ZR.reqsProjectName).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Save to project" }), "results panel restored").toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText(new RegExp(`\\b${savedAh}\\s*Ah`)).first()).toBeVisible();
});
