/**
 * EBATT-788 §8.A Runtime Acceptance — the worksheet's "Kt" column is K_t in hours (PRD Z3, OD-2).
 *
 * The duty-cycle worksheet used to print the engine's capacity fraction under "Kt", so an engineer
 * who multiplied ΔI by it did not get the printed term (10 A for 481 min printed `1.000` beside a
 * term of `80.17`). Every worksheet now prints Kt (h) = (timeToEnd / 60) / fraction through
 * src/lib/calculations/shared/kt-hours.ts, so ΔI × Kt (h) is the term to within rounding. The
 * engine is unchanged.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/3450-ebatt-788-kt-hours.sh` runs this in CI). One
 * cookie-free POST /api/v1/calculate/ieee485 of the fact-8 profile (1.25 kW for 0–480 min, 3.75 kW
 * for 480–481 min, VRLA, 25 °C, 15 % margin, 125 V):
 *   RA-788a  200, success, requiredCellCapacity 119, worstCasePeriod 2, two periods,
 *            uncorrectedCellSize 82.661677 (the pre-change figure: the engine did not move).
 *   RA-788b  the engine's own values are untouched: fractions 1 and 0.1336, timeToEnd 481 and 1,
 *            ΔI 10 and 20, worstCaseKt 1 in period 1.
 *   RA-788c  ΔI × the printed Kt (h) reads as the printed term on both rows (strict rule), and the
 *            rows print 8.01667 / 80.17 and 0.12475 / 2.50.
 *   RA-788d  falsifier: the same rule on the old 3-dp fraction print rejects period 1.
 *   RA-788e  worstCaseKtHours(result) is period 1 at 8.01667 h.
 *   RA-788f  the three worksheet sources (Cosmic, Legacy, the paid PDF) print through the helper and
 *            none prints `period.Kt.toFixed(`: the leg that fails on a revert.
 *
 * KTHOURS_BROWSER=1 (Tester-run; CI has no Chromium). PW_CHANNEL=chrome uses the system Chrome.
 *   RA-788B1 Cosmic: Switchgear + 125 V (125 V is only in the switchgear list), the two loads by
 *            hand, Calculate. The worksheet heads a column exactly `Kt (h)`, none exactly `Kt`, and
 *            its rows read +10.0 / 8.01667 / 80.17 and +20.0 / 0.12475 / 2.50.
 *   RA-788B2 Legacy (cookie ui=legacy): Calculate on the default row. A `Kt (h)` column, at least
 *            one in-section row, and the general rule on every in-section row.
 * RA-788a–f import the helper, so they stay green if a component stops calling it; RA-788f reads
 * the sources, and B1/B2 are the only rendered proof of the screens (operator amendment 7).
 *
 * NEVER SELF-SKIPS. The browser legs FAIL without E2E_SESSION_COOKIE. A leg whose prerequisite
 * failed is recorded FAIL naming it. FAIL details carry HTTP status and scalars only, never a
 * response body (EBATT-720 lesson).
 *
 * WRITES. One anon_calc_quota row under a fresh anonymous id per cookie-free POST: probeFetch has
 * no cookie jar, so the POST mints its own anon id and spends one of its own free uses. retries: 0,
 * because a retry would spend a second use of the same id.
 *
 * Preview routes-stripped, as CI does (`node scripts/preview-local.mjs --config-only`, then
 * `npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788`). With the production
 * routes the Worker sees Host ebatt.ai, and the browser's Calculate POST gets 403 (session origin).
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-788-kt-hours
 *        eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        KTHOURS_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-788-kt-hours
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { KT_HOURS_HEADER, formatKtHours, worstCaseKtHours } from "../src/lib/calculations/shared/kt-hours";
import type { DutyCyclePeriod } from "../src/lib/calculations/shared/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.KTHOURS_BROWSER === "1";
const LABEL = "ebatt-788";

const SYSTEM_VOLTAGE = 125;
const WATTS_PER_KW = 1000;
const CALCULATE_PATH = "/api/v1/calculate/ieee485";
const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const EXPECTED_REQUIRED_AH = 119;
const EXPECTED_UNCORRECTED_AH = 82.661677;
const UNCORRECTED_TOLERANCE_AH = 5e-5;
/** Half a unit in the last printed place of the term (2 dp) and of Kt (h) (5 dp, amendment 3). */
const KT_ROUNDING_AH = 0.005;
const KT_HOURS_HALF_UNIT = 0.000005;
/** Half a unit of ΔI's 1-dp print, per hour of Kt (h) (the general rule, spec §7). */
const DELTA_I_HALF_UNIT = 0.05;
/** Floating-point slack on a bound that the printed figures can meet exactly. */
const FLOAT_SLACK = 1e-9;
const UI_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;
/** Row 1 and row 2 as RA-788c and RA-788B1 read them: ΔI, Kt (h), term. */
const EXPECTED_ROWS = [
  { deltaI: "+10.0", kt: "8.01667", term: "80.17" },
  { deltaI: "+20.0", kt: "0.12475", term: "2.50" },
] as const;
const WORKSHEETS = [
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  "src/components/tools/IEEE485PDFReport.tsx",
] as const;
const HELPER_CALL = "formatKtHours(period.Kt, period.timeToEnd)";
const OLD_PRINT = "period.Kt.toFixed(";

// Untyped wire JSON: legs read optional paths and report scalars.
type Json = Record<string, any>;

const probe = createProbe("EBATT-788");

/** One duty-cycle step in wire form (verify-ebatt-415-section-method-runtime.ts:85-98). */
function step(id: number, powerKw: number, startTime: number, endTime: number): Json {
  return {
    id, type: "dc", power: powerKw, current: (powerKw * WATTS_PER_KW) / SYSTEM_VOLTAGE,
    startTime, endTime, duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 1,
    description: `${powerKw} kW [${startTime},${endTime}]`,
  };
}

/** RA-788a: the engine result of the fact-8 profile, or null (the leg records why). */
async function calculate(): Promise<Json | null> {
  let out: Json | null = null;
  await probe.leg("788a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      `${BASE_URL}${CALCULATE_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          loads: [step(1, 1.25, 0, 480), step(2, 3.75, 480, 481)],
          batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: SYSTEM_VOLTAGE,
        }),
      },
      { retries: 0, label: `${LABEL} 788a` },
    );
    let json: Json | null = null;
    try { json = JSON.parse(res.text) as Json; } catch { json = null; }
    const r = json?.result;
    if (res.status !== 200 || json?.success !== true || !r) return `calculate → ${res.status}, success ${json?.success}, result ${typeof r}`;
    const periods = Array.isArray(r.periods) ? r.periods.length : -1;
    const uncorrected = Number(r.uncorrectedCellSize);
    const ok = r.requiredCellCapacity === EXPECTED_REQUIRED_AH && r.worstCasePeriod === 2 && periods === 2 &&
      Math.abs(uncorrected - EXPECTED_UNCORRECTED_AH) < UNCORRECTED_TOLERANCE_AH;
    if (!ok) return `required ${r.requiredCellCapacity}, worstCasePeriod ${r.worstCasePeriod}, periods ${periods}, uncorrected ${uncorrected}`;
    out = r as Json;
    return null;
  });
  return out;
}

/** RA-788b: the engine's stored values, which OD-2 does not change. */
function engineUntouched(r: Json): void {
  const [p1, p2] = r.periods as DutyCyclePeriod[];
  const ok = p1.Kt === 1 && p2.Kt === 0.1336 && p1.timeToEnd === 481 && p2.timeToEnd === 1 &&
    p1.loadChange === 10 && p2.loadChange === 20 && r.worstCaseKt === 1 && r.worstCaseKtPeriod === 1;
  probe.check("788b", ok, `Kt ${p1.Kt}/${p2.Kt}, timeToEnd ${p1.timeToEnd}/${p2.timeToEnd}, ΔI ${p1.loadChange}/${p2.loadChange}, worstCaseKt ${r.worstCaseKt} in P${r.worstCaseKtPeriod}`);
}

/** The strict rule on one row's printed strings; null when ΔI × Kt (h) reads as the term. */
function printedRowAgrees(where: string, deltaI: string, kt: string, term: string): string | null {
  const product = Number(deltaI) * Number(kt);
  if (product.toFixed(2) !== term) return `${where}: ${deltaI} × ${kt} = ${product.toFixed(4)}, term ${term}`;
  const bound = KT_ROUNDING_AH + KT_HOURS_HALF_UNIT * Math.abs(Number(deltaI));
  return Math.abs(product - Number(term)) <= bound + FLOAT_SLACK ? null : `${where}: |Δ| over ${bound}`;
}

/** The three printed cells of an engine period, as every worksheet prints them. */
function printRow(p: DutyCyclePeriod, kt: string): { deltaI: string; kt: string; term: string } {
  return { deltaI: `${p.loadChange > 0 ? "+" : ""}${p.loadChange.toFixed(1)}`, kt, term: p.cellSizeContribution.toFixed(2) };
}

/** RA-788c, RA-788d and RA-788e on the engine result. */
function productLegs(r: Json): void {
  const periods = r.periods as DutyCyclePeriod[];
  const rows = periods.map((p) => printRow(p, formatKtHours(p.Kt, p.timeToEnd)));
  const problems = rows.map((row, i) => printedRowAgrees(`P${i + 1}`, row.deltaI, row.kt, row.term)).filter((v) => v !== null);
  const printed = rows.every((row, i) => row.deltaI === EXPECTED_ROWS[i].deltaI && row.kt === EXPECTED_ROWS[i].kt && row.term === EXPECTED_ROWS[i].term);
  probe.check("788c", problems.length === 0 && printed, `${problems.join("; ") || "rule holds"}; rows ${rows.map((x) => `${x.deltaI}/${x.kt}/${x.term}`).join(", ")}`);

  const old = printRow(periods[0], periods[0].Kt.toFixed(3));
  const oldVerdict = printedRowAgrees("P1 (old print)", old.deltaI, old.kt, old.term);
  probe.check("788d", oldVerdict !== null, oldVerdict ?? `the old print ${old.kt} was accepted, so RA-788c cannot fail`);

  const w = worstCaseKtHours(r);
  const hours = w.kind === "hours" ? w.hours.toFixed(5) : w.kind;
  probe.check("788e", w.kind === "hours" && w.period === 1 && hours === EXPECTED_ROWS[0].kt, `worstCaseKtHours ${w.kind}, period ${w.kind === "hours" ? w.period : "-"}, hours ${hours}`);
}

/** RA-788f: each worksheet source prints through the helper and never the old fraction. */
function sourceLeg(): void {
  const problems: string[] = [];
  for (const rel of WORKSHEETS) {
    let src = "";
    try { src = readFileSync(join(process.cwd(), rel), "utf8"); } catch (err) { problems.push(`${rel} unreadable: ${errorText(err)}`); continue; }
    if (!src.includes(HELPER_CALL)) problems.push(`${rel} lacks ${HELPER_CALL}`);
    if (!src.includes("KT_HOURS_HEADER")) problems.push(`${rel} lacks KT_HOURS_HEADER`);
    if (src.includes(OLD_PRINT)) problems.push(`${rel} still contains ${OLD_PRINT}`);
  }
  probe.check("788f", problems.length === 0, problems.join("; ") || `${WORKSHEETS.length} sources print through the helper`);
}

type Page = import("@playwright/test").Page;
interface Worksheet { heads: string[]; rows: string[][] }

/**
 * Reads the worksheet table in the page. A string, not a function: tsx (esbuild keepNames) wraps a
 * named inner function in `__name()`, which the page does not define (ReferenceError).
 */
const READ_WORKSHEET_JS = `(() => {
  const squash = (el) => (el.textContent || "").replace(/\\s+/g, " ").trim();
  const table = Array.from(document.querySelectorAll("table")).find((t) => ((t.querySelector("thead") || {}).textContent || "").includes("Section term (Ah)"));
  if (!table) return null;
  const rows = Array.from(table.querySelectorAll("tbody tr")).map((tr) => Array.from(tr.querySelectorAll("td")).map(squash));
  return { heads: Array.from(table.querySelectorAll("thead th")).map(squash), rows };
})()`;

/** Polls for the worksheet table (the one whose thead holds "Section term (Ah)"); null on timeout. */
async function readWorksheet(page: Page): Promise<Worksheet | null> {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const sheet = (await page.evaluate(READ_WORKSHEET_JS)) as Worksheet | null;
    if (sheet && sheet.rows.length > 0) return sheet;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return null;
}

/** Each row's ΔI, Kt (h) and term cells, located by header index; a string when a header is missing. */
function columns(sheet: Worksheet): Array<{ deltaI: string; kt: string; term: string }> | string {
  const at = (name: string): number => sheet.heads.indexOf(name);
  const [d, k, t] = [at("ΔI (A)"), at(KT_HOURS_HEADER), at("Section term (Ah)")];
  if (d < 0 || k < 0 || t < 0) return `headers ${JSON.stringify(sheet.heads)}`;
  if (sheet.heads.includes("Kt")) return "a header reads exactly Kt";
  return sheet.rows.map((cells) => ({ deltaI: cells[d] ?? "", kt: cells[k] ?? "", term: cells[t] ?? "" }));
}

/** RA-788B1: Cosmic, the fact-8 profile entered by hand. */
async function cosmicLeg(page: Page): Promise<void> {
  await probe.leg("788B1", async (): Promise<LegVerdict> => {
    await page.goto(PAGE_PATH);
    // 125 V is only in the switchgear industry's list (constants-public.ts), so industry first.
    await page.locator("#industry-select").selectOption("switchgear");
    await page.locator("#voltage-select").selectOption(String(SYSTEM_VOLTAGE));
    await page.locator('[id^="load-power-"]').first().fill("1.25");
    await page.locator('[id^="load-end-"]').first().fill("480");
    await page.getByRole("button", { name: "+ Add Load" }).click();
    // End before Start: the End input's `min` is the row's Start.
    await page.locator('[id^="load-end-"]').nth(1).fill("481");
    await page.locator('[id^="load-start-"]').nth(1).fill("480");
    await page.locator('[id^="load-power-"]').nth(1).fill("3.75");
    await page.getByRole("button", { name: "Calculate Battery Capacity" }).click();
    const sheet = await readWorksheet(page);
    if (!sheet) return "no worksheet with a Section term (Ah) header";
    const rows = columns(sheet);
    if (typeof rows === "string") return rows;
    if (rows.length !== EXPECTED_ROWS.length) return `${rows.length} worksheet row(s)`;
    const wrong = rows.filter((row, i) => row.deltaI !== EXPECTED_ROWS[i].deltaI || row.kt !== EXPECTED_ROWS[i].kt || row.term !== EXPECTED_ROWS[i].term);
    if (wrong.length > 0) return `rows read ${rows.map((x) => `${x.deltaI}/${x.kt}/${x.term}`).join(", ")}`;
    const problems = rows.map((row, i) => printedRowAgrees(`row ${i + 1}`, row.deltaI, row.kt, row.term)).filter((v) => v !== null);
    return problems.length === 0 ? null : problems.join("; ");
  });
}

/** RA-788B2: Legacy, the default load row; the general rule on every in-section row. */
async function legacyLeg(page: Page): Promise<void> {
  await probe.leg("788B2", async (): Promise<LegVerdict> => {
    await page.goto(PAGE_PATH);
    const ui = await page.locator("html").getAttribute("data-ui");
    if (ui !== "legacy") return `html[data-ui] is ${ui}, so this would re-test Cosmic`;
    await page.getByRole("button", { name: "Calculate Battery Capacity" }).click();
    const sheet = await readWorksheet(page);
    if (!sheet) return "no worksheet with a Section term (Ah) header";
    const rows = columns(sheet);
    if (typeof rows === "string") return rows;
    const inSection = rows.filter((row) => row.kt !== "—");
    if (inSection.length === 0) return "no in-section row (every Kt (h) cell is a dash)";
    const problems = inSection.filter((row) => {
      const [deltaI, kt, term] = [Number(row.deltaI), Number(row.kt), Number(row.term)];
      const bound = DELTA_I_HALF_UNIT * kt + KT_HOURS_HALF_UNIT * Math.abs(deltaI) + KT_ROUNDING_AH;
      return !(Math.abs(deltaI * kt - term) <= bound + FLOAT_SLACK);
    });
    return problems.length === 0 ? null : `rule fails on ${problems.map((x) => `${x.deltaI}/${x.kt}/${x.term}`).join(", ")}`;
  });
}

async function browserLegs(): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const session = { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL };
    const cosmic = await browser.newContext({ baseURL: BASE_URL });
    await cosmic.addCookies([session]);
    await cosmicLeg(await cosmic.newPage());
    const legacy = await browser.newContext({ baseURL: BASE_URL });
    await legacy.addCookies([session, { name: "ui", value: "legacy", url: BASE_URL }]);
    await legacyLeg(await legacy.newPage());
  } finally {
    await browser.close();
  }
}

function failAll(ids: string[], detail: string): void {
  for (const leg of ids) probe.fail(leg, detail);
}

async function main(): Promise<void> {
  console.log(`EBATT-788 §8.A Kt (h) worksheet column against ${BASE_URL}${BROWSER ? " (KTHOURS_BROWSER=1)" : ""}`);
  const result = await calculate();
  if (result === null) failAll(["788b", "788c", "788d", "788e"], "no result (RA-788a failed)");
  else {
    engineUntouched(result);
    productLegs(result);
  }
  sourceLeg();
  if (BROWSER && SESSION === "") failAll(["788B1", "788B2"], "E2E_SESSION_COOKIE is not set (run scripts/seed-runtime-acceptance-e2e.ts); this probe never skips");
  else if (BROWSER) await browserLegs();
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-788 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
