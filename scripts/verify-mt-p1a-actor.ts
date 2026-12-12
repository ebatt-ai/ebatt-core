/**
 * EBATT-656 (MT-P1A-S1B) Sprint 1 §8.A Runtime Acceptance — ActorContext.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated
 * through 0086 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-actor
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts` `runSqlite`, the
 * same file the RA job migrates), seven verified, active users with the personal org and
 * memberships migration 0086 would have backfilled, plus two login-token-only users:
 *   PB_MEMBER    ra656-pb-member@e2e.invalid      personal + org_kereru member, session on kereru
 *   OP_NO_PB     ra656-op-no-pb@e2e.invalid       personal + org_ebatt member, session on kereru
 *   EB_PLAIN     ra656-eb-plain@e2e.invalid       personal only, session on ebatt
 *   PB_ADMIN     ra656-pb-admin@e2e.invalid       admin, personal + org_kereru admin, kereru
 *   EB_ADMIN_NO  ra656-eb-admin-no@e2e.invalid    admin, personal only, session on ebatt
 *   EB_ADMIN_OP  ra656-eb-admin-op@e2e.invalid    admin, personal + org_ebatt admin, ebatt
 *   OP_PB_ADMIN  ra656-op-pb-admin@e2e.invalid    admin, personal + org_ebatt admin, kereru
 *   NEW_USER     ra656-new-user@e2e.invalid       no personal org, login token only (Sprint 3)
 *   VENDOR_USER  ra656-vendor@e2e.invalid         no personal org, login token only plus a matched
 *                                                 verified, active manufacturer_users row (Sprint 3)
 *
 * Legs (each prints `PASS  RA-656x` / `FAIL  RA-656x`; exit 1 on any FAIL):
 *   RA-656a  PB_MEMBER on the Kereru host: GET /api/v1/orgs/current → 200;
 *            result.org.id org_kereru, slug kereru, membershipRole member, capabilities
 *            [C1,C2,C3,C5,C6], isOperatorStaff false.
 *   RA-656b  OP_NO_PB on the Kereru host: → 200; result.org.kind personal, result.org.id
 *            org_u_<fixture id>, isOperatorStaff true — the Host hands out no org the caller
 *            does not belong to.
 *   RA-656c  EB_PLAIN on the ebatt host: → 200; result.org.kind personal (not org_ebatt),
 *            result.org.id org_u_<fixture id>, isOperatorStaff false.
 *   RA-656d  PB_ADMIN on the Kereru host: orgs/current → 200 with org_kereru, membershipRole
 *            admin, isOperatorStaff false; then GET /api/v1/admin/quotes → 403 OPERATOR_ONLY.
 *   RA-656e  EB_ADMIN_NO (ebatt home, admin, no org_ebatt membership) on the ebatt host:
 *            GET /api/v1/admin/quotes → 403 OPERATOR_ONLY — a falsifier of the new rule.
 *   RA-656f  OP_PB_ADMIN (kereru home, org_ebatt admin) on the Kereru host:
 *            GET /api/v1/admin/quotes → 200 — a falsifier of the new rule.
 *   RA-656g  EB_ADMIN_OP (ebatt home, org_ebatt admin) on the ebatt host:
 *            GET /api/v1/admin/quotes → 200 (control; passes before and after).
 *   RA-656h  NEW_USER: POST /api/auth/login/complete { token } on the ebatt host → 200 with a
 *            cookie; then local D1 holds exactly one organisations row org_u_<id> (kind
 *            personal, personal_user_id = the user) and one memberships row (owner, source signup).
 *   RA-656i  VENDOR_USER: the same request; then local D1 holds a memberships row
 *            org_m_<manufacturer id> (role member, source vendor_join).
 *
 * Per amendment A1, RA-656d is not claimed to fail on the pre-Sprint-1 tree: its orgs/current
 * half falsifies the old code, while the 403 alone is also what the interim guard returns.
 * Legs h–i drive the real POST /api/auth/login/complete (no session cookie) and then read local
 * D1. What this does not prove: that migration 0086 is applied in production (spec §9's
 * `wrangler d1 migrations list`), which real accounts hold platform rights, the production D1
 * state after a real sign-in, or the mail send (the preview has no Resend key).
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
const EBATT_HOST = "ebatt.ai";
const ORGS_CURRENT_PATH = "/api/v1/orgs/current";
const PROJECTS_PATH = "/api/v1/projects";
const QUOTES_PATH = "/api/v1/admin/quotes";
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Source: src/lib/api/authorization.ts OPERATOR_ONLY_ERROR. Hard-coded because importing that
 *  module pulls auth-middleware → `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
/** Every value interpolated into SQL must match this (ids, emails, hex tokens, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-656-probe", "x-forwarded-for": "127.0.0.1",
};

interface Fixture {
  id: string;
  email: string;
  /** users.tenant_id — informational after Sprint 2; the session tenant is what the request acts as. */
  homeTenant: "ebatt" | "kereru";
  /** users.role — the hierarchy half of requirePlatformRole. */
  role: "user" | "admin";
  /** The seeded session's tenant. */
  sessionTenant: "ebatt" | "kereru";
  /** Memberships besides the personal owner row: org id and role. */
  memberships: { org: string; role: string }[];
  /**
   * The migration-0086 personal org the fixture stands in for. Deliberately without one only
   * where a leg says so; every Sprint 1/2 fixture has one.
   */
  personal: boolean;
  /** Whether a session is seeded up front. The Sprint 3 sign-in fixtures carry a token only. */
  session: boolean;
}

const fixture = (
  id: string,
  email: string,
  sessionTenant: "ebatt" | "kereru",
  memberships: { org: string; role: string }[],
  opts: { homeTenant?: "ebatt" | "kereru"; role?: "user" | "admin"; personal?: boolean; session?: boolean } = {},
): Fixture => ({
  id, email, sessionTenant, memberships,
  personal: opts.personal ?? true, session: opts.session ?? true,
  homeTenant: opts.homeTenant ?? "ebatt", role: opts.role ?? "user",
});

const PB_MEMBER = fixture(
  "656e0000-0000-4000-8000-000000000001", "ra656-pb-member@e2e.invalid", "kereru",
  [{ org: "org_kereru", role: "member" }],
);
const OP_NO_PB = fixture(
  "656e0000-0000-4000-8000-000000000002", "ra656-op-no-pb@e2e.invalid", "kereru",
  [{ org: "org_ebatt", role: "member" }],
);
const EB_PLAIN = fixture(
  "656e0000-0000-4000-8000-000000000003", "ra656-eb-plain@e2e.invalid", "ebatt", [],
);
const PB_ADMIN = fixture(
  "656e0000-0000-4000-8000-000000000004", "ra656-pb-admin@e2e.invalid", "kereru",
  [{ org: "org_kereru", role: "admin" }], { homeTenant: "kereru", role: "admin" },
);
const EB_ADMIN_NO = fixture(
  "656e0000-0000-4000-8000-000000000005", "ra656-eb-admin-no@e2e.invalid", "ebatt",
  [], { role: "admin" },
);
const EB_ADMIN_OP = fixture(
  "656e0000-0000-4000-8000-000000000006", "ra656-eb-admin-op@e2e.invalid", "ebatt",
  [{ org: "org_ebatt", role: "admin" }], { role: "admin" },
);
const OP_PB_ADMIN = fixture(
  "656e0000-0000-4000-8000-000000000007", "ra656-op-pb-admin@e2e.invalid", "kereru",
  [{ org: "org_ebatt", role: "admin" }], { homeTenant: "kereru", role: "admin" },
);
/** Sprint 3: no personal org and no session — the sign-in itself must create them. */
const NEW_USER = fixture(
  "656e0000-0000-4000-8000-000000000008", "ra656-new-user@e2e.invalid", "ebatt",
  [], { personal: false, session: false },
);
/** Sprint 3: as NEW_USER, plus a verified, active manufacturer_users row for the same email. */
const VENDOR_USER = fixture(
  "656e0000-0000-4000-8000-000000000009", "ra656-vendor@e2e.invalid", "ebatt",
  [], { personal: false, session: false },
);
const ALL = [PB_MEMBER, OP_NO_PB, EB_PLAIN, PB_ADMIN, EB_ADMIN_NO, EB_ADMIN_OP, OP_PB_ADMIN, NEW_USER, VENDOR_USER];
/**
 * Sprint 3's vendor chain: one manufacturer, its org and a STRICT manufacturer_users row (A4).
 * The name is hyphenated (not the plan's "RA656 Vendor") so it passes lit()'s SQL_SAFE guard,
 * which deliberately admits no whitespace; the name is internal to the probe and never asserted.
 */
const VENDOR_NAME = "RA656-Vendor";
const LOGIN_COMPLETE_PATH = "/api/auth/login/complete";
let vendorManufacturerId: number | null = null;

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;

function seed(): void {
  cleanup();
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '656', 'active', ${lit(f.homeTenant)}, ${lit(f.role)}, ${lit(`${f.id.replace(/-/g, "")}656token`)},
    datetime('now', '+1 hour'))`).join(",\n");
  const orgs = ALL.filter((f) => f.personal).map((f) => `INSERT INTO organisations
  (id, slug, kind, name, personal_user_id)
  VALUES (${lit(personalOrgId(f))}, ${lit(`u-${f.id}`)}, 'personal', 'Personal workspace', ${lit(f.id)});`)
    .join("\n");
  const memberships = ALL.flatMap((f) => {
    const rows = f.personal
      ? [`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(personalOrgId(f))}, 'owner', 'all', 1, 'backfill');`]
      : [];
    for (const m of f.memberships) {
      rows.push(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(m.org)}, ${lit(m.role)}, 'own', 0, 'operator');`);
    }
    return rows;
  }).join("\n");
  const sessions = ALL.filter((f) => f.session).map((f) => `(${lit(`${f.id}e2e656cookie`)}, ${lit(f.id)}, ${lit(f.sessionTenant)},
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");

  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};`);

  // A4: the vendor chain. The manufacturer id is SQLite's INTEGER AUTOINCREMENT, so read it
  // back; every other interpolated value goes through lit().
  runSqlite(`INSERT INTO manufacturers (name, country) VALUES (${lit(VENDOR_NAME)}, 'NZ');`);
  const id = Number(runSqlite(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`)[0]?.id);
  if (!Number.isInteger(id)) throw new Error(`seed: could not read back the id of ${VENDOR_NAME}`);
  vendorManufacturerId = id;
  runSqlite(`INSERT INTO organisations (id, slug, kind, name)
  VALUES (${lit(`org_m_${id}`)}, ${lit(`m-${id}`)}, 'business', ${lit(VENDOR_NAME)});
UPDATE manufacturers SET org_id = ${lit(`org_m_${id}`)} WHERE id = ${id};
INSERT INTO manufacturer_users (id, manufacturer_id, email, email_verified, account_status)
  VALUES (${lit(`${VENDOR_USER.id}mu`)}, ${id}, ${lit(VENDOR_USER.email)}, 1, 'active');`);
}

/**
 * Deletes every row this probe seeds, in FK order: memberships → user_sessions →
 * manufacturer_users → manufacturers (which references its org) → organisations → users.
 * Runs before seeding, so a rerun is idempotent, and in `finally`.
 */
function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const existing = runSqlite(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`);
  const orgIds = new Set<string>();
  const existingId = existing.length > 0 ? Number(existing[0].id) : NaN;
  if (Number.isInteger(existingId)) orgIds.add(`org_m_${existingId}`);
  if (vendorManufacturerId !== null) orgIds.add(`org_m_${vendorManufacturerId}`);
  const vendorOrgs = orgIds.size > 0 ? ` OR id IN (${[...orgIds].map(lit).join(", ")})` : "";
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM manufacturer_users WHERE email = ${lit(VENDOR_USER.email)};
DELETE FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};
DELETE FROM organisations WHERE personal_user_id IN (${ids})${vendorOrgs};
DELETE FROM users WHERE id IN (${ids});`);
  vendorManufacturerId = null;
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless (Node sends localhost → the
 * default `ebatt` tenant), so an unauthenticated projects read must be 401.
 */
async function preflight(): Promise<void> {
  const tenants = runSqlite(
    `SELECT t.id, t.owner_org_id FROM tenants t
      WHERE t.domain IN (${lit(EBATT_HOST)}, ${lit(KERERU_HOST)}) ORDER BY t.id`,
  );
  const byId = new Map(tenants.map((t) => [String(t.id), t.owner_org_id as string | null]));
  if (byId.get("kereru") !== "org_kereru" || byId.get("ebatt") !== "org_ebatt") {
    throw new Error(
      "local D1 has no migrated kereru/ebatt tenant (tenants.owner_org_id) — apply scripts/fixtures/test-tenant.sql after migrations " +
      "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`) first",
    );
  }
  for (const id of ["org_kereru", "org_ebatt"]) {
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${lit(id)}`).length !== 1) {
      if (id === "org_ebatt") {
        throw new Error(
          `local D1 has no ${id} organisation — apply migration 0086 ` +
          "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
        );
      }
      throw new Error(
        `local D1 has no ${id} organisation — apply scripts/fixtures/test-tenant.sql after migrations ` +
        "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)",
      );
    }
  }
  if (runSqlite(`SELECT name FROM pragma_table_info('manufacturers') WHERE name = 'org_id'`).length !== 1) {
    throw new Error(
      "local D1 manufacturers table has no org_id column — apply migration 0086 " +
      "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-656 preview reachability (hostless)" });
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
      req.destroy(new Error(`EBATT-656 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const cookieFor = (f: Fixture): string => `${NAME}=${f.id}e2e656cookie`;

/** The `result` object of a 200 envelope, or null. */
function resultOf(r: HostResponse): Record<string, unknown> | null {
  const result = r.json?.result;
  return r.status === HTTP_OK && r.json?.success === true && typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : null;
}

function orgOf(result: Record<string, unknown> | null): Record<string, unknown> | null {
  const org = result?.org;
  return typeof org === "object" && org !== null ? (org as Record<string, unknown>) : null;
}

/** A GET /api/v1/orgs/current leg: 200 with the expected org id and operator flag, plus extra pins. */
async function orgsCurrentLeg(
  name: string, f: Fixture, host: string, expectedOrgId: string, why: string,
  extra?: (result: Record<string, unknown>) => boolean,
): Promise<void> {
  const res = await call(ORGS_CURRENT_PATH, host, { cookie: cookieFor(f) });
  const result = resultOf(res);
  const org = orgOf(result);
  const ok = result !== null && org?.id === expectedOrgId && (extra ? extra(result) : true);
  check(name, ok, `${why}; status ${res.status}, org=${clip(org)}, membershipRole=${String(result?.membershipRole)}, ` +
    `isOperatorStaff=${String(result?.isOperatorStaff)}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** 403 with the operator-only envelope (amendment A1: `error` is `{ type, message }`). */
function refused(r: HostResponse): boolean {
  const error = (r.json?.error ?? {}) as Record<string, unknown>;
  return r.status === HTTP_FORBIDDEN && r.json?.success === false &&
    error.type === "authorization_error" && error.message === OPERATOR_ONLY_MESSAGE;
}

const succeeded = (r: HostResponse): boolean => r.status === HTTP_OK && r.json?.success === true;

/** GET /api/v1/admin/quotes through the shared guard: expects either the envelope or a pass. */
async function quotesLeg(name: string, f: Fixture, host: string, expectRefused: boolean, why: string): Promise<void> {
  const res = await call(QUOTES_PATH, host, { cookie: cookieFor(f) });
  const ok = expectRefused ? refused(res) : succeeded(res);
  check(name, ok, `${why}; status ${res.status}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-656a: a Kereru member acting on the Kereru host gets org_kereru and its capabilities. */
function kereruMemberLeg(): Promise<void> {
  return orgsCurrentLeg(
    "RA-656a", PB_MEMBER, KERERU_HOST, "org_kereru", "org_kereru member on kereru host",
    (result) => {
      const org = orgOf(result);
      const caps = Array.isArray(result.capabilities) ? result.capabilities : [];
      return org?.slug === "kereru" && result.membershipRole === "member" &&
        result.isOperatorStaff === false &&
        caps.length === 5 && ["C1", "C2", "C3", "C5", "C6"].every((c) => caps.includes(c));
    },
  );
}

/** RA-656b: an operator who is not a Kereru member gets their personal org, not the site's. */
function operatorWithoutMembershipLeg(): Promise<void> {
  return orgsCurrentLeg(
    "RA-656b", OP_NO_PB, KERERU_HOST, personalOrgId(OP_NO_PB),
    "org_ebatt member without org_kereru membership on kereru host",
    (result) => orgOf(result)?.kind === "personal" && result.isOperatorStaff === true,
  );
}

/** RA-656c: an ebatt user who is not an org_ebatt member gets the personal org, not the operator org. */
function ebattPlainLeg(): Promise<void> {
  return orgsCurrentLeg(
    "RA-656c", EB_PLAIN, EBATT_HOST, personalOrgId(EB_PLAIN), "non-member on ebatt host",
    (result) => orgOf(result)?.kind === "personal" && result.isOperatorStaff === false,
  );
}

/** RA-656d: a Kereru admin acts as org_kereru, but is not platform operator staff. */
async function kereruAdminLeg(): Promise<void> {
  await orgsCurrentLeg(
    "RA-656d", PB_ADMIN, KERERU_HOST, "org_kereru", "org_kereru admin on kereru host",
    (result) => result.membershipRole === "admin" && result.isOperatorStaff === false,
  );
  await quotesLeg("RA-656d", PB_ADMIN, KERERU_HOST, true,
    "a Kereru admin is not platform operator staff");
}

/** RA-656e: an ebatt-home admin without org_ebatt membership gets no platform rights. */
function ebattAdminWithoutMembershipLeg(): Promise<void> {
  return quotesLeg("RA-656e", EB_ADMIN_NO, EBATT_HOST, true,
    "ebatt-home admin without org_ebatt membership");
}

/** RA-656f: an org_ebatt admin on the Kereru host keeps platform rights. */
function operatorOnKereruLeg(): Promise<void> {
  return quotesLeg("RA-656f", OP_PB_ADMIN, KERERU_HOST, false,
    "org_ebatt admin on kereru host");
}

/** RA-656g: control — an org_ebatt admin on the ebatt host passes before and after. */
function ebattOperatorLeg(): Promise<void> {
  return quotesLeg("RA-656g", EB_ADMIN_OP, EBATT_HOST, false,
    "org_ebatt admin on ebatt host (control)");
}

/** The fixture's stored magic-link token (`verification_token`), or undefined. */
function storedToken(f: Fixture): unknown {
  return runSqlite(`SELECT verification_token AS t FROM users WHERE id = ${lit(f.id)}`)[0]?.t;
}

/**
 * A POST /api/auth/login/complete leg: 200, `success: true` and a Set-Cookie, then the leg's
 * local-D1 assertions. A 5xx or a non-JSON body always fails.
 */
async function loginCompleteLeg(
  name: string, f: Fixture, why: string, assertRows: (f: Fixture) => string | null,
): Promise<void> {
  const token = storedToken(f);
  if (typeof token !== "string" || token.length === 0) {
    check(name, false, `${why}; no seeded login token`);
    return;
  }
  const res = await call(LOGIN_COMPLETE_PATH, EBATT_HOST, { method: "POST", body: { token } });
  const rowProblem = assertRows(f);
  const answered = res.status === HTTP_OK && res.json?.success === true && res.setCookie.length > 0;
  const ok = answered && rowProblem === null;
  check(name, ok, `${why}; status ${res.status}, success=${String(res.json?.success)}, ` +
    `setCookie=${res.setCookie.length}` + (rowProblem ? `; ${rowProblem}` : "") +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-656h: a new sign-in creates the personal org and its owner/signup membership. */
function personalOrgLeg(): Promise<void> {
  return loginCompleteLeg(
    "RA-656h", NEW_USER, "new user completing sign-in on the ebatt host", (f) => {
      const orgs = runSqlite(`SELECT id, slug, kind, name, personal_user_id FROM organisations
  WHERE personal_user_id = ${lit(f.id)}`);
      const members = runSqlite(`SELECT role, project_access, can_see_cost, source FROM memberships
  WHERE user_id = ${lit(f.id)} AND org_id = ${lit(personalOrgId(f))}`);
      const org = orgs[0];
      if (orgs.length !== 1) return `${orgs.length} personal organisations, expected 1`;
      if (org.id !== personalOrgId(f) || org.slug !== `u-${f.id}` || org.kind !== "personal" ||
          org.name !== "Personal workspace") return `unexpected personal org ${clip(org)}`;
      const member = members[0];
      if (members.length !== 1) return `${members.length} personal memberships, expected 1`;
      if (member.role !== "owner" || member.source !== "signup" ||
          member.project_access !== "all" || Number(member.can_see_cost) !== 1) {
        return `unexpected personal membership ${clip(member)}`;
      }
      return null;
    },
  );
}

/** RA-656i: a vendor user's verified, active portal row joins the vendor organisation. */
function vendorJoinLeg(): Promise<void> {
  return loginCompleteLeg(
    "RA-656i", VENDOR_USER, "vendor user completing sign-in on the ebatt host", (f) => {
      if (vendorManufacturerId === null) return "the vendor manufacturer id was not seeded";
      const rows = runSqlite(`SELECT role, project_access, can_see_cost, source FROM memberships
  WHERE user_id = ${lit(f.id)} AND org_id = ${lit(`org_m_${vendorManufacturerId}`)}`);
      const row = rows[0];
      if (rows.length !== 1) return `${rows.length} vendor memberships, expected 1`;
      if (row.role !== "member" || row.source !== "vendor_join" ||
          row.project_access !== "own" || Number(row.can_see_cost) !== 0) {
        return `unexpected vendor membership ${clip(row)}`;
      }
      return null;
    },
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-656 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  try {
    await kereruMemberLeg();
    await operatorWithoutMembershipLeg();
    await ebattPlainLeg();
    await kereruAdminLeg();
    await ebattAdminWithoutMembershipLeg();
    await operatorOnKereruLeg();
    await ebattOperatorLeg();
    await personalOrgLeg();
    await vendorJoinLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-656: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-656: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-656 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
