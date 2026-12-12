/**
 * EBATT-682 Sprints 4–5 §8.A Runtime Acceptance — a tenant answers on every host in `tenant_domains`.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0095 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) and whose local KV
 * holds no pre-0095 tenant JSON (`rm -rf .wrangler/state/v3/kv`, A10). The fictional test tenant
 * fixture supplies the `kereru` rows:
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1b-hostname
 *
 * Hosts, tenant domains, cookie domains and product names are read from D1 (migration-owned and
 * fixture-seeded rows), never asserted by literal. Seeds two ebatt-home, verified, active users through the shared
 * local-D1 handle (`runSqlite`), delete-then-insert, removed again in `finally`:
 *   PB_SIGNIN  ra682-pb-signin@e2e.invalid  org_kereru member (the EBATT-651 admission path)
 *   EB_SIGNIN  ra682-eb-signin@e2e.invalid  no membership
 *
 * Legs (each prints `PASS  RA-682x  [Host …] — …` / `FAIL …`; exit 1 on any FAIL):
 *   RA-682a  tenant_domains: every host lowercase; one primary per tenant, equal to tenants.domain;
 *            kereru has at least one alias.
 *   RA-682b  GET / on every kereru host → 200, the kereru product name in <title> (not eBatt.ai),
 *            exactly one canonical link, naming the kereru primary.
 *   RA-682c  PB_SIGNIN completes on the first kereru alias → 200, one host-only (no Domain=)
 *            HttpOnly/Secure/SameSite=Strict session cookie, session tenant 'kereru', check signed in.
 *   RA-682d  logout with that cookie on the alias (gated on c) → two clears, Max-Age=0, one host-only
 *            and one Domain=<alias>; session row inactive; check signed out.
 *   RA-682e  CORS on the alias with c's session (runs between c and d: the login token is single-use):
 *            Host = alias + Origin = kereru primary → 200; Host = kereru primary + Origin = the
 *            alias → 200; Host = alias + Origin = the ebatt primary → 403 whose message names the
 *            served host (the alias). The alias origin is sent cross-origin because the opennext
 *            preview rewrites a same-origin https Origin to http (see the e2e-runtime-acceptance.yml
 *            header), which the https-only allowlist would refuse.
 *   RA-682f  no cookie: GET on the alias → 401 naming https://<alias>/auth/login; on an unregistered
 *            Host → 401 naming the ebatt primary, never echoing the unregistered Host.
 *   RA-682g  EB_SIGNIN completes on the ebatt primary → one cookie with Domain=<ebatt cookie_domain>.
 *   RA-682h  GET / on an unregistered Host → 200, eBatt title; no tenants row written for it.
 *
 * Explicit-Host requests use `node:http` `request()` (WHATWG fetch forbids setting Host). Every
 * request sends a user-agent and an x-forwarded-for (createSession stores both); only RA-682e sends
 * an Origin.
 *
 * Not proved here: the production alias route, DNS/TLS, or 0095 applied remotely (the preview
 * strips routes; the operator checks those at the migrations gate).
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
const CHECK_PATH = "/api/auth/check";
const LOGIN_COMPLETE_PATH = "/api/auth/login/complete";
const LOGOUT_PATH = "/api/auth/logout";
const PROJECTS_PATH = "/api/v1/projects";
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
const EBATT_BRAND = "eBatt.ai";
const UNREGISTERED_HOST = "ra682-unregistered.invalid";
/** Every value interpolated into SQL must match this (ids, emails, tokens, hosts). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-682-probe", "x-forwarded-for": "127.0.0.1",
};

interface Fixture { id: string; email: string; token: string; membership: string | null }
const PB_SIGNIN: Fixture = {
  id: "ra682-pb-signin", email: "ra682-pb-signin@e2e.invalid", token: "ra682pbsignintoken", membership: "org_kereru",
};
const EB_SIGNIN: Fixture = {
  id: "ra682-eb-signin", email: "ra682-eb-signin@e2e.invalid", token: "ra682ebsignintoken", membership: null,
};
const ALL = [PB_SIGNIN, EB_SIGNIN];

interface DomainRow { host: string; tenant_id: string; is_primary: number }
interface TenantRow { id: string; domain: string; cookie_domain: string; product_name: string | null }

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

function seed(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '682', 'active', 'ebatt', 'user', ${lit(f.token)}, datetime('now', '+1 hour'))`).join(",\n");
  const memberships = ALL.filter((f) => f.membership !== null)
    .map((f) => `INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES
  (${lit(f.id)}, ${lit(f.membership!)}, 'member', 'operator');`).join("\n");
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${memberships}`);
}

function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

/** Abort with a named failure when the preview is not migrated through 0095 or not answering. */
async function preflight(): Promise<void> {
  const table = runSqlite("SELECT name FROM sqlite_master WHERE type='table' AND name='tenant_domains'");
  if (table.length !== 1) {
    throw new Error("local D1 not migrated through 0095 — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`");
  }
  if (runSqlite("SELECT id FROM organisations WHERE id='org_kereru'").length !== 1) {
    throw new Error("local D1 has no org_kereru organisation — apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)");
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-682 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`);
  }
}

interface HostResponse { status: number; setCookie: string[]; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; cookie?: string; origin?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON (HTML): legs read raw
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity", host, connection: "close" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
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
      req.destroy(new Error(`EBATT-682 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, host: string, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${host}] — ${detail}`);
  if (!ok) failures.push(name);
}
const sessionCookies = (r: HostResponse): string[] => r.setCookie.filter((c) => c.startsWith(`${NAME}=`));
const cookieValue = (c: string): string => c.slice(NAME.length + 1).split(";")[0];
const domainOf = (c: string): string | null => /;\s*Domain=([^;]+)/i.exec(c)?.[1] ?? null;
const hasAttr = (c: string, attr: string): boolean => c.split(";").some((p) => p.trim().toLowerCase() === attr.toLowerCase());
const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
const canonicalsOf = (html: string): string[] =>
  [...html.matchAll(/<link rel="canonical" href="([^"]*)"/g)].map((m) => m[1]);
const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const checkEmail = (r: HostResponse): unknown => (r.json?.user as { email?: unknown } | null | undefined)?.email;

/** RA-682a: the backfill invariants, read from D1. */
function domainsLeg(domains: DomainRow[], tenants: TenantRow[]): void {
  const problems: string[] = [];
  for (const d of domains) if (d.host !== d.host.toLowerCase()) problems.push(`${d.host} not lowercase`);
  for (const tenantId of new Set(domains.map((d) => d.tenant_id))) {
    const primaries = domains.filter((d) => d.tenant_id === tenantId && d.is_primary === 1);
    const domain = tenants.find((t) => t.id === tenantId)?.domain;
    if (primaries.length !== 1) problems.push(`${tenantId} has ${primaries.length} primaries`);
    else if (domain !== undefined && primaries[0].host !== domain) problems.push(`${tenantId} primary ${primaries[0].host} ≠ ${domain}`);
  }
  const aliases = domains.filter((d) => d.tenant_id === "kereru" && d.is_primary === 0).map((d) => d.host);
  if (aliases.length === 0) problems.push("kereru has no alias");
  check("RA-682a", problems.length === 0, "(D1)",
    `${domains.length} tenant_domains rows; kereru aliases ${aliases.join(",") || "none"}` +
    (problems.length ? `; ${problems.join("; ")}` : ""));
}

/** RA-682b: every kereru host renders the kereru brand with the primary as canonical. */
async function brandLeg(kereru: TenantRow, hosts: string[]): Promise<void> {
  const product = escapeHtml(kereru.product_name ?? "");
  const primaryUrl = `https://${kereru.domain}`;
  for (const host of hosts) {
    const r = await call("/", host);
    const title = titleOf(r.raw);
    const canonicals = canonicalsOf(r.raw);
    const ok = r.status === HTTP_OK && product !== "" && title.includes(product) && !title.includes(EBATT_BRAND) &&
      canonicals.length === 1 && canonicals[0].replace(/\/$/, "") === primaryUrl;
    check("RA-682b", ok, host, `status ${r.status}, title ${clip(title)}, canonical ${clip(canonicals)}`);
  }
}

/** RA-682c: sign-in on the alias issues one host-only session cookie. Returns the session id on PASS. */
async function aliasSignInLeg(alias: string): Promise<string | null> {
  const done = await call(LOGIN_COMPLETE_PATH, alias, { method: "POST", body: { token: PB_SIGNIN.token } });
  const cookies = sessionCookies(done);
  const c = cookies[0] ?? "";
  const id = cookies.length === 1 ? cookieValue(c) : "";
  const cookieOk = cookies.length === 1 && domainOf(c) === null &&
    hasAttr(c, "HttpOnly") && hasAttr(c, "Secure") && hasAttr(c, "SameSite=Strict");
  const tenant = SQL_SAFE.test(id)
    ? runSqlite(`SELECT tenant_id FROM user_sessions WHERE id = ${lit(id)} AND user_id = ${lit(PB_SIGNIN.id)}`)[0]?.tenant_id
    : undefined;
  const auth = id ? await call(CHECK_PATH, alias, { cookie: `${NAME}=${id}` }) : null;
  const signedIn = auth !== null && auth.status === HTTP_OK && auth.json?.authenticated === true &&
    checkEmail(auth) === PB_SIGNIN.email;
  const ok = done.status === HTTP_OK && done.json?.success === true && cookieOk && tenant === "kereru" && signedIn;
  check("RA-682c", ok, alias, `login ${done.status} success=${String(done.json?.success)}, ` +
    `cookies ${clip(cookies.map((x) => x.replace(cookieValue(x), "<id>")))}, session tenant ${String(tenant)}, ` +
    `check ${auth ? `${auth.status} authenticated=${String(auth.json?.authenticated)}` : "not sent"}` +
    (ok ? "" : `; body ${clip(done.raw)}`));
  return ok ? id : null;
}

/** RA-682d: logout on the alias clears both cookie forms and ends the session (gated on RA-682c). */
async function aliasLogoutLeg(alias: string, sessionId: string | null): Promise<void> {
  if (sessionId === null) {
    check("RA-682d", false, alias, "needs RA-682c");
    return;
  }
  const out = await call(LOGOUT_PATH, alias, { method: "POST", cookie: `${NAME}=${sessionId}` });
  const cookies = sessionCookies(out);
  const domains = cookies.map(domainOf);
  const cleared = cookies.every((c) => cookieValue(c) === "" && hasAttr(c, "Max-Age=0"));
  const forms = domains.filter((d) => d === null).length === 1 && domains.filter((d) => d === alias).length === 1;
  const active = runSqlite(`SELECT is_active FROM user_sessions WHERE id = ${lit(sessionId)}`)[0]?.is_active;
  const auth = await call(CHECK_PATH, alias, { cookie: `${NAME}=${sessionId}` });
  const ok = out.status === HTTP_OK && cookies.length === 2 && cleared && forms && active === 0 &&
    auth.status === HTTP_OK && auth.json?.authenticated === false;
  check("RA-682d", ok, alias, `logout ${out.status}, ${cookies.length} clears, domains ${clip(domains)}, ` +
    `Max-Age=0 ${String(cleared)}, session is_active ${String(active)}, check authenticated=${String(auth.json?.authenticated)}`);
}

/** RA-682e: session auth on the alias admits the primary and alias origins and refuses a foreign one. */
async function corsLeg(alias: string, primary: string, foreignOrigin: string, sessionId: string | null): Promise<void> {
  if (sessionId === null) {
    check("RA-682e", false, alias, "needs RA-682c");
    return;
  }
  const cookie = `${NAME}=${sessionId}`;
  const fromPrimary = await call(PROJECTS_PATH, alias, { cookie, origin: `https://${primary}` });
  // Cross-origin on purpose: Host = alias with Origin = alias is same-origin, and the preview rewrites it to http.
  const fromAlias = await call(PROJECTS_PATH, primary, { cookie, origin: `https://${alias}` });
  const foreign = await call(PROJECTS_PATH, alias, { cookie, origin: foreignOrigin });
  const ok = fromPrimary.status === HTTP_OK && fromAlias.status === HTTP_OK &&
    foreign.status === HTTP_FORBIDDEN && foreign.raw.includes(`only available from ${alias}.`);
  check("RA-682e", ok, alias, `Host ${alias} + Origin https://${primary} → ${fromPrimary.status}, ` +
    `Host ${primary} + Origin https://${alias} → ${fromAlias.status}, ` +
    `Host ${alias} + Origin ${foreignOrigin} → ${foreign.status}` + (ok ? "" : `; 403 body ${clip(foreign.raw)}`));
}

/** RA-682f: the 401 names the served host; an unregistered Host gets the ebatt primary, never an echo. */
async function servedHostMessageLeg(alias: string, ebatt: TenantRow): Promise<void> {
  const onAlias = await call(PROJECTS_PATH, alias);
  const onUnknown = await call(PROJECTS_PATH, UNREGISTERED_HOST);
  const ok = onAlias.status === HTTP_UNAUTHORIZED && onAlias.raw.includes(`https://${alias}/auth/login`) &&
    onUnknown.status === HTTP_UNAUTHORIZED && onUnknown.raw.includes(`https://${ebatt.domain}/auth/login`) &&
    !onUnknown.raw.includes(UNREGISTERED_HOST);
  check("RA-682f", ok, `${alias} + ${UNREGISTERED_HOST}`, `alias ${onAlias.status}, unregistered ${onUnknown.status}` +
    (ok ? "" : `; bodies ${clip(onAlias.raw)} | ${clip(onUnknown.raw)}`));
}

/** RA-682g: the home tenant keeps its Domain=<cookie_domain> cookie. */
async function homeSignInLeg(ebatt: TenantRow): Promise<void> {
  const done = await call(LOGIN_COMPLETE_PATH, ebatt.domain, { method: "POST", body: { token: EB_SIGNIN.token } });
  const cookies = sessionCookies(done);
  const ok = done.status === HTTP_OK && cookies.length === 1 && domainOf(cookies[0]) === ebatt.cookie_domain;
  check("RA-682g", ok, ebatt.domain, `login ${done.status}, ${cookies.length} session cookie(s), ` +
    `Domain=${String(cookies[0] ? domainOf(cookies[0]) : null)} (expected ${ebatt.cookie_domain})` +
    (ok ? "" : `; body ${clip(done.raw)}`));
}

/** RA-682h: an unregistered Host renders the eBatt fallback and writes nothing. */
async function unregisteredLeg(kereru: TenantRow): Promise<void> {
  const r = await call("/", UNREGISTERED_HOST);
  const title = titleOf(r.raw);
  const product = escapeHtml(kereru.product_name ?? "");
  const written = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(UNREGISTERED_HOST)}`);
  const ok = r.status === HTTP_OK && title.includes(EBATT_BRAND) && (product === "" || !title.includes(product)) &&
    written.length === 0;
  check("RA-682h", ok, UNREGISTERED_HOST, `status ${r.status}, title ${clip(title)}, tenants rows for host ${written.length}`);
}

function readState(): { domains: DomainRow[]; tenants: TenantRow[] } {
  const domains = runSqlite("SELECT host, tenant_id, is_primary FROM tenant_domains ORDER BY host") as unknown as DomainRow[];
  const tenants = runSqlite(
    "SELECT id, domain, cookie_domain, product_name FROM tenants WHERE id IN ('ebatt','ethospower','kereru')",
  ) as unknown as TenantRow[];
  return { domains, tenants };
}

async function main(): Promise<void> {
  await preflight();
  const { domains, tenants } = readState();
  const kereru = tenants.find((t) => t.id === "kereru");
  const ebatt = tenants.find((t) => t.id === "ebatt");
  if (!kereru || !ebatt) throw new Error("local D1 lacks the ebatt or kereru tenants row");
  seed();
  console.log(`EBATT-682 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  try {
    domainsLeg(domains, tenants);
    const kereruHosts = domains.filter((d) => d.tenant_id === "kereru").map((d) => d.host);
    await brandLeg(kereru, kereruHosts.length ? kereruHosts : [kereru.domain]);
    const alias = domains.filter((d) => d.tenant_id === "kereru" && d.is_primary === 0).map((d) => d.host).sort()[0];
    if (alias === undefined) {
      check("RA-682c", false, "(none)", "kereru has no alias in tenant_domains");
      check("RA-682e", false, "(none)", "kereru has no alias");
      check("RA-682d", false, "(none)", "needs RA-682c");
      check("RA-682f", false, "(none)", "kereru has no alias");
    } else {
      const sessionId = await aliasSignInLeg(alias);
      await corsLeg(alias, kereru.domain, `https://${ebatt.domain}`, sessionId);
      await aliasLogoutLeg(alias, sessionId); // RA-682d still proves the two-clear logout
      await servedHostMessageLeg(alias, ebatt);
    }
    await homeSignInLeg(ebatt);
    await unregisteredLeg(kereru);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-682 FAIL: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-682 mt-p1b-hostname: all legs PASS");
}

main().catch((error: unknown) => {
  console.error(`EBATT-682 probe error: ${error instanceof Error ? error.message : String(error)}`);
  try { cleanup(); } catch (cleanupError) { console.error(`cleanup failed: ${String(cleanupError)}`); }
  process.exit(1);
});
