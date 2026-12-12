/**
 * EBATT-618 §8.A Runtime Acceptance — staff sign-in on kereru.example.
 *
 * Browser-free. Runs against a real opennext/workerd preview (`npm run preview`,
 * BASE_URL defaults to http://localhost:8788) whose local D1 is migrated:
 *
 *   npm run verify -- ebatt-618-staff-signin
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`, the same file the RA job migrates and the shared E2E seed writes),
 * three ebatt-home, verified, active users with a fresh login token each:
 *   admin  ra618-admin@example.test     role admin
 *   staff  ra618-staff@kereru.example  role user
 *   plain  ra618-plain@example.test     role user
 * Each also seeds its membership (the fixture seeds `org_kereru`): admin →
 * `org_ebatt` `admin`; staff (a verified, active `@kereru.example` address) →
 * `org_kereru` `member`; plain → none.
 * Child rows from a previous run (project_contexts, user_sessions) are deleted
 * first, then the users are written with INSERT OR REPLACE keyed by fixed ids, so
 * reruns are idempotent (project_contexts → users has no ON DELETE CASCADE).
 * Memberships are deleted explicitly before that REPLACE, because a users REPLACE
 * with FKs on would cascade them away, and re-seeded after it.
 *
 * Legs (each prints `PASS  RA-618x` / `FAIL  RA-618x`; exit 1 on any FAIL):
 *   RA-618a  admin completes its token on the Kereru host → 200, a host-only
 *            Set-Cookie (no Domain attribute); with it /api/auth/check → authenticated;
 *            POST /api/v1/projects → 201; the row's tenant_id is 'kereru'.
 *   RA-618b  the same for the @kereru.example user.
 *   RA-618c  plain user: POST /api/auth/login on the Kereru host is refused
 *            ("registered on") and the stored token is unchanged; completing on
 *            the default host → 200, Domain=ebatt.ai; with that cookie on the
 *            Kereru host /api/auth/check → signed out and POST /api/v1/projects
 *            → 401 (never 5xx).
 *   RA-618d  both cookies (plain ebatt + admin Kereru), each order → check on
 *            the Kereru host reports the admin.
 *   RA-618e  logout on the Kereru host with both cookies → the Kereru
 *            session row is inactive, the ebatt row still active.
 *
 * Kereru-host requests use `node:http` `request()`, which transmits the given
 * `host` header (WHATWG fetch forbids setting it) — the RA-615 `getWithHost`
 * pattern, generalised to method, body and extra headers. PROBE_TIMEOUT_MS is a
 * per-socket idle timeout; the leg file's timeout-minutes bounds the total.
 * Default-host requests need no override and go through the bounded `probeFetch`.
 *
 * Every request sends a user-agent and an x-forwarded-for, as a browser behind
 * Cloudflare does: `createSession` stores both, and with neither present D1
 * rejects the undefined binds and login/complete answers 400.
 *
 * No request sends an `Origin` header, although SPEC §8.A RA-618a names
 * `Origin: https://kereru.example` on the project POSTs. The opennext preview
 * mangles a same-origin Origin and the session-origin check then 403s (measured
 * here; e2e-runtime-acceptance.yml, scripts/lib/ebatt-547-probe.ts). With no
 * Origin `authenticateRequest` treats the call as same-origin, which is what a
 * browser on the tenant's own host is in production (tenant cors_origin).
 *
 * Not exercised: the email send of an admitted /api/auth/login (the preview has
 * no Resend key) — covered by the staff-cross-tenant-login unit test.
 */
import { randomBytes } from "node:crypto";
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
/** Sent on every request; see the header comment. */
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-618-probe", "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVER_ERROR = 500;
const TOKEN_BYTES = 32;
const DETAIL_MAX_CHARS = 300;
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

interface Fixture { id: string; email: string; domain: string; role: string; token: string }
const fixture = (id: string, email: string, role: string): Fixture => ({
  id, email, domain: email.split("@")[1], role, token: randomBytes(TOKEN_BYTES).toString("hex"),
});
const ADMIN = fixture("618e0000-0000-4000-8000-000000000001", "ra618-admin@example.test", "admin");
const STAFF = fixture("618e0000-0000-4000-8000-000000000002", "ra618-staff@kereru.example", "user");
const PLAIN = fixture("618e0000-0000-4000-8000-000000000003", "ra618-plain@example.test", "user");
const ALL = [ADMIN, STAFF, PLAIN];

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** The memberships these fixtures stand in for (the fixture seeds org_kereru). PLAIN gets none. */
const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: ADMIN, org: "org_ebatt", role: "admin" },
  { fixture: STAFF, org: "org_kereru", role: "member" },
];

function seed(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const rows = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, ${lit(f.domain)}, 'business', 'RA', '618',
    'active', 'ebatt', ${lit(f.role)}, ${lit(f.token)}, datetime('now', '+1 hour'))`).join(",\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");
  runSqlite(`DELETE FROM project_contexts WHERE user_id IN (${ids});
${MEMBERSHIPS.map((m) => `DELETE FROM memberships WHERE user_id = ${lit(m.fixture.id)};`).join("\n")}
DELETE FROM user_sessions WHERE user_id IN (${ids});
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${rows};
${memberships}`);
  for (const f of ALL) {
    if (storedToken(f) !== f.token) throw new Error(`EBATT-618 seed did not land for ${f.email}`);
  }
}

function storedToken(f: Fixture): unknown {
  return runSqlite(`SELECT verification_token AS t FROM users WHERE id = ${lit(f.id)}`)[0]?.t;
}

function sessionActive(sessionId: string): number | null {
  const v = runSqlite(`SELECT is_active AS a FROM user_sessions WHERE id = ${lit(sessionId)}`)[0]?.a;
  return v === undefined || v === null ? null : Number(v);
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
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON body: legs report raw
}

/** One request on the preview's own host, bounded by probeFetch. */
async function callDefault(path: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const method = opts.method ?? "GET";
  const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers: requestHeaders(opts, payload) },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-618 ${method} ${path}` });
  return { status: r.status, setCookie: r.headers.getSetCookie(), json: parseJson(r.text), raw: r.text };
}

/** One request with an explicit Host header. TIMEOUT_MS is a per-socket idle timeout. */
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
      req.destroy(new Error(`EBATT-618 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

/** RA-618a / RA-618b: an admitted account gets a Kereru session that the data APIs accept. */
async function admittedLeg(name: string, f: Fixture): Promise<string | null> {
  const done = await call("/api/auth/login/complete", KERERU_HOST, { method: "POST", body: { token: f.token } });
  const sc = sessionCookie(done);
  if (done.status !== HTTP_OK || !sc || sc.domain !== KERERU_COOKIE_DOMAIN) {
    check(name, false, `login/complete status ${done.status}, cookie ${clip(sc)}, body ${clip(done.raw)}`);
    return null;
  }
  const auth = await call("/api/auth/check", KERERU_HOST, { cookie: cookieFor(sc.id) });
  const created = await call("/api/v1/projects", KERERU_HOST, {
    method: "POST", body: { name: `RA-618 ${f.role} ${f.domain}` }, cookie: cookieFor(sc.id),
  });
  const projectId = (created.json?.result as { project?: { id?: unknown } } | undefined)?.project?.id;
  const tenant = typeof projectId === "string"
    ? runSqlite(`SELECT tenant_id AS t FROM project_contexts WHERE id = ${lit(projectId)}`)[0]?.t
    : undefined;
  const ok = auth.json?.authenticated === true && checkEmail(auth) === f.email &&
    created.status === HTTP_CREATED && tenant === "kereru";
  check(name, ok, `cookie Domain=${sc.domain}; check authenticated=${String(auth.json?.authenticated)} ` +
    `email=${String(checkEmail(auth))}; POST projects ${created.status}; row tenant_id=${String(tenant)}` +
    (ok ? "" : `; body ${clip(created.raw)}`));
  return sc.id;
}

/** RA-618c: a plain eBatt user is refused on Kereru and shown signed out there. */
async function plainLeg(): Promise<string | null> {
  const login = await call("/api/auth/login", KERERU_HOST, { method: "POST", body: { email: PLAIN.email } });
  const refused = (login.status < HTTP_OK || login.status >= 300 || login.json?.success === false) &&
    String(login.json?.error ?? "").includes("registered on");
  const tokenKept = storedToken(PLAIN) === PLAIN.token;
  const done = await callDefault("/api/auth/login/complete", { method: "POST", body: { token: PLAIN.token } });
  const sc = sessionCookie(done);
  if (!sc) {
    check("RA-618c", false, `refused=${refused} tokenKept=${tokenKept}; default-host complete ${done.status} set no session cookie: ${clip(done.raw)}`);
    return null;
  }
  const auth = await call("/api/auth/check", KERERU_HOST, { cookie: cookieFor(sc.id) });
  const write = await call("/api/v1/projects", KERERU_HOST, {
    method: "POST", body: { name: "RA-618 plain" }, cookie: cookieFor(sc.id),
  });
  const ok = refused && tokenKept && done.status === HTTP_OK && sc.domain === "ebatt.ai" &&
    auth.json?.authenticated === false && write.status === HTTP_UNAUTHORIZED;
  check("RA-618c", ok, `login ${login.status} error=${clip(login.json?.error)}; token unchanged=${tokenKept}; ` +
    `default-host complete ${done.status} Domain=${sc.domain}; Kereru check authenticated=${String(auth.json?.authenticated)}; ` +
    `POST projects ${write.status} (<${HTTP_SERVER_ERROR}: ${write.status < HTTP_SERVER_ERROR})`);
  return sc.id;
}

/** RA-618d: with both cookies, in either order, Kereru reports the Kereru identity. */
async function bothCookiesLeg(a: string, b: string): Promise<void> {
  const details: string[] = [];
  let ok = true;
  for (const cookie of [`${cookieFor(a)}; ${cookieFor(b)}`, `${cookieFor(b)}; ${cookieFor(a)}`]) {
    const r = await call("/api/auth/check", KERERU_HOST, { cookie });
    ok &&= r.json?.authenticated === true && checkEmail(r) === ADMIN.email;
    details.push(`${cookie.startsWith(cookieFor(a)) ? "A;B" : "B;A"} → ${String(r.json?.authenticated)} ${String(checkEmail(r))}`);
  }
  check("RA-618d", ok, details.join("; "));
}

/** RA-618e: Kereru logout ends only the Kereru session. */
async function logoutLeg(a: string, b: string): Promise<void> {
  const r = await call("/api/auth/logout", KERERU_HOST, {
    method: "POST", cookie: `${cookieFor(a)}; ${cookieFor(b)}`,
  });
  const bActive = sessionActive(b);
  const aActive = sessionActive(a);
  check("RA-618e", r.status === HTTP_OK && bActive === 0 && aActive === 1,
    `logout ${r.status}; kereru session is_active=${String(bActive)}; ebatt session is_active=${String(aActive)}`);
}

async function main(): Promise<void> {
  seed();
  console.log(`EBATT-618 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  const b = await admittedLeg("RA-618a", ADMIN);
  await admittedLeg("RA-618b", STAFF);
  const a = await plainLeg();
  if (a && b) {
    await bothCookiesLeg(a, b);
    await logoutLeg(a, b);
  } else {
    check("RA-618d", false, "needs the sessions RA-618a and RA-618c mint");
    check("RA-618e", false, "needs the sessions RA-618a and RA-618c mint");
  }
  if (failures.length > 0) {
    console.error(`EBATT-618: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-618: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-618 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
