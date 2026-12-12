/**
 * EBATT-683 (MT-P1B-S5) §8.A Runtime Acceptance — the Site persona on /ai-assistant (Sprint 1,
 * RA-683a–c) and the capability-gated tool manifest at GET /api/v1/ai/tools (Sprint 2, RA-683d–g).
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * the highest local migration (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)
 * and whose `.wrangler/state/v3/kv` was deleted first (683-amend A15: the tenant row is KV-cached).
 * The fictional test tenant fixture supplies the `kereru` rows:
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1b-persona
 *
 * Both Host values, the Kereru product/display names and its owner org are read from the
 * `tenants` rows `kereru` and `ebatt`; this file holds no host literal (683-amend A2).
 *
 * Fixture (ids prefixed `ra683-`, verified/active/`@e2e.invalid`): user `ra683-pb` with its
 * personal org `org_u_ra683-pb`, a `member`/`team` membership of the Kereru owner org (what
 * site admission needs for a non-home session) and one session on tenant `kereru` acting as that
 * org. Delete-then-insert, removed in `finally`.
 *
 * Legs (each prints `PASS  RA-683x  [Host …] — …`; exit 1 on any FAIL):
 *   RA-683a  GET /ai-assistant [kereru, session] → 200; <h1> is `<product_name> Assistant`; the
 *            body does not contain `AI Battery Assistant`.
 *   RA-683b  same response → <title> is `<product_name> Assistant | <display_name>` and has no
 *            `eBatt.ai`.
 *   RA-683c  GET /ai-assistant [ebatt, anonymous] → 200; <h1> `AI Battery Assistant`; <title>
 *            `AI Battery Assistant | eBatt.ai`; the body does not contain the Kereru product name.
 *   RA-683d  GET /api/v1/ai/tools [kereru, session] → 200; siteTenantId `kereru`; access is the
 *            one derived from the owner org's D1 row (`org` for a business owner); tools contain
 *            `searchBatteries` and every gated tool the owner's active grants enable, and no other.
 *   RA-683e  GET /api/v1/ai/tools [ebatt, anonymous] → 200; access `operator`; tools contain
 *            `estimateSystemCost` and equal RA-683d's list plus every GATED_TOOLS name (set equality).
 *   RA-683f  GET /api/v1/ai/tools [kereru, anonymous] → 200; tools equal RA-683d's (site-level).
 *   RA-683g  with an active C4 grant inserted for the Kereru owner org (`granted_by = 'ra683'`):
 *            GET /api/v1/ai/tools [kereru, anonymous] → 200; tools gain exactly the gated tools C4
 *            enables. A pre-existing C4 row FAILs the leg and nothing is written; the inserted row is
 *            deleted in `finally` by `granted_by = 'ra683'` (683-amend A10).
 *   The response carries no `capabilities` field (683-amend A9), so the legs never read one.
 *
 * Every SQL value is a fixed literal or passes `lit()` (`/^[A-Za-z0-9@._-]{1,128}$/`; runSqlite
 * cannot bind). Product names contain spaces and are compared in TypeScript, never in SQL (A6).
 * Requests use `node:http` `request()` (WHATWG fetch cannot set Host) with a user-agent and an
 * x-forwarded-for as a browser behind Cloudflare does.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { GATED_TOOLS } from "../src/lib/ai/tool-manifest";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const PAGE_PATH = "/ai-assistant";
const TOOLS_PATH = "/api/v1/ai/tools";
const HTTP_OK = 200;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, org ids). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-683-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ID = "kereru";
const EBATT_ID = "ebatt";
const DEFAULT_HEADING = "AI Battery Assistant";
const EBATT_BRAND = "eBatt.ai";

const BASE_TOOL_PROBE = "searchBatteries";
const GATED_PROBE = "estimateSystemCost";
const GRANT_C4 = "C4";
const GRANT_MARKER = "ra683";

const USER = "ra683-pb";
const PERSONAL_ORG = `org_u_${USER}`;
const SESSION = "ra683-pb-kereru-session";

interface Site {
  domain: string;
  displayName: string;
  productName: string | null;
  ownerOrgId: string | null;
}

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const asText = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

function readSite(id: string, hint: string): Site {
  const rows = runSqlite(
    `SELECT domain, display_name, product_name, owner_org_id FROM tenants WHERE id = ${lit(id)}`,
  );
  const domain = asText(rows[0]?.domain);
  const displayName = asText(rows[0]?.display_name);
  if (rows.length !== 1 || domain === null || displayName === null) {
    throw new Error(
      `local D1 has no usable tenants row ${id} — ${hint}`,
    );
  }
  return {
    domain,
    displayName,
    productName: asText(rows[0]?.product_name),
    ownerOrgId: asText(rows[0]?.owner_org_id),
  };
}

function cleanupSql(ownerOrgId: string): string {
  return `PRAGMA defer_foreign_keys = TRUE;
DELETE FROM user_sessions WHERE user_id = ${lit(USER)} OR id = ${lit(SESSION)};
DELETE FROM memberships WHERE user_id = ${lit(USER)} AND org_id IN (${lit(PERSONAL_ORG)}, ${lit(ownerOrgId)});
DELETE FROM organisations WHERE id = ${lit(PERSONAL_ORG)};
DELETE FROM users WHERE id = ${lit(USER)};`;
}

function seed(ownerOrgId: string): void {
  runSqlite(`${cleanupSql(ownerOrgId)}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${lit(USER)}, ${lit(`${USER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '683', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(PERSONAL_ORG)}, ${lit(PERSONAL_ORG)}, 'personal', ${lit(`Workspace-${USER}`)}, ${lit(USER)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(USER)}, ${lit(PERSONAL_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(USER)}, ${lit(ownerOrgId)}, 'member', 'team', 0, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${lit(SESSION)}, ${lit(USER)}, 'kereru', '2099-01-01T00:00:00.000Z', datetime('now'), 1, ${lit(ownerOrgId)});`);
}

function cleanup(ownerOrgId: string): void {
  runSqlite(cleanupSql(ownerOrgId));
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A GET with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, cookie?: string): Promise<HostResponse> {
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS, "accept-encoding": "identity", host, connection: "close",
  };
  if (cookie) headers.cookie = cookie;

  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, raw, json: parseJson(raw) });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-683 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
    .replace(/&#x27;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/** Inner text of the first `<tag …>…</tag>`, tags stripped, entities decoded, trimmed. */
function firstElementText(html: string, tag: "h1" | "title"): string | null {
  const match = html.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decodeEntities(match[1].replace(/<[^>]*>/g, "")).trim() : null;
}

const clip = (v: string): string => (v.length > DETAIL_MAX_CHARS ? `${v.slice(0, DETAIL_MAX_CHARS)}…` : v);
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string, host: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${host}] — ${detail}`);
  if (!ok) failures.push(name);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant).
 */
async function preflight(): Promise<{ kereru: Site; ebatt: Site; ownerOrgId: string; productName: string }> {
  const FIXTURE = "apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
  const migrate = "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
  const kereru = readSite(KERERU_ID, FIXTURE);
  const ebatt = readSite(EBATT_ID, migrate);
  if (kereru.productName === null) {
    throw new Error(`tenants.kereru.product_name is NULL — ${FIXTURE}`);
  }
  if (kereru.ownerOrgId === null) {
    throw new Error(`tenants.kereru.owner_org_id is NULL — ${FIXTURE}`);
  }
  const res = await probeFetch(`${BASE_URL}${PAGE_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-683 preview reachability (hostless)" });
  if (res.status !== HTTP_OK) {
    throw new Error(`GET ${BASE_URL}${PAGE_PATH} answered ${res.status}, expected 200 — is the preview running?`);
  }
  return { kereru, ebatt, ownerOrgId: kereru.ownerOrgId, productName: kereru.productName };
}

/** RA-683a/b: the Kereru host's heading and <title> come from its tenants row. */
async function kereruLegs(site: Site, productName: string): Promise<void> {
  const res = await call(PAGE_PATH, site.domain, `${NAME}=${SESSION}`);
  const h1 = firstElementText(res.raw, "h1");
  const wantH1 = `${productName} Assistant`;
  const hasDefault = res.raw.includes(DEFAULT_HEADING);
  const okA = res.status === HTTP_OK && h1 === wantH1 && !hasDefault;
  check("RA-683a", okA,
    `status ${res.status}, <h1> ${JSON.stringify(h1)} (want ${JSON.stringify(wantH1)}), ` +
    `body has "${DEFAULT_HEADING}" ${hasDefault}` + (okA ? "" : `; body ${clip(res.raw)}`), site.domain);

  const title = firstElementText(res.raw, "title");
  const wantTitle = `${productName} Assistant | ${site.displayName}`;
  const okB = res.status === HTTP_OK && title === wantTitle && !(title ?? "").includes(EBATT_BRAND);
  check("RA-683b", okB,
    `<title> ${JSON.stringify(title)} (want ${JSON.stringify(wantTitle)})`, site.domain);
}

/** RA-683c: the eBatt host keeps today's heading and title. */
async function ebattLeg(site: Site, kereruProduct: string): Promise<void> {
  const res = await call(PAGE_PATH, site.domain);
  const h1 = firstElementText(res.raw, "h1");
  const title = firstElementText(res.raw, "title");
  const wantTitle = `${DEFAULT_HEADING} | ${EBATT_BRAND}`;
  const hasKereru = res.raw.includes(kereruProduct);
  const ok = res.status === HTTP_OK && h1 === DEFAULT_HEADING && title === wantTitle && !hasKereru;
  check("RA-683c", ok,
    `status ${res.status}, <h1> ${JSON.stringify(h1)}, <title> ${JSON.stringify(title)} ` +
    `(want ${JSON.stringify(wantTitle)}), body has Kereru product name ${hasKereru}` +
    (ok ? "" : `; body ${clip(res.raw)}`), site.domain);
}

// ── Sprint 2: GET /api/v1/ai/tools (RA-683d–g) ───────────────────────────────────────────────

type Access = "operator" | "org" | "closed";

/** What loadSiteToolAccess should answer for a site owned by `ownerOrgId`, from the D1 rows (A8). */
function expectedAccess(ownerOrgId: string | null): Access {
  if (ownerOrgId === null) return "operator";
  const rows = runSqlite(`SELECT kind, status FROM organisations WHERE id = ${lit(ownerOrgId)}`);
  if (rows.length !== 1 || rows[0]?.status !== "active") return "closed";
  if (rows[0]?.kind === "operator") return "operator";
  return rows[0]?.kind === "business" ? "org" : "closed";
}

function activeGrants(ownerOrgId: string): string[] {
  return runSqlite(
    `SELECT capability FROM capability_grants WHERE org_id = ${lit(ownerOrgId)} AND status = 'active'`,
  ).map((r) => String(r.capability));
}

/** Manifest-gated names whose capability list intersects `grants`. */
function gatedEnabled(grants: readonly string[]): string[] {
  return Object.entries(GATED_TOOLS)
    .filter(([, caps]) => caps.some((c) => grants.includes(c)))
    .map(([name]) => name);
}

const uniqueSorted = (names: readonly string[]): string[] => [...new Set(names)].sort();
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((n, i) => n === b[i]);

interface ToolsReply {
  res: HostResponse;
  siteTenantId: unknown;
  access: unknown;
  tools: string[];
}

async function getTools(host: string, cookie?: string): Promise<ToolsReply> {
  const res = await call(TOOLS_PATH, host, cookie);
  const result = (res.json?.result as Record<string, unknown> | null | undefined) ?? null;
  const listed = result?.tools;
  const tools = Array.isArray(listed) ? listed.map(String) : [];
  return { res, siteTenantId: result?.siteTenantId, access: result?.access, tools };
}

const replyDetail = (r: ToolsReply): string =>
  `status ${r.res.status}, access ${JSON.stringify(r.access)}, ${r.tools.length} tools`;

/** RA-683d–g. Returns nothing; every leg records through check(). */
async function manifestLegs(kereru: Site, ebatt: Site, ownerOrgId: string): Promise<void> {
  const pbAccess = expectedAccess(ownerOrgId);
  const pbGrants = activeGrants(ownerOrgId);
  const pbGated = gatedEnabled(pbGrants);

  const d = await getTools(kereru.domain, `${NAME}=${SESSION}`);
  const lacksUngranted = Object.keys(GATED_TOOLS).every((n) => pbGated.includes(n) || !d.tools.includes(n));
  const okD = d.res.status === HTTP_OK && d.siteTenantId === KERERU_ID && d.access === pbAccess &&
    d.tools.includes(BASE_TOOL_PROBE) && !d.tools.includes(GATED_PROBE) && lacksUngranted;
  check("RA-683d", okD,
    `${replyDetail(d)} (want access ${pbAccess}, grants [${pbGrants.join(",")}]), siteTenantId ` +
    `${JSON.stringify(d.siteTenantId)}, has ${BASE_TOOL_PROBE} ${d.tools.includes(BASE_TOOL_PROBE)}, ` +
    `has ${GATED_PROBE} ${d.tools.includes(GATED_PROBE)}` + (okD ? "" : `; body ${clip(d.res.raw)}`), kereru.domain);

  const e = await getTools(ebatt.domain);
  const wantE = uniqueSorted([...d.tools, ...Object.keys(GATED_TOOLS)]);
  const okE = e.res.status === HTTP_OK && e.access === "operator" && e.tools.includes(GATED_PROBE) &&
    sameList(e.tools, wantE);
  check("RA-683e", okE,
    `${replyDetail(e)} (want operator, ${wantE.length} tools = RA-683d's + every gated name)` +
    (okE ? "" : `; body ${clip(e.res.raw)}`), ebatt.domain);

  const f = await getTools(kereru.domain);
  const okF = f.res.status === HTTP_OK && sameList(f.tools, d.tools);
  check("RA-683f", okF,
    `${replyDetail(f)}; anonymous list equals the signed-in list ${sameList(f.tools, d.tools)}` +
    (okF ? "" : `; body ${clip(f.res.raw)}`), kereru.domain);

  await grantLeg(kereru, ownerOrgId, d.tools, pbGrants);
}

/** RA-683g (A10): the list is read from data per request. Restores exactly what it found. */
async function grantLeg(kereru: Site, ownerOrgId: string, baseline: string[], grants: string[]): Promise<void> {
  const owner = lit(ownerOrgId);
  const existing = runSqlite(
    `SELECT status, granted_by FROM capability_grants WHERE org_id = ${owner} AND capability = '${GRANT_C4}'`,
  );
  if (existing.length > 0) {
    check("RA-683g", false,
      `pre-existing C4 grant; RA-683g cannot run (${JSON.stringify(existing[0])}); nothing written`, kereru.domain);
    return;
  }
  runSqlite(`INSERT INTO capability_grants (org_id, capability, status, granted_by)
VALUES (${owner}, '${GRANT_C4}', 'active', '${GRANT_MARKER}');`);
  try {
    const g = await getTools(kereru.domain);
    const want = uniqueSorted([...baseline, ...gatedEnabled([...grants, GRANT_C4])]);
    const ok = g.res.status === HTTP_OK && g.tools.includes(GATED_PROBE) && sameList(g.tools, want);
    check("RA-683g", ok,
      `${replyDetail(g)} with C4 granted (want ${want.length}, has ${GATED_PROBE} ${g.tools.includes(GATED_PROBE)})` +
      (ok ? "" : `; body ${clip(g.res.raw)}`), kereru.domain);
  } finally {
    runSqlite(`DELETE FROM capability_grants
WHERE org_id = ${owner} AND capability = '${GRANT_C4}' AND granted_by = '${GRANT_MARKER}';`);
  }
}

async function main(): Promise<void> {
  const { kereru, ebatt, ownerOrgId, productName } = await preflight();
  seed(ownerOrgId);
  console.log(`EBATT-683 seeded ${USER} (member of ${ownerOrgId}) and one kereru session; BASE_URL=${BASE_URL}`);
  try {
    await kereruLegs(kereru, productName);
    await ebattLeg(ebatt, productName);
    await manifestLegs(kereru, ebatt, ownerOrgId);
  } finally {
    cleanup(ownerOrgId);
  }
  if (failures.length > 0) {
    console.error(`EBATT-683: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-683: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-683  [Host -] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
