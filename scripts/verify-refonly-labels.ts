/**
 * EBATT-937 §8.A Runtime Acceptance — the IEEE 485-scoped report says, beside
 * Temperature Margin (§2.1) and System Efficiency (§2.3), the same
 * reference-only sentence §1.2 Peukert already carries; the printed numbers and
 * the Calculation Record's `(reference only)` tag are unchanged.
 *
 * Leg RA-5140a (always, browser-free, production-safe, CI): the calculator page
 * serves 200 text/html and one anonymous POST to the calculate route with the
 * frozen-corpus case returns the shipped result — 120 Ah, 24 cells in series,
 * tempMarginAdjustment 1, effectiveEfficiency 0.95. This is the real Workers
 * path the report reads, and the "sized Ah is unchanged" half of the gate.
 *
 * Leg RA-5140b (only with REFONLY_LABELS_BROWSER=1; Tester-run on a local
 * preview): enter the same VRLA case in the form, Calculate, download the Draft
 * Report, extract its text. Each of the three slices (Peukert / Temperature
 * Margin / System Efficiency) carries REFERENCE_ONLY_NOTE, the note occurs
 * exactly three times, and the text still carries `Peukert Number (n) = 1.1500`,
 * `Temperature Margin = 1.0000`, `Effective Efficiency = 95.0%`.
 *
 * Leg RA-5140c (only with REFONLY_LABELS_BROWSER=1; Tester-run on a local
 * preview): the same signed-in context downloads the Calculation Record; the
 * extracted text carries `Effective Efficiency (reference only)` and `95.0%`.
 *
 * A skipped browser leg is NOT an acceptance: with the variable unset the probe
 * prints one NOTE and records no PASS for b/c. A missing session, a refused
 * compute, a failed download or an empty extraction is a FAILED leg.
 *
 * Both the report (`Download PDF`) and the record controls are gated on
 * `authentication.isAuthenticated`, so both browser contexts carry the shared
 * `seed-runtime-acceptance-e2e` session cookie (Tester seeds local D1 first).
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-refonly-labels.ts
 *        REFONLY_LABELS_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-refonly-labels.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { extractPdfText, normalizePdfText } from "../e2e/fixtures/pdf-text";
import { REFERENCE_ONLY_NOTE } from "../src/lib/calculations/shared/reference-only-parameters";
import type { Download, Locator, Page } from "@playwright/test";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PAGE = "/tools/ieee-485-battery-sizing";
const CALC = "/api/v1/calculate/ieee485";
const BROWSER = process.env.REFONLY_LABELS_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;
const SETTLE_TIMEOUT_MS = 45_000;

const PEEKERT_TITLE = "1.2 Peukert Number";
const CAPACITY_TITLE = "2. Capacity Adjustment Factors";
const TEMP_MARGIN_TITLE = "2.1 Temperature Margin";
const AGING_TITLE = "2.2 Aging Factor";
const EFFICIENCY_TITLE = "2.3 System Efficiency";
const DESIGN_MARGIN_TITLE = "2.4 Design Margin";

const probe = createProbe("EBATT-937 §8.A reference-only labels");

/** The frozen-corpus case: one 0.5 kW DC load over 0–480 min at 48 V, 25 °C, margin 1.15. */
const BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 0.5,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
    },
  ],
  batteryType: "vrla",
  systemVoltage: 48,
  temperature: 25,
  designMargin: 1.15,
} as const;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads `path` out of `value`, or `undefined` when any step is absent. */
function at(value: unknown, ...path: string[]): unknown {
  let cursor: unknown = value;
  for (const key of path) {
    if (!isRecord(cursor)) return undefined;
    cursor = cursor[key];
  }
  return cursor;
}

const describeValue = (value: unknown): string => JSON.stringify(value) ?? String(value);

/** One-line mismatch, naming the path and the observed value (log-size discipline). */
function mismatch(path: string, actual: unknown, expected: unknown): string {
  return `${path} is ${describeValue(actual)}; expected ${describeValue(expected)}`;
}

/** Poll a locator until it is visible and enabled, or throw after `VALUE_TIMEOUT_MS`. */
async function waitForEnabled(locator: Locator, what: string): Promise<void> {
  const deadline = Date.now() + VALUE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if ((await locator.isVisible()) && (await locator.isEnabled())) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} did not become visible+enabled within ${VALUE_TIMEOUT_MS} ms`);
}

/**
 * Download PDF -> Draft Report -> Download Report (the flow of
 * verify-lfp-result-labels.ts). `Download PDF` is gated on authentication, so a
 * disabled button means the session cookie was not accepted.
 */
async function downloadDraftReport(page: Page): Promise<Download> {
  const downloadButton = page.getByRole("button", { name: "Download PDF" });
  await waitForEnabled(
    downloadButton,
    "Download PDF (gated on authentication.isAuthenticated — is E2E_SESSION_COOKIE accepted?)",
  );
  await downloadButton.click();

  const draft = page.getByText("Draft Report", { exact: true });
  await draft.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  try {
    await draft.click({ timeout: 15_000 });
  } catch {
    // The heading may not be the clickable target; click its tier card.
    await draft.locator("..").click({ timeout: VALUE_TIMEOUT_MS });
  }

  const confirm = page.getByRole("button", { name: /Download Report/i });
  await waitForEnabled(confirm, "Download Report");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    confirm.click(),
  ]);
  return download;
}

/** The form entry shared by legs b and c (one copy, so the two never drift). */
async function enterVrlaCase(page: Page): Promise<void> {
  // VRLA is the calculator default (useIEEE485CalculatorState.ts:183).
  await page.locator("#voltage-select").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await page.selectOption("#voltage-select", "48");
  await page.fill("#load-power-1", "0.5");
  await page.fill("#load-start-1", "0");
  await page.fill("#load-end-1", "480");
  await page.getByRole("button", { name: /Calculate Battery Capacity/ }).click();
}

/** The slice of `text` between two boundaries; both must occur exactly once. */
function between(text: string, start: string, end: string): string | null {
  const startIndex = text.indexOf(start);
  const endIndex = text.indexOf(end);
  if (startIndex < 0) return null;
  if (endIndex < 0 || endIndex <= startIndex) return null;
  return text.slice(startIndex, endIndex);
}

/** The three-slice / count-3 / figures check shared by RA-5140b. */
function assertReportLabels(text: string): LegVerdict {
  const occurrences = text.split(REFERENCE_ONLY_NOTE).length - 1;
  if (occurrences !== 3) {
    return `the report carries the reference-only note ${occurrences} time(s); expected 3`;
  }
  const slices: Array<[string, string, string]> = [
    ["§1.2 Peukert", PEEKERT_TITLE, CAPACITY_TITLE],
    ["§2.1 Temperature Margin", TEMP_MARGIN_TITLE, AGING_TITLE],
    ["§2.3 System Efficiency", EFFICIENCY_TITLE, DESIGN_MARGIN_TITLE],
  ];
  for (const [name, start, end] of slices) {
    const slice = between(text, start, end);
    if (slice === null) {
      return `the report has no ${name} slice (boundary ${describeValue(start)} / ${describeValue(end)})`;
    }
    if (!slice.includes(REFERENCE_ONLY_NOTE)) {
      return `${name} carries no reference-only note`;
    }
  }
  for (const figure of [
    "Peukert Number (n) = 1.1500",
    "Temperature Margin = 1.0000",
    "Effective Efficiency = 95.0%",
  ]) {
    if (!text.includes(figure)) return `the report lost ${describeValue(figure)}`;
  }
  return null;
}

/** RA-5140b: the form path that paints and downloads the scoped report. */
async function legB(page: Page): Promise<LegVerdict> {
  await enterVrlaCase(page);
  const text = normalizePdfText(await extractPdfText(await downloadDraftReport(page)));
  return assertReportLabels(text);
}

/** Click `target` and return the download it starts; retries on its anchor parent once. */
async function clickAndDownload(page: Page, target: Locator): Promise<Download> {
  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
      target.click({ timeout: 15_000 }),
    ]);
    return download;
  } catch {
    // F4: `PDFDownloadLink` renders an anchor around the button; if the button
    // click does not start the download, click the anchor itself.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
      target.locator("xpath=..").click({ timeout: 15_000 }),
    ]);
    return download;
  }
}

/** RA-5140c: the same signed-in case downloads the Calculation Record. */
async function legC(page: Page): Promise<LegVerdict> {
  await enterVrlaCase(page);

  const record = page.getByRole("button", { name: /Download Calculation Record/ });
  await record.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await waitForEnabled(record, "Download Calculation Record");
  const download = await clickAndDownload(page, record);

  const text = normalizePdfText(await extractPdfText(download));
  const failures: string[] = [];
  if (!text.includes("Effective Efficiency (reference only)")) {
    failures.push("missing 'Effective Efficiency (reference only)'");
  }
  if (!text.includes("95.0%")) failures.push("missing '95.0%'");
  if (text.includes("Effective Efficiency 95.0%")) {
    failures.push("carries the untagged 'Effective Efficiency 95.0%' label");
  }
  return failures.length === 0 ? null : failures.join("; ");
}

async function main(): Promise<void> {
  await probe.leg("5140a", async (): Promise<LegVerdict> => {
    const page = await probeFetch(`${BASE_URL}${PAGE}`, {}, { label: "EBATT-937 GET calculator" });
    const contentType = page.headers.get("content-type") ?? "";
    if (page.status !== 200) return `GET ${PAGE} returned ${page.status}; expected 200`;
    if (!contentType.includes("text/html")) {
      return `content-type is ${describeValue(contentType)}, not text/html`;
    }

    const res = await probeFetch(
      `${BASE_URL}${CALC}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      },
      { retries: 0, label: "EBATT-937 POST calculate" },
    );
    if (res.status !== 200) {
      return `POST ${CALC} returned ${res.status}; expected 200`;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(res.text);
    } catch {
      return `POST ${CALC} returned a non-JSON body`;
    }
    if (at(payload, "success") !== true) {
      return `success is ${describeValue(at(payload, "success"))}; expected true`;
    }
    const result = at(payload, "result");

    const checks: Array<[string, unknown, unknown]> = [
      ["result.requiredCellCapacity", at(result, "requiredCellCapacity"), 120],
      ["result.cellsInSeries", at(result, "cellsInSeries"), 24],
      ["result.tempMarginAdjustment", at(result, "tempMarginAdjustment"), 1],
      ["result.effectiveEfficiency", at(result, "effectiveEfficiency"), 0.95],
    ];
    for (const [path, actual, expected] of checks) {
      if (actual !== expected) return mismatch(path, actual, expected);
    }
    return null;
  });

  if (!BROWSER) {
    console.log(
      "NOTE  RA-5140b/c skipped: set REFONLY_LABELS_BROWSER=1 and BASE_URL to a local preview to run them",
    );
    return;
  }

  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("5140-setup", `browser legs need a local preview; BASE_URL host is ${describeValue(host)}`);
    return;
  }

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await probe.leg("5140b", async (): Promise<LegVerdict> => {
      const context = await browser.newContext({
        acceptDownloads: true,
        viewport: { width: 1280, height: 900 },
      });
      try {
        // `Download PDF` is gated on authentication; the draft-report download
        // is the subject of this leg, so the session cookie is required here.
        await context.addCookies([
          { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: BASE_URL },
        ]);
        const page = await context.newPage();
        await page.goto(`${BASE_URL}${PAGE}`, { timeout: NAV_TIMEOUT_MS });
        return await legB(page);
      } finally {
        await context.close();
      }
    });
    await probe.leg("5140c", async (): Promise<LegVerdict> => {
      const context = await browser.newContext({
        acceptDownloads: true,
        viewport: { width: 1280, height: 900 },
      });
      try {
        await context.addCookies([
          { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: BASE_URL },
        ]);
        const page = await context.newPage();
        await page.goto(`${BASE_URL}${PAGE}`, { timeout: NAV_TIMEOUT_MS });
        return await legC(page);
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
}

main()
  .catch((err: unknown) => probe.fail("5140-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
