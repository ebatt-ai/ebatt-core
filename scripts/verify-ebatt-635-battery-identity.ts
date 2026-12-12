/**
 * EBATT-635 §8.A Runtime Acceptance (BATTID, #1120): the studio names the battery it lays out, and an
 * equipment save keeps that name.
 *
 * Legs:
 *   RA-635a   (browser-free, needs E2E_SESSION_COOKIE: FAIL without it, never SKIP) 1 POST + 2 PATCH as the shared
 *             E2E user to the probe's own project (never E2E_PROJECT_ID); no generate runs; no retries.
 *             a-1 an equipment save with the identity "4242" / "RA-635 probe block" / "RA-635": PATCH 200, the GET
 *                 bytes equal the sent bytes, the block's last three keys are batteryId/model/manufacturer and
 *                 studioSelectionFormFields restores all three.
 *             a-2 the same save without identity: the sent bytes equal OLD_SAVE_BYTES (captured from the Sprint 5
 *                 head's buildStudioSelection), PATCH 200 and GET byte-equal, no identity key in the block, and
 *                 the restored identity keys are present and undefined (J6).
 *   RA-635B1  (BATTID_BROWSER=1, anonymous; else SKIP) Chromium at 1280 × 800, a fresh page per scenario.
 *             B1-1 the IEEE 485 hand-off seeded in sessionStorage → the identity line, then Generate Layout (one
 *                  anonymous `spatial` run) → the BOM battery row's model cell names the battery, never "Battery".
 *             B1-2 ?systemVoltage=108&batteryCount=18&batteryId=1 → the derived 6 V and its hint, no identity line
 *                  (J3: the anonymous by-id lookup gets 401 and does nothing).
 *   RA-635B2  (BATTID_BROWSER=1 and E2E_SESSION_COOKIE; else SKIP) signed in.
 *             B2-1 the catalogue's first row by URL batteryId → its voltage, no "Derived:" line, its identity line.
 *             B2-2 the picker's first catalogue row → the identity line names the card's model; Generate Layout →
 *                  the BOM battery row reads it; the card's X removes the line.
 *
 *   BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=… npm run verify -- ebatt-635-battery-identity
 *   BATTID_BROWSER=1 BASE_URL=https://ebatt.ai npm run verify -- ebatt-635-battery-identity   # operator, production
 *
 * Exit 0 = every run leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { buildStudioSelection, studioSelectionFormFields, type StudioSelectionSource } from "../src/app/room-layout-3d/studio-selection";
import { INITIAL_EQUIPMENT_FORM } from "../src/app/room-layout-3d/equipment-mode";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const NO_CATALOG = { enclosed: [], rackFrames: [] };
const IDENTITY = { batteryId: "4242", batteryModel: "RA-635 probe block", batteryManufacturer: "RA-635" };
const IDENTITY_KEYS = ["batteryId", "batteryModel", "batteryManufacturer"] as const;
/** The RA-606 in-cabinet design (scripts/lib/ebatt-624-enclui-persist-legs.ts IN_CABINET), without identity. */
const SRC: StudioSelectionSource = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard", includeCharger: false,
  rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800", customCabinetDepth: "600", customCabinetHeight: "2000",
  customWallThickness: "3", customCompartments: "1",
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30", batteryNominalVoltage: "12", batteryCount: "4",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
/** SRC's selection captured at the Sprint 5 head (cc0e4a9e1), before the BATTID keys existed. */
const OLD_SAVE_BYTES =
  '{"designMode":"equipment","cabinetMode":"library","cabinetId":null,"clearancePreset":"utility_standard",' +
  '"clearancesMm":{"aboveTerminals":180,"rear":25,"side":25,"betweenBlocks":10,"shelfThickness":10},' +
  '"customCabinetMm":null,"includeCharger":false,"rackFrameId":null,"seismicRequirement":null,' +
  '"equipment":{"profileId":"floor-42u-800","rectificationKw":6,"voltageDc":48,"redundancy":"n+1",' +
  '"moduleComponentId":null,"subrackComponentId":null,"panelQuantities":{},"templatePreference":"auto",' +
  '"batteriesInCabinet":{"chemistry":"VRLA","widthMm":173,"depthMm":330,"heightMm":220,"count":4,' +
  '"nominalVoltageV":12,"weightKg":30}}}';

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-635x — …` / `FAIL  RA-635x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] =>
    [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

interface Reply { status: number; json: { result?: { project?: { id?: unknown; studioSelection?: unknown } } } | null; text: string }

/** One request as the shared E2E user; no retries (a mutating call is never retried). */
async function call(label: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: COOKIE },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-635 ${label}` });
  try {
    return { status: res.status, json: JSON.parse(res.text) as Reply["json"], text: res.text.slice(0, 300) };
  } catch {
    return { status: res.status, json: null, text: res.text.slice(0, 300) }; // an HTML error page fails on its status
  }
}

/** PATCH `sent` as the project's studioSelection, then the owner GET: the shared checks and the stored selection. */
async function persist(tag: string, id: string, sent: unknown): Promise<[Check[], unknown]> {
  const path = `/api/v1/projects/${encodeURIComponent(id)}`;
  const patch = await call(`${tag} PATCH`, "PATCH", path, { studioSelection: sent });
  const back = await call(`${tag} GET`, "GET", path);
  const stored = back.json?.result?.project?.studioSelection;
  return [[
    [`${tag}: PATCH studioSelection → 200`, patch.status === 200, `status ${patch.status} — ${patch.text}`],
    [`${tag}: owner GET → 200`, back.status === 200, `status ${back.status}`],
    [`${tag}: the GET bytes equal the sent bytes`, JSON.stringify(stored) === JSON.stringify(sent), JSON.stringify(stored)?.slice(-160)],
  ], stored];
}

const blockKeys = (sel: unknown): string[] => Object.keys(
  (sel as { equipment?: { batteriesInCabinet?: object } } | null)?.equipment?.batteriesInCabinet ?? {});

async function legA(): Promise<Check[]> {
  if (!SESSION) return [["E2E_SESSION_COOKIE is set (RA-635a writes as the shared E2E user)", false]];
  const create = await call("RA-635a POST", "POST", "/api/v1/projects", { name: "RA-635 battery identity" });
  const id = create.json?.result?.project?.id;
  if (create.status !== 201 || typeof id !== "string") {
    return [["POST /api/v1/projects → 201 with an id", false, `status ${create.status} — ${create.text}`]];
  }
  const sent1 = buildStudioSelection({ ...SRC, ...IDENTITY }, DEFAULT_CLEARANCES);
  const [checks1, stored1] = await persist("a-1", id, sent1);
  const fields1 = stored1 ? studioSelectionFormFields(stored1, NO_CATALOG) : {};
  const sent2 = buildStudioSelection(SRC, DEFAULT_CLEARANCES);
  const [checks2, stored2] = await persist("a-2", id, sent2);
  const fields2 = stored2 ? studioSelectionFormFields(stored2, NO_CATALOG) : {};
  const keys2 = blockKeys(stored2);
  return [
    ["POST /api/v1/projects → 201 with an id", true, id],
    ...checks1,
    ["a-1: the block's last three keys are batteryId, model, manufacturer",
      JSON.stringify(blockKeys(stored1).slice(-3)) === '["batteryId","model","manufacturer"]', blockKeys(stored1).join(",")],
    ["a-1: studioSelectionFormFields restores the identity",
      IDENTITY_KEYS.every((k) => fields1[k] === IDENTITY[k]), JSON.stringify(IDENTITY_KEYS.map((k) => fields1[k]))],
    ["a-2: the sent bytes equal the pre-BATTID save's bytes", JSON.stringify(sent2) === OLD_SAVE_BYTES, JSON.stringify(sent2)],
    ...checks2,
    ["a-2: no batteryId, model or manufacturer key in the block",
      !["batteryId", "model", "manufacturer"].some((k) => keys2.includes(k)), keys2.join(",")],
    ["a-2: the restored identity keys are present and undefined (J6)",
      stored2 != null && IDENTITY_KEYS.every((k) => k in fields2 && fields2[k] === undefined)],
  ];
}

type Browser = Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>;
type Page = Awaited<ReturnType<Browser["newPage"]>>;
const VIEW = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 45_000;
const WAIT_MS = 15_000;
const GENERATE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 1_500;
const LINE = '[data-testid="battery-identity-line"]';
const FIELD = "#design-field-nominal-block-voltage-v"; // BUGFIX-1582's slugify of "Nominal Block Voltage (V)"
/** Literal copies (probes do not import React modules): StudioBatteriesSection's blockVoltageNote, send-to-studio.ts:21. */
const DERIVED_HINT = "Derived: 108 V ÷ 18 blocks. Pick a battery to use its data.";
const HANDOFF_KEY = "ebatt:battery-system-send";
const HANDOFF = {
  version: 1,
  battery: { model: "RA-635 probe block", manufacturer: "RA-635", chemistry: "VRLA", capacityAh: 100,
    widthMm: 170, depthMm: 400, heightMm: 220, nominalVoltageV: 12, count: 4 },
  systemVoltageV: 48,
};

/** Opens `path`, then clicks the "Design" tab when it shows (exact: "Design Room" also matches a substring). */
async function openDesign(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE_URL}${path}`, { timeout: NAV_TIMEOUT_MS });
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/** The identity line's text once it shows, else null. */
async function identityLine(page: Page): Promise<string | null> {
  const line = page.locator(LINE).first();
  return line.waitFor({ state: "visible", timeout: WAIT_MS }).then(() => line.innerText(), () => null);
}

/** Generate Layout, then the model cells of the BOM rows whose category cell reads "Battery" (BomPanel.tsx:21, :113). */
async function generateBomModels(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Generate Layout" }).click({ timeout: WAIT_MS });
  const rows = page.getByTestId("bom-outputs").locator("tbody tr").filter({ has: page.locator("td:first-child", { hasText: /^Battery$/ }) });
  await rows.first().waitFor({ state: "visible", timeout: GENERATE_TIMEOUT_MS });
  return rows.locator("td:nth-child(2)").allInnerTexts();
}

const bomChecks = (tag: string, models: string[], want: string): Check[] => [
  [`${tag}: the BOM battery row's model is "${want}"`, models.length > 0 && models.every((m) => m === want), JSON.stringify(models)],
  [`${tag}: no BOM battery row reads "Battery"`, !models.includes("Battery"), JSON.stringify(models)],
];

async function handoffScenario(page: Page): Promise<Check[]> {
  await page.addInitScript(({ key, data }) => { // savedAt is the browser's clock, so the 30-min TTL holds
    sessionStorage.setItem(key, JSON.stringify({ ...data, savedAt: Date.now() }));
  }, { key: HANDOFF_KEY, data: HANDOFF });
  await openDesign(page, "/design-studio");
  const want = "Battery: RA-635 probe block (RA-635)";
  const line = await identityLine(page);
  const checks: Check[] = [[`B1-1: the identity line reads "${want}"`, line === want, `got ${JSON.stringify(line)}`]];
  return line === want ? [...checks, ...bomChecks("B1-1", await generateBomModels(page), HANDOFF.battery.model)] : checks;
}

async function anonymousIdScenario(page: Page): Promise<Check[]> {
  await openDesign(page, "/design-studio?systemVoltage=108&batteryCount=18&batteryId=1");
  await page.locator(FIELD).waitFor({ state: "visible", timeout: WAIT_MS });
  await page.waitForTimeout(SETTLE_MS);
  const value = await page.locator(FIELD).inputValue();
  const hint = await page.getByText(DERIVED_HINT).first().isVisible().catch(() => false);
  const lines = await page.locator(LINE).count();
  return [
    ["B1-2: the field reads the derived 6", value === "6", `value ${value}`],
    [`B1-2: "${DERIVED_HINT}" is shown`, hint],
    ["B1-2: no identity line (J3: the anonymous lookup does nothing)", lines === 0, `${lines} found`],
  ];
}

interface CatalogRow { id: unknown; model_name: string; manufacturer: string; nominal_voltage: number }

async function urlIdScenario(page: Page): Promise<Check[]> {
  const r = await call("B2-1 catalogue GET", "GET", "/api/v1/batteries?page=1&limit=1");
  const row = (r.json as { result?: { batteries?: CatalogRow[] } } | null)?.result?.batteries?.[0];
  if (r.status !== 200 || !row) return [["B2-1: the catalogue has a first row (F6-5 when empty)", false, `status ${r.status} — ${r.text}`]];
  await openDesign(page, `/design-studio?systemVoltage=108&batteryCount=18&batteryId=${encodeURIComponent(String(row.id))}`);
  const want = `Battery: ${row.model_name} (${row.manufacturer})`;
  const line = await identityLine(page);
  const value = await page.locator(FIELD).inputValue();
  const derived = await page.getByText(/^Derived:/).count();
  return [
    [`B2-1: the field reads the catalogue's ${row.nominal_voltage}`, value === String(row.nominal_voltage), `value ${value}`],
    ['B2-1: no line starts "Derived:"', derived === 0, `${derived} found`],
    [`B2-1: the identity line reads "${want}"`, line === want, `got ${JSON.stringify(line)}`],
  ];
}

async function pickerScenario(page: Page): Promise<Check[]> {
  await openDesign(page, "/design-studio");
  await page.getByRole("button", { name: "Select Battery from Database" }).click({ timeout: WAIT_MS });
  const modal = page.locator("div.fixed.inset-0", { has: page.getByRole("heading", { name: "Select Battery Model" }) });
  await modal.locator("tbody tr").first().click({ timeout: WAIT_MS });
  const clear = page.getByTitle("Clear selection");
  await clear.waitFor({ state: "visible", timeout: WAIT_MS });
  const model = (await clear.locator("xpath=..").locator("div.text-sm").first().innerText()).trim();
  const line = await identityLine(page);
  const checks: Check[] = [[`B2-2: the identity line names the card's model "${model}"`,
    model !== "" && line !== null && line.startsWith(`Battery: ${model}`), `got ${JSON.stringify(line)}`]];
  checks.push(...bomChecks("B2-2", await generateBomModels(page), model));
  await clear.click();
  const gone = await page.locator(LINE).waitFor({ state: "detached", timeout: WAIT_MS }).then(() => true, () => false);
  return [...checks, ["B2-2: the card's X removes the identity line", gone]];
}

/** Each scenario on a fresh page so no seed leaks; `signedIn` adds the session cookie to the context. */
async function runScenarios(browser: Browser, signedIn: boolean, scenarios: [string, (p: Page) => Promise<Check[]>][]): Promise<Check[]> {
  const checks: Check[] = [];
  for (const [name, run] of scenarios) {
    const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
    if (signedIn) await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    try {
      checks.push(...(await run(page)));
    } catch (e: unknown) {
      checks.push([`${name} ran`, false, e instanceof Error ? e.message.split("\n")[0] : String(e)]);
    } finally {
      await context.close();
    }
  }
  return checks;
}

async function browserLegs(): Promise<void> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    await leg("RA-635B1", "browser legs", async () => [["Chromium available", false, String(error)]]);
    return;
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await leg("RA-635B1", "browser, anonymous: the hand-off identity reaches the sidebar and the BOM; an anonymous URL batteryId does nothing",
      () => runScenarios(browser, false, [["B1-1", handoffScenario], ["B1-2", anonymousIdScenario]]));
    if (!SESSION) console.log("SKIP  RA-635B2  set E2E_SESSION_COOKIE (signed-in catalogue legs)");
    else await leg("RA-635B2", "browser, signed in: the URL batteryId and the picker set the identity; the X clears it",
      () => runScenarios(browser, true, [["B2-1", urlIdScenario], ["B2-2", pickerScenario]]));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`EBATT-635 §8.A battery identity probe against ${BASE_URL}`);
  await leg("RA-635a", "the studio battery block stores the identity last and an identity-less save keeps its bytes", legA);
  if (process.env.BATTID_BROWSER === "1") await browserLegs();
  else {
    console.log("SKIP  RA-635B1  set BATTID_BROWSER=1");
    console.log("SKIP  RA-635B2  set BATTID_BROWSER=1 and E2E_SESSION_COOKIE");
  }
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-635 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
