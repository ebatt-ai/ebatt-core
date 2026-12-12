/**
 * EBATT-671 §8.A Runtime Acceptance — publisher catalogue upsert, versioning
 * and the operator review queue (final sprint). Browser-free; runs against a
 * real opennext/workerd preview (`npm run preview`, BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated through 0090:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-upsert
 *
 * Fixtures are delete-then-insert through scripts/lib/local-d1-sqlite.ts
 * `runSqlite` (removed in `finally`). Every request names its Host:
 *   PB671   user        home/session kereru, Host kereru.example, org_kereru admin
 *   PBV671  user        home/session kereru, Host kereru.example, org_kereru viewer
 *   PBA671  admin       home/session kereru, Host kereru.example, org_kereru admin
 *   NM671   user        home/session kereru, Host kereru.example, no membership
 *   PBE671  PB671's second session, tenant ebatt, Host ebatt.ai (site admission refuses it)
 *   SC671   user        home/session ebatt, Host ebatt.ai, acting org_ra671_second admin
 *   OP671   super_admin home/session ebatt, Host ebatt.ai, org_ebatt owner
 *
 * Legs (each prints `PASS  RA-671x` / `FAIL  RA-671x`; exit 1 on any FAIL):
 *   RA-671a  PB671 previews the CSV → 200, counts {3,0,0,0}, firstPublication,
 *            written false, 64-hex hash; SQL: 0 RA671-% rows.
 *   RA-671b  confirm → 200 written true; SQL: 3 pending v1 rows for org_kereru,
 *            unreviewed, vintage 2026, price_minor parity; recommend (Host
 *            ebatt.ai, OP671) names no RA671 id.
 *   RA-671c  PB671 GET/POST review queue → 403 requireRole; PBA671 → 403
 *            operator-only; rows still pending; OP671 GET → org_kereru entry
 *            with rowCount 3, three ids, 64-hex hash, rows carrying
 *            vendor_description (A9).
 *   RA-671d  wrong queueHash → 409; right hash with two ids → 409; rows
 *            unchanged; right ids and hash → 200 rows 3; SQL: published v1.
 *   RA-671e  re-preview RA671-B at 250 Ah → {0,1,2,0}, fields
 *            ["battery_capacity_amp_hours"], firstPublication false; stale
 *            hash confirm → 409 unchanged; fresh hash → 200; SQL: B v2
 *            published, v1 superseded with superseded_by; 4 rows.
 *   RA-671f  Every other publisher's row count is unchanged; org_kereru rows
 *            outside RA671-% are identical by id, status and version.
 *   RA-671g  PBV671 403, NM671 403, OP671 upload on ebatt.ai 403 naming the
 *            custodian import path, PBE671 401 (or 403), CSV without
 *            data_vintage 400; no row change.
 *   RA-671h  Form preview of RA671-A → {0,0,1,0}; B and C are never withdrawn.
 *   RA-671i  SC671 previews the same CSV on ebatt.ai → {3,0,0,0}, confirms →
 *            200; SQL: 3 org_ra671_second pending rows; Kereru rows unchanged.
 *   RA-671j  OP671 rejects the second org's queue → 200 rows 3; SQL: withdrawn,
 *            published_at NULL.
 *
 * What it does not prove: D1's production batch cap for a 500-row confirm, the
 * millisecond hash-to-UPDATE race (plan drift 3), or any UI (none ships). The
 * in-SQL operator-guard abort is refused by requirePlatformRole before SQL in
 * every leg here; R2/R6 prove that rollback on real SQLite only.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const UPLOAD_PATH = "/api/v1/publisher/standard-systems/upload";
const REVIEW_PATH = "/api/v1/admin/dc-systems/review-queue";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";

/** Source: src/lib/api/authorization.ts and the upload route's A3 message.
 *  Hard-coded because importing those modules pulls `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const REQUIRE_ADMIN_MESSAGE = "This action requires admin role. Your current role is user.";
const CUSTODIAN_MESSAGE_SUBSTRING = "POST /api/v1/dc-systems/import";

const OPERATOR_ORG_ID = "org_ebatt";
const KERERU_ORG_ID = "org_kereru";
const SECOND_ORG_ID = "org_ra671_second";
const VINTAGE = "2026";

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-671-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

/** 48 V body of scripts/verify-dsc-c1-owned-rows.ts (spec §8.A). */
const RECOMMEND_BODY = JSON.stringify({
  calculation: {
    nominalBatteryVoltage: 48,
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

const PB671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000001",
  email: "ra671-publisher@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "671e0000-0000-4000-8000-000000000001e2e671pbcookie",
  host: KERERU_HOST,
  name: "RA-671 Kereru publisher (user role, org admin)",
};
const PBV671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000002",
  email: "ra671-viewer@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "671e0000-0000-4000-8000-000000000002e2e671pvcookie",
  host: KERERU_HOST,
  name: "RA-671 Kereru viewer",
};
const PBA671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000003",
  email: "ra671-pb-admin@e2e.invalid",
  role: "admin",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "671e0000-0000-4000-8000-000000000003e2e671pacookie",
  host: KERERU_HOST,
  name: "RA-671 Kereru admin (not operator staff)",
};
const NM671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000004",
  email: "ra671-nomember@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "671e0000-0000-4000-8000-000000000004e2e671nmcookie",
  host: KERERU_HOST,
  name: "RA-671 user with no membership",
};
const SC671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000005",
  email: "ra671-second@e2e.invalid",
  role: "user",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "671e0000-0000-4000-8000-000000000005e2e671sccookie",
  host: EBATT_HOST,
  name: "RA-671 second publisher",
};
const OP671: Fixture = {
  id: "671e0000-0000-4000-8000-000000000006",
  email: "ra671-operator@e2e.invalid",
  role: "super_admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "671e0000-0000-4000-8000-000000000006e2e671opcookie",
  host: EBATT_HOST,
  name: "RA-671 operator super_admin",
};
/** A second session for PB671's user on the ebatt tenant (plan drift 4). */
const PBE671: Fixture = {
  id: PB671.id,
  email: PB671.email,
  role: PB671.role,
  homeTenantId: PB671.homeTenantId,
  sessionTenantId: "ebatt",
  sessionId: "671e0000-0000-4000-8000-000000000001e2e671pecookie",
  host: EBATT_HOST,
  name: "RA-671 PB671 second session on ebatt",
};

const USERS = [PB671, PBV671, PBA671, NM671, SC671, OP671];

const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: PB671, org: KERERU_ORG_ID, role: "admin" },
  { fixture: PBV671, org: KERERU_ORG_ID, role: "viewer" },
  { fixture: PBA671, org: KERERU_ORG_ID, role: "admin" },
  { fixture: SC671, org: SECOND_ORG_ID, role: "admin" },
  { fixture: OP671, org: OPERATOR_ORG_ID, role: "owner" },
];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const CSV_HEADER =
  "system_code,battery_voltage,charger_amps,battery_capacity_amp_hours," +
  "charger_enclosure_height_mm,charger_enclosure_width_mm,charger_enclosure_depth_mm," +
  "charger_enclosure_description,battery_enclosure_height_mm,battery_enclosure_width_mm," +
  "battery_enclosure_depth_mm,battery_enclosure_description,charger_input_supply," +
  "charger_input_mcb_poles_count,charger_input_mcb_poles_rating,vendor_description," +
  "country_of_origin,origin_lat_lng,total_price,currency_type,market_countries," +
  "capacity_rate_hours,end_cell_voltage,capacity_ref_temp_c";

/** One CSV row; the three codes differ only where a leg says so. */
function csvRow(code: string, chargerAmps: number, capacityAh: number): string {
  return (
    `${code},48,${chargerAmps},${capacityAh},2100,800,800,Floor-standing,` +
    '2100,1200,800,Battery cabinet,3,3,32,Kereru Power,New Zealand,"1.342051, 103.942513",' +
    `1000,AUD,NZ;AU,8,1.80,25`
  );
}

const CSV = `${CSV_HEADER}
${csvRow("RA671-A", 100, 200)}
${csvRow("RA671-B", 100, 200)}
${csvRow("RA671-C", 125, 200)}
`;

const CSV_B_250 = `${CSV_HEADER}
${csvRow("RA671-A", 100, 200)}
${csvRow("RA671-B", 100, 250)}
${csvRow("RA671-C", 125, 200)}
`;

/** RA671-A in the form contract's snake_case, exactly as the CSV parses it. */
const RA671_A_ROW = {
  system_code: "RA671-A",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
  market_countries: "NZ;AU",
  capacity_rate_hours: 8,
  end_cell_voltage: 1.8,
  capacity_ref_temp_c: 25,
};

function seed(): void {
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '671', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = [
    ...USERS.map((f) => ({
      id: f.sessionId,
      userId: f.id,
      tenantId: f.sessionTenantId,
      actingOrg: f === SC671 ? SECOND_ORG_ID : null,
    })),
    { id: PBE671.sessionId, userId: PBE671.id, tenantId: "ebatt", actingOrg: null },
  ]
    .map(
      (s) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(s.id)}, ${lit(s.userId)}, ${lit(s.tenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1,
   ${s.actingOrg === null ? "NULL" : lit(s.actingOrg)});`,
    )
    .join("\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");

  runSqlite(cleanupSql());
  runSqlite(`INSERT OR IGNORE INTO organisations (id, slug, kind, name) VALUES
  (${lit(SECOND_ORG_ID)}, 'ra671-second', 'business', 'RA671 Second Publisher');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${lit(SECOND_ORG_ID)}, 'C1', 'active', 'probe:EBATT-671');
${users}
${sessions}
${memberships}`);
}

function cleanupSql(): string {
  const sessionIds = [
    ...USERS.map((f) => f.sessionId),
    PBE671.sessionId,
  ];
  return [
    // EBATT-717: every `dc_systems` writer now keeps its product in step in the same batch, so the
    // review queue's approve/reject writes a `products` row owned by the publisher org. Products
    // reference `organisations(id)` (0097:32), and this cleanup runs as one transaction, so the
    // product rows must go before the dc rows and the org or the whole DELETE rolls back.
    "DELETE FROM products WHERE spec_table = 'dc_systems' AND spec_id IN (SELECT CAST(id AS TEXT) FROM dc_systems WHERE system_code LIKE 'RA671-%');",
    `DELETE FROM products WHERE owner_org_id = ${lit(SECOND_ORG_ID)};`,
    "DELETE FROM dc_systems WHERE system_code LIKE 'RA671-%';",
    `DELETE FROM memberships WHERE org_id = ${lit(SECOND_ORG_ID)} OR user_id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM user_sessions WHERE id IN (${sessionIds.map(lit).join(", ")});`,
    `DELETE FROM users WHERE id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM capability_grants WHERE org_id = ${lit(SECOND_ORG_ID)};`,
    `DELETE FROM organisations WHERE id = ${lit(SECOND_ORG_ID)};`,
  ].join("\n");
}

function cleanup(): void {
  runSqlite(cleanupSql());
}

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);
const tableColumns = (table: string): string[] =>
  runSqlite(`PRAGMA table_info(${table})`).map((r) => String(r.name));

/** Abort with a named failure rather than letting every leg misreport when the
 *  preview is not migrated or not answering. */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const columns = tableColumns("dc_systems");
  for (const required of ["publisher_org_id", "status", "published_at", "superseded_by"]) {
    if (!columns.includes(required)) {
      throw new Error(
        `dc_systems has no ${required} column — apply migrations through 0090 to local D1 first`,
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${REVIEW_PATH}`, {
    method: "GET",
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-671 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${REVIEW_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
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
      req.destroy(new Error(`EBATT-671 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

interface UploadOptions {
  mode?: "preview" | "confirm";
  vintage?: string | null;
  hash?: string;
  contentType?: string;
}

function upload(fixture: Fixture, body: string, options: UploadOptions = {}): Promise<HostResponse> {
  const params = new URLSearchParams();
  params.set("mode", options.mode ?? "preview");
  const vintage = options.vintage === undefined ? VINTAGE : options.vintage;
  if (vintage !== null) params.set("data_vintage", vintage);
  if (options.hash !== undefined) params.set("previewHash", options.hash);
  return call(`${UPLOAD_PATH}?${params.toString()}`, fixture.host, {
    method: "POST",
    contentType: options.contentType ?? "text/csv",
    cookie: fixture.sessionId,
    body,
  });
}

function review(
  fixture: Fixture,
  body?: Record<string, unknown>,
): Promise<HostResponse> {
  return call(REVIEW_PATH, fixture.host, {
    method: body === undefined ? "GET" : "POST",
    cookie: fixture.sessionId,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function approveBody(orgId: string, ids: unknown, queueHash: string): Record<string, unknown> {
  return { orgId, action: "approve", ids, queueHash };
}

function queueEntry(res: HostResponse, orgId: string): Record<string, unknown> | null {
  const publications = resultBody(res).publications;
  if (!Array.isArray(publications)) return null;
  return publications
    .map(asObject)
    .find((entry) => entry?.orgId === orgId) ?? null;
}

function queueIds(entry: Record<string, unknown> | null): number[] {
  return Array.isArray(entry?.ids) ? entry.ids.map(Number) : [];
}

function countsOf(res: HostResponse): Record<string, unknown> | null {
  return asObject(resultBody(res).counts);
}

const raCount = (): number => count("SELECT COUNT(*) AS n FROM dc_systems WHERE system_code LIKE 'RA671-%'");

function raIds(): number[] {
  return runSqlite("SELECT id FROM dc_systems WHERE system_code LIKE 'RA671-%'").map((row) => Number(row.id));
}

function raSnapshot(): string {
  return JSON.stringify(runSqlite(
    "SELECT id, publisher_org_id, system_code, version, status, published_at, superseded_by " +
      "FROM dc_systems WHERE system_code LIKE 'RA671-%' ORDER BY id",
  ));
}

function publisherCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of runSqlite(
    "SELECT publisher_org_id, COUNT(*) AS n FROM dc_systems GROUP BY publisher_org_id ORDER BY publisher_org_id",
  )) {
    out[String(row.publisher_org_id)] = Number(row.n);
  }
  return out;
}

function kereruOutsideSnapshot(): string {
  return JSON.stringify(runSqlite(
    "SELECT id, status, version FROM dc_systems WHERE publisher_org_id = " + lit(KERERU_ORG_ID) +
      " AND (system_code IS NULL OR system_code NOT LIKE 'RA671-%') ORDER BY id",
  ));
}

function recommendationIds(res: HostResponse): number[] {
  const rec = asObject(resultBody(res).recommendation);
  if (rec === null) return [];
  const ids: number[] = [];
  for (const key of ["cheapest", "smallest"]) {
    const system = asObject(asObject(rec[key])?.system);
    if (system !== null) ids.push(Number(system.id));
  }
  const options = Array.isArray(rec.options) ? rec.options : [];
  for (const option of options) {
    const system = asObject(asObject(option)?.system);
    if (system !== null) ids.push(Number(system.id));
  }
  return ids;
}

/** RA-671a — a preview writes nothing and reports the three new rows. */
async function legA(): Promise<string> {
  const res = await upload(PB671, CSV);
  const counts = countsOf(res);
  const result = resultBody(res);
  const hash = typeof result.previewHash === "string" ? result.previewHash : "";
  const stored = raCount();
  check("RA-671a",
    res.status === 200 && res.json?.success === true &&
      counts?.new === 3 && counts?.changed === 0 && counts?.unchanged === 0 && counts?.withdrawn === 0 &&
      result.firstPublication === true && result.written === false &&
      /^[0-9a-f]{64}$/.test(hash) && stored === 0,
    `PB671 preview on Host ${PB671.host}: ${summary(res)}; firstPublication=${clip(result.firstPublication)} ` +
      `previewHash=${clip(hash)} SQL RA671 rows=${stored}`);
  return hash;
}

/** RA-671b — the confirm writes three pending v1 rows, unrecommendable. */
async function legB(previewHash: string): Promise<void> {
  const res = await upload(PB671, CSV, { mode: "confirm", hash: previewHash });
  // Read AFTER the confirm: before it RA-671a has just proven there are 0 RA671
  // rows, so the recommend comparison below would be vacuously true (review F1).
  const raRowIds = raIds();
  const written = resultBody(res).written === true;
  const pending = count(
    "SELECT COUNT(*) AS n FROM dc_systems WHERE system_code LIKE 'RA671-%' " +
      `AND publisher_org_id = ${lit(KERERU_ORG_ID)} AND status = 'pending_review' AND version = 1 ` +
      "AND published_at IS NULL AND review_status = 'unreviewed' AND data_vintage = " + lit(VINTAGE) +
      " AND price_minor = CAST(ROUND(total_price * 100) AS INTEGER)",
  );
  const recommend = await call(RECOMMEND_PATH, OP671.host, {
    method: "POST", contentType: "application/json", cookie: OP671.sessionId, body: RECOMMEND_BODY,
  });
  const recommendedIds = recommendationIds(recommend);
  check("RA-671b",
    res.status === 200 && res.json?.success === true && written &&
      raCount() === 3 && pending === 3 && raRowIds.length === 3 &&
      recommend.status === 200 && recommend.json?.success === true &&
      !recommendedIds.some((id) => raRowIds.includes(id)),
    `PB671 confirm on Host ${PB671.host}: ${summary(res)}; pending v1 rows=${pending}/3; ` +
      `recommend (Host ${EBATT_HOST}) ${recommend.status} pick/option ids=${clip(recommendedIds)} ` +
      `RA671 ids=${clip(raRowIds)}`);
}

/** RA-671c — the review queue refuses non-operators and lists the operator's entry. */
async function legC(): Promise<Record<string, unknown> | null> {
  const raRowIds = raIds();
  const pendingBefore = count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'");
  const publisherGet = await review(PB671);
  const publisherPost = await review(PB671, approveBody(KERERU_ORG_ID, raRowIds, "0".repeat(64)));
  const pbAdminGet = await review(PBA671);
  const pbAdminPost = await review(PBA671, approveBody(KERERU_ORG_ID, raRowIds, "0".repeat(64)));
  const operatorGet = await review(OP671);
  const entry = queueEntry(operatorGet, KERERU_ORG_ID);
  const ids = queueIds(entry);
  const rows = Array.isArray(entry?.rows) ? entry.rows.map(asObject) : [];
  const vendorCarried = rows.length === 3 && rows.every((row) => row?.vendor_description === "Kereru Power");
  const pendingAfter = count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'");
  const hash = typeof entry?.queueHash === "string" ? entry.queueHash : "";

  check("RA-671c",
    publisherGet.status === 403 && errorBody(publisherGet).message === REQUIRE_ADMIN_MESSAGE &&
      publisherPost.status === 403 && errorBody(publisherPost).message === REQUIRE_ADMIN_MESSAGE &&
      pbAdminGet.status === 403 && errorBody(pbAdminGet).message === OPERATOR_ONLY_MESSAGE &&
      pbAdminPost.status === 403 && errorBody(pbAdminPost).message === OPERATOR_ONLY_MESSAGE &&
      pendingBefore === pendingAfter && pendingAfter === 3 &&
      operatorGet.status === 200 && operatorGet.json?.success === true &&
      entry !== null && entry.rowCount === 3 && ids.length === 3 &&
      /^[0-9a-f]{64}$/.test(hash) && vendorCarried,
    `PB671 GET ${publisherGet.status} "${clip(errorBody(publisherGet).message)}"; ` +
      `PB671 POST ${publisherPost.status} "${clip(errorBody(publisherPost).message)}"; ` +
      `PBA671 GET ${pbAdminGet.status} "${clip(errorBody(pbAdminGet).message)}"; ` +
      `PBA671 POST ${pbAdminPost.status} "${clip(errorBody(pbAdminPost).message)}"; ` +
      `pending ${pendingBefore}→${pendingAfter}; OP671 GET ${operatorGet.status} ` +
      `entry rowCount=${clip(entry?.rowCount)} ids=${clip(ids)} hash=${clip(hash)} ` +
      `rows carry vendor_description=${vendorCarried}`);
  return entry;
}

/** RA-671d — A2 hash and id-set refusals, then the approve. */
async function legD(entry: Record<string, unknown> | null): Promise<void> {
  const ids = queueIds(entry);
  const hash = typeof entry?.queueHash === "string" ? entry.queueHash : "";
  const before = raSnapshot();

  const wrongHash = await review(OP671, approveBody(KERERU_ORG_ID, ids, "0".repeat(64)));
  const afterWrongHash = raSnapshot();
  const shortIds = await review(OP671, approveBody(KERERU_ORG_ID, ids.slice(0, 2), hash));
  const afterShortIds = raSnapshot();
  const approved = await review(OP671, approveBody(KERERU_ORG_ID, ids, hash));
  const result = resultBody(approved);
  const published = count(
    "SELECT COUNT(*) AS n FROM dc_systems WHERE system_code LIKE 'RA671-%' " +
      "AND status = 'published' AND version = 1 AND published_at IS NOT NULL",
  );

  check("RA-671d",
    wrongHash.status === 409 && errorBody(wrongHash).type === "validation_error" &&
      afterWrongHash === before &&
      shortIds.status === 409 && errorBody(shortIds).type === "validation_error" &&
      afterShortIds === before &&
      approved.status === 200 && approved.json?.success === true && result.rows === 3 &&
      published === 3,
    `OP671 wrong hash ${wrongHash.status}; two ids ${shortIds.status}; rows unchanged ` +
      `${afterWrongHash === before && afterShortIds === before}; approve ${approved.status} ` +
      `rows=${clip(result.rows)}; SQL published v1=${published}/3`);
}

/** RA-671e — version + supersede on a re-upload of a published row. */
async function legE(staleHash: string): Promise<void> {
  const preview = await upload(PB671, CSV_B_250);
  const counts = countsOf(preview);
  const diff = asObject(resultBody(preview).diff);
  const changed = Array.isArray(diff?.changed) ? diff.changed.map(asObject) : [];
  const firstChanged = changed[0] ?? null;
  const fields = Array.isArray(firstChanged?.fields) ? firstChanged.fields : [];
  const freshHash = typeof resultBody(preview).previewHash === "string" ? String(resultBody(preview).previewHash) : "";

  const beforeConfirm = raSnapshot();
  const stale = await upload(PB671, CSV_B_250, { mode: "confirm", hash: staleHash });
  const afterStale = raSnapshot();
  const confirm = await upload(PB671, CSV_B_250, { mode: "confirm", hash: freshHash });

  const versions = runSqlite(
    "SELECT id, version, status, superseded_by, battery_capacity_amp_hours FROM dc_systems " +
      "WHERE system_code = 'RA671-B' ORDER BY version",
  );
  const v1 = versions[0];
  const v2 = versions[1];
  const unchanged = count(
    "SELECT COUNT(*) AS n FROM dc_systems WHERE system_code IN ('RA671-A', 'RA671-C') " +
      "AND status = 'published' AND version = 1",
  );

  check("RA-671e",
    preview.status === 200 && counts?.new === 0 && counts?.changed === 1 &&
      counts?.unchanged === 2 && counts?.withdrawn === 0 &&
      JSON.stringify(fields) === JSON.stringify(["battery_capacity_amp_hours"]) &&
      resultBody(preview).firstPublication === false &&
      stale.status === 409 && afterStale === beforeConfirm &&
      confirm.status === 200 && resultBody(confirm).written === true &&
      versions.length === 2 &&
      v1.status === "superseded" && Number(v1.superseded_by) === Number(v2.id) &&
      v2.status === "published" && Number(v2.battery_capacity_amp_hours) === 250 &&
      unchanged === 2 && raCount() === 4,
    `PB671 B@250 preview ${preview.status} counts=${clip(counts)} fields=${clip(fields)} ` +
      `firstPublication=${clip(resultBody(preview).firstPublication)}; stale confirm ${stale.status} ` +
      `unchanged=${afterStale === beforeConfirm}; fresh confirm ${confirm.status} ` +
      `written=${clip(resultBody(confirm).written)}; B versions=${clip(versions)}; ` +
      `A/C published v1=${unchanged}/2; RA671 rows=${raCount()}/4`);
}

/** RA-671f — no other publisher moved; unrelated Kereru rows are identical. */
function legF(beforeCounts: Record<string, number>, beforeKereru: string): void {
  const afterCounts = publisherCounts();
  const keys = new Set([...Object.keys(beforeCounts), ...Object.keys(afterCounts)]);
  const moved = [...keys].filter(
    (key) => key !== KERERU_ORG_ID && beforeCounts[key] !== afterCounts[key],
  );
  const kereruSame = beforeKereru === kereruOutsideSnapshot();
  check("RA-671f",
    moved.length === 0 && kereruSame,
    `publisher counts unchanged outside ${KERERU_ORG_ID}=${moved.length === 0} ` +
      `(moved: ${clip(moved)}; org_ebatt ${beforeCounts[OPERATOR_ORG_ID] ?? 0}→${afterCounts[OPERATOR_ORG_ID] ?? 0}); ` +
      `org_kereru rows outside RA671-% identical=${kereruSame}`);
}

/** RA-671g — the refusal surface, with no row change. */
async function legG(): Promise<void> {
  const before = count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'");

  const viewer = await upload(PBV671, CSV);
  const noMember = await upload(NM671, CSV);
  const custodian = await upload(OP671, CSV);
  const wrongSite = await upload(PBE671, CSV);
  const noVintage = await upload(PB671, CSV, { vintage: null });

  const after = count("SELECT COUNT(*) AS n FROM dc_systems WHERE status = 'pending_review'");
  check("RA-671g",
    viewer.status === 403 && noMember.status === 403 &&
      custodian.status === 403 &&
      String(errorBody(custodian).message).includes(CUSTODIAN_MESSAGE_SUBSTRING) &&
      (wrongSite.status === 401 || wrongSite.status === 403) &&
      noVintage.status === 400 && before === after,
    `PBV671 ${viewer.status}; NM671 ${noMember.status}; OP671 on ${EBATT_HOST} ${custodian.status} ` +
      `"${clip(errorBody(custodian).message)}"; PBE671 on ${EBATT_HOST} ${wrongSite.status}; ` +
      `no data_vintage ${noVintage.status}; pending ${before}→${after}`);
}

/** RA-671h — a single-row form preview never withdraws the other codes. */
async function legH(): Promise<void> {
  const res = await upload(
    PB671,
    JSON.stringify({ dataVintage: VINTAGE, row: RA671_A_ROW }),
    { vintage: null, contentType: "application/json" },
  );
  const counts = countsOf(res);
  check("RA-671h",
    res.status === 200 && counts?.new === 0 && counts?.changed === 0 &&
      counts?.unchanged === 1 && counts?.withdrawn === 0,
    `PB671 JSON preview on Host ${PB671.host}: ${summary(res)}; counts=${clip(counts)}`);
}

/** RA-671i — a second C1 org publishes the same SKUs, isolated from Kereru. */
async function legI(): Promise<{ entry: Record<string, unknown> | null }> {
  const kereruBefore = JSON.stringify(runSqlite(
    `SELECT id, status, version FROM dc_systems WHERE publisher_org_id = ${lit(KERERU_ORG_ID)} ` +
      "AND system_code LIKE 'RA671-%' ORDER BY id",
  ));
  const preview = await upload(SC671, CSV);
  const counts = countsOf(preview);
  const hash = typeof resultBody(preview).previewHash === "string" ? String(resultBody(preview).previewHash) : "";
  const confirm = await upload(SC671, CSV, { mode: "confirm", hash });
  const second = runSqlite(
    `SELECT system_code, status FROM dc_systems WHERE publisher_org_id = ${lit(SECOND_ORG_ID)} ORDER BY system_code`,
  );
  const kereruAfter = JSON.stringify(runSqlite(
    `SELECT id, status, version FROM dc_systems WHERE publisher_org_id = ${lit(KERERU_ORG_ID)} ` +
      "AND system_code LIKE 'RA671-%' ORDER BY id",
  ));
  const operatorGet = await review(OP671);
  const entry = queueEntry(operatorGet, SECOND_ORG_ID);

  check("RA-671i",
    preview.status === 200 && counts?.new === 3 && counts?.changed === 0 &&
      counts?.unchanged === 0 && counts?.withdrawn === 0 &&
      resultBody(preview).firstPublication === true &&
      confirm.status === 200 && resultBody(confirm).written === true &&
      second.length === 3 && second.every((row) => row.status === "pending_review") &&
      kereruBefore === kereruAfter && entry !== null && queueIds(entry).length === 3,
    `SC671 preview on Host ${SC671.host} ${preview.status} counts=${clip(counts)} ` +
      `firstPublication=${clip(resultBody(preview).firstPublication)}; confirm ${confirm.status} ` +
      `written=${clip(resultBody(confirm).written)}; org_ra671_second rows=${clip(second)}; ` +
      `Kereru RA671 rows unchanged=${kereruBefore === kereruAfter}; ` +
      `operator queue entry ids=${clip(queueIds(entry))}`);
  return { entry };
}

/** RA-671j — the reject path end to end. */
async function legJ(entry: Record<string, unknown> | null): Promise<void> {
  const ids = queueIds(entry);
  const hash = typeof entry?.queueHash === "string" ? entry.queueHash : "";
  const res = await review(OP671, { orgId: SECOND_ORG_ID, action: "reject", ids, queueHash: hash });
  const rows = runSqlite(
    `SELECT status, published_at FROM dc_systems WHERE publisher_org_id = ${lit(SECOND_ORG_ID)} ORDER BY system_code`,
  );
  check("RA-671j",
    res.status === 200 && res.json?.success === true && resultBody(res).rows === 3 &&
      rows.length === 3 &&
      rows.every((row) => row.status === "withdrawn" && row.published_at === null),
    `OP671 reject on Host ${OP671.host}: ${summary(res)}; SQL rows=${clip(rows)}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(`EBATT-671 seeded ${USERS.length} users + ${USERS.length + 1} sessions and ${MEMBERSHIPS.length} memberships; BASE_URL=${BASE_URL}`);
    const beforeCounts = publisherCounts();
    const beforeKereru = kereruOutsideSnapshot();
    const staleHash = await legA();
    await legB(staleHash);
    const entry = await legC();
    await legD(entry);
    await legE(staleHash);
    legF(beforeCounts, beforeKereru);
    await legG();
    await legH();
    const second = await legI();
    await legJ(second.entry);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-671: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-671: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-671 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
