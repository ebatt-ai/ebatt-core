/**
 * EBATT-662 §8.A Runtime Acceptance — approving a vendor creates and links its organisation
 * (ebatt-bugfix-2026-11e item BF11E_2). Browser-free; runs against a real opennext/workerd
 * preview whose local D1 is migrated (`npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- bf11e-vendor-org
 *
 * `BASE_URL` is read, never assumed: a bare `npm run preview` binds wrangler's default
 * :8787, and CI passes `--port 8788`. Pass whichever port the preview prints in its
 * "Ready on http://localhost:PORT" line.
 *
 * Scope statement (spec §8.A): this probe proves the write at approval — the `organisations`
 * row, the `manufacturers.org_id` link and the two status flips — through the real HTTP route
 * against a real workerd preview. The approve route (`route.ts:106`) is the only production
 * caller of `approveRegistration`. What it does NOT prove: a vendor-portal browser session, the
 * welcome email (the preview has no Resend key, and the route ignores a send failure), or the
 * sign-in join (`joinVendorOrgByEmail`, EBATT-656's code path, owned by `signin-orgs.test.ts`
 * and leg 2240).
 *
 * Seeds, through scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert, so reruns are
 * idempotent; removed in `finally`):
 *   - one operator admin (`users` role `admin`, tenant `ebatt`, a session for Host ebatt.ai and
 *     a `memberships (org_ebatt, 'admin', source 'operator')` row) — `requirePlatformRole`
 *     needs the role AND `actor.isOperatorStaff`;
 *   - vendor 990662 (profile `pending`, one `manufacturer_users` row `pending`);
 *   - vendor 990663 (profile `suspended`, user `suspended`) as the control.
 * Cleanup also deletes the route's `credits` starter grant for `user_id` '990662'/'990663';
 * the magic-link token the route writes lands on the deleted `manufacturer_users` row.
 *
 * Legs (each prints `PASS  RA-662x` / `FAIL  RA-662x`; exit 1 on any FAIL, any 5xx):
 *   RA-662a  admin cookie, POST /api/v1/admin/manufacturers/990662/approve → 200, success true,
 *            result.manufacturerId 990662, result.status 'active'.
 *   RA-662b  local D1: manufacturers.org_id 'org_m_990662'; exactly one organisations row
 *            ('org_m_990662','m-990662','business','RA-662 Pending Vendor','NZ');
 *            profile active; mu-662-pending active.
 *   RA-662c  repeat the same POST → 404 validation_error with the route's message; the org count
 *            for org_m_990662 is still 1 and org_id unchanged.
 *   RA-662d  POST …/990663/approve (suspended) → 404 with the same message; no org_m_990663 row;
 *            profile and user still suspended.
 *   RA-662e  no cookie, same path and Host → 401 authentication_error (the route is live, so the
 *            200 above is an authorisation decision, not a missing route).
 *
 * On the pre-change tree RA-662a passes but RA-662b fails (`org_id` NULL, no org row). Do not
 * report that as measured unless a preview of the unmodified tree was actually run.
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
const EBATT_HOST = "ebatt.ai";
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;

const APPROVE_PATH = (id: number): string => `/api/v1/admin/manufacturers/${id}/approve`;
const NOT_PENDING_MESSAGE = "Manufacturer not found or not in pending status";

const ADMIN_ID = "662e0000-0000-4000-8000-000000000001";
const ADMIN_EMAIL = "ra662-admin@e2e.invalid";
const ADMIN_SESSION = "662e0000-0000-4000-8000-000000000001e2e662cookie";

const PENDING_ID = 990662;
const PENDING_NAME = "RA-662 Pending Vendor";
const PENDING_ORG = "org_m_990662";
const PENDING_USER = "mu-662-pending";
const PENDING_USER_EMAIL = "ra662-pending@e2e.invalid";

const SUSPENDED_ID = 990663;
const SUSPENDED_NAME = "RA-662 Suspended Vendor";
const SUSPENDED_ORG = "org_m_990663";
const SUSPENDED_USER = "mu-662-suspended";
const SUSPENDED_USER_EMAIL = "ra662-suspended@e2e.invalid";

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-662-probe",
  "x-forwarded-for": "127.0.0.1",
};

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/** A display name may contain spaces; only quotes are escaped, control characters refused. */
function text(value: string): string {
  if (/[\x00-\x1f]/.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

/** FK-safe removal of every row this probe can write, including the route's credits grant. */
function cleanup(): void {
  runSqlite(`DELETE FROM credits WHERE user_id IN (${lit(String(PENDING_ID))}, ${lit(String(SUSPENDED_ID))});
DELETE FROM manufacturer_users WHERE id IN (${lit(PENDING_USER)}, ${lit(SUSPENDED_USER)});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (${PENDING_ID}, ${SUSPENDED_ID});
UPDATE manufacturers SET org_id = NULL WHERE id IN (${PENDING_ID}, ${SUSPENDED_ID});
DELETE FROM organisations WHERE id IN (${lit(PENDING_ORG)}, ${lit(SUSPENDED_ORG)});
DELETE FROM manufacturers WHERE id IN (${PENDING_ID}, ${SUSPENDED_ID});
DELETE FROM memberships WHERE user_id = ${lit(ADMIN_ID)};
DELETE FROM user_sessions WHERE id = ${lit(ADMIN_SESSION)};
DELETE FROM users WHERE id = ${lit(ADMIN_ID)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(ADMIN_ID)}, ${lit(ADMIN_EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '662', 'active', 'ebatt', 'admin');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(ADMIN_SESSION)}, ${lit(ADMIN_ID)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(ADMIN_ID)}, 'org_ebatt', 'admin', 'operator');
INSERT INTO manufacturers (id, name, country) VALUES
  (${PENDING_ID}, ${text(PENDING_NAME)}, 'NZ'),
  (${SUSPENDED_ID}, ${text(SUSPENDED_NAME)}, 'NZ');
INSERT INTO manufacturer_profiles
  (manufacturer_id, regions_served, chemistries_offered, profile_status)
VALUES
  (${PENDING_ID}, '[]', '[]', 'pending'),
  (${SUSPENDED_ID}, '[]', '[]', 'suspended');
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, email_verified, account_status, role)
VALUES
  (${lit(PENDING_USER)}, ${PENDING_ID}, ${lit(PENDING_USER_EMAIL)}, 1, 'pending', 'admin'),
  (${lit(SUSPENDED_USER)}, ${SUSPENDED_ID}, ${lit(SUSPENDED_USER_EMAIL)}, 1, 'suspended', 'admin');`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless and unauthenticated, so the
 * approve route must answer 401 (authentication precedes the batch).
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(EBATT_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
    );
  }
  const operatorOrg = runSqlite(
    `SELECT id FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`,
  );
  if (operatorOrg.length !== 1) {
    throw new Error(
      "local D1 has no operator organisation org_ebatt — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
  const res = await probeFetch(
    `${BASE_URL}${APPROVE_PATH(PENDING_ID)}`,
    { method: "POST" },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-662 preview reachability (hostless)" },
  );
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `POST ${BASE_URL}${APPROVE_PATH(PENDING_ID)} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  method?: string;
  cookie?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: legs report raw
  }
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host,
    connection: "close",
    "accept-encoding": "identity",
  };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(
        new Error(`EBATT-662 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`),
      ),
    );
    req.on("error", reject);
    req.end();
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? String(v));
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

const errorBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.error ?? {}) as Record<string, unknown>;
const resultBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.result ?? {}) as Record<string, unknown>;
const summary = (r: HostResponse): string => `${r.status} ${clip(r.raw)}`;

function approved(r: HostResponse, id: number): boolean {
  return (
    r.status === HTTP_OK &&
    r.json?.success === true &&
    resultBody(r).manufacturerId === id &&
    resultBody(r).status === "active"
  );
}

function notPending(r: HostResponse): boolean {
  return (
    r.status === HTTP_NOT_FOUND &&
    r.json?.success === false &&
    errorBody(r).type === "validation_error" &&
    errorBody(r).message === NOT_PENDING_MESSAGE
  );
}

const one = (sql: string): Record<string, unknown> | undefined => runSqlite(sql)[0];
const count = (sql: string): number => Number(one(sql)?.n ?? -1);

function orgCount(orgId: string): number {
  return count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${lit(orgId)}`);
}

async function legs(): Promise<void> {
  const a = await call(APPROVE_PATH(PENDING_ID), EBATT_HOST, {
    method: "POST",
    cookie: ADMIN_SESSION,
  });
  check("RA-662a", approved(a, PENDING_ID), `approve ${PENDING_ID}: ${summary(a)}`);

  const link = one(
    `SELECT org_id FROM manufacturers WHERE id = ${PENDING_ID}`,
  );
  const orgRow = one(
    `SELECT id, slug, kind, name, country FROM organisations WHERE id = ${lit(PENDING_ORG)}`,
  );
  const profile = one(
    `SELECT profile_status FROM manufacturer_profiles WHERE manufacturer_id = ${PENDING_ID}`,
  );
  const portalUser = one(
    `SELECT account_status FROM manufacturer_users WHERE id = ${lit(PENDING_USER)}`,
  );
  check(
    "RA-662b",
    link?.org_id === PENDING_ORG &&
      orgCount(PENDING_ORG) === 1 &&
      orgRow?.slug === "m-990662" &&
      orgRow?.kind === "business" &&
      orgRow?.name === PENDING_NAME &&
      orgRow?.country === "NZ" &&
      profile?.profile_status === "active" &&
      portalUser?.account_status === "active",
    `org_id ${clip(link?.org_id)}, orgs ${orgCount(PENDING_ORG)} ${clip(orgRow)}, ` +
      `profile ${clip(profile?.profile_status)}, user ${clip(portalUser?.account_status)}`,
  );

  const c = await call(APPROVE_PATH(PENDING_ID), EBATT_HOST, {
    method: "POST",
    cookie: ADMIN_SESSION,
  });
  const linkAfter = one(`SELECT org_id FROM manufacturers WHERE id = ${PENDING_ID}`);
  check(
    "RA-662c",
    notPending(c) && orgCount(PENDING_ORG) === 1 && linkAfter?.org_id === PENDING_ORG,
    `repeat approve: ${summary(c)}; orgs ${orgCount(PENDING_ORG)}, org_id ${clip(linkAfter?.org_id)}`,
  );

  const d = await call(APPROVE_PATH(SUSPENDED_ID), EBATT_HOST, {
    method: "POST",
    cookie: ADMIN_SESSION,
  });
  const suspendedProfile = one(
    `SELECT profile_status FROM manufacturer_profiles WHERE manufacturer_id = ${SUSPENDED_ID}`,
  );
  const suspendedUser = one(
    `SELECT account_status FROM manufacturer_users WHERE id = ${lit(SUSPENDED_USER)}`,
  );
  check(
    "RA-662d",
    notPending(d) &&
      orgCount(SUSPENDED_ORG) === 0 &&
      suspendedProfile?.profile_status === "suspended" &&
      suspendedUser?.account_status === "suspended",
    `approve suspended: ${summary(d)}; orgs ${orgCount(SUSPENDED_ORG)}, ` +
      `profile ${clip(suspendedProfile?.profile_status)}, user ${clip(suspendedUser?.account_status)}`,
  );

  const e = await call(APPROVE_PATH(PENDING_ID), EBATT_HOST, { method: "POST" });
  check(
    "RA-662e",
    e.status === HTTP_UNAUTHORIZED &&
      e.json?.success === false &&
      errorBody(e).type === "authentication_error",
    `no cookie: ${summary(e)}` +
      (e.status === HTTP_UNAUTHORIZED ? "" : "; the 200 legs are not evidence without a live route"),
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(`EBATT-662 seeded two vendors + one operator admin; BASE_URL=${BASE_URL}`);
    await legs();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-662: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-662: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  EBATT-662 probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
