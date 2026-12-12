/**
 * EBATT-681 (MT-P1B-S3) Sprints 2–6 §8.A Runtime Acceptance — org-scoped RFQ accessors and routes.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0093 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1b-org-rfqs
 *
 * Fixtures (ids prefixed `ra681-`, every user verified/active/`@e2e.invalid`). A, B, D and V are
 * `org_kereru` members (A/B `team`, D `own`, V `viewer`/`team`) and each has a personal org
 * `org_u_<id>`; C owns the business org `org_ra681_other` and also has a personal org; L has no
 * membership and no personal org (creator rule). Sessions: A, B, D and V on tenant `kereru`
 * acting as `org_kereru`; A2 (A) on `ebatt` acting as `org_u_<A>`; C on `ebatt` acting as
 * `org_ra681_other`; L on `ebatt` with no stored choice. Seeded rows: project P_A (A, `kereru`,
 * `org_kereru`), RFQ R_A (A, `org_kereru`, `draft`, `project_id` P_A, title `ra681-rfq-a`) and
 * RFQ R_PERS (A, `org_u_<A>`, `draft`), project P_C (C, `ebatt`, `org_ra681_other`) for the
 * A11 legs, and simulations S_A (A, `org_kereru`, `pending`), S_C (C, `org_ra681_other`,
 * `pending`) and S_DEL (A, `org_kereru`, `pending`, delete positive control).
 *
 * Legs (each prints `PASS  RA-681x  [Host …] …`; exit 1 on any FAIL):
 *   RA-681a  A POST /api/v1/quotes [kereru] → 201; D1 org_id of the new row is org_kereru.
 *   RA-681b  B GET R_A [kereru] → 200, result.quote.id R_A (team access).
 *   RA-681c  C GET R_A [ebatt] → 404 (another business org).
 *   RA-681d  D GET R_A [kereru] → 404 (`own` access, D is not the creator).
 *   RA-681e  B list [kereru] contains R_A and not R_PERS; D list excludes R_A.
 *   RA-681f  V GET R_A 200; PATCH 404 and D1 title unchanged; submit 404 and D1 status draft.
 *   RA-681g  B PATCH R_A title `ra681-renamed` [kereru] → 200; D1 title matches.
 *   RA-681h  A2 GET R_PERS [ebatt] → 200; B GET R_PERS [kereru] → 404.
 *   RA-681i  L POST then GET [ebatt] → 201/200; D1 org_id IS NULL (no personal org).
 *   RA-681j  V POST /api/v1/quotes [kereru] → 403.
 *   RA-681k  B GET R_A/compare [kereru] → 409 (passes the scope; R_A is a draft), D → 404,
 *            C → 404 [ebatt]; B POST R_A/match → 200, D → 404.
 *   RA-681l  B GET /projects/P_A [kereru] → 200 and the raw body contains R_A's title
 *            (`ra681-renamed` after RA-681g); the D1 title is printed in the detail.
 *   RA-681q  L POST with a foreign projectId P_C [ebatt] → 404 and no row; C POST → 201, org_id
 *            org_ra681_other (A11 gate, positive control).
 *   RA-681r  L PATCH re-point to P_C → 404, row unchanged; C PATCH re-point → 200, project_id P_C
 *            and org_id org_ra681_other (A11 re-point, 0093 A1 rule).
 *   RA-681m  B GET /api/v1/hybrid/simulations [kereru] contains S_A and not S_C; C [ebatt]
 *            contains S_C and not S_A.
 *   RA-681n  C DELETE S_A [ebatt] → 404; V DELETE S_A [kereru] → 404; S_A still present. B
 *            DELETE S_DEL [kereru] → 200 and the row is gone (A9 positive control).
 *   RA-681o  B POST /api/v1/hybrid/optimize {simulationId: S_A} [kereru] → 400 and the body
 *            names the not-completed branch; C the same [ebatt] → 404.
 *   RA-681p  B GET /api/v1/hybrid/cost-analysis?simulationId=S_A [kereru] → 400 and the body
 *            names the not-completed branch; C the same [ebatt] → 404.
 *
 * A8: any literal containing a space, JSON, path or date (`datetime('now')`) is a fixed SQL
 * literal in the template, never passed through `lit()` (`/^[A-Za-z0-9@._-]{1,128}$/`; runSqlite
 * cannot bind). Fixture titles are SQL_SAFE where they pass through `lit()`.
 *
 * Requests use `node:http` `request()` (WHATWG fetch cannot set Host) with a user-agent and an
 * x-forwarded-for as a browser behind Cloudflare does. Fixtures are delete-then-insert and removed
 * in `finally`, including every `quote_requests` row the probe's POSTs create (matched by
 * `user_id`).
 */
import { request } from "node:http";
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
const QUOTES_PATH = "/api/v1/quotes";
const quotePath = (id: string): string => `${QUOTES_PATH}/${encodeURIComponent(id)}`;
const submitPath = (id: string): string => `${quotePath(id)}/submit`;
const comparePath = (id: string): string => `${quotePath(id)}/compare`;
const matchPath = (id: string): string => `${quotePath(id)}/match`;
const pagePath = (id: string): string => `/projects/${encodeURIComponent(id)}`;
const SIMS_PATH = "/api/v1/hybrid/simulations";
const simPath = (id: string): string => `${SIMS_PATH}/${encodeURIComponent(id)}`;
const OPTIMIZE_PATH = "/api/v1/hybrid/optimize";
const COST_ANALYSIS_PATH = "/api/v1/hybrid/cost-analysis";
const costPath = (id: string): string =>
  `${COST_ANALYSIS_PATH}?simulationId=${encodeURIComponent(id)}`;
/** Prefix of the route's "not completed" message (avoids matching the em dash byte-for-byte). */
const COST_NOT_COMPLETED = "Simulation has not completed";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-681-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ORG = "org_kereru";
const EBATT_ORG = "org_ebatt";
const OTHER_ORG = "org_ra681_other";

const A = "ra681-a";
const B = "ra681-b";
const D = "ra681-d";
const V = "ra681-v";
const C = "ra681-c";
const L = "ra681-l";
/** Every fixture user; personal orgs exist for all but L. */
const USER_IDS = [A, B, D, V, C, L];
/** Fixtures that hold `org_u_<id>` (RA-681h/i depend on the scheme). */
const PERSONAL_ORG_USERS = [A, B, D, V, C];

const A_SESSION = "ra681-a-kereru-session";
const A2_SESSION = "ra681-a-ebatt-session";
const B_SESSION = "ra681-b-kereru-session";
const D_SESSION = "ra681-d-kereru-session";
const V_SESSION = "ra681-v-kereru-session";
const C_SESSION = "ra681-c-ebatt-session";
const L_SESSION = "ra681-l-ebatt-session";

const P_A = "ra681-project-a";
/** A fixed UUID (version 4, variant 8) so Zod accepts it and it matches SQL_SAFE for `lit()`. */
const P_C = "6810c000-0000-4681-8000-0000000000c1";
const R_A = "ra681-rfq-a";
const R_PERS = "ra681-rfq-pers";
const S_A = "ra681-sim-a";
const S_C = "ra681-sim-c";
/** Delete positive control: B removes this one, never S_A (RA-681n). */
const S_DEL = "ra681-sim-del";
const SIM_IDS = [S_A, S_C, S_DEL];

const personalOrg = (userId: string): string => `org_u_${userId}`;

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idsSql = (): string => USER_IDS.map(lit).join(", ");
const personalOrgsSql = (): string => PERSONAL_ORG_USERS.map((id) => lit(personalOrg(id))).join(", ");

function seed(): void {
  const users = USER_IDS.map((id) =>
    `(${lit(id)}, ${lit(`${id}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '681', 'active', ` +
    `'ebatt', 'user')`).join(",\n");

  // The display name passes lit(), so it must satisfy SQL_SAFE (no spaces).
  const orgs = PERSONAL_ORG_USERS.map((id) =>
    `(${lit(personalOrg(id))}, ${lit(personalOrg(id))}, 'personal', ${lit(`Workspace-${id}`)}, ${lit(id)})`,
  );
  orgs.push(`(${lit(OTHER_ORG)}, ${lit(OTHER_ORG)}, 'business', 'RA 681 Other', NULL)`);

  const memberships: string[] = [];
  for (const id of PERSONAL_ORG_USERS) {
    memberships.push(`(${lit(id)}, ${lit(personalOrg(id))}, 'owner', 'all', 1, 'signup')`);
  }
  for (const id of [A, B]) {
    memberships.push(`(${lit(id)}, ${lit(KERERU_ORG)}, 'member', 'team', 0, 'operator')`);
  }
  // D holds `own` access: sees only their own org_kereru rows (RA-681d/e).
  memberships.push(`(${lit(D)}, ${lit(KERERU_ORG)}, 'member', 'own', 0, 'operator')`);
  memberships.push(`(${lit(V)}, ${lit(KERERU_ORG)}, 'viewer', 'team', 0, 'operator')`);
  memberships.push(`(${lit(C)}, ${lit(OTHER_ORG)}, 'owner', 'all', 1, 'signup')`);

  const sessions = [
    [A_SESSION, A, "kereru", KERERU_ORG],
    [A2_SESSION, A, "ebatt", personalOrg(A)],
    [B_SESSION, B, "kereru", KERERU_ORG],
    [D_SESSION, D, "kereru", KERERU_ORG],
    [V_SESSION, V, "kereru", KERERU_ORG],
    [C_SESSION, C, "ebatt", OTHER_ORG],
    [L_SESSION, L, "ebatt", null],
  ] as const;

  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM quote_requests WHERE user_id IN (${idsSql()});
DELETE FROM hybrid_simulations WHERE user_id IN (${idsSql()}) OR id IN (${SIM_IDS.map(lit).join(", ")});
DELETE FROM project_contexts WHERE user_id IN (${idsSql()}) OR id IN (${lit(P_A)}, ${lit(P_C)});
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
  (${lit(P_A)}, 'kereru', ${lit(A)}, 'RA681 Project A', 'battery', NULL, 'RA681P', datetime('now'), datetime('now'), ${lit(KERERU_ORG)}),
  (${lit(P_C)}, 'ebatt', ${lit(C)}, 'RA681 Project C', 'battery', NULL, 'RA681C', datetime('now'), datetime('now'), ${lit(OTHER_ORG)});
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, project_id, org_id, created_at, updated_at)
VALUES
  (${lit(R_A)}, ${lit(A)}, ${lit(R_A)}, 'manual', 1, 'draft', ${lit(P_A)}, ${lit(KERERU_ORG)}, unixepoch(), unixepoch()),
  (${lit(R_PERS)}, ${lit(A)}, ${lit(R_PERS)}, 'manual', 1, 'draft', NULL, ${lit(personalOrg(A))}, unixepoch(), unixepoch());
INSERT INTO hybrid_simulations
  (id, user_id, topology, control_mode, latitude, seed, input_json, status, org_id, created_at)
VALUES
  (${lit(S_A)}, ${lit(A)}, 1, 1, 0, 681, '{}', 'pending', ${lit(KERERU_ORG)}, '2099-01-01 00:00:00'),
  (${lit(S_C)}, ${lit(C)}, 1, 1, 0, 681, '{}', 'pending', ${lit(OTHER_ORG)}, '2099-01-01 00:00:00'),
  (${lit(S_DEL)}, ${lit(A)}, 1, 1, 0, 681, '{}', 'pending', ${lit(KERERU_ORG)}, '2099-01-01 00:00:00');`);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM quote_requests WHERE user_id IN (${idsSql()});
DELETE FROM hybrid_simulations WHERE user_id IN (${idsSql()}) OR id IN (${SIM_IDS.map(lit).join(", ")});
DELETE FROM project_contexts WHERE user_id IN (${idsSql()}) OR id IN (${lit(P_A)}, ${lit(P_C)});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${personalOrgsSql()}, ${lit(OTHER_ORG)});
DELETE FROM users WHERE id IN (${idsSql()});`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant), so an unauthenticated quote list must be 401.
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
  const simulationColumn = runSqlite(
    "SELECT COUNT(*) AS n FROM pragma_table_info('hybrid_simulations') WHERE name = 'org_id'",
  )[0]?.n;
  const trigger = runSqlite(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name = 'quote_requests_default_org'",
  )[0]?.n;
  if (simulationColumn !== 1 || trigger !== 1) {
    throw new Error(
      "local D1 not migrated through 0093 (hybrid_simulations.org_id or quote_requests_default_org missing) — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`",
    );
  }
  const res = await probeFetch(`${BASE_URL}${QUOTES_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-681 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${QUOTES_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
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
      req.destroy(new Error(`EBATT-681 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const resultOf = (r: HostResponse): Record<string, unknown> | null =>
  (r.json?.result as Record<string, unknown> | null | undefined) ?? null;
const errorTypeOf = (r: HostResponse): unknown =>
  (r.json?.error as { type?: unknown } | null | undefined)?.type;
/** POST /quotes returns the row itself. */
const createdIdOf = (r: HostResponse): unknown => resultOf(r)?.id;
/** GET /quotes/{id} and POST …/submit return `{ quote }`. */
const quoteIdOf = (r: HostResponse): unknown =>
  (resultOf(r)?.quote as { id?: unknown } | null | undefined)?.id;
const listedQuotes = (r: HostResponse): Array<{ id?: unknown }> => {
  const list = resultOf(r)?.quotes;
  return Array.isArray(list) ? (list as Array<{ id?: unknown }>) : [];
};
const listedSimulations = (r: HostResponse): Array<{ id?: unknown }> => {
  const list = resultOf(r)?.simulations;
  return Array.isArray(list) ? (list as Array<{ id?: unknown }>) : [];
};
const rowOf = (sql: string): Record<string, unknown> | undefined => runSqlite(sql)[0];

/** RA-681a: A creates an RFQ on Kereru; it belongs to org_kereru. */
async function createOrgRfqLeg(): Promise<void> {
  const res = await call(QUOTES_PATH, KERERU_HOST, {
    method: "POST", body: { title: "ra681-created", sourceType: "manual" }, cookie: cookieFor(A_SESSION),
  });
  const id = typeof createdIdOf(res) === "string" ? (createdIdOf(res) as string) : null;
  const row = id === null ? undefined : rowOf(`SELECT org_id AS org FROM quote_requests WHERE id = ${lit(id)}`);
  const ok = res.status === HTTP_CREATED && id !== null && row?.org === KERERU_ORG;
  check("RA-681a", ok,
    `POST status ${res.status}, quote.id ${String(id)}, D1 org_id ${String(row?.org)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-681b: a teammate may read the org RFQ by id. */
async function getOrgRfqLeg(): Promise<void> {
  const res = await call(quotePath(R_A), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const ok = res.status === HTTP_OK && quoteIdOf(res) === R_A;
  check("RA-681b", ok, `B GET R_A status ${res.status}, quote.id ${String(quoteIdOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-681c: a member of another business org cannot read it. */
async function otherOrgLeg(): Promise<void> {
  const res = await call(quotePath(R_A), HOST, { cookie: cookieFor(C_SESSION) });
  const ok = res.status === HTTP_NOT_FOUND;
  check("RA-681c", ok, `C GET R_A status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-681d: access `own` does not reach a teammate's RFQ. */
async function ownAccessLeg(): Promise<void> {
  const res = await call(quotePath(R_A), KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const ok = res.status === HTTP_NOT_FOUND;
  check("RA-681d", ok, `D GET R_A status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-681e: the org list contains R_A and not A's personal RFQ; D's excludes R_A. */
async function listSeesOrgLeg(): Promise<void> {
  const teammate = await call(QUOTES_PATH, KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const own = await call(QUOTES_PATH, KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const teammateIds = listedQuotes(teammate).map((row) => row.id);
  const ownIds = listedQuotes(own).map((row) => row.id);
  const ok = teammate.status === HTTP_OK && teammateIds.includes(R_A) &&
    !teammateIds.includes(R_PERS) && own.status === HTTP_OK && !ownIds.includes(R_A);
  check("RA-681e", ok,
    `B list ${teammate.status}, has R_A ${teammateIds.includes(R_A)}, has R_PERS ${teammateIds.includes(R_PERS)}, ` +
    `count ${teammateIds.length}; D list ${own.status}, has R_A ${ownIds.includes(R_A)}` +
    (ok ? "" : `; body ${clip(teammate.raw)} / ${clip(own.raw)}`), KERERU_HOST);
}

/** RA-681f: a viewer reads but neither renames nor submits. */
async function viewerLeg(): Promise<void> {
  const read = await call(quotePath(R_A), KERERU_HOST, { cookie: cookieFor(V_SESSION) });
  const patch = await call(quotePath(R_A), KERERU_HOST, {
    method: "PATCH", body: { title: "ra681-viewer" }, cookie: cookieFor(V_SESSION),
  });
  const submit = await call(submitPath(R_A), KERERU_HOST, {
    method: "POST", cookie: cookieFor(V_SESSION),
  });
  const row = rowOf(`SELECT title, status FROM quote_requests WHERE id = ${lit(R_A)}`);
  const ok = read.status === HTTP_OK && quoteIdOf(read) === R_A &&
    patch.status === HTTP_NOT_FOUND && row?.title === R_A &&
    submit.status === HTTP_NOT_FOUND && row?.status === "draft";
  check("RA-681f", ok,
    `V GET ${read.status}; PATCH ${patch.status} (D1 title ${String(row?.title)}); ` +
    `submit ${submit.status} (D1 status ${String(row?.status)})` +
    (ok ? "" : `; body ${clip(patch.raw)} / ${clip(submit.raw)}`), KERERU_HOST);
}

/** RA-681g: a member may rename the org RFQ. */
async function memberRenameLeg(): Promise<void> {
  const res = await call(quotePath(R_A), KERERU_HOST, {
    method: "PATCH", body: { title: "ra681-renamed" }, cookie: cookieFor(B_SESSION),
  });
  const row = rowOf(`SELECT title FROM quote_requests WHERE id = ${lit(R_A)}`);
  const ok = res.status === HTTP_OK && row?.title === "ra681-renamed";
  check("RA-681g", ok,
    `B PATCH status ${res.status}, D1 title ${String(row?.title)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-681h: A acting as their personal org reads R_PERS; a Kereru teammate does not. */
async function personalOrgLeg(): Promise<void> {
  const owner = await call(quotePath(R_PERS), HOST, { cookie: cookieFor(A2_SESSION) });
  const teammate = await call(quotePath(R_PERS), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const ok = owner.status === HTTP_OK && quoteIdOf(owner) === R_PERS && teammate.status === HTTP_NOT_FOUND;
  check("RA-681h", ok,
    `A2 GET R_PERS ${owner.status}, quote.id ${String(quoteIdOf(owner))}; B GET R_PERS ${teammate.status}` +
    (ok ? "" : `; body ${clip(owner.raw)} / ${clip(teammate.raw)}`));
}

/** RA-681i: a user with no membership and no personal org keeps the creator rule. */
async function creatorRuleLeg(): Promise<void> {
  const created = await call(QUOTES_PATH, HOST, {
    method: "POST", body: { title: "ra681-rfq-l", sourceType: "manual" }, cookie: cookieFor(L_SESSION),
  });
  const id = typeof createdIdOf(created) === "string" ? (createdIdOf(created) as string) : null;
  if (id === null) {
    check("RA-681i", false, `POST status ${created.status}; body ${clip(created.raw)}`);
    return;
  }
  const read = await call(quotePath(id), HOST, { cookie: cookieFor(L_SESSION) });
  const row = rowOf(`SELECT org_id AS org FROM quote_requests WHERE id = ${lit(id)}`);
  const ok = created.status === HTTP_CREATED && read.status === HTTP_OK && row?.org === null;
  check("RA-681i", ok,
    `POST ${created.status}, GET ${read.status}, D1 org_id ${String(row?.org)}` +
    (ok ? "" : `; body ${clip(created.raw)} / ${clip(read.raw)}`));
}

/** RA-681j: a viewer cannot create an RFQ. */
async function viewerCreateLeg(): Promise<void> {
  const res = await call(QUOTES_PATH, KERERU_HOST, {
    method: "POST", body: { title: "ra681-viewer-rfq", sourceType: "manual" },
    cookie: cookieFor(V_SESSION),
  });
  const ok = res.status === HTTP_FORBIDDEN && errorTypeOf(res) === "authorization_error";
  check("RA-681j", ok, `V POST status ${res.status}, error type ${String(errorTypeOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-681q (A11): a foreign projectId is refused on POST and creates no row; the owner may attach. */
async function foreignProjectCreateLeg(): Promise<void> {
  const denied = await call(QUOTES_PATH, HOST, {
    method: "POST",
    body: { title: "ra681-plant", sourceType: "manual", projectId: P_C },
    cookie: cookieFor(L_SESSION),
  });
  const planted = rowOf(`SELECT COUNT(*) AS n FROM quote_requests WHERE project_id = ${lit(P_C)}`);

  const control = await call(QUOTES_PATH, HOST, {
    method: "POST",
    body: { title: "ra681-rfq-c", sourceType: "manual", projectId: P_C },
    cookie: cookieFor(C_SESSION),
  });
  const controlId =
    typeof createdIdOf(control) === "string" ? (createdIdOf(control) as string) : null;
  const controlRow =
    controlId === null
      ? undefined
      : rowOf(`SELECT org_id AS org FROM quote_requests WHERE id = ${lit(controlId)}`);
  const ok =
    denied.status === HTTP_NOT_FOUND &&
    Number(planted?.n) === 0 &&
    control.status === HTTP_CREATED &&
    controlRow?.org === OTHER_ORG;
  check(
    "RA-681q",
    ok,
    `L POST foreign project ${denied.status}, D1 rows on P_C ${String(planted?.n)}; ` +
      `C POST ${control.status}, D1 org_id ${String(controlRow?.org)}` +
      (ok ? "" : `; body ${clip(denied.raw)} / ${clip(control.raw)}`),
  );
}

/** RA-681r (A11): a refused re-point leaves the RFQ unchanged; the owner's re-point stamps the org. */
async function rePointProjectLeg(): Promise<void> {
  const createdL = await call(QUOTES_PATH, HOST, {
    method: "POST",
    body: { title: "ra681-rfq-l2", sourceType: "manual" },
    cookie: cookieFor(L_SESSION),
  });
  const rl2 = typeof createdIdOf(createdL) === "string" ? (createdIdOf(createdL) as string) : null;
  const denied =
    rl2 === null
      ? null
      : await call(quotePath(rl2), HOST, {
          method: "PATCH",
          body: { projectId: P_C },
          cookie: cookieFor(L_SESSION),
        });
  const lRow =
    rl2 === null
      ? undefined
      : rowOf(`SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(rl2)}`);

  const createdC = await call(QUOTES_PATH, HOST, {
    method: "POST",
    body: { title: "ra681-rfq-c2", sourceType: "manual" },
    cookie: cookieFor(C_SESSION),
  });
  const rc2 = typeof createdIdOf(createdC) === "string" ? (createdIdOf(createdC) as string) : null;
  const accepted =
    rc2 === null
      ? null
      : await call(quotePath(rc2), HOST, {
          method: "PATCH",
          body: { projectId: P_C },
          cookie: cookieFor(C_SESSION),
        });
  const cRow =
    rc2 === null
      ? undefined
      : rowOf(`SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(rc2)}`);

  const ok =
    rl2 !== null &&
    denied?.status === HTTP_NOT_FOUND &&
    lRow?.project_id === null &&
    lRow?.org_id === null &&
    rc2 !== null &&
    accepted?.status === HTTP_OK &&
    cRow?.project_id === P_C &&
    cRow?.org_id === OTHER_ORG;
  check(
    "RA-681r",
    ok,
    `L PATCH ${String(denied?.status)}, D1 project_id ${String(lRow?.project_id)} org_id ` +
      `${String(lRow?.org_id)}; C PATCH ${String(accepted?.status)}, D1 project_id ` +
      `${String(cRow?.project_id)} org_id ${String(cRow?.org_id)}` +
      (ok ? "" : `; body ${clip(denied?.raw ?? "")} / ${clip(accepted?.raw ?? "")}`),
  );
}

/** RA-681k: compare and match resolve R_A through the caller's scope (team sees, own/other org 404). */
async function readerScopeLeg(): Promise<void> {
  const bCompare = await call(comparePath(R_A), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const dCompare = await call(comparePath(R_A), KERERU_HOST, { cookie: cookieFor(D_SESSION) });
  const cCompare = await call(comparePath(R_A), HOST, { cookie: cookieFor(C_SESSION) });
  const bMatch = await call(matchPath(R_A), KERERU_HOST, {
    method: "POST", body: {}, cookie: cookieFor(B_SESSION),
  });
  const dMatch = await call(matchPath(R_A), KERERU_HOST, {
    method: "POST", body: {}, cookie: cookieFor(D_SESSION),
  });
  const ok =
    bCompare.status === HTTP_CONFLICT &&
    dCompare.status === HTTP_NOT_FOUND &&
    cCompare.status === HTTP_NOT_FOUND &&
    bMatch.status === HTTP_OK &&
    dMatch.status === HTTP_NOT_FOUND;
  check(
    "RA-681k",
    ok,
    `B compare ${bCompare.status}, D compare ${dCompare.status}, C compare ${cCompare.status}; ` +
      `B match ${bMatch.status}, D match ${dMatch.status}` +
      (ok ? "" : `; body ${clip(bCompare.raw)} / ${clip(bMatch.raw)}`),
    KERERU_HOST,
  );
}

/** RA-681l: the project page's quotes card lists the org RFQ for a teammate (R_A's title). */
async function projectQuotesCardLeg(): Promise<void> {
  const title = rowOf(`SELECT title FROM quote_requests WHERE id = ${lit(R_A)}`)?.title;
  const res = await call(pagePath(P_A), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const inBody = res.raw.includes("ra681-renamed");
  const ok = res.status === HTTP_OK && title === "ra681-renamed" && inBody;
  check(
    "RA-681l",
    ok,
    `B GET /projects/${P_A} ${res.status}, D1 title ${String(title)}, title in body ${inBody}` +
      (ok ? "" : `; body ${clip(res.raw)}`),
    KERERU_HOST,
  );
}

/** RA-681m: B's list contains the org simulation and not C's; C's mirrors it. */
async function simulationListLeg(): Promise<void> {
  const b = await call(SIMS_PATH, KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const c = await call(SIMS_PATH, HOST, { cookie: cookieFor(C_SESSION) });
  const bIds = listedSimulations(b).map((row) => row.id);
  const cIds = listedSimulations(c).map((row) => row.id);
  const ok =
    b.status === HTTP_OK &&
    bIds.includes(S_A) &&
    !bIds.includes(S_C) &&
    c.status === HTTP_OK &&
    cIds.includes(S_C) &&
    !cIds.includes(S_A);
  check(
    "RA-681m",
    ok,
    `B list ${b.status}, ids ${clip(bIds)}; C list ${c.status}, ids ${clip(cIds)}` +
      (ok ? "" : `; body ${clip(b.raw)} / ${clip(c.raw)}`),
    KERERU_HOST,
  );
}

/** RA-681n: another org and a viewer delete nothing; a teammate deletes S_DEL (A9 control). */
async function simulationDeleteLeg(): Promise<void> {
  const other = await call(simPath(S_A), HOST, { method: "DELETE", cookie: cookieFor(C_SESSION) });
  const viewer = await call(simPath(S_A), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(V_SESSION),
  });
  const survived = rowOf(`SELECT id FROM hybrid_simulations WHERE id = ${lit(S_A)}`);
  const control = await call(simPath(S_DEL), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(B_SESSION),
  });
  const removed = rowOf(`SELECT id FROM hybrid_simulations WHERE id = ${lit(S_DEL)}`);
  const ok =
    other.status === HTTP_NOT_FOUND &&
    viewer.status === HTTP_NOT_FOUND &&
    survived !== undefined &&
    control.status === HTTP_OK &&
    removed === undefined;
  check(
    "RA-681n",
    ok,
    `C DELETE S_A ${other.status}, V DELETE S_A ${viewer.status}, S_A present ${survived !== undefined}; ` +
      `B DELETE S_DEL ${control.status}, S_DEL present ${removed !== undefined}` +
      (ok ? "" : `; body ${clip(other.raw)} / ${clip(viewer.raw)} / ${clip(control.raw)}`),
    KERERU_HOST,
  );
}

/** RA-681o (A7): a teammate reaches the not-completed branch; another org gets 404. */
async function simulationOptimizeLeg(): Promise<void> {
  const b = await call(OPTIMIZE_PATH, KERERU_HOST, {
    method: "POST", body: { simulationId: S_A }, cookie: cookieFor(B_SESSION),
  });
  const c = await call(OPTIMIZE_PATH, HOST, {
    method: "POST", body: { simulationId: S_A }, cookie: cookieFor(C_SESSION),
  });
  const ok =
    b.status === HTTP_BAD_REQUEST &&
    b.raw.includes("Simulation must be completed before optimization") &&
    c.status === HTTP_NOT_FOUND;
  check(
    "RA-681o",
    ok,
    `B optimize ${b.status}; C optimize ${c.status}` +
      (ok ? "" : `; body ${clip(b.raw)} / ${clip(c.raw)}`),
    KERERU_HOST,
  );
}

/** RA-681p (A7): a teammate reaches the not-completed cost-analysis branch; another org gets 404. */
async function simulationCostAnalysisLeg(): Promise<void> {
  const b = await call(costPath(S_A), KERERU_HOST, { cookie: cookieFor(B_SESSION) });
  const c = await call(costPath(S_A), HOST, { cookie: cookieFor(C_SESSION) });
  const ok =
    b.status === HTTP_BAD_REQUEST &&
    b.raw.includes(COST_NOT_COMPLETED) &&
    c.status === HTTP_NOT_FOUND;
  check(
    "RA-681p",
    ok,
    `B cost analysis ${b.status}; C cost analysis ${c.status}` +
      (ok ? "" : `; body ${clip(b.raw)} / ${clip(c.raw)}`),
    KERERU_HOST,
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-681 seeded ${USER_IDS.length} users, ${PERSONAL_ORG_USERS.length} personal orgs, ` +
    `${OTHER_ORG}, 2 projects, 2 RFQs and ${SIM_IDS.length} simulations; BASE_URL=${BASE_URL}`);
  try {
    await createOrgRfqLeg();
    await getOrgRfqLeg();
    await otherOrgLeg();
    await ownAccessLeg();
    await listSeesOrgLeg();
    await viewerLeg();
    await memberRenameLeg();
    await personalOrgLeg();
    await creatorRuleLeg();
    await viewerCreateLeg();
    await foreignProjectCreateLeg();
    await rePointProjectLeg();
    await readerScopeLeg();
    await projectQuotesCardLeg();
    await simulationListLeg();
    await simulationDeleteLeg();
    await simulationOptimizeLeg();
    await simulationCostAnalysisLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-681: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-681: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-681  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
