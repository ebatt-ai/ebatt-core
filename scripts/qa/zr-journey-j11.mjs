// QA probe (not a test): J11 — does the Assistant, opened from a project, use that project's saved data?
// Sends a fixed sequence of prompts and saves each reply for re-ask counting.
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const BASE=process.env.ZR_BASE??"http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, OUT="docs/qa/2026-09-29-zero-reentry-evidence/j11";
mkdirSync(OUT,{recursive:true});
const PROMPTS=[
  "Size the battery for this project per IEEE 485.",
  "Recommend batteries for this project.",
  "Calculate the hydrogen ventilation requirement for this project's battery room.",
  "Prepare a quote request for the selected battery.",
];
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const ctx=await b.newContext({viewport:{width:1280,height:1000}});
await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
const page=await ctx.newPage(); await page.goto(`${BASE}/ai-assistant?projectId=${P}`); await page.waitForLoadState("networkidle");
const fresh=page.getByRole("button",{name:"Start fresh"}); if (await fresh.count()) await fresh.click();
const replies=[];
for (const [i,prompt] of PROMPTS.entries()) {
  const before=(await page.locator("main").innerText()).length;
  const box=page.locator("textarea").last(); await box.fill(prompt); await box.press("Enter");
  await page.waitForTimeout(4000);
  await page.getByRole("button",{name:"Stop"}).waitFor({state:"detached",timeout:180_000}).catch(()=>{});
  await page.waitForTimeout(2000);
  const txt=(await page.locator("main").innerText()).slice(before);
  replies.push({prompt, reply:txt}); writeFileSync(`${OUT}/reply-${i+1}.txt`, `PROMPT: ${prompt}\n\n${txt}`);
  await page.screenshot({path:`${OUT}/reply-${i+1}.png`, fullPage:true});
}
writeFileSync(`${OUT}/replies.json`,JSON.stringify(replies,null,2)); console.log("done", replies.map(r=>r.reply.length)); await b.close();
