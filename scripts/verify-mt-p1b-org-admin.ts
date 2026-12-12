/**
 * EBATT-669 (MT-P1B-S1) Sprint 2–6 §8.A Runtime Acceptance — the per-session acting org, the
 * switcher API, invitation acceptance plus invitee site admission (Sprint 3), the members list
 * plus invite API (Sprint 4), member change/removal plus invitation revocation (Sprint 5), and
 * the /org page's members section plus its login redirect (Sprint 6).
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0089 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1b-org-admin
 *
 * Fixtures (all ebatt-home, verified, active, `@e2e.invalid`, ids prefixed `ra669-`). Sprint 2:
 * one user with a personal org `org_ra669_vm_personal` (`owner`/`signup`) and a `member`
 * membership in `org_ra669_vendor` (kind business), plus an ebatt session. Sprint 3 adds:
 *   PB_OWNER (`ra669-pb-owner`)          `org_kereru` owner (source `operator`) — the inviter.
 *   PB_MEMBER (`ra669-pb-member`)        `org_kereru` member/own (Sprint 4).
 *   PB_ADMIN (`ra669-pb-admin`)          `org_kereru` admin/all (Sprint 4).
 *   PB_REMOVABLE (`ra669-pb-removable`)  `org_kereru` member/own, removed by RA-669n (Sprint 5).
 *   VENDOR_OWNER (`ra669-vendor-owner`)  `org_ra669_vendor` owner/all, session on tenant `ebatt`
 *                                        with `acting_org_id = 'org_ra669_vendor'` seeded (Sprint 5).
 *   INVITEE (`ra669-invitee`)            token + pending `inv_ra669_g` to `org_kereru`, member/team.
 *   NOT_INVITED (`ra669-not-invited`)    token only.
 *   EXPIRED_INVITEE (`ra669-expired-invitee`)
 *                                        token + `inv_ra669_i`, `expires_at` one day ago.
 *   WRONG_USER (`ra669-b@e2e.invalid`)   token + `inv_ra669_u` for `ra669-a@e2e.invalid` (no such user).
 *   REVOKED_INVITEE (`ra669-revoked-invitee`)
 *                                        token + `inv_ra669_v`, status `revoked`.
 * PB_OWNER, PB_MEMBER, PB_ADMIN and PB_REMOVABLE also hold sessions on tenant `kereru`
 * (`ra669-pb-*-session`), admitted there by their `org_kereru` membership (the EBATT-651
 * re-check); VENDOR_OWNER's session stores the vendor org as its acting org. Every `expires_at`
 * is produced by SQLite `datetime(...)` inside the seed SQL, never by an ISO string with `T`
 * (amendment A4). Rows are deleted first (org_invitations → memberships → user_sessions →
 * `org_u_<id>` organisations → users) and removed again in `finally`; the sign-in hook creates a
 * personal org per login fixture, so those are cleaned up explicitly, and invitations created by
 * this probe are removed by address or inviter because their ids are server-generated.
 *
 * Legs (each prints `PASS  RA-669x  [Host …] …` / `FAIL  RA-669x  [Host …] …`; exit 1 on any FAIL;
 * every request names its Host, amendment A4):
 *   RA-669a  GET /api/v1/orgs/current [ebatt.ai] → 200, result.org.kind "personal".
 *   RA-669b  PUT {orgId:"org_ra669_vendor"} → 200; GET agrees; local D1 acting_org_id set.
 *   RA-669c  PUT {orgId:"org_kereru"} (not a member) → 403; stored choice unchanged.
 *   RA-669d  GET /api/v1/orgs → two orgs, exactly one acting:true, on the vendor org.
 *   RA-669e  vendor membership deleted → GET falls back to the personal org (I2 re-validation).
 *   RA-669f  no credentials: PUT → 401.
 *   RA-669g  INVITEE completes on kereru.example → 200 + session cookie; GET current there →
 *            org_kereru, member, team; D1 membership source 'invitation', created_by PB_OWNER;
 *            inv_ra669_g accepted with accepted_by INVITEE.
 *   RA-669h  NOT_INVITED completes on the Kereru host → 200, but the session is the home one and
 *            GET current on the Kereru host → 401 (the admission change's falsifier).
 *   RA-669i  EXPIRED_INVITEE as h → GET 401; no membership; inv_ra669_i still pending.
 *   RA-669u  WRONG_USER as h → GET 401; inv_ra669_u still pending; no membership.
 *   RA-669v  REVOKED_INVITEE as h → GET 401; no membership.
 *   RA-669j  PB_OWNER POST /api/v1/orgs/current/invitations {ra669-new@e2e.invalid, member/team}
 *            [kereru.example] → 201, invitation.email echoed, emailSent false (the preview's
 *            Resend key is a dummy, so delivery is NOT proven); local D1 has one pending row
 *            invited by PB_OWNER.
 *   RA-669k  PB_OWNER GET …/members → 200, result.org.id org_kereru, the new address among the
 *            pending invitations, PB_OWNER an owner. Gated on j.
 *   RA-669l  PB_MEMBER POST …/invitations → 403 and GET …/members → 403 with the "Only an owner or
 *            admin of Kereru Power" message.
 *   RA-669m  PB_ADMIN POST {ra669-owner-try@e2e.invalid, role:"owner"} → 403 and no D1 row.
 *   RA-669x  ra669-vendor-member on ebatt.ai GET current → personal, GET …/members → 403.
 *   RA-669w  VENDOR_OWNER acting as org_ra669_vendor on ebatt.ai: PATCH/DELETE another org's
 *            member and DELETE another org's invitation → 404, and neither row changes in D1.
 *   RA-669r  PB_ADMIN DELETE the owner → 403; the owner row stays `owner`.
 *   RA-669o  pre-check: org_kereru has exactly one owner (PB_OWNER); PB_OWNER demoting self →
 *            409 with the row unchanged, then changing only its own access → 200 (A1).
 *   RA-669p  PB_OWNER PATCH PB_MEMBER {projectAccess:"team"} → 200; PB_MEMBER's GET current there
 *            reads projectAccess "team".
 *   RA-669q  PB_OWNER DELETE the invitation RA-669j created → 200; the list drops the address; a
 *            second DELETE → 404. Gated on j.
 *   RA-669n  PB_OWNER DELETE PB_REMOVABLE → 200; no D1 row; PB_REMOVABLE's GET current on the
 *            Kereru host → 401 (the EBATT-651 re-check). Last, because it removes a fixture.
 *   RA-669s  PB_OWNER GET /org [kereru.example] → 200 whose SSR HTML carries
 *            data-testid="org-members-page" and no __next-page-redirect meta.
 *   RA-669t  no cookie GET /org [kereru.example] → a redirect to
 *            /auth/login?returnTo=%2Forg either as a 3xx Location or as a 200 with the
 *            __next-page-redirect meta (the expert-reply-page-gate precedent); the status is not
 *            pinned to a literal 307.
 *   Legs b–e are gated on the previous leg; a failed prerequisite prints FAIL, never PASS.
 *
 * Requests use `node:http` `request()`, which transmits the given `host` header (WHATWG fetch
 * forbids setting it), with a user-agent and an x-forwarded-for as a browser behind Cloudflare
 * does. PUT/POST requests send `content-type: application/json` and no Origin header (same-origin
 * behaviour).
 *
 * What it does not prove: that migration 0089 is applied in PRODUCTION D1 (the deploy gate is
 * separate), real email delivery — `emailSent` reports the send outcome, and the preview's dummy
 * key makes it false (plan F4.1) — client-side browser behaviour (leg s reads SSR HTML only), or
 * the member management controls deferred to MT_P1B_S1B (amendment A6).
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
const CURRENT_PATH = "/api/v1/orgs/current";
const ORGS_PATH = "/api/v1/orgs";
const MEMBERS_PATH = "/api/v1/orgs/current/members";
const INVITATIONS_PATH = "/api/v1/orgs/current/invitations";
/** Sprint 6: the /org page and the login redirect its wrapper issues without a session cookie. */
const ORG_PAGE_PATH = "/org";
const ORG_LOGIN_TARGET = "/auth/login?returnTo=%2Forg";
const ORG_PAGE_MARKER = 'data-testid="org-members-page"';
const NEXT_REDIRECT_META = /<meta[^>]*id="__next-page-redirect"[^>]*content="[^"]*?url=([^"]*)"/i;
/** One member / one invitation of the acting org (Sprint 5). */
const memberPath = (userId: string): string => `${MEMBERS_PATH}/${encodeURIComponent(userId)}`;
const invitationPath = (id: string): string => `${INVITATIONS_PATH}/${encodeURIComponent(id)}`;
const LOGIN_COMPLETE_PATH = "/api/auth/login/complete";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-669-probe", "x-forwarded-for": "127.0.0.1",
};

const USER_ID = "ra669-vendor-member";
const EMAIL = "ra669-vendor-member@e2e.invalid";
const SESSION_ID = "ra669-vm-session-0001";
const PERSONAL_ORG = "org_ra669_vm_personal";
const VENDOR_ORG = "org_ra669_vendor";
const ORG_IDS = [PERSONAL_ORG, VENDOR_ORG];
const NOT_A_MEMBER_ORG = "org_kereru";
const OWNER_ORG = "org_kereru";

const PB_OWNER = "ra669-pb-owner";
const PB_OWNER_EMAIL = "ra669-pb-owner@e2e.invalid";
const PB_MEMBER = "ra669-pb-member";
const PB_MEMBER_EMAIL = "ra669-pb-member@e2e.invalid";
const PB_ADMIN = "ra669-pb-admin";
const PB_ADMIN_EMAIL = "ra669-pb-admin@e2e.invalid";
const PB_OWNER_SESSION = "ra669-pb-owner-session";
const PB_MEMBER_SESSION = "ra669-pb-member-session";
const PB_ADMIN_SESSION = "ra669-pb-admin-session";
const PB_REMOVABLE = "ra669-pb-removable";
const PB_REMOVABLE_EMAIL = "ra669-pb-removable@e2e.invalid";
const PB_REMOVABLE_SESSION = "ra669-pb-removable-session";
const VENDOR_OWNER = "ra669-vendor-owner";
const VENDOR_OWNER_EMAIL = "ra669-vendor-owner@e2e.invalid";
const VENDOR_OWNER_SESSION = "ra669-vo-session";
/** The address RA-669j invites, and the one RA-669m must NOT create. */
const NEW_INVITE_EMAIL = "ra669-new@e2e.invalid";
const OWNER_TRY_EMAIL = "ra669-owner-try@e2e.invalid";
const INVITEE = "ra669-invitee";
const INVITEE_EMAIL = "ra669-invitee@e2e.invalid";
const NOT_INVITED = "ra669-not-invited";
const NOT_INVITED_EMAIL = "ra669-not-invited@e2e.invalid";
const EXPIRED_INVITEE = "ra669-expired-invitee";
const EXPIRED_EMAIL = "ra669-expired-invitee@e2e.invalid";
const WRONG_USER = "ra669-b";
const WRONG_USER_EMAIL = "ra669-b@e2e.invalid";
const REVOKED_INVITEE = "ra669-revoked-invitee";
const REVOKED_EMAIL = "ra669-revoked-invitee@e2e.invalid";
/** The address RA-669u's invitation names; no user row carries it. */
const INVITED_ELSEWHERE = "ra669-a@e2e.invalid";

const INV_G = "inv_ra669_g";
const INV_I = "inv_ra669_i";
const INV_U = "inv_ra669_u";
const INV_V = "inv_ra669_v";
const INVITATION_IDS = [INV_G, INV_I, INV_U, INV_V];
/** Every login fixture: the sign-in hook creates `org_u_<id>` for each. */
const LOGIN_FIXTURES = [INVITEE, NOT_INVITED, EXPIRED_INVITEE, WRONG_USER, REVOKED_INVITEE];
const FIXTURE_USER_IDS = [USER_ID, PB_OWNER, PB_MEMBER, PB_ADMIN, PB_REMOVABLE, VENDOR_OWNER, ...LOGIN_FIXTURES];

/** A fixed 64-hex login token per fixture (SQL_SAFE, deterministic across reruns). */
const tokenFor = (userId: string): string =>
  Array.from(userId, (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("").padEnd(64, "0").slice(0, 64);

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idsSql = (): string => FIXTURE_USER_IDS.map(lit).join(", ");
const invitationsSql = (): string => INVITATION_IDS.map(lit).join(", ");
/** The fixture orgs plus the `org_u_<id>` personal orgs the sign-in hook creates for each login fixture. */
const organisationsSql = (): string =>
  [...ORG_IDS, ...LOGIN_FIXTURES.map((id) => `org_u_${id}`)].map(lit).join(", ");

function seed(): void {
  const userRows: ReadonlyArray<[string, string, string | null]> = [
    [USER_ID, EMAIL, null],
    [PB_OWNER, PB_OWNER_EMAIL, null],
    [PB_MEMBER, PB_MEMBER_EMAIL, null],
    [PB_ADMIN, PB_ADMIN_EMAIL, null],
    [PB_REMOVABLE, PB_REMOVABLE_EMAIL, null],
    [VENDOR_OWNER, VENDOR_OWNER_EMAIL, null],
    [INVITEE, INVITEE_EMAIL, tokenFor(INVITEE)],
    [NOT_INVITED, NOT_INVITED_EMAIL, tokenFor(NOT_INVITED)],
    [EXPIRED_INVITEE, EXPIRED_EMAIL, tokenFor(EXPIRED_INVITEE)],
    [WRONG_USER, WRONG_USER_EMAIL, tokenFor(WRONG_USER)],
    [REVOKED_INVITEE, REVOKED_EMAIL, tokenFor(REVOKED_INVITEE)],
  ];
  const users = userRows
    .map(([id, email, token]) => `(${lit(id)}, ${lit(email)}, 1, 'e2e.invalid', 'business', 'RA', '669', 'active', 'ebatt', 'user', ` +
      `${token === null ? "NULL, NULL" : `${lit(token)}, datetime('now', '+1 hour')`})`)
    .join(",\n");

  runSqlite(`DELETE FROM org_invitations WHERE email IN (${lit(NEW_INVITE_EMAIL)}, ${lit(OWNER_TRY_EMAIL)}) OR invited_by IN (${idsSql()});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${organisationsSql()});
DELETE FROM users WHERE id IN (${idsSql()});
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
INSERT OR REPLACE INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(PERSONAL_ORG)}, ${lit(PERSONAL_ORG)}, 'personal', 'Personal workspace', ${lit(USER_ID)}),
  (${lit(VENDOR_ORG)}, ${lit(VENDOR_ORG)}, 'business', 'RA 669 Vendor', NULL);
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${lit(SESSION_ID)}, ${lit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
       (${lit(PB_OWNER_SESSION)}, ${lit(PB_OWNER)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
       (${lit(PB_MEMBER_SESSION)}, ${lit(PB_MEMBER)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
       (${lit(PB_ADMIN_SESSION)}, ${lit(PB_ADMIN)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
       (${lit(PB_REMOVABLE_SESSION)}, ${lit(PB_REMOVABLE)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL),
       (${lit(VENDOR_OWNER_SESSION)}, ${lit(VENDOR_OWNER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(VENDOR_ORG)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(USER_ID)}, ${lit(PERSONAL_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(USER_ID)}, ${lit(VENDOR_ORG)}, 'member', 'own', 0, 'operator'),
  (${lit(PB_OWNER)}, ${lit(OWNER_ORG)}, 'owner', 'all', 1, 'operator'),
  (${lit(PB_MEMBER)}, ${lit(OWNER_ORG)}, 'member', 'own', 0, 'operator'),
  (${lit(PB_ADMIN)}, ${lit(OWNER_ORG)}, 'admin', 'all', 1, 'operator'),
  (${lit(PB_REMOVABLE)}, ${lit(OWNER_ORG)}, 'member', 'own', 0, 'operator'),
  (${lit(VENDOR_OWNER)}, ${lit(VENDOR_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at) VALUES
  (${lit(INV_G)}, ${lit(OWNER_ORG)}, ${lit(INVITEE_EMAIL)}, 'member', 'team', 'pending',
   ${lit(PB_OWNER)}, datetime('now', '+14 days')),
  (${lit(INV_I)}, ${lit(OWNER_ORG)}, ${lit(EXPIRED_EMAIL)}, 'member', 'own', 'pending',
   ${lit(PB_OWNER)}, datetime('now', '-1 day')),
  (${lit(INV_U)}, ${lit(OWNER_ORG)}, ${lit(INVITED_ELSEWHERE)}, 'member', 'own', 'pending',
   ${lit(PB_OWNER)}, datetime('now', '+14 days')),
  (${lit(INV_V)}, ${lit(OWNER_ORG)}, ${lit(REVOKED_EMAIL)}, 'member', 'own', 'revoked',
   ${lit(PB_OWNER)}, datetime('now', '+14 days'));`);
}

function cleanup(): void {
  runSqlite(`DELETE FROM org_invitations WHERE id IN (${invitationsSql()}) OR email IN (${lit(NEW_INVITE_EMAIL)}, ${lit(OWNER_TRY_EMAIL)}) OR invited_by IN (${idsSql()});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${organisationsSql()});
DELETE FROM users WHERE id IN (${idsSql()});`);
}

/** The stored acting org of the fixture session, or undefined. */
function storedActingOrg(): unknown {
  return runSqlite(`SELECT acting_org_id AS a FROM user_sessions WHERE id = ${lit(SESSION_ID)}`)[0]?.a;
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant), so an unauthenticated current read must be 401.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
    );
  }
  const org = runSqlite("SELECT id FROM organisations WHERE id = 'org_ebatt'");
  if (org.length !== 1) {
    throw new Error(
      "local D1 has no org_ebatt organisation — apply migration 0086 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  const column = runSqlite(
    "SELECT COUNT(*) AS n FROM pragma_table_info('user_sessions') WHERE name = 'acting_org_id'",
  )[0]?.n;
  if (column !== 1) {
    throw new Error(
      "local D1 user_sessions has no acting_org_id column — apply migration 0089 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  const kereru = runSqlite(
    "SELECT id, owner_org_id AS owner FROM tenants WHERE id = 'kereru'",
  )[0];
  if (kereru?.owner !== OWNER_ORG) {
    throw new Error(
      `local D1 tenants.kereru.owner_org_id is ${String(kereru?.owner)} — expected ${OWNER_ORG}; apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)`,
    );
  }
  const invitations = runSqlite(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'org_invitations'",
  );
  if (invitations.length !== 1) {
    throw new Error(
      "local D1 has no org_invitations table — apply migration 0089 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  const res = await probeFetch(`${BASE_URL}${CURRENT_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-669 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${CURRENT_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  setCookie: string[];
  /** `Location` header when present (Sprint 6's redirect leg); existing legs ignore it. */
  location: string | null;
  json: Record<string, unknown> | null;
  raw: string;
}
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
        resolve({
          status: res.statusCode ?? 0,
          setCookie: res.headers["set-cookie"] ?? [],
          location: res.headers.location ?? null,
          json: parseJson(raw),
          raw,
        });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-669 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const orgIdOf = (r: HostResponse): unknown =>
  (resultOf(r)?.org as { id?: unknown } | null | undefined)?.id;
const orgKindOf = (r: HostResponse): unknown =>
  (resultOf(r)?.org as { kind?: unknown } | null | undefined)?.kind;
const membershipRoleOf = (r: HostResponse): unknown => resultOf(r)?.membershipRole;
const projectAccessOf = (r: HostResponse): unknown => resultOf(r)?.projectAccess;
/** A dependent leg whose prerequisite failed: always FAIL, naming the leg itself. */
const failed = (leg: string, host: string = HOST): void => check(leg, false, "prerequisite failed", host);

/** The session id of the first session Set-Cookie the completion answered with, if any. */
function sessionCookieOf(res: HostResponse): string | null {
  for (const header of res.setCookie) {
    const id = new RegExp(`(?:^|;\\s*)${NAME}=([^;]+)`).exec(header)?.[1];
    if (id) return id;
  }
  return null;
}

/** RA-669a: with no stored choice the actor is the personal org. Returns whether it passed. */
async function defaultOrgLeg(): Promise<boolean> {
  const res = await call(CURRENT_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const ok = res.status === HTTP_OK && res.json?.success === true && orgKindOf(res) === "personal";
  check("RA-669a", ok, `GET current status ${res.status}, org.kind=${String(orgKindOf(res))}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
  return ok;
}

/** RA-669b: switching to a member org persists in the session and is re-read. */
async function switchLeg(aPassed: boolean): Promise<boolean> {
  if (!aPassed) {
    failed("RA-669b");
    return false;
  }
  const put = await call(CURRENT_PATH, HOST,
    { method: "PUT", body: { orgId: VENDOR_ORG }, cookie: cookieFor(SESSION_ID) });
  const get = await call(CURRENT_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const stored = storedActingOrg();
  const ok = put.status === HTTP_OK && orgIdOf(put) === VENDOR_ORG &&
    get.status === HTTP_OK && orgIdOf(get) === VENDOR_ORG && stored === VENDOR_ORG;
  check("RA-669b", ok, `PUT status ${put.status}, result.org.id=${String(orgIdOf(put))}; ` +
    `GET current org.id=${String(orgIdOf(get))}; user_sessions.acting_org_id=${String(stored)}` +
    (ok ? "" : `; PUT body ${clip(put.raw)}`));
  return ok;
}

/** RA-669c: a non-member org is refused with 403 and the stored choice is unchanged. */
async function nonMemberLeg(bPassed: boolean): Promise<boolean> {
  if (!bPassed) {
    failed("RA-669c");
    return false;
  }
  const put = await call(CURRENT_PATH, HOST,
    { method: "PUT", body: { orgId: NOT_A_MEMBER_ORG }, cookie: cookieFor(SESSION_ID) });
  const get = await call(CURRENT_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const ok = put.status === HTTP_FORBIDDEN && orgIdOf(get) === VENDOR_ORG;
  check("RA-669c", ok, `PUT non-member status ${put.status}; GET current org.id=${String(orgIdOf(get))}` +
    (ok ? "" : `; body ${clip(put.raw)}`));
  return ok;
}

/** RA-669d: the list carries exactly the two memberships with one acting flag. */
async function listLeg(cPassed: boolean): Promise<boolean> {
  if (!cPassed) {
    failed("RA-669d");
    return false;
  }
  const res = await call(ORGS_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const list = resultOf(res)?.orgs;
  const rows = Array.isArray(list) ? (list as Array<{ org?: { id?: unknown }; acting?: unknown }>) : [];
  const acting = rows.filter((row) => row.acting === true);
  const ok = res.status === HTTP_OK && rows.length === 2 && acting.length === 1 &&
    acting[0]?.org?.id === VENDOR_ORG;
  check("RA-669d", ok, `GET orgs status ${res.status}, count ${rows.length}, ` +
    `acting ${acting.length}${acting[0] ? ` (${String(acting[0].org?.id)})` : ""}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
  return ok;
}

/**
 * RA-669e: a removed membership invalidates the stored choice on the next read (I2). Deletes only
 * this user's vendor membership: VENDOR_OWNER's owner row is RA-669w's fixture, and 5.6 requires w
 * to be independent of legs a–e.
 */
async function removedMembershipLeg(dPassed: boolean): Promise<boolean> {
  if (!dPassed) {
    failed("RA-669e");
    return false;
  }
  runSqlite(`DELETE FROM memberships WHERE user_id = ${lit(USER_ID)} AND org_id = ${lit(VENDOR_ORG)};`);
  const stored = storedActingOrg();
  const res = await call(CURRENT_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const ok = res.status === HTTP_OK && orgKindOf(res) === "personal";
  check("RA-669e", ok, `after membership delete GET current org.kind=${String(orgKindOf(res))}, ` +
    `stored acting_org_id still ${String(stored)}` + (ok ? "" : `; body ${clip(res.raw)}`));
  return ok;
}

/** RA-669f: a request with no credentials is refused before any body handling. */
async function unauthenticatedLeg(): Promise<boolean> {
  const res = await call(CURRENT_PATH, HOST, { method: "PUT", body: { orgId: null } });
  const ok = res.status === HTTP_UNAUTHORIZED;
  check("RA-669f", ok, `PUT current without credentials status ${res.status}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
  return ok;
}

interface MembershipRow { role?: unknown; project_access?: unknown; source?: unknown; created_by?: unknown }

/** The fixture's membership of an org from local D1, or undefined. */
function membershipRow(userId: string, orgId: string = OWNER_ORG): MembershipRow | undefined {
  return runSqlite(
    `SELECT role, project_access, source, created_by FROM memberships ` +
    `WHERE user_id = ${lit(userId)} AND org_id = ${lit(orgId)}`,
  )[0] as MembershipRow | undefined;
}

/** The invitation's stored status and accepted_by from local D1, or undefined. */
function invitationRow(id: string): { status?: unknown; accepted_by?: unknown } | undefined {
  return runSqlite(`SELECT status, accepted_by FROM org_invitations WHERE id = ${lit(id)}`)[0] as
    { status?: unknown; accepted_by?: unknown } | undefined;
}

interface Completion {
  complete: HostResponse;
  cookie: string | null;
  current: HostResponse | null;
}

/** Completes a fixture's seeded magic link on the Kereru host, then reads current with its cookie there. */
async function completeOnKereru(userId: string): Promise<Completion> {
  const complete = await call(LOGIN_COMPLETE_PATH, KERERU_HOST,
    { method: "POST", body: { token: tokenFor(userId) } });
  const cookie = sessionCookieOf(complete);
  const current = cookie === null ? null : await call(CURRENT_PATH, KERERU_HOST, { cookie: cookieFor(cookie) });
  return { complete, cookie, current };
}

/**
 * RA-669g: the invitee is admitted on the Kereru host, the hook accepts the invitation and the
 * session then resolves the Kereru org with the invited role and access.
 */
async function inviteeAcceptedLeg(): Promise<boolean> {
  const run = await completeOnKereru(INVITEE);
  const current = run.current;
  const membership = membershipRow(INVITEE);
  const invitation = invitationRow(INV_G);
  const ok = run.complete.status === HTTP_OK && run.cookie !== null &&
    current !== null && current.status === HTTP_OK && orgIdOf(current) === OWNER_ORG &&
    membershipRoleOf(current) === "member" && projectAccessOf(current) === "team" &&
    membership?.source === "invitation" && membership?.created_by === PB_OWNER &&
    invitation?.status === "accepted" && invitation?.accepted_by === INVITEE;
  check("RA-669g", ok,
    `complete ${run.complete.status}, cookie ${run.cookie ? "yes" : "no"}; ` +
    `GET current ${current?.status ?? "not run"}, org.id=${current ? String(orgIdOf(current)) : "-"}, ` +
    `role=${current ? String(membershipRoleOf(current)) : "-"}, access=${current ? String(projectAccessOf(current)) : "-"}; ` +
    `D1 membership ${String(membership?.source)}/created_by ${String(membership?.created_by)}; ` +
    `invitation ${String(invitation?.status)}/accepted_by ${String(invitation?.accepted_by)}` +
    (ok ? "" : `; body ${clip(current?.raw ?? run.complete.raw)}`), KERERU_HOST);
  return ok;
}

/**
 * RA-669h, i, u, v: the account completes a valid magic link (200, home session) but is not
 * admitted on the Kereru host — GET current there is 401 and no Kereru membership exists.
 * `pendingInvitation` names the invitation that must still be `pending` (i, u).
 */
async function refusedOnKereruLeg(
  leg: string, userId: string, pendingInvitation?: string,
): Promise<boolean> {
  const run = await completeOnKereru(userId);
  const membership = membershipRow(userId);
  const invitation = pendingInvitation === undefined ? undefined : invitationRow(pendingInvitation);
  const ok = run.complete.status === HTTP_OK && run.cookie !== null &&
    run.current !== null && run.current.status === HTTP_UNAUTHORIZED &&
    membership === undefined &&
    (pendingInvitation === undefined || invitation?.status === "pending");
  check(leg, ok,
    `complete ${run.complete.status}, cookie ${run.cookie ? "yes" : "no"}; ` +
    `GET current on Kereru ${run.current?.status ?? "not run"}; ` +
    `D1 membership ${membership === undefined ? "absent" : "present"}` +
    (pendingInvitation === undefined ? "" : `; invitation ${String(invitation?.status)}`) +
    (ok ? "" : `; body ${clip(run.current?.raw ?? run.complete.raw)}`), KERERU_HOST);
  return ok;
}

interface StoredInvitation {
  id?: unknown;
  status?: unknown;
  invited_by?: unknown;
}

/** The Kereru org's invitations for one address, from local D1. */
function storedInvitationsFor(email: string): StoredInvitation[] {
  return runSqlite(
    `SELECT id, status, invited_by FROM org_invitations ` +
    `WHERE org_id = ${lit(OWNER_ORG)} AND email = ${lit(email)}`,
  ) as StoredInvitation[];
}

interface MemberListRow { userId?: unknown; role?: unknown }
interface InvitationListRow { email?: unknown }

/**
 * RA-669j: a Kereru owner invites an address. 201, the address echoed, `emailSent` false (the
 * preview's Resend key is the workflow's dummy, so delivery is not proven — plan F4.1), and one
 * pending D1 row invited by PB_OWNER.
 */
interface InviteLegResult { passed: boolean; invitationId: string | null }

async function inviteLeg(): Promise<InviteLegResult> {
  const res = await call(INVITATIONS_PATH, KERERU_HOST, {
    method: "POST",
    body: { email: NEW_INVITE_EMAIL, role: "member", projectAccess: "team" },
    cookie: cookieFor(PB_OWNER_SESSION),
  });
  const result = resultOf(res);
  const invitation = result?.invitation as { id?: unknown; email?: unknown } | undefined;
  const pending = storedInvitationsFor(NEW_INVITE_EMAIL).filter((row) => row.status === "pending");
  const emailSent = result?.emailSent;
  const ok = res.status === HTTP_CREATED && res.json?.success === true &&
    invitation?.email === NEW_INVITE_EMAIL && emailSent === false &&
    pending.length === 1 && pending[0]?.invited_by === PB_OWNER;
  check("RA-669j", ok,
    `POST invitations status ${res.status}, invitation.email=${String(invitation?.email)}, ` +
    `emailSent=${String(emailSent)}; D1 pending rows ${pending.length}, ` +
    `invited_by ${String(pending[0]?.invited_by)}` +
    (emailSent === false ? "; emailSent false: the preview's Resend key is a dummy; delivery not proven" : "") +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  const invitationId = typeof invitation?.id === "string" ? invitation.id : null;
  return { passed: ok, invitationId };
}

/** RA-669k: the owner's members list carries the new pending invitation and the owner. */
async function membersListLeg(jPassed: boolean): Promise<boolean> {
  if (!jPassed) {
    failed("RA-669k", KERERU_HOST);
    return false;
  }
  const res = await call(MEMBERS_PATH, KERERU_HOST, { cookie: cookieFor(PB_OWNER_SESSION) });
  const result = resultOf(res);
  const members = Array.isArray(result?.members) ? (result.members as MemberListRow[]) : [];
  const invitations = Array.isArray(result?.invitations) ? (result.invitations as InvitationListRow[]) : [];
  const owner = members.find((row) => row.userId === PB_OWNER);
  const ok = res.status === HTTP_OK && orgIdOf(res) === OWNER_ORG &&
    invitations.some((row) => row.email === NEW_INVITE_EMAIL) && owner?.role === "owner";
  check("RA-669k", ok,
    `GET members status ${res.status}, org.id=${String(orgIdOf(res))}, members ${members.length}, ` +
    `pending invitations ${invitations.length}, PB_OWNER role=${String(owner?.role)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669l: a plain member is refused on both the invite and the list route. */
async function memberRefusedLeg(): Promise<boolean> {
  const post = await call(INVITATIONS_PATH, KERERU_HOST, {
    method: "POST",
    body: { email: NEW_INVITE_EMAIL, role: "member", projectAccess: "team" },
    cookie: cookieFor(PB_MEMBER_SESSION),
  });
  const list = await call(MEMBERS_PATH, KERERU_HOST, { cookie: cookieFor(PB_MEMBER_SESSION) });
  const message = (list.json?.error as { message?: unknown } | undefined)?.message;
  const ok = post.status === HTTP_FORBIDDEN && list.status === HTTP_FORBIDDEN &&
    typeof message === "string" && message.includes("Only an owner or admin of Kereru Power");
  check("RA-669l", ok,
    `PB_MEMBER POST invitations ${post.status}, GET members ${list.status}, ` +
    `message ${JSON.stringify(message)}` + (ok ? "" : `; body ${clip(list.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669m: an admin may not grant the owner role, and nothing is written. */
async function adminOwnerGrantLeg(): Promise<boolean> {
  const res = await call(INVITATIONS_PATH, KERERU_HOST, {
    method: "POST",
    body: { email: OWNER_TRY_EMAIL, role: "owner" },
    cookie: cookieFor(PB_ADMIN_SESSION),
  });
  const rows = storedInvitationsFor(OWNER_TRY_EMAIL);
  const ok = res.status === HTTP_FORBIDDEN && rows.length === 0;
  check("RA-669m", ok,
    `PB_ADMIN POST owner grant ${res.status}; D1 rows for the address ${rows.length}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669x: a user acting as their personal org cannot list members. */
async function personalOrgCannotListLeg(): Promise<boolean> {
  const current = await call(CURRENT_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const list = await call(MEMBERS_PATH, HOST, { cookie: cookieFor(SESSION_ID) });
  const ok = current.status === HTTP_OK && orgKindOf(current) === "personal" &&
    list.status === HTTP_FORBIDDEN;
  check("RA-669x", ok,
    `GET current status ${current.status}, org.kind=${String(orgKindOf(current))}; ` +
    `GET members ${list.status}` + (ok ? "" : `; body ${clip(list.raw)}`));
  return ok;
}


/** Where a redirect target points, compared by pathname+search so a literal 307 is never pinned. */
function resolvesTo(location: string | null, target: string): boolean {
  if (!location) return false;
  const url = new URL(location, BASE_URL);
  return url.pathname + url.search === target;
}

/** The meta-refresh redirect form opennext may stream instead of a 3xx. */
function metaRedirectOf(raw: string): string | null {
  const meta = NEXT_REDIRECT_META.exec(raw);
  return meta ? meta[1].replace(/&amp;/g, "&") : null;
}

/** RA-669s: the /org page renders its members section for a Kereru owner (SSR HTML). */
async function orgPageLeg(): Promise<boolean> {
  const res = await call(ORG_PAGE_PATH, KERERU_HOST, { cookie: cookieFor(PB_OWNER_SESSION) });
  const marker = res.raw.includes(ORG_PAGE_MARKER);
  const redirected = metaRedirectOf(res.raw) !== null;
  const ok = res.status === HTTP_OK && marker && !redirected;
  check("RA-669s", ok,
    `GET /org ${res.status}; ${ORG_PAGE_MARKER} ${marker ? "found" : "missing"}; ` +
    `__next-page-redirect meta ${redirected ? "present" : "absent"}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669t: an anonymous /org visit redirects to login, as a 3xx or the meta form. */
async function orgPageRedirectLeg(): Promise<boolean> {
  const res = await call(ORG_PAGE_PATH, KERERU_HOST);
  const meta = metaRedirectOf(res.raw);
  const viaLocation = res.status >= 300 && res.status < 400 && resolvesTo(res.location, ORG_LOGIN_TARGET);
  const viaMeta = res.status === HTTP_OK && resolvesTo(meta, ORG_LOGIN_TARGET);
  const ok = viaLocation || viaMeta;
  const form = viaLocation ? `${res.status} Location ${res.location}` :
    viaMeta ? `200 meta ${meta}` : `status ${res.status}, Location ${String(res.location)}, meta ${String(meta)}`;
  check("RA-669t", ok, `GET /org without a cookie: ${form}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok;
}

/**
 * RA-669w: the owner of another org, acting as that org, cannot touch Kereru rows. Its own
 * acting org scopes both writes, so a foreign member and a foreign invitation are both 404 and
 * neither row changes.
 */
async function crossOrgLeg(): Promise<boolean> {
  const current = await call(CURRENT_PATH, HOST, { cookie: cookieFor(VENDOR_OWNER_SESSION) });
  const before = membershipRow(PB_MEMBER);
  const patch = await call(memberPath(PB_MEMBER), HOST, {
    method: "PATCH", body: { projectAccess: "all" }, cookie: cookieFor(VENDOR_OWNER_SESSION),
  });
  const remove = await call(memberPath(PB_MEMBER), HOST, {
    method: "DELETE", cookie: cookieFor(VENDOR_OWNER_SESSION),
  });
  const revoke = await call(invitationPath(INV_U), HOST, {
    method: "DELETE", cookie: cookieFor(VENDOR_OWNER_SESSION),
  });
  const after = membershipRow(PB_MEMBER);
  const invitation = invitationRow(INV_U);
  const ok = current.status === HTTP_OK && orgIdOf(current) === VENDOR_ORG &&
    patch.status === HTTP_NOT_FOUND && remove.status === HTTP_NOT_FOUND &&
    revoke.status === HTTP_NOT_FOUND &&
    before?.role === after?.role && before?.project_access === after?.project_access &&
    invitation?.status === "pending";
  check("RA-669w", ok,
    `GET current org.id=${String(orgIdOf(current))}; PATCH ${patch.status}, DELETE member ${remove.status}, ` +
    `DELETE invitation ${revoke.status}; D1 PB_MEMBER ${String(after?.role)}/${String(after?.project_access)} ` +
    `(was ${String(before?.role)}/${String(before?.project_access)}); inv_ra669_u ${String(invitation?.status)}` +
    (ok ? "" : `; body ${clip(patch.raw)}`));
  return ok;
}

/** RA-669r: an admin cannot remove an owner, and the owner row stays. */
async function adminCannotRemoveOwnerLeg(): Promise<boolean> {
  const res = await call(memberPath(PB_OWNER), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(PB_ADMIN_SESSION),
  });
  const owner = membershipRow(PB_OWNER);
  const ok = res.status === HTTP_FORBIDDEN && owner?.role === "owner";
  check("RA-669r", ok,
    `PB_ADMIN DELETE owner ${res.status}; D1 PB_OWNER role ${String(owner?.role)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
  return ok;
}

/**
 * RA-669o: the last-owner rule in the write. Pre-checks that PB_OWNER is the org's only owner
 * (plan F5.3: if another probe left one, FAIL with the count rather than delete foreign rows),
 * then refuses the self-demotion and allows an access-only change (A1).
 */
async function lastOwnerLeg(): Promise<boolean> {
  const owners = runSqlite(
    `SELECT user_id FROM memberships WHERE org_id = ${lit(OWNER_ORG)} AND role = 'owner' ORDER BY user_id`,
  );
  if (owners.length !== 1 || owners[0]?.user_id !== PB_OWNER) {
    check("RA-669o", false,
      `org_kereru owner count ${owners.length}: ${owners.map((row) => String(row.user_id)).join(", ")} — ` +
      "expected exactly PB_OWNER (plan F5.3)", KERERU_HOST);
    return false;
  }

  const demote = await call(memberPath(PB_OWNER), KERERU_HOST, {
    method: "PATCH", body: { role: "admin" }, cookie: cookieFor(PB_OWNER_SESSION),
  });
  const afterDemote = membershipRow(PB_OWNER);
  const access = await call(memberPath(PB_OWNER), KERERU_HOST, {
    method: "PATCH", body: { projectAccess: "team" }, cookie: cookieFor(PB_OWNER_SESSION),
  });
  const member = resultOf(access)?.member as { projectAccess?: unknown } | undefined;
  const afterAccess = membershipRow(PB_OWNER);
  const ok = demote.status === HTTP_CONFLICT && afterDemote?.role === "owner" &&
    access.status === HTTP_OK && member?.projectAccess === "team" &&
    afterAccess?.project_access === "team";
  check("RA-669o", ok,
    `sole owner; PATCH role admin ${demote.status}, D1 role ${String(afterDemote?.role)}; ` +
    `PATCH access team ${access.status}, result.member.projectAccess=${String(member?.projectAccess)}, ` +
    `D1 access ${String(afterAccess?.project_access)}` +
    (ok ? "" : `; body ${clip(demote.raw)} / ${clip(access.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669p: an owner changes a member's project access and the member's next read sees it. */
async function changeAccessLeg(): Promise<boolean> {
  const patch = await call(memberPath(PB_MEMBER), KERERU_HOST, {
    method: "PATCH", body: { projectAccess: "team" }, cookie: cookieFor(PB_OWNER_SESSION),
  });
  const current = await call(CURRENT_PATH, KERERU_HOST, { cookie: cookieFor(PB_MEMBER_SESSION) });
  const ok = patch.status === HTTP_OK && projectAccessOf(current) === "team";
  check("RA-669p", ok,
    `PB_OWNER PATCH PB_MEMBER ${patch.status}; PB_MEMBER GET current access ` +
    `${String(projectAccessOf(current))}` + (ok ? "" : `; body ${clip(patch.raw)}`), KERERU_HOST);
  return ok;
}

/** RA-669q: the owner revokes the invitation RA-669j created; the list drops it; a second is 404. */
async function revokeInvitationLeg(invitationId: string | null): Promise<boolean> {
  if (invitationId === null) {
    failed("RA-669q", KERERU_HOST);
    return false;
  }
  const first = await call(invitationPath(invitationId), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(PB_OWNER_SESSION),
  });
  const list = await call(MEMBERS_PATH, KERERU_HOST, { cookie: cookieFor(PB_OWNER_SESSION) });
  const listed = resultOf(list)?.invitations;
  const invitations = Array.isArray(listed) ? (listed as InvitationListRow[]) : [];
  const second = await call(invitationPath(invitationId), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(PB_OWNER_SESSION),
  });
  const ok = first.status === HTTP_OK && second.status === HTTP_NOT_FOUND &&
    !invitations.some((row) => row.email === NEW_INVITE_EMAIL);
  check("RA-669q", ok,
    `DELETE ${invitationId} ${first.status}; list still has ${NEW_INVITE_EMAIL}: ` +
    `${invitations.some((row) => row.email === NEW_INVITE_EMAIL)}; second DELETE ${second.status}` +
    (ok ? "" : `; body ${clip(first.raw)} / ${clip(second.raw)}`), KERERU_HOST);
  return ok;
}

/**
 * RA-669n: the owner removes PB_REMOVABLE; the row is gone and the account is no longer admitted
 * on the Kereru host (EBATT-651 re-check; it is homed on `ebatt`, spec §2.3). Last, because it
 * removes a fixture the earlier legs use.
 */
async function removeMemberLeg(): Promise<boolean> {
  // Prove the fixture session is admitted before the removal, so the 401 after it is the
  // membership's absence and not a session that never existed.
  const before = await call(CURRENT_PATH, KERERU_HOST, { cookie: cookieFor(PB_REMOVABLE_SESSION) });
  const res = await call(memberPath(PB_REMOVABLE), KERERU_HOST, {
    method: "DELETE", cookie: cookieFor(PB_OWNER_SESSION),
  });
  const row = membershipRow(PB_REMOVABLE);
  const current = await call(CURRENT_PATH, KERERU_HOST, { cookie: cookieFor(PB_REMOVABLE_SESSION) });
  const ok = before.status === HTTP_OK && res.status === HTTP_OK && row === undefined &&
    current.status === HTTP_UNAUTHORIZED;
  check("RA-669n", ok,
    `PB_REMOVABLE GET current before ${before.status} (${String(orgIdOf(before))}); ` +
    `PB_OWNER DELETE PB_REMOVABLE ${res.status}; D1 membership ` +
    `${row === undefined ? "absent" : "present"}; PB_REMOVABLE GET current ${current.status}` +
    (ok ? "" : `; body ${clip(before.raw)} / ${clip(res.raw)} / ${clip(current.raw)}`), KERERU_HOST);
  return ok;
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-669 seeded ${FIXTURE_USER_IDS.length} users (${USER_ID} + PB_OWNER/PB_MEMBER/PB_ADMIN/PB_REMOVABLE, ` +
    `VENDOR_OWNER and four invitation fixtures); ${PERSONAL_ORG} + ${VENDOR_ORG}; 4 invitations; BASE_URL=${BASE_URL}`);
  try {
    const aPassed = await defaultOrgLeg();
    const bPassed = await switchLeg(aPassed);
    const cPassed = await nonMemberLeg(bPassed);
    const dPassed = await listLeg(cPassed);
    await removedMembershipLeg(dPassed);
    await unauthenticatedLeg();
    await inviteeAcceptedLeg();
    await refusedOnKereruLeg("RA-669h", NOT_INVITED);
    await refusedOnKereruLeg("RA-669i", EXPIRED_INVITEE, INV_I);
    await refusedOnKereruLeg("RA-669u", WRONG_USER, INV_U);
    await refusedOnKereruLeg("RA-669v", REVOKED_INVITEE);
    const j = await inviteLeg();
    await membersListLeg(j.passed);
    await memberRefusedLeg();
    await adminOwnerGrantLeg();
    await personalOrgCannotListLeg();
    await orgPageLeg();
    await orgPageRedirectLeg();
    await crossOrgLeg();
    await adminCannotRemoveOwnerLeg();
    await lastOwnerLeg();
    await changeAccessLeg();
    await revokeInvitationLeg(j.invitationId);
    await removeMemberLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-669: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-669: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-669  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
