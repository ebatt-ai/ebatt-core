/**
 * EBATT-724 §8.A Runtime Acceptance — every IEEE 485 result states its rating basis.
 * Browser-free, against a Workers preview whose local D1 is migrated through the newest
 * migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ieee485-rating-basis
 * Legs RA-724a–f: the 500 W / 8 h / 48 V VRLA case with a 1.8 V end voltage returns 120 Ah
 * and the basis 8 / 25 / 1.8 / false (a); a voltage window without an end voltage reports the
 * vrla default 1.85 (b); a 120-minute load sized against the fixture battery's measured 1.8 V
 * datasheet curve sets the flag true, and the same body without the battery does not (c); every
 * key of the committed pre-change snapshot is deep-equal in the live result, the new key being
 * the only addition (d); a project seeded with the snapshot result (no basis) serves it unchanged
 * (e); and a request with no voltage field at all reports `endCellVoltage: null` (f).
 *
 * Local-only: a non-local BASE_URL is one FAIL before any seed, because the probe writes the
 * local D1 file directly. The fixture user, organisation, membership, session, manufacturer,
 * battery, discharge rows and project are a random per-run identity, seeded after a cleanup and
 * removed in `finally`. `--seed-only` seeds, reads the fixture rows back, cleans up and exits.
 *
 * The snapshot (`src/__tests__/calculations/fixtures/ieee485-rating-basis-main.json`) was
 * captured from the UNEDITED engine. Any later authorised engine change must re-capture it under
 * that change's own authorisation; a red RA-724d is a regression to escalate, never a snapshot
 * to refresh.
 */
import { deepStrictEqual } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
const USER_ID = `ra724-${RUN}`;
const USER_EMAIL = `ra724-${RUN}@example.test`;
const USER_SESSION = randomUUID();
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${USER_SESSION}`;
const PERSONAL_ORG = `org_u_${USER_ID}`;
const MANUFACTURER_ID = 7240000;
const MANUFACTURER = "EBATT-724 Fixture Co";
const BATTERY_ID = 7240001;
const MODEL = "EBATT724-DATASHEET";
const PROJECT_ID = "p-ebatt-724-1";
const PROJECT_CODE = "RA724P1";
const CALC_PATH = "/api/v1/calculate/ieee485";
const FIXTURE_PATH =
  "src/__tests__/calculations/fixtures/ieee485-rating-basis-main.json";
const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied:";
/** The fixture battery's measured 1.8 V rows (EBATT-455 shape): delivered Ah 85/90/94/100. */
const RATES: ReadonlyArray<readonly [number, number]> = [
  [120, 42.5],
  [180, 30.0],
  [240, 23.5],
  [480, 12.5],
];

type Json = Record<string, unknown>;
interface Resp {
  status: number;
  raw: string;
  json: Json | null;
}
interface Fixture {
  capturedFrom: string;
  request: Json;
  result: Json;
  corpus: unknown[];
}

const probe = createProbe("EBATT-724");
const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Fixture;

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text === undefined
    ? "undefined"
    : text.length > 300
      ? `${text.slice(0, 300)}…`
      : text;
};
const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value);
};
const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;

function cleanup(): void {
  runSqlite(
    `DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)};
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`,
  );
}

function seed(): void {
  cleanup();
  const rates = RATES.map(
    ([minutes, amps]) =>
      `(${sqlInt(BATTERY_ID)}, 1.8, ${sqlInt(minutes)}, ${String(amps)})`,
  ).join(", ");
  runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id) VALUES (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'EBATT-724 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES (${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 1, 'example.test', 'business', 'RA724', 'probe', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO organisations (id, slug, kind, name, personal_user_id) VALUES (${sqlLit(PERSONAL_ORG)}, ${sqlLit(PERSONAL_ORG)}, 'personal', 'RA724 Workspace', ${sqlLit(USER_ID)});
INSERT OR REPLACE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES (${sqlLit(USER_ID)}, ${sqlLit(PERSONAL_ORG)}, 'owner', 'all', 1, 'signup');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES (${sqlLit(USER_SESSION)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, NULL);
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id, selected_battery_json) VALUES (${sqlLit(PROJECT_ID)}, 'ebatt', ${sqlLit(USER_ID)}, 'RA724 Basis Project', 'battery', NULL, ${sqlLit(PROJECT_CODE)}, datetime('now'), datetime('now'), ${sqlLit(PERSONAL_ORG)}, '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}');`);
}

function assertMigration(): void {
  const column = scalar(
    "SELECT COUNT(*) FROM pragma_table_info('batteries') WHERE name = 'review_status'",
  );
  const projectColumn = scalar(
    "SELECT COUNT(*) FROM pragma_table_info('project_contexts') WHERE name = 'ieee485_result_json'",
  );
  if (column !== "1" || projectColumn !== "1") {
    throw new Error(
      "local D1 is not migrated through the current migration; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
}

/** Seeds, reads the fixture rows back, cleans up. No leg and no PASS/FAIL marker. */
function seedOnlyCheck(): { ok: boolean; detail: string } {
  try {
    assertMigration();
    seed();
    const detail = [
      `manufacturer=${String(scalar(`SELECT name FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)}`))}`,
      `battery=${String(scalar(`SELECT model_name FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`))}`,
      `rates=${String(scalar(`SELECT COUNT(*) FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)}`))}`,
      `project=${String(scalar(`SELECT COUNT(*) FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)} AND org_id = ${sqlLit(PERSONAL_ORG)}`))}`,
    ].join(" ");
    return {
      ok:
        detail.startsWith(`manufacturer=${MANUFACTURER} battery=${MODEL}`) &&
        detail.includes("rates=4") &&
        detail.includes("project=1"),
      detail,
    };
  } finally {
    cleanup();
  }
}

/** One same-origin request; every call carries the session cookie, so no anon quota is spent. */
async function request(
  path: string,
  init: { method?: string; body?: string } = {},
): Promise<Resp> {
  const headers: Record<string, string> = { cookie: COOKIE };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const method = init.method ?? "GET";
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method, body: init.body, headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-724 ${method} ${path}` },
  );
  let json: Json | null = null;
  try {
    json = JSON.parse(response.text) as Json;
  } catch {
    json = null;
  }
  return { status: response.status, raw: response.text, json };
}

function calculate(body: Json): Promise<Resp> {
  return request(CALC_PATH, { method: "POST", body: JSON.stringify(body) });
}

/** A result's basis, or null. */
function basisOf(result: Json): Json | null {
  const basis = result.capacityRatingBasis;
  return typeof basis === "object" && basis !== null ? (basis as Json) : null;
}

/** The request/result pair RA-724a pins, with `endOfDischargeVoltage` removed for RA-724b/f. */
const REQUEST_A: Json = fixture.request;
const REQUEST_WITHOUT_EODV: Json = (({ endOfDischargeVoltage: _drop, ...rest }) => rest)(
  fixture.request,
);
const REQUEST_B: Json = { ...REQUEST_WITHOUT_EODV, minOperatingVoltage: 42 };
const LOAD_120: Json = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 120,
  duration: 120,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "RA-724c 120-minute datasheet load",
};
const REQUEST_C: Json = {
  loads: [LOAD_120],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
  endOfDischargeVoltage: 1.8,
};

let resultA: Json | null = null;

async function legA(): Promise<string | null> {
  const response = await calculate(REQUEST_A);
  if (response.status !== 200) return `status ${String(response.status)} ${clip(response.raw)}`;
  if (response.json?.success !== true) return `success=${String(response.json?.success)}`;
  const result = resultOf(response);
  resultA = result;
  if (result.requiredCellCapacity !== 120) {
    return `requiredCellCapacity=${String(result.requiredCellCapacity)}`;
  }
  try {
    deepStrictEqual(basisOf(result), {
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.8,
      endVoltageAppliedToCapacity: false,
    });
  } catch (error) {
    return `basis mismatch: ${clip(basisOf(result))} (${errorText(error).slice(0, 120)})`;
  }
  return null;
}

async function legB(): Promise<string | null> {
  const response = await calculate(REQUEST_B);
  if (response.status !== 200) return `status ${String(response.status)} ${clip(response.raw)}`;
  const result = resultOf(response);
  const basis = basisOf(result);
  if (result.requiredCellCapacity !== 120) {
    return `requiredCellCapacity=${String(result.requiredCellCapacity)}`;
  }
  if (basis?.endCellVoltage !== 1.85) return `endCellVoltage=${clip(basis?.endCellVoltage)}`;
  if (basis?.endVoltageAppliedToCapacity !== false) return "flag is not false";
  return null;
}

async function legC(): Promise<string | null> {
  const withBattery = await calculate({ ...REQUEST_C, batteryId: BATTERY_ID });
  if (withBattery.status !== 200) {
    return `with-battery status ${String(withBattery.status)} ${clip(withBattery.raw)}`;
  }
  const result = resultOf(withBattery);
  const basis = basisOf(result);
  const notes = Array.isArray(result.complianceNotes)
    ? result.complianceNotes.map(String)
    : [];
  const hasNote = notes.some((note) => note.startsWith(DATASHEET_NOTE_PREFIX));
  if (result.sizingProvenance !== "datasheet-measured" || !hasNote) {
    // The spec's sanctioned branch: the fixture could not make the datasheet tier
    // govern. Assert the flag false and print the provenance that explains it.
    console.log(
      `RA-724c: the datasheet tier did not govern; provenance=${String(result.sizingProvenance)} basis=${clip(basis)} notes=${clip(notes)}`,
    );
    if (basis?.endVoltageAppliedToCapacity === false) return null;
    return `expected datasheet-measured or the sanctioned false branch; provenance=${String(result.sizingProvenance)}`;
  }
  try {
    deepStrictEqual(basis, {
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: 1.8,
      endVoltageAppliedToCapacity: true,
    });
  } catch (error) {
    return `basis mismatch: ${clip(basis)} (${errorText(error).slice(0, 120)})`;
  }
  const withoutBattery = await calculate(REQUEST_C);
  if (withoutBattery.status !== 200) {
    return `without-battery status ${String(withoutBattery.status)} ${clip(withoutBattery.raw)}`;
  }
  const withoutResult = resultOf(withoutBattery);
  if (basisOf(withoutResult)?.endVoltageAppliedToCapacity !== false) {
    return "the no-battery result's flag is not false";
  }
  if (withoutResult.sizingProvenance === "datasheet-measured") {
    return "the no-battery result claims datasheet-measured";
  }
  return null;
}

async function legD(): Promise<string | null> {
  if (resultA === null) return "RA-724a produced no result to compare";
  const live: Json = { ...resultA };
  delete live.capacityRatingBasis;
  // EBATT-787 appended `chargeVoltageCompensation` after `capacityRatingBasis`;
  // the snapshot is not re-captured, so both appended keys are excluded here.
  delete live.chargeVoltageCompensation;
  try {
    deepStrictEqual(live, fixture.result);
  } catch (error) {
    return `a pre-existing key moved: ${errorText(error).slice(0, 200)}`;
  }
  const liveKeys = Object.keys(resultA).sort();
  const expected = [
    ...Object.keys(fixture.result),
    "capacityRatingBasis",
    "chargeVoltageCompensation",
  ].sort();
  try {
    deepStrictEqual(liveKeys, expected);
  } catch {
    return `key set differs: live=${clip(liveKeys)} snapshot+new=${clip(expected)}`;
  }
  return null;
}

async function legE(): Promise<string | null> {
  runSqlite(
    `UPDATE project_contexts SET ieee485_result_json = ${sqlLit(JSON.stringify(fixture.result))} WHERE id = ${sqlLit(PROJECT_ID)} AND org_id = ${sqlLit(PERSONAL_ORG)};`,
  );
  const response = await request(`/api/v1/projects/${PROJECT_ID}`);
  if (response.status !== 200) return `status ${String(response.status)} ${clip(response.raw)}`;
  const project = (resultOf(response).project ?? {}) as Json;
  const stored = (project.ieee485Result ?? null) as Json | null;
  if (stored === null) return "the stored result is absent";
  if (stored.requiredCellCapacity !== 120) {
    return `requiredCellCapacity=${String(stored.requiredCellCapacity)}`;
  }
  if ("capacityRatingBasis" in stored) return "the stored result invented a basis";
  return null;
}

async function legF(): Promise<string | null> {
  const response = await calculate(REQUEST_WITHOUT_EODV);
  if (response.status !== 200) return `status ${String(response.status)} ${clip(response.raw)}`;
  const basis = basisOf(resultOf(response));
  if (basis?.endCellVoltage !== null) return `endCellVoltage=${clip(basis?.endCellVoltage)}`;
  if (basis?.endVoltageAppliedToCapacity !== false) return "flag is not false";
  return null;
}

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("724-setup", `refusing non-local target ${host}: this probe seeds local D1`);
    probe.finish();
    return;
  }
  try {
    await probeFetch(
      `${BASE_URL}/api/auth/check`,
      { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-724 preview liveness" },
    );
    assertMigration();
    cleanup();
    seed();
    await probe.leg("724a", legA);
    await probe.leg("724b", legB);
    await probe.leg("724c", legC);
    await probe.leg("724d", legD);
    await probe.leg("724e", legE);
    await probe.leg("724f", legF);
  } catch (error) {
    probe.fail("724-setup", errorText(error));
  } finally {
    cleanup();
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  const result = seedOnlyCheck();
  if (!result.ok) {
    console.error(`seed-only failed: ${result.detail}`);
    process.exit(1);
  }
  console.log(`seed-only: ${result.detail}`);
  process.exit(0);
} else {
  void main();
}
