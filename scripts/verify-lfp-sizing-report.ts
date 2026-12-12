/**
 * EBATT-913 §8.A Runtime Acceptance — the LFP report a consultant can sign.
 *
 * Leg RA-913a (always, browser-free, CI): the calculator page serves 200 text/html
 * and its server-rendered body still carries the calculator heading.
 *
 * Legs RA-913b..d (only with LFP_REPORT_BROWSER=1; Playwright Chromium against a
 * local Workers preview, Tester-run per the house browser-leg precedent):
 *   b — a seeded row-6 lithium project -> Calculate -> Download PDF -> Draft Report
 *       -> Download Report; the extracted PDF carries the LFP title, `Method LFP-2`,
 *       `Sized by: the current limit`, the scope line, racks 4 / 5, and none of the
 *       six banned generic-lithium tokens.
 *   c — a seeded row-2 project at 5 °C with no cold figure: the PDF carries
 *       `provisional: no cold derate applied; current rating not derated for temperature;
 *       continuous current rating not entered; 1 C assumed`
 *       in the title and the headline.
 *   d — a seeded pre-L2 lithium result: the restored result renders the generic
 *       estimate report (`Battery Type: Lithium-Ion`) and no `LFP-1` / `Sized by`.
 *       It deliberately does NOT press Calculate: a stored result is restored on
 *       hydration, and Calculate would run L2 and mint a block, inverting the leg.
 *
 * A skipped browser leg is NOT an acceptance: with the variable unset the probe
 * prints one NOTE per leg and records no PASS. A missing session cookie, a refused
 * compute, a missing download or an empty extraction is a FAILED leg.
 *
 * What this probe does NOT prove: the Calculation Record and the design-package
 * compiler (covered by the render tests), and production D1/R2 (this is the local
 * preview). The pre-L2 result is derived from the live route and must satisfy
 * `restorableIEEE485Result` (F4), else the seed fails rather than shipping a leg
 * that passes over an empty page.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { clickCalculateAndAssertAccepted } from "../e2e/fixtures/ieee485-compute";
import { extractPdfText, normalizePdfText } from "../e2e/fixtures/pdf-text";
import type { Browser, Download, Locator, Page } from "@playwright/test";

const LABEL = "EBATT-913";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BROWSER = process.env.LFP_REPORT_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const CALC_PATH = "/api/v1/calculate/ieee485";
const PAGE_MARKER = "IEEE 485 Battery Sizing Calculator";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
const BANNED = /Peukert|Efficiency|Max DoD|IEEE\s*485|Lithium-Ion|electrolyte/i;

const VISIBLE_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 45_000;

const ROW6_ID = "913e0000-0000-4000-8000-000000000003";
const ROW2_COLD_ID = "913e0000-0000-4000-8000-000000000004";
const PRE_L2_ID = "913e0000-0000-4000-8000-000000000005";
const PROJECT_IDS = [ROW6_ID, ROW2_COLD_ID, PRE_L2_ID] as const;

const ROW6_LOADS = JSON.stringify({
  presetId: null,
  steps: [
    { durationMinutes: 60, loadKw: 1.152, label: "RA-913 row 6 step 1" },
    { durationMinutes: 1, loadKw: 34.56, label: "RA-913 row 6 step 2" },
  ],
});
const ROW2_LOADS = JSON.stringify({
  presetId: null,
  steps: [
    { durationMinutes: 480, loadKw: 2.304, label: "RA-913 row 2 step 1" },
    { durationMinutes: 1, loadKw: 13.824, label: "RA-913 row 2 step 2" },
  ],
});
const ROW2_COLD_TEMPERATURE = JSON.stringify({ min: 5, max: 5 });

/** Every required number `restorableIEEE485Result` reads (calculator-hydrate.ts). */
const RESULT_NUMBER_KEYS = [
  "uncorrectedCellSize", "temperatureFactor", "designMargin", "agingFactor",
  "requiredCellCapacity", "cellsInSeries", "stringCapacity", "energyCapacity",
  "worstCasePeriod", "maxCumulativeCellSize", "totalDurationHours", "peakCurrent",
  "avgCurrent", "peakToAverageRatio", "worstCaseKt", "worstCaseKtPeriod",
  "effectiveEfficiency", "tempMarginAdjustment",
] as const;
const PERIOD_NUMBER_KEYS = [
  "periodNumber", "startTime", "endTime", "duration", "loadAtStart", "loadAtEnd",
  "loadChange", "timeToEnd", "Kt", "cellSizeContribution", "cumulativeCellSize",
] as const;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** The first reason the derived result would not restore, or null. F4: never ship a vacuous leg. */
function restorableFailure(result: Json): string | null {
  for (const key of RESULT_NUMBER_KEYS) {
    if (!isFiniteNumber(result[key])) return `missing numeric ${key}`;
  }
  if (!(isFiniteNumber(result.requiredCellCapacity) && result.requiredCellCapacity > 0)) {
    return "requiredCellCapacity is not positive";
  }
  if (typeof result.subHourFloorApplied !== "boolean") return "subHourFloorApplied is not boolean";
  const stringArrays = ["warnings", "complianceNotes"] as const;
  for (const key of stringArrays) {
    const value = result[key];
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
      return `${key} is not a string[]`;
    }
  }
  const periods = result.periods;
  if (!Array.isArray(periods)) return "periods is not an array";
  for (const [index, period] of periods.entries()) {
    if (!isRecord(period)) return `periods[${index}] is not an object`;
    for (const key of PERIOD_NUMBER_KEYS) {
      if (!isFiniteNumber(period[key])) return `periods[${index}].${key} is not numeric`;
    }
    const active = period.activeLoads;
    if (!Array.isArray(active) || !active.every((entry) => typeof entry === "string")) {
      return `periods[${index}].activeLoads is not a string[]`;
    }
    if (typeof period.ktFloorApplied !== "boolean") {
      return `periods[${index}].ktFloorApplied is not boolean`;
    }
  }
  return null;
}

/** A JSON string as one or more `||`-joined SQL literals (sqlLit caps one value at 4096 chars). */
function sqlJson(value: string): string {
  const CHUNK = 3500;
  const chunks: string[] = [];
  for (let at = 0; at < value.length; at += CHUNK) chunks.push(value.slice(at, at + CHUNK));
  return chunks.map((chunk) => sqlLit(chunk)).join(" || ");
}

function cleanup(): void {
  const ids = PROJECT_IDS.map((id) => sqlLit(id)).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${ids});
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${ids}));
DELETE FROM doc_register WHERE project_id IN (${ids});
DELETE FROM project_contexts WHERE id IN (${ids});`);
}

/** POST the row-2 loads and strip the LFP block, giving a genuine pre-L2 result. */
async function derivePreL2Result(): Promise<string> {
  const response = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { cookie: COOKIE, "content-type": "application/json" },
      body: JSON.stringify({
        loads: [
          { id: 1, type: "dc", power: 2.304, current: 0, startTime: 0, endTime: 480, duration: 480, powerFactor: 1, inverterEfficiency: 1, description: "RA-913 pre-L2 step 1" },
          { id: 2, type: "dc", power: 13.824, current: 0, startTime: 480, endTime: 481, duration: 1, powerFactor: 1, inverterEfficiency: 1, description: "RA-913 pre-L2 step 2" },
        ],
        batteryType: "lithium",
        temperature: 25,
        systemVoltage: 115.2,
        lithium: { cellsInSeries: 36 },
      }),
    },
    { timeoutMs: TIMEOUT_MS, label: `${LABEL} pre-L2 derive POST` },
  );
  if (response.status !== 200) {
    throw new Error(`derive POST returned HTTP ${response.status}: ${response.text.slice(0, 300)}`);
  }
  const envelope = JSON.parse(response.text) as { success?: boolean; result?: unknown };
  if (envelope.success !== true || !isRecord(envelope.result)) {
    throw new Error(`derive POST envelope was not a success result: ${response.text.slice(0, 300)}`);
  }
  const result: Json = { ...envelope.result };
  delete result.lithiumSizing;
  result.sizingProvenance = "out-of-scope-chemistry";
  const failure = restorableFailure(result);
  if (failure !== null) throw new Error(`the derived pre-L2 result would not restore: ${failure}`);
  return JSON.stringify(result);
}

async function seed(): Promise<void> {
  cleanup();
  const preL2 = await derivePreL2Result();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, created_at, updated_at, system_voltage_v, chemistry_preference, temperature_range_json, load_profile_json, ieee485_result_json)
VALUES
  (${sqlLit(ROW6_ID)}, 'ebatt', ${sqlLit(FIXTURE.userId)}, 'RA-913 row 6', 'battery', 'RA913R6', datetime('now'), datetime('now'), 115.2, 'LiFePO4', NULL, ${sqlJson(ROW6_LOADS)}, NULL),
  (${sqlLit(ROW2_COLD_ID)}, 'ebatt', ${sqlLit(FIXTURE.userId)}, 'RA-913 row 2 cold', 'battery', 'RA913R2', datetime('now'), datetime('now'), 115.2, 'LiFePO4', ${sqlJson(ROW2_COLD_TEMPERATURE)}, ${sqlJson(ROW2_LOADS)}, NULL),
  (${sqlLit(PRE_L2_ID)}, 'ebatt', ${sqlLit(FIXTURE.userId)}, 'RA-913 pre-L2', 'battery', 'RA913PRE', datetime('now'), datetime('now'), 115.2, 'LiFePO4', NULL, ${sqlJson(ROW2_LOADS)}, ${sqlJson(preL2)});`);
}

/** A regex matching a rendered phrase across renderer whitespace and hyphen breaks. */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase.trim().split(/\s+/).map((w) => Array.from(w).map(escape).join("(?:-\\s*)?"));
  return new RegExp(words.join("\\s*"));
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function poll(predicate: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate().catch(() => false)) return true;
    await sleep(250);
  }
  return false;
}

async function waitForCount(page: Page, selector: string, count: number): Promise<void> {
  const ok = await poll(async () => (await page.locator(selector).count()) === count, VISIBLE_TIMEOUT_MS);
  if (!ok) throw new Error(`${selector} did not reach ${count} rows within ${VISIBLE_TIMEOUT_MS} ms`);
}

async function waitForEnabled(locator: Locator, what: string): Promise<void> {
  const ok = await poll(async () => (await locator.isVisible()) && (await locator.isEnabled()), VISIBLE_TIMEOUT_MS);
  if (!ok) throw new Error(`${what} did not become visible+enabled within ${VISIBLE_TIMEOUT_MS} ms`);
}

async function downloadDraftReport(page: Page): Promise<Download> {
  const downloadButton = page.getByRole("button", { name: "Download PDF" });
  await waitForEnabled(
    downloadButton,
    "Download PDF (gated on authentication.isAuthenticated — is E2E_SESSION_COOKIE accepted?)",
  );
  await downloadButton.click();

  const draft = page.getByText("Draft Report", { exact: true });
  await draft.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS });
  try {
    await draft.click({ timeout: 15_000 });
  } catch {
    // F3: the heading may not be the clickable target; click its tier card.
    await draft.locator("..").click({ timeout: VISIBLE_TIMEOUT_MS });
  }

  const confirm = page.getByRole("button", { name: /Download Report/i });
  await waitForEnabled(confirm, "Download Report");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    confirm.click(),
  ]);
  return download;
}

async function openProjectPage(browser: Browser, projectId: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
  });
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: BASE_URL }]);
  const page = await context.newPage();
  await page.goto(`${BASE_URL}${PAGE_PATH}?projectId=${projectId}`);
  await waitForCount(page, 'input[id^="load-power-"]', 2);
  return { page, close: () => context.close() };
}

async function pdfText(download: Download): Promise<string> {
  return normalizePdfText(await extractPdfText(download));
}

async function browserLegRow6(browser: Browser): Promise<LegVerdict> {
  const { page, close } = await openProjectPage(browser, ROW6_ID);
  try {
    await clickCalculateAndAssertAccepted(page);
    const text = await pdfText(await downloadDraftReport(page));
    const failures: string[] = [];
    if (!tolerant("Lithium iron phosphate (LFP) battery sizing, standby duty").test(text)) {
      failures.push("LFP title missing");
    }
    if (!text.includes("Method LFP-2")) failures.push("Method LFP-2 missing");
    if (!text.includes("Sized by: the current limit")) failures.push("Sized by: the current limit missing");
    if (!tolerant("Sizes one standby discharge from full charge").test(text)) failures.push("scope line missing");
    if (!tolerant("Racks required: 4").test(text)) failures.push("Racks required: 4 missing");
    if (!tolerant("installed: 5").test(text)) failures.push("installed: 5 missing");
    const banned = text.match(BANNED);
    if (banned) failures.push(`banned token "${banned[0]}" present`);
    return failures.length === 0 ? null : failures.join("; ");
  } finally {
    await close();
  }
}

async function browserLegCold(browser: Browser): Promise<LegVerdict> {
  const { page, close } = await openProjectPage(browser, ROW2_COLD_ID);
  try {
    await clickCalculateAndAssertAccepted(page);
    const text = await pdfText(await downloadDraftReport(page));
    const want =
      "provisional: no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
    return tolerant(want).test(text)
      ? null
      : `the PDF carries no ${JSON.stringify(want)}`;
  } finally {
    await close();
  }
}

async function browserLegPreL2(browser: Browser): Promise<LegVerdict> {
  const { page, close } = await openProjectPage(browser, PRE_L2_ID);
  try {
    // RA-913d deliberately does NOT press Calculate: the stored result is restored
    // on hydration, and Calculate would run L2 and mint a block.
    const text = await pdfText(await downloadDraftReport(page));
    const failures: string[] = [];
    if (!tolerant("Battery Sizing Report (generic estimate)").test(text)) failures.push("generic estimate title missing");
    if (!tolerant("Battery Type: Lithium-Ion").test(text)) failures.push("Battery Type: Lithium-Ion missing");
    if (text.includes("LFP-1")) failures.push("LFP-1 present");
    if (text.includes("Sized by")) failures.push("Sized by present");
    return failures.length === 0 ? null : failures.join("; ");
  } finally {
    await close();
  }
}

async function browserLegs(probe: Probe): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await probe.leg("913b", () => browserLegRow6(browser));
    await probe.leg("913c", () => browserLegCold(browser));
    await probe.leg("913d", () => browserLegPreL2(browser));
  } finally {
    await browser.close();
  }
}

async function pageLeg(): Promise<LegVerdict> {
  const response = await probeFetch(
    `${BASE_URL}${PAGE_PATH}`,
    { method: "GET", headers: { cookie: COOKIE } },
    { timeoutMs: TIMEOUT_MS, label: `${LABEL} GET ${PAGE_PATH}` },
  );
  const type = response.headers.get("content-type") ?? "";
  const ok = response.status === 200 && type.includes("text/html") && response.text.includes(PAGE_MARKER);
  return ok
    ? null
    : `GET ${PAGE_PATH}: HTTP ${response.status}, content-type "${type}", body contains "${PAGE_MARKER}"=${String(response.text.includes(PAGE_MARKER))}`;
}

async function main(): Promise<void> {
  const probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A LFP report probe against ${BASE_URL}`);
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("913-setup", `refusing non-local target ${host}: this probe seeds local D1 and drives a preview`);
    probe.finish();
    return;
  }

  try {
    await probe.leg("913a", pageLeg);
    if (BROWSER) {
      try {
        await seed();
        await browserLegs(probe);
      } finally {
        cleanup();
      }
    } else {
      console.log("NOTE  RA-913b..d skipped: set LFP_REPORT_BROWSER=1 (Playwright Chromium, local preview) to run them");
    }
  } catch (error) {
    probe.fail("913-setup", errorText(error));
  }
  probe.finish();
}

if (process.argv[1] && /verify-lfp-sizing-report(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-913 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
