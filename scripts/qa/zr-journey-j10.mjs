// QA probe (not a test): J10 — E-phase badges vs saved evidence on the project page.
import { chromium } from "@playwright/test";
const BASE=process.env.ZR_BASE??"http://localhost:8788";
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const ctx=await b.newContext();
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); const out={};
for (const id of (process.env.ZR_PROJECTS||"").split(",")) {
  await page.goto(`${BASE}/projects/${id}`); await page.waitForLoadState("networkidle");
  out[id]=await page.evaluate(()=>{ const t=document.querySelector("main").innerText;
    return { header:(t.match(/E1 · Requirements[\s\S]*?E6 · Package\s*\n?\d+\/\d+/)||[""])[0].replace(/\n/g," "),
      phases:[...t.matchAll(/(E\d · [A-Za-z]+)\n(not-started|in-progress|complete|stale|touched)/g)].map(m=>m[1]+"="+m[2]),
      reqs:(t.match(/Project requirements[\s\S]*?Selected battery\n[^\n]+/)||[""])[0].replace(/\n/g," | "),
      docs:(t.match(/Documents[\s\S]{0,400}/)||[""])[0].replace(/\n/g," | ").slice(0,300)}; });
}
console.log(JSON.stringify(out,null,1)); await b.close();
