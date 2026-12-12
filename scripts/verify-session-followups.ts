/**
 * EBATT-692 §8.A Runtime Acceptance — sign-in/session follow-ups (#1925), legs RA-692a–f.
 *
 * Browser-free. Runs against a routes-stripped Workers preview (BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated to the current head:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- session-followups
 *
 * The routes-stripped config matters: with production `routes` intact, wrangler presents every
 * request with Host ebatt.ai, so RA-692b (a localhost Origin on the preview's own localhost host)
 * reads 403. A 403 on RA-692b usually means the preview was started with routes intact, not that
 * the code is wrong (SPEC operator amendment 1).
 *
 * Legs (seeded user U with three active ebatt-tenant sessions S1–S3, and unverified user V with
 * one verification token):
 *   RA-692a  Host ebatt.ai, cookie S1 via node:http: (i) no Origin → 200; (ii) Origin
 *            http://localhost:3000 → 403 "only available from" (#1925 item 1).
 *   RA-692b  preview host (localhost:8788) via probeFetch, cookie S1, Origin
 *            http://localhost:3000 → 200: a local Origin still works on a local host.
 *   RA-692c  preview host, no Origin: (i) three unknown ids before S1 → 200 (the fourth cookie
 *            is read, cap 5); (ii) five unknown ids before S1 → 401 (the cap still bounds reads).
 *   RA-692d  POST /api/auth/logout with S2 and S3 presented, S1 not → 200 and both S2 and S3
 *            are is_active = 0 while S1 stays 1 (#1925 item 3).
 *   RA-692e  POST /api/auth/verify with V's token → 200, success true, one ebatt_session
 *            Set-Cookie, an active ebatt-tenant user_sessions row for V, token cleared
 *            (#1925 item 4: the reordered route still verifies and mints on the Workers runtime).
 *   RA-692f  the same request again → 400, success false, no ebatt_session Set-Cookie.
 *
 * NOT runtime-provable on a preview: the post-consumption fallback (the session-tenant lookup
 * throws after the token is consumed → 200 with a cookie) needs a D1 fault, and a preview has no
 * fault injection. The Sprint 2 unit cases in src/__tests__/auth/verify-route-cookie.test.ts are
 * its only evidence (SPEC §8.A).
 *
 * Seeding writes only users and user_sessions; every fixture row is deleted in `finally`. No
 * Origin is sent on the logout leg (authenticateRequest is not in that path). Legs print
 * `PASS  RA-692x` / `FAIL  RA-692x`; exit 1 on any FAIL.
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
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-692-probe",
  "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const APPLY_MIGRATIONS =
  "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const API_KEYS = "/api/v1/api-keys";
const LOGOUT = "/api/auth/logout";
const VERIFY = "/api/auth/verify";

const U = {
  id: "692e0000-0000-4000-8000-000000000001",
  email: "ra692-user@example.test",
};
/** Unverified user V: RA-692e consumes this token and mints a session id the probe cannot predict. */
const V = {
  id: "692e0000-0000-4000-8000-000000000002",
  email: "ra692-verify@example.test",
  token: "ra692verifytoken0000000000000000",
};
const S1 = "692e0001-0000-4000-8000-000000000001";
const S2 = "692e0001-0000-4000-8000-000000000002";
const S3 = "692e0001-0000-4000-8000-000000000003";
// Well-formed but unseeded session ids; each still costs one D1 read.
const X1 = "692e9991-0000-4000-8000-000000000001";
const X2 = "692e9992-0000-4000-8000-000000000002";
const X3 = "692e9993-0000-4000-8000-000000000003";
const X4 = "692e9994-0000-4000-8000-000000000004";
const X5 = "692e9995-0000-4000-8000-000000000005";

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

const cookieHeader = (...ids: string[]): string =>
  ids.map((id) => `${NAME}=${id}`).join("; ");

/**
 * FK-safe for both fixtures: sessions (by user_id — RA-692e mints an id the probe cannot know),
 * memberships, the personal org, then the user.
 */
function cleanup(): void {
  const ids = [U.id, V.id];
  runSqlite(
    ids
      .map(
        (id) => `DELETE FROM user_sessions WHERE user_id = ${lit(id)};
DELETE FROM memberships WHERE user_id = ${lit(id)};
DELETE FROM organisations WHERE id = ${lit(`org_u_${id}`)};
DELETE FROM users WHERE id = ${lit(id)};`,
      )
      .join("\n"),
  );
}

/** Seeds user U (ebatt tenant, verified, active) with sessions S1–S3 and unverified user V. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role) VALUES
  (${lit(U.id)}, ${lit(U.email)}, 1, 'example.test', 'business', 'RA', '692', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${lit(S1)}, ${lit(U.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
  (${lit(S2)}, ${lit(U.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
  (${lit(S3)}, ${lit(U.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL);
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role, verification_token, verification_expires) VALUES
  (${lit(V.id)}, ${lit(V.email)}, 0, 'example.test', 'business', 'RA', '692', 'active', 'ebatt', 'user',
   ${lit(V.token)}, '2099-01-01 00:00:00');`);
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
  /** Every Set-Cookie the response carried (RA-692e/f read the session cookie from here). */
  setCookies: string[];
}
interface CallOptions {
  method?: string;
  body?: unknown;
  /** The complete Cookie header value, so multi-cookie legs stay explicit. */
  cookie?: string;
  origin?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: legs report the raw body
  }
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(
  path: string,
  host: string | null,
  opts: CallOptions = {},
): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(
      `${BASE_URL}${path}`,
      { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-692 ${method} ${path}` },
    );
    return { status: r.status, json: parseJson(r.text), raw: r.text, setCookies: r.headers.getSetCookie() };
  }
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: BASE.hostname,
        port: BASE.port,
        path,
        method,
        headers: { ...headers, host, connection: "close" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            json: parseJson(raw),
            raw,
            setCookies: res.headers["set-cookie"] ?? [],
          });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(
        new Error(
          `EBATT-692 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
        ),
      ),
    );
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS
    ? `${text.slice(0, DETAIL_MAX_CHARS)}…`
    : text;
};

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);

/** Named abort before any leg rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = 'ebatt.ai'`) !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ebatt.ai — run \`${APPLY_MIGRATIONS}\` first`,
    );
  }
  const res = await probeFetch(
    `${BASE_URL}${API_KEYS}`,
    { method: "GET" },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-692 preview reachability (anonymous)" },
  );
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${API_KEYS} answered ${res.status}, expected ${HTTP_UNAUTHORIZED} — is the preview running?`,
    );
  }
}

/** RA-692a: a localhost Origin is refused on Host ebatt.ai but a session there still works. */
async function legA(): Promise<void> {
  const noOrigin = await call(API_KEYS, "ebatt.ai", { cookie: cookieHeader(S1) });
  const localOrigin = await call(API_KEYS, "ebatt.ai", {
    cookie: cookieHeader(S1),
    origin: "http://localhost:3000",
  });
  const refused =
    localOrigin.status === HTTP_FORBIDDEN &&
    localOrigin.raw.includes("only available from");
  check(
    "RA-692a",
    noOrigin.status === HTTP_OK && refused,
    `Host ebatt.ai: no Origin ${noOrigin.status}, ` +
      `Origin http://localhost:3000 ${localOrigin.status}` +
      (localOrigin.status === HTTP_OK ? `; ${clip(localOrigin.raw)}` : ""),
  );
}

/** RA-692b: the same localhost Origin still authenticates when the request is served locally. */
async function legB(): Promise<void> {
  const res = await call(API_KEYS, null, {
    cookie: cookieHeader(S1),
    origin: "http://localhost:3000",
  });
  const hint =
    res.status === HTTP_FORBIDDEN
      ? "; a 403 here usually means the preview was started with production routes intact " +
        "(use node scripts/preview-local.mjs --config-only and -c wrangler.dev.jsonc)"
      : "";
  check(
    "RA-692b",
    res.status === HTTP_OK,
    `preview host ${BASE.host}, Origin http://localhost:3000 → ${res.status}${hint}`,
  );
}

/** RA-692c: a valid fourth session cookie is read; five unknown ids still bound the reads. */
async function legC(): Promise<void> {
  const fourth = await call(API_KEYS, null, {
    cookie: cookieHeader(X1, X2, X3, S1),
  });
  const capped = await call(API_KEYS, null, {
    cookie: cookieHeader(X1, X2, X3, X4, X5, S1),
  });
  check(
    "RA-692c",
    fourth.status === HTTP_OK && capped.status === HTTP_UNAUTHORIZED,
    `3 unknown then S1 → ${fourth.status} (expected ${HTTP_OK}); ` +
      `5 unknown then S1 → ${capped.status} (expected ${HTTP_UNAUTHORIZED})`,
  );
}

/** RA-692d: logout ends every presented site session and leaves an un-presented one active. */
async function legD(): Promise<void> {
  const res = await call(LOGOUT, null, {
    method: "POST",
    cookie: cookieHeader(S2, S3),
  });
  const active = (id: string): number =>
    Number(
      runSqlite(`SELECT is_active FROM user_sessions WHERE id = ${lit(id)}`)[0]
        ?.is_active ?? -1,
    );
  const s1 = active(S1);
  const s2 = active(S2);
  const s3 = active(S3);
  check(
    "RA-692d",
    res.status === HTTP_OK && s1 === 1 && s2 === 0 && s3 === 0,
    `POST logout ${res.status}; is_active S1=${s1} (expect 1), S2=${s2} (expect 0), ` +
      `S3=${s3} (expect 0)`,
  );
}

/** RA-692e/f: the verify route consumes V's token and mints exactly one session cookie. */
const SESSION_COOKIE_PREFIX = `${NAME}=`;

const sessionCookies = (res: HostResponse): string[] =>
  res.setCookies.filter((cookie) => cookie.startsWith(SESSION_COOKIE_PREFIX));

const sessionIdOf = (cookie: string): string =>
  (cookie.split(";")[0] ?? "").slice(SESSION_COOKIE_PREFIX.length);

/** RA-692e: the first verification mints an active ebatt session for V and clears the token. */
async function legE(): Promise<void> {
  const res = await call(VERIFY, null, { method: "POST", body: { token: V.token } });
  const cookies = sessionCookies(res);
  const sessionId = cookies.length > 0 ? sessionIdOf(cookies[0]) : "";
  const row = SQL_SAFE.test(sessionId)
    ? runSqlite(
        `SELECT user_id, tenant_id, is_active FROM user_sessions WHERE id = ${lit(sessionId)}`,
      )[0]
    : undefined;
  const active = row ? Number(row.is_active) : -1;
  const tokenRemaining =
    runSqlite(`SELECT verification_token FROM users WHERE id = ${lit(V.id)}`)[0]
      ?.verification_token ?? null;
  const ok =
    res.status === HTTP_OK &&
    res.json?.success === true &&
    cookies.length === 1 &&
    row?.user_id === V.id &&
    row?.tenant_id === "ebatt" &&
    active === 1 &&
    tokenRemaining === null;
  check(
    "RA-692e",
    ok,
    `POST ${VERIFY} ${res.status} (expect ${HTTP_OK}); success=${String(res.json?.success)}; ` +
      `ebatt_session Set-Cookie ${cookies.length} (expect 1) id=${sessionId || "(none)"}; ` +
      `session user=${String(row?.user_id ?? "(none)")} tenant=${String(row?.tenant_id ?? "(none)")} ` +
      `is_active=${active}; users.verification_token ${tokenRemaining === null ? "NULL" : "not NULL"}`,
  );
}

/** RA-692f: replaying the consumed token is a plain 400 with no session cookie. */
async function legF(): Promise<void> {
  const res = await call(VERIFY, null, { method: "POST", body: { token: V.token } });
  const cookies = sessionCookies(res);
  check(
    "RA-692f",
    res.status === 400 && res.json?.success === false && cookies.length === 0,
    `replay POST ${VERIFY} ${res.status} (expect 400); success=${String(res.json?.success)}; ` +
      `ebatt_session Set-Cookie ${cookies.length} (expect 0)`,
  );
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    console.log(
      `EBATT-692 seeded ${U.email} with sessions S1–S3 and ${V.email} with a verification token; BASE_URL=${BASE_URL}`,
    );
    await legA();
    await legB();
    await legC();
    await legD();
    await legE();
    await legF();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-692: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-692: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  RA-692 — probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
