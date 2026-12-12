/**
 * EBATT-634 §8.A Runtime Acceptance (#1118): the Design Studio's battery voltage field holds a block (monobloc)
 * voltage, so it is labelled "Nominal Block Voltage (V)", not "Nominal Cell Voltage (V)".
 *
 * Legs:
 *   RA-634a   (browser-free, anonymous, no writes) GET /design-studio → 200; the SSR HTML holds
 *             "Nominal Block Voltage (V)", never holds "Nominal Cell Voltage (V)", and renders an
 *             `<input id="design-field-nominal-block-voltage-v">` (BUGFIX-1582's slugify of the label) with
 *             `max="1500"` (STUDIO_BATTERY_MAX_NOMINAL_V), and the page holds the helper line
 *             "Per block (monobloc). A single 2 V cell counts as one block." (Sprint 2, D1; presence, not order).
 *   RA-634B1  (BLOCKV_BROWSER=1, Tester on the preview, operator on production; else SKIP; anonymous) Chromium at
 *             1280 × 800, a fresh page per scenario (Sprint 3, D2, #1119):
 *             B1-1 /design-studio?systemVoltage=108&batteryCount=18 → the field reads "6" and shows DERIVED_HINT.
 *             B1-2 /design-studio?systemVoltage=108 → after a settle the field reads "2" (never 108 ÷ the default
 *                  count, "13.5") and no line starts "Derived:".
 *             B1-3 /design-studio with an IEEE 485 hand-off seeded in sessionStorage (the client's real read-once
 *                  path) → the hand-off chip shows, the field reads "12" with no "Derived:" line and no
 *                  CATALOGUE_NOTE; after typing 12.5, CATALOGUE_NOTE shows.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-634-block-voltage
 *   BLOCKV_BROWSER=1 BASE_URL=https://ebatt.ai npm run verify -- ebatt-634-block-voltage   # operator, production
 *
 * Writes: none (B1-3's hand-off lives only in the probe browser's own sessionStorage).
 * Exit 0 = every run leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LABEL = "Nominal Block Voltage (V)";
const OLD_LABEL = "Nominal Cell Voltage (V)";
const FIELD_ID = "design-field-nominal-block-voltage-v"; // BUGFIX-1582's slugify of LABEL
/** A literal copy of StudioBatteriesSection.tsx's BLOCK_VOLTAGE_HELPER (probes never import from src/). */
const HELPER = "Per block (monobloc). A single 2 V cell counts as one block.";

/** Literal copies of StudioBatteriesSection.tsx's blockVoltageNote output for the B1 seeds. */
const DERIVED_HINT = "Derived: 108 V ÷ 18 blocks. Pick a battery to use its data.";
const CATALOGUE_NOTE = "Differs from the catalogue value for this battery (12 V).";
const HANDOFF_KEY = "ebatt:battery-system-send"; // BATTERY_SEND_STORAGE_KEY, send-to-studio.ts:21
const HANDOFF = {
  version: 1,
  battery: { model: "RA-634 probe block", manufacturer: "RA-634", chemistry: "VRLA", capacityAh: 100,
    widthMm: 170, depthMm: 400, heightMm: 220, nominalVoltageV: 12, count: 4 },
  systemVoltageV: 48,
};
const HANDOFF_CHIP = "Battery from IEEE 485 sizing: RA-634 probe block · 4 blocks";
const VIEW = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;
const SETTLE_MS = 1_500;

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-634x — …` / `FAIL  RA-634x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]];
  }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** The `<input>` tag carrying ` id="${id}"` in an SSR HTML page, or null. */
export function inputTag(html: string, id: string): string | null {
  return (html.match(/<input\b[^>]*>/g) ?? []).find((tag) => tag.includes(` id="${id}"`)) ?? null;
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-634 GET design-studio", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["GET /design-studio → 200", false, `got ${r.status}`]];
  const tag = inputTag(r.text, FIELD_ID);
  return [
    ["GET /design-studio → 200", true],
    [`the SSR HTML holds "${LABEL}"`, r.text.includes(LABEL)],
    [`the SSR HTML never holds "${OLD_LABEL}"`, !r.text.includes(OLD_LABEL)],
    [`an <input id="${FIELD_ID}"> is rendered`, tag !== null],
    [`the helper line "${HELPER}" is rendered`, r.text.includes(HELPER)],
    [`the field's max is 1500`, tag !== null && /\smax="1500"/.test(tag), tag ?? "no input"],
  ];
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;

/** The field's value once it equals `want` (hydration is a client effect), else its last value. */
async function fieldValue(page: Page, want: string): Promise<string> {
  const ok = await page.waitForFunction(([id, v]) => (document.getElementById(id) as HTMLInputElement | null)?.value === v,
    [FIELD_ID, want] as const, { timeout: VALUE_TIMEOUT_MS }).then(() => true, () => false);
  return ok ? want : await page.locator(`#${FIELD_ID}`).inputValue().catch(() => "<absent>");
}

/** Opens `path`, then clicks the "Design" tab when it shows (the 1582 probe's harness). */
async function openDesign(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE_URL}${path}`, { timeout: NAV_TIMEOUT_MS });
  // exact:true (EBATT-358): a substring match also hits "Design Room".
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/** True once `text` is visible, false after VALUE_TIMEOUT_MS. */
async function shows(page: Page, text: string): Promise<boolean> {
  return page.getByText(text).first().waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS }).then(() => true, () => false);
}

async function derivedScenario(page: Page): Promise<Check[]> {
  await openDesign(page, "/design-studio?systemVoltage=108&batteryCount=18");
  const value = await fieldValue(page, "6");
  return [
    ["B1-1: ?systemVoltage=108&batteryCount=18 → the field reads 6", value === "6", `value ${value}`],
    [`B1-1: "${DERIVED_HINT}" is shown`, await shows(page, DERIVED_HINT)],
  ];
}

async function noCountScenario(page: Page): Promise<Check[]> {
  await openDesign(page, "/design-studio?systemVoltage=108");
  await page.locator(`#${FIELD_ID}`).waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await page.waitForTimeout(SETTLE_MS);
  const value = await page.locator(`#${FIELD_ID}`).inputValue();
  const derived = await page.getByText(/^Derived:/).count();
  return [
    ["B1-2: ?systemVoltage=108 → the field keeps 2 (not 13.5)", value === "2", `value ${value}`],
    ['B1-2: no line starts "Derived:"', derived === 0, `${derived} found`],
  ];
}

async function handoffScenario(page: Page): Promise<Check[]> {
  // Seeded before any page script runs; savedAt is the browser's clock so the 30-min TTL holds.
  await page.addInitScript(({ key, data }) => {
    sessionStorage.setItem(key, JSON.stringify({ ...data, savedAt: Date.now() }));
  }, { key: HANDOFF_KEY, data: HANDOFF });
  await page.goto(`${BASE_URL}/design-studio`, { timeout: NAV_TIMEOUT_MS });
  const chip = await shows(page, HANDOFF_CHIP);
  const checks: Check[] = [[`B1-3: the hand-off chip "${HANDOFF_CHIP}" is shown (the reader ran)`, chip]];
  if (!chip) return checks;
  const value = await fieldValue(page, "12");
  const derived = await page.getByText(/^Derived:/).count();
  const noteBefore = await page.getByText(CATALOGUE_NOTE).count();
  checks.push(
    ["B1-3: the field reads the hand-off battery's 12", value === "12", `value ${value}`],
    ['B1-3: no line starts "Derived:"', derived === 0, `${derived} found`],
    ["B1-3: no catalogue note while the value matches", noteBefore === 0, `${noteBefore} found`],
  );
  await page.locator(`#${FIELD_ID}`).fill("12.5");
  checks.push([`B1-3: after typing 12.5, "${CATALOGUE_NOTE}" is shown`, await shows(page, CATALOGUE_NOTE)]);
  return checks;
}

/** Chromium via a dynamic import (the 1582 probe's pattern); each scenario on a fresh page so no seed leaks. */
async function browserLeg(): Promise<Check[]> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]];
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const scenarios: [name: string, run: (page: Page) => Promise<Check[]>][] = [
    ["B1-1", derivedScenario], ["B1-2", noCountScenario], ["B1-3", handoffScenario],
  ];
  try {
    const checks: Check[] = [];
    for (const [name, run] of scenarios) {
      const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 });
      try {
        checks.push(...(await run(page)));
      } catch (e: unknown) {
        checks.push([`${name} ran`, false, e instanceof Error ? e.message.split("\n")[0] : String(e)]);
      } finally {
        await page.close();
      }
    }
    return checks;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`EBATT-634 §8.A block voltage probe against ${BASE_URL}`);
  await leg("RA-634a", `SSR /design-studio: the battery voltage field is labelled "${LABEL}", max 1500, with its helper line`, legA);
  if (process.env.BLOCKV_BROWSER === "1") {
    const checks = await browserLeg().catch((e: unknown): Check[] =>
      [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]]);
    await leg("RA-634B1", "browser: URL-derived vs IEEE 485 hand-off catalogue value and their notes", async () => checks);
  } else console.log("SKIP  RA-634B1  set BLOCKV_BROWSER=1");
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-634 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
