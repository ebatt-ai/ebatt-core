/**
 * EBATT-677 §8.A Runtime Acceptance — publisher console list, ranking preview
 * and single-code withdraw (Sprints 2–3). Browser-free; runs against a real
 * opennext/workerd preview
 * (`npm run preview`, BASE_URL defaults to http://localhost:8788) whose local
 * D1 is migrated through the latest migration:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-console
 *
 * Fixtures are delete-then-insert through scripts/lib/local-d1-sqlite.ts
 * `runSqlite` (removed in `finally`). Every request names its Host:
 *   PB677   user        home/session kereru, Host kereru.example, org_kereru admin
 *   PBV677  user        home/session kereru, Host kereru.example, org_kereru viewer
 *   OP677   super_admin home/session ebatt,    Host ebatt.ai,          org_ebatt owner
 *
 * `org_ra677_second` (active, business) is seeded with its C1 grant so one of
 * the six RA677-% fixture rows belongs to a different publisher. Fixture rows
 * are cloned from the 48 V row `/recommend` names as cheapest, else its first
 * served option (after OD-37, EBATT-703, a 48 V recommend can have no priced
 * pick), so they pass body B's prefilter by construction; they carry the current
 * vintage, so they stay priced before and after the OD-37 flip. RA677-A is forced
 * cheapest with total_price 1. Leg D clones two more RA677-D rows (one published,
 * one pending) after legs A–C, so the RA-677a code set and the RA-677c oracle do
 * not change.
 *
 * Legs (each prints `PASS  RA-677x` / `FAIL  RA-677x`; exit 1 on any FAIL or
 * any 5xx):
 *   RA-677a  PB677 GET → 200, only org_kereru rows, RA677-A/B/P and RA677-H
 *            v2 listed, no RA677-S/custodian/NULL code and no H v1;
 *            ?systemCode=RA677-H&status=all → exactly v2 published, v1 superseded.
 *   RA-677b  PBV677 GET → 200; no cookie → 401; OP677 on ebatt.ai → 403 naming
 *            POST /api/v1/dc-systems/import; ?status=bogus → 400.
 *   RA-677c  PB677 posts body B to /recommend and ranking-preview → both 200,
 *            recommendation and requirement identical; ownPicks.cheapest true
 *            with RA677-A as the cheapest id; ownRowIds equals the full
 *            Kereru published prefilter set and excludes pending, superseded,
 *            the second org's row and the custodian template; PBV677 200;
 *            OP677 403.
 *   RA-677d  PBV677 withdraw RA677-A → 403 and SQL still published; OP677 →
 *            403 naming the import route; a body orgId → 400; PB677 withdraw
 *            RA677-A → 200 `{ withdrawn: 1 }`, SQL withdrawn, row_version +1
 *            when 0092 exists, the default list no longer lists it and
 *            /recommend names neither A nor its smallest; a repeat → 404;
 *            another org's code → 404 and still published; A4: RA677-D's two
 *            live rows both withdraw while RA677-H's history is unchanged.
 *   RA-677e  OP677 approves pending vendor 990677 → 200; SQL holds exactly one
 *            promotional credits row with `credits_granted` equal to the amount
 *            computed here from `schema/config.json` `$defs.seeding`, today's UTC
 *            date and the live active-publisher count (never hard-coded).
 *   RA-677f  reset 990677 to pending, approve again → 200; still one promotional
 *            row, granted and remaining unchanged (no top-up).
 *   RA-677g  vendor 990678 seeded with a prior 3-credit promotional row →
 *            approve → still one row with `credits_granted` 3.
 *   RA-677h  date half open (CI's date): drive the active-publisher count to
 *            `maxActivePublishers`, approve 990679 → 3; withdraw one fixture row,
 *            approve 990680 → `inWindowStarterGrant`. When the date half is
 *            closed, both approvals expect 3. Fails if the window latches or
 *            ignores the count.
 *
 * What it does not prove: production D1 latency, the 1000-row truncation
 * (proved on real SQLite only), workerd's row_version trigger count (RA-677d
 * asserts the SQL truth), any UI (MT_C1_S3B ships none), a real clock after
 * `endsOn`, the approval welcome email, or the OD-14 count on production D1.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { currentVintage } from "./lib/dc-fresh-fixture";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { CREDIT_COSTS } from "../src/lib/credits/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const LIST_PATH = "/api/v1/publisher/standard-systems";
const PREVIEW_PATH = "/api/v1/publisher/standard-systems/ranking-preview";
const WITHDRAW_PATH = "/api/v1/publisher/standard-systems/withdraw";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const APPROVE_PATH = "/api/v1/admin/manufacturers";

/** OD-14 fixtures (RA-677e–h): four pending vendors, one with a prior grant. */
const VENDOR_IDS = [990677, 990678, 990679, 990680] as const;
const VENDOR_USER_ID = (id: number): string => `mu-677-${id}`;
const VENDOR_ORG_ID = (id: number): string => `org_m_${id}`;
const WINDOW_ORG_PREFIX = "org_ra677_w";

/** Source: src/lib/dc-systems/publisher-route-auth.ts's A3 refusal. Hard-coded
 *  because importing that module pulls `server-only` into tsx. */
const CUSTODIAN_MESSAGE_SUBSTRING = "POST /api/v1/dc-systems/import";

const OPERATOR_ORG_ID = "org_ebatt";
const KERERU_ORG_ID = "org_kereru";
const SECOND_ORG_ID = "org_ra677_second";

/** The active-publisher count, same SQL text as ACTIVE_PUBLISHERS_SQL
 *  (src/lib/credits/seeding-window.ts), with the custodian as a literal. */
const ACTIVE_PUBLISHERS_SQL =
  "SELECT COUNT(DISTINCT d.publisher_org_id) AS count FROM dc_systems d " +
  "JOIN organisations o ON o.id = d.publisher_org_id " +
  `WHERE d.status = 'published' AND o.status = 'active' AND d.publisher_org_id <> '${OPERATOR_ORG_ID}'`;

interface SeedingConfig {
  endsOn: string;
  maxActivePublishers: number;
  inWindowStarterGrant: number;
}

/** Read `$defs.seeding` from schema/config.json with readFileSync, never an
 *  import: `seeding-window.ts` is server-only and must not enter the probe. */
function readSeedingConfig(): SeedingConfig {
  const path = join(process.cwd(), "schema/config.json");
  const config = JSON.parse(readFileSync(path, "utf8")) as {
    $defs?: { seeding?: { properties?: Record<string, { default?: unknown }> } };
  };
  const properties = config.$defs?.seeding?.properties;
  if (!properties) throw new Error(`EBATT-677: ${path} has no $defs.seeding.properties`);
  const value = (key: keyof SeedingConfig): unknown => {
    const entry = properties[key];
    if (!entry || entry.default === undefined) {
      throw new Error(`EBATT-677: ${path} $defs.seeding.properties.${key}.default is missing`);
    }
    return entry.default;
  };
  return {
    endsOn: String(value("endsOn")),
    maxActivePublishers: Number(value("maxActivePublishers")),
    inWindowStarterGrant: Number(value("inWindowStarterGrant")),
  };
}

const SEEDING = readSeedingConfig();

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-677-probe", "x-forwarded-for": "127.0.0.1",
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

const PB677: Fixture = {
  id: "677e0000-0000-4000-8000-000000000001",
  email: "ra677-publisher@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "677e0000-0000-4000-8000-000000000001e2e677pbcookie",
  host: KERERU_HOST,
  name: "RA-677 Kereru publisher (org admin)",
};
const PBV677: Fixture = {
  id: "677e0000-0000-4000-8000-000000000002",
  email: "ra677-viewer@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "677e0000-0000-4000-8000-000000000002e2e677pvcookie",
  host: KERERU_HOST,
  name: "RA-677 Kereru viewer",
};
const OP677: Fixture = {
  id: "677e0000-0000-4000-8000-000000000003",
  email: "ra677-operator@e2e.invalid",
  role: "super_admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "677e0000-0000-4000-8000-000000000003e2e677opcookie",
  host: EBATT_HOST,
  name: "RA-677 operator super_admin",
};

const USERS = [PB677, PBV677, OP677];

const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: PB677, org: KERERU_ORG_ID, role: "admin" },
  { fixture: PBV677, org: KERERU_ORG_ID, role: "viewer" },
  { fixture: OP677, org: OPERATOR_ORG_ID, role: "owner" },
];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

function seed(): void {
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '677', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = USERS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit(f.sessionTenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL);`).join("\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");

  runSqlite(cleanupSql());
  runSqlite(`INSERT OR IGNORE INTO organisations (id, slug, kind, name) VALUES
  (${lit(SECOND_ORG_ID)}, 'ra677-second', 'business', 'RA677 Second Publisher');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${lit(SECOND_ORG_ID)}, 'C1', 'active', 'probe:EBATT-677');
${users}
${sessions}
${memberships}`);

  // RA-677e–h vendors (shape copied from scripts/verify-bf11e-vendor-org.ts). 990678
  // already holds a 3-credit promotional row, so approval must not top it up.
  runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES
${VENDOR_IDS.map((id) => `  (${id}, ${lit(`RA677-Vendor-${id}`)}, 'NZ')`).join(",\n")};
INSERT INTO manufacturer_profiles
  (manufacturer_id, regions_served, chemistries_offered, profile_status)
VALUES
${VENDOR_IDS.map((id) => `  (${id}, '[]', '[]', 'pending')`).join(",\n")};
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, email_verified, account_status, role)
VALUES
${VENDOR_IDS.map((id) => `  (${lit(VENDOR_USER_ID(id))}, ${id}, ${lit(`ra677-v${id}@e2e.invalid`)}, 1, 'pending', 'admin')`).join(",\n")};
INSERT INTO credits
  (user_id, credit_type, credits_granted, credits_used, credits_remaining, expires, expiry_date, tenant_id)
VALUES
  ('990678', 'promotional', 3, 0, 3, FALSE, NULL, 'default');`);
}

function cleanupSql(): string {
  const sessionIds = USERS.map((f) => f.sessionId);
  return [
    "DELETE FROM dc_systems WHERE system_code LIKE 'RA677-%';",
    // A3.1 (EBATT-703): 2420 never inserts a clone, so this removes one left by a
    // `timeout`-killed 2370. A leftover 48 V clone at price 1 would become cheapest
    // and fail RA-677c. The 703100-703199 block is probe-owned.
    "DELETE FROM dc_systems WHERE id BETWEEN 703100 AND 703199;",
    // RA-677h window orgs: their dc rows are gone above, so the FK allows this.
    `DELETE FROM organisations WHERE id LIKE '${WINDOW_ORG_PREFIX}%';`,
    // RA-677e–h vendors, FK-safe: credits → users → profiles → org link → orgs → manufacturers.
    `DELETE FROM credits WHERE user_id IN (${VENDOR_IDS.map((id) => lit(String(id))).join(", ")});`,
    `DELETE FROM manufacturer_users WHERE manufacturer_id IN (${VENDOR_IDS.join(", ")});`,
    `DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (${VENDOR_IDS.join(", ")});`,
    `UPDATE manufacturers SET org_id = NULL WHERE id IN (${VENDOR_IDS.join(", ")});`,
    `DELETE FROM organisations WHERE id IN (${VENDOR_IDS.map((id) => lit(VENDOR_ORG_ID(id))).join(", ")});`,
    `DELETE FROM manufacturers WHERE id IN (${VENDOR_IDS.join(", ")});`,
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
  for (const required of ["publisher_org_id", "system_code", "status", "published_at", "superseded_by"]) {
    if (!columns.includes(required)) {
      throw new Error(
        `dc_systems has no ${required} column — apply migrations through 0090 to local D1 first`,
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${LIST_PATH}`, {
    method: "GET",
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-677 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${LIST_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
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
      req.destroy(new Error(`EBATT-677 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

function listRows(res: HostResponse): Record<string, unknown>[] {
  const rows = resultBody(res).rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(asObject).filter((row): row is Record<string, unknown> => row !== null);
}

function list(fixture: Fixture | null, qs = ""): Promise<HostResponse> {
  return call(`${LIST_PATH}${qs}`, fixture?.host ?? KERERU_HOST, {
    cookie: fixture?.sessionId,
  });
}

function preview(fixture: Fixture, body: string): Promise<HostResponse> {
  return call(PREVIEW_PATH, fixture.host, {
    method: "POST", contentType: "application/json", cookie: fixture.sessionId, body,
  });
}

function recommend(fixture: Fixture, body: string): Promise<HostResponse> {
  return call(RECOMMEND_PATH, fixture.host, {
    method: "POST", contentType: "application/json", cookie: fixture.sessionId, body,
  });
}

/** `body` is raw, so a malformed body can be sent. */
function withdraw(fixture: Fixture, body: string): Promise<HostResponse> {
  return call(WITHDRAW_PATH, fixture.host, {
    method: "POST", contentType: "application/json", cookie: fixture.sessionId, body,
  });
}

/** One row id from SQL, never from an earlier leg's return. */
function codeId(code: string, version: number): number {
  return Number(runSqlite(
    `SELECT id FROM dc_systems WHERE system_code = '${code}' AND version = ${version}`,
  )[0]?.id ?? -1);
}

const statusOf = (id: number): string =>
  String(runSqlite(`SELECT status FROM dc_systems WHERE id = ${id}`)[0]?.status ?? "");

function approveVendor(id: number): Promise<HostResponse> {
  return call(`${APPROVE_PATH}/${id}/approve`, EBATT_HOST, {
    method: "POST", cookie: OP677.sessionId,
  });
}

/** Every promotional credits row for a vendor fixture, straight from SQL. */
function vendorPromotionalRows(id: number): Record<string, unknown>[] {
  return runSqlite(
    `SELECT credits_granted, credits_remaining FROM credits ` +
      `WHERE user_id = ${lit(String(id))} AND credit_type = 'promotional' ORDER BY id`,
  );
}

function activePublisherCount(): number {
  const row = runSqlite(ACTIVE_PUBLISHERS_SQL)[0];
  return Number(row?.count ?? 0);
}

/** The amount the approve route must grant, computed the same way and never hard-coded. */
function expectedGrant(): { dateOpen: boolean; count: number; expected: number } {
  const dateOpen = new Date().toISOString().slice(0, 10) <= SEEDING.endsOn;
  const count = activePublisherCount();
  const expected =
    dateOpen && count < SEEDING.maxActivePublishers
      ? SEEDING.inWindowStarterGrant
      : CREDIT_COSTS.vendor_lead_starter_grant;
  return { dateOpen, count, expected };
}

/** RA-677e — approval inside/outside the live window grants the computed amount. */
async function legE(): Promise<void> {
  const { dateOpen, count, expected } = expectedGrant();
  const res = await approveVendor(990677);
  const rows = vendorPromotionalRows(990677);
  const granted = Number(rows[0]?.credits_granted ?? NaN);
  check("RA-677e",
    res.status === 200 && res.json?.success === true &&
      rows.length === 1 && granted === expected,
    `OP677 approve 990677 → ${summary(res)}; promotional rows ${clip(rows)}; ` +
      `expected ${expected} (dateOpen=${dateOpen}, count=${count}, endsOn=${SEEDING.endsOn})`);
}

/** RA-677f — re-approval after a reset does not grant a second row or more credits. */
async function legF(): Promise<void> {
  runSqlite(`UPDATE manufacturer_profiles SET profile_status = 'pending' WHERE manufacturer_id = 990677;
UPDATE manufacturer_users SET account_status = 'pending' WHERE manufacturer_id = 990677;`);
  const before = vendorPromotionalRows(990677)[0];
  const res = await approveVendor(990677);
  const rows = vendorPromotionalRows(990677);
  const unchanged =
    rows.length === 1 &&
    Number(rows[0]?.credits_granted) === Number(before?.credits_granted) &&
    Number(rows[0]?.credits_remaining) === Number(before?.credits_remaining);
  check("RA-677f",
    res.status === 200 && res.json?.success === true && unchanged,
    `reset + re-approve 990677 → ${summary(res)}; rows ${clip(rows)} (was ${clip(before ?? null)})`);
}

/** RA-677g — a vendor holding a prior 3-credit grant keeps exactly that. */
async function legG(): Promise<void> {
  const res = await approveVendor(990678);
  const rows = vendorPromotionalRows(990678);
  check("RA-677g",
    res.status === 200 && res.json?.success === true &&
      rows.length === 1 && Number(rows[0]?.credits_granted) === 3,
    `OP677 approve 990678 (prior 3) → ${summary(res)}; promotional rows ${clip(rows)}`);
}

/** RA-677h — the count is live: at max the grant is 3, one below it is inWindow. */
async function legH(templateId: number): Promise<void> {
  const dateOpen = new Date().toISOString().slice(0, 10) <= SEEDING.endsOn;
  const fallback = CREDIT_COSTS.vendor_lead_starter_grant;
  if (!dateOpen) {
    const a = await approveVendor(990679);
    const b = await approveVendor(990680);
    const ga = vendorPromotionalRows(990679);
    const gb = vendorPromotionalRows(990680);
    check("RA-677h",
      a.status === 200 && b.status === 200 &&
        ga.length === 1 && gb.length === 1 &&
        Number(ga[0]?.credits_granted) === fallback &&
        Number(gb[0]?.credits_granted) === fallback,
      `date window closed: both approvals expect ${fallback} — 990679 ${a.status} ${clip(ga)}, ` +
        `990680 ${b.status} ${clip(gb)}`);
    return;
  }

  const start = activePublisherCount();
  const max = SEEDING.maxActivePublishers;
  if (start >= max) {
    check("RA-677h", false,
      `local D1 already holds ${start} active publishers (>= ${max}); the probe cannot drive the count`);
    return;
  }
  const needed = max - start;
  for (let i = 1; i <= needed; i++) {
    const suffix = String(i).padStart(2, "0");
    const orgId = `${WINDOW_ORG_PREFIX}${suffix}`;
    runSqlite(`INSERT OR REPLACE INTO organisations (id, slug, kind, name) VALUES
  (${lit(orgId)}, ${lit(`ra677-w${suffix}`)}, 'business', ${lit(`RA677-Window-${suffix}`)});`);
    cloneRow(templateId, {
      publisher_org_id: lit(orgId), system_code: lit(`RA677-W${suffix}`), version: "1",
      status: lit("published"), published_at: '"created_at"', superseded_by: "NULL",
    });
  }
  const atMax = activePublisherCount();
  const first = await approveVendor(990679);
  const firstRows = vendorPromotionalRows(990679);
  const atMaxOk = atMax === max && Number(firstRows[0]?.credits_granted) === fallback;

  runSqlite(`UPDATE dc_systems SET status = 'withdrawn' WHERE system_code = 'RA677-W01';`);
  const belowMax = activePublisherCount();
  const second = await approveVendor(990680);
  const secondRows = vendorPromotionalRows(990680);
  const belowOk =
    belowMax === max - 1 &&
    Number(secondRows[0]?.credits_granted) === SEEDING.inWindowStarterGrant;

  check("RA-677h",
    first.status === 200 && second.status === 200 && atMaxOk && belowOk,
    `count ${start}→${atMax} (max ${max}): approve 990679 ${first.status} ${clip(firstRows)} ` +
      `expects ${fallback}; withdrawn W01 → ${belowMax}: approve 990680 ${second.status} ` +
      `${clip(secondRows)} expects ${SEEDING.inWindowStarterGrant}`);
}

/** RA-677a — the console list and one code's full version history. */
async function legA(): Promise<void> {
  const res = await list(PB677);
  const rows = listRows(res);
  const codes = rows.map((row) => String(row.system_code));
  const allKereru = rows.length > 0 && rows.every((row) => row.publisher_org_id === KERERU_ORG_ID);
  const hasCodes =
    codes.includes("RA677-A") && codes.includes("RA677-B") &&
    codes.includes("RA677-P") && codes.includes("RA677-H");
  const noOther =
    !codes.includes("RA677-S") &&
    rows.every((row) => row.system_code !== null && row.system_code !== undefined) &&
    rows.every((row) => row.publisher_org_id !== OPERATOR_ORG_ID);
  const noSupersededV1 = rows.every(
    (row) => !(row.system_code === "RA677-H" && Number(row.version) === 1),
  );

  const history = await list(PB677, "?systemCode=RA677-H&status=all");
  const historyRows = listRows(history);
  const historyShape = historyRows.map((row) => [Number(row.version), String(row.status)]);
  const historyOk =
    JSON.stringify(historyShape) === JSON.stringify([[2, "published"], [1, "superseded"]]);

  check("RA-677a",
    res.status === 200 && res.json?.success === true && allKereru && hasCodes && noOther &&
      noSupersededV1 && history.status === 200 && historyOk,
    `PB677 GET on Host ${PB677.host}: ${summary(res)}; codes=${clip(codes)}; ` +
      `all org_kereru=${allKereru}; history ${history.status} ${clip(historyShape)}`);
}

/** RA-677b — viewer, anonymous, custodian and bad-query refusals. */
async function legB(): Promise<void> {
  const viewer = await list(PBV677);
  const anonymous = await list(null);
  const custodian = await list(OP677);
  const bogus = await list(PB677, "?status=bogus");
  const custodianMessage = String(errorBody(custodian).message);

  check("RA-677b",
    viewer.status === 200 && viewer.json?.success === true &&
      anonymous.status === 401 &&
      custodian.status === 403 && custodianMessage.includes(CUSTODIAN_MESSAGE_SUBSTRING) &&
      bogus.status === 400,
    `PBV677 ${viewer.status}; anonymous ${anonymous.status}; OP677 on ${EBATT_HOST} ` +
      `${custodian.status} "${clip(custodianMessage)}"; ?status=bogus ${bogus.status}`);
}

interface RowFixture { code: string; org: string; version: number; status: string; cheapest?: boolean }

const ROW_FIXTURES: readonly RowFixture[] = [
  { code: "RA677-A", org: KERERU_ORG_ID, version: 1, status: "published", cheapest: true },
  { code: "RA677-B", org: KERERU_ORG_ID, version: 1, status: "published" },
  { code: "RA677-P", org: KERERU_ORG_ID, version: 1, status: "pending_review" },
  { code: "RA677-H", org: KERERU_ORG_ID, version: 1, status: "superseded" },
  { code: "RA677-H", org: KERERU_ORG_ID, version: 2, status: "published" },
  { code: "RA677-S", org: SECOND_ORG_ID, version: 1, status: "published" },
];

/** Clone the template row once, overriding the named columns. */
function cloneRow(templateId: number, overrides: Record<string, string>): void {
  const cols = tableColumns("dc_systems").filter((column) => column !== "id");
  const columnList = cols.map((column) => `"${column}"`).join(", ");
  const selectList = cols.map((column) => overrides[column] ?? `"${column}"`).join(", ");
  runSqlite(
    `INSERT INTO dc_systems (${columnList}) ` +
      `SELECT ${selectList} FROM dc_systems WHERE id = ${templateId}`,
  );
}

/** Clone the template row once per fixture, overriding the ownership columns. */
function insertFixtureRows(templateId: number): void {
  for (const row of ROW_FIXTURES) {
    cloneRow(templateId, {
      publisher_org_id: lit(row.org),
      system_code: lit(row.code),
      version: String(row.version),
      status: lit(row.status),
      published_at: row.status === "published" ? '"created_at"' : "NULL",
      superseded_by: "NULL",
      // EBATT-703: every fixture clone carries the current vintage, so it stays
      // priced under both the conditional OD-15 and unconditional OD-37 rules.
      data_vintage: lit(currentVintage()),
      ...(row.cheapest === true ? { total_price: "1", price_minor: "100" } : {}),
    });
  }

  const hV2 = runSqlite(
    "SELECT id FROM dc_systems WHERE system_code = 'RA677-H' AND version = 2",
  )[0];
  const hV2Id = Number(hV2?.id ?? -1);
  if (!Number.isFinite(hV2Id) || hV2Id < 0) {
    throw new Error("RA677-H v2 was not inserted — probe fixtures are broken");
  }
  runSqlite(`UPDATE dc_systems SET superseded_by = ${hV2Id} WHERE system_code = 'RA677-H' AND version = 1;`);
}

/** The fixture template is the cheapest pick, else the first served option: after
 *  OD-37 (EBATT-703) a 48 V recommend has no priced row, and `options[0]` is still a
 *  feasible 48 V custodian row. RA-677a lists the RA677-% rows and must see them. */
async function prepareFixtures(): Promise<number> {
  const rec = await recommend(PB677, RECOMMEND_BODY);
  const recResult = resultBody(rec);
  const recommendation = asObject(recResult.recommendation);
  const options = Array.isArray(recommendation?.options) ? recommendation.options : [];
  const templateEntry = asObject(recommendation?.cheapest) ?? asObject(options[0]);
  const template = asObject(templateEntry?.system);
  const templateId = Number(template?.id ?? -1);
  if (rec.status !== 200 || !Number.isFinite(templateId) || templateId < 0) {
    throw new Error(
      `RA-677c fixture template: PB677 /recommend on Host ${PB677.host} — ${summary(rec)} ` +
        "— no cheapest pick and no served option; local D1 has no 48 V candidate — " +
        "migrate and seed local D1 through 0064/0090",
    );
  }
  insertFixtureRows(templateId);
  return templateId;
}

/** RA-677c — preview parity with /recommend, own ids and own picks. */
async function legC(templateId: number): Promise<void> {
  const recAfter = await recommend(PB677, RECOMMEND_BODY);
  const prev = await preview(PB677, RECOMMEND_BODY);
  const recResultAfter = resultBody(recAfter);
  const prevResult = resultBody(prev);
  const recRecommendation = recResultAfter.recommendation;
  const prevRecommendation = prevResult.recommendation;
  const requirement = asObject(recResultAfter.requirement) ?? {};
  const amps = Number(requirement.optimumChargerContinuousRatingA);
  const capacity = Number(requirement.optimumBatteryCapacityAh);
  const ownPicks = asObject(prevResult.ownPicks) ?? {};
  const ownRowIds = Array.isArray(prevResult.ownRowIds)
    ? prevResult.ownRowIds.map(Number).sort((a, b) => a - b)
    : [];

  const prevCheapest = asObject(asObject(prevRecommendation)?.cheapest);
  const prevCheapestSystem = asObject(prevCheapest?.system);
  const cheapestId = Number(prevCheapestSystem?.id ?? -1);
  const codeIds = (code: string, version: number): number =>
    Number(runSqlite(
      `SELECT id FROM dc_systems WHERE system_code = '${code}' AND version = ${version}`,
    )[0]?.id ?? -1);
  // From SQL, never from legA's return: a failing RA-677a must not cascade into RA-677c.
  const ra677AId = codeIds("RA677-A", 1);
  const sqlRows = Number.isFinite(amps) && Number.isFinite(capacity)
    ? runSqlite(
        "SELECT d.id FROM dc_systems d JOIN organisations o ON o.id = d.publisher_org_id " +
          `WHERE d.publisher_org_id = ${lit(KERERU_ORG_ID)} AND d.status = 'published' ` +
          "AND o.status = 'active' AND d.battery_voltage = 48 " +
          `AND d.charger_amps >= ${amps} AND d.battery_capacity_amp_hours >= ${capacity} ` +
          "ORDER BY d.id",
      ).map((row) => Number(row.id))
    : [];

  const idA = ra677AId;
  const idB = codeIds("RA677-B", 1);
  const idHV1 = codeIds("RA677-H", 1);
  const idHV2 = codeIds("RA677-H", 2);
  const idP = codeIds("RA677-P", 1);
  const idS = codeIds("RA677-S", 1);

  const oracleOk =
    JSON.stringify(ownRowIds) === JSON.stringify(sqlRows) &&
    [idA, idB, idHV2].every((id) => ownRowIds.includes(id)) &&
    [idP, idHV1, idS, templateId].every((id) => !ownRowIds.includes(id));

  const viewer = await preview(PBV677, RECOMMEND_BODY);
  const custodian = await preview(OP677, RECOMMEND_BODY);

  check("RA-677c",
    recAfter.status === 200 && recAfter.json?.success === true &&
      prev.status === 200 && prev.json?.success === true &&
      JSON.stringify(recRecommendation) === JSON.stringify(prevRecommendation) &&
      JSON.stringify(recResultAfter.requirement) === JSON.stringify(prevResult.requirement) &&
      ownPicks.cheapest === true && cheapestId === ra677AId &&
      oracleOk &&
      viewer.status === 200 && custodian.status === 403,
    `PB677 /recommend ${recAfter.status}, preview ${prev.status}; recommendation identical=` +
      `${JSON.stringify(recRecommendation) === JSON.stringify(prevRecommendation)}; ` +
      `ownPicks=${clip(ownPicks)} cheapestId=${cheapestId} RA677-A=${ra677AId}; ` +
      `ownRowIds=${clip(ownRowIds)} SQL=${clip(sqlRows)}; viewer ${viewer.status}; custodian ${custodian.status}`);
}

/** RA-677d — withdraw one code: refusals, the guarded write, its SQL effect,
 *  the list/recommend consequence and A4's two-live-rows case. */
async function legD(templateId: number): Promise<void> {
  const idA = codeId("RA677-A", 1);
  const idS = codeId("RA677-S", 1);
  const hasRowVersion = tableColumns("dc_systems").includes("row_version");
  const rowVersion = (id: number): number | null =>
    hasRowVersion
      ? Number(runSqlite(`SELECT row_version FROM dc_systems WHERE id = ${id}`)[0]?.row_version)
      : null;

  const viewerDenied = await withdraw(PBV677, JSON.stringify({ systemCode: "RA677-A" }));
  const statusAfterViewer = statusOf(idA);

  const custodian = await withdraw(OP677, JSON.stringify({ systemCode: "RA677-A" }));
  const custodianMessage = String(errorBody(custodian).message);

  const crossOrg = await withdraw(
    PB677, JSON.stringify({ systemCode: "RA677-A", orgId: SECOND_ORG_ID }),
  );

  const beforeVersion = rowVersion(idA);
  const ok = await withdraw(PB677, JSON.stringify({ systemCode: "RA677-A" }));
  const okResult = resultBody(ok);
  const statusAfter = statusOf(idA);
  const afterVersion = rowVersion(idA);
  const rowVersionOk = !hasRowVersion || (beforeVersion !== null && afterVersion === beforeVersion + 1);

  const listAfter = await list(PB677);
  const codesAfter = listRows(listAfter).map((row) => String(row.system_code));

  const recAfter = await recommend(PB677, RECOMMEND_BODY);
  const recommendation = asObject(resultBody(recAfter).recommendation) ?? {};
  const cheapestId = Number(asObject(asObject(recommendation.cheapest)?.system)?.id ?? -1);
  const smallestId = Number(asObject(asObject(recommendation.smallest)?.system)?.id ?? -1);
  const notNamed = cheapestId !== idA && smallestId !== idA;

  const repeat = await withdraw(PB677, JSON.stringify({ systemCode: "RA677-A" }));
  const otherOrg = await withdraw(PB677, JSON.stringify({ systemCode: "RA677-S" }));
  const statusS = statusOf(idS);

  // A4: a partial upload leaves two live rows of one code; both withdraw.
  cloneRow(templateId, {
    publisher_org_id: lit(KERERU_ORG_ID), system_code: lit("RA677-D"), version: "1",
    status: lit("published"), published_at: '"created_at"', superseded_by: "NULL",
  });
  cloneRow(templateId, {
    publisher_org_id: lit(KERERU_ORG_ID), system_code: lit("RA677-D"), version: "2",
    status: lit("pending_review"), published_at: "NULL", superseded_by: "NULL",
  });
  const dV1 = codeId("RA677-D", 1);
  const dV2 = codeId("RA677-D", 2);
  const a4 = await withdraw(PB677, JSON.stringify({ systemCode: "RA677-D" }));
  const a4Result = resultBody(a4);
  const dStatuses = [statusOf(dV1), statusOf(dV2)];
  const hStatuses = [statusOf(codeId("RA677-H", 1)), statusOf(codeId("RA677-H", 2))];
  const a4Ok =
    a4.status === 200 && Number(a4Result.withdrawn) === 2 &&
    dStatuses.every((status) => status === "withdrawn") &&
    hStatuses[0] === "superseded" && hStatuses[1] === "published";

  const responses = [viewerDenied, custodian, crossOrg, ok, listAfter, recAfter, repeat, otherOrg, a4];
  const no5xx = responses.every((response) => response.status < 500);
  const sqlStatuses = `A=${statusAfter} S=${statusS} D=[${dStatuses.join(",")}] H=[${hStatuses.join(",")}]`;

  check("RA-677d",
    viewerDenied.status === 403 && statusAfterViewer === "published" &&
      custodian.status === 403 && custodianMessage.includes(CUSTODIAN_MESSAGE_SUBSTRING) &&
      crossOrg.status === 400 &&
      ok.status === 200 && ok.json?.success === true &&
      Number(okResult.withdrawn) === 1 && Number(okResult.id) === idA &&
      Number(okResult.version) === 1 &&
      statusAfter === "withdrawn" && rowVersionOk &&
      !codesAfter.includes("RA677-A") &&
      recAfter.status === 200 && notNamed &&
      repeat.status === 404 &&
      otherOrg.status === 404 && statusS === "published" &&
      a4Ok && no5xx,
    `PBV677 ${viewerDenied.status}; OP677 ${custodian.status} "${clip(custodianMessage)}"; ` +
      `cross-org body ${crossOrg.status}; PB677 ${ok.status} ${clip(okResult)}; ` +
      `list has A=${codesAfter.includes("RA677-A")}; /recommend ${recAfter.status} ` +
      `cheapest=${cheapestId} smallest=${smallestId}; repeat ${repeat.status}; ` +
      `other org ${otherOrg.status}; A4 ${a4.status} ${clip(a4Result)}; ` +
      `row_version ${hasRowVersion ? `${beforeVersion}->${afterVersion}` : "absent"}; ` +
      `SQL ${sqlStatuses}; no 5xx=${no5xx}`);

  // RA677-D is leg D's own fixture: leave the probe's cleanup to remove it.
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(`EBATT-677 seeded ${USERS.length} users + ${USERS.length} sessions and ${MEMBERSHIPS.length} memberships; BASE_URL=${BASE_URL}`);
    const templateId = await prepareFixtures();
    await legA();
    await legB();
    await legC(templateId);
    await legD(templateId);
    await legE();
    await legF();
    await legG();
    await legH(templateId);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-677: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-677: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-677 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
