/**
 * EBATT-673 (MT-P1B-S2/S3) Sprint 3 §8.A Runtime Acceptance — org-scoped project routes and the
 * `/projects/[id]` page gate.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0091 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1b-org-projects
 *
 * Fixtures (ids prefixed `ra673-`, every user verified/active/`@e2e.invalid`). A, B, D, V and R are
 * `org_kereru` members with a personal org `org_u_<id>`; C owns the business org
 * `org_ra673_other` and also has a personal org; S is an `org_ebatt` admin (operator staff) with a
 * personal org; L has no membership and no personal org (creator rule). A, B, D, V, R and S are
 * homed on `ebatt` and join `org_kereru` by membership; R is homed on `kereru` so their session
 * survives the membership deletion in RA-673m. Sessions: A/B/D/V/R on tenant `kereru` acting as
 * `org_kereru`; A2 (A) on `ebatt` acting as `org_u_<A>`; B2 (B) on `ebatt` acting as
 * `org_kereru`; C on `ebatt` acting as `org_ra673_other`; S and L on `ebatt` with no stored
 * choice. Seeded projects: P_PERS (A, `ebatt`, `org_u_<A>`), P_S (S, `ebatt`, `org_u_<S>`),
 * P_DOC (A, `kereru`, `org_kereru`). P_DOC carries a `doc_register` row and a `doc_versions`
 * row whose `r2_key` (`ra673-missing-object.pdf`) is deliberately absent from local R2, so RA-673l
 * proves the download gate while the stream itself 404s. API
 * keys: K_B (tenant `kereru`, user B), K_C (tenant `ebatt`, user C); the raw keys are generated
 * per run and only their SHA-256 hex is stored.
 *
 * Legs (each prints `PASS  RA-673x  [Host …] …`; exit 1 on any FAIL):
 *   RA-673a  A POST /api/v1/projects [kereru] → 201; D1 row org_id org_kereru.
 *   RA-673b  B GET list [kereru] → 200; contains P_A, not P_PERS.
 *   RA-673c  B GET P_A [kereru] → 200, project.id P_A.
 *   RA-673d  C GET P_A [ebatt] → 404 (different business org).
 *   RA-673e  B GET P_PERS [kereru] → 404 (personal project of another user).
 *   RA-673f  A2 GET P_PERS [ebatt] → 200 (acts as the personal org).
 *   RA-673g  D (access own) GET P_A and GET list [kereru] → 404; list excludes P_A.
 *   RA-673h  V (viewer/team) GET P_A 200; PATCH name 404 + D1 unchanged; archive 404 + D1
 *            archived_at NULL; POST 403.
 *   RA-673i  B PATCH P_A name [kereru] → 200; D1 name ra673-renamed.
 *   RA-673j  B GET /projects/{P_A} page [kereru] → 200 and the HTML carries the project; C the
 *            same page [ebatt] → 404.
 *   RA-673k  L POST then GET [ebatt] → 201/200; D1 org_id IS NULL (no personal org, creator rule).
 *   RA-673m  R GET P_A 200; DELETE R's org_kereru membership; GET P_A and GET list again →
 *            404 / list excludes P_A (the session is still valid; the actor falls back to R's
 *            personal org).
 *   RA-673n  K_B GET P_A [kereru] → 200 (API key, site-owner org, no session).
 *   RA-673o  K_C GET P_A [ebatt] → 404.
 *   RA-673p  B2 GET P_A [ebatt] → 200 (the stored acting org wins over the Host, ADR-044 rule 2).
 *   RA-673q  S POST and GET list [ebatt] → 201 with D1 org_id `org_u_<S>`, never org_ebatt; the list
 *            contains P_S and the new row.
 *   RA-673l  B (team) and V (viewer/team) GET /api/v1/doc-register/<DOC>/download?projectId=P_DOC
 *            [kereru] → the read gate passes (expected 404 "Document file not found": the seeded
 *            doc_versions r2_key has no object); D (own) and C (another org) get 403. The seeded
 *            doc_versions row lets the probe tell the gate apart from the version lookup.
 *
 * Requests use `node:http` `request()` (WHATWG fetch cannot set Host) with a user-agent and an
 * x-forwarded-for as a browser behind Cloudflare does. Fixtures are delete-then-insert and removed
 * in `finally`, including every `project_contexts` row the probe's POSTs create (matched by
 * `user_id`) and the `api_keys` rows by id.
 */
import { request } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const HOST = "ebatt.ai";
const PROJECTS_PATH = "/api/v1/projects";
const projectPath = (id: string): string => `${PROJECTS_PATH}/${encodeURIComponent(id)}`;
const archivePath = (id: string): string => `${projectPath(id)}/archive`;
const pagePath = (id: string): string => `/projects/${encodeURIComponent(id)}`;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-673-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ORG = "org_kereru";
const EBATT_ORG = "org_ebatt";
const OTHER_ORG = "org_ra673_other";

const A = "ra673-a";
const B = "ra673-b";
const D = "ra673-d";
const V = "ra673-v";
const R = "ra673-r";
const C = "ra673-c";
const S = "ra673-s";
const L = "ra673-l";
/** Every fixture user; personal orgs exist for all but L. */
const USER_IDS = [A, B, D, V, R, C, S, L];
/** Fixtures that hold `org_u_<id>` (RA-673f/q depend on the scheme). */
const PERSONAL_ORG_USERS = [A, B, D, V, R, C, S];

const A_SESSION = "ra673-a-kereru-session";
const A2_SESSION = "ra673-a-ebatt-session";
const B_SESSION = "ra673-b-kereru-session";
const B2_SESSION = "ra673-b-ebatt-session";
const D_SESSION = "ra673-d-kereru-session";
const V_SESSION = "ra673-v-kereru-session";
const R_SESSION = "ra673-r-kereru-session";
const C_SESSION = "ra673-c-ebatt-session";
const S_SESSION = "ra673-s-ebatt-session";
const L_SESSION = "ra673-l-ebatt-session";

const P_PERS = "ra673-project-pers";
const P_S = "ra673-project-s";
const P_DOC = "ra673-project-doc";
const DOC = "ra673-doc";
const DOC_VERSION = "ra673-doc-v1";
/** Deliberately absent from local R2: RA-673l proves the gate, the stream then 404s. */
const DOC_R2_KEY = "ra673-missing-object.pdf";
const DOC_SHA256 = "0".repeat(64);

const KEY_B = "ra673-key-b";
const KEY_C = "ra673-key-c";

const personalOrg = (userId: string): string => `org_u_${userId}`;

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const hash = (raw: string): string => createHash("sha256").update(raw).digest("hex");
const rawKey = (): string => `ek_live_${randomBytes(32).toString("base64url")}`;

const idsSql = (): string => USER_IDS.map(lit).join(", ");
const personalOrgsSql = (): string => PERSONAL_ORG_USERS.map((id) => lit(personalOrg(id))).join(", ");

interface Fixtures { keyB: string; keyC: string }

function seed(): Fixtures {
  const users = USER_IDS.map((id) =>
    `(${lit(id)}, ${lit(`${id}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '673', 'active', ` +
    `'${id === R ? "kereru" : "ebatt"}', 'user')`).join(",\n");

  // The display name passes lit(), so it must satisfy SQL_SAFE (no spaces).
  const orgs = PERSONAL_ORG_USERS.map((id) =>
    `(${lit(personalOrg(id))}, ${lit(personalOrg(id))}, 'personal', ${lit(`Workspace-${id}`)}, ${lit(id)})`,
  );
  orgs.push(`(${lit(OTHER_ORG)}, ${lit(OTHER_ORG)}, 'business', 'RA 673 Other', NULL)`);

  const memberships: string[] = [];
  for (const id of PERSONAL_ORG_USERS) {
    memberships.push(`(${lit(id)}, ${lit(personalOrg(id))}, 'owner', 'all', 1, 'signup')`);
  }
  for (const id of [A, B, R]) {
    memberships.push(`(${lit(id)}, ${lit(KERERU_ORG)}, 'member', 'team', 0, 'operator')`);
  }
  // D holds `own` access: sees only their own org_kereru rows (RA-673g).
  memberships.push(`(${lit(D)}, ${lit(KERERU_ORG)}, 'member', 'own', 0, 'operator')`);
  memberships.push(`(${lit(V)}, ${lit(KERERU_ORG)}, 'viewer', 'team', 0, 'operator')`);
  memberships.push(`(${lit(C)}, ${lit(OTHER_ORG)}, 'owner', 'all', 1, 'signup')`);
  memberships.push(`(${lit(S)}, ${lit(EBATT_ORG)}, 'admin', 'all', 1, 'operator')`);

  const sessions = [
    [A_SESSION, A, "kereru", KERERU_ORG],
    [A2_SESSION, A, "ebatt", personalOrg(A)],
    [B_SESSION, B, "kereru", KERERU_ORG],
    [B2_SESSION, B, "ebatt", KERERU_ORG],
    [D_SESSION, D, "kereru", KERERU_ORG],
    [V_SESSION, V, "kereru", KERERU_ORG],
    [R_SESSION, R, "kereru", KERERU_ORG],
    [C_SESSION, C, "ebatt", OTHER_ORG],
    [S_SESSION, S, "ebatt", null],
    [L_SESSION, L, "ebatt", null],
  ] as const;

  const fixtures: Fixtures = { keyB: rawKey(), keyC: rawKey() };

  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_versions WHERE doc_id = ${lit(DOC)};
DELETE FROM doc_register WHERE id = ${lit(DOC)};
DELETE FROM project_contexts WHERE user_id IN (${idsSql()}) OR id IN (${lit(P_PERS)}, ${lit(P_S)}, ${lit(P_DOC)});
DELETE FROM api_keys WHERE id IN (${lit(KEY_B)}, ${lit(KEY_C)});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${personalOrgsSql()}, ${lit(OTHER_ORG)});
DELETE FROM users WHERE id IN (${idsSql()});
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES ${users};
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  ${orgs.join(",\n")};
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  ${memberships.join(",\n")};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  ${sessions.map(([sid, uid, tenant, acting]) =>
    `(${lit(sid)}, ${lit(uid)}, ${lit(tenant)}, '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${acting === null ? "NULL" : lit(acting)})`,
  ).join(",\n")};
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
VALUES
  (${lit(P_PERS)}, 'ebatt', ${lit(A)}, 'RA673 Personal Project', 'battery', NULL, 'RA673P', datetime('now'), datetime('now'), ${lit(personalOrg(A))}),
  (${lit(P_S)}, 'ebatt', ${lit(S)}, 'RA673 Staff Project', 'battery', NULL, 'RA673S', datetime('now'), datetime('now'), ${lit(personalOrg(S))}),
  (${lit(P_DOC)}, 'kereru', ${lit(A)}, 'RA673 Doc Project', 'battery', NULL, 'RA673D', datetime('now'), datetime('now'), ${lit(KERERU_ORG)});
INSERT INTO doc_register
  (id, tenant_id, project_id, doc_number, title, doc_type, originator, user_id)
VALUES
  (${lit(DOC)}, 'kereru', ${lit(P_DOC)}, 'RA673-DOC-001', 'RA673 doc', 'OTHER', 'SYSTEM', ${lit(A)});
INSERT INTO doc_versions
  (id, tenant_id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES
  (${lit(DOC_VERSION)}, 'kereru', ${lit(DOC)}, 1, ${lit(DOC_SHA256)}, ${lit(DOC_R2_KEY)}, 1,
   'ra673.pdf', 'application/pdf', ${lit(A)});
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES
  (${lit(KEY_B)}, ${lit(hash(fixtures.keyB))}, ${lit(fixtures.keyB.slice(0, 16))}, 'kereru', ${lit(B)}, 'EBATT-673 RA Kereru key'),
  (${lit(KEY_C)}, ${lit(hash(fixtures.keyC))}, ${lit(fixtures.keyC.slice(0, 16))}, 'ebatt', ${lit(C)}, 'EBATT-673 RA eBatt key');`);

  return fixtures;
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_versions WHERE doc_id = ${lit(DOC)};
DELETE FROM doc_register WHERE id = ${lit(DOC)};
DELETE FROM project_contexts WHERE user_id IN (${idsSql()}) OR id IN (${lit(P_PERS)}, ${lit(P_S)}, ${lit(P_DOC)});
DELETE FROM api_keys WHERE id IN (${lit(KEY_B)}, ${lit(KEY_C)});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${personalOrgsSql()}, ${lit(OTHER_ORG)});
DELETE FROM users WHERE id IN (${idsSql()});`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant), so an unauthenticated project list must be 401.
 */
async function preflight(): Promise<void> {
  for (const domain of [HOST, KERERU_HOST]) {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(domain)}`);
    if (tenant.length !== 1) {
      if (domain === KERERU_HOST) {
        throw new Error(
          `local D1 has no tenants row for domain ${domain} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
        );
      }
      throw new Error(
        `local D1 has no tenants row for domain ${domain} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
      );
    }
  }
  for (const org of [KERERU_ORG, EBATT_ORG]) {
    const row = runSqlite(`SELECT id FROM organisations WHERE id = ${lit(org)}`);
    if (row.length !== 1) {
      if (org === EBATT_ORG) {
        throw new Error(
          `local D1 has no ${org} organisation — apply migration 0086 (\`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\`)`,
        );
      }
      throw new Error(
        `local D1 has no ${org} organisation — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
      );
    }
  }
  const column = runSqlite(
    "SELECT COUNT(*) AS n FROM pragma_table_info('project_contexts') WHERE name = 'org_id'",
  )[0]?.n;
  if (column !== 1) {
    throw new Error(
      "local D1 project_contexts has no org_id column — apply migration 0091 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-673 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  setCookie: string[];
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions { method?: string; body?: unknown; cookie?: string; authorization?: string }

function requestHeaders(opts: CallOptions, payload: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.authorization) headers.authorization = opts.authorization;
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
        resolve({
          status: res.statusCode ?? 0,
          setCookie: res.headers["set-cookie"] ?? [],
          json: parseJson(raw),
          raw,
        });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-673 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string, host: string = HOST): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${host}] — ${detail}`);
  if (!ok) failures.push(name);
}
const cookieFor = (id: string): string => `${NAME}=${id}`;
const bearer = (raw: string): string => `Bearer ${raw}`;
const resultOf = (r: HostResponse): Record<string, unknown> | null =>
  (r.json?.result as Record<string, unknown> | null | undefined) ?? null;
const errorTypeOf = (r: HostResponse): unknown =>
  (r.json?.error as { type?: unknown } | null | undefined)?.type;
const projectIdOf = (r: HostResponse): unknown =>
  (resultOf(r)?.project as { id?: unknown } | null | undefined)?.id;
const projectNameOf = (r: HostResponse): unknown =>
  (resultOf(r)?.project as { name?: unknown } | null | undefined)?.name;
const listedProjects = (r: HostResponse): Array<{ id?: unknown }> => {
  const list = resultOf(r)?.projects;
  return Array.isArray(list) ? (list as Array<{ id?: unknown }>) : [];
};
const failed = (leg: string, host: string = HOST): void => check(leg, false, "prerequisite failed", host);
const rowOf = (sql: string): Record<string, unknown> | undefined => runSqlite(sql)[0];

/** RA-673a: A creates a project on Kereru; it belongs to org_kereru. */
async function createOrgProjectLeg(): Promise<string | null> {
  const res = await call(PROJECTS_PATH, KERERU_HOST, {
    method: "POST", body: { name: "RA673 A Project" }, cookie: cookieFor(A_SESSION),
  });
  const id = typeof projectIdOf(res) === "string" ? (projectIdOf(res) as string) : null;
  const row = id === null ? undefined : rowOf(`SELECT org_id AS org FROM project_contexts WHERE id = ${lit(id)}`);
  const ok = res.status === HTTP_CREATED && id !== null && row?.org === KERERU_ORG;
  check("RA-673a", ok,
    `POST status ${res.status}, project.id ${String(id)}, D1 org_id ${String(row?.org)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok ? id : null;
}

/** RA-673b: a teammate's list under the org contains A's project and not A's personal one. */
async function listSeesOrgLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673b", KERERU_HOST); return; }
  const res = await call(PROJECTS_PATH, KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const ids = listedProjects(res).map((row) => row.id);
  const ok = res.status === HTTP_OK && ids.includes(pA) && !ids.includes(P_PERS);
  check("RA-673b", ok,
    `GET list status ${res.status}, has P_A ${ids.includes(pA)}, has P_PERS ${ids.includes(P_PERS)}, count ${ids.length}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-673c: a teammate may read the org project by id. */
async function getOrgProjectLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673c", KERERU_HOST); return; }
  const res = await call(projectPath(pA), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const ok = res.status === HTTP_OK && projectIdOf(res) === pA;
  check("RA-673c", ok, `GET P_A status ${res.status}, project.id ${String(projectIdOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-673d: a member of another business org cannot read it. */
async function otherOrgLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673d"); return; }
  const res = await call(projectPath(pA), HOST, { cookie: cookieFor(C_SESSION) });
  const ok = res.status === HTTP_NOT_FOUND;
  check("RA-673d", ok, `C GET P_A status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-673e: a teammate cannot read another user's personal project on the same site. */
async function personalNotVisibleLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673e", KERERU_HOST); return; }
  const res = await call(projectPath(P_PERS), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const ok = res.status === HTTP_NOT_FOUND;
  check("RA-673e", ok, `B GET P_PERS status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-673f: A acting as their personal org on ebatt still reads P_PERS. */
async function personalOwnerLeg(): Promise<void> {
  const res = await call(projectPath(P_PERS), HOST, { cookie: cookieFor(A2_SESSION) });
  const ok = res.status === HTTP_OK && projectIdOf(res) === P_PERS;
  check("RA-673f", ok, `A2 GET P_PERS status ${res.status}, project.id ${String(projectIdOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-673g: access `own` sees only the caller's own rows, not a teammate's. */
async function ownAccessLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673g", KERERU_HOST); return; }
  const one = await call(projectPath(pA), KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const list = await call(PROJECTS_PATH, KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const ids = listedProjects(list).map((row) => row.id);
  const ok = one.status === HTTP_NOT_FOUND && list.status === HTTP_OK && !ids.includes(pA);
  check("RA-673g", ok,
    `D GET P_A ${one.status}; GET list ${list.status}, has P_A ${ids.includes(pA)}` +
    (ok ? "" : `; body ${clip(one.raw)} / ${clip(list.raw)}`), KERERU_HOST);
}

/** RA-673h: a viewer reads but neither renames, archives nor creates. */
async function viewerLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673h", KERERU_HOST); return; }
  const read = await call(projectPath(pA), KERERU_HOST, { cookie: cookieFor(V_SESSION) });
  const patch = await call(projectPath(pA), KERERU_HOST, {
    method: "PATCH", body: { name: "ra673-viewer" }, cookie: cookieFor(V_SESSION),
  });
  const archive = await call(archivePath(pA), KERERU_HOST, {
    method: "PATCH", body: {}, cookie: cookieFor(V_SESSION),
  });
  const create = await call(PROJECTS_PATH, KERERU_HOST, {
    method: "POST", body: { name: "RA673 viewer" }, cookie: cookieFor(V_SESSION),
  });
  const row = rowOf(`SELECT name, archived_at AS archived FROM project_contexts WHERE id = ${lit(pA)}`);
  const ok = read.status === HTTP_OK &&
    patch.status === HTTP_NOT_FOUND && row?.name === "RA673 A Project" &&
    archive.status === HTTP_NOT_FOUND && row?.archived === null &&
    create.status === HTTP_FORBIDDEN && errorTypeOf(create) === "authorization_error";
  check("RA-673h", ok,
    `V GET ${read.status}; PATCH ${patch.status} (D1 name ${String(row?.name)}); archive ${archive.status} ` +
    `(D1 archived_at ${String(row?.archived)}); POST ${create.status} type ${String(errorTypeOf(create))}` +
    (ok ? "" : `; body ${clip(patch.raw)} / ${clip(archive.raw)} / ${clip(create.raw)}`), KERERU_HOST);
}

/** RA-673i: a member may rename the org project. */
async function memberRenameLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673i", KERERU_HOST); return; }
  const res = await call(projectPath(pA), KERERU_HOST, {
    method: "PATCH", body: { name: "ra673-renamed" }, cookie: cookieFor(B_SESSION),
  });
  const row = rowOf(`SELECT name FROM project_contexts WHERE id = ${lit(pA)}`);
  const ok = res.status === HTTP_OK && projectNameOf(res) === "ra673-renamed" && row?.name === "ra673-renamed";
  check("RA-673i", ok,
    `B PATCH status ${res.status}, result.project.name ${String(projectNameOf(res))}, D1 name ${String(row?.name)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-673j: the /projects/[id] page gate is org-scoped. */
async function pageLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673j", KERERU_HOST); return; }
  const teammate = await call(pagePath(pA), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const foreign = await call(pagePath(pA), HOST, { cookie: cookieFor(C_SESSION) });
  // The name is client-rendered in some builds; the RSC payload then still carries the id.
  const carriesProject = teammate.raw.includes("ra673-renamed") || teammate.raw.includes(pA);
  const ok = teammate.status === HTTP_OK && carriesProject && foreign.status === HTTP_NOT_FOUND;
  check("RA-673j", ok,
    `B page ${teammate.status}, carries project ${carriesProject}; C page ${foreign.status}` +
    (ok ? "" : `; body ${clip(teammate.raw)}`), KERERU_HOST);
}

/** RA-673k: a user with no membership and no personal org keeps the creator rule. */
async function creatorRuleLeg(): Promise<void> {
  const created = await call(PROJECTS_PATH, HOST, {
    method: "POST", body: { name: "RA673 L Project" }, cookie: cookieFor(L_SESSION),
  });
  const id = typeof projectIdOf(created) === "string" ? (projectIdOf(created) as string) : null;
  if (id === null) {
    check("RA-673k", false, `POST status ${created.status}; body ${clip(created.raw)}`);
    return;
  }
  const read = await call(projectPath(id), HOST, { cookie: cookieFor(L_SESSION) });
  const row = rowOf(`SELECT org_id AS org FROM project_contexts WHERE id = ${lit(id)}`);
  const ok = created.status === HTTP_CREATED && read.status === HTTP_OK && row?.org === null;
  check("RA-673k", ok,
    `POST ${created.status}, GET ${read.status}, D1 org_id ${String(row?.org)}` +
    (ok ? "" : `; body ${clip(created.raw)} / ${clip(read.raw)}`));
}

/** RA-673m: a removed membership no longer grants the org's projects (the session stays valid). */
async function removedMemberLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673m", KERERU_HOST); return; }
  const before = await call(projectPath(pA), KERERU_HOST, { cookie: cookieFor(R_SESSION) });
  runSqlite(`DELETE FROM memberships WHERE user_id = ${lit(R)} AND org_id = ${lit(KERERU_ORG)};`);
  const after = await call(projectPath(pA), KERERU_HOST, { cookie: cookieFor(R_SESSION) });
  const list = await call(PROJECTS_PATH, KERERU_HOST, { cookie: cookieFor(R_SESSION) });
  const ids = listedProjects(list).map((row) => row.id);
  const ok = before.status === HTTP_OK && after.status === HTTP_NOT_FOUND &&
    list.status === HTTP_OK && !ids.includes(pA);
  check("RA-673m", ok,
    `R GET before ${before.status}; after membership delete GET ${after.status}; list ${list.status}, ` +
    `has P_A ${ids.includes(pA)}` + (ok ? "" : `; body ${clip(after.raw)} / ${clip(list.raw)}`), KERERU_HOST);
}

/** RA-673n: an API key bound to Kereru reads the org project. */
async function apiKeyOwnerOrgLeg(fixtures: Fixtures, pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673n", KERERU_HOST); return; }
  const res = await call(projectPath(pA), KERERU_HOST, { authorization: bearer(fixtures.keyB) });
  const ok = res.status === HTTP_OK && projectIdOf(res) === pA;
  check("RA-673n", ok, `K_B GET P_A status ${res.status}, project.id ${String(projectIdOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-673o: a key of an unrelated ebatt user cannot read it. */
async function apiKeyForeignLeg(fixtures: Fixtures, pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673o"); return; }
  const res = await call(projectPath(pA), HOST, { authorization: bearer(fixtures.keyC) });
  const ok = res.status === HTTP_NOT_FOUND;
  check("RA-673o", ok, `K_C GET P_A status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-673p: the session's stored acting org decides, not the Host (ADR-044 rule 2). */
async function actingOrgWinsLeg(pA: string | null): Promise<void> {
  if (pA === null) { failed("RA-673p"); return; }
  const res = await call(projectPath(pA), HOST, { cookie: cookieFor(B2_SESSION) });
  const ok = res.status === HTTP_OK && projectIdOf(res) === pA;
  check("RA-673p", ok, `B2 GET P_A status ${res.status}, project.id ${String(projectIdOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-673q: operator staff act in their personal org, never org_ebatt (A2). */
async function operatorStaffLeg(): Promise<void> {
  const created = await call(PROJECTS_PATH, HOST, {
    method: "POST", body: { name: "RA673 S Project" }, cookie: cookieFor(S_SESSION),
  });
  const id = typeof projectIdOf(created) === "string" ? (projectIdOf(created) as string) : null;
  const row = id === null ? undefined : rowOf(`SELECT org_id AS org FROM project_contexts WHERE id = ${lit(id)}`);
  const list = await call(PROJECTS_PATH, HOST, { cookie: cookieFor(S_SESSION) });
  const ids = listedProjects(list).map((row) => row.id);
  const ok = created.status === HTTP_CREATED && id !== null && row?.org === personalOrg(S) &&
    list.status === HTTP_OK && ids.includes(P_S) && ids.includes(id);
  check("RA-673q", ok,
    `S POST ${created.status}, D1 org_id ${String(row?.org)}; GET list ${list.status}, ` +
    `has P_S ${ids.includes(P_S)}, has new ${id !== null && ids.includes(id)}` +
    (ok ? "" : `; body ${clip(created.raw)} / ${clip(list.raw)}`));
}

/**
 * RA-673l: the document download route uses the org READ gate (Sprint 4).
 *
 * B (team) and V (viewer/team) reach the version/R2 lookup (expected 404 "Document file not
 * found": the seeded r2_key has no object); D (own, not the project creator) and C (another org)
 * are refused with the route's 403. Discrimination: the old creator query fails B and V, a
 * write-gate implementation fails V, and ignoring `project_access` fails D.
 */
async function downloadReadGateLeg(): Promise<void> {
  const path = `/api/v1/doc-register/${encodeURIComponent(DOC)}/download` +
    `?projectId=${encodeURIComponent(P_DOC)}`;
  const denied = (r: HostResponse): boolean =>
    r.status === HTTP_FORBIDDEN &&
    (r.json?.error as { message?: unknown } | null | undefined)?.message ===
      "Project not found or access denied";
  const passed = (r: HostResponse): boolean =>
    r.status !== HTTP_FORBIDDEN &&
    (r.json?.error as { message?: unknown } | null | undefined)?.message !==
      "Project not found or access denied";

  const b = await call(path, KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const v = await call(path, KERERU_HOST, { cookie: cookieFor(V_SESSION) });
  const d = await call(path, KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const c = await call(path, HOST, { cookie: cookieFor(C_SESSION) });

  const messageOf = (r: HostResponse): unknown =>
    (r.json?.error as { message?: unknown } | null | undefined)?.message;

  check("RA-673l", passed(b),
    `B (team) GET download ${b.status}, message ${String(messageOf(b))}` +
    (passed(b) ? "" : `; body ${clip(b.raw)}`), KERERU_HOST);
  check("RA-673l", passed(v),
    `V (viewer/team) GET download ${v.status}, message ${String(messageOf(v))}` +
    (passed(v) ? "" : `; body ${clip(v.raw)}`), KERERU_HOST);
  check("RA-673l", denied(d),
    `D (own) GET download ${d.status}, message ${String(messageOf(d))}` +
    (denied(d) ? "" : `; body ${clip(d.raw)}`), KERERU_HOST);
  check("RA-673l", denied(c),
    `C (other org) GET download ${c.status}, message ${String(messageOf(c))}` +
    (denied(c) ? "" : `; body ${clip(c.raw)}`));
}

async function main(): Promise<void> {
  await preflight();
  const fixtures = seed();
  console.log(`EBATT-673 seeded ${USER_IDS.length} users, ${PERSONAL_ORG_USERS.length} personal orgs, ` +
    `${OTHER_ORG}, 2 projects and 2 API keys; BASE_URL=${BASE_URL}`);
  try {
    const pA = await createOrgProjectLeg();
    await listSeesOrgLeg(pA);
    await getOrgProjectLeg(pA);
    await otherOrgLeg(pA);
    await personalNotVisibleLeg(pA);
    await personalOwnerLeg();
    await ownAccessLeg(pA);
    await viewerLeg(pA);
    await memberRenameLeg(pA);
    await pageLeg(pA);
    await creatorRuleLeg();
    await removedMemberLeg(pA);
    await apiKeyOwnerOrgLeg(fixtures, pA);
    await apiKeyForeignLeg(fixtures, pA);
    await actingOrgWinsLeg(pA);
    await operatorStaffLeg();
    await downloadReadGateLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-673: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-673: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-673  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
