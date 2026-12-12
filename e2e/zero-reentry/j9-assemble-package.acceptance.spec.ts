/**
 * J9 — one visible "Assemble project package" action: shows what is missing and charges nothing until the
 * user confirms; on confirm it spends exactly 3 credits and files one package PDF. Issues #1135, #1133.
 * Fails today: the action does not exist.
 */
import { test, expect, ZR } from "./zr-fixture";
import type { Page } from "@playwright/test";

const PACKAGE_COST = 3;

async function balance(page: Page): Promise<number> {
  const res = await page.request.get("/api/credits/balance");
  const json = (await res.json()) as { balance?: { total_credits?: number } };
  return json.balance?.total_credits ?? Number.NaN;
}

test("J9: Assemble project package warns about missing items before charging, then charges 3 credits once", async ({
  signedIn: page,
}) => {
  test.setTimeout(120_000);
  await page.goto(`/projects/${ZR.reqsProject}`);
  const before = await balance(page);

  const assemble = page.getByRole("button", { name: /Assemble project package/i });
  await expect(assemble, "one Assemble project package action on the project page").toHaveCount(1);
  await assemble.click();

  // The seeded project has requirements but no calculations or drawings: the check must list them.
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/missing/i);
  await expect(dialog).toContainText(/IEEE 485/i);
  await expect(dialog).toContainText(new RegExp(`${PACKAGE_COST}\\s*credits`, "i"));
  expect(await balance(page), "nothing charged before confirmation").toBe(before);

  await dialog.getByRole("button", { name: /assemble anyway|assemble from what is saved/i }).click();
  await expect(page.getByText(/package (assembled|ready)/i)).toBeVisible({ timeout: 60_000 });
  expect(await balance(page), "exactly 3 credits spent").toBe(before - PACKAGE_COST);
});
