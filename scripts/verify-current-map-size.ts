/**
 * EBATT-977 §8.A Runtime Acceptance (final sprint) — the stored current map sizes a lithium
 * battery through the public route, the shipped summary and the paid PDF.
 *
 * WHAT IT PROVES, browser-free and same-origin against a real Workers preview whose local D1 is
 * migrated through 0133:
 *   RA-5500a  GET /tools/ieee-485-battery-sizing returns 200 with an HTML content type.
 *   RA-5500b  the §4.8 body with no batteryId returns 200, lithiumSizing.currentMap absent,
 *             ratedAhOneDecimal 144.7, headline 145, governedBy "ampere-hours", racks 2 / 3 and
 *             the "no cold derate applied" provisional sentence.
 *   RA-5500c  the same body with batteryId returns 200 and the full map applied: status
 *             "applied", governed, requiredAh 300, moduleAh 100, modulesRequired 3,
 *             appliedTemperatureC 0, governedBy "current", headline 300, racks 3 / 4 and no
 *             "Low charge:" warning.
 *   RA-5500d  the governing step is step 2: stepIndex 1, 60 A, 66.0 A required, 20 % row,
 *             30 A continuous limit; the messages name it and the final step's module current is
 *             20 A of 30 A.
 *   RA-5500e  renderToStaticMarkup of the shipped LithiumSizingSummary with the live block prints
 *             both messages and "Racks: 3 required / 4 installed".
 *   RA-5500f  renderToBuffer of the shipped BatteryReport with the live result and unpdf
 *             extraction carries "Current map" and the raised-battery sentence.
 *   RA-5500g  after deleting the 80 % row the same body returns status "partial", governed false,
 *             headline 145, the partial stamp and "covers 1 of 2 steps".
 *   RA-5500h  a map whose coldest row is 25 °C refuses the 0 °C design with 400 validation_error
 *             naming "coldest current-map row 25 °C" and no result.
 *   RA-5500i  the entered rack size cannot shrink the map's answer: rackAh 50 still gives
 *             requiredAh 300, modulesRequired 3 and racks 6 / 7.
 *
 * WHAT IT DOES NOT PROVE: the picker click-through, the grid's Save button and a real browser PDF
 * download are covered by the jsdom tests and the manual checklist (SPEC §8.A). The probe drives
 * the same route, the same summary component and the same PDF component the pages ship. The
 * production store is empty until an operator imports a map, so the post-deploy check is the page
 * and the route's unauthenticated shape.
 *
 * Local only: it writes the preview's local D1. A non-local BASE_URL is one recorded failure
 * before any seed. It never self-skips.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-current-map-size.ts
 *        npx tsx scripts/verify-current-map-size.ts --seed-only   # seed/read-back/cleanup, no preview
 */
import * as nodeModule from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import type { CurrentMapCell } from "../src/lib/batteries/current-map-schemas";
import type { IEEE485LithiumSizing } from "../src/lib/calculations/shared/ieee485-lithium-result";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const MANUFACTURER_ID = 9770;
const BATTERY_ID = 977230;
const MANUFACTURER = "RA977 Labs";
const MODEL = "RA977-LFP-100";
const USER = "ra977-operator";
const SESSION = "ra977-session-operator";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const RAISED_SENTENCE = "The current map raised the battery to 300.0 Ah";
const PARTIAL_STAMP = "current map covers only part of the duty cycle";

const FULL_MAP: readonly CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 30, short_time_a: null, short_time_seconds: null },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
];
const PARTIAL_MAP: readonly CurrentMapCell[] = FULL_MAP.filter(
  (cell) => cell.state_of_charge_pct === 80,
);
const WRONG_TEMP_MAP: readonly CurrentMapCell[] = [{ ...FULL_MAP[1], temperature_c: 25 }];

const probe = createProbe("EBATT-977");
let seeded = false;
let applied: CalcResult | null = null;
let serverOnlyStubbed = false;

interface CurrentMapBlock {
  status?: string;
  appliedTemperatureC?: number;
  moduleAh?: number;
  modulesRequired?: number;
  requiredAh?: number;
  governed?: boolean;
  governing?: {
    stepIndex?: number;
    amperes?: number;
    requiredAmperes?: number;
    stateOfChargePct?: number;
    limitA?: number;
    limitBasis?: string;
  } | null;
  steps?: readonly {
    stepIndex?: number;
    moduleCurrentA?: number | null;
    limitA?: number | null;
  }[];
  messages?: readonly string[];
}

interface CalcResult {
  requiredCellCapacity?: number;
  lithiumSizing?: {
    headlineAh?: number;
    ratedAhOneDecimal?: number;
    governedBy?: string;
    provisional?: string | null;
    warnings?: readonly string[];
    systemVoltage?: number;
    racks?: { racksRequired?: number; racksInstalled?: number };
    currentMap?: CurrentMapBlock;
  };
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { type?: string; message?: string };
}

interface Reply {
  status: number;
  body: Envelope | null;
  text: string;
}

const clip = (value: unknown): string => JSON.stringify(value)?.slice(0, 300) ?? "undefined";
const near = (value: number | undefined | null, expected: number, epsilon = 1e-6): boolean =>
  typeof value === "number" && Math.abs(value - expected) <= epsilon;
/** A leg's verdict: null when it held, otherwise the reason it failed. */
const verdict = (ok: boolean, reason: string): LegVerdict => (ok ? null : reason);

function deleteSql(): string {
  return `DELETE FROM battery_current_maps WHERE battery_id = ${sqlInt(BATTERY_ID)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER)};
DELETE FROM users WHERE id = ${sqlLit(USER)};
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};`;
}

function assertMigration(): void {
  const tables = runSqlite(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'battery_current_maps'`,
  );
  if (tables.length !== 1) {
    throw new Error(
      "migration 0133 (battery_current_maps) is not applied — run " +
        "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
}

function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(USER)}, ${sqlLit("ra977-operator@e2e.invalid")}, 1, 'e2e.invalid', 'business', 'RA', '977-op', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER)}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${sqlLit(SESSION)}, ${sqlLit(USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, 'org_ebatt');
INSERT INTO manufacturers (id, name) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)});
INSERT INTO batteries
  (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES
  (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'LiFePO4', 51.2, 16, 100, 600, 480, 90, 'ebatt');`);
  seeded = true;
}

function cleanup(): void {
  runSqlite(deleteSql());
  seeded = false;
}

function writeMap(cells: readonly CurrentMapCell[]): void {
  const values = cells.map(
    (cell) =>
      `(${sqlInt(BATTERY_ID)}, ${sqlInt(cell.temperature_c)}, ${sqlInt(cell.state_of_charge_pct)}, ${sqlInt(cell.continuous_a)}, ${cell.short_time_a === null ? "NULL" : sqlInt(cell.short_time_a)}, ${cell.short_time_seconds === null ? "NULL" : sqlInt(cell.short_time_seconds)})`,
  );
  runSqlite(
    `DELETE FROM battery_current_maps WHERE battery_id = ${sqlInt(BATTERY_ID)};\n` +
      (values.length === 0
        ? ""
        : `INSERT INTO battery_current_maps (battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds) VALUES\n${values.join(",\n")};`),
  );
}

/** The §4.8 body; `batteryId` and `lithium.rackAh` are added only when a leg sets them. */
function body(extra: { batteryId?: number; rackAh?: number }): Record<string, unknown> {
  return {
    ...(extra.batteryId === undefined ? {} : { batteryId: extra.batteryId }),
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.48,
        current: 10,
        startTime: 0,
        endTime: 540,
        duration: 540,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-977 base",
      },
      {
        id: 2,
        type: "dc",
        power: 2.88,
        current: 60,
        startTime: 540,
        endTime: 550,
        duration: 10,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-977 peak",
      },
    ],
    batteryType: "lithium",
    systemVoltage: 48,
    temperature: 0,
    designMargin: 1.1,
    lithium: {
      cellsInSeries: 15,
      ...(extra.rackAh === undefined ? {} : { rackAh: extra.rackAh }),
    },
  };
}

async function post(calcBody: Record<string, unknown>, label: string): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { cookie: COOKIE, "content-type": "application/json" },
      body: JSON.stringify(calcBody),
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text: res.text };
}

/** Text view of React 19 markup: strip comments and tags, decode entities, collapse. */
function renderedText(markup: string): string {
  return markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Collapse a rendered PDF's whitespace so a wrapped line still matches. */
function collapse(value: string): string {
  return value.replace(/-\s*/g, "").replace(/\s+/g, " ").trim();
}

/** The empty ES module `server-only` resolves to inside this probe process. */
const EMPTY_MODULE_URL = "data:text/javascript,export {};";

type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

/** Maps the bare `server-only` specifier to an empty module once per process. */
function stubServerOnly(): void {
  if (serverOnlyStubbed) return;
  const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;
  if (typeof registerHooks !== "function") {
    throw new Error(
      `node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`,
    );
  }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: EMPTY_MODULE_URL, shortCircuit: true };
      return next(specifier, context);
    },
  });
  serverOnlyStubbed = true;
}

function resultOf(reply: Reply): CalcResult | string {
  if (reply.status !== 200) return `status ${reply.status}: ${reply.text.slice(0, 200)}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

function currentMapOf(result: CalcResult): CurrentMapBlock | undefined {
  return result.lithiumSizing?.currentMap;
}

function setup(): void {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`BASE_URL ${BASE_URL} is not a local preview; this probe writes the preview's local D1`);
  }
  assertMigration();
  seed();
}

async function legs(): Promise<void> {
  await probe.leg("5500a", async () => {
    const page = await probeFetch(`${BASE_URL}/tools/ieee-485-battery-sizing`, {}, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-977 calculator page",
    });
    const type = page.headers.get("content-type") ?? "";
    return verdict(page.status === 200 && type.includes("text/html"), `status=${page.status} content-type=${clip(type)}`);
  });

  await probe.leg("5500b", async () => {
    const reply = await post(body({}), "EBATT-977 no-map POST");
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    const map = currentMapOf(result);
    if (map !== undefined) return `currentMap is present without a batteryId: ${clip(map)}`;
    const provisional = block.provisional ?? "";
    return verdict(
      block.ratedAhOneDecimal === 144.7 &&
        block.headlineAh === 145 &&
        block.governedBy === "ampere-hours" &&
        block.racks?.racksRequired === 2 &&
        block.racks?.racksInstalled === 3 &&
        provisional.includes("no cold derate applied"),
      `ratedAhOneDecimal=${String(block.ratedAhOneDecimal)} headline=${String(block.headlineAh)} governedBy=${String(block.governedBy)} racks=${clip(block.racks)} provisional=${clip(provisional)}`,
    );
  });

  await probe.leg("5500c", async () => {
    writeMap(FULL_MAP);
    const reply = await post(body({ batteryId: BATTERY_ID }), "EBATT-977 full-map POST");
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    const map = currentMapOf(result);
    if (map === undefined) return "result.lithiumSizing.currentMap is missing";
    applied = result;
    const lowCharge = (result.lithiumSizing?.warnings ?? []).filter((warning) =>
      warning.startsWith("Low charge:"),
    );
    return verdict(
      map.status === "applied" &&
        map.governed === true &&
        near(map.requiredAh, 300) &&
        map.moduleAh === 100 &&
        map.modulesRequired === 3 &&
        map.appliedTemperatureC === 0 &&
        result.lithiumSizing?.governedBy === "current" &&
        result.lithiumSizing?.headlineAh === 300 &&
        result.lithiumSizing?.racks?.racksRequired === 3 &&
        result.lithiumSizing?.racks?.racksInstalled === 4 &&
        lowCharge.length === 0,
      `status=${String(map.status)} governed=${String(map.governed)} requiredAh=${String(map.requiredAh)} moduleAh=${String(map.moduleAh)} modulesRequired=${String(map.modulesRequired)} appliedTemperatureC=${String(map.appliedTemperatureC)} governedBy=${String(result.lithiumSizing?.governedBy)} headline=${String(result.lithiumSizing?.headlineAh)} racks=${clip(result.lithiumSizing?.racks)} lowCharge=${clip(lowCharge)}`,
    );
  });

  await probe.leg("5500d", async () => {
    const map = applied === null ? undefined : currentMapOf(applied);
    if (map === undefined) return "RA-5500c did not capture a currentMap block";
    const governing = map.governing;
    if (governing === undefined || governing === null) return "currentMap.governing is null";
    const peak = map.steps?.[1];
    const messages = map.messages ?? [];
    const named = messages.some(
      (message) => message.includes("step 2") && message.includes("66.0 A") && message.includes("30.0 A"),
    );
    return verdict(
      governing.stepIndex === 1 &&
        governing.amperes === 60 &&
        near(governing.requiredAmperes, 66) &&
        governing.stateOfChargePct === 20 &&
        governing.limitA === 30 &&
        governing.limitBasis === "continuous" &&
        named &&
        peak?.moduleCurrentA === 20 &&
        peak?.limitA === 30,
      `governing=${clip(governing)} named=${String(named)} peak=${clip(peak)} messages=${clip(messages)}`,
    );
  });

  await probe.leg("5500e", async () => {
    const block = applied?.lithiumSizing;
    const map = applied === null ? undefined : currentMapOf(applied);
    if (block === undefined || map === undefined) return "RA-5500c did not capture a currentMap block";
    stubServerOnly();
    const { LithiumSizingSummary } = await import("../src/components/tools/LithiumSizingSummary");
    const markup = renderToStaticMarkup(
      createElement(LithiumSizingSummary, {
        lithiumSizing: block as unknown as IEEE485LithiumSizing,
      }),
    );
    const text = renderedText(markup);
    const missingMessages = (map.messages ?? []).filter(
      (message) => !text.includes(renderedText(message)),
    );
    return verdict(
      missingMessages.length === 0 && text.includes("Racks: 3 required / 4 installed"),
      `missingMessages=${clip(missingMessages)} racks=${String(text.includes("Racks: 3 required / 4 installed"))} text=${clip(text.slice(0, 400))}`,
    );
  });

  await probe.leg("5500f", async () => {
    const result = applied;
    if (result === null) return "RA-5500c did not capture a result";
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    stubServerOnly();
    const { makeIEEE485Props } = await import("../src/__tests__/reports/ieee485-pdf-report-fixture");
    const { BatteryReport } = await import("../src/components/tools/IEEE485PDFReport");
    const base = makeIEEE485Props({ loadCount: 2, periodCount: 2 });
    const props = {
      ...base,
      savedAt: "2026-01-01",
      batterySpecs: {
        ...base.batterySpecs,
        type: "lithium",
        typeName: "Lithium-Ion",
        capacity: result.requiredCellCapacity ?? base.batterySpecs.capacity,
        voltage: block.systemVoltage ?? base.batterySpecs.voltage,
      },
      ieee485Result: result as unknown as (typeof base)["ieee485Result"],
    };
    const { renderToBuffer } = await import("@react-pdf/renderer");
    // The component's props are the report's, not @react-pdf's DocumentProps; cast the
    // element exactly as the report tests do (ieee485-lfp-page-labels.test.tsx).
    const element = createElement(BatteryReport, props) as unknown as Parameters<
      typeof renderToBuffer
    >[0];
    const buffer = await renderToBuffer(element);
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
    const rendered = collapse(String(text));
    return verdict(
      rendered.includes("Current map") && rendered.includes(collapse(RAISED_SENTENCE)),
      `hasHeading=${String(rendered.includes("Current map"))} hasRaised=${String(rendered.includes(collapse(RAISED_SENTENCE)))} excerpt=${clip(rendered.slice(0, 400))}`,
    );
  });

  await probe.leg("5500g", async () => {
    writeMap(PARTIAL_MAP);
    const reply = await post(body({ batteryId: BATTERY_ID }), "EBATT-977 partial-map POST");
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    const map = currentMapOf(result);
    if (map === undefined) return "result.lithiumSizing.currentMap is missing";
    const provisional = result.lithiumSizing?.provisional ?? "";
    const coverage = (map.messages ?? []).some((message) => message.includes("covers 1 of 2 steps"));
    return verdict(
      map.status === "partial" &&
        map.governed === false &&
        result.lithiumSizing?.headlineAh === 145 &&
        provisional.endsWith(PARTIAL_STAMP) &&
        coverage,
      `status=${String(map.status)} governed=${String(map.governed)} headline=${String(result.lithiumSizing?.headlineAh)} provisional=${clip(provisional)} coverage=${String(coverage)} messages=${clip(map.messages)}`,
    );
  });

  await probe.leg("5500h", async () => {
    writeMap(WRONG_TEMP_MAP);
    const reply = await post(body({ batteryId: BATTERY_ID }), "EBATT-977 wrong-temperature POST");
    const message = reply.body?.error?.message ?? "";
    return verdict(
      reply.status === 400 &&
        reply.body?.error?.type === "validation_error" &&
        message.includes("coldest current-map row 25 °C") &&
        reply.body?.result === undefined,
      `status=${reply.status} type=${String(reply.body?.error?.type)} message=${clip(message)} hasResult=${String(reply.body?.result !== undefined)}`,
    );
  });

  await probe.leg("5500i", async () => {
    writeMap(FULL_MAP);
    const reply = await post(
      body({ batteryId: BATTERY_ID, rackAh: 50 }),
      "EBATT-977 entered-rack POST",
    );
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    const map = currentMapOf(result);
    if (map === undefined) return "result.lithiumSizing.currentMap is missing";
    return verdict(
      near(map.requiredAh, 300) &&
        map.modulesRequired === 3 &&
        result.lithiumSizing?.racks?.racksRequired === 6 &&
        result.lithiumSizing?.racks?.racksInstalled === 7,
      `requiredAh=${String(map.requiredAh)} modulesRequired=${String(map.modulesRequired)} racks=${clip(result.lithiumSizing?.racks)}`,
    );
  });
}

async function main(): Promise<void> {
  try {
    setup();
    await probeFetch(`${BASE_URL}/api/auth/check`, {}, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-977 preview liveness",
    });
  } catch (error) {
    try {
      if (seeded) cleanup();
    } catch (cleanupError) {
      console.error(`cleanup failed: ${errorText(cleanupError)}`);
    }
    probe.fail("5500-setup", errorText(error));
    probe.finish();
    return;
  }
  try {
    await legs();
  } finally {
    try {
      if (seeded) cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

if (SEED_ONLY) {
  try {
    setup();
    const sessions = runSqlite(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION)}`,
    )[0]?.n;
    const batteries = runSqlite(
      `SELECT COUNT(*) AS n FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`,
    )[0]?.n;
    const maps = runSqlite(
      `SELECT COUNT(*) AS n FROM battery_current_maps WHERE battery_id = ${sqlInt(BATTERY_ID)}`,
    )[0]?.n;
    writeMap(FULL_MAP);
    const written = runSqlite(
      `SELECT COUNT(*) AS n FROM battery_current_maps WHERE battery_id = ${sqlInt(BATTERY_ID)}`,
    )[0]?.n;
    if (Number(sessions) !== 1 || Number(batteries) !== 1 || Number(maps) !== 0 || Number(written) !== 2) {
      throw new Error(
        `seed-only read-back: sessions=${String(sessions)} batteries=${String(batteries)} maps=${String(maps)} written=${String(written)}`,
      );
    }
    console.log("EBATT-977 seed check: seeded, wrote 2 map rows and cleaned");
    process.exitCode = 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    process.exitCode = 1;
  } finally {
    try {
      if (seeded) cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-5500 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
