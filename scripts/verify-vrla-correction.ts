/**
 * EBATT-978 §8.A Runtime Acceptance — the corrected EverExceed lead-acid
 * discharge rows and the datasheet-sourced sizing.
 *
 * Browser-free, same-origin, against a Workers preview whose local D1 is
 * migrated through 0134:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-vrla-correction.ts
 *   (or: npm run verify -- vrla-correction)
 *
 * LOCAL ONLY. The probe reads and seeds the preview's local D1 file
 * (`.wrangler/state/...`, EBATT-BUGFIX-1243) and never runs against production.
 * `BASE_URL` defaults to http://localhost:8788 and is rejected when it is not a
 * loopback host.
 *
 * `seed()` is idempotent and child-first: it deletes its own `ra978-` session
 * fixture and the 82 named batteries' products, discharge rows and battery rows
 * (by manufacturer + model name, never by capture id), inserts the 82 batteries
 * from the EBATT-527 capture WITHOUT the capture ids (plan F7: migrations
 * 0107/0129 already occupy ids 1–185), maps `model_name -> new id`, inserts the
 * 2,571 replaced rows, then applies the generated migration with ONE
 * `npx wrangler d1 execute DB --local --file` process — the operator
 * amendment 2 proof on D1's own engine, not `node:sqlite`. `cleanup()` reverses
 * only those writes and `main()` runs it in `finally`.
 *
 * `--seed-only` runs `seed()`, reads the session row back, cleans up and exits
 * without a preview: the CLAUDE.md pre-handoff proof for a new §8.A probe.
 *
 * Legs:
 *   RA-978a  detail route returns the corrected 1.80 V amps for three models.
 *   RA-978b  local D1's stored set equals the 4,094 correction rows exactly;
 *            ST-1218 has none; the OPzS bystander's count is unchanged.
 *   RA-978c  POST /api/v1/calculate/ieee485 sizes on the datasheet curve:
 *            worstCaseKt 63.8 / (11.9 x 8) = 0.670168 and the datasheet note.
 *   RA-978d  the detail payload discloses the basis (49 stored, 32 NULL).
 *   RA-978e  ST-1218 still opens with has_discharge_data = false.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { loadCatalogueCapture } from "./lib/catalogue-d1";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const USER_ID = "ra978-user";
const ORG_ID = "ra978-org";
const SESSION_ID = "ra978-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const BYSTANDER_MODEL = "2TS030150";
const CORRECTION_CSV = "docs/ops/everexceed-ingest/vrla-correction-discharge.csv";
const REPLACED_CSV = "docs/ops/everexceed-ingest/vrla-replaced-rows-2026-12-12.csv";
const CAPTURE_PATH = "scripts/audit/data/EBATT-527-catalogue-capture.json";
const MIGRATION_SUFFIX = /_everexceed-vrla-correction\.sql$/;

const correction = parseCsv(readFileSync(CORRECTION_CSV, "utf-8")).rows;
const replaced = parseCsv(readFileSync(REPLACED_CSV, "utf-8")).rows;
const capture = loadCatalogueCapture(CAPTURE_PATH);
const CORRECTION_MODELS = [...new Set(correction.map((row) => row.model_name))];
const NAMED_MODELS = [...new Set([...CORRECTION_MODELS, "ST-1218"])].sort();
const TARGET = new Set(NAMED_MODELS);
const CAPTURE_BATTERIES = capture.batteries.filter((battery) => TARGET.has(battery.model_name));
const MIGRATION_FILE = (() => {
  const matches = readdirSync("migrations").filter((file) => MIGRATION_SUFFIX.test(file));
  if (matches.length !== 1) {
    throw new Error(`expected exactly 1 generated VRLA correction migration, found ${matches.length}`);
  }
  return matches[0];
})();
const MIGRATION_PATH = `migrations/${MIGRATION_FILE}`;

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-978");

/** The OPzS bystander's row count immediately before the migration is applied. */
let bystanderRowsBefore = 0;

const EVEREXCEED = `(SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`;

function quotedModels(): string {
  return NAMED_MODELS.map(sqlLit).join(", ");
}

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};
DELETE FROM products WHERE spec_table = 'batteries' AND spec_id IN (
  SELECT CAST(b.id AS TEXT) FROM batteries b
  WHERE b.manufacturer_id = ${EVEREXCEED} AND b.model_name IN (${quotedModels()})
);
DELETE FROM discharge_rates WHERE battery_id IN (
  SELECT b.id FROM batteries b
  WHERE b.manufacturer_id = ${EVEREXCEED} AND b.model_name IN (${quotedModels()})
);
DELETE FROM batteries WHERE manufacturer_id = ${EVEREXCEED}
  AND model_name IN (${quotedModels()});`;
}

function sqlValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  return typeof value === "number" ? String(value) : sqlLit(value);
}

/** Inserts the 82 capture batteries WITHOUT their capture ids (F7). */
function insertCaptureBatteries(): void {
  const tuples = CAPTURE_BATTERIES.map(
    (battery) =>
      `(${EVEREXCEED}, ${sqlLit(battery.model_name)}, ${sqlValue(battery.product_range)}, ` +
      `${sqlLit(battery.chemistry)}, ${sqlValue(battery.nominal_voltage)}, ` +
      `${sqlValue(battery.cell_count)}, ${sqlValue(battery.nominal_capacity_ah)}, ` +
      `${sqlValue(battery.weight_kg)}, ${sqlValue(battery.length_mm)}, ` +
      `${sqlValue(battery.width_mm)}, ${sqlValue(battery.height_mm)}, ` +
      `${sqlValue(battery.design_life_years)}, ${sqlLit(battery.tenant_id)}, ` +
      `${sqlValue(battery.deactivated_at)})`,
  );
  runSqlite(
    "INSERT INTO batteries (manufacturer_id, model_name, product_range, chemistry, " +
      "nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, " +
      "height_mm, design_life_years, tenant_id, deactivated_at) VALUES\n" +
      `${tuples.join(",\n")};`,
  );
}

function seedSession(): void {
  runSqlite(
    `INSERT INTO users
       (id, email, email_verified, email_domain, domain_type, first_name, last_name,
        account_status, tenant_id, role)
     VALUES
       (${sqlLit(USER_ID)}, ${sqlLit("ra978-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
        'RA', '978', 'active', 'ebatt', 'user');
     INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
       (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA978 probe workspace', ${sqlLit(USER_ID)});
     INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
       (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
     INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
     VALUES
       (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`,
  );
}

/** Applies the generated migration with one wrangler process (amendment 2). */
function applyMigrationOnD1(): void {
  try {
    execFileSync(
      "npx",
      ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--file", MIGRATION_PATH],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (error) {
    const output =
      error && typeof error === "object" && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr ?? "")
        : "";
    throw new Error(`${MIGRATION_PATH} failed on D1: ${errorText(error)}${output ? `\n${output}` : ""}`);
  }
}

/** Writes everything the legs read; idempotent by delete-then-insert. */
export function seed(): void {
  runSqlite(deleteSql());
  insertCaptureBatteries();

  const idRows = runSqlite(
    `SELECT id, model_name FROM batteries
      WHERE manufacturer_id = ${EVEREXCEED} AND model_name IN (${quotedModels()})`,
  );
  const ids = new Map(idRows.map((row) => [String(row.model_name), Number(row.id)]));
  if (ids.size !== 82) {
    throw new Error(`seeded ${ids.size} of the 82 named batteries; check the EBATT-527 capture`);
  }

  const tuples = replaced.map((row) => {
    const id = ids.get(row.model_name);
    if (id === undefined) throw new Error(`no seeded battery for replaced row ${row.model_name}`);
    return `(${sqlInt(id)}, ${Number(row.end_voltage_vpc)}, ${Number(row.duration_minutes)}, ${Number(row.amps)})`;
  });
  for (let index = 0; index < tuples.length; index += 100) {
    runSqlite(
      "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES\n" +
        `${tuples.slice(index, index + 100).join(",\n")};`,
    );
  }

  seedSession();
  bystanderRowsBefore = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
      WHERE b.model_name = ${sqlLit(BYSTANDER_MODEL)}`,
  );
  applyMigrationOnD1();
}

export function cleanup(): void {
  runSqlite(deleteSql());
}

function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

function rowsOf(sql: string): Json[] {
  return runSqlite(sql) as Json[];
}

function batteryId(model: string): number {
  const row = runSqlite(
    `SELECT id FROM batteries WHERE manufacturer_id = ${EVEREXCEED} AND model_name = ${sqlLit(model)}`,
  )[0];
  return row ? Number(row.id) : 0;
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

async function get(path: string): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: COOKIE } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-978 GET ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

async function postSizing(body: Json): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/calculate/ieee485`,
    {
      method: "POST",
      headers: { cookie: COOKIE, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-978 POST calculate/ieee485" },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** `{ success, result }` — the envelope `src/lib/api/response.ts` ships. */
function resultOf(json: Json | null): Json {
  return (json?.result ?? {}) as Json;
}

function batteryPayload(json: Json | null): Json {
  return (resultOf(json).battery ?? {}) as Json;
}

function dischargeRates(json: Json | null): Json {
  return (resultOf(json).discharge_rates ?? {}) as Json;
}

const close = (actual: unknown, expected: number): boolean =>
  typeof actual === "number" && Math.abs(actual - expected) < 1e-9;

const DETAIL_EXPECTATIONS: ReadonlyArray<{ model: string; amps: Record<string, number> }> = [
  { model: "9 OPzV 630", amps: { "15": 543, "60": 344, "600": 66.2 } },
  { model: "MR2-1000-MAX", amps: { "15": 1220, "60": 610, "600": 100 } },
  { model: "ST-12100", amps: { "15": 163, "60": 63.8, "600": 10 } },
];

/** RA-978a: the detail route serves the corrected 1.80 V amps. */
async function legA(): Promise<string | null> {
  for (const expectation of DETAIL_EXPECTATIONS) {
    const id = batteryId(expectation.model);
    if (id <= 0) return `${expectation.model} is not seeded`;
    const res = await get(`/api/v1/batteries/${id}`);
    if (res.status !== 200) return `${expectation.model}: status=${res.status} — ${clip(res.text)}`;
    const group = dischargeRates(res.json)["1.8"];
    if (!group || typeof group !== "object") {
      return `${expectation.model}: no discharge_rates["1.8"] — ${clip(dischargeRates(res.json))}`;
    }
    for (const [duration, expected] of Object.entries(expectation.amps)) {
      const actual = (group as Json)[duration];
      if (!close(actual, expected)) {
        return `${expectation.model} at 1.8 V / ${duration} min: amps=${clip(actual)}, expected ${expected}`;
      }
    }
  }
  return null;
}

/** RA-978b: local D1's stored set equals the correction CSV exactly. */
function legB(): string | null {
  const stored = rowsOf(
    `SELECT b.model_name, dr.end_voltage_vpc, dr.duration_minutes, dr.amps
       FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.model_name IN (${quotedModels()})`,
  );
  const keyOf = (model: string, voltage: number, duration: number): string =>
    `${model}|${voltage.toFixed(2)}|${duration}`;
  const storedByKey = new Map<string, number>();
  for (const row of stored) {
    storedByKey.set(
      keyOf(String(row.model_name), Number(row.end_voltage_vpc), Number(row.duration_minutes)),
      Number(row.amps),
    );
  }
  if (storedByKey.size !== stored.length) return `duplicate stored key (${stored.length} rows)`;
  if (stored.length !== 4094) return `stored ${stored.length} rows for the 82 named batteries, expected 4094`;
  for (const row of correction) {
    const key = keyOf(row.model_name, Number(row.end_voltage_vpc), Number(row.duration_minutes));
    const amps = storedByKey.get(key);
    if (amps === undefined) return `missing stored row ${key}`;
    if (!close(amps, Number(row.amps))) return `stored ${key} amps=${amps}, CSV ${row.amps}`;
  }
  if (batteryId("ST-1218") > 0) {
    const st1218 = countOf(
      `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
        WHERE b.manufacturer_id = ${EVEREXCEED} AND b.model_name = 'ST-1218'`,
    );
    if (st1218 !== 0) return `ST-1218 has ${st1218} discharge rows, expected 0`;
  } else {
    return "ST-1218 is not seeded";
  }
  const bystanderAfter = countOf(
    `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
      WHERE b.model_name = ${sqlLit(BYSTANDER_MODEL)}`,
  );
  if (bystanderAfter !== bystanderRowsBefore) {
    return `OPzS bystander ${BYSTANDER_MODEL} rows ${bystanderRowsBefore} -> ${bystanderAfter}`;
  }
  return null;
}

/** RA-978c: the calculate route sizes on ST-12100's own datasheet curve. */
async function legC(): Promise<string | null> {
  const id = batteryId("ST-12100");
  if (id <= 0) return "ST-12100 is not seeded";
  const res = await postSizing({
    loads: [
      {
        id: 1,
        type: "dc",
        power: 5,
        current: 0,
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-978c",
      },
    ],
    batteryType: "vrla",
    batteryId: id,
    endOfDischargeVoltage: 1.8,
    systemVoltage: 48,
    designMargin: 1.15,
    temperature: 25,
  });
  if (res.status !== 200) return `status=${res.status} — ${clip(res.text)}`;
  const result = resultOf(res.json);
  const kt = Number(result.worstCaseKt);
  const expected = 63.8 / (11.9 * 8);
  if (!(Math.abs(kt - expected) <= 0.001)) {
    return `worstCaseKt=${clip(result.worstCaseKt)}, expected ${expected} within 0.001 — ${clip(result)}`;
  }
  const notes = Array.isArray(result.complianceNotes) ? (result.complianceNotes as unknown[]) : [];
  const hasNote = notes.some(
    (note) => typeof note === "string" && note.startsWith("Cell-specific datasheet factor applied"),
  );
  return hasNote ? null : `complianceNotes lacks the datasheet factor note — ${clip(notes)}`;
}

/** RA-978d: the detail payload discloses the stated basis. */
async function legD(): Promise<string | null> {
  const cases: ReadonlyArray<{ model: string; basis: Record<string, number> | null }> = [
    { model: "9 OPzV 630", basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 20 } },
    { model: "ST-12100", basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 } },
    { model: "MR2-1000-MAX", basis: null },
  ];
  for (const item of cases) {
    const id = batteryId(item.model);
    if (id <= 0) return `${item.model} is not seeded`;
    const res = await get(`/api/v1/batteries/${id}`);
    if (res.status !== 200) return `${item.model}: status=${res.status} — ${clip(res.text)}`;
    const basis = batteryPayload(res.json).rating_basis;
    if (item.basis === null) {
      if (basis !== null) return `${item.model}: rating_basis=${clip(basis)}, expected null`;
      continue;
    }
    if (!basis || typeof basis !== "object") {
      return `${item.model}: rating_basis=${clip(basis)}, expected ${JSON.stringify(item.basis)}`;
    }
    for (const [key, expected] of Object.entries(item.basis)) {
      if (!close((basis as Json)[key], expected)) {
        return `${item.model}: rating_basis.${key}=${clip((basis as Json)[key])}, expected ${expected}`;
      }
    }
  }
  return null;
}

/** RA-978e: ST-1218 keeps its battery row and reports no discharge table. */
async function legE(): Promise<string | null> {
  const id = batteryId("ST-1218");
  if (id <= 0) return "ST-1218 battery row is absent after the migration";
  const res = await get(`/api/v1/batteries/${id}`);
  if (res.status !== 200) return `status=${res.status} — ${clip(res.text)}`;
  const payload = batteryPayload(res.json);
  if (payload.has_discharge_data !== false) {
    return `has_discharge_data=${clip(payload.has_discharge_data)}, expected false`;
  }
  return null;
}

/** Seeds, reads the fixture back, cleans up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(
      `seed-only: seeded 82 batteries + ${replaced.length} replaced rows and applied ${MIGRATION_PATH}; ` +
        `read back ${SESSION_ID}; cleaning up`,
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
    if (!IS_LOCAL) {
      probe.fail(
        "978-setup",
        "this probe reads and seeds the preview's local D1; BASE_URL must be a loopback host",
      );
      probe.finish();
      return;
    }
    seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-978 preview liveness",
    });
    await probe.leg("978a", legA);
    await probe.leg("978b", async () => legB());
    await probe.leg("978c", legC);
    await probe.leg("978d", legD);
    await probe.leg("978e", legE);
  } catch (error) {
    probe.fail("978-setup", errorText(error));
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
    console.error(`FAIL  RA-978 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
