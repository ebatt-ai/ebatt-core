/**
 * EBATT-940 §8.A Runtime Acceptance (final sprint) — the lithium module catalogue store.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through 0130:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- lithium-catalogue-store
 *
 * Legs RA-940a–h: the `--seed-only` seed/read-back/cleanup (a); the LFP battery stores all 19
 * printed values (b); exactly the two printed module rows, with the N/A CP 46 V / 60 min row absent
 * (c); GET /api/v1/batteries/940230 returns 200 with `lithium_module` and `module_tables` (d); the
 * list route returns the module with its `lithium_module` block (e); a second import is idempotent
 * (f); five in-process refusals each name their cause (g); GET /api/v1/batteries/940100 has no
 * `lithium_module` key and `module_tables: []` (h).
 *
 * The probe seeds only its own `ra940-` session fixture and two fictional batteries, imports the
 * fictional CSV through the Sprint 3 parser/emitter, and deletes every row it wrote in a `finally`
 * (module rows explicitly first: `node:sqlite` opens the file without the foreign-key pragma). No
 * products are created, and no real product name enters the repo.
 */
import { readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  LITHIUM_MODULE_COLUMNS,
  validateLithiumModuleWrite,
  type BatteryModuleTableRow,
  type LithiumModuleFill,
} from "../src/lib/batteries/lithium-module-schemas";
import {
  parseLithiumCsv,
  productKey,
  renderLithiumImportSql,
  resolveLithiumWrites,
} from "./lib/lithium-import";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

const MANUFACTURER = "RA940 Labs";
const LFP_MODEL = "RA940-LFP-230";
const VRLA_MODEL = "RA940-VRLA-100";
const MANUFACTURER_ID = 9400;
const LFP_BATTERY_ID = 940230;
const VRLA_BATTERY_ID = 940100;
const FIXTURE_PATH = "src/lib/batteries/__tests__/fixtures/lithium-module-fictional.csv";

const USER_ID = "ra940-user";
const ORG_ID = "ra940-org";
const SESSION_ID = "ra940-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

/** The 19 values the fictional fixture prints (SPEC §4.4, RA-940b). */
const EXPECTED_FILL: LithiumModuleFill = {
  cells_in_series: 16,
  module_low_voltage_disconnect_v: 43.2,
  charge_voltage_v: 58.4,
  bms_discharge_cutoff_a: 100,
  short_time_peak_w: 4800,
  short_time_peak_w_seconds: 10,
  short_time_peak_a: 230,
  short_time_peak_a_seconds: 10,
  charge_current_limit_a: 80,
  charge_temp_min_c: 0,
  charge_temp_max_c: 45,
  discharge_temp_min_c: -10,
  discharge_temp_max_c: 55,
  cycle_life_cycles: 6000,
  cycle_life_rate_c: 0.5,
  cycle_life_temp_c: 25,
  cycle_life_depth_pct: 80,
  cycle_life_end_soh_pct: 80,
  calendar_life_years: 10,
};

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-940");

/** `Object.hasOwn` is ES2022; the repo compiles to ES2017. */
const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

const countOf = (sql: string): number => {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
};

const rowsOf = (sql: string): Json[] => runSqlite(sql) as Json[];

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

/** Fails before any leg when Sprint 1's migration has not been applied. */
function assertMigration(): void {
  const batteryColumns = rowsOf(`SELECT name FROM pragma_table_info('batteries')`);
  const hasColumn = batteryColumns.some((row) => row.name === "cells_in_series");
  const tables = rowsOf(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'battery_module_tables'`);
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

/** Seeds the `ra940-` session fixture, the manufacturer and the two fictional batteries. */
function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra940-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '940', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA940 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
INSERT INTO manufacturers (id, name) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)});
INSERT INTO batteries
  (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah,
   length_mm, width_mm, height_mm, tenant_id)
VALUES
  (${sqlInt(LFP_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(LFP_MODEL)}, 'LiFePO4',
   51.2, 16, 230, 600, 480, 90, 'ebatt'),
  (${sqlInt(VRLA_BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(VRLA_MODEL)}, 'VRLA',
   12, 6, 100, 330, 171, 220, 'ebatt');`);
}

/** Reads the committed fixture, resolves it against the seeded rows and applies the rendered SQL. */
function importFixture(): void {
  const products = parseLithiumCsv(readFileSync(FIXTURE_PATH, "utf-8"));
  const resolved = new Map(
    rowsOf(
      `SELECT b.id, m.name AS manufacturer_name, b.model_name, b.chemistry
       FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id
       WHERE b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`,
    ).map((row) => [
      productKey(String(row.manufacturer_name), String(row.model_name)),
      { id: Number(row.id), chemistry: String(row.chemistry) },
    ]),
  );
  const writes = resolveLithiumWrites(products, resolved);
  runSqlite(renderLithiumImportSql(writes));
}

function lfpFillRow(): Json | undefined {
  return rowsOf(
    `SELECT ${LITHIUM_MODULE_COLUMNS.join(", ")} FROM batteries WHERE id = ${sqlInt(LFP_BATTERY_ID)}`,
  )[0];
}

function lfpTableRows(): Json[] {
  return rowsOf(
    `SELECT kind, end_voltage_v, duration_minutes, value, temperature_c, life_basis
     FROM battery_module_tables WHERE battery_id = ${sqlInt(LFP_BATTERY_ID)}
     ORDER BY kind, temperature_c, life_basis, end_voltage_v DESC, duration_minutes ASC`,
  );
}

/** RA-940b: all 19 columns stored exactly as the fixture prints them. */
function legB(): void {
  const row = lfpFillRow();
  const wrong = LITHIUM_MODULE_COLUMNS.filter(
    (column) => Number(row?.[column]) !== EXPECTED_FILL[column],
  );
  probe.check(
    "940b",
    row !== undefined && wrong.length === 0,
    `battery ${LFP_BATTERY_ID} wrong/missing columns: ${clip(wrong)} — ${clip(row)}`,
  );
}

/** RA-940c: exactly the two printed rows; the CP 46 V / 60 min N/A row is absent. */
function legC(): void {
  const rows = lfpTableRows();
  const cp = rows.find(
    (row) => row.kind === "CP" && Number(row.end_voltage_v) === 46 && Number(row.duration_minutes) === 120,
  );
  const cc = rows.find(
    (row) => row.kind === "CC" && Number(row.end_voltage_v) === 44 && Number(row.duration_minutes) === 120,
  );
  const naRow = rows.some(
    (row) => row.kind === "CP" && Number(row.end_voltage_v) === 46 && Number(row.duration_minutes) === 60,
  );
  probe.check(
    "940c",
    rows.length === 2 &&
      cp !== undefined &&
      Number(cp.value) === 2400 &&
      Number(cp.temperature_c) === 25 &&
      cp.life_basis === "BOL" &&
      cc !== undefined &&
      Number(cc.value) === 120 &&
      Number(cc.temperature_c) === 10 &&
      cc.life_basis === "EOL" &&
      !naRow,
    `rows=${rows.length} (expected 2), cp=${clip(cp)}, cc=${clip(cc)}, has CP 46V/60min=${naRow} (expected false)`,
  );
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null; // a non-JSON body is reported in the leg's detail
  }
}

async function get(path: string): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: COOKIE } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-940 GET ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

const resultOf = (json: Json | null): Json => (json?.result ?? {}) as Json;

/** RA-940d: the detail route returns the lithium block and the printed module table. */
async function legD(): Promise<void> {
  const detail = await get(`/api/v1/batteries/${LFP_BATTERY_ID}`);
  const result = resultOf(detail.json);
  const battery = (result.battery ?? {}) as Json;
  const lithium = (battery.lithium_module ?? {}) as Json;
  const tables = Array.isArray(result.module_tables) ? (result.module_tables as Json[]) : [];
  const cp = tables.find(
    (row) => row.kind === "CP" && Number(row.end_voltage_v) === 46 && Number(row.duration_minutes) === 120,
  );
  probe.check(
    "940d",
    detail.status === 200 &&
      Number(lithium.bms_discharge_cutoff_a) === 100 &&
      Number(lithium.cells_in_series) === 16 &&
      cp !== undefined &&
      Number(cp.value) === 2400 &&
      Number(cp.temperature_c) === 25 &&
      cp.life_basis === "BOL",
    `status=${detail.status}, cells=${clip(lithium.cells_in_series)}, cutoff=${clip(lithium.bms_discharge_cutoff_a)}, ` +
      `cp row=${clip(cp)} — ${clip(detail.text)}`,
  );
}

/** RA-940e: the list route returns the fictional module with its lithium block (the picker path). */
async function legE(): Promise<void> {
  const list = await get(`/api/v1/batteries?manufacturer=${encodeURIComponent(MANUFACTURER)}&limit=10`);
  const result = resultOf(list.json);
  const batteries = Array.isArray(result.batteries) ? (result.batteries as Json[]) : [];
  const row = batteries.find((battery) => battery.model_name === LFP_MODEL);
  const lithium = (row?.lithium_module ?? {}) as Json;
  probe.check(
    "940e",
    list.status === 200 && row !== undefined && Number(lithium.cells_in_series) === 16,
    `status=${list.status}, row=${clip(row)}, cells=${clip(lithium.cells_in_series)} — ${clip(list.text)}`,
  );
}

/** RA-940f: a second import through the same parser/emitter leaves the fill and 2 rows unchanged. */
function legF(): void {
  const fillBefore = JSON.stringify(lfpFillRow());
  const tablesBefore = JSON.stringify(lfpTableRows());
  importFixture();
  const fillAfter = JSON.stringify(lfpFillRow());
  const tablesAfter = JSON.stringify(lfpTableRows());
  probe.check(
    "940f",
    fillBefore === fillAfter && tablesBefore === tablesAfter && lfpTableRows().length === 2,
    `fill changed=${fillBefore !== fillAfter}, rows changed=${tablesBefore !== tablesAfter}, ` +
      `rows=${lfpTableRows().length} (expected 2)`,
  );
}

/** No write: a refusal is a thrown error whose message names the cause. */
function refusal(name: string, run: () => void, expected: string): string | null {
  try {
    run();
    return `${name}: was not refused`;
  } catch (error) {
    const message = errorText(error);
    return message.includes(expected) ? null : `${name}: "${message}" does not mention "${expected}"`;
  }
}

/** RA-940g: five in-process refusals, each naming its cause, with no database write. */
function legG(products: ReturnType<typeof parseLithiumCsv>): void {
  const product = products[0];
  const cpRow: BatteryModuleTableRow = {
    kind: "CP",
    end_voltage_v: 46,
    duration_minutes: 120,
    value: 2400,
    temperature_c: 25,
    life_basis: "BOL",
  };
  const write = (fill: LithiumModuleFill, tables: readonly BatteryModuleTableRow[]): void => {
    validateLithiumModuleWrite({ batteryId: LFP_BATTERY_ID, fill, tables });
  };
  const failures = [
    refusal(
      "inverted charge window",
      () => write({ ...EXPECTED_FILL, charge_temp_min_c: 50 }, [cpRow]),
      "charge_temp_min_c must not exceed charge_temp_max_c",
    ),
    refusal(
      "lone short-time pair",
      () => write({ ...EXPECTED_FILL, short_time_peak_w_seconds: null }, [cpRow]),
      "short_time_peak_w and short_time_peak_w_seconds must be set together",
    ),
    refusal("duplicate table key", () => write(EXPECTED_FILL, [cpRow, cpRow]), "duplicate module table row"),
    refusal(
      "unknown product key",
      () => resolveLithiumWrites(products, new Map()),
      `${MANUFACTURER} / ${LFP_MODEL}`,
    ),
    refusal(
      "VRLA battery",
      () =>
        resolveLithiumWrites(
          products,
          new Map([[productKey(product.manufacturer, product.modelName), { id: VRLA_BATTERY_ID, chemistry: "VRLA" }]]),
        ),
      "chemistry is VRLA",
    ),
  ].filter((failure): failure is string => failure !== null);
  probe.check("940g", failures.length === 0, `${failures.length} refusal(s) wrong: ${clip(failures)}`);
}

/** RA-940h: the VRLA battery has no lithium block and no module rows (optional shape, no invention). */
async function legH(): Promise<void> {
  const detail = await get(`/api/v1/batteries/${VRLA_BATTERY_ID}`);
  const result = resultOf(detail.json);
  const battery = (result.battery ?? {}) as Json;
  const tables = Array.isArray(result.module_tables) ? (result.module_tables as Json[]) : [];
  probe.check(
    "940h",
    detail.status === 200 && !hasOwn(battery, "lithium_module") && tables.length === 0,
    `status=${detail.status}, has lithium_module=${hasOwn(battery, "lithium_module")} (expected false), ` +
      `module_tables=${tables.length} (expected 0) — ${clip(detail.text)}`,
  );
}

/** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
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
    if (sessions !== 1 || batteries !== 2) {
      console.error(
        `seed-only failed: session rows ${sessions} (expected 1), batteries ${batteries} (expected 2)`,
      );
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID} and 2 fictional batteries; cleaning up`);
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
    const products = parseLithiumCsv(readFileSync(FIXTURE_PATH, "utf-8"));
    seed();
    importFixture();
    legB();
    legC();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-940 preview liveness",
    });
    try {
      await legD();
    } catch (error) {
      probe.fail("940d", `transport error: ${errorText(error)}`);
    }
    try {
      await legE();
    } catch (error) {
      probe.fail("940e", `transport error: ${errorText(error)}`);
    }
    legF();
    legG(products);
    try {
      await legH();
    } catch (error) {
      probe.fail("940h", `transport error: ${errorText(error)}`);
    }
  } catch (error) {
    probe.fail("940-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-940 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
