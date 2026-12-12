/**
 * EBATT-943 §8.A Runtime Acceptance (final sprint) — UPS-1 duty sized from a module's
 * constant-power table.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0130:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ups-lookup
 *
 * Legs RA-943a–i: the `--seed-only` seed/read-back/cleanup (a); the exact printed 25 °C BOL
 * CP row and 4-module count (b); the duration refusal (c); the cold-temperature stamp (d); the
 * stored-window refusal (e); the no-CP-table refusal (f); the unprinted N/A cell refusal (g);
 * the entered end-of-life fraction (h); and the post-deploy route-envelope leg (i).
 *
 * The probe seeds only its own `ra943-` session fixture, manufacturer and two fictional
 * batteries, and deletes every row it wrote in a `finally`. Module rows are deleted explicitly
 * before their batteries: `node:sqlite` opens the file without the foreign-key pragma.
 */
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const ROUTE = `${BASE_URL}/api/v1/calculate/ups`;

const MANUFACTURER = "RA943 Labs";
const MANUFACTURER_ID = 9430;
const LFP_MODEL = "RA943-LFP-230";
const VRLA_MODEL = "RA943-VRLA-100";
const LFP_BATTERY_ID = 943001;
const VRLA_BATTERY_ID = 943002;

const USER_ID = "ra943-user";
const ORG_ID = "ra943-org";
const SESSION_ID = "ra943-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

const END_OF_LIFE_FRAGMENT =
  "end-of-life power estimated from the beginning-of-life table and the end-of-life fraction";
const COLD_FRAGMENT = "25 °C table used at 10 °C; no cold derate applied";

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-943");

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
  return `DELETE FROM battery_module_tables WHERE battery_id IN (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(VRLA_BATTERY_ID)});
DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};
DELETE FROM batteries WHERE id IN (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(VRLA_BATTERY_ID)});
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};`;
}

/** Fails before any leg when migration 0130 is not applied. */
function assertMigration(): void {
  const batteryColumns = rowsOf(`SELECT name FROM pragma_table_info('batteries')`);
  const hasColumn = batteryColumns.some((row) => row.name === "discharge_temp_max_c");
  const tables = rowsOf(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'battery_module_tables'`,
  );
  if (!hasColumn || tables.length !== 1) {
    throw new Error(
      "migration 0130 (lithium catalogue store) is not applied — run " +
        "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
}

function cleanup(): void {
  runSqlite(deleteSql());
}

/** Seeds the `ra943-` session fixture, the manufacturer, two products and three CP rows. */
function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra943-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '943', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA943 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
INSERT INTO manufacturers (id, name) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)});
INSERT INTO batteries
  (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
   length_mm, width_mm, height_mm, tenant_id, discharge_temp_min_c, discharge_temp_max_c)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(LFP_MODEL)}, 'LiFePO4',
   51.2, 16, 230, 600, 480, 90, 'ebatt', -10, 55),
  (${sqlInt(VRLA_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(VRLA_MODEL)}, 'VRLA',
   12, 6, 100, 330, 171, 220, 'ebatt', NULL, NULL);
INSERT INTO battery_module_tables
  (battery_id, kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 46, 120, 2400, 25, 'BOL'),
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 48, 120, 2500, 25, 'BOL'),
  (${sqlInt(LFP_BATTERY_ID)}, 'CP', 48, 240, 1300, 25, 'BOL');`);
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

async function post(body: Json, cookie?: string): Promise<Reply> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(
    ROUTE,
    { method: "POST", headers, body: JSON.stringify(body) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: "EBATT-943 POST calculate/ups" },
  );
  return { status: res.status, body: parseJson(res.text), headers: res.headers };
}

const errorOf = (reply: Reply): Json => (reply.body?.error ?? {}) as Json;
const resultOf = (reply: Reply): Json => (reply.body?.result ?? {}) as Json;
const factorOf = (reply: Reply, key: string): Json => {
  const factors = (resultOf(reply).factors ?? {}) as Json;
  return (factors[key] ?? {}) as Json;
};

function failure(reply: Reply, expectedMessage: string, exact: boolean): string | null {
  const error = errorOf(reply);
  const message = typeof error.message === "string" ? error.message : "";
  const messageOk = exact ? message === expectedMessage : message.includes(expectedMessage);
  return reply.status === 400 && error.type === "validation_error" && messageOk
    ? null
    : `status=${reply.status}, type=${clip(error.type)}, message=${clip(message)} — ${clip(reply.body)}`;
}

/** RA-943b: the exact printed 25 °C BOL row, 4 modules, default factors and both stamps. */
async function legB(): Promise<LegVerdict> {
  const reply = await post(
    { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
    COOKIE,
  );
  const result = resultOf(reply);
  const entry = (result.tableEntry ?? {}) as Json;
  const margin = factorOf(reply, "designMargin");
  const eol = factorOf(reply, "endOfLifeFraction");
  const provisional = typeof result.provisional === "string" ? result.provisional : "";
  const ok =
    reply.status === 200 &&
    Number(result.modules) === 4 &&
    Number(entry.durationMinutes) === 120 &&
    Number(entry.endVoltageV) === 46 &&
    Number(entry.valueW) === 2400 &&
    Number(entry.temperatureC) === 25 &&
    entry.lifeBasis === "BOL" &&
    Number(margin.value) === 1.1 &&
    margin.source === "default" &&
    Number(eol.value) === 0.8 &&
    eol.source === "default" &&
    provisional.includes(END_OF_LIFE_FRAGMENT) &&
    !provisional.includes("no cold derate") &&
    !provisional.includes("no hot derate");
  return ok
    ? null
    : `status=${reply.status}, modules=${clip(result.modules)}, entry=${clip(entry)}, ` +
        `margin=${clip(margin)}, eol=${clip(eol)}, provisional=${clip(provisional)} — ${clip(reply.body)}`;
}

/** RA-943c: a duration below the printed table refuses with the exact text. */
async function legC(): Promise<LegVerdict> {
  return failure(
    await post(
      { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 30, endVoltageV: 46 },
      COOKIE,
    ),
    "no rating below 2 h",
    true,
  );
}

/** RA-943d: a 10 °C design temperature uses the 25 °C table with the cold stamp, same count. */
async function legD(): Promise<LegVerdict> {
  const reply = await post(
    { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 120, endVoltageV: 46, temperature: 10 },
    COOKIE,
  );
  const result = resultOf(reply);
  const provisional = typeof result.provisional === "string" ? result.provisional : "";
  return reply.status === 200 &&
    Number(result.modules) === 4 &&
    provisional.includes(COLD_FRAGMENT)
    ? null
    : `status=${reply.status}, modules=${clip(result.modules)}, provisional=${clip(provisional)} — ${clip(reply.body)}`;
}

/** RA-943e: the stored discharge window refuses 56 °C. */
async function legE(): Promise<LegVerdict> {
  return failure(
    await post(
      { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 120, endVoltageV: 46, temperature: 56 },
      COOKIE,
    ),
    "above the maximum discharge temperature 55 °C",
    false,
  );
}

/** RA-943f: the VRLA product has no CP rows and refuses with the exact text. */
async function legF(): Promise<LegVerdict> {
  return failure(
    await post(
      { batteryId: VRLA_BATTERY_ID, loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
      COOKIE,
    ),
    "no CP table is stored for this product",
    true,
  );
}

/** RA-943g: the unprinted (240 min, 46 V) cell refuses instead of crossing to 48 V. */
async function legG(): Promise<LegVerdict> {
  return failure(
    await post(
      { batteryId: LFP_BATTERY_ID, loadKw: 6, durationMinutes: 180, endVoltageV: 46 },
      COOKIE,
    ),
    "no CP rating at 4 h to 46 V (the datasheet prints N/A)",
    true,
  );
}

/** RA-943h: an entered end-of-life fraction of 0.9 keeps the count at 4 and is marked entered. */
async function legH(): Promise<LegVerdict> {
  const reply = await post(
    {
      batteryId: LFP_BATTERY_ID,
      loadKw: 7,
      durationMinutes: 120,
      endVoltageV: 46,
      endOfLifeFraction: 0.9,
    },
    COOKIE,
  );
  const result = resultOf(reply);
  const eol = factorOf(reply, "endOfLifeFraction");
  return reply.status === 200 &&
    Number(result.modules) === 4 &&
    Number(eol.value) === 0.9 &&
    eol.source === "entered"
    ? null
    : `status=${reply.status}, modules=${clip(result.modules)}, eol=${clip(eol)} — ${clip(reply.body)}`;
}

/** RA-943i: the deployed route reaches D1 — a nonexistent product is a 400, not 404/500. */
async function deployedLeg(): Promise<LegVerdict> {
  const reply = await post({
    batteryId: 943999999,
    loadKw: 6,
    durationMinutes: 120,
    endVoltageV: 46,
  });
  const error = errorOf(reply);
  return reply.status === 400 && error.type === "validation_error"
    ? null
    : `status=${reply.status}, type=${clip(error.type)}, message=${clip(error.message)} — ${clip(reply.body)}`;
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
      `SELECT COUNT(*) AS n FROM batteries WHERE id IN (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(VRLA_BATTERY_ID)})`,
    );
    const cpRows = countOf(
      `SELECT COUNT(*) AS n FROM battery_module_tables
       WHERE battery_id = ${sqlInt(LFP_BATTERY_ID)} AND kind = 'CP'`,
    );
    if (sessions !== 1 || batteries !== 2 || cpRows !== 3) {
      console.error(
        `seed-only failed: session rows ${sessions} (expected 1), batteries ${batteries} ` +
          `(expected 2), CP rows ${cpRows} (expected 3)`,
      );
      return 1;
    }
    console.log(
      `seed-only: seeded and read back ${SESSION_ID}, 2 fictional batteries and 3 CP rows; cleaning up`,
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
      label: "EBATT-943 preview liveness",
    });
    await probe.leg("943b", legB);
    await probe.leg("943c", legC);
    await probe.leg("943d", legD);
    await probe.leg("943e", legE);
    await probe.leg("943f", legF);
    await probe.leg("943g", legG);
    await probe.leg("943h", legH);
  } catch (error) {
    probe.fail("943-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

/** `--deployed` runs no local SQL: only the route-envelope leg against the deployed base. */
async function deployed(): Promise<void> {
  await probe.leg("943i", deployedLeg);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else if (process.argv.includes("--deployed")) {
  void deployed();
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-943 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
