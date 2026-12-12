/**
 * EBATT-959 §8.A Runtime Acceptance (final sprint) — the UPS report's printed content.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0130:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ups-report
 *   UPS_REPORT_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ups-report   # Tester only
 *
 * Legs RA-959a–f: the `--seed-only` seed/read-back/cleanup (a); the 25 °C report text rendered
 * from a real route result (b); the 10 °C cold provisional stamp in the same document (c); the
 * 30-minute refusal with no result to render (d); the opt-in Chromium download (e); and the
 * post-deploy page/refusal envelope (f).
 *
 * The probe seeds only its own `ra959-` session fixture, manufacturer, one fictional LFP module
 * and two CP rows, and deletes every row it wrote in a `finally`. Module rows are deleted
 * explicitly before their battery: `node:sqlite` opens the file without the foreign-key pragma.
 */
import { SESSION_CONFIG } from "../src/lib/auth/types";
import type { UpsSizingResult } from "../src/lib/calculations/shared/ups-sizing-types";
import { extractPdfText, normalizePdfText } from "../e2e/fixtures/pdf-text";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const CALC_URL = `${BASE_URL}/api/v1/calculate/ups`;
const PAGE_URL = `${BASE_URL}/tools/ups-battery-sizing`;
const BROWSER = process.env.UPS_REPORT_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const FIXED_INSTANT = Date.UTC(2026, 11, 8, 22, 30); // 2026-12-09 11:30 Pacific/Auckland
const ZONE = "Pacific/Auckland";

const MANUFACTURER = "RA959 Labs";
const MANUFACTURER_ID = 9590;
const LFP_MODEL = "RA959-LFP-230";
const LFP_BATTERY_ID = 959001;

const USER_ID = "ra959-user";
const ORG_ID = "ra959-org";
const SESSION_ID = "ra959-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

const PRODUCT = {
  manufacturer_name: MANUFACTURER,
  model_name: LFP_MODEL,
  nominal_voltage: 51.2,
  nominal_capacity_ah: 230,
  cells_in_series: 16,
};

const COLD_FRAGMENT = "25 °C table used at 10 °C; no cold derate applied";

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-959");

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

const rowsOf = (sql: string): Json[] => runSqlite(sql) as Json[];

const countOf = (sql: string): number => {
  const row = rowsOf(sql)[0];
  return row ? Number(row.n) : 0;
};

/** Child module rows before the battery; then the dependent fixture tables in FK order. */
function deleteSql(): string {
  return `DELETE FROM battery_module_tables WHERE battery_id = ${sqlInt(LFP_BATTERY_ID)};
DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};
DELETE FROM batteries WHERE id = ${sqlInt(LFP_BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};`;
}

/** Fails before any leg when migration 0130 is not applied. */
function assertMigration(): void {
  const batteryColumns = rowsOf(`SELECT name FROM pragma_table_info('batteries')`);
  const names = batteryColumns.map((row) => String(row.name));
  const missing = ["cells_in_series", "discharge_temp_min_c", "discharge_temp_max_c"].filter(
    (column) => !names.includes(column),
  );
  const tables = rowsOf(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'battery_module_tables'`,
  );
  if (missing.length > 0 || tables.length !== 1) {
    throw new Error(
      "migration 0130 (lithium catalogue store) is not applied — missing " +
        `${missing.join(", ") || "battery_module_tables"}; run ` +
        "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
}

function cleanup(): void {
  runSqlite(deleteSql());
}

/** Seeds the `ra959-` session fixture, the manufacturer, one product and two CP rows. */
function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra959-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '959', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA959 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
INSERT INTO manufacturers (id, name) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)});
INSERT INTO batteries
  (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
   length_mm, width_mm, height_mm, tenant_id, discharge_temp_min_c, discharge_temp_max_c,
   cells_in_series, deactivated_at)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(LFP_MODEL)}, 'LiFePO4',
   51.2, 16, 230, 600, 480, 90, 'ebatt', -10, 55, 16, NULL);
INSERT INTO battery_module_tables
  (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 46, 120, 2400, 25, 'BOL'),
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 48, 120, 2500, 25, 'BOL');`);
}

interface Reply {
  status: number;
  body: Json | null;
  headers: Headers;
}

const parseJson = (text: string): Json | null => {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null; // a non-JSON body is reported in the leg's detail
  }
};

const resultOf = (reply: Reply): Json => (reply.body?.result ?? {}) as Json;
const errorOf = (reply: Reply): Json => (reply.body?.error ?? {}) as Json;

async function post(body: Json, cookie?: string): Promise<Reply> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(
    CALC_URL,
    { method: "POST", headers, body: JSON.stringify(body) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: "EBATT-959 POST calculate/ups" },
  );
  return { status: res.status, body: parseJson(res.text), headers: res.headers };
}

/**
 * Renders the EXACT shipped document from a real route result and reads its text once.
 *
 * Every expected string is retyped as a literal by the legs below; nothing here imports the
 * component's constants or the disclaimer, so an assertion cannot pass by comparing a constant
 * to itself. pdf.js detaches the input buffer, so each render is extracted exactly once.
 */
async function renderReportText(result: UpsSizingResult): Promise<string> {
  const [{ createElement }, { renderToBuffer }, reportModule, unpdf] = await Promise.all([
    import("react"),
    import("@react-pdf/renderer"),
    import("../src/components/tools/UpsSizingPDFReport"),
    import("unpdf"),
  ]);
  const element = createElement(reportModule.UpsSizingReport, {
    result,
    product: PRODUCT,
    generatedAt: FIXED_INSTANT,
    timeZone: ZONE,
  }) as unknown as React.ReactElement<import("@react-pdf/renderer").DocumentProps>;
  const buffer = await renderToBuffer(element);
  const { text } = await unpdf.extractText(new Uint8Array(buffer), { mergePages: true });
  const normalized = normalizePdfText(String(text));
  if (normalized.length === 0) {
    throw new Error("unpdf extracted 0 characters — an extractor failure, not a pass");
  }
  return normalized;
}

/** RA-959b: 25 °C report text — the printed row, 4 modules, product and the fixed date. */
async function legB(): Promise<LegVerdict> {
  const reply = await post(
    { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
    COOKIE,
  );
  const result = resultOf(reply);
  const entry = (result.tableEntry ?? {}) as Json;
  const served =
    reply.status === 200 &&
    Number(result.modules) === 4 &&
    Number(entry.durationMinutes) === 120 &&
    Number(entry.endVoltageV) === 46 &&
    Number(entry.valueW) === 2400 &&
    Number(entry.temperatureC) === 25 &&
    entry.lifeBasis === "BOL";
  if (!served) {
    return `status=${reply.status}, modules=${clip(result.modules)}, entry=${clip(entry)} — ${clip(reply.body)}`;
  }
  const text = await renderReportText(result as unknown as UpsSizingResult);
  const expected = [
    "4 modules",
    "120 min to 46 V",
    "2400 W at 25 °C",
    "BOL (beginning of life)",
    LFP_MODEL,
    "Generated 2026-12-09 11:30 (Pacific/Auckland)",
  ];
  const missing = expected.filter((needle) => !text.includes(needle));
  return missing.length === 0 ? null : `missing ${clip(missing)} in ${clip(text)}`;
}

/** RA-959c: the same duty at 10 °C prints the cold provisional sentence, still 4 modules. */
async function legC(): Promise<LegVerdict> {
  const reply = await post(
    {
      batteryId: LFP_BATTERY_ID,
      loadKw: 6,
      durationMinutes: 120,
      endVoltageV: 46,
      temperature: 10,
    },
    COOKIE,
  );
  const result = resultOf(reply);
  if (reply.status !== 200 || Number(result.modules) !== 4) {
    return `status=${reply.status}, modules=${clip(result.modules)} — ${clip(reply.body)}`;
  }
  const text = await renderReportText(result as unknown as UpsSizingResult);
  const expected = ["4 modules", "2400 W at 25 °C", "BOL (beginning of life)", COLD_FRAGMENT];
  const missing = expected.filter((needle) => !text.includes(needle));
  return missing.length === 0 ? null : `missing ${clip(missing)} in ${clip(text)}`;
}

/** RA-959d: 30 minutes refuses with the exact text and no result to render. */
async function legD(): Promise<LegVerdict> {
  const reply = await post(
    { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 30, endVoltageV: 46 },
    COOKIE,
  );
  const error = errorOf(reply);
  const message = typeof error.message === "string" ? error.message : "";
  const ok =
    reply.status === 400 &&
    error.type === "validation_error" &&
    message === "no rating below 2 h" &&
    reply.body?.result === undefined;
  return ok
    ? null
    : `status=${reply.status}, type=${clip(error.type)}, message=${clip(message)}, ` +
        `result=${clip(reply.body?.result)} — ${clip(reply.body)}`;
}

/** RA-959e: the opt-in Chromium drive of the real form (the Tester runs this). */
async function legE(): Promise<LegVerdict> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    return `browser leg needs a local preview; BASE_URL host is ${clip(host)}`;
  }
  let browser: Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>> | null = null;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(
      process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
    );
    const context = await browser.newContext({
      timezoneId: ZONE,
      acceptDownloads: true,
      viewport: { width: 1280, height: 900 },
    });
    try {
      // The fixed clock: the init-script Date override for the React render,
      // plus page.clock for anything that reads the page's clock.
      await context.addInitScript((iso: string): void => {
        const RealDate = Date;
        const fixed = new RealDate(iso).getTime();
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
      }, "2026-12-08T22:30:00Z");
      await context.addCookies([
        { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_ID, url: BASE_URL },
      ]);
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2026-12-08T22:30:00Z"));
      await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
      // A <select> <option> is never "visible" to Playwright; wait for attachment only.
      await page.waitForSelector(`#ups-product option[value="${LFP_BATTERY_ID}"]`, {
        state: "attached",
      });
      await page.selectOption("#ups-product", String(LFP_BATTERY_ID));
      await page.fill("#ups-temperature-c", "10");
      await page.getByRole("button", { name: "Size UPS" }).click();
      await page.getByTestId("ups-result").waitFor();

      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download UPS report" }).click(),
      ]);
      const filename = download.suggestedFilename();
      if (filename !== "ups-sizing-report-2026-12-09-Pacific-Auckland.pdf") {
        return `suggestedFilename=${clip(filename)}`;
      }
      const text = normalizePdfText(await extractPdfText(download));
      const missing = [
        "4 modules",
        "25 °C",
        "BOL (beginning of life)",
        COLD_FRAGMENT,
      ].filter((needle) => !text.includes(needle));
      return missing.length === 0 ? null : `missing ${clip(missing)} in ${clip(text)}`;
    } finally {
      await context.close();
    }
  } catch (err) {
    return `Chromium leg failed: ${errorText(err)}`;
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
  }
}

/** RA-959f: the deployed page and refusal envelope (no local SQL, no rendered report). */
async function deployedLeg(): Promise<LegVerdict> {
  const page = await probeFetch(PAGE_URL, { method: "GET" }, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-959 deployed page",
  });
  const reply = await post({
    batteryId: 959999999,
    loadKw: 6,
    durationMinutes: 120,
    endVoltageV: 46,
  });
  const error = errorOf(reply);
  const contentType = page.headers.get("content-type") ?? "";
  const ok =
    page.status === 200 &&
    contentType.includes("text/html") &&
    reply.status === 400 &&
    error.type === "validation_error";
  return ok
    ? null
    : `page=${page.status}/${clip(contentType)}, refusal=${reply.status}/${clip(error.type)} — ${clip(reply.body)}`;
}

/** The pre-handoff local-D1 proof: seed, read back, clean up; no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    assertMigration();
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    const batteries = countOf(
      `SELECT COUNT(*) AS n FROM batteries WHERE id = ${sqlInt(LFP_BATTERY_ID)}`,
    );
    const cpRows = countOf(
      `SELECT COUNT(*) AS n FROM battery_module_tables
       WHERE battery_id = ${sqlInt(LFP_BATTERY_ID)} AND kind = 'CP'`,
    );
    if (sessions !== 1 || batteries !== 1 || cpRows !== 2) {
      console.error(
        `seed-only failed: session rows ${sessions} (expected 1), batteries ${batteries} ` +
          `(expected 1), CP rows ${cpRows} (expected 2)`,
      );
      return 1;
    }
    console.log(
      `seed-only: seeded and read back ${SESSION_ID}, 1 fictional battery and 2 CP rows; cleaning up`,
    );
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  try {
    assertMigration();
    seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-959 preview liveness",
    });
    await probe.leg("959b", legB);
    await probe.leg("959c", legC);
    await probe.leg("959d", legD);
    if (BROWSER) {
      await probe.leg("959e", legE);
    } else {
      console.log(
        "NOTE  RA-959e — UPS_REPORT_BROWSER=1 not set; browser leg skipped (the Tester runs it)",
      );
    }
  } catch (error) {
    probe.fail("959-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

/** `--deployed` runs no local SQL: only the page/refusal envelope against the deployed base. */
async function deployed(): Promise<void> {
  await probe.leg("959f", deployedLeg);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else if (process.argv.includes("--deployed")) {
  void deployed();
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-959 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
