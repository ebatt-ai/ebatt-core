/**
 * EBATT-899 §8.A Runtime Acceptance — on a waived branded site the buyer UI asks for no payment:
 * `/credits` answers 404 there and 200 with `Buy Credits` on `kereru.example` and `ebatt.ai`,
 * and (opt-in) Chromium shows the waived tier modal with S-14 and no purchase affordance while the
 * setting-off/default sites keep `Costs 1 Credit` and the disabled submission tier.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-credit-waiver-ui.ts
 *   WAIVER_UI_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-credit-waiver-ui.ts
 *   npx tsx scripts/verify-bs-credit-waiver-ui.ts --seed-only   # preflight + seed read-back, no HTTP
 *
 * Legs (each prints `PASS  RA-BS-UI-…` / `FAIL  RA-BS-UI-…`; exit 1 on any FAIL or zero legs):
 *   BS-UI-seed     the fixture tenant reads back waived with a product name; the three fixture
 *                  users have no credits rows; the kereru and ebatt tenant rows are unchanged.
 *   BS-UI-a        GET /credits on ra-bs-ui.test → 404; on kereru.example and ebatt.ai → 200
 *                  with `Buy Credits`.
 *   BS-UI-b        POST /api/credits/purchase on ra-bs-ui.test → 404 `not_found` before auth and
 *                  before Stripe (no checkout URL).
 *   BS-UI-B1       opt-in Chromium: the waived modal shows S-14, no purchase text, and enables
 *                  Download Report for the submission tier at 0 credits.
 *   BS-UI-B2       opt-in Chromium: the waived site's account menu and mobile drawer carry no
 *                  Credits link, and the account menu keeps Sign out.
 *   BS-UI-B3       opt-in Chromium: kereru and ebatt.ai keep `Costs 1 Credit` and the disabled
 *                  submission tier.
 *   BS-UI-cleanup  the finally deleted every fixture row; the kereru/ebatt tenant rows untouched.
 * It seeds only its own `ra-bs-ui` rows and never writes the kereru or ebatt tenant rows.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { request, type HostResponse } from "./lib/bs-credit-waiver-fixture";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runBrowserLegs, type BrowserSite } from "./lib/bs-credit-waiver-ui-browser-leg";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER_ENABLED = process.env.WAIVER_UI_BROWSER === "1";
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const EBATT_HOST = "ebatt.ai";

const TENANT_ID = "ra-bs-ui";
const HOST = "ra-bs-ui.test";
const SETTINGS = '{"creditsWaived":true}';

interface FixtureUser {
  id: string;
  email: string;
  tenantId: string;
}

const UI_USER: FixtureUser = {
  id: "899e0000-0000-4000-8000-000000000001",
  email: "ra899-ui@e2e.invalid",
  tenantId: TENANT_ID,
};
const PB_USER: FixtureUser = {
  id: "899e0000-0000-4000-8000-000000000002",
  email: "ra899-pb@e2e.invalid",
  tenantId: "kereru",
};
const EB_USER: FixtureUser = {
  id: "899e0000-0000-4000-8000-000000000003",
  email: "ra899-ebatt@e2e.invalid",
  tenantId: "ebatt",
};
const USERS: readonly FixtureUser[] = [UI_USER, PB_USER, EB_USER];

const probe = createProbe("EBATT-899 UI");

type Row = Record<string, unknown>;

const rows = (sql: string): Row[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const userIds = (): string => USERS.map((user) => sqlLit(user.id)).join(", ");
const sessionId = (user: FixtureUser): string => `${user.id}-e2e899`;

function seedUsers(): void {
  const users = USERS.map(
    (user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid', 'business',
      'RA', '899', 'active', ${sqlLit(user.tenantId)}, 'user',
      ${sqlLit(`${user.id.replace(/-/g, "")}899token`)}, datetime('now', '+1 hour'))`,
  ).join(",\n");
  const orgs = USERS.map(
    (user) => `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
  VALUES (${sqlLit(`org_u_${user.id}`)}, ${sqlLit(`u-${user.id}`)}, 'personal',
    'Personal workspace', ${sqlLit(user.id)});`,
  ).join("\n");
  const memberships = USERS.map(
    (user) => `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${sqlLit(user.id)}, ${sqlLit(`org_u_${user.id}`)}, 'owner', 'all', 1, 'backfill');`,
  ).join("\n");
  const sessions = USERS.map(
    (user) => `(${sqlLit(sessionId(user))}, ${sqlLit(user.id)}, ${sqlLit(user.tenantId)},
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`,
  ).join(",\n");

  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};`);
}

function cleanup(): void {
  const U = userIds();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM usage_events WHERE user_id IN (${U});
DELETE FROM pdf_downloads WHERE user_id IN (${U});
DELETE FROM package_purchases WHERE user_id IN (${U});
DELETE FROM expert_requests WHERE user_id IN (${U});
DELETE FROM credits WHERE user_id IN (${U});
DELETE FROM memberships WHERE user_id IN (${U});
DELETE FROM user_sessions WHERE user_id IN (${U});
DELETE FROM organisations WHERE personal_user_id IN (${U});
DELETE FROM users WHERE id IN (${U});
DELETE FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(TENANT_ID)}, 'RA BS UI', ${sqlLit(HOST)}, 'RA BS UI',
  ${sqlLit(`RA BS UI <ra@${HOST}>`)}, ${sqlLit(`ra@${HOST}`)},
  ${sqlLit(`https://${HOST}`)}, ${sqlLit(HOST)}, 'RA BS UI',
  ${sqlLit(HOST)}, 1, 'RA BS UI', ${sqlLit(SETTINGS)});`);
  seedUsers();
}

/** Rows that must be gone after `cleanup()`, summed over every table the probe touches. */
function fixtureRowCount(): number {
  const U = userIds();
  return count(`SELECT (
    (SELECT COUNT(*) FROM users WHERE id IN (${U}))
  + (SELECT COUNT(*) FROM organisations WHERE personal_user_id IN (${U}))
  + (SELECT COUNT(*) FROM memberships WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM user_sessions WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM credits WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM usage_events WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM pdf_downloads WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM package_purchases WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM expert_requests WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM tenants WHERE id = ${sqlLit(TENANT_ID)})
  ) AS n`);
}

function preflight(): string | null {
  if (!existsSync(CONFIG_FILE)) {
    return "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first";
  }
  try {
    const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
    if (!column) {
      return "local D1 `tenants` has no site_settings column — apply migrations "
        + "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)";
    }
    for (const tenant of ["kereru", "ebatt"]) {
      const row = rows(`SELECT site_settings FROM tenants WHERE id = ${sqlLit(tenant)}`)[0];
      if (!row) {
        return tenant === "kereru"
          ? "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations "
            + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)"
          : `local D1 has no ${tenant} tenant — apply migrations first`;
      }
      if (row.site_settings !== null) return `${tenant} site_settings is not NULL (a control tenant was written)`;
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** BS-UI-seed: the fixture reads back as seeded and the control tenants are unchanged. */
function seedReadback(): string | null {
  const stored = rows(
    `SELECT site_settings, product_name FROM tenants WHERE id = ${sqlLit(TENANT_ID)}`,
  )[0];
  if (!stored) return `${TENANT_ID} tenant missing`;
  if (stored.site_settings !== SETTINGS) {
    return `${TENANT_ID} site_settings ${String(stored.site_settings)}, expected ${SETTINGS}`;
  }
  if (stored.product_name === null || stored.product_name === undefined) {
    return `${TENANT_ID} has no product_name (the settings would be ignored)`;
  }
  for (const user of USERS) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(user.id)}`) !== 1) {
      return `${user.email} was not seeded`;
    }
    if (count(`SELECT COUNT(*) AS n FROM credits WHERE user_id = ${sqlLit(user.id)}`) !== 0) {
      return `${user.email} holds a credits row before any request`;
    }
  }
  for (const tenant of ["kereru", "ebatt"]) {
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(tenant)} AND site_settings IS NULL`) !== 1) {
      return `${tenant} site_settings is not NULL after seeding`;
    }
  }
  return null;
}

function cookie(user: FixtureUser): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${sessionId(user)}`;
}

function creditsPage(user: FixtureUser, host: string): Promise<HostResponse> {
  return request(host, "/credits", { cookie: cookie(user), timeoutMs: TIMEOUT_MS });
}

/** BS-UI-a: the waived host 404s /credits; the setting-off and default hosts still serve it. */
async function legA(): Promise<string | null> {
  const waived = await creditsPage(UI_USER, HOST);
  if (waived.status !== 404) {
    return `${HOST} GET /credits HTTP ${waived.status}, expected 404: ${waived.text.slice(0, 160)}`;
  }
  for (const [user, host] of [[PB_USER, KERERU_HOST], [EB_USER, EBATT_HOST]] as const) {
    const response = await creditsPage(user, host);
    if (response.status !== 200) {
      return `${host} GET /credits HTTP ${response.status}, expected 200: ${response.text.slice(0, 160)}`;
    }
    if (!response.text.includes("Buy Credits")) {
      return `${host} GET /credits body does not contain "Buy Credits"`;
    }
  }
  return null;
}

/** BS-UI-b: a waived host's purchase route is 404 not_found before auth and before Stripe. */
async function legB(): Promise<string | null> {
  const response = await request(HOST, "/api/credits/purchase", {
    method: "POST",
    body: JSON.stringify({ packId: "single" }),
    cookie: cookie(UI_USER),
    timeoutMs: TIMEOUT_MS,
  });
  if (response.status !== 404) {
    return `${HOST} POST /api/credits/purchase HTTP ${response.status}, expected 404: ${response.text.slice(0, 160)}`;
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(response.text);
    if (typeof parsed !== "object" || parsed === null) {
      return `${HOST} purchase 404 body is not a JSON object: ${response.text.slice(0, 160)}`;
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return `${HOST} purchase 404 body is not JSON: ${response.text.slice(0, 160)}`;
  }
  if (body.success !== false) return `${HOST} purchase success ${String(body.success)}, expected false`;
  if (body.error !== "not_found") return `${HOST} purchase error ${JSON.stringify(body.error)}, expected "not_found"`;
  if ("checkoutUrl" in body) return `${HOST} purchase 404 returned a checkoutUrl`;
  return null;
}

const sites = (): { waived: BrowserSite; kereru: BrowserSite; ebatt: BrowserSite } => ({
  waived: { host: HOST, session: sessionId(UI_USER) },
  kereru: { host: KERERU_HOST, session: sessionId(PB_USER) },
  ebatt: { host: EBATT_HOST, session: sessionId(EB_USER) },
});

async function runSeedOnly(): Promise<void> {
  const problem = preflight();
  if (problem !== null) {
    probe.fail("BS-UI-setup", problem);
    return;
  }
  try {
    seed();
    await probe.leg("BS-UI-seed", async () => seedReadback());
  } finally {
    try {
      cleanup();
      probe.check("BS-UI-cleanup", fixtureRowCount() === 0, "leftover fixture rows after seed-only cleanup");
    } catch (error) {
      probe.fail("BS-UI-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
  console.log("[§8.A EBATT-899] seed-only: seeded, read back and cleaned up the ra-bs-ui fixture");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  if (problem !== null) {
    probe.fail("BS-UI-setup", problem);
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-899 preview liveness",
    });
    if (ready.status !== 200) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    seed();
    await probe.leg("BS-UI-seed", async () => seedReadback());
    await probe.leg("BS-UI-a", legA);
    await probe.leg("BS-UI-b", legB);
    if (BROWSER_ENABLED) await runBrowserLegs(probe, BASE_URL, sites());
  } catch (error) {
    probe.fail("BS-UI-setup", errorText(error));
  } finally {
    try {
      cleanup();
      probe.check("BS-UI-cleanup", fixtureRowCount() === 0, "leftover fixture rows");
    } catch (error) {
      probe.fail("BS-UI-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-899] credit waiver UI against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("BS-UI-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
