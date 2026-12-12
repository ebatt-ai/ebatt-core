/**
 * EBATT-584 §8.A Runtime Acceptance (#1301) — admin page gates apply the API's
 * tenant filter.
 *
 * Browser-free, GET-only over HTTP. Runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-584-admin-gate-tenant-runtime
 *
 * Legs:
 *   RA-584a  The seeded fixture reads back: one session, tenant 'ethospower',
 *            role 'super_admin'.
 *   RA-584b  GET /admin-13 and /admin-atlas-7 with that session → exactly 307
 *            to /auth/login?returnTo=<page>. Its role passes both gates, so on a
 *            localhost (→ 'ebatt') preview only the tenant filter turns it away.
 *   RA-584c  Per page, that session's status and Location equal those of a
 *            never-seeded cookie (same response as a missing session).
 *   RA-584d  GET /api/v1/admin/users and /api/v1/admin/atlas/review with that
 *            session (no Origin header) → 401 each: the API side of the parity.
 *   RA-584e  Control: the leg-0140 super_admin session (tenant 'ebatt') → 200
 *            with the page title on both pages.
 *   RA-584f  Run last: the session's last_accessed is still the seeded value,
 *            so no page or API resolved it (getSession's UPDATE never ran).
 *
 * Seed: writes its own fixture through scripts/lib/local-d1-sqlite.ts
 * (delete-then-insert; the tenant row is INSERT OR IGNORE, a no-op on a
 * migrated D1). Consumes, never re-seeds, the 'super_admin' session from leg
 * 0140 (scripts/seed-admin-role-update-e2e.ts). Run that seed first locally.
 *
 * Every request uses `redirect: "manual"` and no retries; a transport error
 * fails that leg only. The probe never self-skips. No rate-limited write route
 * is called and no Stripe object is created.
 *
 * What it does not prove: the domain → KV → D1 branch of the resolver at
 * runtime (`localhost` resolves to the default tenant before any domain lookup,
 * src/lib/api/tenant.ts; that branch is unit-tested and shared with the API),
 * or that `returnTo` is honoured after a browser sign-in.
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE as ROLE_UPDATE } from "./seed-admin-role-update-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_TEMPORARY_REDIRECT = 307;
const HTTP_UNAUTHORIZED = 401;

/** A super_admin of tenant 'ethospower' (migrations 0004/0005): its role passes both
 *  page gates, so only the tenant filter can turn it away on a localhost (→ 'ebatt') preview. */
const F = {
  tenantId: "ethospower",
  userId: "584e0000-0000-4000-8000-000000000001",
  email: "e2e-584-xtenant-superadmin@e2e.invalid",
  sessionId: "584e0000-0000-4000-8000-000000000002e2e584xtenantcookie",
  /** Fixed, so RA-584f can prove getSession's last_accessed UPDATE (session.ts:166-175) never ran. */
  lastAccessed: "2000-01-01 00:00:00",
} as const;

/** Never seeded anywhere — the getSession() → null branch, as RA-566c. */
const UNKNOWN_SESSION = "584e0000-0000-4000-8000-000000000000e2e584unknowncookie";

const ADMIN_APIS = ["/api/v1/admin/users", "/api/v1/admin/atlas/review"];

function seed(): Array<Record<string, unknown>> {
  return runSqlite(`
DELETE FROM user_sessions WHERE id = '${F.sessionId}';
DELETE FROM users WHERE id = '${F.userId}';
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${F.tenantId}', 'ethosPower', 'ebatt.ethospower.ai', 'ethosPower.ai',
   'ethosPower.ai <reports@ethospower.ai>', 'support@ethospower.ai',
   'https://ebatt.ethospower.ai', 'ebatt.ethospower.ai', 'ethosPower.ai', 'ebatt.ethospower.ai', 1);
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${F.userId}', '${F.email}', 1, 'e2e.invalid', 'business',
   'Xeno', 'Tenant', 'active', '${F.tenantId}', 'super_admin');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ('${F.sessionId}', '${F.userId}', '${F.tenantId}',
   '2099-01-01T00:00:00.000Z', '${F.lastAccessed}', 1);
SELECT s.tenant_id AS tenant_id, u.role AS role FROM user_sessions s
  JOIN users u ON s.user_id = u.id WHERE s.id = '${F.sessionId}';`);
}

interface Surface {
  path: string;
  login: string;
  title: string;
}

const ADMIN_13: Surface = {
  path: "/admin-13",
  login: "/auth/login?returnTo=%2Fadmin-13",
  title: "Admin Dashboard | eBatt.ai",
};
const ADMIN_ATLAS_7: Surface = {
  path: "/admin-atlas-7",
  login: "/auth/login?returnTo=%2Fadmin-atlas-7",
  title: "Atlas Review | eBatt.ai",
};
const SURFACES: Surface[] = [ADMIN_13, ADMIN_ATLAS_7];

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** One GET; a redirect is reported, never followed; never retried. */
async function get(path: string, session?: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}${path}`,
    {
      redirect: "manual",
      headers: session ? { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` } : undefined,
    },
    { label: `EBATT-584 GET ${path}` },
  );
}

/** Real 3xx whose Location resolves to `target` (pathname + search). */
function redirectsTo(r: ProbeResponse, target: string): boolean {
  const loc = r.headers.get("location");
  if (r.status < 300 || r.status > 399 || !loc) return false;
  const url = new URL(loc, BASE_URL);
  return url.pathname + url.search === target;
}

/** A 200 that is not a redirect and whose body carries the page title. */
function servesTitle(r: ProbeResponse, title: string): boolean {
  return r.status === 200 && !r.headers.get("location") && r.text.includes(title);
}

function summary(path: string, r: ProbeResponse): string {
  return `${path} status=${r.status} location=${r.headers.get("location") ?? "-"}`;
}

async function leg(name: string, run: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await run();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `transport error — ${String(err)}`);
  }
}

/** GETs every admin surface with `session` and ANDs `pass` over the responses. */
async function everySurface(
  session: string | undefined,
  pass: (s: Surface, r: ProbeResponse) => boolean,
): Promise<[boolean, string]> {
  let ok = true;
  const details: string[] = [];
  for (const s of SURFACES) {
    const r = await get(s.path, session);
    ok = pass(s, r) && ok;
    details.push(summary(s.path, r));
  }
  return [ok, details.join("; ")];
}

/** Per page, the cross-tenant session's status and Location equal the unknown cookie's. */
async function sameAsMissingSession(): Promise<[boolean, string]> {
  let ok = true;
  const details: string[] = [];
  for (const s of SURFACES) {
    const x = await get(s.path, F.sessionId);
    const u = await get(s.path, UNKNOWN_SESSION);
    ok = x.status === u.status && x.headers.get("location") === u.headers.get("location") && ok;
    details.push(`xtenant ${summary(s.path, x)} vs unknown ${summary(s.path, u)}`);
  }
  return [ok, details.join("; ")];
}

/** GETs each admin API with the cross-tenant session and no Origin header. */
async function everyApiAnswers401(): Promise<[boolean, string]> {
  let ok = true;
  const details: string[] = [];
  for (const path of ADMIN_APIS) {
    const r = await get(path, F.sessionId);
    ok = r.status === HTTP_UNAUTHORIZED && ok;
    details.push(summary(path, r));
  }
  return [ok, details.join("; ")];
}

async function main(): Promise<void> {
  console.log(`EBATT-584 §8.A admin page gate tenant-filter probe against ${BASE_URL}`);

  await leg("RA-584a cross-tenant super_admin fixture is seeded", async () => {
    const rows = seed();
    const row = rows[0];
    const ok = rows.length === 1 && row.tenant_id === F.tenantId && row.role === "super_admin";
    return [ok, `rows=${JSON.stringify(rows)}`];
  });

  await leg("RA-584b cross-tenant super_admin gets 307 to login on both admin pages", () =>
    everySurface(F.sessionId, (s, r) => r.status === HTTP_TEMPORARY_REDIRECT && redirectsTo(r, s.login)),
  );

  await leg("RA-584c cross-tenant session gets the same response as an unknown session", () =>
    sameAsMissingSession(),
  );

  await leg("RA-584d admin APIs answer the cross-tenant session 401", () => everyApiAnswers401());

  await leg("RA-584e same-tenant super_admin still gets 200 on both admin pages (control)", () =>
    everySurface(ROLE_UPDATE.superAdminSessionId, (s, r) => servesTitle(r, s.title)),
  );

  await leg("RA-584f cross-tenant session was never resolved (last_accessed unchanged)", async () => {
    const rows = runSqlite(
      `SELECT last_accessed AS last_accessed FROM user_sessions WHERE id = '${F.sessionId}';`,
    );
    const ok = rows.length === 1 && rows[0].last_accessed === F.lastAccessed;
    return [ok, `rows=${JSON.stringify(rows)}`];
  });

  if (failures.length > 0) {
    console.error(`EBATT-584 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-584 §8.A: all legs passed (RA-584a–f)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
