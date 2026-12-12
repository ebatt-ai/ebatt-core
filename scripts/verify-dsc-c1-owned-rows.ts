/**
 * EBATT-670 §8.A Runtime Acceptance — publisher-owned dc_systems (MT_C1_S3,
 * final sprint). Browser-free; runs against a real opennext/workerd preview
 * (`npm run preview`, BASE_URL defaults to http://localhost:8788) whose local
 * D1 is migrated through 0090 (`npx wrangler d1 migrations apply DB --local
 * --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-owned-rows
 *
 * Seeds three users + sessions + memberships and three org_kereru dc_systems
 * rows through scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert;
 * removed in `finally`). Every session's tenant equals its request Host's
 * tenant (getCurrentUser filters by Host tenant, auth-middleware.ts):
 *   USER670  home ebatt,    role user,        session ebatt,    Host ebatt.ai
 *   OP670    home ebatt,    role super_admin, session ebatt,    Host ebatt.ai
 *            + org_ebatt owner membership (operator staff)
 *   PB670    home kereru, role admin,       session kereru, Host kereru.example
 *            + org_kereru admin membership (NOT operator staff)
 *
 * Legs (each prints `PASS  RA-670x` / `FAIL  RA-670x`, exit 1 on any FAIL):
 *   RA-670a  SQL: custodian published v1 count 2183, no NULL-owner rows, every
 *            custodian row unreviewed with vintage 2019-2020.
 *   RA-670b  POST recommend, USER670, Host ebatt.ai → every served seeded entry
 *            (picks and options) carries org_ebatt/eBatt.ai/Eltek/v1/unreviewed/
 *            2019-2020; no decoy id. Options are checked because after OD-37
 *            (EBATT-703) a 48 V recommend can have no priced pick at all.
 *   RA-670c  Same response: candidateCount + skippedOriginRows = the SQL count
 *            under the returned thresholds, strictly less than the count
 *            without the status filter (the two decoys are excluded).
 *   RA-670d  POST import as USER670 (ebatt.ai) → 403 requireRole message;
 *            dc_systems count unchanged.
 *   RA-670h  POST import as PB670 (kereru.example) → 403 operator-only
 *            message; dc_systems count and org_kereru rows unchanged.
 *   RA-670i  POST recommend as PB670 (kereru.example) → 200; decoys absent;
 *            a probe-owned current-vintage clone of a served seeded row (id
 *            703131, total_price 1 in that row's currency) is cheapest, and the
 *            published Kereru row (670001) is never cheapest. Non-vacuous under
 *            OD-37, when both picks would otherwise be null; removed in `finally`.
 *   RA-670e  POST import as OP670 (ebatt.ai), header + 3 real 48 V Eltek lines
 *            of docs/dc-systems/systems.csv with mode=replace → 400 whose
 *            error.details.errors[0] is a file-level system_code refusal (the
 *            old catalog has no system_code column). Nothing is written.
 *   RA-670f  After the refusal: the three org_kereru rows are untouched.
 *   RA-670g  No restore, because nothing was written: the custodian count,
 *            MAX(id) and SUM(row_version) equal the values read before RA-670e,
 *            and ids 12956 and 12622 are still present.
 *
 * What it does not prove: production backfill counts (owner reads them after
 * the remote apply, spec §9) or any UI rendering of the four new fields.
 */
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { withFreshClones } from "./lib/dc-fresh-fixture";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const IMPORT_PATH = "/api/v1/dc-systems/import";

/** Source: src/lib/api/authorization.ts. Hard-coded because importing that
 *  module pulls auth-middleware → `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const REQUIRE_ADMIN_MESSAGE = "This action requires admin role. Your current role is user.";
const OPERATOR_ORG_ID = "org_ebatt";
const SEED_CSV = "docs/dc-systems/systems.csv";
const DECOY_IDS = [670002, 670003];
const PUB_ID = 670001;
/** The 0064/0090 custodian catalogue's id range — what "a seeded id" means here. */
const SEEDED_ID_MIN = 10775;
const SEEDED_ID_MAX = 12957;
/** Probe-owned clone of a served seeded row (the 703100-703199 block, A3). */
const FRESH_CLONE_ID: number = 703131;

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-670-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

/** Request-side battery voltage. The recommend response's `requirement` is the
 *  raw `computeDcSystemDemand` result (engine.ts), which has no
 *  `nominalBatteryVoltage` — the route reads it from the request
 *  (recommend/route.ts), so the RA-670c SQL predicate must use this constant. */
const RECOMMEND_VOLTAGE_V = 48;

/** Golden body of scripts/verify-dc-recommend-runtime.ts:41-52 at 48 V with one
 *  continuous load (spec §8.A): 2000 W / 240 min, no delivery. */
const RECOMMEND_BODY = JSON.stringify({
  calculation: {
    nominalBatteryVoltage: RECOMMEND_VOLTAGE_V,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: -5,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    loads: [{ isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
  },
  landedCostCurrency: "USD",
});

interface Fixture {
  id: string;
  email: string;
  role: "user" | "admin" | "super_admin";
  homeTenantId: string;
  sessionTenantId: string;
  sessionId: string;
  host: string;
  name: string;
}

const USER670: Fixture = {
  id: "670e0000-0000-4000-8000-000000000001",
  email: "ra670-user@e2e.invalid",
  role: "user",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "670e0000-0000-4000-8000-000000000001e2e670usercookie",
  host: EBATT_HOST,
  name: "RA-670 plain user",
};
const OP670: Fixture = {
  id: "670e0000-0000-4000-8000-000000000002",
  email: "ra670-operator@e2e.invalid",
  role: "super_admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "670e0000-0000-4000-8000-000000000002e2e670opcookie",
  host: EBATT_HOST,
  name: "RA-670 operator super_admin",
};
const PB670: Fixture = {
  id: "670e0000-0000-4000-8000-000000000003",
  email: "ra670-pb-admin@e2e.invalid",
  role: "admin",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "670e0000-0000-4000-8000-000000000003e2e670pbcookie",
  host: KERERU_HOST,
  name: "RA-670 Kereru admin",
};
const FIXTURES = [USER670, OP670, PB670];

/** Fixture memberships (delete-then-insert): OP670 is operator staff, PB670 is
 *  a Kereru admin whose org kind is `business` (never operator staff). */
const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: OP670, org: OPERATOR_ORG_ID, role: "owner" },
  { fixture: PB670, org: "org_kereru", role: "admin" },
];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** A dc_systems fixture row. `enclosure` is side length in mm for both boxes. */
interface CatalogFixture {
  id: number;
  systemCode: string;
  version: number;
  status: "published" | "draft" | "superseded";
  enclosure: number;
  totalPrice: number;
  dataVintage: string;
}

const CATALOG: readonly CatalogFixture[] = [
  { id: PUB_ID, systemCode: "RA670-PB-1", version: 2, status: "published", enclosure: 5000, totalPrice: 999999, dataVintage: "2026" },
  { id: 670002, systemCode: "RA670-PB-1", version: 1, status: "superseded", enclosure: 1, totalPrice: 0.01, dataVintage: "2026" },
  { id: 670003, systemCode: "RA670-PB-2", version: 1, status: "draft", enclosure: 1, totalPrice: 0.01, dataVintage: "2026" },
];

const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, price_minor";

function catalogTuple(row: CatalogFixture): string {
  const side = row.enclosure;
  return `(${row.id}, 48, 100000, 100000, ${side}, ${side}, ${side}, 'RA670 enclosure',
   ${side}, ${side}, ${side}, 'RA670 enclosure', 3, 3, 100, 'Kereru Power', 'Singapore',
   '1.352100, 103.819800', ${row.totalPrice}, 'USD', 'unreviewed', ${lit(row.dataVintage)},
   'org_kereru', ${lit(row.systemCode)}, ${row.version}, ${lit(row.status)},
   ${Math.round(row.totalPrice * 100)})`;
}

function seed(): void {
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '670', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit(f.sessionTenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");
  const catalog = `INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
${CATALOG.map(catalogTuple).join(",\n")};`;
  runSqlite(`${MEMBERSHIPS.map((m) => `DELETE FROM memberships WHERE user_id = ${lit(m.fixture.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}
-- A3.1 (EBATT-703): a leg killed by \`timeout\` skips its \`finally\`, and RA-670a counts
-- custodian rows before any probe inserts. The 703100-703199 block is probe-owned.
DELETE FROM dc_systems WHERE id BETWEEN 703100 AND 703199;
DELETE FROM dc_systems WHERE id IN (${CATALOG.map((r) => r.id).join(", ")});
${users}
${sessions}
${memberships}
${catalog}`);
}

function cleanup(): void {
  runSqlite(`${MEMBERSHIPS.map((m) => `DELETE FROM memberships WHERE user_id = ${lit(m.fixture.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}
DELETE FROM dc_systems WHERE id IN (${CATALOG.map((r) => r.id).join(", ")});`);
}

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);
const tableColumns = (table: string): string[] =>
  runSqlite(`PRAGMA table_info(${table})`).map((r) => String(r.name));

/** Non-throwing: a malformed response fails the calling leg, not the probe. */
function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Abort with a named failure rather than letting every leg misreport when the
 * preview is not migrated or not answering.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const columns = tableColumns("dc_systems");
  for (const required of ["publisher_org_id", "status"]) {
    if (!columns.includes(required)) {
      throw new Error(
        `dc_systems has no ${required} column — apply migrations through 0090 to local D1 first`,
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${RECOMMEND_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: RECOMMEND_BODY,
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-670 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `POST ${BASE_URL}${RECOMMEND_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: string; contentType?: string; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const method = opts.method ?? "GET";
  const payload = opts.body;
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS, host, connection: "close", "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;

  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? HTTP_UNKNOWN, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-670 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

const asObject = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const errorBody = (r: HostResponse): Record<string, unknown> => asObject(r.json?.error) ?? {};
const resultBody = (r: HostResponse): Record<string, unknown> => asObject(r.json?.result) ?? {};
const recommendationOf = (r: HostResponse): Record<string, unknown> | null =>
  asObject(resultBody(r).recommendation);
const recEntry = (rec: Record<string, unknown> | null, key: string): Record<string, unknown> | null =>
  asObject(rec?.[key]);
/** True when an entry's system is a row of the 0064/0090 seeded catalogue. */
const isSeededServed = (entry: Record<string, unknown>): boolean => {
  const id = Number(asObject(entry.system)?.id);
  return Number.isInteger(id) && id >= SEEDED_ID_MIN && id <= SEEDED_ID_MAX;
};

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

const dcCount = (): number => count("SELECT COUNT(*) AS n FROM dc_systems");
const custodianCount = (): number =>
  count(`SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)}`);
const kereruRows = (): string =>
  JSON.stringify(runSqlite(`SELECT id, status, version, total_price FROM dc_systems
    WHERE publisher_org_id = 'org_kereru' ORDER BY id`));

/** RA-670a — the migrated seed still looks like the spec's baseline. 0064 seeds
 *  2,183 custodian rows; A3 removes the shared constant, so the literal lives here. */
function legA(): void {
  const published = count(`SELECT COUNT(*) AS n FROM dc_systems
    WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)} AND status = 'published' AND version = 1`);
  const nullOwner = count("SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id IS NULL");
  const unreviewed = count(`SELECT COUNT(*) AS n FROM dc_systems
    WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)} AND review_status = 'unreviewed'`);
  const vintage = count(`SELECT COUNT(*) AS n FROM dc_systems
    WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)} AND data_vintage = '2019-2020'`);
  check("RA-670a",
    published === 2183 && nullOwner === 0 && unreviewed === 2183 && vintage === 2183,
    `local D1 (no Host): custodian published v1=${published} (expect 2183), ` +
      `NULL owner=${nullOwner}, unreviewed=${unreviewed}, vintage 2019-2020=${vintage}`);
}

/** RA-670b — every served seeded entry names the custodian publisher. */
function legB(res: HostResponse): void {
  const rec = recommendationOf(res);
  const options = Array.isArray(rec?.options) ? rec.options.map(asObject) : [];
  const entries = [recEntry(rec, "cheapest"), recEntry(rec, "smallest"), ...options]
    .filter((e): e is Record<string, unknown> => e !== null);
  const ids = entries.map((e) => Number(asObject(e.system)?.id));
  const seeded = entries.filter(isSeededServed);
  const namesCustodian = (entry: Record<string, unknown>): boolean =>
    entry.publisherOrgId === OPERATOR_ORG_ID &&
    entry.publisherName === "eBatt.ai" && entry.brandName === "Eltek" &&
    entry.systemVersion === 1 && entry.dataVintage === "2019-2020" &&
    entry.reviewStatus === "unreviewed";
  check("RA-670b",
    res.status === 200 && res.json?.success === true &&
      seeded.length > 0 && seeded.every(namesCustodian) &&
      !ids.some((id) => DECOY_IDS.includes(id)),
    `USER670 recommend on Host ${EBATT_HOST}: ${summary(res)}; served=${entries.length}` +
      ` seeded=${seeded.length} notCustodian=${JSON.stringify(
        seeded.filter((e) => !namesCustodian(e)).map((e) => asObject(e.system)?.id))}`);
}

/** RA-670c — the engine's candidate accounting matches SQL, decoys excluded. */
function legC(res: HostResponse): void {
  const rec = recommendationOf(res);
  const result = resultBody(res);
  const requirement = asObject(result.requirement);
  const candidateCount = finiteOrNull(rec?.candidateCount);
  const skipped = finiteOrNull(result.skippedOriginRows);
  const amps = finiteOrNull(requirement?.optimumChargerContinuousRatingA);
  const ah = finiteOrNull(requirement?.optimumBatteryCapacityAh);
  if (candidateCount === null || skipped === null || amps === null || ah === null) {
    check("RA-670c", false,
      `USER670 recommend on Host ${EBATT_HOST}: ${summary(res)}; malformed response — ` +
        `candidateCount=${JSON.stringify(rec?.candidateCount)} ` +
        `skippedOriginRows=${JSON.stringify(result.skippedOriginRows)} ` +
        `optimumChargerContinuousRatingA=${JSON.stringify(requirement?.optimumChargerContinuousRatingA)} ` +
        `optimumBatteryCapacityAh=${JSON.stringify(requirement?.optimumBatteryCapacityAh)}`);
    return;
  }
  const predicate =
    `d.battery_voltage = ${RECOMMEND_VOLTAGE_V} AND d.charger_amps >= ${amps} AND d.battery_capacity_amp_hours >= ${ah}`;
  const matched = count(`SELECT COUNT(*) AS n FROM dc_systems d
    JOIN organisations o ON o.id = d.publisher_org_id
    WHERE d.status = 'published' AND o.status = 'active' AND ${predicate}`);
  const unfiltered = count(`SELECT COUNT(*) AS n FROM dc_systems d
    JOIN organisations o ON o.id = d.publisher_org_id
    WHERE o.status = 'active' AND ${predicate}`);
  check("RA-670c",
    candidateCount + skipped === matched && matched < unfiltered,
    `USER670 recommend on Host ${EBATT_HOST}: candidateCount=${candidateCount} + skippedOriginRows=${skipped} ` +
      `= SQL published count ${matched}, unfiltered count ${unfiltered} (decoys excluded: ${matched < unfiltered}); ` +
      `thresholds ${RECOMMEND_VOLTAGE_V} V / ${amps} A / ${ah} Ah`);
}

async function refusalLegs(): Promise<void> {
  const before = dcCount();
  const d = await call(`${IMPORT_PATH}?mode=replace&data_vintage=2019-2020`, USER670.host, {
    method: "POST", contentType: "text/csv", cookie: USER670.sessionId,
    body: "id,battery_voltage\n1,48\n2,48\n3,48\n",
  });
  const dErr = errorBody(d);
  const afterD = dcCount();
  check("RA-670d",
    d.status === 403 && d.json?.success === false && dErr.message === REQUIRE_ADMIN_MESSAGE &&
      before === afterD,
    `USER670 import on Host ${USER670.host}: ${summary(d)}; dc_systems ${before}→${afterD}`);

  const pbBefore = kereruRows();
  const h = await call(`${IMPORT_PATH}?mode=replace&data_vintage=2019-2020`, PB670.host, {
    method: "POST", contentType: "text/csv", cookie: PB670.sessionId,
    body: "id,battery_voltage\n1,48\n2,48\n3,48\n",
  });
  const hErr = errorBody(h);
  const afterH = dcCount();
  const pbAfter = kereruRows();
  check("RA-670h",
    h.status === 403 && h.json?.success === false && hErr.message === OPERATOR_ONLY_MESSAGE &&
      before === afterH && pbBefore === pbAfter,
    `PB670 import on Host ${PB670.host}: ${summary(h)}; dc_systems ${before}→${afterH}; ` +
      `org_kereru rows unchanged=${pbBefore === pbAfter}`);
}

/** The first served entry whose system is a seeded catalogue row, else -1. */
function firstSeededServedId(res: HostResponse): number {
  const rec = recommendationOf(res);
  const options = Array.isArray(rec?.options) ? rec.options.map(asObject) : [];
  for (const entry of [recEntry(rec, "cheapest"), recEntry(rec, "smallest"), ...options]) {
    if (entry !== null && isSeededServed(entry)) return Number(asObject(entry.system)?.id);
  }
  return -1;
}

async function kereruRecommendLeg(served: HostResponse): Promise<void> {
  const templateId = firstSeededServedId(served);
  if (templateId < 0) {
    check("RA-670i", false,
      `PB670 recommend: no served seeded row to clone — ${summary(served)}`);
    return;
  }
  await withFreshClones([{ id: FRESH_CLONE_ID, templateId, totalPrice: 1 }], async () => {
    const res = await call(RECOMMEND_PATH, PB670.host, {
      method: "POST", contentType: "application/json", cookie: PB670.sessionId, body: RECOMMEND_BODY,
    });
    const rec = recommendationOf(res);
    const cheapestId = Number(asObject(recEntry(rec, "cheapest")?.system)?.id);
    const smallestId = Number(asObject(recEntry(rec, "smallest")?.system)?.id);
    check("RA-670i",
      res.status === 200 && res.json?.success === true &&
        cheapestId === FRESH_CLONE_ID && cheapestId !== PUB_ID &&
        !DECOY_IDS.includes(cheapestId) && !DECOY_IDS.includes(smallestId),
      `PB670 recommend on Host ${PB670.host}: ${summary(res)}; cheapest.id=${cheapestId}` +
        ` (expect ${FRESH_CLONE_ID}, clone of ${templateId}) smallest.id=${smallestId};` +
        ` decoys ${DECOY_IDS.join("/")} absent and published ${PUB_ID} not cheapest`);
  });
}

/** Read the real 48 V Eltek rows out of the committed seed CSV (run-time read;
 *  no stored copy can drift). */
function eltekCsv(): string {
  const lines = readFileSync(SEED_CSV, "utf8").split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = splitCsvLine(lines[0]);
  const voltageIndex = header.indexOf("battery_voltage");
  const vendorIndex = header.indexOf("vendor_description");
  if (voltageIndex < 0 || vendorIndex < 0) {
    throw new Error(`${SEED_CSV} header has no battery_voltage/vendor_description column`);
  }
  const picks = lines.slice(1).filter((line) => {
    const fields = splitCsvLine(line);
    return fields[voltageIndex] === "48" && fields[vendorIndex] === "Eltek";
  }).slice(0, 3);
  if (picks.length !== 3) throw new Error(`${SEED_CSV} has ${picks.length} 48 V Eltek rows, expected >= 3`);
  return `${lines[0]}\n${picks.join("\n")}\n`;
}

/** Minimal RFC-4180 line split (the catalog quotes origin_lat_lng). */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { current += '"'; i += 1; } else quoted = false;
      } else current += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { fields.push(current); current = ""; }
    else current += ch;
  }
  fields.push(current);
  return fields;
}

/** The custodian catalogue's size, highest id and total row_version — the
 *  three values a write would move, read the same way before and after. */
interface CustodianSnapshot {
  count: number;
  maxId: number;
  rowVersions: number;
}

function custodianSnapshot(): CustodianSnapshot {
  return {
    count: custodianCount(),
    maxId: count(`SELECT MAX(id) AS n FROM dc_systems WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)}`),
    rowVersions: count(
      `SELECT COALESCE(SUM(row_version), 0) AS n FROM dc_systems WHERE publisher_org_id = ${lit(OPERATOR_ORG_ID)}`,
    ),
  };
}

/** RA-670e/f/g — a code-less operator replace is refused and changes nothing. */
async function operatorRefusalLegs(): Promise<void> {
  const before = custodianSnapshot();
  const pbBefore = kereruRows();
  const csv = eltekCsv();
  const res = await call(`${IMPORT_PATH}?mode=replace&data_vintage=2019-2020`, OP670.host, {
    method: "POST", contentType: "text/csv", cookie: OP670.sessionId, body: csv,
  });
  const details = asObject(errorBody(res).details);
  const errors = Array.isArray(details?.errors) ? details.errors.map(asObject) : [];
  const first = errors[0] ?? null;
  check("RA-670e",
    res.status === 400 && res.json?.success === false &&
      first?.field === "file" && String(first?.message).includes("system_code"),
    `OP670 import on Host ${OP670.host}: ${summary(res)}; first error=${clip(first)}`);

  const pbAfter = kereruRows();
  check("RA-670f",
    pbBefore === pbAfter,
    `Host ${OP670.host} refusal left org_kereru rows untouched=${pbBefore === pbAfter}: ${clip(pbAfter)}`);

  const after = custodianSnapshot();
  const literals = count("SELECT COUNT(*) AS n FROM dc_systems WHERE id IN (12956, 12622)");
  check("RA-670g",
    after.count === before.count && after.maxId === before.maxId &&
      after.rowVersions === before.rowVersions && literals === 2,
    `local D1 (no Host) after refusal: count ${before.count}→${after.count}, ` +
      `MAX(id) ${before.maxId}→${after.maxId}, SUM(row_version) ${before.rowVersions}→${after.rowVersions}, ` +
      `ids 12956/12622 present=${literals}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(`EBATT-670 seeded three sessions (${FIXTURES.map((f) => f.email).join(", ")}) and ${CATALOG.length} Kereru rows; BASE_URL=${BASE_URL}`);
    legA();
    const b = await call(RECOMMEND_PATH, USER670.host, {
      method: "POST", contentType: "application/json", cookie: USER670.sessionId, body: RECOMMEND_BODY,
    });
    legB(b);
    legC(b);
    await refusalLegs();
    await kereruRecommendLeg(b);
    await operatorRefusalLegs();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-670: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-670: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-670 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
