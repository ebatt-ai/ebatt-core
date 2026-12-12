/**
 * EBATT-764 §8.A Runtime Acceptance — DR-SYN-001 (constant delivered Ah, C/t fill-in) is refused by
 * the datasheet approval and the Atlas promotion before their first write (#833, #702). Browser-free,
 * same-origin, against a Workers preview whose local D1 is migrated:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-764-discharge-writer-guard
 * Legs: RA-764a approve with a DERIVED series -> 400 naming DR-SYN-001 and the model; RA-764b the
 * battery's stored table, its source_extraction_id and the extraction's status are unchanged;
 * RA-764c approve with a MEASURED series -> 200, four rates stored (the falsifier); RA-764d promote
 * an Atlas product whose stored series is DERIVED -> 409 discharge_series_synthetic, no core
 * manufacturer or battery created.
 * Local-only: a non-local BASE_URL is one FAIL before any seed. A FAIL prints status, code and
 * counts, never a response body. `--seed-only` seeds, reads the fixture back, cleans up and exits.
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
/** Per-run principal: the promotion rate limit is in memory per userId (promote-product-auth.ts). */
const ADMIN = { id: randomUUID(), email: `ra764-${RUN}@example.test`, session: randomUUID() };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${ADMIN.session}`;

const MANUFACTURER_ID = 7640000;
const MANUFACTURER_NAME = "EBATT-764 Fixture Co";
const BATTERY_ID = 7640001;
const MODEL = "EBATT764-2V100";
const EXTRACTION_DERIVED = 7640001;
const EXTRACTION_MEASURED = 7640002;
const ATLAS_MFR = "ebatt764-mfr";
const ATLAS_MFR_NAME = "EBATT-764 Atlas Co";
const ATLAS_PRODUCT = "ebatt764-prod";
const ATLAS_MODEL = "EBATT764-ATLAS";
const SEEDED_AT = "2026-11-23T00:00:00.000Z";
const SYNTHETIC_CODE = "discharge_series_synthetic";
const RULE_ID = "DR-SYN-001";

type Rate = readonly [vpc: number, minutes: number, amps: number];
/** The battery's stored table before the legs: 1.75 V/cell, three points. */
const STORED: readonly Rate[] = [[1.75, 60, 80], [1.75, 120, 45], [1.75, 240, 25]];
/** C/t fill-in: 100 Ah delivered at every duration, DR-SYN-001's `derived` verdict. */
const DERIVED: readonly Rate[] = [[1.8, 60, 100], [1.8, 120, 50], [1.8, 240, 25], [1.8, 480, 12.5]];
/** Delivered Ah 85, 94, 104, 112: rising, `measured`. */
const MEASURED: readonly Rate[] = [[1.8, 60, 85], [1.8, 120, 47], [1.8, 240, 26], [1.8, 480, 14]];

const BATTERY = {
  model_name: MODEL, chemistry: "VRLA", nominal_voltage: 2, cell_count: 1, nominal_capacity_ah: 100,
  length_mm: 171, width_mm: 111, height_mm: 330,
};

const probe = createProbe("EBATT-764");
let seeded = false;

type Json = Record<string, unknown>;
interface Resp { status: number; json: Json | null }

/** A float as a SQL literal; probe-sql has no float helper (sqlInt refuses 1.8 and 12.5). */
function sqlNum(n: number): string {
  if (!Number.isFinite(n)) throw new RangeError(`sqlNum: ${String(n)} is not finite`);
  return String(n);
}

const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value);
};
const parseJson = (text: string): Json | null => { try { return JSON.parse(text) as Json; } catch { return null; } };
const errorOf = (r: Resp): Json => (r.json?.error ?? {}) as Json;
const messageOf = (r: Resp): string => { const m = errorOf(r).message; return typeof m === "string" ? m : ""; };
const codeOf = (r: Resp): string => String(((errorOf(r).details ?? {}) as Json).code ?? "none");

async function post(path: string, body: unknown): Promise<Resp> {
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", body: JSON.stringify(body), headers: { cookie: COOKIE, "content-type": "application/json" } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-764 POST ${path}` },
  );
  return { status: response.status, json: parseJson(response.text) };
}

/** Battery 7640001's table as "vpc/minutes/amps" strings, ordered, compared numerically. */
function storedTable(): string[] {
  return runSqlite(
    `SELECT end_voltage_vpc AS v, duration_minutes AS m, amps AS a FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)} ORDER BY end_voltage_vpc, duration_minutes`,
  ).map((row) => `${Number(row.v)}/${Number(row.m)}/${Number(row.a)}`);
}
const asTable = (rates: readonly Rate[]): string[] =>
  [...rates].sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([v, m, a]) => `${v}/${m}/${a}`);
const sameTable = (rates: readonly Rate[]): boolean => JSON.stringify(storedTable()) === JSON.stringify(asTable(rates));

/** Deletes only this probe's namespace, children before parents. catalogue_reviews is append-only. */
function cleanup(): void {
  const mfrs = `SELECT id FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name IN (${sqlLit(MANUFACTURER_NAME)}, ${sqlLit(ATLAS_MFR_NAME)})`;
  const user = sqlLit(ADMIN.id);
  runSqlite(`DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id = ${sqlLit(ATLAS_PRODUCT)};
DELETE FROM atlas_product_curation WHERE atlas_product_id = ${sqlLit(ATLAS_PRODUCT)};
DELETE FROM atlas_products WHERE product_id = ${sqlLit(ATLAS_PRODUCT)};
DELETE FROM atlas_manufacturers WHERE manufacturer_id = ${sqlLit(ATLAS_MFR)};
DELETE FROM products WHERE spec_table = 'batteries' AND spec_id IN (SELECT CAST(id AS TEXT) FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR model_name = ${sqlLit(ATLAS_MODEL)} OR manufacturer_id IN (${mfrs}));
DELETE FROM discharge_rates WHERE battery_id IN (SELECT id FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR model_name = ${sqlLit(ATLAS_MODEL)} OR manufacturer_id IN (${mfrs}));
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR model_name = ${sqlLit(ATLAS_MODEL)} OR manufacturer_id IN (${mfrs});
DELETE FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_DERIVED)}, ${sqlInt(EXTRACTION_MEASURED)});
DELETE FROM brands WHERE manufacturer_id IN (${mfrs});
DELETE FROM manufacturers WHERE id IN (${mfrs});
DELETE FROM memberships WHERE user_id = ${user}; DELETE FROM user_sessions WHERE user_id = ${user}; DELETE FROM users WHERE id = ${user};`);
}

const ratesSql = (target: string, rates: readonly Rate[], tail = ""): string =>
  rates.map(([v, m, a]) => `(${target}, ${sqlNum(v)}, ${sqlInt(m)}, ${sqlNum(a)}${tail})`).join(", ");
const extractionSql = (id: number): string =>
  `(${sqlInt(id)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(`datasheets/${id}.pdf`)}, ${sqlLit(`ra-764-${id}.pdf`)}, 1024, 4, 'claude', 0.86, 'review', NULL)`;

/** Seeds the principal, the core fixture with its stored table, two extractions and the Atlas product. */
function seed(): void {
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES (${sqlLit(ADMIN.id)}, ${sqlLit(ADMIN.email)}, 1, 'example.test', 'business', 'RA764', 'Admin', 'active', 'ebatt', 'super_admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES (${sqlLit(ADMIN.id)}, 'org_ebatt', 'owner', 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES (${sqlLit(ADMIN.session)}, ${sqlLit(ADMIN.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1);
INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER_NAME)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id) VALUES (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'VRLA', ${sqlNum(2.0)}, 1, ${sqlNum(100.0)}, 171, 111, 330, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${ratesSql(sqlInt(BATTERY_ID), STORED)};
INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, status, extracted_data_json) VALUES ${extractionSql(EXTRACTION_DERIVED)}, ${extractionSql(EXTRACTION_MEASURED)};
INSERT INTO atlas_manufacturers (manufacturer_id, name, country, region, web_url, crm_doctype_name, crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at) VALUES (${sqlLit(ATLAS_MFR)}, ${sqlLit(ATLAS_MFR_NAME)}, 'XX', 'EMEA', NULL, NULL, 'approved', 'approved', 1, ${sqlLit(SEEDED_AT)}, ${sqlLit(SEEDED_AT)});
INSERT INTO atlas_products (product_id, manufacturer_id, chemistry, application_type, model_number, voltage_nominal, capacity_ah, form_factor, source_url, created_at, updated_at) VALUES (${sqlLit(ATLAS_PRODUCT)}, ${sqlLit(ATLAS_MFR)}, 'vrla', 'telecom_dc', ${sqlLit(ATLAS_MODEL)}, ${sqlNum(2.0)}, ${sqlNum(100.0)}, 'block', NULL, ${sqlLit(SEEDED_AT)}, ${sqlLit(SEEDED_AT)});
INSERT INTO atlas_product_discharge_rates (atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at) VALUES ${ratesSql(sqlLit(ATLAS_PRODUCT), DERIVED, `, 'atlas-extraction', ${sqlLit(SEEDED_AT)}`)};`);
  runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MANUFACTURER_ID)}`));
  runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`));
}

const approveBody = (rates: readonly Rate[]): Json => ({
  batteries: [BATTERY],
  dischargeRates: rates.map(([v, m, a]) => ({ model_name: MODEL, end_voltage_vpc: v, duration_minutes: m, amps: a })),
});

async function legA(): Promise<LegVerdict> {
  const r = await post(`/api/v1/admin/extract-datasheet/${EXTRACTION_DERIVED}/approve`, approveBody(DERIVED));
  if (r.status !== 400 || r.json?.success !== false) return `approve DERIVED: HTTP ${r.status}, success=${String(r.json?.success)}`;
  const message = messageOf(r);
  if (!message.includes(RULE_ID) || !message.includes(MODEL)) {
    return `approve DERIVED: message names ${RULE_ID}=${message.includes(RULE_ID)}, model=${message.includes(MODEL)}`;
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  if (!sameTable(STORED)) return `stored table moved: ${storedTable().length} row(s), expected the ${STORED.length} seeded`;
  const source = scalar(`SELECT source_extraction_id FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`);
  if (source !== null) return `source_extraction_id=${source}, expected NULL`;
  const status = scalar(`SELECT status FROM datasheet_extractions WHERE id = ${sqlInt(EXTRACTION_DERIVED)}`);
  return status === "review" ? null : `extraction ${EXTRACTION_DERIVED} status=${String(status)}, expected review`;
}

async function legC(): Promise<LegVerdict> {
  const r = await post(`/api/v1/admin/extract-datasheet/${EXTRACTION_MEASURED}/approve`, approveBody(MEASURED));
  if (r.status !== 200) return `approve MEASURED: HTTP ${r.status}, code=${codeOf(r)}`;
  const result = (r.json?.result ?? {}) as Json;
  const errors = Array.isArray(result.errors) ? result.errors.length : -1;
  if (result.dischargeRatesImported !== MEASURED.length || errors !== 0) {
    return `approve MEASURED: dischargeRatesImported=${String(result.dischargeRatesImported)}, errors=${errors}`;
  }
  return sameTable(MEASURED) ? null : `stored table has ${storedTable().length} row(s), not the ${MEASURED.length} MEASURED tuples`;
}

async function legD(): Promise<LegVerdict> {
  const r = await post("/api/v1/admin/atlas/promote-product", { atlasProductId: ATLAS_PRODUCT });
  if (r.status !== 409 || codeOf(r) !== SYNTHETIC_CODE) return `promote: HTTP ${r.status}, code=${codeOf(r)}`;
  if (!messageOf(r).includes(RULE_ID)) return `promote: message does not name ${RULE_ID}`;
  const mfrs = scalar(`SELECT COUNT(*) FROM manufacturers WHERE name = ${sqlLit(ATLAS_MFR_NAME)}`);
  const batteries = scalar(`SELECT COUNT(*) FROM batteries WHERE model_name = ${sqlLit(ATLAS_MODEL)}`);
  return mfrs === "0" && batteries === "0" ? null : `promote wrote: manufacturers=${mfrs}, batteries=${batteries}`;
}

/** Seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    cleanup();
    seed();
    seeded = true;
    const rates = storedTable().length;
    const review = scalar(`SELECT COUNT(*) FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_DERIVED)}, ${sqlInt(EXTRACTION_MEASURED)}) AND status = 'review'`);
    const atlas = scalar(`SELECT COUNT(*) FROM atlas_product_discharge_rates WHERE atlas_product_id = ${sqlLit(ATLAS_PRODUCT)}`);
    const products = scalar(`SELECT COUNT(*) FROM products WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`);
    const detail = `battery rates=${rates}, extractions in review=${review}, atlas rates=${atlas}, product rows=${products}`;
    const ok = rates === STORED.length && review === "2" && atlas === String(DERIVED.length) && products === "1";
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
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("764-setup", `refusing non-local target ${host}: this probe seeds local D1`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-764 preview liveness" });
    cleanup();
    seed();
    seeded = true;
    await probe.leg("764a", legA);
    await probe.leg("764b", legB); // strictly after a and before c: c rewrites the same battery
    await probe.leg("764c", legC);
    await probe.leg("764d", legD);
  } catch (error) {
    probe.fail("764-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  const left = scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`);
  console.log(`EBATT-764 left ${String(left)} catalogue_reviews row(s) for battery ${BATTERY_ID} (append-only).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-764 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
