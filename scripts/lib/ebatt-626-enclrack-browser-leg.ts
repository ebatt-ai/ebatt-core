/**
 * EBATT-626 (ENCLRACK) §8.A RA-626B1 / ADR-035 VISUAL-SHADOW capture (Tester-run, ENCLRACK_BROWSER=1; split out of
 * verify-ebatt-626-enclrack.ts to keep it under 300 lines). Mirrors scripts/lib/ebatt-624-enclui-browser-leg.ts.
 * In Chromium on the Workers preview, at 1280 × 800: /design-studio?sceneTargets=1 → "Equipment rack" → tick
 * equipment-batteries-in-cabinet → "Separate open racks" in equipment-battery-enclosure → equipment-battery-weight
 * "30" (INITIAL_FORM.batteryWeightKg is "", which rack mode refuses) → #rack-family-select lists the open-frame
 * catalogue (> 1 option; without this wait a fast Generate hits RACK_FRAME_MISSING_ERROR) → equipment-racks-status
 * reads RACKS_SIZED_ON_GENERATE → "Generate Layout" → the racks POST is 200, the equipment POST 2xx, and exactly one
 * /api/v1/racks/optimize and one /api/v1/spatial/optimize POST are made, the spatial one answered 200 (counted after
 * the Rack 3D settle, so a late duplicate is caught) → the Plan's plan-unit-tag badges read ["BR-1"], each visible
 * (#1587) → enclrack-plan.png ("Plan View (Orthographic)") and
 * enclrack-rack-3d.png ("Rack 3D View") are written. A catalogue or status line that never settles is a FAIL carrying
 * the observed value, not a SKIP: a wrong status line is a defect.
 *
 * The ADR-035 VISUAL-SHADOW judgement (do K open racks stand beside the cabinet, with tier decks and blocks, turned
 * with it?) is the Tester's to record from the two captures. It is NOT an automated check here.
 *
 * SKIPs with a note rather than failing on the RA-614B1 conditions: the Equipment rack segment never renders, or the
 * in-browser racks or equipment POST is 403'd by the plain `npm run preview` Host/Origin simulation. Never runs in CI.
 * node:fs is fine here: this is a Node script, not a Worker surface (guard:worker scans src/ only).
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCENE_TARGET_PARAM } from "../../src/lib/3d/scene-target";
import { chooseStudioMode, studioModeControl } from "../../e2e/fixtures/studio-mode";

type Check = [label: string, ok: boolean, detail?: string];
export type BrowserLegResult = { skip: string } | { checks: Check[] };

const VIEW = { width: 1280, height: 800 };
const RACKS_PATH = "/api/v1/racks/optimize";
const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const RACKS_LABEL = "Separate open racks"; // BATTERY_ENCLOSURE_OPTION_LABELS.racks
const RACKS_STATUS = "The rack engine sizes the open racks when you generate the layout."; // RACKS_SIZED_ON_GENERATE
const BLOCK_WEIGHT_KG = "30"; // the probe's block weight (verify-ebatt-626-enclrack.ts design)
/** K = 1 in this design (weight 30, Auto family; RA-626b): the Plan tags BR-1 only (spec #1587 §3). */
const EXPECTED_RACK_TAGS = ["BR-1"];
const SEGMENT_TIMEOUT_MS = 15_000;
const STATUS_TIMEOUT_MS = 20_000;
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
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? "test-results/ebatt-626-captures";
const PREVIEW_403_SKIP = "POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local";

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
type Locator = ReturnType<Page["locator"]>;

const isPost = (method: string, url: string, path: string): boolean => method === "POST" && new URL(url).pathname === path;
const statusOf = (page: Page, path: string): Promise<number | null> =>
  page.waitForResponse((r) => isPost(r.request().method(), r.url(), path), { timeout: POST_TIMEOUT_MS })
    .then((r) => r.status(), () => null);

/** Chromium via a dynamic import (the ebatt-549-save-feedback-browser-legs.ts:288-290 pattern). */
export async function enclrackBrowserLeg(baseUrl: string): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return { checks: [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1, baseURL: baseUrl });
    let [racksPosts, spatialPosts] = [0, 0];
    page.on("request", (r) => {
      if (isPost(r.method(), r.url(), RACKS_PATH)) racksPosts++;
      if (isPost(r.method(), r.url(), SPATIAL_PATH)) spatialPosts++;
    });
    await page.goto(`/design-studio?${SCENE_TARGET_PARAM}=1`);
    // exact:true (EBATT-358): a substring match also hits "Design Room".
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) await designTab.click();
    const segment = studioModeControl(page, "equipment");
    const shown = await segment.waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS }).then(() => true, () => false);
    if (!shown) return { skip: "the Equipment rack segment never rendered (server-side catalogue gate; preview D1 without the 0080 rows?)" };
    await chooseStudioMode(page, "equipment");
    await page.getByTestId("equipment-batteries-in-cabinet").check();
    await page.getByTestId("equipment-battery-enclosure").selectOption({ label: RACKS_LABEL });
    await page.getByTestId("equipment-battery-weight").fill(BLOCK_WEIGHT_KG);

    const listed = await page.waitForFunction(() => document.querySelectorAll("#rack-family-select option").length > 1,
      undefined, { timeout: CATALOGUE_TIMEOUT_MS }).then(() => true, () => false);
    const familyCount = await page.locator("#rack-family-select option").count();
    if (!listed) return { checks: [["rack family select lists the open-frame catalogue", false, `${familyCount} option(s)`]] };

    const statusLine = page.getByTestId("equipment-racks-status");
    const settled = await page.waitForFunction(
      (want) => document.querySelector('[data-testid="equipment-racks-status"]')?.textContent === want,
      RACKS_STATUS, { timeout: STATUS_TIMEOUT_MS },
    ).then(() => true, () => false);
    const statusText = (await statusLine.textContent().catch(() => null)) ?? "no equipment-racks-status element";
    if (!settled) return { checks: [["equipment-racks-status reads RACKS_SIZED_ON_GENERATE", false, `got ${JSON.stringify(statusText)}`]] };

    const generate = page.getByRole("button", { name: "Generate Layout" });
    await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
    const [racksStatus, equipmentStatus, spatialStatus] =
      [statusOf(page, RACKS_PATH), statusOf(page, EQUIPMENT_PATH), statusOf(page, SPATIAL_PATH)];
    await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
    const rkStatus = await racksStatus;
    if (rkStatus === 403) return { skip: `racks ${PREVIEW_403_SKIP}` };
    if (rkStatus !== 200) return { checks: [["racks POST 200", false, `got ${rkStatus}`]] };
    const eqStatus = await equipmentStatus;
    if (eqStatus === 403) return { skip: `equipment ${PREVIEW_403_SKIP}` };
    if (eqStatus === null || eqStatus < 200 || eqStatus >= 300) return { checks: [["equipment POST 2xx", false, `got ${eqStatus}`]] };
    const spStatus = await spatialStatus;
    return { checks: [
      ["rack family select lists the open-frame catalogue", true, `${familyCount} option(s)`],
      ["equipment-racks-status reads RACKS_SIZED_ON_GENERATE", true, statusText],
      ["racks POST 200", true, `got ${rkStatus}`],
      ["equipment POST 2xx", true, `got ${eqStatus}`],
      ["spatial POST 200", spStatus === 200, `got ${spStatus}`],
      ...(await captures(page, EXPECTED_RACK_TAGS)),
      // Read after the Rack 3D settle, so a late duplicate request is counted.
      ["exactly one racks POST", racksPosts === 1, `got ${racksPosts}`],
      ["exactly one spatial POST", spatialPosts === 1, `got ${spatialPosts}`],
    ] };
  } finally {
    await browser.close();
  }
}

/** Plan View first, then Rack 3D; each capture is a "written, non-empty" check, as in RA-614B1. The Plan unit-tag
 *  checks run after the Plan settle and before its capture: the overlay unmounts once Rack 3D is active (#1587). */
async function captures(page: Page, expectedTags: string[]): Promise<Check[]> {
  const canvas = page.locator("canvas").first();
  await mkdir(CAPTURE_DIR, { recursive: true });
  await page.locator(`button[title="${PLAN_TITLE}"]`).click({ timeout: BUTTON_TIMEOUT_MS });
  const planPng = join(CAPTURE_DIR, "enclrack-plan.png");
  const planStable = await settle(page, canvas);
  const tagChecks = await planTagChecks(page, canvas, expectedTags);
  await writeFile(planPng, await canvas.screenshot());
  const rack3d = page.locator(`button[title="${RACK_3D_TITLE}"]`);
  const isActive = async (): Promise<boolean> => ((await rack3d.getAttribute("class")) ?? "").split(/\s+/).includes(ACTIVE_CLASS);
  if (!(await isActive())) await rack3d.click({ timeout: BUTTON_TIMEOUT_MS });
  const rackPng = join(CAPTURE_DIR, "enclrack-rack-3d.png");
  const rackStable = await settle(page, canvas);
  await writeFile(rackPng, await canvas.screenshot());
  const [planBytes, rackBytes] = [await bytesOf(planPng), await bytesOf(rackPng)];
  return [
    ...tagChecks,
    [`${planPng} written, non-empty`, planBytes > 0, `${planBytes} bytes, settled ${planStable}`],
    [`button[title="${RACK_3D_TITLE}"] has class ${ACTIVE_CLASS}`, await isActive(), (await rack3d.getAttribute("class")) ?? "no class"],
    [`${rackPng} written, non-empty`, rackBytes > 0, `${rackBytes} bytes, settled ${rackStable}`],
  ];
}

/** #1587: the Plan unit tags read exactly `expected`, in unit order, and each is visible inside the canvas. */
async function planTagChecks(page: Page, canvas: Locator, expected: string[]): Promise<Check[]> {
  const tags = page.getByTestId("plan-unit-tag");
  const texts = (await tags.allTextContents()).map((t) => t.trim());
  const box = await canvas.boundingBox();
  const shown = await Promise.all((await tags.all()).map(async (t) => {
    const b = await t.boundingBox();
    return (await t.isVisible()) && b !== null && box !== null && b.x >= box.x && b.y >= box.y &&
      b.x + b.width <= box.x + box.width && b.y + b.height <= box.y + box.height;
  }));
  return [
    [`plan-unit-tag texts are ${JSON.stringify(expected)}`, JSON.stringify(texts) === JSON.stringify(expected), JSON.stringify(texts)],
    ["every plan-unit-tag is visible inside the canvas", expected.length > 0 && shown.length === expected.length && shown.every(Boolean),
      `${shown.filter(Boolean).length}/${shown.length} visible`],
  ];
}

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
