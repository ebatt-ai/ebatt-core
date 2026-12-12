// QA probe: J6 under WAN-like latency, service worker active vs blocked. Reports stuck opens.
import { chromium } from "@playwright/test";
const BASE=process.env.ZR_BASE??"http://localhost:8788", P=process.env.E2E_ZR_REQS_PROJECT, NAME="ZR Remote Substation 108 VDC";
const b=await chromium.launch({channel:process.env.PW_CHANNEL||undefined}); const out={};
for (const sw of ["allow","block"]) {
  const ctx=await b.newContext({serviceWorkers:sw}); await ctx.addCookies([{name:"ebatt_session",value:process.env.E2E_ZR_SESSION,url:BASE}]);
  const page=await ctx.newPage(); const cdp=await ctx.newCDPSession(page); await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:150,downloadThroughput:1_500_000,uploadThroughput:750_000});
  const times=[];
  for (let i=0;i<20;i++){ await page.goto(`${BASE}/projects`); const row=page.getByRole("link",{name:NAME,exact:true}).first(); await row.waitFor({timeout:20000}); await page.waitForTimeout(1200);
    const t0=Date.now(); await row.click({noWaitAfter:true});
    times.push(await page.waitForURL(`**/projects/${P}`,{timeout:6000}).then(()=>Date.now()-t0).catch(()=>null)); }
  const ctl=await page.evaluate(()=>navigator.serviceWorker.controller?.scriptURL||null);
  out[sw]={controller:ctl, stuck:times.filter(t=>t===null).length, times}; await ctx.close();
}
console.log(JSON.stringify(out)); await b.close();
