// QA probe: J9 detail — document-set response, and the Compile-package deep link on a fresh thread.
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
const BASE="http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j9";
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const ctx=await b.newContext({acceptDownloads:true});
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); const r={};
page.on("response", async (res)=>{ if(res.url().includes("/api/v1/packages")) { r.docSetResponse={url:res.url().replace(BASE,""),status:res.status(),ct:res.headers()["content-type"],cd:res.headers()["content-disposition"],len:res.headers()["content-length"]}; } });
await page.goto(`${BASE}/projects/${P}`); await page.waitForLoadState("networkidle");
const t0=Date.now(); const dl=page.waitForEvent("download",{timeout:60000}).catch(()=>null);
await page.locator("button",{hasText:/document set/i}).first().click();
const d=await dl; r.download=d?{name:d.suggestedFilename(), ms:Date.now()-t0}:null; if(d) await d.saveAs(`${OUT}/document-set.zip`);
await page.goto(`${BASE}/ai-assistant?projectId=${P}&intent=design-package`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(2000);
const fresh=page.getByRole("button",{name:"Start fresh"}); if (await fresh.count()) { await fresh.click(); await page.waitForTimeout(3000); }
r.freshLanding=(await page.locator("main").innerText()).slice(0,1200);
await page.screenshot({path:`${OUT}/04-compile-fresh.png`,fullPage:true});
r.buttons=await page.evaluate(()=>[...document.querySelectorAll("button")].map(b=>b.textContent.trim()).filter(x=>x&&x.length<60));
writeFileSync(`${OUT}/detail.json`,JSON.stringify(r,null,2)); console.log(JSON.stringify(r,null,1)); await b.close();
