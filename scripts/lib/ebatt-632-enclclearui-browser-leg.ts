/**
 * EBATT-632 (ENCLCLEARUI) §8.A RA-632B1 / ADR-035 VISUAL-SHADOW capture with operator amendment A1 (Tester-run,
 * ENCLCLEARUI_BROWSER=<modes>; split out of verify-ebatt-632-enclclearui.ts, part of its §8.A artefact, D3). Mirrors
 * scripts/lib/ebatt-624-enclui-browser-leg.ts. Modes are a CSV: Sprint 4 implements `equipment`; Sprint 5 adds
 * `cabinet` (scripts/lib/ebatt-632-enclclearui-cabinet-browser-leg.ts, loaded by a dynamic import at call time so its
 * static import of this file forms no evaluation-order cycle; each mode gets a fresh page, so a fresh anon id). An
 * unknown mode is a FAIL, never a silent pass.
 *
 * `equipment`, in Chromium at 1280 × 800 on /design-studio?sceneTargets=1: "Equipment rack" → tick
 * equipment-batteries-in-cabinet → "Separate enclosed cabinets" with the auto-selected Library row → the fit line reads
 * `fit F, chosen C` → Generate twice:
 *   "before": page.route on the spatial POST continues with the request JSON minus `batteryUnits` (for this mode the
 *             pre-change body byte for byte); unrouted afterwards. "after": unmodified.
 * FAIL checks per run: exactly one spatial POST, answered 200 (counted after the settle); "after" sends batteryUnits
 * { kind: "enclosed" }, "before" sends none (and its response carries no scores.wallAdjacency, so the rewrite reached
 * the server; if not, plan FB4-5: route.fetch + route.fulfill); the plan-unit-tag badges read BC-1..BC-C. A1, from
 * the spatial response's bestCandidate ?? candidates[0], positions index ≥ 1 (the enclosures; rear = y unturned, x
 * turned, isTurned on the cabinet slot): "after" — the minimum rear is 0.1 ± 0.001 (row 0, ≥ 1 unit) and no
 * violation on index ≥ 1 is maintenance_access / aisle_width; "before" — at least one rear is ≥ 0.9 (open-rack rule).
 * Writes equipment-before.png and equipment-after.png ("Plan View (Orthographic)"), each non-empty. The VISUAL-SHADOW
 * judgement (enclosures back-to-wall, front working space clear) is the Tester's, not an automated check.
 *
 * SKIPs only on the RA-614B1 conditions (the Equipment rack segment never renders; the equipment POST is 403'd by the
 * plain `npm run preview` Host/Origin simulation), and only for a localhost BASE_URL (amendment A3): against any other
 * host those are FAILs. Needs no session. node:fs is fine here: a Node script, not a Worker surface.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SCENE_TARGET_PARAM } from "../../src/lib/3d/scene-target";
import { isTurned } from "../../src/lib/spatial/wall-mount-layout";
import { equipmentSlotM } from "../../src/lib/3d/equipment-scene-bridge";
import { EQUIPMENT_RACK_PROFILES } from "../../src/lib/calculations/shared/equipment-rack-profiles";
import { INITIAL_EQUIPMENT_FORM } from "../../src/app/room-layout-3d/equipment-mode";
import type { LayoutCandidate, LayoutOptimizationResult } from "../../src/lib/spatial/types";
import { chooseStudioMode, studioModeControl } from "../../e2e/fixtures/studio-mode";

export type Check = [label: string, ok: boolean, detail?: string];
export type BrowserLegResult = { skip: string } | { checks: Check[] };

export const VIEW = { width: 1280, height: 800 };
const EQUIPMENT_PATH = "/api/v1/equipment-racks/optimize";
export const SPATIAL_PATH = "/api/v1/spatial/optimize";
const SEPARATE_LABEL = "Separate enclosed cabinets"; // BATTERY_ENCLOSURE_OPTION_LABELS.separate
const FIT_LINE = /^fit \d+, chosen (\d+)$/;
export const SEGMENT_TIMEOUT_MS = 15_000;
const FIT_TIMEOUT_MS = 20_000;
export const CATALOGUE_TIMEOUT_MS = 20_000;
export const POST_TIMEOUT_MS = 45_000;
export const BUTTON_TIMEOUT_MS = 10_000;
const FIRST_PAINT_MS = 1_500; // the ADR-035 capture-leg settle (tests/snapshots/dsc-golden-capture.spec.ts)
const SETTLE_POLL_MS = 750;
const SETTLE_BUDGET_MS = 40_000;
export const PLAN_TITLE = "Plan View (Orthographic)";
export const CAPTURE_DIR = process.env.CAPTURE_DIR ?? "test-results/ebatt-632-captures";
export const REAR_GAP_M = 0.1; // ENCLOSED_REAR_GAP_M
export const OPEN_RACK_MIN_REAR_M = 0.9; // amendment A1: the open-rack rule keeps ≥ 0.9 m behind a unit
export const TOL_M = 0.001;
export const OPEN_RACK = ["maintenance_access", "aisle_width"];
/** The studio's default equipment profile: the cabinet whose slot isTurned is measured against. */
const SLOT_WIDTH_M = equipmentSlotM(EQUIPMENT_RACK_PROFILES.find((p) => p.id === INITIAL_EQUIPMENT_FORM.profileId)!).widthM;

export type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
export type Locator = ReturnType<Page["locator"]>;
type Run = "before" | "after";

/** ENCLCLEARUI_BROWSER as a mode list: "equipment" or "equipment,cabinet"; unset or blank ⇒ []. */
export function parseModes(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((m) => m.trim()).filter((m) => m.length > 0);
}

export const isPost = (method: string, url: string, path: string): boolean => method === "POST" && new URL(url).pathname === path;
export const isLocal = (baseUrl: string): boolean => ["localhost", "127.0.0.1"].includes(new URL(baseUrl).hostname);

/** Chromium via a dynamic import (the ebatt-549-save-feedback-browser-legs.ts:288-290 pattern). */
export async function enclclearuiBrowserLeg(baseUrl: string, modes: string[]): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return { checks: [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const checks: Check[] = [];
    for (const mode of modes) {
      const page = (): ReturnType<typeof browser.newPage> => browser.newPage({ viewport: VIEW, deviceScaleFactor: 1, baseURL: baseUrl });
      const result = mode === "equipment" ? await equipmentMode(await page(), baseUrl)
        : mode === "cabinet" ? await (await import("./ebatt-632-enclclearui-cabinet-browser-leg")).cabinetMode(await page(), baseUrl)
          : null;
      if (result === null) { checks.push([`mode "${mode}" is implemented`, false, "the modes are equipment and cabinet"]); continue; }
      if ("skip" in result) return result;
      checks.push(...result.checks);
    }
    return { checks };
  } finally {
    await browser.close();
  }
}

/** A SKIP on a localhost preview; the same condition is a FAIL on any other host (A3). */
export const skipOrFail = (mode: string, baseUrl: string, why: string): BrowserLegResult =>
  (isLocal(baseUrl) ? { skip: why } : { checks: [[`${mode}: ${why}`, false, `not skippable on ${baseUrl} (A3)`]] });

async function equipmentMode(page: Page, baseUrl: string): Promise<BrowserLegResult> {
  let posts = 0;
  const sent: unknown[] = [];
  page.on("request", (r) => { if (isPost(r.method(), r.url(), SPATIAL_PATH)) posts++; });
  await page.goto(`/design-studio?${SCENE_TARGET_PARAM}=1`);
  const designTab = page.getByRole("button", { name: "Design", exact: true }); // exact (EBATT-358): not "Design Room"
  if (await designTab.isVisible()) await designTab.click();
  const shown = await studioModeControl(page, "equipment").waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS }).then(() => true, () => false);
  if (!shown) return skipOrFail("equipment", baseUrl, "the Equipment rack segment never rendered (preview D1 without the 0080 rows?)");
  await chooseStudioMode(page, "equipment");
  await page.getByTestId("equipment-batteries-in-cabinet").check();
  await page.getByTestId("equipment-battery-enclosure").selectOption({ label: SEPARATE_LABEL });
  const settled = await page.waitForFunction((src) => new RegExp(src).test(
    document.querySelector('[data-testid="equipment-enclosure-fit"]')?.textContent?.trim() ?? ""), FIT_LINE.source,
  { timeout: FIT_TIMEOUT_MS }).then(() => true, () => false);
  const fitText = ((await page.getByTestId("equipment-enclosure-fit").textContent().catch(() => null)) ?? "no fit line").trim();
  if (!settled) return { checks: [["equipment: the fit line reads `fit F, chosen C`", false, `got ${JSON.stringify(fitText)}`]] };
  const tags = Array.from({ length: Number(FIT_LINE.exec(fitText)?.[1] ?? 0) }, (_, k) => `BC-${k + 1}`);

  await page.route((u) => u.pathname === SPATIAL_PATH, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
    delete body.batteryUnits;
    sent.push(body);
    return route.continue({ postData: JSON.stringify(body) });
  });
  const before = await generateOnce(page, () => { posts = 0; });
  if ("skip" in before) return skipOrFail("equipment", baseUrl, before.skip);
  const beforeChecks = await runChecks(page, "before", before, posts, sent.at(-1) ?? null, tags);
  await page.unrouteAll({ behavior: "wait" });
  const after = await generateOnce(page, () => { posts = 0; });
  if ("skip" in after) return skipOrFail("equipment", baseUrl, after.skip);
  const afterChecks = await runChecks(page, "after", after, posts, JSON.parse(after.requestBody ?? "null"), tags);
  return { checks: [["equipment: the fit line reads `fit F, chosen C`", true, fitText], ...beforeChecks, ...afterChecks] };
}

interface Generated { status: number | null; best: LayoutCandidate | null; requestBody: string | null }

/** One Generate Layout click: the equipment POST must be 2xx; returns the spatial status, best candidate and body. */
async function generateOnce(page: Page, reset: () => void): Promise<Generated | { skip: string }> {
  const generate = page.getByRole("button", { name: "Generate Layout" });
  await generate.waitFor({ state: "visible", timeout: CATALOGUE_TIMEOUT_MS });
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some((b) => b.textContent?.trim() === "Generate Layout" && !(b as HTMLButtonElement).disabled), undefined, { timeout: CATALOGUE_TIMEOUT_MS });
  reset();
  const eq = page.waitForResponse((r) => isPost(r.request().method(), r.url(), EQUIPMENT_PATH), { timeout: POST_TIMEOUT_MS });
  const sp = page.waitForResponse((r) => isPost(r.request().method(), r.url(), SPATIAL_PATH), { timeout: POST_TIMEOUT_MS });
  await generate.click({ timeout: CATALOGUE_TIMEOUT_MS });
  const eqStatus = await eq.then((r) => r.status(), () => null);
  if (eqStatus === 403) return { skip: "equipment POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local" };
  const res = await sp.catch(() => null);
  if (!res) return { status: null, best: null, requestBody: null };
  const json = (await res.json().catch(() => null)) as { result?: LayoutOptimizationResult } | null;
  const best = json?.result?.bestCandidate ?? json?.result?.candidates[0] ?? null;
  return { status: res.status(), best, requestBody: res.request().postData() };
}

/** The enclosures' rear coordinates (positions index ≥ 1) in the optimizer's corner frame. */
const rearsOf = (c: LayoutCandidate): number[] => {
  const turned = isTurned(c, SLOT_WIDTH_M);
  return c.positions.slice(1).map((p) => (turned ? p.x : p.y));
};

/** One run's FAIL checks (A1 included), its Plan tag checks and its capture. */
async function runChecks(page: Page, run: Run, g: Generated, posts: number, body: unknown, tags: string[]): Promise<Check[]> {
  const units = (body as { batteryUnits?: unknown } | null)?.batteryUnits;
  const canvas = page.locator("canvas").first();
  const plan = page.locator(`button[title="${PLAN_TITLE}"]`);
  await plan.click({ timeout: BUTTON_TIMEOUT_MS });
  const stable = await settle(page, canvas);
  const tagChecks = await planTagChecks(page, run, tags);
  await mkdir(CAPTURE_DIR, { recursive: true });
  const png = join(CAPTURE_DIR, `equipment-${run}.png`);
  await writeFile(png, await canvas.screenshot());
  const bytes = await stat(png).then((s) => s.size, () => 0);
  const best = g.best;
  const rears = best ? rearsOf(best) : [];
  const min = rears.length > 0 ? Math.min(...rears) : NaN;
  const open = best ? best.violations.filter((v) => v.placementIndex >= 1 && OPEN_RACK.includes(v.type)) : [];
  const a1: Check[] = run === "after" ? [
    ["equipment after (A1): row 0 exists with its rear at 0.1 ± 0.001 m", rears.length > 0 && Math.abs(min - REAR_GAP_M) <= TOL_M,
      `rears ${JSON.stringify(rears)}`],
    ["equipment after (A1): no maintenance_access / aisle_width on index ≥ 1", best !== null && open.length === 0,
      open.map((v) => `${v.type}@${v.placementIndex}`).join(" ")],
  ] : [
    [`equipment before (A1): some enclosure rear ≥ ${OPEN_RACK_MIN_REAR_M} m (open-rack rule)`,
      rears.some((r) => r >= OPEN_RACK_MIN_REAR_M), `rears ${JSON.stringify(rears)}`],
    ["equipment before: the response is undeclared (no scores.wallAdjacency; the rewrite reached the server)",
      best !== null && best.scores.wallAdjacency === undefined, JSON.stringify(best?.scores)],
  ];
  return [
    [`equipment ${run}: spatial POST 200`, g.status === 200, `got ${g.status}`],
    [`equipment ${run}: exactly one spatial POST`, posts === 1, `got ${posts}`],
    run === "after" ? ["equipment after: the request's batteryUnits is { kind: \"enclosed\" }",
      JSON.stringify(units) === JSON.stringify({ kind: "enclosed" }), JSON.stringify(units)]
      : ["equipment before: the sent request has no batteryUnits", body !== null && units === undefined, JSON.stringify(body)],
    ...tagChecks, ...a1,
    [`${png} written, non-empty`, bytes > 0, `${bytes} bytes, settled ${stable}`],
  ];
}

/** #1587: the Plan unit tags read BC-1..BC-C in unit order. */
async function planTagChecks(page: Page, run: Run, expected: string[]): Promise<Check[]> {
  const texts = (await page.getByTestId("plan-unit-tag").allTextContents()).map((t) => t.trim());
  return [[`equipment ${run}: plan-unit-tag texts are ${JSON.stringify(expected)}`,
    expected.length > 0 && JSON.stringify(texts) === JSON.stringify(expected), JSON.stringify(texts)]];
}

/** Polls canvas screenshots until two consecutive frames are byte-identical or the budget runs out. */
export async function settle(page: Page, canvas: Locator): Promise<boolean> {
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
