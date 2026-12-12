/**
 * EBATT-651 (MT-P1A-S1) Sprint 4–5 §8.A Runtime Acceptance — membership-based site admission.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated
 * through 0086 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-orgs
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts` `runSqlite`, the
 * same file the RA job migrates), six ebatt-home, verified, active users. Four carry a `kereru`
 * session each; the two sign-in fixtures carry a login token only. Child rows are deleted first,
 * then written users → sessions → memberships (a users REPLACE with FKs on would cascade
 * memberships away), so reruns are idempotent and `finally` removes every row again:
 *   PB_MEMBER    ra651-pb-member@e2e.invalid     org_kereru member
 *   EB_PLAIN     ra651-eb-plain@e2e.invalid      no membership
 *   DOMAIN_ONLY  ra651-domain@kereru.example    no membership (the old email-domain rule)
 *   OP_MEMBER    ra651-op-member@e2e.invalid     org_ebatt member (operator staff)
 *   EB_ADMIN     ra651-eb-admin@e2e.invalid      role admin, no membership (the old role rule)
 *   PB_LOGIN     ra651-pb-login@e2e.invalid      org_kereru member (sign-in)
 *
 * Legs (each prints `PASS  RA-651x` / `FAIL  RA-651x`; exit 1 on any FAIL):
 *   RA-651a  EB_PLAIN on the Kereru host: /api/auth/check → signed out;
 *            GET /api/v1/projects → 401 (never 5xx) — an ebatt-home non-member.
 *   RA-651b  PB_MEMBER: /api/auth/check → signed in as the fixture (control).
 *   RA-651c  DOMAIN_ONLY: signed out — the @kereru.example domain confers nothing.
 *   RA-651d  OP_MEMBER: signed in — operator staff (users.role is 'user').
 *   RA-651e  delete PB_MEMBER's membership, repeat RA-651b's request with the same
 *            cookie → signed out on the next request (gated on RA-651b).
 *   RA-651f  EB_ADMIN: POST /api/auth/login → refused with "registered on" and no new token.
 *   RA-651g  DOMAIN_ONLY: POST /api/auth/login/complete → 200, cookie Domain=ebatt.ai;
 *            the cookie then reads signed out on the Kereru host.
 *   RA-651h  PB_LOGIN: POST /api/auth/login/complete → 200, cookie Domain=kereru.example;
 *            the cookie then reads signed in as the fixture.
 *
 * Kereru-host requests use `node:http` `request()`, which transmits the given `host` header
 * (WHATWG fetch forbids setting it). Every request sends a user-agent and an x-forwarded-for, as
 * a browser behind Cloudflare does; no request sends an Origin header (same-origin behaviour in
 * the preview, the RA-618 pattern).
 *
 * What it does not prove: the production backfill counts (spec §9), the mail send of an admitted
 * POST /api/auth/login (the preview has no Resend key; Sprint 5 test 2 covers it), or the admin
 * pages' getSession path (Sprint 4 test 8).
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_COOKIE_DOMAIN, KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const CHECK_PATH = "/api/auth/check";
const LOGIN_PATH = "/api/auth/login";
const LOGIN_COMPLETE_PATH = "/api/auth/login/complete";
const PROJECTS_PATH = "/api/v1/projects";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVER_ERROR = 500;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-651-probe", "x-forwarded-for": "127.0.0.1",
};

interface Fixture {
  id: string;
  email: string;
  domain: string;
  role: string;
  token: string;
  sessionId: string;
  /** The 0086-backfill membership this fixture stands in for; null = none. */
  membership: { org: string; role: string } | null;
}

const fixture = (
  id: string, email: string, membership: { org: string; role: string } | null, role = "user",
): Fixture => ({
  id, email, domain: email.split("@")[1], role, token: `${id.replace(/-/g, "")}651token`,
  sessionId: `${id}e2e651cookie`, membership,
});

const PB_MEMBER = fixture(
  "651e0000-0000-4000-8000-000000000001", "ra651-pb-member@e2e.invalid",
  { org: "org_kereru", role: "member" },
);
const EB_PLAIN = fixture(
  "651e0000-0000-4000-8000-000000000002", "ra651-eb-plain@e2e.invalid", null,
);
const DOMAIN_ONLY = fixture(
  "651e0000-0000-4000-8000-000000000003", "ra651-domain@kereru.example", null,
);
const OP_MEMBER = fixture(
  "651e0000-0000-4000-8000-000000000004", "ra651-op-member@e2e.invalid",
  { org: "org_ebatt", role: "member" },
);
const EB_ADMIN = fixture(
  "651e0000-0000-4000-8000-000000000005", "ra651-eb-admin@e2e.invalid", null, "admin",
);
const PB_LOGIN = fixture(
  "651e0000-0000-4000-8000-000000000006", "ra651-pb-login@e2e.invalid",
  { org: "org_kereru", role: "member" },
);
const ALL = [PB_MEMBER, EB_PLAIN, DOMAIN_ONLY, OP_MEMBER, EB_ADMIN, PB_LOGIN];
/** The fixtures whose seeded state includes a live `kereru` session (the sign-in pair has a token only). */
const SESSION_FIXTURES = [PB_MEMBER, EB_PLAIN, DOMAIN_ONLY, OP_MEMBER];

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

function seed(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, ${lit(f.domain)}, 'business',
    'RA', '651', 'active', 'ebatt', ${lit(f.role)}, ${lit(f.token)}, datetime('now', '+1 hour'))`).join(",\n");
  const sessions = SESSION_FIXTURES.map((f) => `(${lit(f.sessionId)}, ${lit(f.id)}, 'kereru',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");
  const memberships = ALL.filter((f) => f.membership !== null)
    .map((f) => `INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES
  (${lit(f.id)}, ${lit(f.membership!.org)}, ${lit(f.membership!.role)}, 'operator');`).join("\n");
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};
${memberships}`);
}

/** The fixture's stored magic-link token (`verification_token`), or undefined. */
function storedToken(f: Fixture): unknown {
  return runSqlite(`SELECT verification_token AS t FROM users WHERE id = ${lit(f.id)}`)[0]?.t;
}

function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant), so an unauthenticated projects read must be 401.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const org = runSqlite("SELECT id FROM organisations WHERE id = 'org_kereru'");
  if (org.length !== 1) {
    throw new Error(
      "local D1 has no org_kereru organisation — apply scripts/fixtures/test-tenant.sql after migrations (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)",
    );
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-651 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse { status: number; setCookie: string[]; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function requestHeaders(opts: CallOptions, payload: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  return headers;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers = { ...requestHeaders(opts, payload), host, connection: "close" };
  const method = opts.method ?? "GET";

  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, setCookie: res.headers["set-cookie"] ?? [], json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-651 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

/** The session id and Domain attribute of the session Set-Cookie, if any. */
function sessionCookie(res: HostResponse): { id: string; domain: string } | null {
  for (const c of res.setCookie) {
    const id = new RegExp(`(?:^|;\\s*)${NAME}=([^;]+)`).exec(c)?.[1];
    if (id) return { id, domain: /;\s*Domain=([^;]+)/i.exec(c)?.[1] ?? "" };
  }
  return null;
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
const cookieFor = (id: string): string => `${NAME}=${id}`;
const checkEmail = (r: HostResponse): unknown =>
  (r.json?.user as { email?: unknown } | null | undefined)?.email;
/** Status-aware: /api/auth/check also answers 500 with `authenticated:false` when its lookup throws (M1). */
const signedOut = (r: HostResponse): boolean => r.status === HTTP_OK && r.json?.authenticated === false;
/** Status-aware signed-in check that pins the account (M1). */
const signedInAs = (r: HostResponse, email: string): boolean =>
  r.status === HTTP_OK && r.json?.authenticated === true && checkEmail(r) === email;

/** RA-651a: a non-member ebatt-home account is signed out and refused on the Kereru host. */
async function nonMemberLeg(): Promise<void> {
  const checkRes = await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(EB_PLAIN.sessionId) });
  const projects = await call(PROJECTS_PATH, KERERU_HOST, { cookie: cookieFor(EB_PLAIN.sessionId) });
  const ok = signedOut(checkRes) && projects.status === HTTP_UNAUTHORIZED;
  check("RA-651a", ok, `check status ${checkRes.status} authenticated=${String(checkRes.json?.authenticated)}; ` +
    `GET projects ${projects.status} (<${HTTP_SERVER_ERROR}: ${projects.status < HTTP_SERVER_ERROR})` +
    (ok ? "" : `; body ${clip(projects.raw)}`));
}

/** RA-651b / RA-651d: an admitted account is signed in on the Kereru host. Returns whether it passed. */
async function admittedLeg(name: string, f: Fixture, why: string): Promise<boolean> {
  const checkRes = await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(f.sessionId) });
  const ok = signedInAs(checkRes, f.email);
  check(name, ok, `${why}; status ${checkRes.status} authenticated=${String(checkRes.json?.authenticated)} ` +
    `email=${String(checkEmail(checkRes))}`);
  return ok;
}

/** RA-651c: a verified @kereru.example account with no membership is signed out. */
async function domainOnlyLeg(): Promise<void> {
  const checkRes = await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(DOMAIN_ONLY.sessionId) });
  check("RA-651c", signedOut(checkRes),
    `domain-only account status ${checkRes.status} authenticated=${String(checkRes.json?.authenticated)}`);
}

/** RA-651e: removing the membership refuses the same cookie on the next request (gated on RA-651b). */
async function removedMemberLeg(bPassed: boolean): Promise<void> {
  if (!bPassed) {
    check("RA-651e", false, "needs RA-651b");
    return;
  }
  runSqlite(`DELETE FROM memberships WHERE user_id = ${lit(PB_MEMBER.id)};`);
  const checkRes = await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(PB_MEMBER.sessionId) });
  check("RA-651e", signedOut(checkRes),
    `after membership delete status ${checkRes.status} authenticated=${String(checkRes.json?.authenticated)}`);
}

/** RA-651f: a role-only ebatt-home admin is refused at sign-in and gets no new token. */
async function refusedAdminLoginLeg(): Promise<void> {
  const before = storedToken(EB_ADMIN);
  const res = await call(LOGIN_PATH, KERERU_HOST,
    { method: "POST", body: { email: EB_ADMIN.email } });
  const error = typeof res.json?.error === "string" ? res.json.error : "";
  const tokenKept = before !== undefined && storedToken(EB_ADMIN) === before;
  const ok = res.status === HTTP_BAD_REQUEST && res.json?.success === false &&
    error.includes("registered on") && tokenKept;
  check("RA-651f", ok, `status ${res.status}, success=${String(res.json?.success)}, ` +
    `tokenKept=${String(tokenKept)}, error ${clip(error)}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-651g: a domain-only account completing on Kereru falls back to a home-domain cookie that reads signed out. */
async function domainOnlyCompletionLeg(): Promise<void> {
  const done = await call(LOGIN_COMPLETE_PATH, KERERU_HOST,
    { method: "POST", body: { token: DOMAIN_ONLY.token } });
  const sc = sessionCookie(done);
  const homeCookie = done.status === HTTP_OK && done.json?.success === true && sc?.domain === "ebatt.ai";
  const auth = sc ? await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(sc.id) }) : null;
  const ok = homeCookie && auth !== null && signedOut(auth);
  check("RA-651g", ok, `login status ${done.status}, success=${String(done.json?.success)}, ` +
    `cookie ${clip(sc)}, check ${auth ? `${auth.status} authenticated=${String(auth.json?.authenticated)}` : "not sent"}` +
    (ok ? "" : `; body ${clip(done.raw)}`));
}

/** RA-651h: an org_kereru member completing on Kereru gets the Kereru cookie and reads signed in. */
async function memberCompletionLeg(): Promise<void> {
  const done = await call(LOGIN_COMPLETE_PATH, KERERU_HOST,
    { method: "POST", body: { token: PB_LOGIN.token } });
  const sc = sessionCookie(done);
  const siteCookie = done.status === HTTP_OK && done.json?.success === true && sc?.domain === KERERU_COOKIE_DOMAIN;
  const auth = sc ? await call(CHECK_PATH, KERERU_HOST, { cookie: cookieFor(sc.id) }) : null;
  const ok = siteCookie && auth !== null && signedInAs(auth, PB_LOGIN.email);
  check("RA-651h", ok, `login status ${done.status}, success=${String(done.json?.success)}, ` +
    `cookie ${clip(sc)}, check ${auth ? `${auth.status} authenticated=${String(auth.json?.authenticated)} ` +
      `email=${String(checkEmail(auth))}` : "not sent"}` +
    (ok ? "" : `; body ${clip(done.raw)}`));
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-651 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  try {
    await nonMemberLeg();
    const bPassed = await admittedLeg("RA-651b", PB_MEMBER, "org_kereru member");
    await domainOnlyLeg();
    await admittedLeg("RA-651d", OP_MEMBER, "org_ebatt member (operator staff)");
    await removedMemberLeg(bPassed);
    await refusedAdminLoginLeg();
    await domainOnlyCompletionLeg();
    await memberCompletionLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-651: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-651: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-651 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
