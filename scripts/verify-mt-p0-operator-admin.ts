/**
 * EBATT-647 §8.A Runtime Acceptance — operator-only platform administration
 * (MT-P0-S2; R1, R2). Browser-free; runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated (`npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`) and then seeded from `scripts/fixtures/test-tenant.sql`
 * (which supplies the `kereru` tenant row):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p0-operator-admin
 *
 * Seeds its own three users + sessions through scripts/lib/local-d1-sqlite.ts
 * `runSqlite` (delete-then-insert, so reruns are idempotent; deleted in
 * `finally`). Each session's tenant equals the request Host's tenant because
 * getCurrentUser filters the session by the Host tenant (auth-middleware.ts:145):
 *   PB_ADMIN  home kereru, role admin,     session kereru, Host kereru.example
 *   EB_SUPER  home ebatt,    role super_admin, session ebatt,    Host ebatt.ai
 *   EB_XSITE  home ebatt,    role admin,      session kereru,  Host kereru.example
 *
 * EB_SUPER and EB_XSITE also seed their 0086-backfill `org_ebatt` memberships
 * (`owner`/`admin`); PB_ADMIN gets none.
 *
 * Legs (each prints `PASS  RA-647x` / `FAIL  RA-647x`; exit 1 on any FAIL):
 *   RA-647a  GET  /api/v1/admin/quotes, PB_ADMIN → 403 operator-only message.
 *   RA-647b  GET  /api/v1/admin/users, PB_ADMIN → 200 (tenant-scoped control:
 *            the session is live, so RA-647a is not passing on a dead session).
 *   RA-647c  POST /api/v1/dc-systems/import?mode=replace, PB_ADMIN → 403, and
 *            dc_systems is unchanged (invalid CSV would 400, never wipe).
 *   RA-647d  GET  /api/v1/admin/quotes, EB_SUPER → 200 with pagination + quotes.
 *   RA-647e  GET  /api/v1/admin/quotes, EB_XSITE → 200 (home tenant, not site).
 *   RA-647f  POST /api/v1/dc-systems/import (no mode), EB_SUPER → 400 mentioning
 *            mode=replace (the operator cleared the guard, nothing was written).
 *   RA-647g  GET  /api/v1/admin/review-queue, PB_ADMIN → 403 operator-only message.
 *   RA-647h  GET /api/v1/admin/manufacturers, PB_ADMIN → 403 operator-only message.
 *   RA-647i  GET /api/v1/admin/manufacturers, EB_SUPER → 200.
 *
 * What it does not prove: the API-key path to these routes (unit-tested in
 * src/__tests__/authorization.test.ts and auth-middleware tests).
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
const QUOTES_PATH = "/api/v1/admin/quotes";
const USERS_PATH = "/api/v1/admin/users";
const REVIEW_QUEUE_PATH = "/api/v1/admin/review-queue";
const DC_IMPORT_PATH = "/api/v1/dc-systems/import";
const MANUFACTURERS_PATH = "/api/v1/admin/manufacturers";

/** Source: src/lib/api/authorization.ts OPERATOR_ONLY_ERROR. Hard-coded because
 *  importing that module pulls auth-middleware → `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-647-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

interface Fixture {
  id: string;
  email: string;
  role: "admin" | "super_admin";
  /** users.tenant_id — what requirePlatformRole reads. */
  homeTenantId: string;
  /** user_sessions.tenant_id — must equal the request Host's tenant. */
  sessionTenantId: string;
  sessionId: string;
  host: string;
  name: string;
}

const PB_ADMIN: Fixture = {
  id: "647e0000-0000-4000-8000-000000000001",
  email: "ra647-pb-admin@e2e.invalid",
  role: "admin",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "647e0000-0000-4000-8000-000000000001e2e647pbadmincookie",
  host: KERERU_HOST,
  name: "RA-647 PB admin",
};
const EB_SUPER: Fixture = {
  id: "647e0000-0000-4000-8000-000000000002",
  email: "ra647-eb-super@e2e.invalid",
  role: "super_admin",
  homeTenantId: "ebatt",
  sessionTenantId: "ebatt",
  sessionId: "647e0000-0000-4000-8000-000000000002e2e647ebsupercookie",
  host: EBATT_HOST,
  name: "RA-647 eBatt super_admin",
};
const EB_XSITE: Fixture = {
  id: "647e0000-0000-4000-8000-000000000003",
  email: "ra647-eb-xsite@e2e.invalid",
  role: "admin",
  homeTenantId: "ebatt",
  sessionTenantId: "kereru",
  sessionId: "647e0000-0000-4000-8000-000000000003e2e647ebxsitecookie",
  host: KERERU_HOST,
  name: "RA-647 eBatt admin on Kereru site",
};
const FIXTURES = [PB_ADMIN, EB_SUPER, EB_XSITE];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/**
 * The 0086-backfill memberships these fixtures stand in for (spec §2, one rule for five
 * scripts). PB_ADMIN is absent on purpose: a kereru-home admin gets none.
 */
const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: EB_SUPER, org: "org_ebatt", role: "owner" },
  { fixture: EB_XSITE, org: "org_ebatt", role: "admin" },
];

function seed(): void {
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '647', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit(f.sessionTenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");
  runSqlite(`${MEMBERSHIPS.map((m) => `DELETE FROM memberships WHERE user_id = ${lit(m.fixture.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}
${users}
${sessions}
${memberships}`);
}

function cleanup(): void {
  runSqlite(`${MEMBERSHIPS.map((m) => `DELETE FROM memberships WHERE user_id = ${lit(m.fixture.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}`);
}

const dcCount = (): number =>
  Number(runSqlite("SELECT COUNT(*) AS n FROM dc_systems")[0]?.n ?? -1);

/**
 * Abort with a named failure rather than letting every leg misreport when the
 * preview is not migrated or not answering. The reachability check is hostless
 * (Node sends localhost → the default `ebatt` tenant), so an unauthenticated
 * admin read must be 401.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const res = await probeFetch(`${BASE_URL}${QUOTES_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-647 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${QUOTES_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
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
      req.destroy(new Error(`EBATT-647 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

const errorBody = (r: HostResponse): Record<string, unknown> => (r.json?.error ?? {}) as Record<string, unknown>;
const resultBody = (r: HostResponse): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;

/** 403 with the operator-only envelope. */
function refused(r: HostResponse): boolean {
  const err = errorBody(r);
  return r.status === 403 && r.json?.success === false &&
    err.type === "authorization_error" && err.message === OPERATOR_ONLY_MESSAGE;
}

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

async function refusals(): Promise<void> {
  const a = await call(QUOTES_PATH, PB_ADMIN.host, { cookie: PB_ADMIN.sessionId });
  check("RA-647a", refused(a), `PB_ADMIN quotes: ${summary(a)}`);

  const b = await call(USERS_PATH, PB_ADMIN.host, { cookie: PB_ADMIN.sessionId });
  check("RA-647b",
    b.status === 200 && b.json?.success === true,
    `PB_ADMIN tenant-scoped users: ${summary(b)}` +
      (b.status === 200 ? "" : "; RA-647a/c/g/h are not evidence without a live session"));

  const before = dcCount();
  const c = await call(`${DC_IMPORT_PATH}?mode=replace`, PB_ADMIN.host, {
    method: "POST", body: "probe_not_a_header\n1\n", contentType: "text/csv",
    cookie: PB_ADMIN.sessionId,
  });
  const after = dcCount();
  check("RA-647c",
    refused(c) && before === after && before >= 0,
    `PB_ADMIN dc import: ${summary(c)}; dc_systems ${before}→${after}`);

  const g = await call(REVIEW_QUEUE_PATH, PB_ADMIN.host, { cookie: PB_ADMIN.sessionId });
  check("RA-647g", refused(g), `PB_ADMIN review-queue: ${summary(g)}`);

  const h = await call(MANUFACTURERS_PATH, PB_ADMIN.host, { cookie: PB_ADMIN.sessionId });
  check("RA-647h", refused(h), `PB_ADMIN manufacturers: ${summary(h)}`);
}

async function operatorAccess(): Promise<void> {
  const d = await call(QUOTES_PATH, EB_SUPER.host, { cookie: EB_SUPER.sessionId });
  const dResult = resultBody(d);
  check("RA-647d",
    d.status === 200 && d.json?.success === true &&
      typeof dResult.pagination === "object" && dResult.pagination !== null &&
      Array.isArray(dResult.quotes),
    `EB_SUPER quotes: ${summary(d)}`);

  const e = await call(QUOTES_PATH, EB_XSITE.host, { cookie: EB_XSITE.sessionId });
  check("RA-647e",
    e.status === 200 && e.json?.success === true,
    `EB_XSITE quotes (home ebatt, site kereru): ${summary(e)}`);

  const f = await call(DC_IMPORT_PATH, EB_SUPER.host, {
    method: "POST", body: "probe_not_a_header\n1\n", contentType: "text/csv",
    cookie: EB_SUPER.sessionId,
  });
  const fErr = errorBody(f);
  check("RA-647f",
    f.status === 400 && fErr.type === "validation_error" &&
      String(fErr.message ?? "").includes("mode=replace"),
    `EB_SUPER dc import without mode: ${summary(f)}`);

  const i = await call(MANUFACTURERS_PATH, EB_SUPER.host, { cookie: EB_SUPER.sessionId });
  check("RA-647i", i.status === 200 && i.json?.success === true, `EB_SUPER manufacturers: ${summary(i)}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(`EBATT-647 seeded three sessions (${FIXTURES.map((f) => f.email).join(", ")}); BASE_URL=${BASE_URL}`);
    await refusals();
    await operatorAccess();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-647: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-647: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-647 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
