/**
 * EBATT-BUGFIX-1582 §8.A Runtime Acceptance (#1582): the Design Studio sidebar's number fields carry an accessible
 * name (an `id` referenced by a `<label for>`), and a Generate refusal is announced (`role="alert"`) and in view.
 *
 * Legs:
 *   RA-1582a   (browser-free, anonymous, no writes) GET /design-studio → 200; in the SSR HTML every
 *              `<input type="number">` has an id that a `<label for>` references, the ids are unique, and the set
 *              includes design-room-length-input and design-field-nominal-block-voltage-v. Prints the count.
 *   RA-1582B1  (A11Y_BROWSER=1, Tester-run; else SKIP) Chromium at 1280 × 800 on /design-studio:
 *              getByLabel("Length (m)"), then in equipment mode with "Include batteries" ticked
 *              getByLabel("Nominal Block Voltage (V)") and getByLabel("Depth (mm)") each resolve to exactly one
 *              input; clear the voltage, click Generate Layout → a role="alert" holding IN_CABINET_NOMINAL_V_ERROR
 *              lies inside the 800 px viewport, and no metered generate POST was sent. Works against a
 *              non-localhost BASE_URL (the operator runs it on production). SKIPs, with a note, when the
 *              Equipment toggle never renders (the RA-628B1 server-side equipment-gate condition). A SKIP is
 *              not a PASS.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1582-sidebar-a11y
 *   A11Y_BROWSER=1 BASE_URL=https://ebatt.ai npm run verify -- ebatt-bugfix-1582-sidebar-a11y
 *
 * Writes: none (B1's only Generate click is refused client-side before any POST).
 * Exit 0 = every run leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { IN_CABINET_NOMINAL_V_ERROR } from "../src/app/room-layout-3d/equipment-mode";
import { chooseStudioMode, studioModeControl } from "../e2e/fixtures/studio-mode";

export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const REQUIRED_IDS = ["design-room-length-input", "design-field-nominal-block-voltage-v"];
const MIN_NUMBER_INPUTS = 4;

const VIEW = { width: 1280, height: 800 };
const GENERATE_PATHS = ["/api/v1/equipment-racks/optimize", "/api/v1/spatial/optimize"];
const NAV_TIMEOUT_MS = 45_000;
const SEGMENT_TIMEOUT_MS = 15_000;
const CATALOGUE_TIMEOUT_MS = 20_000;
const ALERT_TIMEOUT_MS = 10_000;
const POST_SETTLE_MS = 1_000;

type Check = [label: string, ok: boolean, detail?: string];
type BrowserLegResult = { skip: string } | { checks: Check[] };

let failures = 0;

/** One `PASS  RA-1582x — …` / `FAIL  RA-1582x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** The value of attribute `name` in one tag's source, in any attribute order; null when absent. */
function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
}

/** Number-input ids (null for an input with none) and `<label for>` targets in an SSR HTML page. */
export function numberInputsAndLabels(html: string): { ids: (string | null)[]; labelFors: Set<string> } {
  const ids = (html.match(/<input\b[^>]*>/g) ?? [])
    .filter((tag) => attr(tag, "type") === "number")
    .map((tag) => attr(tag, "id"));
  const labelFors = new Set((html.match(/<label\b[^>]*>/g) ?? []).map((tag) => attr(tag, "for")).filter((f): f is string => !!f));
  return { ids, labelFors };
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-bugfix-1582 GET design-studio", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["GET /design-studio → 200", false, `got ${r.status}`]];
  const { ids, labelFors } = numberInputsAndLabels(r.text);
  const named = ids.filter((id): id is string => !!id);
  const unlabelled = named.filter((id) => !labelFors.has(id));
  const dupes = named.filter((id, i) => named.indexOf(id) !== i);
  return [
    ["GET /design-studio → 200", true],
    [`number inputs: ${ids.length} (≥ ${MIN_NUMBER_INPUTS})`, ids.length >= MIN_NUMBER_INPUTS, `${ids.length} found`],
    ["every number input has an id", named.length === ids.length, `${ids.length - named.length} without`],
    ["every id is referenced by a <label for>", unlabelled.length === 0, unlabelled.join(", ") || "all referenced"],
    ["the ids are unique", dupes.length === 0, dupes.join(", ") || `${named.length} unique`],
    ...REQUIRED_IDS.map((id): Check => [`ids include ${id}`, named.includes(id)]),
  ];
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;

/** `getByLabel(label, { exact: true })` resolves to exactly one input. */
async function oneByLabel(page: Page, label: string): Promise<Check> {
  const n = await page.getByLabel(label, { exact: true }).count();
  return [`getByLabel("${label}") → exactly one input`, n === 1, `${n} found`];
}

/** Chromium via a dynamic import (the ebatt-628-unified-browser-leg.ts pattern). */
async function browserLeg(): Promise<BrowserLegResult> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    return { checks: [["Chromium available", false, `@playwright/test did not load — ${String(error)}`]] };
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    return await refusalScenario(await browser.newPage({ viewport: VIEW, deviceScaleFactor: 1 }));
  } finally {
    await browser.close();
  }
}

async function refusalScenario(page: Page): Promise<BrowserLegResult> {
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && GENERATE_PATHS.includes(new URL(r.url()).pathname)) posts++;
  });
  await page.goto(`${BASE_URL}/design-studio`, { timeout: NAV_TIMEOUT_MS });
  // exact:true (EBATT-358): a substring match also hits "Design Room".
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
  const checks: Check[] = [await oneByLabel(page, "Length (m)")];
  const shown = await studioModeControl(page, "equipment").waitFor({ state: "visible", timeout: SEGMENT_TIMEOUT_MS })
    .then(() => true, () => false);
  if (!shown) return { skip: "the Equipment toggle never rendered (server-side equipment gate; preview D1 without the 0080 rows?)" };

  await chooseStudioMode(page, "equipment");
  await page.locator("#equipment-batteries-in-cabinet").check({ timeout: SEGMENT_TIMEOUT_MS });
  checks.push(await oneByLabel(page, "Nominal Block Voltage (V)"), await oneByLabel(page, "Depth (mm)"));

  const enabled = await page.waitForFunction(() => {
    const b = [...document.querySelectorAll("button")].find((n) => n.textContent?.trim() === "Generate Layout");
    return b !== undefined && !b.disabled;
  }, undefined, { timeout: CATALOGUE_TIMEOUT_MS }).then(() => true, () => false);
  checks.push(["Generate Layout enables once the catalogue loads", enabled]);
  if (!enabled) return { checks };

  await page.getByLabel("Nominal Block Voltage (V)", { exact: true }).fill("");
  await page.getByRole("button", { name: "Generate Layout" }).click({ timeout: SEGMENT_TIMEOUT_MS });
  const alert = page.getByRole("alert").filter({ hasText: IN_CABINET_NOMINAL_V_ERROR });
  const visible = await alert.first().waitFor({ state: "visible", timeout: ALERT_TIMEOUT_MS }).then(() => true, () => false);
  checks.push([`a role="alert" holds "${IN_CABINET_NOMINAL_V_ERROR}"`, visible]);
  if (visible) {
    const box = await alert.first().boundingBox();
    const inView = box !== null && box.y >= 0 && box.y + box.height <= VIEW.height;
    checks.push([`the alert lies inside the ${VIEW.height} px viewport`, inView,
      box ? `top ${Math.round(box.y)}, bottom ${Math.round(box.y + box.height)}` : "no bounding box"]);
  }
  await page.waitForTimeout(POST_SETTLE_MS);
  checks.push(["no metered generate POST was sent", posts === 0, `${posts} POSTs`]);
  return { checks };
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1582 §8.A sidebar a11y probe against ${BASE_URL}`);
  await leg("RA-1582a", "SSR /design-studio: every number input has a unique id named by a <label for>", legA);
  if (process.env.A11Y_BROWSER === "1") {
    const result = await browserLeg().catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-1582B1  ${result.skip}`);
    else await leg("RA-1582B1", "browser: fields resolve by label; a cleared voltage's Generate refusal is an in-view alert with 0 POSTs", async () => result.checks);
  } else console.log("SKIP  RA-1582B1  set A11Y_BROWSER=1");
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1582 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
