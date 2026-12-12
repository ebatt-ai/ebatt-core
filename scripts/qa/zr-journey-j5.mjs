// QA probe (not a test): J5 — Design Studio opened from a project; change cabinet/clearance/room;
// generate; leave; reopen via the project page's E4 link and via a direct URL; record what comes back.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.ZR_BASE ?? "http://localhost:8788";
const SESSION = process.env.E2E_ZR_SESSION;
const PROJECT = process.env.ZR_PROJECT ?? process.env.E2E_ZR_REQS_PROJECT;
const PROJECT_NAME = process.env.ZR_PROJECT_NAME ?? "ZR Remote Substation 108 VDC";
const OUT = process.env.ZR_OUT ?? "docs/qa/2026-09-29-zero-reentry-evidence/j5";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addCookies([{ name: "ebatt_session", value: SESSION, url: BASE }]);
const page = await context.newPage();
const patches = [];
page.on("request", (r) => {
  if (r.method() === "PATCH" && r.url().includes(`/api/v1/projects/${PROJECT}`)) {
    patches.push({ t: new Date().toISOString(), body: r.postData() });
  }
});

async function snapshot(label) {
  const t0 = Date.now();
  // Wait until the project chip shows the project (studio hydrated) or 20 s.
  await page.getByText(PROJECT_NAME, { exact: false }).first().waitFor({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => ({
    attachPrompt: document.body.innerText.includes("Attach a project to save"),
    chip: document.body.innerText.match(/(Start a project|Pick a project|ZR [^\n]{0,40})/)?.[0] ?? null,
    inputs: [...document.querySelectorAll("input")].slice(0, 7).map((e) => e.value),
    selects: [...document.querySelectorAll("select")].map((s) => s.options[s.selectedIndex]?.text ?? null),
    enclosedPressed: [...document.querySelectorAll("button")].filter((b) => /Enclosed cabinet|Open rack/.test(b.textContent)).map((b) => `${b.textContent.trim()}:${b.getAttribute("aria-pressed")}`),
  }));
  state.hydratedMs = Date.now() - t0;
  await page.screenshot({ path: `${OUT}/${label}.png` });
  writeFileSync(`${OUT}/${label}.json`, JSON.stringify(state, null, 2));
  return state;
}

async function setSelectByText(index, prefix) {
  const sel = page.locator("select").nth(index);
  const value = await sel.evaluate((s, p) => [...s.options].find((o) => o.text.startsWith(p))?.value, prefix);
  await sel.selectOption(value);
}

await page.goto(`${BASE}/design-studio?projectId=${PROJECT}`);
const first = await snapshot("01-first-open");

const inputs = page.locator("input");
await inputs.nth(0).fill("6");
await inputs.nth(1).fill("8");
await inputs.nth(2).fill("3");
await setSelectByText(0, "XL Outdoor");
const selCount = await page.locator("select").count();
for (let i = 1; i < selCount; i++) {
  const opts = await page.locator("select").nth(i).evaluate((s) => [...s.options].map((o) => o.text));
  if (opts.includes("Data Centre")) await setSelectByText(i, "Data Centre");
  if (opts.includes("Balanced")) await setSelectByText(i, "Balanced");
}
await page.getByRole("button", { name: "Generate Layout" }).click();
await page.waitForTimeout(12_000);
const edited = await snapshot("02-after-edit-and-generate");

// Leave, then come back through the project page's E4 link (the user path).
await page.goto(`${BASE}/projects/${PROJECT}`);
await page.waitForLoadState("networkidle");
await page.getByRole("link", { name: "Open Design Studio" }).first().click();
const viaE4 = await snapshot("03-reopen-via-E4");

// And by a direct reload.
await page.reload();
const viaReload = await snapshot("04-reopen-via-reload");

writeFileSync(`${OUT}/patches.json`, JSON.stringify(patches, null, 2));
writeFileSync(`${OUT}/summary.json`, JSON.stringify({ first, edited, viaE4, viaReload }, null, 2));
await browser.close();
console.log(JSON.stringify({ first, edited, viaE4, viaReload }, null, 1));
