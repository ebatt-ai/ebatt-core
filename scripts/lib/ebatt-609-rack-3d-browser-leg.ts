/**
 * EBATT-609 §8.A RA-609B1 (Tester-run, RACK3D_BROWSER=1; split out of verify-ebatt-609-rack-3d.ts
 * to keep it under 300 lines). The plan's literal check in Chromium on the Workers preview, at
 * 1280 × 800: /design-studio?sceneTargets=1 → "Equipment rack" → "Generate Layout" → the Rack 3D
 * toolbar button is active and, once the canvas settles, the rack spans ≥ 60 % of its height.
 *
 * SKIPs with a note rather than failing when the Equipment rack segment never renders (the gate
 * is server-side, by the tenant's catalogue) or the in-browser POST is 403'd by the plain
 * `npm run preview` Host/Origin simulation: the dsc-demo-polish.runtime.spec.ts:18-24 cases.
 * Never runs in CI (the RA job has no Chromium).
 */
import { SCENE_TARGET_PARAM, SCENE_TARGET_WINDOW_KEY, type SceneTarget } from "../../src/lib/3d/scene-target";
import { chooseStudioMode, studioModeControl } from "../../e2e/fixtures/studio-mode";

type Check = [label: string, ok: boolean, detail?: string];
export type BrowserLegResult = { skip: string } | { checks: Check[] };

const VIEW = { width: 1280, height: 800 };
const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
const BUTTON_TIMEOUT_MS = 10_000;
/** The ADR-035 capture-leg settle (tests/snapshots/dsc-golden-capture.spec.ts). */
const FIRST_PAINT_MS = 1_500;
const SETTLE_POLL_MS = 750;
const SETTLE_BUDGET_MS = 40_000;
const MIN_RACK_HEIGHT_FRACTION = 0.6;
const ACTIVE_CLASS = "bg-emerald-600";
const RACK_3D_TITLE = "Rack 3D View"; // ViewToolbarOverlay: `${label} View`, no ortho suffix

/** Chromium via a dynamic import (the ebatt-549-save-feedback-browser-legs.ts:288-290 pattern). */
export async function rack3dBrowserLeg(baseUrl: string): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return { checks: [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1, baseURL: baseUrl });
    await page.goto(`/design-studio?${SCENE_TARGET_PARAM}=1`);
    // exact:true (EBATT-358): a substring match also hits "Design Room".
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) await designTab.click();
    const segment = studioModeControl(page, "equipment");
    const shown = await segment.waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS }).then(() => true, () => false);
    if (!shown) return { skip: "the Equipment rack segment never rendered (server-side catalogue gate; preview D1 without the 0080 rows?)" };
    await chooseStudioMode(page, "equipment");
    const generate = page.getByRole("button", { name: "Generate Layout" });
    await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
    const posted = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === EQUIPMENT_PATH, { timeout: POST_TIMEOUT_MS },
    ).then((r) => r.status(), () => null);
    await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
    const status = await posted;
    if (status === 403) return { skip: "equipment POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local" };
    if (status === null || status < 200 || status >= 300) return { checks: [["equipment POST 2xx", false, `got ${status}`]] };

    const button = page.locator(`button[title="${RACK_3D_TITLE}"]`);
    await button.waitFor({ state: "visible", timeout: BUTTON_TIMEOUT_MS });
    const active = await page.waitForFunction(
      ([title, cls]) => document.querySelector(`button[title="${title}"]`)?.classList.contains(cls) === true,
      [RACK_3D_TITLE, ACTIVE_CLASS] as const, { timeout: BUTTON_TIMEOUT_MS },
    ).then(() => true, () => false);
    const canvas = page.locator("canvas").first();
    const stable = await settle(page, canvas);
    const targets = await page.evaluate(
      (key) => (window as unknown as Record<string, (() => SceneTarget[]) | undefined>)[key]?.() ?? [],
      SCENE_TARGET_WINDOW_KEY,
    );
    const box = await canvas.boundingBox();
    const fraction = targets.length === 1 && box ? (targets[0].bottom - targets[0].top) / box.height : Number.NaN;
    return {
      checks: [
        ["equipment POST 2xx", true, `got ${status}`],
        [`button[title="${RACK_3D_TITLE}"] has class ${ACTIVE_CLASS}`, active, (await button.getAttribute("class")) ?? "no class"],
        ["canvas settled (two byte-identical screenshots)", stable, `budget ${SETTLE_BUDGET_MS} ms`],
        ["__ebattSceneTargets() returns exactly 1 target", targets.length === 1, `got ${targets.length}`],
        [`rack height ≥ ${MIN_RACK_HEIGHT_FRACTION * 100} % of the canvas height`, fraction >= MIN_RACK_HEIGHT_FRACTION,
          `${(fraction * 100).toFixed(1)} % of ${box?.height ?? "?"} px`],
      ],
    };
  } finally {
    await browser.close();
  }
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
type Locator = ReturnType<Page["locator"]>;

/** Polls canvas screenshots until two consecutive frames are byte-identical or the budget runs out. */
async function settle(page: Page, canvas: Locator): Promise<boolean> {
  await page.waitForTimeout(FIRST_PAINT_MS);
  const t0 = Date.now();
  let prev = await canvas.screenshot();
  while (Date.now() - t0 < SETTLE_BUDGET_MS) {
    await page.waitForTimeout(SETTLE_POLL_MS);
    const next = await canvas.screenshot();
    if (Buffer.compare(prev, next) === 0) return true;
    prev = next;
  }
  return false;
}
