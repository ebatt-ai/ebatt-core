/**
 * EBATT-614 §8.A RA-614B1 / §8.B VISUAL-SHADOW capture (Tester-run, WALLMOUNT_BROWSER=1; split out of
 * verify-ebatt-614-wall-mount.ts to keep it under 300 lines). Mirrors scripts/lib/ebatt-609-rack-3d-browser-leg.ts.
 * In Chromium on the Workers preview, at 1280 × 800: /design-studio?sceneTargets=1 → "Equipment rack" → room
 * 5 × 4 × 3 → "Generate Layout" → the Rack 3D toolbar button is active; once the canvas settles,
 * wallmount-rack-3d.png is written, then "Plan View (Orthographic)" and wallmount-plan.png. The visual judgement
 * (back against the wall, footprint touching the N wall) is the Tester's to record, not an automated check.
 *
 * SKIPs with a note rather than failing on the RA-609B1 conditions: the Equipment rack segment never renders,
 * or the in-browser POST is 403'd by the plain `npm run preview` Host/Origin simulation. Never runs in CI.
 * node:fs is fine here: this is a Node script, not a Worker surface (guard:worker scans src/ only).
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCENE_TARGET_PARAM } from "../../src/lib/3d/scene-target";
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
const ACTIVE_CLASS = "bg-emerald-600";
const RACK_3D_TITLE = "Rack 3D View"; // ViewToolbarOverlay: `${label} View`, no ortho suffix
const PLAN_TITLE = "Plan View (Orthographic)";
/** The spec's room (INITIAL_FORM's defaults today; filled anyway so a default change cannot move the capture). */
const ROOM: [testId: string, value: string][] = [["design-room-length", "5"], ["design-room-width", "4"], ["design-room-height", "3"]];
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? "test-results/ebatt-614-captures";

/** Chromium via a dynamic import (the ebatt-549-save-feedback-browser-legs.ts:288-290 pattern). */
export async function wallMountBrowserLeg(baseUrl: string): Promise<BrowserLegResult> {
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
    for (const [testId, value] of ROOM) await page.getByTestId(testId).fill(value);
    const generate = page.getByRole("button", { name: "Generate Layout" });
    await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
    const posted = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === EQUIPMENT_PATH, { timeout: POST_TIMEOUT_MS },
    ).then((r) => r.status(), () => null);
    await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
    const status = await posted;
    if (status === 403) return { skip: "equipment POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local" };
    if (status === null || status < 200 || status >= 300) return { checks: [["equipment POST 2xx", false, `got ${status}`]] };

    const rack3d = page.locator(`button[title="${RACK_3D_TITLE}"]`);
    await rack3d.waitFor({ state: "visible", timeout: BUTTON_TIMEOUT_MS });
    const active = await page.waitForFunction(
      ([title, cls]) => document.querySelector(`button[title="${title}"]`)?.classList.contains(cls) === true,
      [RACK_3D_TITLE, ACTIVE_CLASS] as const, { timeout: BUTTON_TIMEOUT_MS },
    ).then(() => true, () => false);
    const canvas = page.locator("canvas").first();
    await mkdir(CAPTURE_DIR, { recursive: true });
    const rackPng = join(CAPTURE_DIR, "wallmount-rack-3d.png");
    const rackStable = await settle(page, canvas);
    await writeFile(rackPng, await canvas.screenshot());
    await page.locator(`button[title="${PLAN_TITLE}"]`).click({ timeout: BUTTON_TIMEOUT_MS });
    const planPng = join(CAPTURE_DIR, "wallmount-plan.png");
    const planStable = await settle(page, canvas);
    await writeFile(planPng, await canvas.screenshot());
    const [rackBytes, planBytes] = [await bytesOf(rackPng), await bytesOf(planPng)];
    return {
      checks: [
        ["equipment POST 2xx", true, `got ${status}`],
        [`button[title="${RACK_3D_TITLE}"] has class ${ACTIVE_CLASS}`, active, (await rack3d.getAttribute("class")) ?? "no class"],
        [`${rackPng} written, non-empty`, rackBytes > 0, `${rackBytes} bytes, settled ${rackStable}`],
        [`${planPng} written, non-empty`, planBytes > 0, `${planBytes} bytes, settled ${planStable}`],
      ],
    };
  } finally {
    await browser.close();
  }
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
type Locator = ReturnType<Page["locator"]>;

async function bytesOf(path: string): Promise<number> {
  return stat(path).then((s) => s.size, () => 0);
}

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
