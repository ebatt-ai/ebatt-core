// QA probe (not a test): J9 — record today's behaviour of every package-related action on the project page.
// Local preview only (spends seeded credits).
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const BASE=process.env.ZR_BASE??"http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j9";
mkdirSync(OUT,{recursive:true});
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const ctx=await b.newContext({viewport:{width:1280,height:1000}, acceptDownloads:true});
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); const r={};
const balance=async()=>page.evaluate(async()=> (await (await fetch('/api/credits/balance')).json()).balance?.total_credits);
await page.goto(`${BASE}/projects/${P}`); await page.waitForLoadState("networkidle");
r.balanceBefore=await balance();
r.actions=await page.evaluate(()=>[...document.querySelectorAll("a,button")].map(e=>({tag:e.tagName,text:e.textContent.trim().replace(/\s+/g," ").slice(0,60),href:e.getAttribute("href"),disabled:e.disabled||e.getAttribute("aria-disabled")==="true"})).filter(x=>/package|compile|assemble|document set|drawings|credits|upgrade|regenerate|Generate one/i.test(x.text)));
r.hasAssembleAction=r.actions.some(a=>/Assemble project package/i.test(a.text));
// Document-set checkout
const ds=page.locator("button",{hasText:/document set/i}).first();
if (await ds.count()) {
  const dlP=page.waitForEvent("download",{timeout:20000}).catch(()=>null);
  const t0=Date.now(); await ds.click(); await page.waitForTimeout(1500);
  const dialogText=await page.locator('[role="dialog"]').innerText().catch(()=>null);
  const confirm=page.locator('[role="dialog"] button',{hasText:/confirm|download|pay|continue/i}).first();
  if (await confirm.count()) await confirm.click();
  const dl=await dlP; r.documentSet={dialogText, ms:Date.now()-t0, download: dl? {name:dl.suggestedFilename()}:null};
  if (dl) { await dl.saveAs(`${OUT}/document-set.zip`); }
  await page.waitForTimeout(1500); r.balanceAfterDocSet=await balance();
}
await page.screenshot({path:`${OUT}/01-project-page.png`,fullPage:true});
// "Compile package" deep link → Assistant
await page.goto(`${BASE}/ai-assistant?projectId=${P}&intent=design-package`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(3000);
r.compileLanding=(await page.locator("main").innerText()).slice(0,1500);
await page.screenshot({path:`${OUT}/02-compile-deeplink.png`,fullPage:true});
const go=page.getByRole("button",{name:/compile|design package|generate/i}).first();
if (await go.count()) { await go.click(); await page.waitForTimeout(4000); await page.getByRole("button",{name:"Stop"}).waitFor({state:"detached",timeout:180000}).catch(()=>{}); await page.waitForTimeout(2000);
  r.compileResult=(await page.locator("main").innerText()).slice(-2000); await page.screenshot({path:`${OUT}/03-compile-result.png`,fullPage:true}); }
// "Generate drawings"
await page.goto(`${BASE}/projects/${P}`); await page.waitForLoadState("networkidle");
const gd=page.getByRole("link",{name:"Generate drawings"}).first(); r.generateDrawingsHref=await gd.getAttribute("href");
r.balanceEnd=await balance();
writeFileSync(`${OUT}/results.json`,JSON.stringify(r,null,2)); console.log(JSON.stringify(r,null,1)); await b.close();
