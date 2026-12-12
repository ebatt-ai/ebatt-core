/**
 * EBATT-676 §8.A Runtime Acceptance — the review queue's row fingerprint on a real
 * opennext/workerd preview (BASE_URL defaults to http://localhost:8788). Browser-free; the
 * local D1 must be migrated through 0092:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-c1-review-fingerprint
 *
 * Fixtures are delete-then-insert through scripts/lib/local-d1-sqlite.ts `runSqlite` (removed
 * in `finally`). Every request names its Host:
 *   PUB676  admin       home/session ebatt, Host ebatt.ai, acting org_ra676_pub, C1 grant
 *   OP676   super_admin home/session ebatt, Host ebatt.ai, org_ebatt owner
 *
 * Legs (each prints `PASS  RA-676x` / `FAIL  RA-676x`; exit 1 on any FAIL):
 *   RA-676a  PUB676 previews then confirms a 2-row CSV → 200, written. OP676 GET review queue
 *            → 200; org_ra676_pub entry rowCount 2 and every row_version is the number 1.
 *            SQL: both rows pending_review at row_version 1.
 *   RA-676b  PUB676 re-previews and confirms with RA676-B at 250 Ah → 200. SQL: same two ids,
 *            both still pending_review v1; B row_version 2 (capacity 250), A row_version 1.
 *   RA-676c  OP676 approves RA-676a's ids and queueHash → 409 validation_error with the exact
 *            stale message. SQL: both pending, published_at NULL, versions (1, 2).
 *   RA-676d  OP676 re-lists (B row_version 2, new hash) and approves → 200, rows 2. SQL: both
 *            published with published_at set, versions (2, 3).
 *
 * Stated limit: a probe cannot interpose a write inside the server's re-read → db.batch
 * window, so RA-676c is refused by the queue hash (which now covers row_version). The in-batch
 * window is proven by R7–R11 on real SQLite; this leg proves the column, the trigger on
 * workerd's D1, the listing field and the stale path end to end.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const HOST = "ebatt.ai";
const UPLOAD_PATH = "/api/v1/publisher/standard-systems/upload";
const REVIEW_PATH = "/api/v1/admin/dc-systems/review-queue";

const OPERATOR_ORG_ID = "org_ebatt";
const PUBLISHER_ORG_ID = "org_ra676_pub";
const VINTAGE = "2026";
const STALE_MESSAGE = "The pending rows changed since you listed them — list again; nothing changed";

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-676-probe",
  "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

interface Fixture {
  id: string;
  email: string;
  role: "user" | "admin" | "super_admin";
  homeTenantId: string;
  sessionTenantId: string;
  sessionId: string;
  host: string;
  actingOrg: string | null;
  name: string;
}

const PUB676: Fixture = {
  id: "676e0000-0000-4000-8000-000000000001",
  email: "ra676-publisher@e2e.invalid",
  role: "admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "676e0000-0000-4000-8000-000000000001e2e676pbcookie",
  host: HOST,
  actingOrg: PUBLISHER_ORG_ID,
  name: "RA-676 publisher admin on org_ra676_pub",
};
const OP676: Fixture = {
  id: "676e0000-0000-4000-8000-000000000002",
  email: "ra676-operator@e2e.invalid",
  role: "super_admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "676e0000-0000-4000-8000-000000000002e2e676opcookie",
  host: HOST,
  actingOrg: null,
  name: "RA-676 operator super_admin",
};

const USERS = [PUB676, OP676];

const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: PUB676, org: PUBLISHER_ORG_ID, role: "admin" },
  { fixture: OP676, org: OPERATOR_ORG_ID, role: "owner" },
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

function csvRow(code: string, capacityAh: number): string {
  return (
    `${code},48,100,${capacityAh},2100,800,800,Floor-standing,` +
    '2100,1200,800,Battery cabinet,3,3,32,Kereru Power,New Zealand,"1.342051, 103.942513",' +
    `1000,AUD,NZ;AU,8,1.80,25`
  );
}

const CSV = `${CSV_HEADER}
${csvRow("RA676-A", 200)}
${csvRow("RA676-B", 200)}
`;

const CSV_B_250 = `${CSV_HEADER}
${csvRow("RA676-A", 200)}
${csvRow("RA676-B", 250)}
`;

function seed(): void {
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '676', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = USERS.map(
    (f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit(f.sessionTenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1,
   ${f.actingOrg === null ? "NULL" : lit(f.actingOrg)});`,
  ).join("\n");
  const memberships = MEMBERSHIPS.map(
    (m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`,
  ).join("\n");

  runSqlite(cleanupSql());
  runSqlite(`INSERT OR IGNORE INTO organisations (id, slug, kind, name) VALUES
  (${lit(PUBLISHER_ORG_ID)}, 'ra676-pub', 'business', 'RA676 Publisher');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${lit(PUBLISHER_ORG_ID)}, 'C1', 'active', 'probe:EBATT-676');
${users}
${sessions}
${memberships}`);
}

function cleanupSql(): string {
  return [
    "DELETE FROM dc_systems WHERE system_code LIKE 'RA676-%';",
    `DELETE FROM memberships WHERE org_id = ${lit(PUBLISHER_ORG_ID)} OR user_id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM user_sessions WHERE id IN (${USERS.map((f) => lit(f.sessionId)).join(", ")});`,
    `DELETE FROM users WHERE id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM capability_grants WHERE org_id = ${lit(PUBLISHER_ORG_ID)};`,
    `DELETE FROM organisations WHERE id = ${lit(PUBLISHER_ORG_ID)};`,
  ].join("\n");
}

function cleanup(): void {
  runSqlite(cleanupSql());
}

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);
const tableColumns = (table: string): string[] =>
  runSqlite(`PRAGMA table_info(${table})`).map((r) => String(r.name));

/** Abort with a named failure or a clear preflight message when the preview is not usable. */
async function preflight(): Promise<void> {
  const columns = tableColumns("dc_systems");
  if (!columns.includes("row_version")) {
    console.error("FAIL RA-676 preflight: migration 0092 not applied");
    process.exit(1);
  }
  const res = await probeFetch(`${BASE_URL}${REVIEW_PATH}`, { method: "GET" }, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-676 preview reachability (hostless)",
  });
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
      req.destroy(new Error(`EBATT-676 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  // JSON.stringify(undefined) is undefined, so a missing field (a failed leg) must not throw
  // here and hide the real status/body it was called to report.
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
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

interface UploadOptions { mode?: "preview" | "confirm"; hash?: string }

function upload(fixture: Fixture, body: string, options: UploadOptions = {}): Promise<HostResponse> {
  const params = new URLSearchParams();
  params.set("mode", options.mode ?? "preview");
  params.set("data_vintage", VINTAGE);
  if (options.hash !== undefined) params.set("previewHash", options.hash);
  return call(`${UPLOAD_PATH}?${params.toString()}`, fixture.host, {
    method: "POST",
    contentType: "text/csv",
    cookie: fixture.sessionId,
    body,
  });
}

function review(fixture: Fixture, body?: Record<string, unknown>): Promise<HostResponse> {
  return call(REVIEW_PATH, fixture.host, {
    method: body === undefined ? "GET" : "POST",
    cookie: fixture.sessionId,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function approveBody(ids: unknown, queueHash: string): Record<string, unknown> {
  return { orgId: PUBLISHER_ORG_ID, action: "approve", ids, queueHash };
}

function queueEntry(res: HostResponse, orgId: string): Record<string, unknown> | null {
  const publications = resultBody(res).publications;
  if (!Array.isArray(publications)) return null;
  return publications.map(asObject).find((entry) => entry?.orgId === orgId) ?? null;
}

function queueIds(entry: Record<string, unknown> | null): number[] {
  return Array.isArray(entry?.ids) ? entry.ids.map(Number) : [];
}

function queueRows(entry: Record<string, unknown> | null): Record<string, unknown>[] {
  return Array.isArray(entry?.rows) ? entry.rows.map(asObject).filter((row): row is Record<string, unknown> => row !== null) : [];
}

function previewHashOf(res: HostResponse): string {
  const hash = resultBody(res).previewHash;
  return typeof hash === "string" ? hash : "";
}

function storedRows(): Record<string, unknown>[] {
  return runSqlite(
    "SELECT id, system_code, status, version, published_at, battery_capacity_amp_hours, row_version " +
      "FROM dc_systems WHERE system_code LIKE 'RA676-%' ORDER BY system_code",
  );
}

function storedRow(code: string): Record<string, unknown> | undefined {
  return storedRows().find((row) => row.system_code === code);
}

/** RA-676a — preview + confirm write two pending v1 rows, and the queue lists row_version 1. */
async function legA(): Promise<{ ids: number[]; hash: string }> {
  const preview = await upload(PUB676, CSV);
  const confirm = await upload(PUB676, CSV, { mode: "confirm", hash: previewHashOf(preview) });
  const operatorGet = await review(OP676);
  const entry = queueEntry(operatorGet, PUBLISHER_ORG_ID);
  const listed = queueRows(entry);
  const ids = queueIds(entry);
  const hash = typeof entry?.queueHash === "string" ? entry.queueHash : "";
  const written = resultBody(confirm).written === true;
  const pending = count(
    "SELECT COUNT(*) AS n FROM dc_systems WHERE system_code LIKE 'RA676-%' " +
      `AND publisher_org_id = ${lit(PUBLISHER_ORG_ID)} AND status = 'pending_review' ` +
      "AND version = 1 AND published_at IS NULL AND row_version = 1",
  );

  check("RA-676a",
    preview.status === 200 && confirm.status === 200 && confirm.json?.success === true && written &&
      operatorGet.status === 200 && operatorGet.json?.success === true &&
      entry !== null && entry.rowCount === 2 && ids.length === 2 &&
      listed.length === 2 &&
      listed.every((row) => typeof row.row_version === "number" && row.row_version === 1) &&
      pending === 2,
    `PUB676 preview ${preview.status} confirm ${confirm.status} written=${clip(written)}; ` +
      `OP676 GET ${operatorGet.status} rowCount=${clip(entry?.rowCount)} ids=${clip(ids)} ` +
      `row_versions=${clip(listed.map((row) => row.row_version))} hash=${clip(hash)}; ` +
      `SQL pending v1 version1=${pending}/2`);
  return { ids, hash };
}

/** RA-676b — a pending rewrite in place bumps only the rewritten row's fingerprint. */
async function legB(ids: number[]): Promise<void> {
  const preview = await upload(PUB676, CSV_B_250);
  const confirm = await upload(PUB676, CSV_B_250, { mode: "confirm", hash: previewHashOf(preview) });
  const stored = storedRows();
  const a = storedRow("RA676-A");
  const b = storedRow("RA676-B");

  check("RA-676b",
    preview.status === 200 && confirm.status === 200 && resultBody(confirm).written === true &&
      stored.length === 2 &&
      stored.every((row) => ids.includes(Number(row.id))) &&
      stored.every((row) => row.status === "pending_review" && Number(row.version) === 1) &&
      a?.row_version === 1 &&
      b?.row_version === 2 && Number(b?.battery_capacity_amp_hours) === 250,
    `PUB676 B@250 preview ${preview.status} confirm ${confirm.status} ` +
      `written=${clip(resultBody(confirm).written)}; SQL=${clip(stored)}; ids before=${clip(ids)}`);
}

/** RA-676c — the pre-rewrite listing (ids + hash) is refused; nothing changes. */
async function legC(ids: number[], hash: string): Promise<void> {
  const res = await review(OP676, approveBody(ids, hash));
  const error = errorBody(res);
  const stored = storedRows();

  check("RA-676c",
    res.status === 409 && error.type === "validation_error" && error.message === STALE_MESSAGE &&
      stored.length === 2 &&
      stored.every((row) => row.status === "pending_review" && row.published_at === null) &&
      storedRow("RA676-A")?.row_version === 1 &&
      storedRow("RA676-B")?.row_version === 2,
    `OP676 stale approve: ${summary(res)}; SQL=${clip(stored)}`);
}

/** RA-676d — a fresh listing approves; the trigger bumps both rows on publish. */
async function legD(staleHash: string): Promise<void> {
  const operatorGet = await review(OP676);
  const entry = queueEntry(operatorGet, PUBLISHER_ORG_ID);
  const listed = queueRows(entry);
  const ids = queueIds(entry);
  const hash = typeof entry?.queueHash === "string" ? entry.queueHash : "";
  const listedB = listed.find((row) => row.system_code === "RA676-B");

  const res = await review(OP676, approveBody(ids, hash));
  const stored = storedRows();

  check("RA-676d",
    operatorGet.status === 200 && entry !== null && listedB?.row_version === 2 &&
      hash.length > 0 && hash !== staleHash &&
      res.status === 200 && res.json?.success === true && resultBody(res).rows === 2 &&
      stored.length === 2 &&
      stored.every((row) => row.status === "published" && row.published_at !== null) &&
      storedRow("RA676-A")?.row_version === 2 &&
      storedRow("RA676-B")?.row_version === 3,
    `OP676 re-list ${operatorGet.status} B row_version=${clip(listedB?.row_version)} ` +
      `hash changed=${hash !== staleHash}; approve ${res.status} rows=${clip(resultBody(res).rows)}; ` +
      `SQL=${clip(stored)}`);
}

async function main(): Promise<void> {
  await preflight();
  cleanup();
  seed();
  try {
    console.log(`EBATT-676 seeded ${USERS.length} users + ${USERS.length} sessions; BASE_URL=${BASE_URL}`);
    const first = await legA();
    await legB(first.ids);
    await legC(first.ids, first.hash);
    await legD(first.hash);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-676: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-676: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-676 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
