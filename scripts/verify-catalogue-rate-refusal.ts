/**
 * EBATT-994 §8.A Runtime Acceptance — a catalogue discharge series whose 600-minute-or-shorter
 * rows imply more than 1.2x the battery's rated capacity is refused by the datasheet approval
 * before its first write, and a legitimate 1.15x datasheet shape is accepted. Browser-free,
 * same-origin, against a Workers preview whose local D1 is migrated through 0137:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- catalogue-rate-refusal
 *
 * Legs:
 *   RA-994a  approve without a session -> 401 (the route is alive and gates).
 *   RA-994b  a 1.90x series -> 400 validation_error details.code catalogue_rate_exceeds_rated_capacity
 *            naming the model, 190.0 Ah, 100 Ah, 600 min and the watts cause; the stored rows and the
 *            extraction status are unchanged.
 *   RA-994c  a 1.15x series (the corrected-datasheet class) -> 200; the new rows are stored and the
 *            extraction becomes approved.
 *   RA-994d  a 1.21x series -> 400; the stored rows and the second extraction stay as they were.
 *
 * Local-only: a non-local BASE_URL is one FAIL before any seed. The probe seeds only its `ra994-`
 * principal, manufacturer, battery (with two stored rows) and two review extractions, and deletes
 * them child-first in `finally`. `--seed-only` seeds, reads the fixture back through D1, cleans up
 * and exits without a preview (the CLAUDE.md builder pre-handoff proof).
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { brandsFromManufacturersSql, productsFromBatteriesSql } from "../src/lib/products/registry-writer";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
/** Per-run principal: the promotion-style rate limit is not involved, but a fresh user keeps the seed idempotent. */
const ADMIN = { id: randomUUID(), email: `ra994-${RUN}@example.test`, session: randomUUID() };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${ADMIN.session}`;

const MANUFACTURER_ID = 9940001;
const MANUFACTURER_NAME = "EBATT-994 Fixture Co";
const BATTERY_ID = 9940001;
const MODEL = "RA994-100";
const EXTRACTION_WATTS = 9940001;
const EXTRACTION_BOUNDARY = 9940002;
const R2_KEY = "uploads/ra994-datasheet.pdf";
const RATE_CODE = "catalogue_rate_exceeds_rated_capacity";

type Rate = readonly [vpc: number, minutes: number, amps: number];
/** The battery's stored table before the legs: 1.8 V/cell, 60 min 15 A and 600 min 9.5 A. */
const STORED: readonly Rate[] = [[1.8, 60, 15], [1.8, 600, 9.5]];
/** 190 Ah at 600 min from a 100 Ah battery: 1.90x, the ruled watts defect. */
const WATTS: readonly Rate[] = [[1.8, 60, 30], [1.8, 600, 19]];
/** 115 Ah at 600 min: 1.15x, the corrected-datasheet class the 1.2x limit must admit. */
const ACCEPTED: readonly Rate[] = [[1.8, 60, 15], [1.8, 600, 11.5]];
/** 121 Ah at 600 min: 1.21x, just over the calibrated limit. */
const BOUNDARY: readonly Rate[] = [[1.8, 60, 15], [1.8, 600, 12.1]];

const BATTERY = {
  model_name: MODEL,
  chemistry: "VRLA",
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  length_mm: 330,
  width_mm: 173,
  height_mm: 235,
};

const probe = createProbe("EBATT-994");
let seeded = false;

type Json = Record<string, unknown>;
interface Resp {
  status: number;
  json: Json | null;
}

/** A float as a SQL literal; probe-sql has no float helper (sqlInt refuses 1.8 and 9.5). */
function sqlNum(n: number): string {
  if (!Number.isFinite(n)) throw new RangeError(`sqlNum: ${String(n)} is not finite`);
  return String(n);
}

const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value);
};
const parseJson = (text: string): Json | null => {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
};
const errorOf = (r: Resp): Json => (r.json?.error ?? {}) as Json;
const messageOf = (r: Resp): string => {
  const m = errorOf(r).message;
  return typeof m === "string" ? m : "";
};
const codeOf = (r: Resp): string => String(((errorOf(r).details ?? {}) as Json).code ?? "none");

async function post(path: string, body: unknown, cookie?: string): Promise<Resp> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", body: JSON.stringify(body), headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-994 POST ${path}` },
  );
  return { status: response.status, json: parseJson(response.text) };
}

/** Battery 9940001's table as "vpc/minutes/amps" strings, ordered, compared numerically. */
function storedTable(): string[] {
  return runSqlite(
    `SELECT end_voltage_vpc AS v, duration_minutes AS m, amps AS a FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)} ORDER BY end_voltage_vpc, duration_minutes`,
  ).map((row) => `${Number(row.v)}/${Number(row.m)}/${Number(row.a)}`);
}
const asTable = (rates: readonly Rate[]): string[] =>
  [...rates].sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([v, m, a]) => `${v}/${m}/${a}`);
const sameTable = (rates: readonly Rate[]): boolean =>
  JSON.stringify(storedTable()) === JSON.stringify(asTable(rates));

const extractionStatus = (id: number): string | null =>
  scalar(`SELECT status FROM datasheet_extractions WHERE id = ${sqlInt(id)}`);

/** Deletes only this probe's namespace, children before parents. catalogue_reviews is append-only. */
function cleanup(): void {
  const mfrs = `SELECT id FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER_NAME)}`;
  const user = sqlLit(ADMIN.id);
  runSqlite(`DELETE FROM products WHERE spec_table = 'batteries' AND spec_id IN (SELECT CAST(id AS TEXT) FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR manufacturer_id IN (${mfrs}));
DELETE FROM discharge_rates WHERE battery_id IN (SELECT id FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR manufacturer_id IN (${mfrs}));
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR manufacturer_id IN (${mfrs});
DELETE FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_WATTS)}, ${sqlInt(EXTRACTION_BOUNDARY)});
DELETE FROM brands WHERE manufacturer_id IN (${mfrs});
DELETE FROM manufacturers WHERE id IN (${mfrs});
DELETE FROM memberships WHERE user_id = ${user}; DELETE FROM user_sessions WHERE user_id = ${user}; DELETE FROM users WHERE id = ${user};`);
}

const extractionSql = (id: number): string =>
  `(${sqlInt(id)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(R2_KEY)}, ${sqlLit(`ra994-${id}.pdf`)}, 1024, 4, 'claude', 0.86, 'review', NULL)`;

function seed(): void {
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES (${sqlLit(ADMIN.id)}, ${sqlLit(ADMIN.email)}, 1, 'example.test', 'business', 'RA994', 'Admin', 'active', 'ebatt', 'super_admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES (${sqlLit(ADMIN.id)}, 'org_ebatt', 'owner', 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES (${sqlLit(ADMIN.session)}, ${sqlLit(ADMIN.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER_NAME)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id) VALUES (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'VRLA', ${sqlNum(BATTERY.nominal_voltage)}, ${sqlInt(BATTERY.cell_count)}, ${sqlNum(BATTERY.nominal_capacity_ah)}, ${sqlInt(BATTERY.length_mm)}, ${sqlInt(BATTERY.width_mm)}, ${sqlInt(BATTERY.height_mm)}, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${STORED.map(([v, m, a]) => `(${sqlInt(BATTERY_ID)}, ${sqlNum(v)}, ${sqlInt(m)}, ${sqlNum(a)})`).join(", ")};
INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, status, extracted_data_json) VALUES ${extractionSql(EXTRACTION_WATTS)}, ${extractionSql(EXTRACTION_BOUNDARY)};`);
  runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MANUFACTURER_ID)}`));
  runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`));
}

const approveBody = (rates: readonly Rate[]): Json => ({
  batteries: [BATTERY],
  dischargeRates: rates.map(([v, m, a]) => ({
    model_name: MODEL,
    end_voltage_vpc: v,
    duration_minutes: m,
    amps: a,
  })),
});

async function legA(): Promise<LegVerdict> {
  const r = await post(`/api/v1/admin/extract-datasheet/${EXTRACTION_WATTS}/approve`, approveBody(WATTS));
  if (r.status !== 401 || r.json?.success !== false) {
    return `approve without a session: HTTP ${r.status}, success=${String(r.json?.success)}`;
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  if (!sameTable(STORED)) return `stored table moved before the leg: ${storedTable().length} row(s)`;
  const r = await post(
    `/api/v1/admin/extract-datasheet/${EXTRACTION_WATTS}/approve`,
    approveBody(WATTS),
    COOKIE,
  );
  if (r.status !== 400 || r.json?.success !== false) {
    return `approve WATTS: HTTP ${r.status}, success=${String(r.json?.success)}`;
  }
  if (codeOf(r) !== RATE_CODE) return `approve WATTS: code=${codeOf(r)}`;
  const message = messageOf(r);
  for (const fragment of [MODEL, "190.0 Ah", "100 Ah", "600 min", "watts per cell"]) {
    if (!message.includes(fragment)) return `approve WATTS: message omits "${fragment}"`;
  }
  if (!sameTable(STORED)) return `approve WATTS rewrote the stored table: ${storedTable().join(" ")}`;
  const status = extractionStatus(EXTRACTION_WATTS);
  return status === "review" ? null : `extraction ${EXTRACTION_WATTS} status=${String(status)}, expected review`;
}

async function legC(): Promise<LegVerdict> {
  const r = await post(
    `/api/v1/admin/extract-datasheet/${EXTRACTION_WATTS}/approve`,
    approveBody(ACCEPTED),
    COOKIE,
  );
  if (r.status !== 200 || r.json?.success !== true) {
    return `approve ACCEPTED: HTTP ${r.status}, code=${codeOf(r)}`;
  }
  if (!sameTable(ACCEPTED)) {
    return `stored table is ${storedTable().join(" ")}, expected ${asTable(ACCEPTED).join(" ")}`;
  }
  const status = extractionStatus(EXTRACTION_WATTS);
  return status === "approved" ? null : `extraction ${EXTRACTION_WATTS} status=${String(status)}, expected approved`;
}

async function legD(): Promise<LegVerdict> {
  const r = await post(
    `/api/v1/admin/extract-datasheet/${EXTRACTION_BOUNDARY}/approve`,
    approveBody(BOUNDARY),
    COOKIE,
  );
  if (r.status !== 400 || codeOf(r) !== RATE_CODE) {
    return `approve BOUNDARY: HTTP ${r.status}, code=${codeOf(r)}`;
  }
  if (!sameTable(ACCEPTED)) return `approve BOUNDARY rewrote the stored table: ${storedTable().join(" ")}`;
  const status = extractionStatus(EXTRACTION_BOUNDARY);
  return status === "review" ? null : `extraction ${EXTRACTION_BOUNDARY} status=${String(status)}, expected review`;
}

/** Seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    cleanup();
    seed();
    seeded = true;
    const rates = storedTable().length;
    const review = scalar(
      `SELECT COUNT(*) FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_WATTS)}, ${sqlInt(EXTRACTION_BOUNDARY)}) AND status = 'review'`,
    );
    const tenant = scalar(`SELECT tenant_id FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`);
    const detail = `battery rates=${rates}, extractions in review=${review}, tenant=${String(tenant)}`;
    const ok = rates === STORED.length && review === "2" && tenant === "ebatt";
    (ok ? console.log : console.error)(`seed-only ${ok ? "ok" : "failed"}: ${detail}`);
    return ok ? 0 : 1;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    if (seeded) cleanup();
  }
}

async function main(): Promise<void> {
  let host = "";
  try {
    host = new URL(BASE_URL).hostname;
  } catch {
    probe.fail("994-setup", `BASE_URL is not a URL: ${BASE_URL}`);
    probe.finish();
    return;
  }
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("994-setup", `refusing non-local target ${host}: this probe seeds local D1`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-994 preview liveness" });
    cleanup();
    seed();
    seeded = true;
    await probe.leg("994a", legA);
    await probe.leg("994b", legB); // strictly after a and before c: c rewrites the same battery
    await probe.leg("994c", legC);
    await probe.leg("994d", legD);
  } catch (error) {
    probe.fail("994-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  const left = scalar(
    `SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`,
  );
  console.log(`EBATT-994 left ${String(left)} catalogue_reviews row(s) for battery ${BATTERY_ID} (append-only).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-994 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
