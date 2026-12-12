/**
 * EBATT-628 (UNIFIED) §8.A RA-628B1 / ADR-035 VISUAL-SHADOW capture (Tester-run, UNIFIED_BROWSER=1; split out of
 * verify-ebatt-628-unified.ts to keep it under 300 lines). Mirrors scripts/lib/ebatt-626-enclrack-browser-leg.ts.
 * In Chromium on the Workers preview, at 1280 × 800, /design-studio?sceneTargets=1:
 *   1. Design tab → the Equipment toggle renders.
 *   2. Room < Equipment < Batteries < Clearances < Outputs by bounding-box y; no mode-row button.
 *   3. Cabinet + CHG-1 → Generate Layout → spatial POST 200, exactly one → unified-cabinet.png.
 *   4. Equipment → CHG-1 hidden → Generate Layout (defaults only, as e2e/design-studio/mode-keep.runtime.spec.ts:
 *      Generate enables once the catalogue loads) → equipment POST 2xx, spatial POST 200 → unified-equipment.png.
 *   5. Back to cabinet → bom-outputs visible, CHG-1 still ticked, ZERO new generate POSTs after the settle →
 *      unified-cabinet-restored.png.
 *   6. The candidate cards render inside studio-section-outputs.
 * Scenario B (EBATT-BUGFIX-1622, #1622) repeats steps 3-5 in a fresh browser context after picking "Separate open
 * racks" before the cabinet step's "Enclosed cabinets", with the cabinet catalogue GET held back CATALOGUE_HOLD_MS.
 * That hold stands in for prod's slower load: a Generate clicked before the catalogue's first-enclosed auto-select drew
 * a cabinet-less design that the auto-select then made stale, so Equipment off cleared it (#1622). Its labels carry a
 * "B: " prefix and its PNGs a unified-b- prefix; scenario A's are unchanged. Both restores check the canvas is present
 * first, so a lost design fails fast instead of as a screenshot timeout.
 *
 * The ADR-035 VISUAL-SHADOW judgement on the three PNGs is the Tester's to record. It is NOT an automated check here.
 *
 * SKIPs with a note rather than failing on the RA-614B1 conditions: the Equipment toggle never renders, or an
 * in-browser generate POST is 403'd by the plain `npm run preview` Host/Origin simulation. Never runs in CI.
 * node:fs is fine here: this is a Node script, not a Worker surface (guard:worker scans src/ only).
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCENE_TARGET_PARAM } from "../../src/lib/3d/scene-target";
import { chooseStudioMode, studioModeControl, type StudioMode } from "../../e2e/fixtures/studio-mode";

type Check = [label: string, ok: boolean, detail?: string];
export type BrowserLegResult = { skip: string } | { checks: Check[] };

const VIEW = { width: 1280, height: 800 };
const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const ORDER = ["design-room-length", "studio-section-equipment", "studio-section-batteries", "studio-section-clearances",
  "studio-section-outputs"];
const MODE_ROW = /^(Enclosed cabinet|Open rack|Equipment rack|DC system)$/;
const CHARGER = "#include-charger-checkbox";
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
/** The ADR-035 capture-leg settle (tests/snapshots/dsc-golden-capture.spec.ts). */
const FIRST_PAINT_MS = 1_500;
const SETTLE_POLL_MS = 750;
const SETTLE_BUDGET_MS = 40_000;
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? "test-results/ebatt-628-captures";
const PREVIEW_403_SKIP = "POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local";

const CABINETS_PATH = "/api/v1/cabinets";
/** Scenario B's hold on the cabinet catalogue GET: long enough that Generate is clickable before it lands. */
const CATALOGUE_HOLD_MS = 3_000;

/** A scenario's check-label prefix, PNG-name prefix, Battery enclosure picks before the cabinet step and catalogue hold. */
interface Scenario { label: string; png: string; before: StudioMode[]; catalogueHoldMs: number }
const SCENARIO_A: Scenario = { label: "", png: "unified", before: [], catalogueHoldMs: 0 };
const SCENARIO_B: Scenario = { label: "B: ", png: "unified-b", before: ["rack"], catalogueHoldMs: CATALOGUE_HOLD_MS };

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
type Locator = ReturnType<Page["locator"]>;

const isPost = (method: string, url: string, path: string): boolean => method === "POST" && new URL(url).pathname === path;
const statusOf = (page: Page, path: string): Promise<number | null> =>
  page.waitForResponse((r) => isPost(r.request().method(), r.url(), path), { timeout: POST_TIMEOUT_MS })
    .then((r) => r.status(), () => null);
const is2xx = (s: number | null): boolean => s !== null && s >= 200 && s < 300;

/** Chromium via a dynamic import (the ebatt-549-save-feedback-browser-legs.ts:288-290 pattern). */
export async function unifiedBrowserLeg(baseUrl: string): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return { checks: [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const a = await runScenario(await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1, baseURL: baseUrl }), SCENARIO_A);
    if ("skip" in a) return a;
    // browser.newPage opens a fresh context: a new anonymous id, fresh quota and no mode cache from scenario A.
    const b = await runScenario(await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1, baseURL: baseUrl }), SCENARIO_B);
    if ("skip" in b) return { skip: `scenario B: ${b.skip}` };
    return { checks: [...a.checks, ...b.checks] };
  } finally {
    await browser.close();
  }
}

/** Steps 1-6 for scenario A; scenario B runs its enclosure picks, then steps 3-5. */
async function runScenario(page: Page, sc: Scenario): Promise<BrowserLegResult> {
  const posts = { spatial: 0, equipment: 0 };
  page.on("request", (r) => {
    if (isPost(r.method(), r.url(), SPATIAL_PATH)) posts.spatial++;
    if (isPost(r.method(), r.url(), EQUIPMENT_PATH)) posts.equipment++;
  });
  if (sc.catalogueHoldMs > 0) {
    await page.route((u) => u.pathname === CABINETS_PATH, async (route) => {
      await page.waitForTimeout(sc.catalogueHoldMs);
      await route.continue();
    });
  }
  await page.goto(`/design-studio?${SCENE_TARGET_PARAM}=1`);
  // exact:true (EBATT-358): a substring match also hits "Design Room".
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
  const shown = await studioModeControl(page, "equipment").waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS })
    .then(() => true, () => false);
  if (!shown) return { skip: "the Equipment toggle never rendered (server-side equipment gate; preview D1 without the 0080 rows?)" };

  await mkdir(CAPTURE_DIR, { recursive: true });
  const ctx: Ctx = { page, posts, sc, canvas: page.locator("canvas").first(), generate: page.getByRole("button", { name: "Generate Layout" }) };
  const checks: Check[] = sc === SCENARIO_A ? [...(await orderChecks(page))] : [];
  for (const mode of sc.before) await chooseStudioMode(page, mode);
  for (const step of [cabinetStep, equipmentStep, restoreStep]) {
    const r = await step(ctx);
    if ("skip" in r) return r;
    checks.push(...r.checks);
    if (r.stop) return { checks };
  }
  if (sc !== SCENARIO_A) return { checks };
  // Step 6: the candidate cards sit inside the Outputs box.
  const cards = await page.getByTestId("studio-section-outputs").getByTestId("candidate-cards").count();
  checks.push(["studio-section-outputs holds candidate-cards", cards >= 1, `${cards} found`]);
  return { checks };
}

interface Ctx { page: Page; sc: Scenario; canvas: Locator; generate: Locator; posts: { spatial: number; equipment: number } }
type StepResult = { skip: string } | { checks: Check[]; stop?: boolean };

/** Step 3: cabinet + CHG-1 → one spatial POST, answered 200. */
async function cabinetStep({ page, sc, canvas, generate, posts }: Ctx): Promise<StepResult> {
  await chooseStudioMode(page, "cabinet");
  await page.locator(CHARGER).check();
  await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
  const spatial = statusOf(page, SPATIAL_PATH);
  await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
  const status = await spatial;
  if (status === 403) return { skip: `cabinet spatial ${PREVIEW_403_SKIP}` };
  return { checks: [
    [`${sc.label}cabinet: spatial POST 200`, status === 200, `got ${status}`],
    await capture(page, canvas, `${sc.png}-cabinet.png`),
    // Read after the settle, so a late duplicate request is counted.
    [`${sc.label}cabinet: exactly one spatial POST, no equipment POST`, posts.spatial === 1 && posts.equipment === 0, JSON.stringify(posts)],
  ] };
}

/** Step 4: equipment with defaults only (Generate enables once the catalogue loads) → equipment 2xx, spatial 200. */
async function equipmentStep({ page, sc, canvas, generate }: Ctx): Promise<StepResult> {
  await chooseStudioMode(page, "equipment");
  const charger = page.locator(CHARGER);
  const chargerGone: Check = [`${sc.label}equipment: CHG-1 checkbox absent or hidden`, (await charger.count()) === 0 || !(await charger.isVisible())];
  const enabled = await page.waitForFunction(() => {
    const b = [...document.querySelectorAll("button")].find((n) => n.textContent?.trim() === "Generate Layout");
    return b !== undefined && !b.disabled;
  }, undefined, { timeout: CATALOGUE_TIMEOUT_MS }).then(() => true, () => false);
  if (!enabled) return { checks: [chargerGone, [`${sc.label}equipment: Generate Layout enables once the catalogue loads`, false]], stop: true };
  const [eqResp, spResp] = [statusOf(page, EQUIPMENT_PATH), statusOf(page, SPATIAL_PATH)];
  await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
  const eqStatus = await eqResp;
  if (eqStatus === 403) return { skip: `equipment ${PREVIEW_403_SKIP}` };
  const spStatus = await spResp;
  if (spStatus === 403) return { skip: `equipment-path spatial ${PREVIEW_403_SKIP}` };
  return { checks: [
    chargerGone,
    [`${sc.label}equipment: equipment-racks POST 2xx`, is2xx(eqStatus), `got ${eqStatus}`],
    [`${sc.label}equipment: spatial POST 200`, spStatus === 200, `got ${spStatus}`],
    await capture(page, canvas, `${sc.png}-equipment.png`),
  ] };
}

/** Step 5: back to cabinet restores from the per-mode cache: BOM shown, CHG-1 kept, ZERO new generate POSTs. */
async function restoreStep({ page, sc, canvas, posts }: Ctx): Promise<StepResult> {
  const before = { ...posts };
  await chooseStudioMode(page, "cabinet");
  const bomShown = await page.getByTestId("bom-outputs").waitFor({ state: "visible", timeout: POST_TIMEOUT_MS })
    .then(() => true, () => false);
  // #1622: a lost design unmounts the canvas; report that, not a locator.screenshot timeout.
  const drawn = await canvas.waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS }).then(() => true, () => false);
  const present: Check = [`${sc.label}restore: canvas present`, drawn, drawn ? "" : "empty state shown"];
  // the settle precedes the POST count
  const shot: Check[] = drawn ? [await capture(page, canvas, `${sc.png}-cabinet-restored.png`)] : [];
  return { checks: [
    present,
    ...shot,
    [`${sc.label}restore: bom-outputs visible`, bomShown],
    [`${sc.label}restore: CHG-1 still ticked`, await page.locator(CHARGER).isChecked().catch(() => false)],
    [`${sc.label}restore: zero new generate POSTs after the settle`, posts.spatial === before.spatial && posts.equipment === before.equipment,
      `before ${JSON.stringify(before)}, after ${JSON.stringify(posts)}`],
  ] };
}

/** Step 2: the five sections stack top to bottom (strictly increasing y), and the removed mode row is gone. */
async function orderChecks(page: Page): Promise<Check[]> {
  const ys: (number | null)[] = [];
  for (const id of ORDER) ys.push((await page.getByTestId(id).first().boundingBox())?.y ?? null);
  const missing = ORDER.filter((_, i) => ys[i] === null);
  const ordered = missing.length === 0 && ys.every((y, i) => i === 0 || (y as number) > (ys[i - 1] as number));
  const modeRow = await page.getByRole("button", { name: MODE_ROW }).count();
  return [
    ["Room < Equipment < Batteries < Clearances < Outputs (bounding-box y)", ordered,
      missing.length > 0 ? `no box for ${missing.join(", ")}` : JSON.stringify(ys)],
    ["no mode-row button", modeRow === 0, `${modeRow} found`],
  ];
}

/** Settles the canvas, then writes `name` under CAPTURE_DIR; a "written, non-empty" check, as in RA-614B1. */
async function capture(page: Page, canvas: Locator, name: string): Promise<Check> {
  const path = join(CAPTURE_DIR, name);
  const stable = await settle(page, canvas);
  await writeFile(path, await canvas.screenshot());
  const bytes = await stat(path).then((s) => s.size, () => 0);
  return [`${path} written, non-empty`, bytes > 0, `${bytes} bytes, settled ${stable}`];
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
