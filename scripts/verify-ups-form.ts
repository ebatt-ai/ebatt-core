/**
 * EBATT-950 Sprint 3 §8.A Runtime Acceptance — the UPS sizing form.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0130:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ups-form
 *   UPS_FORM_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ups-form   # Tester only
 *
 * Legs RA-950a–f: the `--seed-only` seed/read-back/cleanup (a); the anonymous eligibility
 * listing and its anon cookie (b); the page shell (c); the session POST that sizes 4 modules
 * and stamps the EOL sentence (d); the opt-in Chromium form drive (e); and the post-deploy
 * page/listing envelope (f).
 *
 * The probe seeds only its own `ra950-` session fixture, manufacturer and four fictional
 * batteries, and deletes every row it wrote in a `finally`. Module rows are deleted explicitly
 * before their batteries: `node:sqlite` opens the file without the foreign-key pragma. Three of
 * the four products are deliberately ineligible (CC-only, no table, deactivated) so leg b proves
 * the CP filter rather than merely finding a product.
 */
import { ANON_COOKIE_NAME } from "../src/lib/auth/anon-session";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LIST_URL = `${BASE_URL}/api/v1/batteries/ups-eligible`;
const CALC_URL = `${BASE_URL}/api/v1/calculate/ups`;
const PAGE_URL = `${BASE_URL}/tools/ups-battery-sizing`;
const BROWSER = process.env.UPS_FORM_BROWSER === "1";

const MANUFACTURER = "RA950 Labs";
const MANUFACTURER_ID = 9500;
const LFP_MODEL = "RA950-LFP-230";
const CC_MODEL = "RA950-CC-100";
const VRLA_MODEL = "RA950-VRLA-100";
const OLD_MODEL = "RA950-LFP-OLD";
const LFP_BATTERY_ID = 950001;
const CC_BATTERY_ID = 950002;
const VRLA_BATTERY_ID = 950003;
const OLD_BATTERY_ID = 950004;
const BATTERY_IDS = [LFP_BATTERY_ID, CC_BATTERY_ID, VRLA_BATTERY_ID, OLD_BATTERY_ID];
const INELIGIBLE_IDS = [CC_BATTERY_ID, VRLA_BATTERY_ID, OLD_BATTERY_ID];

const USER_ID = "ra950-user";
const ORG_ID = "ra950-org";
const SESSION_ID = "ra950-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

const END_OF_LIFE_FRAGMENT =
  "end-of-life power estimated from the beginning-of-life table";

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-950");

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

const rowsOf = (sql: string): Json[] => runSqlite(sql) as Json[];

const countOf = (sql: string): number => {
  const row = rowsOf(sql)[0];
  return row ? Number(row.n) : 0;
};

/** T2: child module rows before batteries; then the dependent fixture tables in FK order. */
function deleteSql(): string {
  return `DELETE FROM battery_module_tables WHERE battery_id IN (${BATTERY_IDS.map(sqlInt).join(", ")});
DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};
DELETE FROM batteries WHERE id IN (${BATTERY_IDS.map(sqlInt).join(", ")});
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};`;
}

/** Fails before any leg when migration 0130 is not applied. */
function assertMigration(): void {
  const batteryColumns = rowsOf(`SELECT name FROM pragma_table_info('batteries')`);
  const names = batteryColumns.map((row) => String(row.name));
  const missing = ["cells_in_series", "discharge_temp_max_c", "deactivated_at"].filter(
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

/** Seeds the `ra950-` session fixture, the manufacturer, four products and four module rows. */
function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra950-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '950', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA950 probe workspace', ${sqlLit(USER_ID)});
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
   51.2, 16, 230, 600, 480, 90, 'ebatt', -10, 55, 16, NULL),
  (${sqlInt(CC_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(CC_MODEL)}, 'LiFePO4',
   51.2, 16, 100, 600, 480, 90, 'ebatt', -10, 55, 16, NULL),
  (${sqlInt(VRLA_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(VRLA_MODEL)}, 'VRLA',
   12, 6, 100, 330, 171, 220, 'ebatt', NULL, NULL, NULL, NULL),
  (${sqlInt(OLD_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(OLD_MODEL)}, 'LiFePO4',
   51.2, 16, 100, 600, 480, 90, 'ebatt', -10, 55, 16, 1735689600);
INSERT INTO battery_module_tables
  (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 46, 120, 2400, 25, 'BOL'),
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 48, 120, 2500, 25, 'BOL'),
  (${sqlInt(CC_BATTERY_ID)}, 'CC', 44, 120, 120, 25, 'BOL'),
  (${sqlInt(OLD_BATTERY_ID)}, 'CP', 46, 120, 2400, 25, 'BOL');`);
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

async function get(url: string, cookie?: string, label = `EBATT-950 GET ${url}`): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(url, { method: "GET", headers }, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label,
  });
  return { status: res.status, body: parseJson(res.text), headers: res.headers };
}

/** RA-950b: the anonymous listing is CP-filtered and mints the anon cookie the POST spends. */
async function legB(): Promise<LegVerdict> {
  const reply = await get(LIST_URL, undefined, "EBATT-950 anonymous ups-eligible");
  const result = (reply.body?.result ?? {}) as Json;
  const products = Array.isArray(result.products) ? (result.products as unknown[]) : [];
  const ids = products.map((product) => Number((product as Json).id));
  const metadata = (reply.body?.metadata ?? {}) as Json;
  const setCookie = reply.headers.get("set-cookie") ?? "";
  const ok =
    reply.status === 200 &&
    reply.body?.success === true &&
    metadata.standard === "EBATT-950" &&
    setCookie.includes(ANON_COOKIE_NAME) &&
    ids.includes(LFP_BATTERY_ID) &&
    INELIGIBLE_IDS.every((id) => !ids.includes(id));
  return ok
    ? null
    : `status=${reply.status}, success=${clip(reply.body?.success)}, standard=${clip(metadata.standard)}, ` +
        `set-cookie=${clip(setCookie)}, ids=${clip(ids)} — ${clip(reply.body)}`;
}

/** RA-950c: the page renders the form root and its heading. */
async function legC(): Promise<LegVerdict> {
  const res = await probeFetch(PAGE_URL, { method: "GET" }, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-950 GET ups-battery-sizing page",
  });
  const contentType = res.headers.get("content-type") ?? "";
  const ok =
    res.status === 200 &&
    contentType.includes("text/html") &&
    res.text.includes('data-testid="ups-sizing-form"') &&
    res.text.includes("UPS Battery Sizing");
  return ok
    ? null
    : `status=${res.status}, content-type=${clip(contentType)}, ` +
        `form=${res.text.includes('data-testid="ups-sizing-form"')}, ` +
        `heading=${res.text.includes("UPS Battery Sizing")} — ${clip(res.text)}`;
}

/** RA-950d: the session POST sizes 4 modules and stamps the EOL sentence. */
async function legD(): Promise<LegVerdict> {
  const res = await probeFetch(
    CALC_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({
        batteryId: LFP_BATTERY_ID,
        loadKw: 6,
        durationMinutes: 120,
        endVoltageV: 46,
      }),
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: "EBATT-950 POST calculate/ups" },
  );
  const reply: Reply = { status: res.status, body: parseJson(res.text), headers: res.headers };
  const result = resultOf(reply);
  const provisional = typeof result.provisional === "string" ? result.provisional : "";
  const ok =
    reply.status === 200 &&
    Number(result.modules) === 4 &&
    result.methodVersion === "UPS-1" &&
    provisional.includes(END_OF_LIFE_FRAGMENT);
  return ok
    ? null
    : `status=${reply.status}, modules=${clip(result.modules)}, ` +
        `methodVersion=${clip(result.methodVersion)}, provisional=${clip(provisional)} — ${clip(reply.body)}`;
}

/** RA-950e: the opt-in Chromium drive of the real form (the Tester runs this). */
async function legE(): Promise<LegVerdict> {
  let browser: Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>> | null = null;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(
      process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
    );
    const context = await browser.newContext();
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_ID, url: BASE_URL },
    ]);
    const page = await context.newPage();

    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.selectOption("#ups-product", String(LFP_BATTERY_ID));
    await page.getByRole("button", { name: "Size UPS" }).click();
    await page.getByTestId("ups-result").waitFor();
    const resultText = await page.getByTestId("ups-result").innerText();
    if (!resultText.includes("4 modules")) {
      return `result does not show 4 modules: ${clip(resultText)}`;
    }

    const options = await page.locator("#ups-product option").allInnerTexts();
    if (!options.some((option) => option.includes(LFP_MODEL))) {
      return `picker lacks ${LFP_MODEL}: ${clip(options)}`;
    }
    const offered = [CC_MODEL, VRLA_MODEL, OLD_MODEL].filter((model) =>
      options.some((option) => option.includes(model)),
    );
    return offered.length === 0 ? null : `picker offers ineligible models: ${offered.join(", ")}`;
  } catch (err) {
    return `Chromium leg failed: ${errorText(err)}`;
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
  }
}

/** RA-950f: the deployed page and listing envelope (no local SQL). */
async function deployedLeg(): Promise<LegVerdict> {
  const page = await probeFetch(PAGE_URL, { method: "GET" }, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-950 deployed page",
  });
  const listing = await get(LIST_URL, undefined, "EBATT-950 deployed ups-eligible");
  const contentType = page.headers.get("content-type") ?? "";
  const products = ((listing.body?.result as Json | undefined)?.products ?? null) as unknown;
  const ok =
    page.status === 200 &&
    contentType.includes("text/html") &&
    page.text.includes('data-testid="ups-sizing-form"') &&
    listing.status === 200 &&
    listing.body?.success === true &&
    Array.isArray(products);
  return ok
    ? null
    : `page=${page.status}/${clip(contentType)} (form=${page.text.includes('data-testid="ups-sizing-form"')}), ` +
        `listing=${listing.status}, success=${clip(listing.body?.success)}, products=${clip(products)}`;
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
      `SELECT COUNT(*) AS n FROM batteries WHERE id IN (${BATTERY_IDS.map(sqlInt).join(", ")})`,
    );
    const moduleRows = countOf(
      `SELECT COUNT(*) AS n FROM battery_module_tables
       WHERE battery_id IN (${BATTERY_IDS.map(sqlInt).join(", ")})`,
    );
    if (sessions !== 1 || batteries !== 4 || moduleRows !== 4) {
      console.error(
        `seed-only failed: session rows ${sessions} (expected 1), batteries ${batteries} ` +
          `(expected 4), module rows ${moduleRows} (expected 4)`,
      );
      return 1;
    }
    console.log(
      `seed-only: seeded and read back ${SESSION_ID}, 4 fictional batteries and 4 module rows; cleaning up`,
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
      label: "EBATT-950 preview liveness",
    });
    await probe.leg("950b", legB);
    await probe.leg("950c", legC);
    await probe.leg("950d", legD);
    if (BROWSER) {
      await probe.leg("950e", legE);
    } else {
      console.log("NOTE  RA-950e — UPS_FORM_BROWSER=1 not set; browser leg skipped (the Tester runs it)");
    }
  } catch (error) {
    probe.fail("950-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

/** `--deployed` runs no local SQL: only the page/listing envelope against the deployed base. */
async function deployed(): Promise<void> {
  await probe.leg("950f", deployedLeg);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else if (process.argv.includes("--deployed")) {
  void deployed();
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-950 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
