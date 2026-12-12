/**
 * EBATT-549 §8.A browser legs (RA-549B1–B6, SAVEFB_BROWSER=1) for
 * scripts/verify-ebatt-549-save-feedback-runtime.ts. Split out only to keep that probe under the
 * file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-548-battery-search-legs.ts).
 *
 * SEED. Project A gets the #1141 sample requirements (108 V VRLA) and a 320 Ah IEEE 485 result,
 * so /battery-search hydrates a form that ranks the EBATT-548 catalogue rows (seeded by that
 * probe's own `seedCatalogueLeg`), plus the e2e/design-studio/05-studio room, H₂ venting result,
 * vent ports and placements and the EBATT-541 J5 `studioSelection`, so the studio can generate
 * and the safety panel can run. A seed step that fails prints FAIL for every B-leg, naming it.
 *
 * FAILURE INJECTION. `page.route` fulfils PATCH /api/v1/projects/<A> with 500 and
 * `{"success":false,…}`; every other method continues to the Worker. Forced writes never reach D1.
 *
 * ORDER MATTERS. The legs share one page and one project: B2 stores the selected battery the
 * studio's Generate (B5) sizes from, and B6 runs on the layout B5 generated.
 */
import { seedCatalogueLeg, SEARCHED_MIN_AH } from "./ebatt-548-battery-search-legs";
import { SAMPLE_SPEC_REQUIREMENTS } from "../seed-zero-reentry-e2e";
import {
  buildStudioSelection,
  type StudioSelectionSource,
} from "../../src/app/room-layout-3d/studio-selection";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type Page = import("@playwright/test").Page;
type Locator = import("@playwright/test").Locator;
type Outcome = [boolean, string];

export type ProbeCall = (
  leg: string, method: string, path: string, body?: unknown,
) => Promise<{ status: number; json: Json | null; text: string }>;

export interface BrowserCtx {
  baseUrl: string;
  cookieName: string;
  session: string;
  /** Project A from RA-549a; empty when that leg failed. */
  projectId: string;
  projectName: string;
  call: ProbeCall;
  leg: (id: string, fn: () => Promise<Outcome>) => Promise<void>;
  check: (id: string, ok: boolean, detail: string) => void;
}

export const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-549B1", "first load of all five modules: no visible 'Saved…✓'; calculator chips are buttons; no shortlist/studio chip"],
  ["RA-549B2", "Use in this project → PATCH 2xx → the card shows '✓ Saved as this project's battery'; GET stores that battery"],
  ["RA-549B3", "PATCH forced 500: Use in this project on another card → no ✓, 'was not saved' banner; GET keeps B2's battery"],
  ["RA-549B4", "+ Add to shortlist → chip 'Saving…' then 'Saved to A ✓' after PATCH 2xx; GET lists the id"],
  ["RA-549B5", "studio Generate → PATCH 2xx → 'Saved to A ✓'; forced 500 → studio-save-failed alert and no chip"],
  ["RA-549B6", "safety Save forced 500 → 'Not saved to the project' alert, no status; unforced → '✓ H₂ zone analysis saved to project'"],
];

const MODULES = [
  "/tools/ieee-485-battery-sizing", "/tools/hydrogen-venting-calculator", "/tools/dc-system-configurator",
  "/battery-search", "/design-studio",
];
const CALCULATOR_CHIPS = ["ieee485-save-chip", "h2-save-chip", "dcsc-save-chip"];
const AUTOSAVE_CHIPS = ["shortlist-save-chip", "studio-save-chip"];
const SAVED_CLAIM = /Saved[^\n]*✓/;
const BATTERY_SAVED = "✓ Saved as this project's battery";
const SEARCH_PATH_PREFIX = "/api/v1/batteries/search";
const SOURCE = "spec:ra-549-fixture";
const LOAD_TIMEOUT_MS = 20_000;
const SAVE_TIMEOUT_MS = 30_000;
/** The shortlist debounce is 500 ms, so "Saving…" is on screen for at least that long. */
const SAVING_WINDOW_MS = 2_000;
const SETTLE_MS = 1_000;
const HTTP_FORCED = 500;

/** #1141 J5: cab-telecom-xl with the Data Centre preset (as scripts/verify-ebatt-541-…). */
const J5_SOURCE: StudioSelectionSource = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
};
const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
/** The e2e/design-studio/05-studio.e2e.ts room, venting result, ports and placements. */
const STUDIO_SEED = {
  ieee485Result: { requiredCellCapacity: SEARCHED_MIN_AH },
  roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
  h2VentResult: { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2 },
  ventPorts: [
    { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
    { id: "port-2", wall: "north", offset: 4.5, type: "outlet", heightM: 2.7 },
  ],
  cabinetPlacements: [
    { x: 1.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  ],
  studioSelection: buildStudioSelection(J5_SOURCE, J5_CLEARANCES),
};

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const isProject = (url: string, a: string): boolean => new URL(url).pathname === projPath(a);

/** Seeds catalogue + project A. Returns "" when every step passed, else the failed step. */
async function seed(ctx: BrowserCtx): Promise<string> {
  const [catalogued, detail] = seedCatalogueLeg();
  if (!catalogued) return `seed: EBATT-548 catalogue rows — ${detail}`;
  const a = ctx.projectId;
  const reqs = await ctx.call("seed", "POST", `${projPath(a)}/requirements`, { values: SAMPLE_SPEC_REQUIREMENTS, source: SOURCE });
  if (reqs.status !== 200) return `seed: POST requirements got ${reqs.status} — ${reqs.text}`;
  const patch = await ctx.call("seed", "PATCH", projPath(a), STUDIO_SEED);
  return patch.status === 200 ? "" : `seed: PATCH IEEE/studio fixture got ${patch.status} — ${patch.text}`;
}

async function getProject(ctx: BrowserCtx, label: string): Promise<Json | null> {
  const res = await ctx.call(label, "GET", projPath(ctx.projectId));
  return res.status === 200 ? ((res.json?.result?.project as Json | undefined) ?? null) : null;
}

/** Fulfils A's PATCHes with 500 while `on`; every other method continues to the Worker. */
async function forcePatch500(page: Page, a: string, on: boolean): Promise<void> {
  const pattern = `**${projPath(a)}`;
  if (!on) return page.unroute(pattern);
  await page.route(pattern, (r) => (r.request().method() === "PATCH"
    ? r.fulfill({ status: HTTP_FORCED, contentType: "application/json", body: JSON.stringify({ success: false, detail: "forced by RA-549" }) })
    : r.continue()));
}

/** Opens `path?projectId=A`, waits for the project GET to answer 2xx and the page to settle. */
async function openWithProject(page: Page, path: string, a: string): Promise<void> {
  const loaded = page.waitForResponse(
    (r) => isProject(r.url(), a) && r.request().method() === "GET" && r.ok(), { timeout: LOAD_TIMEOUT_MS });
  await page.goto(`${path}?projectId=${encodeURIComponent(a)}`);
  await loaded;
  // Idle is best effort (a page may keep a poll open); the fixed settle bounds either way.
  const idle = await page.waitForLoadState("networkidle", { timeout: LOAD_TIMEOUT_MS }).then(() => true, () => false);
  if (!idle) console.log(`  note: ${path} did not reach network idle within ${LOAD_TIMEOUT_MS / 1000} s`);
  await page.waitForTimeout(SETTLE_MS);
}

async function visibleCount(loc: Locator): Promise<number> {
  let n = 0;
  for (const el of await loc.all()) if (await el.isVisible()) n += 1;
  return n;
}

/** RA-549B1: no module claims a save on first load. */
async function firstLoadLeg(page: Page, a: string): Promise<Outcome> {
  const problems: string[] = [];
  for (const path of MODULES) {
    await openWithProject(page, path, a);
    const claims = await visibleCount(page.getByText(SAVED_CLAIM));
    if (claims) problems.push(`${path}: ${claims} visible 'Saved…✓'`);
    for (const id of CALCULATOR_CHIPS) {
      const chip = page.getByTestId(id);
      if (!(await chip.count())) continue;
      const tag = await chip.first().evaluate((el) => el.tagName);
      if (tag !== "BUTTON") problems.push(`${path}: ${id} is <${tag}>`);
    }
    for (const id of AUTOSAVE_CHIPS) {
      if (await page.getByTestId(id).count()) problems.push(`${path}: ${id} present`);
    }
  }
  return [problems.length === 0, problems.join("; ")];
}

const cards = (page: Page): Locator => page.locator("div.rounded-lg.border.p-3:has([data-testid='bank-capacity'])");
const selectButton = (card: Locator): Locator => card.getByRole("button", { name: "Use in this project" });

/** Searches with the hydrated form; returns the card battery ids in DOM order. */
async function searchCards(page: Page): Promise<string[]> {
  const resp = page.waitForResponse(
    (r) => new URL(r.url()).pathname.startsWith(SEARCH_PATH_PREFIX) && r.request().method() === "POST",
    { timeout: LOAD_TIMEOUT_MS });
  await page.getByRole("button", { name: /Search Batteries/i }).click();
  const json = (await (await resp).json()) as Json;
  await cards(page).first().waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  const r = json?.result ?? {};
  const list: Json[] = [...(r.recommendation ? [r.recommendation] : []), ...((r.alternatives as Json[] | undefined) ?? [])];
  return list.map((c) => String(c?.battery?.id));
}

/** RA-549B2: a stored selection is confirmed on its card. */
async function selectLeg(ctx: BrowserCtx, page: Page, ids: string[]): Promise<Outcome> {
  if (!ids.length) return [false, "no search cards on /battery-search (seed prerequisite)"];
  const patched = page.waitForResponse(
    (r) => isProject(r.url(), ctx.projectId) && r.request().method() === "PATCH", { timeout: SAVE_TIMEOUT_MS });
  await selectButton(cards(page).first()).click();
  const res = await patched;
  if (!res.ok()) return [false, `selection PATCH answered ${res.status()}`];
  await cards(page).first().getByRole("status").filter({ hasText: BATTERY_SAVED })
    .waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  const stored = (await getProject(ctx, "RA-549B2"))?.selectedBattery?.batteryId;
  return [stored === ids[0], `GET selectedBattery.batteryId ${JSON.stringify(stored)}, card id ${ids[0]}`];
}

/** RA-549B3: a failed selection is reported, never confirmed. */
async function failedSelectLeg(ctx: BrowserCtx, page: Page, ids: string[]): Promise<Outcome> {
  if (ids.length < 2) return [false, `needs two search cards, got ${ids.length} (seed prerequisite)`];
  const second = cards(page).nth(1);
  await forcePatch500(page, ctx.projectId, true);
  try {
    await selectButton(second).click();
    await page.getByText("was not saved to the project").waitFor({ state: "visible", timeout: SAVE_TIMEOUT_MS });
  } finally {
    await forcePatch500(page, ctx.projectId, false);
  }
  const confirmed = await second.getByText(BATTERY_SAVED).count();
  if (confirmed) return [false, "the second card shows the saved confirmation after a 500"];
  const stored = (await getProject(ctx, "RA-549B3"))?.selectedBattery?.batteryId;
  return [stored === ids[0], `GET selectedBattery.batteryId ${JSON.stringify(stored)}, expected B2's ${ids[0]}`];
}

/** RA-549B4: the shortlist chip shows "Saving…", then "Saved to A ✓" once the PATCH lands. */
async function shortlistLeg(ctx: BrowserCtx, page: Page, ids: string[]): Promise<Outcome> {
  if (!ids.length) return [false, "no search cards on /battery-search (seed prerequisite)"];
  const chip = page.getByTestId("shortlist-save-chip");
  const patched = page.waitForResponse(
    (r) => isProject(r.url(), ctx.projectId) && r.request().method() === "PATCH"
      && (r.request().postData() ?? "").includes("shortlistBatteryIds"), { timeout: SAVE_TIMEOUT_MS });
  await cards(page).first().getByRole("button", { name: /Add to shortlist/i }).click();
  await chip.filter({ hasText: "Saving…" }).waitFor({ state: "visible", timeout: SAVING_WINDOW_MS });
  const res = await patched;
  if (!res.ok()) return [false, `shortlist PATCH answered ${res.status()}`];
  await chip.filter({ hasText: `Saved to ${ctx.projectName} ✓` }).waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  const list: unknown = (await getProject(ctx, "RA-549B4"))?.shortlistBatteryIds;
  return [Array.isArray(list) && list.includes(ids[0]), `GET shortlistBatteryIds ${JSON.stringify(list)}, card id ${ids[0]}`];
}

/** RA-549B5: the studio chip follows the layout save's outcome. */
async function studioLeg(ctx: BrowserCtx, page: Page): Promise<Outcome> {
  const a = ctx.projectId;
  await openWithProject(page, "/design-studio", a);
  const generate = page.getByRole("button", { name: "Generate Layout" });
  if (!(await generate.isEnabled())) return [false, "Generate Layout disabled (seed prerequisite: studioSelection / B2 battery)"];
  const layoutPatch = (): Promise<import("@playwright/test").Response> => page.waitForResponse(
    (r) => isProject(r.url(), a) && r.request().method() === "PATCH"
      && (r.request().postData() ?? "").includes("cabinetPlacements"), { timeout: SAVE_TIMEOUT_MS });
  const saved = layoutPatch();
  await generate.click();
  const res = await saved;
  if (!res.ok()) return [false, `layout PATCH answered ${res.status()}`];
  const chip = page.getByTestId("studio-save-chip");
  await chip.filter({ hasText: `Saved to ${ctx.projectName} ✓` }).waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  await forcePatch500(page, a, true);
  try {
    const failed = layoutPatch();
    await generate.click();
    await failed;
    await page.getByTestId("studio-save-failed").waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  } finally {
    await forcePatch500(page, a, false);
  }
  const chips = await chip.count();
  return [chips === 0, `studio-save-chip still rendered (${chips}) after a forced 500`];
}

/** RA-549B6: the safety panel says "saved" only for a save that landed, and names it. */
async function safetyLeg(ctx: BrowserCtx, page: Page): Promise<Outcome> {
  await page.getByRole("button", { name: "Safety", exact: true }).click();
  const run = page.getByRole("button", { name: /run h₂ zone analysis/i });
  await run.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  if (!(await run.isEnabled())) return [false, "Run H₂ zone analysis disabled (seed prerequisite: ventPorts / B5 layout)"];
  await run.click();
  const save = page.getByRole("button", { name: /save to project/i });
  const deadline = Date.now() + SAVE_TIMEOUT_MS;
  while (Date.now() < deadline && !(await save.isEnabled())) await page.waitForTimeout(SETTLE_MS / 4);
  if (!(await save.isEnabled())) return [false, "Save to project never enabled (the H₂ run gave no result)"];
  const savedStatus = page.getByRole("status").filter({ hasText: /saved to project/i });
  await forcePatch500(page, ctx.projectId, true);
  try {
    await save.click();
    await page.getByRole("alert").filter({ hasText: "Not saved to the project" })
      .waitFor({ state: "visible", timeout: SAVE_TIMEOUT_MS });
  } finally {
    await forcePatch500(page, ctx.projectId, false);
  }
  if (await savedStatus.count()) return [false, "a 'saved to project' status shows after a forced 500"];
  await save.click();
  await page.getByRole("status").filter({ hasText: "✓ H₂ zone analysis saved to project" })
    .waitFor({ state: "visible", timeout: SAVE_TIMEOUT_MS });
  const h2 = (await getProject(ctx, "RA-549B6"))?.h2ZoneResult;
  return [h2 != null, `GET h2ZoneResult ${JSON.stringify(h2)?.slice(0, 120)}`];
}

/** RA-549B1–B6. Each fails on its prerequisite when project A or the seed is missing. */
export async function browserLegs(ctx: BrowserCtx): Promise<void> {
  const failAll = (detail: string): void => { for (const [id] of BROWSER_LEGS) ctx.check(id, false, detail); };
  if (!ctx.projectId) return failAll("prerequisite RA-549a failed");
  const seeded = await seed(ctx);
  if (seeded) return failAll(seeded);
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error) {
    return failAll(`Chromium unavailable: @playwright/test did not load — ${String(error)}`);
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
    .catch((error: unknown) => {
      failAll(`Chromium unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
  if (!browser) return;
  try {
    const context = await browser.newContext({ baseURL: ctx.baseUrl });
    await context.addCookies([{ name: ctx.cookieName, value: ctx.session, url: ctx.baseUrl }]);
    const page = await context.newPage();
    const a = ctx.projectId;
    await ctx.leg("RA-549B1", () => firstLoadLeg(page, a));
    await openWithProject(page, "/battery-search", a);
    const ids = await searchCards(page).catch((error: unknown) => {
      console.log(`  note: search did not render cards — ${error instanceof Error ? error.message : String(error)}`);
      return [] as string[];
    });
    await ctx.leg("RA-549B2", () => selectLeg(ctx, page, ids));
    await ctx.leg("RA-549B3", () => failedSelectLeg(ctx, page, ids));
    await ctx.leg("RA-549B4", () => shortlistLeg(ctx, page, ids));
    await ctx.leg("RA-549B5", () => studioLeg(ctx, page));
    await ctx.leg("RA-549B6", () => safetyLeg(ctx, page));
  } finally {
    await browser.close();
  }
}
