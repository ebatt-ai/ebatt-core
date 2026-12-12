// QA probe (not a test): J12 — 390 px width for the J1/J5/J6/J9 surfaces: horizontal overflow + key control visibility.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const BASE="http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j12";
mkdirSync(OUT,{recursive:true});
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined});
const ctx=await b.newContext({viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true});
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); const r={};
const pages={library:"/projects", project:`/projects/${P}`, assistant:`/ai-assistant?projectId=${P}`, studio:`/design-studio?projectId=${P}`};
for (const [k,u] of Object.entries(pages)) {
  await page.goto(BASE+u); await page.waitForLoadState("networkidle"); await page.waitForTimeout(3000);
  r[k]=await page.evaluate(()=>{ const vw=innerWidth; const wide=[...document.querySelectorAll("body *")].filter(e=>{const x=e.getBoundingClientRect(); return x.right>vw+1 && x.width>0 && getComputedStyle(e).position!=="fixed";}).slice(0,6).map(e=>e.tagName+"."+String(e.className).split(" ").slice(0,2).join(".")+" right="+Math.round(e.getBoundingClientRect().right));
    const vis=(re)=>[...document.querySelectorAll("a,button,input[type=file]")].filter(e=>re.test(e.textContent||e.getAttribute("aria-label")||"")).map(e=>{const x=e.getBoundingClientRect(); return {t:(e.textContent||"").trim().slice(0,30), inView:x.left>=0&&x.right<=vw, w:Math.round(x.width), h:Math.round(x.height)};}).slice(0,4);
    return {scrollW:document.documentElement.scrollWidth, vw, overflow:document.documentElement.scrollWidth>vw, offenders:wide, open:vis(/^Open$|Opening/), docset:vis(/document set|Compile package/), upload:[...document.querySelectorAll('button[aria-label*="ttach"],button[aria-label*="pload"]')].length, generate:vis(/Generate Layout/)}; });
  await page.screenshot({path:`${OUT}/${k}.png`,fullPage:false});
}
writeFileSync(`${OUT}/results.json`,JSON.stringify(r,null,2)); console.log(JSON.stringify(r,null,1)); await b.close();
