/**
 * EBATT-560 §8.A opt-in Chromium legs RA-560B1–B4 (ACTIVATION_BROWSER=1) for
 * scripts/verify-ebatt-560-project-page-activation-runtime.ts. Split out only to keep that probe
 * short; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-553-basis-browser-leg.ts). Playwright is imported dynamically on the first
 * browser leg, so the default (CI, browser-free) run never loads it.
 *
 * WHAT IT PROVES. The activation happens in client effects, so only a browser observes it:
 *   RA-560B1  hard-load race: A active and stored, A's GET delayed 2 s, then /projects/{B} in the
 *             same tab ends on B in the chip and in sessionStorage, past A's delayed answer.
 *   RA-560B2  from B's page, Search, Design Studio and Assistant all show B in the chip, and the
 *             Assistant's chat POST carries projectId === B (the POST is fulfilled with a 503 by
 *             the leg, so no LLM is needed).
 *   RA-560B3  a reload after leaving B's page keeps B.
 *   RA-560B4  a foreign and an unknown project page answer 404 and leave B active.
 *
 * ISOLATION. One browser, a fresh context per leg (empty sessionStorage, owner cookie), so one
 * failing leg does not cascade. Every failure detail carries the chip text, sessionStorage
 * `ebatt.activeProjectId` and the ordered `/api/v1/projects/{id}` GETs the page made.
 *
 * DESKTOP NAV. The chip is desktop-only and the mobile drawer repeats the link names, so links are
 * taken from the "Main navigation" landmark at Playwright's default 1280 px viewport. With no `ui`
 * cookie the default cosmic header renders (src/lib/flags/ui-flag.ts).
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";

export type BrowserLeg = "RA-560B1" | "RA-560B2" | "RA-560B3" | "RA-560B4";

interface Proj { id: string; name: string }

export interface ActivationBrowserCtx {
  baseUrl: string;
  cookie: { name: string; value: string };
  a: Proj;
  b: Proj;
  foreignId: string;
  unknownId: string;
}

/** [passed, detail]. */
type LegResult = [boolean, string];

const CHIP = '[data-testid="project-nav-chip"]';
const STORAGE_KEY = "ebatt.activeProjectId";
const PROJECT_GET = /^\/api\/v1\/projects\/[^/]+$/;
const CHAT_PATH = "**/api/v1/ai/chat";
const ASSISTANT_PLACEHOLDER = "Ask about batteries...";
const PROBE_MESSAGE = "EBATT-560 binding probe";
/** Page, heading and chip waits. */
const READY_TIMEOUT_MS = 10_000;
/** How soon the chip must show B after B's page appears (spec §8.A RA-560B1 step 4). */
const CHIP_TIMEOUT_MS = 5_000;
/** RA-560B1: the delay put on A's GET, and the wait past it (spec §8.A). */
const A_DELAY_MS = 2_000;
const PAST_A_MS = 3_000;
/** How long RA-560B2 waits for the captured chat POST. */
const CHAT_TIMEOUT_MS = 10_000;

async function chipText(page: Page): Promise<string> {
  return (await page.locator(CHIP).first().textContent().catch(() => null)) ?? "(no chip)";
}

async function chipShows(page: Page, name: string, timeout: number): Promise<boolean> {
  return page
    .waitForFunction(([sel, n]) => document.querySelector(sel)?.textContent?.includes(n) ?? false, [CHIP, name] as const, { timeout })
    .then(() => true, () => false);
}

async function stored(page: Page): Promise<string | null> {
  return page.evaluate((k) => sessionStorage.getItem(k), STORAGE_KEY).catch(() => null);
}

/** The diagnosis every detail carries. */
async function state(page: Page, gets: string[]): Promise<string> {
  return `chip=${JSON.stringify(await chipText(page))} stored=${await stored(page)} gets=${gets.join(",") || "(none)"}`;
}

/** Opens B's page and waits for its <h1> and the chip to show B. Null = ready; else the failure. */
async function openB(page: Page, b: Proj, gets: string[]): Promise<string | null> {
  await page.goto(`/projects/${b.id}`);
  await page.getByRole("heading", { level: 1, name: b.name }).waitFor({ timeout: READY_TIMEOUT_MS });
  if (await chipShows(page, b.name, CHIP_TIMEOUT_MS)) return null;
  return `setup: chip never showed B on B's page (${await state(page, gets)})`;
}

/** Clicks a desktop top-nav link and waits for its URL. */
async function clickNav(page: Page, name: string, path: string): Promise<void> {
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name, exact: true }).click();
  await page.waitForURL((u) => u.pathname === path, { timeout: READY_TIMEOUT_MS });
}

export async function ra560B1(page: Page, p: { a: Proj; b: Proj }, gets: string[]): Promise<LegResult> {
  await page.goto(`/tools?projectId=${p.a.id}`);
  if (!(await chipShows(page, p.a.name, READY_TIMEOUT_MS))) return [false, `setup: A never became active (chip: ${await chipText(page)})`];
  const aPath = `/api/v1/projects/${p.a.id}`;
  const isA = (url: URL): boolean => url.pathname === aPath;
  await page.route(isA, async (route) => {
    await new Promise((r) => setTimeout(r, A_DELAY_MS));
    await route.continue();
  });
  try {
    await page.goto(`/projects/${p.b.id}`);
    await page.getByRole("heading", { level: 1, name: p.b.name }).waitFor({ timeout: READY_TIMEOUT_MS });
    const early = await chipShows(page, p.b.name, CHIP_TIMEOUT_MS);
    await page.waitForTimeout(PAST_A_MS); // past A's delayed answer
    // A snapshot, not a wait: a 1 ms waitForFunction timed out before its first poll resolved.
    const late = (await chipText(page)).includes(p.b.name);
    const ok = early && late && (await stored(page)) === p.b.id;
    return [ok, `early=${early} late=${late} ${await state(page, gets)}`];
  } finally {
    await page.unroute(isA);
  }
}

async function ra560B2(page: Page, ctx: ActivationBrowserCtx, gets: string[]): Promise<LegResult> {
  const setup = await openB(page, ctx.b, gets);
  if (setup) return [false, setup];
  for (const [name, path] of [["Search", "/battery-search"], ["Design Studio", "/design-studio"]] as const) {
    await clickNav(page, name, path);
    if (!(await chipShows(page, ctx.b.name, CHIP_TIMEOUT_MS))) return [false, `${path}: chip is not B (${await state(page, gets)})`];
  }
  let captured: Record<string, unknown> | null = null;
  await page.route(CHAT_PATH, async (route) => {
    captured = (route.request().postDataJSON() as Record<string, unknown> | null) ?? {};
    await route.fulfill({ status: 503, contentType: "application/json", body: '{"success":false,"error":"probe"}' });
  });
  await clickNav(page, "Assistant", "/ai-assistant");
  if (!(await chipShows(page, ctx.b.name, CHIP_TIMEOUT_MS))) return [false, `/ai-assistant: chip is not B (${await state(page, gets)})`];
  const box = page.getByPlaceholder(ASSISTANT_PLACEHOLDER);
  await box.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  // A pre-hydration fill would be lost: React attaches `__reactProps$…` once onChange is live
  // (scripts/lib/ebatt-544-browser-leg.ts precedent).
  await page.waitForFunction(
    (ph) => {
      const el = document.querySelector(`textarea[placeholder="${ph}"]`);
      return el !== null && Object.keys(el).some((k) => k.startsWith("__reactProps"));
    },
    ASSISTANT_PLACEHOLDER,
    { timeout: READY_TIMEOUT_MS },
  );
  await box.fill(PROBE_MESSAGE);
  await box.press("Enter");
  const deadline = Date.now() + CHAT_TIMEOUT_MS;
  while (captured === null && Date.now() < deadline) await page.waitForTimeout(100);
  const body = captured as Record<string, unknown> | null;
  if (body === null) return [false, `no chat POST within ${CHAT_TIMEOUT_MS} ms (${await state(page, gets)})`];
  const ok = body.projectId === ctx.b.id;
  return [ok, `chat POST projectId=${JSON.stringify(body.projectId)} ${await state(page, gets)}`];
}

async function ra560B3(page: Page, ctx: ActivationBrowserCtx, gets: string[]): Promise<LegResult> {
  const setup = await openB(page, ctx.b, gets);
  if (setup) return [false, setup];
  await clickNav(page, "Search", "/battery-search");
  await page.reload();
  const chip = await chipShows(page, ctx.b.name, READY_TIMEOUT_MS);
  const ok = chip && (await stored(page)) === ctx.b.id;
  return [ok, `after reload on /battery-search: ${await state(page, gets)}`];
}

async function ra560B4(page: Page, ctx: ActivationBrowserCtx, gets: string[]): Promise<LegResult> {
  const setup = await openB(page, ctx.b, gets);
  if (setup) return [false, setup];
  const statuses: string[] = [];
  for (const [key, id] of [["F", ctx.foreignId], ["U", ctx.unknownId]] as const) {
    const res = await page.goto(`/projects/${id}`);
    statuses.push(`${key}=${res?.status() ?? "no response"}`);
  }
  await page.goto("/tools");
  const chip = await chipShows(page, ctx.b.name, READY_TIMEOUT_MS);
  const ok = statuses.every((s) => s.endsWith("=404")) && chip && (await stored(page)) === ctx.b.id;
  return [ok, `${statuses.join(" ")} then /tools: ${await state(page, gets)}`];
}

/** A fresh context with the owner cookie and a recorder of the page's project GETs. */
async function freshPage(browser: Browser, ctx: ActivationBrowserCtx): Promise<{ context: BrowserContext; page: Page; gets: string[] }> {
  const context = await browser.newContext({ baseURL: ctx.baseUrl });
  await context.addCookies([{ name: ctx.cookie.name, value: ctx.cookie.value, url: ctx.baseUrl }]);
  const page = await context.newPage();
  const gets: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === "GET" && PROJECT_GET.test(path)) gets.push(path.split("/").pop() ?? path);
  });
  return { context, page, gets };
}

/** The four legs over one lazily launched browser. `run` throws when Chromium cannot start. */
export function activationBrowserLegs(ctx: ActivationBrowserCtx): { run: (leg: BrowserLeg) => Promise<LegResult>; close: () => Promise<void> } {
  let browser: Promise<Browser> | null = null;
  const launch = async (): Promise<Browser> => {
    const { chromium } = await import("@playwright/test");
    return chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  };
  const legs: Record<BrowserLeg, (page: Page, gets: string[]) => Promise<LegResult>> = {
    "RA-560B1": (page, gets) => ra560B1(page, ctx, gets),
    "RA-560B2": (page, gets) => ra560B2(page, ctx, gets),
    "RA-560B3": (page, gets) => ra560B3(page, ctx, gets),
    "RA-560B4": (page, gets) => ra560B4(page, ctx, gets),
  };
  return {
    async run(leg) {
      browser ??= launch();
      const { context, page, gets } = await freshPage(await browser, ctx);
      try {
        return await legs[leg](page, gets);
      } finally {
        await context.close();
      }
    },
    async close() {
      if (browser) await (await browser.catch(() => null))?.close();
    },
  };
}
