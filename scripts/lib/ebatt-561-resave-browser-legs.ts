/**
 * EBATT-561 §8.A browser legs (RA-561B1/B2, RESAVE_BROWSER=1) for
 * scripts/verify-ebatt-561-calculator-resave-revision-runtime.ts. Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-549-save-feedback-browser-legs.ts, whose Chromium launch and
 * openWithProject this follows).
 *
 *   RA-561B1  open /tools/ieee-485-battery-sizing?projectId=C, compute, click ieee485-save-chip and
 *             capture the POST /api/v1/doc-register/save answer; reload, compute with load power 12,
 *             click again. 1st: Rev A, N = <C>-IEEE485-001; 2nd: same N, Rev B; D1: one IEEE485
 *             row for C at current_rev 2. Fails on base (the reload loses all client state, so the
 *             second save can only land on N if the server revises it).
 *   RA-561B2  a NEW browser context (no client state) with the same cookie, same flow once →
 *             same N, Rev C.
 *
 * Chromium unavailable (no @playwright/test, launch error) fails both legs, naming the reason.
 */
// Type-only: erased at compile time; the value import is dynamic below.
import type { Browser, Page } from "@playwright/test";
import { clickCalculateAndAssertAccepted } from "../../e2e/fixtures/ieee485-compute";

export const RESAVE_BROWSER_LEGS = ["RA-561B1", "RA-561B2"] as const;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const SAVE_PATH = "/api/v1/doc-register/save";
const LOAD_TIMEOUT_MS = 20_000;
/** The chip renders the PDF in the browser before it POSTs; allow for a cold react-pdf load. */
const SAVE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 1_000;
const HTTP_CREATED = 201;
const DETAIL_CHARS = 300;
/** Load power (W) per compute; each differs so every PDF (and its sha) differs. */
const POWER_FIRST = "10";
const POWER_AFTER_RELOAD = "12";
const POWER_NEW_CONTEXT = "14";

interface Head { doc_number: string; current_rev: number }
export interface ResaveBrowserCtx {
  baseUrl: string;
  cookie: { name: string; value: string };
  project: { id: string; code: string };
  heads: (docType: string) => Head[];
  check: (leg: string, ok: boolean, detail: string) => boolean;
}
interface SaveAnswer { status: number; docNumber?: string; revisionLetter?: string; text: string }

const isProject = (url: string, id: string): boolean => new URL(url).pathname === `/api/v1/projects/${id}`;

/** Opens (or reloads) the page with ?projectId=C and waits for the project GET to answer 2xx. */
async function openWithProject(page: Page, id: string, reload: boolean): Promise<void> {
  const loaded = page.waitForResponse(
    (r) => isProject(r.url(), id) && r.request().method() === "GET" && r.ok(), { timeout: LOAD_TIMEOUT_MS });
  if (reload) await page.reload();
  else await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(id)}`);
  await loaded;
  await page.waitForLoadState("networkidle", { timeout: LOAD_TIMEOUT_MS }).catch(() => undefined);
  await page.waitForTimeout(SETTLE_MS);
}

/**
 * The e2e/ebatt-328-save-chip computeSizing steps, with every load row set to `power`: after a
 * reload the page may restore the project's saved load profile, so the row count is not fixed.
 */
async function computeSizing(page: Page, power: string): Promise<void> {
  await page.getByRole("button", { name: "+ Add Load" }).click();
  for (const input of await page.locator('input[id^="load-power-"]').all()) await input.fill(power);
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  await clickCalculateAndAssertAccepted(page);
}

/** Clicks the save chip and returns the save POST's answer. */
async function clickSave(page: Page): Promise<SaveAnswer> {
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === SAVE_PATH, { timeout: SAVE_TIMEOUT_MS }),
    page.getByTestId("ieee485-save-chip").click(),
  ]);
  const text = await res.text().catch(() => "");
  let result: { docNumber?: string; revisionLetter?: string } = {};
  try {
    result = (JSON.parse(text) as { result?: typeof result }).result ?? {};
  } catch {
    // A non-JSON body is reported through `text` by the caller.
  }
  return { status: res.status(), docNumber: result.docNumber, revisionLetter: result.revisionLetter, text };
}

const show = (s: SaveAnswer): string => `${s.status} ${s.docNumber} Rev ${s.revisionLetter}`;

function expectAnswer(s: SaveAnswer, number: string, letter: string, label: string): string | null {
  if (s.status === HTTP_CREATED && s.docNumber === number && s.revisionLetter === letter) return null;
  return `${label}: got ${show(s)}, expected 201 ${number} Rev ${letter} (${s.text.slice(0, DETAIL_CHARS)})`;
}

function expectHead(ctx: ResaveBrowserCtx, number: string, rev: number): string | null {
  const h = ctx.heads("IEEE485");
  if (h.length === 1 && h[0].doc_number === number && Number(h[0].current_rev) === rev) return null;
  return `D1 IEEE485 rows for C: ${JSON.stringify(h)}, expected one ${number} at current_rev ${rev}`;
}

async function newPage(browser: Browser, ctx: ResaveBrowserCtx): Promise<Page> {
  const context = await browser.newContext({ baseURL: ctx.baseUrl });
  await context.addCookies([{ name: ctx.cookie.name, value: ctx.cookie.value, url: ctx.baseUrl }]);
  return context.newPage();
}

async function legB1(browser: Browser, ctx: ResaveBrowserCtx, n: string): Promise<string | null> {
  const page = await newPage(browser, ctx);
  await openWithProject(page, ctx.project.id, false);
  await computeSizing(page, POWER_FIRST);
  const first = await clickSave(page);
  const bad = expectAnswer(first, n, "A", "1st save");
  if (bad) return bad;
  await openWithProject(page, ctx.project.id, true);
  await computeSizing(page, POWER_AFTER_RELOAD);
  const second = await clickSave(page);
  console.log(`  [RA-561B1] 1st ${show(first)}; after reload ${show(second)}`);
  return expectAnswer(second, n, "B", "2nd save (after reload)") ?? expectHead(ctx, n, 2);
}

async function legB2(browser: Browser, ctx: ResaveBrowserCtx, n: string): Promise<string | null> {
  const page = await newPage(browser, ctx);
  await openWithProject(page, ctx.project.id, false);
  await computeSizing(page, POWER_NEW_CONTEXT);
  const s = await clickSave(page);
  console.log(`  [RA-561B2] new context ${show(s)}`);
  return expectAnswer(s, n, "C", "new-context save") ?? expectHead(ctx, n, 3);
}

/** RA-561B1 then RA-561B2 (B2 reads B1's Rev B as its predecessor). */
export async function resaveBrowserLegs(ctx: ResaveBrowserCtx): Promise<void> {
  const failAll = (detail: string): void => { for (const leg of RESAVE_BROWSER_LEGS) ctx.check(leg, false, detail); };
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
  const n = `${ctx.project.code}-IEEE485-001`;
  const run = async (leg: string, fn: () => Promise<string | null>): Promise<void> => {
    const problem = await fn().catch((e: unknown) => `threw: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    ctx.check(leg, problem === null, problem ?? "");
  };
  try {
    await run("RA-561B1", () => legB1(browser, ctx, n));
    await run("RA-561B2", () => legB2(browser, ctx, n));
  } finally {
    await browser.close();
  }
}
