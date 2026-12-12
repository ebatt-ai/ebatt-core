// QA probe (not a test): J1 — upload the sample spec PDF in the AI Assistant opened from a project.
// Captures network, screenshots and the Assistant's cards for the zero re-entry audit.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.ZR_BASE ?? "http://localhost:8788";
const SESSION = process.env.E2E_ZR_SESSION;
const PROJECT = process.env.ZR_PROJECT ?? process.env.E2E_ZR_EMPTY_PROJECT;
const OUT = process.env.ZR_OUT ?? "docs/qa/2026-09-29-zero-reentry-evidence/j1";
const PDF = "e2e/fixtures/zero-reentry/2026-09-21-remote-substation-108vdc-dc-power-spec.pdf";
const CONFIRM = process.env.ZR_CONFIRM === "1";

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: "ebatt_session", value: SESSION, url: BASE }]);
const page = await context.newPage();
const net = [];
page.on("response", async (r) => {
  const u = r.url();
  if (!/\/api\//.test(u)) return;
  const req = r.request();
  let body = "";
  try { if (!/ai\/chat/.test(u)) body = (await r.text()).slice(0, 1500); } catch { body = "<unreadable>"; }
  net.push({ t: new Date().toISOString(), method: req.method(), url: u.replace(BASE, ""), status: r.status(),
    reqBody: (req.postData() ?? "").slice(0, 600), body });
});
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });

await page.goto(`${BASE}/ai-assistant?projectId=${PROJECT}`);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: `${OUT}/01-assistant-open.png` });
await page.locator('input[type="file"]').first().setInputFiles(PDF);
// Wait for the extraction/analysis card or 120 s.
const deadline = Date.now() + 120_000;
while (Date.now() < deadline) {
  const txt = await page.locator("main").innerText().catch(() => "");
  if (/Confirm|Extracted|review|Missing|gap/i.test(txt) && !/Analy[sz]ing|Uploading|Extracting/i.test(txt)) break;
  await page.waitForTimeout(2000);
}
await page.waitForTimeout(3000);
await page.screenshot({ path: `${OUT}/02-after-upload.png`, fullPage: true });
writeFileSync(`${OUT}/02-main-text.txt`, await page.locator("main").innerText());

if (CONFIRM) {
  const btn = page.getByRole("button", { name: "Confirm & Start Workflow" }).first();
  await btn.waitFor({ state: "visible", timeout: 60_000 }).catch(() => {});
  await page.getByRole("button", { name: "Stop" }).waitFor({ state: "detached", timeout: 90_000 }).catch(() => {});
  const disabledAtFirst = await btn.isDisabled().catch(() => null);
  writeFileSync(`${OUT}/025-confirm-state.txt`, `confirm visible=${await btn.isVisible().catch(() => false)} disabled=${disabledAtFirst}\n`);
  if (disabledAtFirst) {
    // The user answers the critical gap the analyser raised (a re-entry: the spec already states it).
    const box = page.locator("textarea, input[placeholder*='Ask']").last();
    await box.fill("Total continuous load is 2500 W (spec Appendix A standing load).");
    await box.press("Enter");
    await page.waitForTimeout(5000);
    await page.getByRole("button", { name: "Stop" }).waitFor({ state: "detached", timeout: 120_000 }).catch(() => {});
    await page.screenshot({ path: `${OUT}/026-after-gap-answer.png`, fullPage: true });
    writeFileSync(`${OUT}/026-main-text.txt`, await page.locator("main").innerText());
  }
  const enabledBtn = page.locator('button:has-text("Confirm & Start Workflow"):not([disabled])').last();
  if (await enabledBtn.count()) {
    await enabledBtn.click();
    await page.waitForTimeout(45_000);
    await page.screenshot({ path: `${OUT}/03-after-confirm.png`, fullPage: true });
    writeFileSync(`${OUT}/03-main-text.txt`, await page.locator("main").innerText());
  } else {
    writeFileSync(`${OUT}/03-main-text.txt`, "NO CONFIRM BUTTON FOUND");
  }
}

await page.goto(`${BASE}/ai-assistant?projectId=${PROJECT}`);
await page.waitForLoadState("networkidle");
await page.waitForTimeout(2000);
writeFileSync(`${OUT}/035-assistant-reopened.txt`, await page.locator("main").innerText());
await page.goto(`${BASE}/projects/${PROJECT}`);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: `${OUT}/04-project-page.png`, fullPage: true });
writeFileSync(`${OUT}/04-project-text.txt`, await page.locator("main").innerText());
writeFileSync(`${OUT}/network.json`, JSON.stringify(net, null, 2));
writeFileSync(`${OUT}/console-errors.json`, JSON.stringify(consoleErrors, null, 2));
await browser.close();
console.log(`done: ${net.length} api responses, ${consoleErrors.length} console errors`);
