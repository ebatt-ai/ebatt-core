/**
 * EBATT-636 §8.A Runtime Acceptance — one tenant per request (MT-P0-S1 / R7).
 *
 * Browser-free. Runs against a real opennext/workerd preview (`npm run preview`,
 * BASE_URL defaults to http://localhost:8788) whose local D1 is migrated
 * (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) and
 * then seeded from `scripts/fixtures/test-tenant.sql` (which supplies the
 * `kereru` tenant row):
 *
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-mt-p0-one-tenant.ts
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`), own fixtures only:
 *   - one admin user (id 636e0000-…, ra636-apikey@example.test, home tenant
 *     ebatt). Its sessions are deleted first and the row is INSERT OR REPLACE,
 *     so reruns are idempotent. The role plays no part in the legs; `admin`
 *     keeps the fixture representative of a real key holder.
 *   - two api_keys rows: `ak_mt636_kereru` (tenant_id 'kereru') and
 *     `ak_mt636_ebatt` (tenant_id 'ebatt'). Raw keys are generated per run and
 *     kept only in memory; the stored key_hash is their lowercase hex SHA-256
 *     (byte-equal to `hashKey`, src/lib/api-keys/generate.ts:39-44). No
 *     credential literal is committed.
 *
 * Legs (each prints `PASS  RA-636x` / `FAIL  RA-636x`; exit 1 on any FAIL):
 *   RA-636a  GET /api/v1/batteries, Kereru key, Host ebatt.ai → 403 envelope.
 *   RA-636b  same key, Host kereru.example → 200 with result.pagination.
 *   RA-636c  eBatt key, Host ebatt.ai → 200.
 *   RA-636d  eBatt key, Host kereru.example → 403.
 *   RA-636e  unknown ek_live_ key, Host ebatt.ai → 401 (invalid key unchanged).
 *   RA-636f  no credential, Host ebatt.ai → 401 (unauthenticated unchanged).
 *   RA-636g  GET /api/v1/components, Kereru key, Host ebatt.ai → 403 envelope.
 *   RA-636h  same key, Host kereru.example → 200 with result.components[].
 *   RA-636i  POST /api/v1/equipment-racks/optimize, Kereru key, Host ebatt.ai,
 *            body {} → 403 (refused before body validation, not 400).
 *   RA-636j  same key, Host kereru.example, body {} → 400 validation_error
 *            (key admitted, route reached validation).
 *   RA-636k  no credential, Host kereru.example, GET components → 200
 *            (anonymous catalogue unchanged).
 *
 * RA-636i passes since Sprint 1 (`authenticateRequestAllowAnon` propagates the
 * 403) and is kept as a regression leg; RA-636g is the leg that proves Sprint 3
 * (on the Sprint 2 tip a presented key is ignored and the read answers 200).
 *
 * RA-636b is also this probe's proof that kereru.example resolves to the
 * Kereru tenant on the preview: if the Host fell back to ebatt, RA-636b would
 * 403 (its detail prints the body) and RA-636d would pass for the wrong reason.
 *
 * Requests with an explicit Host use `node:http` `request()` (WHATWG fetch
 * forbids setting Host), following scripts/verify-ebatt-bugfix-1531-catalog-scope.ts.
 * The one hostless request (the reachability preflight) goes through `probeFetch`
 * from scripts/lib/probe-fetch.ts, so a stalled preview cannot hang it ~300 s (#557).
 * PROBE_TIMEOUT_MS bounds each request; the leg file bounds the total.
 */
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const BATTERIES_PATH = "/api/v1/batteries?limit=1";
const COMPONENTS_PATH = "/api/v1/components";
const OPTIMIZE_PATH = "/api/v1/equipment-racks/optimize";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-636-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_OK = 200;
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

const ADMIN = { id: "636e0000-0000-4000-8000-000000000001", email: "ra636-apikey@example.test" };
const KEY = { kereru: "ak_mt636_kereru", ebatt: "ak_mt636_ebatt" } as const;
const CROSS_SITE_MESSAGE = "This API key is not valid on this site.";

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const hash = (raw: string): string => createHash("sha256").update(raw).digest("hex");
const rawKey = (): string => `ek_live_${randomBytes(32).toString("base64url")}`;

/**
 * Abort with a clear message rather than letting every leg fail on a missing
 * schema or on a preview that is not answering.
 *
 * The HTTP check is hostless on purpose: Node sends its own Host (`localhost:8788`),
 * which src/lib/api/tenant.ts:162 resolves to the default `ebatt` tenant, so an
 * unauthenticated read must be 401 — the same refusal RA-636f asserts with an
 * explicit `Host: ebatt.ai`. It goes through `probeFetch` so a stalled preview
 * fails here with a named message instead of hanging a later leg (#557).
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const keys = runSqlite("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'api_keys'");
  if (keys.length !== 1) {
    throw new Error(
      "local D1 has no api_keys table — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }

  const preflightRes = await probeFetch(`${BASE_URL}/api/v1/batteries?limit=1`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-636 preview reachability (hostless)" });
  if (preflightRes.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}/api/v1/batteries?limit=1 without credentials answered ${preflightRes.status}, expected 401 — is the preview running?`,
    );
  }
}

interface Fixtures { kereru: string; ebatt: string }

function seedUser(): void {
  runSqlite(`DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${lit(ADMIN.id)}, ${lit(ADMIN.email)}, 1, 'example.test', 'business', 'RA', '636', 'active', 'ebatt', 'admin');`);
}

function seedKeys(): Fixtures {
  const fixtures = { kereru: rawKey(), ebatt: rawKey() };
  runSqlite(`DELETE FROM api_keys WHERE id IN (${lit(KEY.kereru)}, ${lit(KEY.ebatt)});
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES
  (${lit(KEY.kereru)}, ${lit(hash(fixtures.kereru))}, ${lit(fixtures.kereru.slice(0, 16))}, 'kereru', ${lit(ADMIN.id)}, 'EBATT-636 RA Kereru key'),
  (${lit(KEY.ebatt)}, ${lit(hash(fixtures.ebatt))}, ${lit(fixtures.ebatt.slice(0, 16))}, 'ebatt', ${lit(ADMIN.id)}, 'EBATT-636 RA eBatt key');`);
  return fixtures;
}

function cleanup(): void {
  runSqlite(`DELETE FROM api_keys WHERE id IN (${lit(KEY.kereru)}, ${lit(KEY.ebatt)});
DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};`);
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; authorization?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const method = opts.method ?? "GET";
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, host, connection: "close", "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.authorization) headers.authorization = opts.authorization;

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
      req.destroy(new Error(`EBATT-636 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const bearer = (raw: string): string => `Bearer ${raw}`;

async function batteryLegs(fixtures: Fixtures): Promise<void> {
  const a = await call(BATTERIES_PATH, EBATT_HOST, { authorization: bearer(fixtures.kereru) });
  const aErr = errorBody(a);
  check("RA-636a",
    a.status === 403 && a.json?.success === false && aErr.type === "authentication_error" && aErr.message === CROSS_SITE_MESSAGE,
    `Kereru key on ${EBATT_HOST}: ${a.status} ${clip(a.raw)}`);

  const b = await call(BATTERIES_PATH, KERERU_HOST, { authorization: bearer(fixtures.kereru) });
  const bPagination = resultBody(b).pagination;
  check("RA-636b",
    b.status === HTTP_OK && b.json?.success === true && typeof bPagination === "object" && bPagination !== null,
    `Kereru key on ${KERERU_HOST}: ${b.status} pagination=${typeof bPagination}` +
      (b.status === HTTP_OK ? "" : `; ${clip(b.raw)}`));

  const c = await call(BATTERIES_PATH, EBATT_HOST, { authorization: bearer(fixtures.ebatt) });
  check("RA-636c",
    c.status === HTTP_OK && c.json?.success === true,
    `eBatt key on ${EBATT_HOST}: ${c.status}` + (c.status === HTTP_OK ? "" : `; ${clip(c.raw)}`));

  const d = await call(BATTERIES_PATH, KERERU_HOST, { authorization: bearer(fixtures.ebatt) });
  check("RA-636d",
    d.status === 403,
    `eBatt key on ${KERERU_HOST}: ${d.status} ${clip(d.raw)}`);

  const e = await call(BATTERIES_PATH, EBATT_HOST, { authorization: bearer(rawKey()) });
  check("RA-636e",
    e.status === 401,
    `unknown key on ${EBATT_HOST}: ${e.status} ${clip(e.raw)}`);

  const f = await call(BATTERIES_PATH, EBATT_HOST);
  check("RA-636f",
    f.status === 401,
    `no credential on ${EBATT_HOST}: ${f.status} ${clip(f.raw)}`);
}

async function catalogueLegs(fixtures: Fixtures): Promise<void> {
  const g = await call(COMPONENTS_PATH, EBATT_HOST, { authorization: bearer(fixtures.kereru) });
  const gErr = errorBody(g);
  check("RA-636g",
    g.status === 403 && g.json?.success === false && gErr.type === "authentication_error" && gErr.message === CROSS_SITE_MESSAGE,
    `Kereru key on components at ${EBATT_HOST}: ${g.status} ${clip(g.raw)}`);

  const h = await call(COMPONENTS_PATH, KERERU_HOST, { authorization: bearer(fixtures.kereru) });
  const hComponents = resultBody(h).components;
  check("RA-636h",
    h.status === HTTP_OK && h.json?.success === true && Array.isArray(hComponents),
    `Kereru key on components at ${KERERU_HOST}: ${h.status} components=${Array.isArray(hComponents) ? hComponents.length : "n/a"}` +
      (h.status === HTTP_OK ? "" : `; ${clip(h.raw)}`));

  const i = await call(OPTIMIZE_PATH, EBATT_HOST, { method: "POST", body: {}, authorization: bearer(fixtures.kereru) });
  const iErr = errorBody(i);
  check("RA-636i",
    i.status === 403 && iErr.type === "authentication_error" && iErr.message === CROSS_SITE_MESSAGE,
    `Kereru key on optimize at ${EBATT_HOST}: ${i.status} ${clip(i.raw)}`);

  const j = await call(OPTIMIZE_PATH, KERERU_HOST, { method: "POST", body: {}, authorization: bearer(fixtures.kereru) });
  const jErr = errorBody(j);
  check("RA-636j",
    j.status === 400 && jErr.type === "validation_error",
    `Kereru key on optimize at ${KERERU_HOST}: ${j.status} type=${String(jErr.type)} ${clip(j.raw)}`);

  const k = await call(COMPONENTS_PATH, KERERU_HOST);
  check("RA-636k",
    k.status === HTTP_OK && k.json?.success === true,
    `no credential on components at ${KERERU_HOST}: ${k.status} ${clip(k.raw)}`);
}

async function main(): Promise<void> {
  await preflight();
  seedUser();
  const fixtures = seedKeys();
  try {
    console.log(`EBATT-636 seeded ${KEY.kereru} (kereru) and ${KEY.ebatt} (ebatt) for ${ADMIN.email}; BASE_URL=${BASE_URL}`);
    await batteryLegs(fixtures);
    await catalogueLegs(fixtures);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-636: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-636: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-636 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
