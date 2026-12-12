// QA probe (not a test): J8 — project isolation across modules and tabs.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const BASE=process.env.ZR_BASE??"http://localhost:8788", S=process.env.E2E_ZR_SESSION;
const A=process.env.E2E_ZR_REQS_PROJECT, B=process.env.E2E_ZR_OTHER_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j8";
mkdirSync(OUT,{recursive:true});
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined});
const ctx=await b.newContext({viewport:{width:1280,height:900}}); await ctx.addCookies([{name:"ebatt_session",value:S,url:BASE}]);
const page=await ctx.newPage(); const r={};
const read=async()=>{ await page.waitForTimeout(3500); return page.evaluate(()=>({chip:document.body.innerText.match(/(Start a project|Pick a project|ZR [^\n·]{0,40})/)?.[0]?.trim()??null, selects:[...document.querySelectorAll("select")].slice(0,3).map(s=>s.options[s.selectedIndex]?.text), inputs:[...document.querySelectorAll("input")].slice(0,4).map(e=>e.value)})); };
await page.goto(`${BASE}/tools/ieee-485-battery-sizing?projectId=${A}`); r.ieeeA=await read();
await page.goto(`${BASE}/projects/${B}`); await page.getByRole("link",{name:"Open sizing calculator"}).first().click(); r.ieeeB_viaProjectPage=await read();
await page.goto(`${BASE}/design-studio?projectId=${B}`); r.studioB=await read();
// client-side nav from project B's page to the top-nav Design Studio link (no projectId)
await page.goto(`${BASE}/tools/ieee-485-battery-sizing?projectId=${A}`); await page.waitForTimeout(2000);
await page.getByRole("link",{name:"Design Studio",exact:true}).first().click(); r.studio_topnav_afterA=await read();
// two tabs: A in tab 1, B in tab 2, then back to tab 1 and reload
const p2=await ctx.newPage(); await p2.goto(`${BASE}/tools/ieee-485-battery-sizing?projectId=${B}`); await p2.waitForTimeout(3000);
await page.goto(`${BASE}/tools/ieee-485-battery-sizing`); r.tab1_noParam_after_tab2B=await read();
// Assistant opened from B: which project is active?
await page.goto(`${BASE}/ai-assistant?projectId=${B}`); await page.waitForTimeout(3000); r.assistantB=await page.evaluate(()=>document.body.innerText.match(/Active project:\s*\n?([^\n]+)/)?.[1]??null);
writeFileSync(`${OUT}/results.json`,JSON.stringify(r,null,2)); console.log(JSON.stringify(r,null,1)); await b.close();
