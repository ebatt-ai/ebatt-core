/**
 * EBATT-935 §8.A Runtime Acceptance — report dates print in the zone of the
 * person who prints them, with the IANA zone named (OD-52 c).
 *
 * Leg RA-5130a (always, browser-free, production-safe, CI): both calculator
 * pages serve 200 text/html, and one anonymous POST to the calculate route
 * returns the #3076 case's shipped result (121 Ah). This is the real Workers
 * path the IEEE 485 report consumes.
 *
 * Leg RA-5130b (only with REPORT_DATES_BROWSER=1; Tester-run on a local
 * preview): a `Pacific/Auckland` browser context with the clock fixed at
 * 2026-12-08T22:30Z enters the #3076 case, downloads the Draft Report, and
 * reads it back. In Auckland that instant is 2026-12-09 11:30 (NZDT), whose UTC
 * date is 2026-12-08 — so the absence assertion is the non-vacuity proof: the
 * pre-fix report prints 2026-12-08.
 *
 * A skipped browser leg is NOT an acceptance: with the variable unset the probe
 * prints one NOTE and records no PASS for RA-5130b. A missing session, a refused
 * compute, a failed download or an empty extraction is a FAILED leg.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-report-dates.ts
 *        REPORT_DATES_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-report-dates.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { extractPdfText, normalizePdfText } from "../e2e/fixtures/pdf-text";
import type { Download, Locator, Page } from "@playwright/test";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const IEEE485_PAGE = "/tools/ieee-485-battery-sizing";
const H2_PAGE = "/tools/hydrogen-venting-calculator";
const CALC = "/api/v1/calculate/ieee485";
const BROWSER = process.env.REPORT_DATES_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;
const SETTLE_TIMEOUT_MS = 45_000;
const FIXED_INSTANT = "2026-12-08T22:30:00Z";
const H2_RESULT_TEXT = "Required natural ventilation flow.";
const RESULT_TIMEOUT_MS = 30_000;

const probe = createProbe("EBATT-935 §8.A report dates");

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
      description: "RA-5130 load",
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

/** The #3076 case entered in the form (selectors from verify-lfp-result-labels.ts). */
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

/** RA-5130b: the Auckland draft report carries the zone date and no UTC date. */
async function legB(page: Page): Promise<LegVerdict> {
  await enterLfpCase(page);
  const download = await downloadDraftReport(page);
  const filename = download.suggestedFilename();

  if (!/^battery-sizing-report-\d+Ah-[\d.]+V-2026-12-09-Pacific-Auckland\.pdf$/.test(filename)) {
    return `suggested filename is ${describeValue(filename)}; expected -2026-12-09-Pacific-Auckland.pdf`;
  }

  const text = normalizePdfText(await extractPdfText(download));
  // Non-vacuity first: a truncated extraction must fail loudly, not pass the
  // absence assertion below.
  if (text.length === 0 || !text.includes("Generated:")) {
    return `extracted report is empty or carries no "Generated:" anchor: ${describeValue(text.slice(0, 120))}`;
  }
  if (!/Generated: 2026-12-09[^|]*\(Pacific\/Auckland\)/.test(text)) {
    return `header has no "2026-12-09 … (Pacific/Auckland)" label: ${describeValue(text.slice(0, 200))}`;
  }
  if (!/Rev [^·]+ · [^·]+ · 2026-12-09 \(Pacific\/Auckland\)/.test(text)) {
    return `footer has no "2026-12-09 (Pacific/Auckland)" label`;
  }
  if (text.includes("2026-12-08")) {
    return "the report still carries the UTC date 2026-12-08";
  }
  return null;
}

/** Shared by legs RA-5130b/c: the zone label is in the header and footer, not the UTC date. */
function checkZoneReportText(text: string): LegVerdict {
  // Non-vacuity first: a truncated extraction must fail loudly, not pass the
  // absence assertion below.
  if (text.length === 0 || !text.includes("Generated:")) {
    return `extracted report is empty or carries no "Generated:" anchor: ${describeValue(text.slice(0, 120))}`;
  }
  if (!/Generated: 2026-12-09[^|]*\(Pacific\/Auckland\)/.test(text)) {
    return `header has no "2026-12-09 … (Pacific/Auckland)" label: ${describeValue(text.slice(0, 200))}`;
  }
  if (!/Rev [^·]+ · [^·]+ · 2026-12-09 \(Pacific\/Auckland\)/.test(text)) {
    return `footer has no "2026-12-09 (Pacific/Auckland)" label`;
  }
  if (text.includes("2026-12-08")) {
    return "the report still carries the UTC date 2026-12-08";
  }
  return null;
}

/** RA-5130c: the Auckland H₂ draft report carries the zone date and no UTC date. */
async function legC(page: Page): Promise<LegVerdict> {
  const result = page.getByText(H2_RESULT_TEXT);
  try {
    await result.waitFor({ state: "visible", timeout: 5_000 });
  } catch {
    // F6: the default form may not auto-compute on load; one edit triggers the
    // debounced calculation. Do not download before a result renders.
    await page.fill("#h2-length", "5.1");
    await result.waitFor({ state: "visible", timeout: RESULT_TIMEOUT_MS });
  }

  const download = await downloadDraftReport(page);
  const filename = download.suggestedFilename();
  if (
    !/^hydrogen-ventilation-report-[A-Za-z0-9]+-\d+cells-2026-12-09-Pacific-Auckland\.pdf$/.test(filename)
  ) {
    return `suggested filename is ${describeValue(filename)}; expected -2026-12-09-Pacific-Auckland.pdf`;
  }
  return checkZoneReportText(normalizePdfText(await extractPdfText(download)));
}

async function main(): Promise<void> {
  await probe.leg("5130a", async (): Promise<LegVerdict> => {
    for (const path of [IEEE485_PAGE, H2_PAGE]) {
      const page = await probeFetch(`${BASE_URL}${path}`, {}, { label: `EBATT-935 GET ${path}` });
      const contentType = page.headers.get("content-type") ?? "";
      if (page.status !== 200) return `GET ${path} returned ${page.status}; expected 200`;
      if (!contentType.includes("text/html")) {
        return `GET ${path} content-type is ${describeValue(contentType)}, not text/html`;
      }
    }

    const res = await probeFetch(
      `${BASE_URL}${CALC}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      },
      { retries: 0, label: "EBATT-935 POST calculate" },
    );
    if (res.status !== 200) return `POST ${CALC} returned ${res.status}; expected 200`;
    let payload: unknown;
    try {
      payload = JSON.parse(res.text);
    } catch {
      return `POST ${CALC} returned a non-JSON body`;
    }
    if (at(payload, "success") !== true) {
      return `success is ${describeValue(at(payload, "success"))}; expected true`;
    }
    const capacity = at(payload, "result", "requiredCellCapacity");
    if (capacity !== 121) {
      return `result.requiredCellCapacity is ${describeValue(capacity)}; expected 121`;
    }
    return null;
  });

  if (!BROWSER) {
    console.log(
      "NOTE  RA-5130b/5130c skipped: set REPORT_DATES_BROWSER=1 and BASE_URL to a local preview to run them",
    );
    return;
  }

  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("5130-setup", `browser legs need a local preview; BASE_URL host is ${describeValue(host)}`);
    return;
  }

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await probe.leg("5130b", async (): Promise<LegVerdict> => {
      const context = await browser.newContext({
        timezoneId: "Pacific/Auckland",
        acceptDownloads: true,
        viewport: { width: 1280, height: 900 },
      });
      try {
        // F1: the fixed clock is UNVERIFIED for a React render (SPEC §8.A). The
        // init-script Date override guarantees `new Date()` at render is the
        // fixed instant; `page.clock` is set as well and agrees.
        await context.addInitScript((iso: string): void => {
          const RealDate = Date;
          const fixed = new RealDate(iso).getTime();
          // A function (not a Date subclass) so a no-arg call returns the fixed
          // instant and every other construction still reaches the real Date.
          const FakeDate = function (...args: unknown[]): Date {
            return args.length === 0
              ? new RealDate(fixed)
              : (Reflect.construct(RealDate, args) as Date);
          } as unknown as DateConstructor;
          FakeDate.now = (): number => fixed;
          FakeDate.parse = RealDate.parse;
          FakeDate.UTC = RealDate.UTC;
          (FakeDate as unknown as { prototype: Date }).prototype = RealDate.prototype;
          (globalThis as any).Date = FakeDate;
        }, FIXED_INSTANT);
        await context.addCookies([
          { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: BASE_URL },
        ]);
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(FIXED_INSTANT));
        await page.goto(`${BASE_URL}${IEEE485_PAGE}`, { timeout: NAV_TIMEOUT_MS });
        return await legB(page);
      } finally {
        await context.close();
      }
    });

    await probe.leg("5130c", async (): Promise<LegVerdict> => {
      const context = await browser.newContext({
        timezoneId: "Pacific/Auckland",
        acceptDownloads: true,
        viewport: { width: 1280, height: 900 },
      });
      try {
        // F1: the fixed clock is UNVERIFIED for a React render (SPEC §8.A). The
        // init-script Date override guarantees `new Date()` at render is the
        // fixed instant; `page.clock` is set as well and agrees.
        await context.addInitScript((iso: string): void => {
          const RealDate = Date;
          const fixed = new RealDate(iso).getTime();
          // A function (not a Date subclass) so a no-arg call returns the fixed
          // instant and every other construction still reaches the real Date.
          const FakeDate = function (...args: unknown[]): Date {
            return args.length === 0
              ? new RealDate(fixed)
              : (Reflect.construct(RealDate, args) as Date);
          } as unknown as DateConstructor;
          FakeDate.now = (): number => fixed;
          FakeDate.parse = RealDate.parse;
          FakeDate.UTC = RealDate.UTC;
          (FakeDate as unknown as { prototype: Date }).prototype = RealDate.prototype;
          (globalThis as any).Date = FakeDate;
        }, FIXED_INSTANT);
        // The literal "ui" is COOKIE_NAME in src/lib/flags/ui-flag.ts; importing
        // that module would pull next/headers into the probe.
        await context.addCookies([
          { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: BASE_URL },
          { name: "ui", value: "cosmic", url: BASE_URL },
        ]);
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(FIXED_INSTANT));
        await page.goto(`${BASE_URL}${H2_PAGE}`, { timeout: NAV_TIMEOUT_MS });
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
  .catch((err: unknown) => probe.fail("5130-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
