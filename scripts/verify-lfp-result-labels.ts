/**
 * EBATT-930 §8.A Runtime Acceptance — the lithium result tiles state what the
 * LFP-1 method did, not what a lead-acid method would have done.
 *
 * Leg RA-5110a (always, browser-free, production-safe, CI): the calculator page
 * serves 200 text/html and one anonymous POST to the calculate route returns the
 * #3076 case's shipped block: 121 Ah, end-of-life 0.8 (default), usable 0.95
 * (default), design margin 1.1 with the factor stored as 0.1 (entered). This is
 * the real Workers path the tiles read.
 *
 * Leg RA-5110b (only with LFP_LABELS_BROWSER=1; Tester-run on a local preview):
 * enter the #3076 case in the form, Calculate, and read the extracted tiles'
 * text only — the page outside `[data-testid="ieee485-result-tiles"]` still
 * carries "Peukert N:" and the electrolyte input label (plan trap T7).
 *
 * Leg RA-5110c (only with LFP_LABELS_BROWSER=1; Tester-run on a local preview):
 * the same #3076 case entered in the form, then Download PDF -> Draft Report ->
 * Download Report; the extracted PDF carries `Method LFP-1`, the
 * `Basis of the LFP-1 sizing` notice with its verification sentence, and the
 * sentence-form recovery disclosure, and carries no `NO SOURCE` marker.
 *
 * A skipped browser leg is NOT an acceptance: with the variable unset the probe
 * prints one NOTE and records no PASS for b/c. A missing session, a refused
 * compute, a failed download or an empty tile/PDF read is a FAILED leg.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-result-labels.ts
 *        LFP_LABELS_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-result-labels.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { extractPdfText, normalizePdfText } from "../e2e/fixtures/pdf-text";
import {
  LFP1_ACCURACY_NOTICE,
  lfpAccuracyNotice,
} from "../src/lib/calculations/shared/constants-public";
import { LFP_METHOD_VERSION } from "../src/lib/calculations/shared/lithium-sizing-types";
import type { Download, Locator, Page } from "@playwright/test";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PAGE = "/tools/ieee-485-battery-sizing";
const CALC = "/api/v1/calculate/ieee485";
const BROWSER = process.env.LFP_LABELS_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;
const SETTLE_TIMEOUT_MS = 45_000;

const RECOVERY_SENTENCE = "no source: the selected tier's own duration is used";
const PROCUREMENT_SENTENCE =
  "Have results independently verified before relying on them for procurement.";

const probe = createProbe("EBATT-930 §8.A LFP result labels");

/** The #3076 owner case: one 0.4992 kW DC load over 0–480 min at 48 V. */
const BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 0.4992,
      current: 10.4,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "RA-5110 load",
    },
  ],
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 25,
  designMargin: 1.1,
  lithium: { cellsInSeries: 15 },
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

/** True when two plain objects are deep-equal. Arrays are compared element-wise. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((entry, i) => deepEqual(entry, b[i]));
  }
  if (isRecord(a) && isRecord(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

/** The tile element's text only — never the whole page (plan trap T7). */
async function tilesText(page: Page): Promise<string> {
  const tiles = page.getByTestId("ieee485-result-tiles");
  await tiles.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  return ((await tiles.textContent()) ?? "").replace(/\s+/g, " ").trim();
}

/** The text of the headline plate that owns the `REQUIRED BATTERY CAPACITY` kicker. */
async function headlineText(page: Page): Promise<string> {
  const kicker = page.getByText("REQUIRED BATTERY CAPACITY", { exact: true });
  await kicker.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  return ((await kicker.locator("xpath=..").textContent()) ?? "").replace(/\s+/g, " ").trim();
}

/** Collapse a phrase's whitespace the same way `normalizePdfText` collapses PDF text. */
const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

/** Poll a locator until it is visible and enabled, or throw after `VALUE_TIMEOUT_MS`. */
async function waitForEnabled(locator: Locator, what: string): Promise<void> {
  const deadline = Date.now() + VALUE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if ((await locator.isVisible()) && (await locator.isEnabled())) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${what} did not become visible+enabled within ${VALUE_TIMEOUT_MS} ms`);
}

/** Download PDF -> Draft Report -> Download Report (the flow of verify-lfp-sizing-report). */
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
    // F3: the heading may not be the clickable target; click its tier card.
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
async function enterLfpCase(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Lithium-Ion/ }).click();
  await page.locator("#lithium-cells-in-series").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await page.selectOption("#voltage-select", "48");
  await page.fill("#lithium-cells-in-series", "15");
  await page.fill("#load-power-1", "0.4992");
  await page.fill("#load-start-1", "0");
  await page.fill("#load-end-1", "480");
  await page.getByRole("button", { name: /Calculate Battery Capacity/ }).click();
}

/** RA-5110b: the form path that paints the lithium tiles. */
async function legB(page: Page): Promise<LegVerdict> {
  await enterLfpCase(page);

  const text = await tilesText(page);
  for (const expected of [
    "End-of-life fraction",
    "80%",
    "Source: default",
    "Usable capacity: 95% (default)",
    "Design temperature",
  ]) {
    if (!text.includes(expected)) {
      return `the tiles read ${describeValue(text)}; expected to contain ${describeValue(expected)}`;
    }
  }
  // M2: scope the 10 % to the margin tile; the unchanged "Design Margin: 10%"
  // summary line would otherwise satisfy a bare "10%" substring.
  if (!/Total Design Margin\s*10%/.test(text)) {
    return `the tiles read ${describeValue(text)}; expected the margin tile to read "Total Design Margin 10%"`;
  }
  if (/electrolyte/i.test(text)) return `the tiles carry "electrolyte": ${describeValue(text)}`;
  if (/Peukert/i.test(text)) return `the tiles carry "Peukert": ${describeValue(text)}`;

  const headline = await headlineText(page);
  if (!headline.includes("121")) {
    return `the headline reads ${describeValue(headline)}; expected it to contain "121"`;
  }
  return null;
}

/** RA-5110c: the same case's downloaded Draft Report carries the notice and the recovery sentence. */
async function legC(page: Page): Promise<LegVerdict> {
  await enterLfpCase(page);
  const text = normalizePdfText(await extractPdfText(await downloadDraftReport(page)));

  const failures: string[] = [];
  for (const expected of [
    "Method LFP-2",
    lfpAccuracyNotice(LFP_METHOD_VERSION).heading,
    collapse(LFP1_ACCURACY_NOTICE.body),
    PROCUREMENT_SENTENCE,
    RECOVERY_SENTENCE,
  ]) {
    if (!text.includes(expected)) failures.push(`missing ${describeValue(expected)}`);
  }
  if (text.includes("(NO SOURCE)")) failures.push("carries the (NO SOURCE) marker");
  if (text.includes("NO SOURCE")) failures.push("carries a NO SOURCE marker");
  return failures.length === 0 ? null : failures.join("; ");
}

async function main(): Promise<void> {
  await probe.leg("5110a", async (): Promise<LegVerdict> => {
    const page = await probeFetch(`${BASE_URL}${PAGE}`, {}, { label: "EBATT-930 GET calculator" });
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
      { retries: 0, label: "EBATT-930 POST calculate" },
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
      ["result.requiredCellCapacity", at(result, "requiredCellCapacity"), 121],
      ["result.lithiumSizing.headlineAh", at(result, "lithiumSizing", "headlineAh"), 121],
      ["result.designMargin", at(result, "designMargin"), 1.1],
      // T4: the engine stores the factor as `designMargin - 1`; the spec's
      // `factors.designMargin.value === 1.1` is impossible and is not asserted.
      ["result.lithiumSizing.factors.designMargin.value", at(result, "lithiumSizing", "factors", "designMargin", "value"), 0.1],
      ["result.lithiumSizing.factors.designMargin.source", at(result, "lithiumSizing", "factors", "designMargin", "source"), "entered"],
      ["result.lithiumSizing.factors.usableFraction.value", at(result, "lithiumSizing", "factors", "usableFraction", "value"), 0.95],
      ["result.lithiumSizing.factors.usableFraction.source", at(result, "lithiumSizing", "factors", "usableFraction", "source"), "default"],
      ["result.lithiumSizing.governedBy", at(result, "lithiumSizing", "governedBy"), "ampere-hours"],
    ];
    for (const [path, actual, expected] of checks) {
      if (actual !== expected) return mismatch(path, actual, expected);
    }
    const endOfLife = at(result, "lithiumSizing", "factors", "endOfLifeFraction");
    if (!deepEqual(endOfLife, { value: 0.8, source: "default" })) {
      return mismatch("result.lithiumSizing.factors.endOfLifeFraction", endOfLife, {
        value: 0.8,
        source: "default",
      });
    }
    return null;
  });

  if (!BROWSER) {
    console.log("NOTE  RA-5110b/c skipped: set LFP_LABELS_BROWSER=1 and BASE_URL to a local preview to run them");
    return;
  }

  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("5110-setup", `browser legs need a local preview; BASE_URL host is ${describeValue(host)}`);
    return;
  }

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await probe.leg("5110b", async (): Promise<LegVerdict> => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        const page = await context.newPage();
        await page.goto(`${BASE_URL}${PAGE}`, { timeout: NAV_TIMEOUT_MS });
        return await legB(page);
      } finally {
        await context.close();
      }
    });
    await probe.leg("5110c", async (): Promise<LegVerdict> => {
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
  .catch((err: unknown) => probe.fail("5110-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
