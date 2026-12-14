/**
 * EBATT-990 §8.A Runtime Acceptance — the High Rate and Deep Cycle Gel catalogue rows.
 *
 * Browser-free, same-origin, against a Workers preview whose local D1 is migrated through 0136:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-everexceed-ranges.ts
 *   (or: npm run verify -- everexceed-ranges)
 *
 * LOCAL ONLY. `BASE_URL` defaults to http://localhost:8788 and is rejected when it is not loopback.
 *
 * `seed()` writes only its own `ra990-` user, personal organisation, owner membership and session
 * row (delete-then-insert, idempotent); `cleanup()` removes exactly those rows in `finally`. It never
 * inserts a catalogue or migration row, so RA-990a is red when migration 0136 has not been applied.
 * `--seed-only` seeds, reads the session row back through D1, cleans up and exits without a preview.
 *
 * Legs:
 *   RA-990a  detail route returns both models with basis and three stored amps each.
 *   RA-990b  D1's own engine: the 38 models' stored rows equal the union of the two CSVs exactly.
 *   RA-990c  list and search routes return both models with rating_basis.
 *   RA-990d  a 5-minute / 300 A selection ranks a High Rate model at full discharge adequacy.
 *   RA-990e  calculate/ieee485 sizes either model through the ordinary path (never an HTTP 500).
 *   RA-990f  a 600-minute selection ranks a 20-hour battery carrying the printed-rating note.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const USER_ID = "ra990-user";
const ORG_ID = "ra990-org";
const SESSION_ID = "ra990-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const HR_MODEL = "HR-12100";
const DG_MODEL = "12-100G";
const PRINTED_RATING_NOTE = "compared on the printed rating, not a 10-hour rating.";
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";
const D1_BATCH = 10;

const EVEREXCEED = `(SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`;

function readCsv(file: string): Record<string, string>[] {
  return parseCsv(readFileSync(`docs/ops/everexceed-ingest/${file}`, "utf-8")).rows;
}

const HIGH_RATE_MODELS = readCsv("high-rate-batteries.csv").map((row) => row.model_name);
const DEEP_CYCLE_MODELS = readCsv("deep-cycle-gel-batteries.csv").map((row) => row.model_name);
const NEW_MODELS = [...HIGH_RATE_MODELS, ...DEEP_CYCLE_MODELS];
const RANGE_OF = new Map<string, string>([
  ...HIGH_RATE_MODELS.map((model): [string, string] => [model, "EE High Rate Range"]),
  ...DEEP_CYCLE_MODELS.map((model): [string, string] => [model, "EE Deep Cycle Gel Range"]),
]);
const EXPECTED_RATES = new Map<string, number>();
const ROWS_PER_MODEL = new Map<string, number>();
for (const row of [...readCsv("high-rate-discharge.csv"), ...readCsv("deep-cycle-gel-discharge.csv")]) {
  EXPECTED_RATES.set(rateKey(row.model_name, row.end_voltage_vpc, row.duration_minutes), Number(row.amps));
  ROWS_PER_MODEL.set(row.model_name, (ROWS_PER_MODEL.get(row.model_name) ?? 0) + 1);
}

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-990");

function rateKey(model: string, voltage: unknown, duration: unknown): string {
  return `${model}|${Number(voltage)}|${Number(duration)}`;
}

/** Runs one read on D1's own engine (A5(b): not only `node:sqlite`). */
function d1Rows(sql: string): Json[] {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", sql],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error(`wrangler returned no JSON: ${out.slice(0, 300)}`);
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results?: Json[] }>;
  return parsed.flatMap((entry) => entry.results ?? []);
}

function countWhere(sql: string): number {
  const row = d1Rows(sql)[0];
  return row ? Number(row.n) : 0;
}

function deleteOwnFixture(): void {
  runSqlite(
    `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
     DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`,
  );
}

export function seed(): void {
  deleteOwnFixture();
  runSqlite(
    `INSERT INTO users
       (id, email, email_verified, email_domain, domain_type, first_name, last_name,
        account_status, tenant_id, role)
     VALUES
       (${sqlLit(USER_ID)}, ${sqlLit("ra990-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
        'RA', '990', 'active', 'ebatt', 'user');
     INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
       (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA990 probe workspace', ${sqlLit(USER_ID)});
     INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
       (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
     INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
     VALUES
       (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`,
  );
}

export function cleanup(): void {
  deleteOwnFixture();
}

function batteryId(model: string): number {
  const row = d1Rows(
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

async function request(
  method: "GET" | "POST",
  path: string,
  body?: Json,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { cookie: COOKIE, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-990 ${method} ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

const resultOf = (json: Json | null): Json => (json?.result ?? {}) as Json;
const batteryOf = (json: Json | null): Json => (resultOf(json).battery ?? {}) as Json;
const ratesOf = (json: Json | null): Json => (resultOf(json).discharge_rates ?? {}) as Json;
const close = (actual: unknown, expected: number): boolean =>
  typeof actual === "number" && Math.abs(actual - expected) < 1e-9;

interface BasisCase {
  model: string;
  productRange: string;
  basis: { capacity_rate_hours: number; end_cell_voltage: number; capacity_ref_temp_c: number };
  amps: ReadonlyArray<[string, number, number]>;
}

const DETAIL_CASES: readonly BasisCase[] = [
  {
    model: HR_MODEL,
    productRange: "EE High Rate Range",
    basis: { capacity_rate_hours: 10, end_cell_voltage: 1.8, capacity_ref_temp_c: 25 },
    amps: [["1.75", 5, 311], ["1.8", 60, 68.3], ["1.8", 600, 10]],
  },
  {
    model: DG_MODEL,
    productRange: "EE Deep Cycle Gel Range",
    basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 },
    amps: [["1.75", 15, 144], ["1.75", 600, 9], ["1.75", 1200, 5]],
  },
];

/** RA-990a: the detail route serves both models with their basis and printed amps. */
async function legA(): Promise<string | null> {
  for (const item of DETAIL_CASES) {
    const id = batteryId(item.model);
    if (id <= 0) return `${item.model} is absent — migration 0136 has not run`;
    const res = await request("GET", `/api/v1/batteries/${id}`);
    if (res.status !== 200) return `${item.model}: status=${res.status} — ${clip(res.text)}`;
    const battery = batteryOf(res.json);
    if (!close(battery.nominal_capacity_ah, 100)) return `${item.model}: nominal_capacity_ah=${clip(battery.nominal_capacity_ah)}`;
    if (battery.chemistry !== "VRLA") return `${item.model}: chemistry=${clip(battery.chemistry)}`;
    if (battery.product_range !== item.productRange) return `${item.model}: product_range=${clip(battery.product_range)}`;
    const basis = battery.rating_basis;
    if (!basis || typeof basis !== "object") return `${item.model}: rating_basis=${clip(basis)}`;
    for (const [key, expected] of Object.entries(item.basis)) {
      if (!close((basis as Json)[key], expected)) {
        return `${item.model}: rating_basis.${key}=${clip((basis as Json)[key])}, expected ${expected}`;
      }
    }
    const rates = ratesOf(res.json);
    for (const [voltage, duration, expected] of item.amps) {
      const group = rates[voltage];
      const actual = group && typeof group === "object" ? (group as Json)[String(duration)] : undefined;
      if (!close(actual, expected)) {
        return `${item.model} at ${voltage} V / ${duration} min: amps=${clip(actual)}, expected ${expected}`;
      }
    }
  }
  return null;
}

/** RA-990b: D1's own engine holds exactly the union of the two discharge CSVs (2,127 rows). */
function legB(): string | null {
  const stored: Json[] = [];
  for (let index = 0; index < NEW_MODELS.length; index += D1_BATCH) {
    const names = NEW_MODELS.slice(index, index + D1_BATCH).map(sqlLit).join(", ");
    stored.push(
      ...d1Rows(
        `SELECT b.model_name AS model, dr.end_voltage_vpc AS voltage,
                dr.duration_minutes AS duration, dr.amps AS amps
           FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
          WHERE b.manufacturer_id = ${EVEREXCEED} AND b.model_name IN (${names})`,
      ),
    );
  }
  if (stored.length !== EXPECTED_RATES.size) {
    return `D1 stores ${stored.length} rows for the 38 models, expected ${EXPECTED_RATES.size}`;
  }
  const seen = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const row of stored) {
    const model = String(row.model);
    const key = rateKey(model, row.voltage, row.duration);
    if (seen.has(key)) return `duplicate stored row ${key}`;
    if (!EXPECTED_RATES.has(key)) return `unexpected stored row ${key}`;
    if (!close(Number(row.amps), EXPECTED_RATES.get(key) as number)) {
      return `stored ${key} amps=${clip(row.amps)}, CSV ${EXPECTED_RATES.get(key)}`;
    }
    seen.set(key, Number(row.amps));
    counts.set(model, (counts.get(model) ?? 0) + 1);
  }
  for (const [key, amps] of EXPECTED_RATES) {
    if (!seen.has(key)) return `missing stored row ${key} (CSV ${amps})`;
  }
  for (const [model, expected] of ROWS_PER_MODEL) {
    if ((counts.get(model) ?? 0) !== expected) {
      return `${model} has ${counts.get(model) ?? 0} stored rows, expected ${expected}`;
    }
  }
  const batteries = d1Rows(
    `SELECT model_name, chemistry, product_range, capacity_rate_hours, end_cell_voltage,
            capacity_ref_temp_c, capacity_tolerance_pct
       FROM batteries WHERE manufacturer_id = ${EVEREXCEED} AND model_name IN (${NEW_MODELS.map(sqlLit).join(", ")})`,
  );
  if (batteries.length !== NEW_MODELS.length) return `D1 stores ${batteries.length} of the 38 batteries`;
  for (const row of batteries) {
    const model = String(row.model_name);
    const [rateHours, voltage, temp] = model.startsWith("HR-") ? [10, 1.8, 25] : [20, 1.75, 20];
    if (row.chemistry !== "VRLA" || row.product_range !== RANGE_OF.get(model)) {
      return `${model}: chemistry/range ${clip(row.chemistry)}/${clip(row.product_range)}`;
    }
    if (!close(Number(row.capacity_rate_hours), rateHours) || !close(Number(row.end_cell_voltage), voltage) ||
      !close(Number(row.capacity_ref_temp_c), temp) || !close(Number(row.capacity_tolerance_pct), 5)) {
      return `${model}: basis/tolerance ${clip(row.capacity_rate_hours)}/${clip(row.end_cell_voltage)}/` +
        `${clip(row.capacity_ref_temp_c)}/${clip(row.capacity_tolerance_pct)}`;
    }
  }
  return null;
}

const byModel = (batteries: unknown[], model: string): Json | undefined =>
  batteries.find((item) => (item as Json).model_name === model) as Json | undefined;

/** RA-990c: the list and search routes return both models carrying their rating_basis. */
async function legC(): Promise<string | null> {
  const list = await request(
    "GET",
    "/api/v1/batteries?manufacturer=EverExceed&min_capacity=100&max_capacity=100&limit=100",
  );
  if (list.status !== 200) return `list status=${list.status} — ${clip(list.text)}`;
  const listed = Array.isArray(resultOf(list.json).batteries) ? (resultOf(list.json).batteries as unknown[]) : [];
  for (const model of [HR_MODEL, DG_MODEL]) {
    const row = byModel(listed, model);
    if (!row) return `list result lacks ${model}`;
    if (!row.rating_basis || typeof row.rating_basis !== "object") return `list ${model} lacks rating_basis`;
  }
  for (const model of [HR_MODEL, DG_MODEL]) {
    const search = await request("POST", "/api/v1/batteries/search", { query: model });
    if (search.status !== 200) return `search ${model} status=${search.status} — ${clip(search.text)}`;
    const found = Array.isArray(resultOf(search.json).batteries) ? (resultOf(search.json).batteries as unknown[]) : [];
    const row = byModel(found, model);
    if (!row) return `search "${model}" did not return it`;
    if (!row.rating_basis || typeof row.rating_basis !== "object") return `search ${model} lacks rating_basis`;
  }
  return null;
}

function rankedItems(result: Json): Json[] {
  const recommendation = result.recommendation as Json | null;
  const alternatives = Array.isArray(result.alternatives) ? (result.alternatives as Json[]) : [];
  return [...(recommendation ? [recommendation] : []), ...alternatives];
}

const SELECT_D = {
  systemVoltage: 12,
  chemistry: "VRLA",
  requiredCapacityAh: 100,
  dischargeTimeMinutes: 5,
  endVoltagePerCell: 1.75,
  continuousCurrentA: 300,
  maxResults: 10,
};

/** RA-990d: a high-rate load ranks a High Rate model at full discharge adequacy. */
async function legD(): Promise<string | null> {
  const res = await request("POST", "/api/v1/batteries/select", SELECT_D);
  if (res.status !== 200) return `status=${res.status} — ${clip(res.text)}`;
  const ranked = rankedItems(resultOf(res.json));
  const matches = ranked.filter(
    (item) =>
      (item.battery as Json | undefined)?.product_range === "EE High Rate Range" &&
      (item.score as Json | undefined)?.dischargeRateAdequacy === 100 &&
      (item.battery as Json | undefined)?.rating_basis !== undefined &&
      ((item.battery as Json).rating_basis as Json).capacity_rate_hours === 10,
  );
  if (matches.length === 0) {
    return `no High Rate model at adequacy 100 (ranked: ${ranked.map((i) => (i.battery as Json)?.model_name).join(", ")})`;
  }
  const matched = matches[0];
  const model = String((matched.battery as Json).model_name);
  const rate = EXPECTED_RATES.get(rateKey(model, 1.75, 5));
  const strings = Number((matched.configuration as Json | undefined)?.stringsInParallel ?? 0);
  if (rate === undefined) return `${model} has no published 1.75 V / 5 min rate`;
  if (!(strings >= 1) || rate < 300 / strings) {
    return `${model} published 5-min rate ${rate} A does not clear ${300 / strings} A per string`;
  }
  return null;
}

const CALC_LOADS = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 1,
      current: 0,
      startTime: 0,
      endTime: 15,
      duration: 15,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "RA-990e",
    },
  ],
  batteryType: "vrla",
  endOfDischargeVoltage: 1.75,
  systemVoltage: 12,
  designMargin: 1.15,
  temperature: 25,
};

/** RA-990e: the calculate route sizes either model through its ordinary path, never a 500. */
async function legE(): Promise<string | null> {
  for (const model of [HR_MODEL, DG_MODEL]) {
    const id = batteryId(model);
    if (id <= 0) return `${model} is absent — migration 0136 has not run`;
    const res = await request("POST", "/api/v1/calculate/ieee485", { ...CALC_LOADS, batteryId: id });
    if (res.status !== 200) return `${model}: status=${res.status} — ${clip(res.text)}`;
    const result = resultOf(res.json);
    if (res.json?.success !== true) return `${model}: success=${clip(res.json?.success)}`;
    const kt = Number(result.worstCaseKt);
    if (!Number.isFinite(kt) || kt <= 0) return `${model}: worstCaseKt=${clip(result.worstCaseKt)}`;
  }
  return null;
}

/** A5(a): 600 min / 9 A ranks a 20-hour battery carrying the printed-rating disclosure. */
const SELECT_F = {
  systemVoltage: 12,
  chemistry: "VRLA",
  requiredCapacityAh: 100,
  dischargeTimeMinutes: 600,
  endVoltagePerCell: 1.75,
  continuousCurrentA: 9,
  maxResults: 10,
};

async function legF(): Promise<string | null> {
  const res = await request("POST", "/api/v1/batteries/select", SELECT_F);
  if (res.status !== 200) return `status=${res.status} — ${clip(res.text)}`;
  const ranked = rankedItems(resultOf(res.json));
  const reasoningOf = (item: Json): string[] =>
    Array.isArray(item.reasoning) ? (item.reasoning as unknown[]).filter((line): line is string => typeof line === "string") : [];
  const twentyHour = ranked.filter(
    (item) => ((item.battery as Json | undefined)?.rating_basis as Json | undefined)?.capacity_rate_hours === 20,
  );
  if (twentyHour.length === 0) {
    return `no 20-hour battery ranked (ranked: ${ranked.map((i) => (i.battery as Json)?.model_name).join(", ")})`;
  }
  for (const item of twentyHour) {
    if (!reasoningOf(item).some((line) => line.includes(PRINTED_RATING_NOTE))) {
      return `${String((item.battery as Json).model_name)}: reasoning lacks the printed-rating note`;
    }
  }
  for (const item of ranked) {
    const basis = (item.battery as Json | undefined)?.rating_basis as Json | undefined;
    if (basis?.capacity_rate_hours === 10 && reasoningOf(item).some((line) => line.includes(PRINTED_RATING_NOTE))) {
      return `${String((item.battery as Json).model_name)}: 10-hour battery carries the printed-rating note`;
    }
  }
  return null;
}

/** Seeds, reads the fixture back through D1, cleans up; records no leg and prints no marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countWhere(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(`seed-only: read back ${SESSION_ID}; cleaning up`);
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
      probe.fail("990-setup", "this probe seeds the preview's local D1; BASE_URL must be a loopback host");
      probe.finish();
      return;
    }
    seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-990 preview liveness",
    });
    await probe.leg("990a", legA);
    await probe.leg("990b", async () => legB());
    await probe.leg("990c", legC);
    await probe.leg("990d", legD);
    await probe.leg("990e", legE);
    await probe.leg("990f", legF);
  } catch (error) {
    probe.fail("990-setup", errorText(error));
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
    console.error(`FAIL  RA-990 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
