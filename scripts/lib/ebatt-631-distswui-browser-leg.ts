/**
 * EBATT-631 (DISTSWUI) §8.A RA-631B1 / ADR-035 VISUAL-SHADOW capture (Tester-run, DISTSWUI_BROWSER=1; split out of
 * verify-ebatt-631-distswui.ts, which derives the inputs). Chromium, 1280 × 800, /design-studio?projectId=<id>, the
 * §8.A steps: 1 rail, 2 hand build, 3 preview ids, 4 Generate + layout PATCH, 5 BOM, 6 drawings body (answered 503,
 * so nothing is registered), 7 Save topology, 8 PNGs, 9 reload; 11 is `writes` (every non-GET /api/v1/projects/**
 * request seen, with its status); 10 is the probe's GET. Without a session or projectId it runs the amendment A2
 * anonymous subset (steps 1-5, 8) and no project write may occur. SKIP only on a localhost/127.0.0.1 BASE_URL, when
 * @playwright/test does not load or a spatial POST is 403'd by plain `npm run preview`; elsewhere those FAIL. The
 * cookie value is never printed. node:fs is fine: a Node script, not a Worker surface (guard:worker scans src/).
 */
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { chooseStudioMode } from "../../e2e/fixtures/studio-mode";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { DEVICE_FIELD_LABELS } from "../../src/lib/distribution/topology-edit";
import { RATINGS_AS_ENTERED_NOTE, topologyDevices } from "../../src/lib/distribution/topology-bom";
import { SLD_TEST_ID } from "../../src/lib/distribution/sld-preview-model";
import { TOPOLOGY_SAVE_TEXT } from "../../src/app/room-layout-3d/studio-selection-distribution";
import type { DistributionDevice, DistributionTopology } from "../../src/lib/distribution/topology-schema";

type Check = [label: string, ok: boolean, detail?: string];
export type BrowserLegResult = { skip: string } | { checks: Check[]; writes: string[] };

export interface DistswuiBrowserInput {
  baseUrl: string;              // a localhost preview, or https://ebatt.ai with neither session nor projectId (A2)
  session?: string;             // the E2E_SESSION_COOKIE value; set as SESSION_CONFIG.COOKIE_NAME, never printed
  projectId?: string;           // created and archived by the probe (F2 (a)); absent → the anonymous subset
  built: DistributionTopology;  // TWO_STRING_TWO_BUS with every componentId removed: hand entry only
  bomDescriptions: string[];    // distributionBomLines(built).map((l) => l.description), in order
  captureDir: string;           // CAPTURE_DIR, default docs/test-reports/EBATT-631-captures
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;
type Step = (page: Page, input: DistswuiBrowserInput) => Promise<Check[] | { skip: string }>;
type Slot = { slot: string; device: DistributionDevice; optional: boolean };

const VIEW = { width: 1280, height: 800 };
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const PROJECTS_PATH = "/api/v1/projects";
const ROW_TOLERANCE_PX = 0.5;
const UI_TIMEOUT_MS = 20_000;
const POST_TIMEOUT_MS = 45_000;
const POLL_MS = 250;
const HTTP_FORBIDDEN = 403;
const HTTP_UNAVAILABLE = 503;
const KA_FIGURE = /(\d+(?:\.\d+)?)\s*kA/g;
const RAIL_LABELS = ["Design", "Safety", "Distribution"];
const FIELD_KEYS = Object.keys(DEVICE_FIELD_LABELS) as (keyof typeof DEVICE_FIELD_LABELS)[];
/** Copied from scripts/lib/ebatt-628-unified-browser-leg.ts:49. */
const PREVIEW_403_SKIP = "POST 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46); use npm run preview:local";

const isLocal = (baseUrl: string): boolean => ["localhost", "127.0.0.1"].includes(new URL(baseUrl).hostname);
const pathOf = (url: string): string => new URL(url).pathname;
const projectPath = (id: string): string => `${PROJECTS_PATH}/${encodeURIComponent(id)}`;
const tab = (page: Page, name: string): ReturnType<Page["getByRole"]> => page.getByRole("button", { name, exact: true });
const same = (label: string, actual: unknown, expected: unknown): Check =>
  [label, isDeepStrictEqual(actual, expected), isDeepStrictEqual(actual, expected) ? undefined : `got ${JSON.stringify(actual)}`];
/** A request's JSON body, or null when it has none or it is not JSON (only JSON writes are inspected). */
function jsonOf(q: { postDataJSON(): unknown }): Record<string, unknown> | null {
  try { return (q.postDataJSON() as Record<string, unknown> | null) ?? null; } catch { return null; }
}

/** Polls `ok` every POLL_MS until it holds or `ms` runs out (Playwright's auto-wait for a non-locator condition). */
async function until(page: Page, ok: () => Promise<boolean>, ms = POST_TIMEOUT_MS): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(POLL_MS)) {
    if (await ok().catch(() => false)) return true;
  }
  return false;
}

/** Chromium via a dynamic import (the ebatt-628-unified-browser-leg.ts:71-77 pattern). */
export async function distswuiBrowserLeg(input: DistswuiBrowserInput): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    const why = `@playwright/test did not load — ${String(error)}`;
    return isLocal(input.baseUrl) ? { skip: why } : { checks: [["Chromium available", false, why]], writes: [] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, baseURL: input.baseUrl });
    const domain = new URL(input.baseUrl).hostname;
    if (input.session) await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: input.session, domain, path: "/" }]);
    const page = await context.newPage();
    const writes: string[] = [];
    page.on("response", (r) => {
      const q = r.request();
      if (q.method() !== "GET" && pathOf(q.url()).startsWith(PROJECTS_PATH)) writes.push(`${q.method()} ${pathOf(q.url())} → ${r.status()}`);
    });
    const anonymous = !input.session || !input.projectId;
    await page.goto(anonymous ? "/design-studio" : `/design-studio?projectId=${encodeURIComponent(input.projectId ?? "")}`);
    const checks: Check[] = [[anonymous ? "anonymous subset (steps 1-5, 8)" : "signed-in run (steps 1-11)", true]];
    const first: Step[] = [railStep, buildStep, previewStep, generateStep, bomStep];
    for (const step of anonymous ? [...first, captureStep] : [...first, drawingsStep, saveStep, captureStep, reloadStep]) {
      const r = await step(page, input);
      if ("skip" in r) return isLocal(input.baseUrl) ? r : { checks: [...checks, [r.skip, false]], writes };
      checks.push(...r);
    }
    if (anonymous) checks.push(same("anonymous: no /api/v1/projects/** write observed", writes, []));
    return { checks, writes };
  } finally {
    await browser.close();
  }
}

/** Step 1: three buttons in the rail's parent, on one row and one text line. */
async function railStep(page: Page): Promise<Check[]> {
  const distribution = tab(page, "Distribution");
  await distribution.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  const buttons = distribution.locator("xpath=..").locator(":scope > button");
  const boxes = await Promise.all((await buttons.all()).map((b) => b.boundingBox()));
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= ROW_TOLERANCE_PX;
  const [ref] = boxes;
  const oneRow = boxes.length === RAIL_LABELS.length && !!ref && boxes.every((b) => !!b && near(b.y, ref.y) && near(b.height, ref.height));
  return [
    same("rail: Design, Safety, Distribution", (await buttons.allTextContents()).map((s) => s.trim()), RAIL_LABELS),
    ["rail: one row, one text line (equal y and height, ±0.5 px)", oneRow, JSON.stringify(boxes.map((b) => b && [b.y, b.height]))],
  ];
}

/** Each device slot of `t` in schema order: its test-id prefix, the device, and whether the slot starts empty. */
function deviceSlots(t: DistributionTopology): Slot[] {
  const strings = t.strings.flatMap((s) => (["isolator", "protection"] as const)
    .flatMap((k): Slot[] => { const d = s[k]; return d ? [{ slot: `dist-device-${s.id}-${k}`, device: d, optional: true }] : []; }));
  const links = [t.busTie, t.lvd, ...t.changeovers].flatMap((e): Slot[] => (e ? [{ slot: `dist-device-${e.id}-device`, device: e.device, optional: false }] : []));
  const feeders = t.feeders.flatMap((f): Slot[] => (f.device ? [{ slot: `dist-device-${f.id}-device`, device: f.device, optional: true }] : []));
  return [...strings, ...links, ...feeders];
}

/** §5 S5 key function: builds `t` from STARTER_TOPOLOGY by hand entry only (never a source select, so no
 *  componentId). A kind is picked before the fields (a kind change blanks them, J6), and each rating input is blurred
 *  after its fill because it is uncontrolled (plan Risk R2). */
async function build(page: Page, t: DistributionTopology): Promise<void> {
  const id = (s: string): ReturnType<Page["getByTestId"]> => page.getByTestId(s);
  await id("dist-tab-start").click();
  const adds: [string, number][] = [["bus", t.buses.length - 1], ["string", t.strings.length - 1],
    ["bustie", t.busTie ? 1 : 0], ["lvd", t.lvd ? 1 : 0], ["changeover", t.changeovers.length], ["feeder", t.feeders.length]];
  for (const [what, n] of adds) for (let i = 0; i < n; i++) await id(`dist-edit-add-${what}`).click();
  for (const s of t.strings) await id(`dist-edit-string-${s.id}-bus`).selectOption(s.bus);
  if (t.busTie) for (const k of [0, 1]) await id(`dist-edit-bustie-bus-${k}`).selectOption(t.busTie.buses[k]);
  if (t.lvd) await id("dist-edit-lvd-bus").selectOption(t.lvd.bus);
  for (const c of t.changeovers) for (const k of [0, 1]) await id(`dist-edit-changeover-${c.id}-bus-${k}`).selectOption(c.sources[k]);
  for (const f of t.feeders) {
    await id(`dist-edit-feeder-${f.id}-from`).selectOption(f.from);
    await id(`dist-edit-feeder-${f.id}-load`).fill(f.load);
  }
  for (const { slot, device, optional } of deviceSlots(t)) {
    if (optional) await id(`${slot}-add`).click();
    const kind = id(`${slot}-kind`);
    if (await kind.count()) await kind.selectOption(device.kind);
    for (const key of FIELD_KEYS) {
      const v = device[key];
      if (v === undefined) continue;
      await id(`${slot}-field-${key}`).fill(String(v));
      if (typeof v === "number") await id(`${slot}-field-${key}`).blur();
    }
  }
}

/** Step 2. */
async function buildStep(page: Page, { built }: DistswuiBrowserInput): Promise<Check[]> {
  await tab(page, "Distribution").click();
  await build(page, built);
  return [["build: no dist-tab-stale banner", (await page.getByTestId("dist-tab-stale").count()) === 0],
    ["build: Save topology enabled", await page.getByTestId("dist-tab-save").isEnabled()]];
}

/** Step 3. */
async function previewStep(page: Page, { built }: DistswuiBrowserInput): Promise<Check[]> {
  await page.getByTestId(SLD_TEST_ID.svg).waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  const count = (prefix: string): Promise<number> => page.locator(`[data-testid^="${prefix}"]`).count();
  return [same("preview: bus ids", await count(SLD_TEST_ID.bus), built.buses.length),
    same("preview: string ids", await count(SLD_TEST_ID.string), built.strings.length),
    same("preview: device ids", await count(SLD_TEST_ID.device), topologyDevices(built).length)];
}

/** Step 4: cabinet Generate Layout (the RA-628B1 cabinet step); signed in, the layout PATCH carries the topology. */
async function generateStep(page: Page, { built, projectId }: DistswuiBrowserInput): Promise<Check[] | { skip: string }> {
  await tab(page, "Design").click();
  await chooseStudioMode(page, "cabinet");
  const spatial = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === SPATIAL_PATH,
    { timeout: POST_TIMEOUT_MS }).then((r) => r.status(), () => null);
  const layout = projectId === undefined ? null : page.waitForRequest((q) => q.method() === "PATCH"
    && pathOf(q.url()) === projectPath(projectId) && "studioSelection" in (jsonOf(q) ?? {}), { timeout: POST_TIMEOUT_MS })
    .then((q) => (jsonOf(q)?.studioSelection as { distribution?: unknown } | undefined)?.distribution, () => "no layout PATCH");
  await page.getByRole("button", { name: "Generate Layout" }).click({ timeout: UI_TIMEOUT_MS });
  const status = await spatial;
  if (status === HTTP_FORBIDDEN) return { skip: `generate: spatial ${PREVIEW_403_SKIP}` };
  const checks: Check[] = [["generate: spatial POST 200", status === 200, `got ${status}`]];
  if (layout) checks.push(same("generate: layout PATCH studioSelection.distribution deep-equals built", await layout, built));
  return checks;
}

/** The description cells of bom-outputs, in order. */
const shownLines = async (page: Page): Promise<string[]> =>
  (await page.getByTestId("bom-outputs").locator("tbody tr td:nth-child(3)").allTextContents()).map((s) => s.trim());
/** True once bom-outputs ends with `want`, after at least one scene line. */
const bomEndsWith = async (page: Page, want: string[]): Promise<boolean> => {
  const shown = await shownLines(page);
  return shown.length > want.length && isDeepStrictEqual(shown.slice(-want.length), want);
};

/** Step 5. BomPanel is lazy since S4 (A5), so the lines are polled for. */
async function bomStep(page: Page, { built, bomDescriptions }: DistswuiBrowserInput): Promise<Check[]> {
  const listed = await until(page, () => bomEndsWith(page, bomDescriptions));
  const note = (await page.getByTestId("bom-distribution-note").textContent().catch(() => null))?.trim();
  const entered = new Set(topologyDevices(built).flatMap(({ device: d }) => d.breaking_capacity_ka ?? []));
  const ka = [...(await page.getByTestId("bom-outputs").innerText()).matchAll(KA_FIGURE)].map((m) => Number(m[1]));
  return [["BOM: the device lines follow the scene's, in order", listed, listed ? undefined : JSON.stringify(await shownLines(page))],
    same("BOM: bom-distribution-note reads RATINGS_AS_ENTERED_NOTE", note, RATINGS_AS_ENTERED_NOTE),
    ["BOM: every kA figure is an entered breaking capacity", ka.length > 0 && ka.every((v) => entered.has(v)), JSON.stringify(ka)]];
}

/** Step 6: the prepare request is answered 503 here, so nothing reaches the server or the register. */
async function drawingsStep(page: Page, { built }: DistswuiBrowserInput): Promise<Check[]> {
  let body: Record<string, unknown> | null = null;
  await page.route("**/drawings/prepare", async (route) => {
    body = jsonOf(route.request()) ?? {};
    await route.fulfill({ status: HTTP_UNAVAILABLE, contentType: "application/json", body: '{"success":false}' });
  });
  await page.getByRole("button", { name: "Generate drawings" }).click({ timeout: UI_TIMEOUT_MS });
  const sent = await until(page, async () => body !== null, UI_TIMEOUT_MS);
  await page.unroute("**/drawings/prepare");
  const distribution = (body as Record<string, unknown> | null)?.distribution;
  return [sent ? same("drawings: the prepare body's distribution deep-equals built", distribution, built) : ["drawings: a prepare request was sent", false]];
}

/** Step 7. */
async function saveStep(page: Page, { projectId }: DistswuiBrowserInput): Promise<Check[]> {
  await tab(page, "Distribution").click();
  const patch = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === projectPath(projectId ?? ""),
    { timeout: POST_TIMEOUT_MS }).then((r) => r.status(), () => null);
  await page.getByTestId("dist-tab-save").click();
  const status = await patch;
  const saved = await until(page, async () => (await page.getByTestId("dist-tab-save-state").textContent()) === TOPOLOGY_SAVE_TEXT.saved);
  return [["save: PATCH 2xx", status !== null && status >= 200 && status < 300, `got ${status}`],
    ["save: dist-tab-save-state reads TOPOLOGY_SAVE_TEXT.saved", saved]];
}

/** Step 8: the two PNGs for the Tester's VISUAL-SHADOW judgement; they supplement the checks and replace none. */
async function captureStep(page: Page, { captureDir }: DistswuiBrowserInput): Promise<Check[]> {
  await mkdir(captureDir, { recursive: true });
  await tab(page, "Distribution").click();
  const checks: Check[] = [];
  for (const [testId, name] of [["dist-tab", "distswui-tab.png"], [SLD_TEST_ID.svg, "distswui-sld.png"]]) {
    const path = join(captureDir, name);
    await page.getByTestId(testId).screenshot({ path });
    const bytes = await stat(path).then((s) => s.size, () => 0);
    checks.push([`${path} written, non-empty`, bytes > 0, `${bytes} bytes`]);
  }
  return checks;
}

/** Step 9: the BOM is back before the tab opens (the EBATT-541 redraw), then the preview is unchanged. */
async function reloadStep(page: Page, { bomDescriptions }: DistswuiBrowserInput): Promise<Check[]> {
  const svg = page.getByTestId(SLD_TEST_ID.svg);
  const before = await svg.evaluate((n) => n.outerHTML);
  await page.reload();
  const listed = await until(page, () => bomEndsWith(page, bomDescriptions));
  await tab(page, "Distribution").click();
  await svg.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  const after = await svg.evaluate((n) => n.outerHTML);
  return [["reload: the BOM lists the device lines before the tab opens", listed],
    ["reload: the preview outerHTML is identical", after === before, after === before ? undefined : `${before.length} vs ${after.length} chars`]];
}
