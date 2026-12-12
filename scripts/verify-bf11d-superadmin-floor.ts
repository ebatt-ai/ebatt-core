/**
 * EBATT-657 §8.A Runtime Acceptance — super_admin-floor surfaces follow operator-org
 * membership (ebatt-bugfix-2026-11d item BF11D_1). Browser-free; runs against a real
 * opennext/workerd preview on a ROUTES-STRIPPED config (the production `routes` pin the
 * simulated Host to ebatt.ai and 403 session-auth POSTs; see CLAUDE.md and
 * `node scripts/preview-local.mjs --config-only`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- bf11d-superadmin-floor
 *
 * Seeds its own four users, two sessions and one `org_ebatt` membership through
 * scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert, so reruns are
 * idempotent; removed in `finally`). Each session's tenant equals the request Host's
 * tenant (`ebatt.ai`), because getCurrentUser filters the session by the Host tenant.
 *
 *   OP_SUPER     home ebatt, role super_admin, org_ebatt owner membership (operator)
 *   NONOP_SUPER  home ebatt, role super_admin, NO membership (not operator staff)
 *   TARGET_OP    home ebatt, role user — RA-11Dd writes this row
 *   TARGET_NONOP home ebatt, role user — RA-11De proves the write never happened
 *
 * Legs (each prints `PASS  RA-11Dx` / `FAIL  RA-11Dx`; exit 1 on any FAIL):
 *   RA-11Da  GET  /api/v1/admin/atlas/review, OP_SUPER → 200 with items[] + page 1.
 *   RA-11Db  GET  /api/v1/admin/atlas/review, NONOP_SUPER → 403 operator-only message.
 *   RA-11Dc  GET  /api/v1/admin/users, NONOP_SUPER → 200 (live-session control: the
 *            refusing caller keeps tenant-level rights).
 *   RA-11Dd  PUT  /api/v1/admin/users/{TARGET_OP}/role {role:expert}, OP_SUPER → 200.
 *   RA-11De  PUT  …/{TARGET_NONOP}/role, NONOP_SUPER → 403 AND a local-D1 readback
 *            shows TARGET_NONOP.role is still 'user'.
 *   RA-11Df  GET  /admin-atlas-7, NONOP_SUPER → 404 with NO location header.
 *   RA-11Dg  GET  /admin-atlas-7, OP_SUPER → 200 with the "Atlas Review" title.
 *   RA-11Dh  POST /api/v1/admin/migrate-legacy-uploads {dryRun:true}, OP_SUPER → 200.
 *   RA-11Di  same POST, NONOP_SUPER → 403 operator-only message.
 *   RA-11Dj  POST /api/v1/admin/atlas/review/{unknown}/decision {} → OP_SUPER 400
 *            validation_error, NONOP_SUPER 403 operator-only message (guard boundary).
 *   RA-11Dk  PUT  /api/v1/admin/atlas/manufacturers/{unknown}/tier {tier:2} → OP_SUPER
 *            404 validation_error, NONOP_SUPER 403 operator-only message.
 *
 * What it does not prove: the API-key path to these routes (unit-tested); the
 * decision/tier 200 paths (RA-11Dj/RA-11Dk assert the post-guard 400/404, not 200 —
 * those are unit-tested and were live-probed ad hoc in Sprint 2); production
 * membership state (spec §9 operator check); the env-gated 0140/0270 journeys.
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
const REVIEW_PATH = "/api/v1/admin/atlas/review";
const USERS_PATH = "/api/v1/admin/users";
const PAGE_PATH = "/admin-atlas-7";
const MIGRATE_PATH = "/api/v1/admin/migrate-legacy-uploads";
/** Never inserted: the decision/tier legs only need a post-guard miss. */
const UNKNOWN_MANUFACTURER_ID = "657e0000-0000-4000-8000-00000000000f";

/** Source: src/lib/api/authorization.ts OPERATOR_ONLY_ERROR. Hard-coded because
 *  importing that module pulls auth-middleware → `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-11d-probe",
  "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

interface Fixture {
  id: string;
  email: string;
  role: "user" | "super_admin";
  sessionId?: string;
  name: string;
}

const OP_SUPER: Fixture = {
  id: "657e0000-0000-4000-8000-000000000001",
  email: "ra657-super-op@e2e.invalid",
  role: "super_admin",
  sessionId: "657e0000-0000-4000-8000-000000000001e2e657opsupercookie",
  name: "RA-657 operator super_admin",
};
const NONOP_SUPER: Fixture = {
  id: "657e0000-0000-4000-8000-000000000002",
  email: "ra657-super-nonop@e2e.invalid",
  role: "super_admin",
  sessionId: "657e0000-0000-4000-8000-000000000002e2e657nonopsupercookie",
  name: "RA-657 non-operator super_admin",
};
const TARGET_OP: Fixture = {
  id: "657e0000-0000-4000-8000-000000000003",
  email: "ra657-target-op@e2e.invalid",
  role: "user",
  name: "RA-657 target (operator writes)",
};
const TARGET_NONOP: Fixture = {
  id: "657e0000-0000-4000-8000-000000000004",
  email: "ra657-target-nonop@e2e.invalid",
  role: "user",
  name: "RA-657 target (non-operator must not write)",
};
const FIXTURES = [OP_SUPER, NONOP_SUPER, TARGET_OP, TARGET_NONOP];
const SESSIONS = [OP_SUPER, NONOP_SUPER];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/** The 0086-backfill `org_ebatt` membership OP_SUPER stands in for; NONOP_SUPER gets none. */
const OPERATOR_MEMBERSHIP = { fixture: OP_SUPER, org: "org_ebatt", role: "owner" };

function seed(): void {
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '657', 'active', ${lit("ebatt")}, ${lit(f.role)});`).join("\n");
  const sessions = SESSIONS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId as string)}, ${lit(f.id)}, ${lit("ebatt")},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  runSqlite(`${FIXTURES.map((f) => `DELETE FROM memberships WHERE user_id = ${lit(f.id)};`).join("\n")}
${SESSIONS.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId as string)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}
${users}
${sessions}
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(OPERATOR_MEMBERSHIP.fixture.id)}, ${lit(OPERATOR_MEMBERSHIP.org)},
        ${lit(OPERATOR_MEMBERSHIP.role)}, 'operator');`);
}

function cleanup(): void {
  runSqlite(`${FIXTURES.map((f) => `DELETE FROM memberships WHERE user_id = ${lit(f.id)};`).join("\n")}
${SESSIONS.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId as string)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the
 * preview is not migrated or not answering. The reachability check is hostless
 * (Node sends localhost → the default `ebatt` tenant), so an unauthenticated
 * admin read must be 401.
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
  const res = await probeFetch(`${BASE_URL}${REVIEW_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-657 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${REVIEW_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  method?: string;
  body?: string;
  contentType?: string;
  cookie?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON (the page HTML): legs report raw
  }
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const method = opts.method ?? "GET";
  const payload = opts.body;
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host,
    connection: "close",
    "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? HTTP_UNKNOWN,
            headers: res.headers,
            json: parseJson(raw),
            raw,
          });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(
        new Error(
          `EBATT-657 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
        ),
      ),
    );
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

const errorBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.error ?? {}) as Record<string, unknown>;
const resultBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.result ?? {}) as Record<string, unknown>;

/** 403 with the operator-only envelope. */
function refused(r: HostResponse): boolean {
  const err = errorBody(r);
  return (
    r.status === 403 &&
    r.json?.success === false &&
    err.type === "authorization_error" &&
    err.message === OPERATOR_ONLY_MESSAGE
  );
}

function isValidationError(r: HostResponse, status: number): boolean {
  return r.status === status && errorBody(r).type === "validation_error";
}

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

const locationOf = (r: HostResponse): unknown => r.headers.location;

async function reviewList(): Promise<void> {
  const a = await call(REVIEW_PATH, EBATT_HOST, { cookie: OP_SUPER.sessionId });
  const aResult = resultBody(a);
  check(
    "RA-11Da",
    a.status === 200 &&
      a.json?.success === true &&
      Array.isArray(aResult.items) &&
      aResult.page === 1,
    `OP_SUPER review list: ${summary(a)}`,
  );

  const b = await call(REVIEW_PATH, EBATT_HOST, { cookie: NONOP_SUPER.sessionId });
  check(
    "RA-11Db",
    refused(b),
    `NONOP_SUPER review list: ${summary(b)}` +
      (b.status === 200 ? "; pre-change code admitted this caller" : ""),
  );

  // Control: the refusing session is live and keeps its tenant-level rights.
  const c = await call(USERS_PATH, EBATT_HOST, { cookie: NONOP_SUPER.sessionId });
  check(
    "RA-11Dc",
    c.status === 200 && c.json?.success === true,
    `NONOP_SUPER tenant-scoped users: ${summary(c)}` +
      (c.status === 200 ? "" : "; RA-11Db/De/Df/Di/Dj/Dk are not evidence without a live session"),
  );
}

async function roleUpdate(): Promise<void> {
  const d = await call(`${USERS_PATH}/${TARGET_OP.id}/role`, EBATT_HOST, {
    method: "PUT",
    body: JSON.stringify({ role: "expert" }),
    cookie: OP_SUPER.sessionId,
  });
  const dResult = resultBody(d);
  const dUser = (dResult.user ?? {}) as Record<string, unknown>;
  check(
    "RA-11Dd",
    d.status === 200 && d.json?.success === true && dUser.role === "expert",
    `OP_SUPER role update: ${summary(d)}`,
  );

  const e = await call(`${USERS_PATH}/${TARGET_NONOP.id}/role`, EBATT_HOST, {
    method: "PUT",
    body: JSON.stringify({ role: "expert" }),
    cookie: NONOP_SUPER.sessionId,
  });
  const persisted = String(
    runSqlite(`SELECT role FROM users WHERE id = ${lit(TARGET_NONOP.id)}`)[0]?.role ?? "MISSING",
  );
  check(
    "RA-11De",
    refused(e) && persisted === "user",
    `NONOP_SUPER role update: ${summary(e)}; TARGET_NONOP.role=${persisted}`,
  );
}

async function pageGate(): Promise<void> {
  const f = await call(PAGE_PATH, EBATT_HOST, { cookie: NONOP_SUPER.sessionId });
  check(
    "RA-11Df",
    f.status === 404 && locationOf(f) === undefined,
    `NONOP_SUPER ${PAGE_PATH}: ${summary(f)}; location=${clip(locationOf(f) ?? "none")}` +
      (f.status === 200 ? "; pre-change code rendered the shell" : ""),
  );

  const g = await call(PAGE_PATH, EBATT_HOST, { cookie: OP_SUPER.sessionId });
  check(
    "RA-11Dg",
    g.status === 200 &&
      locationOf(g) === undefined &&
      g.raw.includes("Atlas Review"),
    `OP_SUPER ${PAGE_PATH}: ${summary(g)}; location=${clip(locationOf(g) ?? "none")}`,
  );
}

async function migration(): Promise<void> {
  const h = await call(MIGRATE_PATH, EBATT_HOST, {
    method: "POST",
    body: JSON.stringify({ dryRun: true }),
    cookie: OP_SUPER.sessionId,
  });
  check(
    "RA-11Dh",
    h.status === 200 && h.json?.success === true && resultBody(h).dryRun === true,
    `OP_SUPER migrate dry run: ${summary(h)}`,
  );

  const i = await call(MIGRATE_PATH, EBATT_HOST, {
    method: "POST",
    body: JSON.stringify({ dryRun: true }),
    cookie: NONOP_SUPER.sessionId,
  });
  check(
    "RA-11Di",
    refused(i),
    `NONOP_SUPER migrate dry run: ${summary(i)}` +
      (i.status === 200 ? "; pre-change code ran the dry run" : ""),
  );
}

async function decisionAndTier(): Promise<void> {
  const decisionPath = `${REVIEW_PATH}/${UNKNOWN_MANUFACTURER_ID}/decision`;
  const jOp = await call(decisionPath, EBATT_HOST, {
    method: "POST",
    body: JSON.stringify({}),
    cookie: OP_SUPER.sessionId,
  });
  const jNonOp = await call(decisionPath, EBATT_HOST, {
    method: "POST",
    body: JSON.stringify({}),
    cookie: NONOP_SUPER.sessionId,
  });
  check(
    "RA-11Dj",
    isValidationError(jOp, 400) && refused(jNonOp),
    `decision — OP_SUPER: ${summary(jOp)}; NONOP_SUPER: ${summary(jNonOp)}`,
  );

  const tierPath = `/api/v1/admin/atlas/manufacturers/${UNKNOWN_MANUFACTURER_ID}/tier`;
  const kOp = await call(tierPath, EBATT_HOST, {
    method: "PUT",
    body: JSON.stringify({ tier: 2 }),
    cookie: OP_SUPER.sessionId,
  });
  const kNonOp = await call(tierPath, EBATT_HOST, {
    method: "PUT",
    body: JSON.stringify({ tier: 2 }),
    cookie: NONOP_SUPER.sessionId,
  });
  check(
    "RA-11Dk",
    isValidationError(kOp, 404) && refused(kNonOp),
    `tier — OP_SUPER: ${summary(kOp)}; NONOP_SUPER: ${summary(kNonOp)}`,
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(
      `EBATT-657 seeded four users + two sessions (${SESSIONS.map((f) => f.email).join(", ")}); BASE_URL=${BASE_URL}`,
    );
    await reviewList();
    await roleUpdate();
    await pageGate();
    await migration();
    await decisionAndTier();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-657: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-657: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  RA-11D — probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
