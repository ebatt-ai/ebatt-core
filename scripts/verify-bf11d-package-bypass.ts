/**
 * EBATT-658 §8.A Runtime Acceptance — the design-package payment bypass is operator-only
 * (ebatt-bugfix-2026-11d item BF11D_2). Browser-free; runs against a real opennext/workerd
 * preview whose local D1 is migrated (`npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- bf11d-package-bypass
 *
 * `BASE_URL` is read, never assumed: a bare `npm run preview` binds wrangler's default
 * :8787, and CI passes `--port 8788`. Pass whichever port the preview prints in its
 * "Ready on http://localhost:PORT" line.
 *
 * Seeds its own four users, four sessions, one `org_ebatt` membership and four
 * `project_workflows` rows through scripts/lib/local-d1-sqlite.ts `runSqlite`
 * (delete-then-insert, so reruns are idempotent; removed in `finally`). Every session's
 * tenant is `ebatt`, matching the request Host `ebatt.ai` (getCurrentUser filters the
 * session by the Host tenant). Writes no `package_purchases`, `design_packages` or
 * `credits` row on any leg.
 *
 *   NONOP_ADMIN  home ebatt, role admin,       NO membership      workflow …0001
 *   OP_ADMIN     home ebatt, role admin,       org_ebatt operator workflow …0002
 *   NONOP_SUPER  home ebatt, role super_admin, NO membership      workflow …0003
 *   PLAIN_USER   home ebatt, role user,        NO membership      workflow …0004
 *
 * Legs (each prints `PASS  RA-11D2a` / `FAIL  RA-11D2a`; exit 1 on any FAIL, any 5xx):
 *   RA-11D2a  NONOP_ADMIN GET /api/v1/design-package/data?workflowId=<own> → 402
 *             payment_required, creditCost 3, creditsAvailable 0, no `result` key.
 *   RA-11D2b  OP_ADMIN same request → 200 success, result.workflowId = <own>,
 *             result.packageId = null, AND package_purchases/design_packages/credits
 *             counts unchanged across the run.
 *   RA-11D2c  NONOP_SUPER same request → the RA-11D2a envelope.
 *   RA-11D2d  no cookie, same path → 401 authentication_error (the route and Host
 *             resolution are live, so a 402 above is an authorisation decision).
 *   RA-11D2e  PLAIN_USER same request → the RA-11D2a envelope (ordinary payment gate).
 *
 * On the pre-change implementation (isAdmin(role) in the route) RA-11D2a and RA-11D2c
 * return 200 with workflow JSON and must FAIL; b/d/e control.
 *
 * What it does not prove: the API-key path to this route (unit-tested); production
 * membership state (spec §9's read-only operator query); any client-side surface
 * (/design-packages/[id] rendering, PDF generation, ZIP bundling are untouched).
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
const DATA_PATH = "/api/v1/design-package/data";
const EBATT_HOST = "ebatt.ai";
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
/** Source: src/app/api/v1/design-package/data/route.ts:119. Hard-coded because
 *  importing the route pulls `server-only`/next into tsx. */
const PAYMENT_MESSAGE = "Design package requires payment";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-11d2-probe",
  "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;

interface Fixture {
  id: string;
  email: string;
  role: "admin" | "super_admin" | "user";
  sessionId: string;
  workflowId: string;
  name: string;
}

const NONOP_ADMIN: Fixture = {
  id: "658e0000-0000-4000-8000-000000000001",
  email: "ra658-admin-nonop@e2e.invalid",
  role: "admin",
  sessionId: "658e0000-0000-4000-8000-000000000001e2e658nonopadmincookie",
  workflowId: "658f0000-0000-4000-8000-000000000001",
  name: "RA-658 non-operator admin",
};
const OP_ADMIN: Fixture = {
  id: "658e0000-0000-4000-8000-000000000002",
  email: "ra658-admin-op@e2e.invalid",
  role: "admin",
  sessionId: "658e0000-0000-4000-8000-000000000002e2e658opadmincookie",
  workflowId: "658f0000-0000-4000-8000-000000000002",
  name: "RA-658 operator admin",
};
const NONOP_SUPER: Fixture = {
  id: "658e0000-0000-4000-8000-000000000003",
  email: "ra658-super-nonop@e2e.invalid",
  role: "super_admin",
  sessionId: "658e0000-0000-4000-8000-000000000003e2e658nonopsupercookie",
  workflowId: "658f0000-0000-4000-8000-000000000003",
  name: "RA-658 non-operator super_admin",
};
const PLAIN_USER: Fixture = {
  id: "658e0000-0000-4000-8000-000000000004",
  email: "ra658-user@e2e.invalid",
  role: "user",
  sessionId: "658e0000-0000-4000-8000-000000000004e2e658plainusercookie",
  workflowId: "658f0000-0000-4000-8000-000000000004",
  name: "RA-658 ordinary user",
};
const FIXTURES = [NONOP_ADMIN, OP_ADMIN, NONOP_SUPER, PLAIN_USER];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/** The 0086-backfill `org_ebatt` membership OP_ADMIN stands in for; the others get none. */
const OPERATOR_MEMBERSHIP = { fixture: OP_ADMIN, org: "org_ebatt", role: "admin" };

function seed(): void {
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '658', 'active', ${lit("ebatt")}, ${lit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit("ebatt")},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  const workflows = FIXTURES.map((f) => `INSERT INTO project_workflows
  (id, user_id, project_type, requirements_json,
   selected_battery_id, selected_battery_source,
   workflow_state, completed_steps)
VALUES
  (${lit(f.workflowId)}, ${lit(f.id)}, 'substation', '{}',
   NULL, NULL, 'requirements', '[]');`).join("\n");
  runSqlite(`${FIXTURES.map((f) => `DELETE FROM memberships WHERE user_id = ${lit(f.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM project_workflows WHERE id = ${lit(f.workflowId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}
${users}
${sessions}
${workflows}
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(OPERATOR_MEMBERSHIP.fixture.id)}, ${lit(OPERATOR_MEMBERSHIP.org)},
        ${lit(OPERATOR_MEMBERSHIP.role)}, 'operator');`);
}

function cleanup(): void {
  runSqlite(`${FIXTURES.map((f) => `DELETE FROM memberships WHERE user_id = ${lit(f.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM project_workflows WHERE id = ${lit(f.workflowId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${lit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${lit(f.id)};`).join("\n")}`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the
 * preview is not migrated or not answering. The reachability check is hostless
 * (Node sends localhost → the default `ebatt` tenant), so an unauthenticated
 * design-package read must be 401 (authentication precedes workflowId validation).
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
  const res = await probeFetch(`${BASE_URL}${DATA_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-658 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${DATA_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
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
    return null; // non-JSON: legs report raw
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
          `EBATT-658 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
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

/** 402 with the hand-built payment_required envelope, and no `result` key at all. */
function paymentRequired(r: HostResponse): boolean {
  const err = errorBody(r);
  const payment = (r.json?.payment ?? {}) as Record<string, unknown>;
  return (
    r.status === 402 &&
    r.json?.success === false &&
    err.type === "payment_required" &&
    err.message === PAYMENT_MESSAGE &&
    payment.creditCost === 3 &&
    payment.creditsAvailable === 0 &&
    !("result" in (r.json ?? {}))
  );
}

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

/** Row counts for the three tables no leg may write. */
interface TableCounts {
  package_purchases: number;
  design_packages: number;
  credits: number;
}

function tableCounts(): TableCounts {
  return {
    package_purchases: Number(runSqlite("SELECT COUNT(*) AS n FROM package_purchases")[0]?.n ?? -1),
    design_packages: Number(runSqlite("SELECT COUNT(*) AS n FROM design_packages")[0]?.n ?? -1),
    credits: Number(runSqlite("SELECT COUNT(*) AS n FROM credits")[0]?.n ?? -1),
  };
}

function countsEqual(a: TableCounts, b: TableCounts): boolean {
  return (
    a.package_purchases === b.package_purchases &&
    a.design_packages === b.design_packages &&
    a.credits === b.credits
  );
}

function countsDetail(before: TableCounts, after: TableCounts): string {
  return (
    `package_purchases ${before.package_purchases}→${after.package_purchases}, ` +
    `design_packages ${before.design_packages}→${after.design_packages}, ` +
    `credits ${before.credits}→${after.credits}`
  );
}

async function legs(): Promise<void> {
  const before = tableCounts();

  const a = await call(`${DATA_PATH}?workflowId=${NONOP_ADMIN.workflowId}`, EBATT_HOST, {
    cookie: NONOP_ADMIN.sessionId,
  });
  const b = await call(`${DATA_PATH}?workflowId=${OP_ADMIN.workflowId}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });
  const c = await call(`${DATA_PATH}?workflowId=${NONOP_SUPER.workflowId}`, EBATT_HOST, {
    cookie: NONOP_SUPER.sessionId,
  });
  const d = await call(DATA_PATH, EBATT_HOST);
  const e = await call(`${DATA_PATH}?workflowId=${PLAIN_USER.workflowId}`, EBATT_HOST, {
    cookie: PLAIN_USER.sessionId,
  });

  const after = tableCounts();
  const bResult = resultBody(b);

  check(
    "RA-11D2a",
    paymentRequired(a),
    `NONOP_ADMIN own workflow: ${summary(a)}` +
      (a.status === 200 ? "; pre-change code admitted this caller through the bypass" : ""),
  );
  check(
    "RA-11D2b",
    b.status === 200 &&
      b.json?.success === true &&
      bResult.workflowId === OP_ADMIN.workflowId &&
      bResult.packageId === null &&
      countsEqual(before, after),
    `OP_ADMIN own workflow: ${summary(b)}; ${countsDetail(before, after)}` +
      (b.status === 200 ? "" : "; the operator control is not a live bypass without a 200"),
  );
  check(
    "RA-11D2c",
    paymentRequired(c),
    `NONOP_SUPER own workflow: ${summary(c)}` +
      (c.status === 200 ? "; pre-change code admitted this caller through the bypass" : ""),
  );
  check(
    "RA-11D2d",
    d.status === 401 &&
      d.json?.success === false &&
      errorBody(d).type === "authentication_error",
    `no cookie: ${summary(d)}` +
      (d.status === 401 ? "" : "; the 402 legs above are not evidence without a live route"),
  );
  check(
    "RA-11D2e",
    paymentRequired(e),
    `PLAIN_USER own workflow: ${summary(e)}`,
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(
      `EBATT-658 seeded four users + four sessions + four workflows + one org_ebatt membership; BASE_URL=${BASE_URL}`,
    );
    await legs();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-658: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-658: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  EBATT-658 probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
