/**
 * EBATT-550 §8.A browser legs (RA-550B1–B7, STATUS_BROWSER=1) for
 * scripts/verify-ebatt-550-client-stage-status-runtime.ts. Split out only to keep that probe under
 * the file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-549-save-feedback-browser-legs.ts).
 *
 * WHAT THE LEGS PROVE. The real page bundles send their real save bodies to workerd: B1–B6 each
 * need a PATCH to project Q that answers 2xx, and B7 checks that no body a page sent during
 * B1–B6 carries a `stageStatuses` key. B6 also proves the studio's stale banner still clears
 * with no client status: the re-sync layout write re-stamps the server's layout basis
 * (EBATT-545), and the banner hides on the server's answer.
 *
 * SEED. Project Q (created here, not the browser-free legs' P) gets the EBATT-548 catalogue rows
 * (`seedCatalogueLeg`), the #1141 sample requirements (source `spec:ra-550-fixture`, so the IEEE
 * 485 calculator hydrates three loads), and one PATCH with the e2e/design-studio/05-studio room,
 * H₂ venting result, the two ports, placements and the EBATT-541 J5 `studioSelection`. The seed
 * PATCH and B6's API PATCH are the probe's own and are sent outside the page, so they are not
 * recorded. A seed step that fails prints FAIL for every B-leg, naming it.
 *
 * ORDER MATTERS. The legs share one page and one project: B1's IEEE result and B3's battery are
 * what the studio's Generate (B4) sizes from, B5 runs on B4's layout, and B6 makes that layout
 * stale.
 *
 * SELECTORS were re-verified at build time against CosmicIEEE485SizingCalculator.tsx
 * ("Calculate Battery Capacity"), CosmicHydrogenVentingCalculator.tsx (`#h2-length`),
 * RoomLayout3DClient.tsx (the Design / Safety rail buttons, the stale banner and "Re-sync
 * topology") and the EBATT-549 B2/B5/B6 idioms.
 */
import { seedCatalogueLeg } from "./ebatt-548-battery-search-legs";
import { SAMPLE_SPEC_REQUIREMENTS } from "../seed-zero-reentry-e2e";
import { buildIEEE485Patch } from "../../src/lib/project-context/calculator-hydrate";
import type { VentilationPort } from "../../src/lib/h2-visualization/types";
import {
  buildStudioSelection,
  type StudioSelectionSource,
} from "../../src/app/room-layout-3d/studio-selection";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type Page = import("@playwright/test").Page;
type Response = import("@playwright/test").Response;
type Outcome = [boolean, string];

export type ProbeCall = (
  leg: string, method: string, path: string, body?: unknown,
) => Promise<{ status: number; json: Json | null; text: string }>;

export interface BrowserCtx {
  baseUrl: string;
  cookieName: string;
  session: string;
  call: ProbeCall;
  leg: (id: string, fn: () => Promise<Outcome>) => Promise<void>;
  check: (id: string, ok: boolean, detail: string) => void;
}

export const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-550B1", "IEEE 485 calculator: Calculate Battery Capacity → a PATCH holding ieee485Result answers 2xx"],
  ["RA-550B2", "H₂ venting calculator: #h2-length = 11 → a PATCH holding h2VentResult answers 2xx"],
  ["RA-550B3", "battery search: Search, then Use in this project → a PATCH holding selectedBattery answers 2xx"],
  ["RA-550B4", "design studio: Generate Layout → a PATCH holding cabinetPlacements answers 2xx"],
  ["RA-550B5", "studio Safety: Run H₂ zone analysis, Save to project → PATCH 2xx and '✓ H₂ zone analysis saved to project'"],
  ["RA-550B6", "API sizing change → stale banner on Design; Re-sync topology → layout PATCH 2xx, banner hidden ≤ 10 s, stage 9 not stale"],
  ["RA-550B7", "every PATCH body the pages sent during B1–B6 (≥ 6) has no stageStatuses key"],
];

/** #1141 J5: cab-telecom-xl with the Data Centre preset (as scripts/lib/ebatt-549-…:75-80). */
export const J5_SOURCE: StudioSelectionSource = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
};
export const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
/** The two ports of scripts/lib/ebatt-549-save-feedback-browser-legs.ts:86-89. */
export const RA550_PORTS: VentilationPort[] = [
  { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
  { id: "port-2", wall: "north", offset: 4.5, type: "outlet", heightM: 2.7 },
];
/** The e2e/design-studio/05-studio.e2e.ts room, venting result and placements. */
const STUDIO_SEED = {
  roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
  h2VentResult: { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2 },
  ventPorts: RA550_PORTS,
  cabinetPlacements: [
    { x: 1.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  ],
  studioSelection: buildStudioSelection(J5_SOURCE, J5_CLEARANCES),
};

const SOURCE = "spec:ra-550-fixture";
const BANNER = "Sizing or battery selection changed — re-sync topology.";
const SEARCH_PATH_PREFIX = "/api/v1/batteries/search";
const H2_LENGTH = "11";
const SIZING_BUMP_AH = 40;
const MIN_BODIES = 6;
const BODY_PREVIEW_CHARS = 200;
const LOAD_TIMEOUT_MS = 20_000;
const SAVE_TIMEOUT_MS = 30_000;
const BANNER_HIDE_MS = 10_000;
const SETTLE_MS = 1_000;
const POLL_MS = 250;

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const isProject = (url: string, q: string): boolean => new URL(url).pathname === projPath(q);
const hasKey = (body: unknown, key: string): boolean =>
  typeof body === "object" && body !== null && Object.prototype.hasOwnProperty.call(body, key);

/** Creates Q and seeds it. Returns [Q, ""] when every step passed, else ["", the failed step]. */
async function seed(ctx: BrowserCtx): Promise<[string, string]> {
  const created = await ctx.call("seed", "POST", "/api/v1/projects", { name: `RA-550 Q ${new Date().toISOString()}` });
  const q = created.json?.result?.project?.id;
  if (created.status !== 201 || typeof q !== "string") return ["", `seed: POST project got ${created.status} — ${created.text}`];
  const [catalogued, detail] = seedCatalogueLeg();
  if (!catalogued) return ["", `seed: EBATT-548 catalogue rows — ${detail}`];
  const reqs = await ctx.call("seed", "POST", `${projPath(q)}/requirements`, { values: SAMPLE_SPEC_REQUIREMENTS, source: SOURCE });
  if (reqs.status !== 200) return ["", `seed: POST requirements got ${reqs.status} — ${reqs.text}`];
  const patch = await ctx.call("seed", "PATCH", projPath(q), STUDIO_SEED);
  return patch.status === 200 ? [q, ""] : ["", `seed: PATCH studio fixture got ${patch.status} — ${patch.text}`];
}

async function getProject(ctx: BrowserCtx, label: string, q: string): Promise<Json | null> {
  const res = await ctx.call(label, "GET", projPath(q));
  return res.status === 200 ? ((res.json?.result?.project as Json | undefined) ?? null) : null;
}

/** Opens `path?projectId=Q`, waits for the project GET to answer 2xx and the page to settle. */
async function openWithProject(page: Page, path: string, q: string): Promise<void> {
  const loaded = page.waitForResponse(
    (r) => isProject(r.url(), q) && r.request().method() === "GET" && r.ok(), { timeout: LOAD_TIMEOUT_MS });
  await page.goto(`${path}?projectId=${encodeURIComponent(q)}`);
  await loaded;
  // Idle is best effort (a page may keep a poll open); the fixed settle bounds either way.
  const idle = await page.waitForLoadState("networkidle", { timeout: LOAD_TIMEOUT_MS }).then(() => true, () => false);
  if (!idle) console.log(`  note: ${path} did not reach network idle within ${LOAD_TIMEOUT_MS / 1000} s`);
  await page.waitForTimeout(SETTLE_MS);
}

/** The next PATCH to Q whose body names `key` (registered before the action that fires it). */
function patchWith(page: Page, q: string, key: string): Promise<Response> {
  return page.waitForResponse(
    (r) => isProject(r.url(), q) && r.request().method() === "PATCH"
      && (r.request().postData() ?? "").includes(`"${key}"`), { timeout: SAVE_TIMEOUT_MS });
}

const answered = (res: Response, key: string): Outcome =>
  [res.ok(), `PATCH holding ${key} answered ${res.status()}`];

/** Polls a locator until enabled or the deadline passes. */
async function enabledWithin(loc: import("@playwright/test").Locator, ms: number, page: Page): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if ((await loc.count()) && (await loc.first().isEnabled())) return true;
    await page.waitForTimeout(POLL_MS);
  }
  return false;
}

/** RA-550B1: the IEEE 485 write-back effect. */
async function ieeeLeg(page: Page, q: string): Promise<Outcome> {
  await openWithProject(page, "/tools/ieee-485-battery-sizing", q);
  const calc = page.getByRole("button", { name: "Calculate Battery Capacity" });
  if (!(await enabledWithin(calc, LOAD_TIMEOUT_MS, page))) return [false, "Calculate Battery Capacity never enabled (seed prerequisite: requirements loads)"];
  const saved = patchWith(page, q, "ieee485Result");
  await calc.first().click();
  return answered(await saved, "ieee485Result");
}

/** RA-550B2: a typed room length recalculates and writes the H₂ venting result. */
async function h2Leg(page: Page, q: string): Promise<Outcome> {
  await openWithProject(page, "/tools/hydrogen-venting-calculator", q);
  const saved = patchWith(page, q, "h2VentResult");
  await page.locator("#h2-length").fill(H2_LENGTH);
  return answered(await saved, "h2VentResult");
}

/** RA-550B3: Use in this project on the first search card. */
async function batteryLeg(page: Page, q: string): Promise<Outcome> {
  await openWithProject(page, "/battery-search", q);
  const searched = page.waitForResponse(
    (r) => new URL(r.url()).pathname.startsWith(SEARCH_PATH_PREFIX) && r.request().method() === "POST",
    { timeout: LOAD_TIMEOUT_MS });
  await page.getByRole("button", { name: /Search Batteries/i }).click();
  await searched;
  const card = page.locator("div.rounded-lg.border.p-3:has([data-testid='bank-capacity'])").first();
  await card.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  const saved = patchWith(page, q, "selectedBattery");
  await card.getByRole("button", { name: "Use in this project" }).click();
  return answered(await saved, "selectedBattery");
}

/** RA-550B4: the studio's Generate Layout persist. */
async function generateLeg(page: Page, q: string): Promise<Outcome> {
  await openWithProject(page, "/design-studio", q);
  const generate = page.getByRole("button", { name: "Generate Layout" });
  if (!(await enabledWithin(generate, LOAD_TIMEOUT_MS, page))) return [false, "Generate Layout disabled (prerequisite: B3 battery / seed studioSelection)"];
  const saved = patchWith(page, q, "cabinetPlacements");
  await generate.first().click();
  return answered(await saved, "cabinetPlacements");
}

/** RA-550B5: the Safety panel's save. */
async function safetyLeg(page: Page, q: string): Promise<Outcome> {
  await page.getByRole("button", { name: "Safety", exact: true }).click();
  const run = page.getByRole("button", { name: /run h₂ zone analysis/i });
  await run.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  if (!(await run.isEnabled())) return [false, "Run H₂ zone analysis disabled (prerequisite: ports / B4 layout)"];
  await run.click();
  const save = page.getByRole("button", { name: /save to project/i });
  if (!(await enabledWithin(save, SAVE_TIMEOUT_MS, page))) return [false, "Save to project never enabled (the H₂ run gave no result)"];
  const saved = patchWith(page, q, "h2ZoneResult");
  await save.first().click();
  const res = await saved;
  if (!res.ok()) return answered(res, "h2ZoneResult");
  await page.getByRole("status").filter({ hasText: "✓ H₂ zone analysis saved to project" })
    .waitFor({ state: "visible", timeout: SAVE_TIMEOUT_MS });
  return [true, ""];
}

/** RA-550B6: a sizing change makes the layout stale; Re-sync clears it with no client status. */
async function staleLeg(ctx: BrowserCtx, page: Page, q: string): Promise<Outcome> {
  const p = await getProject(ctx, "RA-550B6", q);
  if (!p) return [false, "GET Q failed before the sizing change"];
  const prior: Json = p.ieee485Result ?? {};
  const body = buildIEEE485Patch({
    batteryType: "vrla", industry: "dataCenter", systemVoltage: "108",
    ieee485Result: { ...prior, requiredCellCapacity: Number(prior.requiredCellCapacity ?? 320) + SIZING_BUMP_AH },
    currentStage: p.stage, currentApplication: p.application,
  });
  if (hasKey(body, "stageStatuses")) return [false, "buildIEEE485Patch body carries stageStatuses"];
  const res = await ctx.call("RA-550B6", "PATCH", projPath(q), body);
  if (res.status !== 200) return [false, `sizing PATCH got ${res.status} — ${res.text}`];
  const staled = (await getProject(ctx, "RA-550B6", q))?.stageStatuses?.["9"];
  if (staled !== "stale") return [false, `after the sizing change stage 9 is ${JSON.stringify(staled)}, not stale`];
  await openWithProject(page, "/design-studio", q);
  await page.getByRole("button", { name: "Design", exact: true }).click();
  const banner = page.getByText(BANNER);
  await banner.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
  const saved = patchWith(page, q, "cabinetPlacements");
  await page.getByRole("button", { name: "Re-sync topology" }).click();
  const layout = await saved;
  if (!layout.ok()) return answered(layout, "cabinetPlacements");
  const hidden = await banner.waitFor({ state: "hidden", timeout: BANNER_HIDE_MS }).then(() => true, () => false);
  const after = (await getProject(ctx, "RA-550B6", q))?.stageStatuses?.["9"];
  return [hidden && after !== "stale", `banner hidden within ${BANNER_HIDE_MS / 1000} s: ${hidden}; GET stage 9 ${JSON.stringify(after)}`];
}

/** RA-550B7: no recorded page body carries the key. */
function bodiesLeg(bodies: string[]): Outcome {
  const offending = bodies.filter((raw) => {
    try {
      return hasKey(JSON.parse(raw), "stageStatuses");
    } catch {
      // Not JSON: it cannot carry the key as a property; report it anyway.
      return raw.includes("stageStatuses");
    }
  });
  const detail = offending.length
    ? offending.map((b) => b.slice(0, BODY_PREVIEW_CHARS)).join(" | ")
    : `${bodies.length} bodies recorded`;
  return [bodies.length >= MIN_BODIES && offending.length === 0, detail];
}

/** RA-550B1–B7 on one signed-in page. Every leg fails naming the seed step when it fails. */
export async function browserLegs(ctx: BrowserCtx): Promise<void> {
  const failAll = (detail: string): void => { for (const [id] of BROWSER_LEGS) ctx.check(id, false, detail); };
  const [q, seeded] = await seed(ctx);
  if (!q) return failAll(seeded);
  console.log(`INFO  browser project ${q}`);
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
    const bodies: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "PATCH" && isProject(r.url(), q)) bodies.push(r.postData() ?? "");
    });
    await ctx.leg("RA-550B1", () => ieeeLeg(page, q));
    await ctx.leg("RA-550B2", () => h2Leg(page, q));
    await ctx.leg("RA-550B3", () => batteryLeg(page, q));
    await ctx.leg("RA-550B4", () => generateLeg(page, q));
    await ctx.leg("RA-550B5", () => safetyLeg(page, q));
    await ctx.leg("RA-550B6", () => staleLeg(ctx, page, q));
    await ctx.leg("RA-550B7", async () => bodiesLeg(bodies));
  } finally {
    await browser.close();
  }
}
