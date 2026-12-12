// QA probe (not a test): J7 — cross-module round trips after studio/IEEE/selection saves. Reads what each module shows.
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
const BASE="http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j7"; mkdirSync(OUT,{recursive:true});
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const ctx=await b.newContext();
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); const r={};
const read=async(u)=>{ await page.goto(BASE+u); await page.waitForLoadState("networkidle"); await page.waitForTimeout(3500);
  return page.evaluate(()=>[...document.querySelectorAll("input,select")].filter(e=>e.type!=="hidden"&&e.offsetParent!==null).slice(0,10).map(e=>((document.querySelector(`label[for="${e.id}"]`)?.textContent)||e.getAttribute("aria-label")||e.placeholder||"").trim().slice(0,24)+"="+(e.tagName==="SELECT"?e.options[e.selectedIndex]?.text:e.value))); };
r.h2_after_studio_room=await read(`/tools/hydrogen-venting-calculator?projectId=${P}`);
r.ieee_after_selection=await read(`/tools/ieee-485-battery-sizing?projectId=${P}`);
r.dc_configurator=await read(`/tools/dc-system-configurator?projectId=${P}`);
r.h2zones=await read(`/h2-zones?projectId=${P}`);
writeFileSync(`${OUT}/results.json`,JSON.stringify(r,null,2)); console.log(JSON.stringify(r,null,1)); await b.close();
