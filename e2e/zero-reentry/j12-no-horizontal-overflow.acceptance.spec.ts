/**
 * J12 — no horizontal overflow at 390 px on IEEE 485, Assistant, H₂ and Studio. Issue #1237.
 * Fails today: scrollWidth 622 / 531 / 401 / 466 at a 390 px viewport.
 * J12a IEEE 485, J12b H₂, J12c Assistant (long project name), J12d Studio (generated and reopened).
 */
import type { Page } from "@playwright/test";
import { test, expect } from "./zr-fixture";
import { SAMPLE_SPEC_REQUIREMENTS } from "../../scripts/seed-zero-reentry-e2e";

const WIDTH = 390;
const LOAD_TIMEOUT_MS = 20_000;
const SETTLE_MS = 1_000;
/** Long enough to hit the chat chip's 280 px cap (ProjectSwitcher.tsx:106) and to widen SaveChip. */
const LONG_NAME = "ZR J12 Remote Substation 108 VDC Battery Room Extension";

test.use({ viewport: { width: WIDTH, height: 844 } });

interface Overflow { scrollWidth: number; clientWidth: number; offenders: string[] }

/**
 * The page's horizontal overflow. Only when it overflows, it also returns up to five outermost
 * elements that end past the right edge and are not clipped by a scrolling/hidden ancestor.
 * The offender list is diagnostic only. It is meaningful once the body column is pinned to the
 * viewport, because before that the body itself is the outermost element past the edge.
 */
async function measure(page: Page): Promise<Overflow> {
  await page.waitForTimeout(SETTLE_MS);
  return page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth <= clientWidth) return { scrollWidth, clientWidth, offenders: [] };
    const past = (el: Element | null): boolean => !!el && el.getBoundingClientRect().right > clientWidth + 0.5;
    const clipped = (el: Element): boolean => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).overflowX !== "visible") return true;
      }
      return false;
    };
    const offenders = [...document.body.querySelectorAll("*")]
      .filter((el) => past(el) && !past(el.parentElement) && !clipped(el))
      .slice(0, 5)
      .map((el) => `<${el.tagName.toLowerCase()} class="${(el.getAttribute("class") ?? "").slice(0, 100)}"> right=${Math.round(el.getBoundingClientRect().right)}`);
    return { scrollWidth, clientWidth, offenders };
  });
}

async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const m = await measure(page);
  expect(m.scrollWidth, `${label} at ${WIDTH} px: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.clientWidth);
}

/** Its own project (not ZR.reqsProject, which J2 and J5 save into), with the #1141 sample requirements. */
async function newProject(page: Page): Promise<string> {
  const created = await page.request.post("/api/v1/projects", { data: { name: `${LONG_NAME} ${Date.now()}` } });
  expect(created.status(), `POST /api/v1/projects → ${await created.text()}`).toBe(201);
  const id = ((await created.json()) as { result: { project: { id: string } } }).result.project.id;
  const reqs = await page.request.post(`/api/v1/projects/${id}/requirements`, {
    data: { values: SAMPLE_SPEC_REQUIREMENTS, source: "spec:zr-j12" },
  });
  expect(reqs.status(), `POST requirements → ${await reqs.text()}`).toBe(200);
  return id;
}

/** The J5 idiom (j5-studio-reopen.acceptance.spec.ts:8-22): pick the first <select> option whose text starts with `prefix`. */
async function selectByPrefix(page: Page, prefix: string): Promise<void> {
  const selects = page.locator("select");
  for (let i = 0; i < (await selects.count()); i++) {
    const value = await selects.nth(i).evaluate(
      (s: HTMLSelectElement, p: string) => [...s.options].find((o) => o.text.startsWith(p))?.value ?? null,
      prefix,
    );
    if (value !== null) return void (await selects.nth(i).selectOption(value));
  }
  throw new Error(`no <select> offers an option starting with "${prefix}"`);
}

test("J12a: IEEE 485 has no horizontal overflow at 390 px, opened and after Calculate", async ({ signedIn: page }) => {
  test.setTimeout(90_000);
  const id = await newProject(page);
  await page.goto(`/tools/ieee-485-battery-sizing?projectId=${id}`);
  // The three hydrated load rows (the :1592 groups) must be on screen before measuring.
  await expect(page.locator('[data-testid^="load-readout-"]').first()).toBeVisible({ timeout: LOAD_TIMEOUT_MS });
  await expectNoOverflow(page, "IEEE 485 (opened)");
  await page.getByRole("button", { name: "Calculate Battery Capacity" }).click();
  // The factor cards (:2004) render with calculationDetails, alongside "Load Profile Analysis" (:2054).
  await expect(page.getByText("Load Profile Analysis")).toBeVisible({ timeout: LOAD_TIMEOUT_MS });
  await expectNoOverflow(page, "IEEE 485 (calculated)");
});

test("J12b: H2 venting has no horizontal overflow at 390 px", async ({ signedIn: page }) => {
  const id = await newProject(page);
  await page.goto(`/tools/hydrogen-venting-calculator?projectId=${id}`);
  await expect(page.locator("#h2-length")).toBeVisible({ timeout: LOAD_TIMEOUT_MS });
  await expectNoOverflow(page, "H2 venting");
});

test("J12c: the Assistant has no horizontal overflow at 390 px with a long project name", async ({ signedIn: page }) => {
  const id = await newProject(page);
  await page.goto(`/ai-assistant?projectId=${id}`);
  await expect(page.getByTestId("project-chip")).toContainText("ZR J12", { timeout: LOAD_TIMEOUT_MS });
  await expectNoOverflow(page, "Assistant");
});

test("J12d: the Design Studio has no horizontal overflow at 390 px, generated and reopened", async ({ signedIn: page }) => {
  test.setTimeout(150_000);
  const id = await newProject(page);
  await page.goto(`/design-studio?projectId=${id}`);
  // The project has hydrated. At 390 px its name is only in the collapsed top-nav switcher, so attached, not visible.
  await expect(page.getByText(LONG_NAME).first()).toBeAttached({ timeout: LOAD_TIMEOUT_MS });
  // The J5 inputs (j5-studio-reopen.acceptance.spec.ts:38-43): room 6 × 8 × 3, XL Outdoor, Data Centre.
  const inputs = page.locator("input");
  await inputs.nth(0).fill("6");
  await inputs.nth(1).fill("8");
  await inputs.nth(2).fill("3");
  await selectByPrefix(page, "XL Outdoor");
  await selectByPrefix(page, "Data Centre");
  const saved = page.waitForResponse(
    (r) => r.url().includes(`/api/v1/projects/${id}`) && r.request().method() === "PATCH"
      && (r.request().postData() ?? "").includes("cabinetPlacements"),
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  expect((await saved).ok(), "layout save PATCH").toBeTruthy();
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`Saved to ${LONG_NAME}`)).toBeVisible({ timeout: LOAD_TIMEOUT_MS });
  await expectNoOverflow(page, "Design Studio (generated, SaveChip with the project name)");
  await page.reload();
  // EBATT-541: the reopen redraws the saved layout; the canvas, not the :1135 placeholder, must be on screen.
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await expectNoOverflow(page, "Design Studio (reopened, saved layout drawn)");
});
