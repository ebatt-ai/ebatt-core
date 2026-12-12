// QA probe (not a test): J6 — Library → project open reliability and timing.
// Scenarios: 20 sequential opens, rapid double-click, back then re-open, second tab,
// Slow 3G (note: SW-served fetches bypass CDP throttling), expired session, deleted project.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.ZR_BASE ?? "http://localhost:8788";
const SESSION = process.env.E2E_ZR_SESSION;
const PROJECT = process.env.E2E_ZR_REQS_PROJECT;
const NAME = process.env.ZR_PROJECT_NAME ?? "ZR Remote Substation 108 VDC";
const OUT = process.env.ZR_OUT ?? "docs/qa/2026-09-29-zero-reentry-evidence/j6";
const BUDGET_MS = 3000;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const results = {};

async function newPage(cookieValue = SESSION) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "ebatt_session", value: cookieValue, url: BASE }]);
  return { ctx, page: await ctx.newPage() };
}

function row(page) {
  return page.getByRole("link", { name: NAME, exact: true }).first();
}

/** Click the row; resolve with ms until the project page h1 shows, or null after `limit`. */
async function openOnce(page, limit = 8000, clicks = 1) {
  await page.goto(`${BASE}/projects`);
  await row(page).waitFor();
  await page.waitForTimeout(1200); // human pause; lets prefetch settle
  const t0 = Date.now();
  for (let i = 0; i < clicks; i++) await row(page).click({ noWaitAfter: true, force: i > 0, delay: 0 });
  try {
    await page.waitForURL(`**/projects/${PROJECT}`, { timeout: limit });
    await page.getByRole("heading", { level: 1, name: NAME }).waitFor({ timeout: limit });
    return Date.now() - t0;
  } catch {
    return null;
  }
}

async function stuckState(page) {
  return page.evaluate(() => ({
    path: location.pathname,
    busyRows: document.querySelectorAll('li[aria-busy="true"]').length,
    openingLabels: [...document.querySelectorAll("button,a")].filter((e) => e.textContent.includes("Opening")).length,
  }));
}

function pct(sorted, p) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : null;
}

// 1) 20 sequential opens.
{
  const { ctx, page } = await newPage();
  const times = [];
  for (let i = 0; i < 20; i++) times.push(await openOnce(page));
  const ok = times.filter((t) => t !== null).sort((a, b) => a - b);
  results.sequential20 = { times, failures: times.filter((t) => t === null).length, p50: pct(ok, 0.5), p95: pct(ok, 0.95), max: ok.at(-1) };
  await ctx.close();
}

// 2) Rapid double-click.
{
  const { ctx, page } = await newPage();
  const ms = await openOnce(page, 8000, 2);
  results.doubleClick = { ms };
  await ctx.close();
}

// 3) Open, Back, open again (owner's production symptom).
{
  const { ctx, page } = await newPage();
  const first = await openOnce(page);
  await page.goBack();
  await page.waitForURL(`**/projects`, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const afterBack = await stuckState(page);
  const t0 = Date.now();
  await row(page).click({ noWaitAfter: true, force: true, timeout: 3000 }).catch(() => {});
  const reopened = await page.waitForURL(`**/projects/${PROJECT}`, { timeout: 8000 }).then(() => Date.now() - t0).catch(() => null);
  results.backThenReopen = { first, afterBack, reopenedMs: reopened, afterReopen: reopened === null ? await stuckState(page) : null };
  await page.screenshot({ path: `${OUT}/back-then-reopen.png` });
  await ctx.close();
}

// 4) Second tab open at the same time.
{
  const { ctx, page } = await newPage();
  const second = await ctx.newPage();
  await second.goto(`${BASE}/projects/${PROJECT}`);
  const ms = await openOnce(page);
  results.secondTab = { ms };
  await ctx.close();
}

// 5) Slow 3G (CDP): 400 kbps down, 400 ms RTT.
{
  const { ctx, page } = await newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await page.goto(`${BASE}/projects`);
  await row(page).waitFor({ timeout: 30000 });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 });
  const t0 = Date.now();
  await row(page).click({ noWaitAfter: true });
  let feedbackMs = null;
  const arrived = await page.waitForURL(`**/projects/${PROJECT}`, { timeout: 30000 }).then(() => Date.now() - t0).catch(() => null);
  feedbackMs = arrived; // no route-level loading UI exists; pending label is the only feedback
  results.slow3g = { arrivedMs: arrived, withinBudget: arrived !== null && arrived <= BUDGET_MS, visibleLoadingBoundary: false };
  await ctx.close();
}

// 6) Aborted navigation: not automated here — page.route cannot see SW-served RSC requests
//    unless the context blocks service workers; see report J6.

// 7) Expired / invalid session.
{
  const { ctx, page } = await newPage("expired-session-zr");
  const t0 = Date.now();
  const resp = await page.goto(`${BASE}/projects/${PROJECT}`);
  results.expiredSession = { status: resp?.status(), finalUrl: page.url().replace(BASE, ""), ms: Date.now() - t0, h1: await page.locator("h1").first().textContent().catch(() => null) };
  await ctx.close();
}

// 8) Deleted / non-existent project.
{
  const { ctx, page } = await newPage();
  const t0 = Date.now();
  const resp = await page.goto(`${BASE}/projects/20e00000-0000-4000-8000-0000000000ff`);
  results.deletedProject = { status: resp?.status(), finalUrl: page.url().replace(BASE, ""), ms: Date.now() - t0, h1: await page.locator("h1").first().textContent().catch(() => null) };
  await page.screenshot({ path: `${OUT}/deleted-project.png` });
  await ctx.close();
}

writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 1));
await browser.close();
