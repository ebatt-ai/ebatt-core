/**
 * EBATT-901 (engineering-charge, NR_S2) §8.A Runtime Acceptance — Sprint 6 (JSON legs + B1/B2/B3).
 *
 * A branded site's vendor offers, re-offers and waives an engineering charge; a member is refused,
 * a non-party and the buyer get 404, and the buyer sees the amount but never the private waiver
 * basis or note. Browser-free, against a routes-stripped preview; the three Chromium legs are opt-in
 * with NR2_BROWSER=1:
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-vendor-answer.ts
 *   npx tsx scripts/verify-nr-vendor-answer.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-NR2-…` / `FAIL  RA-NR2-…`; exit 1 on any FAIL or zero legs):
 *   NR2-pre      the three tables exist, every fixture row reads back, kereru's site_settings
 *                does not switch the feature on, and ra-ec902 has no defaults row.
 *   NR2-a        BUYER creates and submits RFQ1 on ra-ec902.test and creates its charge;
 *                VENDOR_ADMIN offers 123456 AUD with terms; D1, the event and the buyer view match,
 *                and the buyer body carries no private field.
 *   NR2-b        VENDOR_MEMBER offers a different amount → 403 X-2; row and event unchanged.
 *   NR2-c        VENDOR_ADMIN waives RFQ2's charge with a private basis and note; D1 and the event
 *                match; the buyer body carries neither the marker nor the waiver keys, the vendor
 *                body carries both.
 *   NR2-d        amountMinor 0, currency XYZ and amountMinor 100000001 each answer 400; the charge
 *                stays requested with no amount and no offer event.
 *   NR2-e        OUTSIDER and BUYER each offer RFQ1's charge → 404; the row is unchanged.
 *   NR2-f        VENDOR_ADMIN writes the ra-ec902 default and reads it back with and without a
 *                siteId; VENDOR_MEMBER is 403 and OUTSIDER 404; the switched-off ra-ec902-off
 *                answers 404 on GET and PUT; exactly one defaults row is unchanged.
 *   NR2-g        an AU RFQ refuses an NZD offer with offer_currency_mismatch/AUD and no row
 *                change, then accepts AUD.
 *   NR2-cleanup  the finally deleted every seeded row in FK order; a read-back finds zero.
 *   NR2-B1       (opt-in, NR2_BROWSER=1) on ra-ec902.test the seller quote page for RFQ1 shows
 *                the V-1 heading and V-13 no-share line.
 *   NR2-B2       (opt-in, NR2_BROWSER=1) on the seller quote page for RFQ3 the charge input
 *                pre-fills legF's 4321.00/AUD default after hydration.
 *   NR2-B3       (opt-in, NR2_BROWSER=1) the defaults page shows V-14/V-15 and legF's
 *                4321.00/AUD default, saves 7654.32, and a reload shows 7654.32.
 *
 * It seeds only its own ra-ec902-* rows in local D1 and deletes them in a finally; it never writes
 * kereru or org_kereru. What it does not prove: acceptance, receipt, delivery, credit or
 * notices (NR_S3–NR_S6), and production.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { runBrowserLegs } from "./lib/nr-vendor-answer-browser-leg";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER_ENABLED = process.env.NR2_BROWSER === "1";
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const CHARGES_PATH = "/api/v1/engineering-charges";
const DEFAULTS_PATH = `${CHARGES_PATH}/defaults`;
const QUOTES_PATH = "/api/v1/quotes";
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const ORG = "org_ra_ec902";
const ORG_OTHER = "org_ra_ec902_other";
const TENANT = "ra-ec902";
const TENANT_OFF = "ra-ec902-off";
const HOST = "ra-ec902.test";
const SETTINGS_ON = '{"engineeringCharge":true}';
const CREATE_BODY = { sourceType: "manual", quantity: 1 };
// Arbitrary fixture amounts (A$1,234.56 and A$6,543.21), not a price; no real vendor price is stored (R3).
const FIXTURE_AMOUNT_MINOR = 123456;
const SECOND_AMOUNT_MINOR = 654321;
const TERMS_MARKER = "RA-NR2-TERMS";
const WAIVER_MARKER = "RA-NR2-WAIVER-MARKER";
// Arbitrary fixture default (A$4,321.00), not a price; R3 forbids storing a real vendor price.
const DEFAULT_AMOUNT_MINOR = 432100;
const DEFAULT_TERMS = "RA-NR2-DEFAULT-TERMS";

interface Fixture {
  id: string;
  email: string;
  /** The fixture's org role in the site's owner org (ORG); absent means not a member. */
  ownerRole: "admin" | "member" | null;
  /** The session's stored acting org; absent falls back to the site owner / personal org. */
  actingOrg: string | null;
}

const BUYER: Fixture = {
  id: "ra902-user-buyer", email: "ra902-buyer@e2e.invalid", ownerRole: null, actingOrg: null,
};
const VENDOR_ADMIN: Fixture = {
  id: "ra902-user-vendor-admin", email: "ra902-vendor-admin@e2e.invalid",
  ownerRole: "admin", actingOrg: null,
};
const VENDOR_MEMBER: Fixture = {
  id: "ra902-user-vendor-member", email: "ra902-vendor-member@e2e.invalid",
  ownerRole: "member", actingOrg: null,
};
const OUTSIDER: Fixture = {
  id: "ra902-user-outsider", email: "ra902-outsider@e2e.invalid",
  ownerRole: null, actingOrg: ORG_OTHER,
};
const FIXTURES: readonly Fixture[] = [BUYER, VENDOR_ADMIN, VENDOR_MEMBER, OUTSIDER];

interface FixtureTenant {
  id: string;
  host: string;
  displayName: string;
  productName: string;
  settings: string | null;
}
const TENANTS: readonly FixtureTenant[] = [
  { id: TENANT, host: HOST, displayName: "RA EC 902", productName: "RA EC 902", settings: SETTINGS_ON },
  {
    id: TENANT_OFF, host: "ra-ec902-off.test", displayName: "RA EC 902 OFF",
    productName: "RA EC 902 OFF", settings: null,
  },
];

const probe = createProbe("EBATT-901");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const sqlList = (values: readonly string[]): string => values.map(sqlLit).join(", ");
const userIds = (): string => sqlList(FIXTURES.map((f) => f.id));
const tenantIds = (): string => sqlList(TENANTS.map((t) => t.id));
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const personalOrgIds = (): string => sqlList(FIXTURES.map(personalOrgId));
const sessionId = (f: Fixture): string => `${f.id}-session`;
const cookieFor = (f: Fixture): string => `${COOKIE_NAME}=${sessionId(f)}`;
const fixtureRfqs = `SELECT id FROM quote_requests WHERE user_id IN (${userIds()})`;
const fixtureChargeOwners = `SELECT id FROM engineering_charges
  WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()})`;

let rfq1: string | null = null;
let rfq2: string | null = null;
let rfq3: string | null = null;
let rfq5: string | null = null;
let charge1: string | null = null;

/** Deletes every row this probe seeds or creates, child-first; runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeOwners});
DELETE FROM engineering_charges WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()});
DELETE FROM engineering_charge_defaults WHERE site_id IN (${tenantIds()});
DELETE FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs});
DELETE FROM quote_requests WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM organisations WHERE personal_user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM tenants WHERE id IN (${tenantIds()});
DELETE FROM capability_grants WHERE org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)});`);
  rfq1 = null;
  rfq2 = null;
  rfq3 = null;
  rfq5 = null;
  charge1 = null;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status)
VALUES
  (${sqlLit(ORG)}, 'ra-ec902', 'business', 'RA EC 902', 'active'),
  (${sqlLit(ORG_OTHER)}, 'ra-ec902-other', 'business', 'RA EC 902 Other', 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG)}, 'C3', 'active'),
  (${sqlLit(ORG)}, 'C5', 'active');`);

  for (const tenant of TENANTS) {
    const settings = tenant.settings === null ? "NULL" : sqlLit(tenant.settings);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(tenant.id)}, ${sqlLit(tenant.displayName)}, ${sqlLit(tenant.host)},
  ${sqlLit(tenant.displayName)}, ${sqlLit(`${tenant.id}@e2e.invalid`)},
  ${sqlLit(`${tenant.id}@e2e.invalid`)}, ${sqlLit(`https://${tenant.host}`)}, ${sqlLit(tenant.host)},
  ${sqlLit(tenant.id)}, ${sqlLit(tenant.host)}, 1, ${sqlLit(tenant.productName)},
  ${settings}, ${sqlLit(ORG)});`);
  }

  for (const fixture of FIXTURES) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'e2e.invalid', 'business',
  'RA', '902', 'active', ${sqlLit(TENANT)}, 'user',
  ${sqlLit(`${fixture.id}-token`)}, datetime('now', '+1 hour'));
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(personalOrgId(fixture))}, ${sqlLit(`u-${fixture.id}`)}, 'personal',
  'Personal workspace', ${sqlLit(fixture.id)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(personalOrgId(fixture))}, 'owner', 'all', 1, 'backfill');`);
    if (fixture.ownerRole !== null) {
      runSqlite(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(ORG)}, ${sqlLit(fixture.ownerRole)}, 'own', 0, 'operator');`);
    }
    if (fixture.actingOrg !== null) {
      runSqlite(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.actingOrg)}, 'admin', 'own', 0, 'operator');`);
    }
    const acting = fixture.actingOrg === null ? "NULL" : sqlLit(fixture.actingOrg);
    runSqlite(`INSERT INTO user_sessions
  (id, user_id, tenant_id, acting_org_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(sessionId(fixture))}, ${sqlLit(fixture.id)}, ${sqlLit(TENANT)}, ${acting},
  '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`);
  }
}

/** True when the stored kereru site_settings switches the feature on. */
function kereruChargeOn(): boolean {
  const row = rows(`SELECT site_settings FROM tenants WHERE id = 'kereru'`)[0];
  if (row === undefined || row.site_settings === null || row.site_settings === undefined) return false;
  try {
    const parsed = JSON.parse(String(row.site_settings)) as Record<string, unknown>;
    return parsed.engineeringCharge === true;
  } catch {
    // Fail closed: unparseable settings are treated as "on" so preflight refuses to seed over them.
    return true;
  }
}

/** Schema/precondition checks that do not need the fixtures; null when ready. */
function localPreflight(): string | null {
  try {
    for (const table of [
      "engineering_charges", "engineering_charge_events", "engineering_charge_defaults",
    ]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations (through 0126) first`;
      }
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru'`) !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(KERERU_HOST)}`) !== 1) {
      return `local D1 has no tenant answering on ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`;
    }
    if (kereruChargeOn()) {
      return "kereru already switches engineeringCharge on — NR2-pre's precondition does not hold";
    }
    if (count(`SELECT COUNT(*) AS n FROM engineering_charge_defaults WHERE site_id = ${sqlLit(TENANT)}`) !== 0) {
      return `${TENANT} already has a defaults row — the fixtures need a clean start`;
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** The seed read-back; null when every fixture row is present and holds its value. */
function readBack(): string | null {
  for (const tenant of TENANTS) {
    const row = rows(`SELECT id, domain, product_name, owner_org_id, site_settings FROM tenants
      WHERE id = ${sqlLit(tenant.id)}`)[0];
    if (row === undefined) return `${tenant.id}: tenant row not read back`;
    const stored = row.site_settings === null || row.site_settings === undefined
      ? null
      : String(row.site_settings);
    const expected = String(row.domain) === tenant.host
      && String(row.product_name) === tenant.productName
      && String(row.owner_org_id) === ORG && stored === tenant.settings;
    if (!expected) return `${tenant.id}: seeded tenant row does not match`;
  }
  for (const fixture of FIXTURES) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(fixture.id)}
        AND tenant_id = ${sqlLit(TENANT)}`) !== 1) return `${fixture.id}: user row not read back`;
    const acting = fixture.actingOrg === null
      ? "acting_org_id IS NULL"
      : `acting_org_id = ${sqlLit(fixture.actingOrg)}`;
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(sessionId(fixture))}
        AND tenant_id = ${sqlLit(TENANT)} AND ${acting}`) !== 1) {
      return `${fixture.id}: session row (or acting org) not read back`;
    }
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(personalOrgId(fixture))}`) !== 1) {
      return `${fixture.id}: personal membership not read back`;
    }
  }
  for (const fixture of [VENDOR_ADMIN, VENDOR_MEMBER]) {
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(ORG)} AND role = ${sqlLit(String(fixture.ownerRole))}`) !== 1) {
      return `${fixture.id}: ${String(fixture.ownerRole)} membership of ${ORG} not read back`;
    }
  }
  for (const fixture of FIXTURES) {
    if (fixture.actingOrg === null) continue;
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(fixture.actingOrg)} AND role = 'admin'`) !== 1) {
      return `${fixture.id}: admin membership of ${fixture.actingOrg} not read back`;
    }
  }
  for (const org of [ORG, ORG_OTHER]) {
    if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(org)}
        AND kind = 'business' AND status = 'active'`) !== 1) {
      return `${org}: business org row not read back`;
    }
  }
  if (count(`SELECT COUNT(*) AS n FROM capability_grants WHERE org_id = ${sqlLit(ORG)}
      AND capability IN ('C3', 'C5') AND status = 'active'`) !== 2) {
    return "C3/C5 grants not read back";
  }
  return null;
}

/** Every table this probe writes; each count must be zero after cleanup. */
function residue(): string[] {
  const left: string[] = [];
  const checks: ReadonlyArray<readonly [string, string]> = [
    ["charge events", `SELECT COUNT(*) AS n FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeOwners})`],
    ["charges", `SELECT COUNT(*) AS n FROM engineering_charges
      WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()})`],
    ["defaults", `SELECT COUNT(*) AS n FROM engineering_charge_defaults WHERE site_id IN (${tenantIds()})`],
    ["rfq invitations", `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs})`],
    ["rfq junctions", `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs})`],
    ["quote requests", `SELECT COUNT(*) AS n FROM quote_requests WHERE user_id IN (${userIds()})`],
    ["memberships", `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["sessions", `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`],
    ["personal orgs", `SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id IN (${userIds()})`],
    ["users", `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["tenants", `SELECT COUNT(*) AS n FROM tenants WHERE id IN (${tenantIds()})`],
    ["grants", `SELECT COUNT(*) AS n FROM capability_grants WHERE org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`],
    ["business orgs", `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`],
  ];
  for (const [label, sql] of checks) {
    const n = count(sql);
    if (n !== 0) left.push(`${label}=${n}`);
  }
  return left;
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
}

/** A request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-901-probe",
    "x-forwarded-for": "127.0.0.1",
    "accept-encoding": "identity",
    host,
    connection: "close",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  const method = opts.method ?? "GET";

  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let json: Record<string, unknown> | null = null;
        try {
          json = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, json, raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-901 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const resultOf = (response: HostResponse): Record<string, unknown> | null =>
  response.json?.success === true ? objectOf(response.json.result) : null;
const errorOf = (response: HostResponse): Record<string, unknown> | null =>
  objectOf(response.json?.error);
const chargeOf = (result: Record<string, unknown> | null): Record<string, unknown> | null =>
  objectOf(result?.charge);

/** Creates a draft through the real route, then submits it; throws with the body on failure. */
async function createAndSubmit(
  fixture: Fixture, host: string, label: string, extra: Record<string, unknown> = {},
): Promise<string> {
  const created = await call(QUOTES_PATH, host, {
    method: "POST",
    body: { ...CREATE_BODY, ...extra, title: `RA-NR2 ${label} RFQ` },
    cookie: cookieFor(fixture),
  });
  const id = objectOf(created.json?.result)?.id;
  if (created.status !== HTTP_CREATED || typeof id !== "string") {
    throw new Error(`${label}: create answered ${created.status}; body ${clip(created.raw)}`);
  }
  const submitted = await call(`${QUOTES_PATH}/${id}/submit`, host, {
    method: "POST", cookie: cookieFor(fixture),
  });
  if (submitted.status !== HTTP_OK || submitted.json?.success !== true) {
    throw new Error(`${label}: submit answered ${submitted.status}; body ${clip(submitted.raw)}`);
  }
  return id;
}

/** Creates a charge through the real buyer route and returns its id, or throws. */
async function createCharge(fixture: Fixture, host: string, rfqId: string, label: string): Promise<string> {
  const response = await call(CHARGES_PATH, host, {
    method: "POST", cookie: cookieFor(fixture), body: { rfqId },
  });
  if (response.status !== HTTP_CREATED || response.json?.success !== true) {
    throw new Error(`${label}: charge POST answered ${response.status}; body ${clip(response.raw)}`);
  }
  const id = String(chargesFor(rfqId)[0]?.id ?? "");
  if (id === "") throw new Error(`${label}: charge row not read back`);
  return id;
}

function chargesFor(rfqId: string): Record<string, unknown>[] {
  return rows(`SELECT id, status, vendor_org_id, site_id, buyer_org_id, buyer_user_id,
      amount_minor, currency, vendor_terms, waiver_basis, waiver_note
    FROM engineering_charges WHERE rfq_id = ${sqlLit(rfqId)}`);
}
function chargeRow(id: string): Record<string, unknown> | undefined {
  return rows(`SELECT status, amount_minor, currency, vendor_terms, waiver_basis, waiver_note
    FROM engineering_charges WHERE id = ${sqlLit(id)}`)[0];
}
function eventsFor(id: string): Record<string, unknown>[] {
  return rows(`SELECT event, actor_side, actor_user_id, amount_minor, currency
    FROM engineering_charge_events WHERE charge_id = ${sqlLit(id)} ORDER BY at, rowid`);
}
function eventCount(id: string, event: string): number {
  const filtered = eventsFor(id).filter((row) => String(row.event) === event);
  return filtered.length;
}
function offer(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/offer`, host, { method: "POST", cookie: cookieFor(fixture), body });
}
function waive(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/waive`, host, { method: "POST", cookie: cookieFor(fixture), body });
}
function getCharge(fixture: Fixture, host: string, rfqId: string): Promise<HostResponse> {
  return call(`${CHARGES_PATH}?rfqId=${encodeURIComponent(rfqId)}`, host, { cookie: cookieFor(fixture) });
}
function putDefaults(fixture: Fixture, host: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(DEFAULTS_PATH, host, { method: "PUT", cookie: cookieFor(fixture), body });
}
function getDefaults(fixture: Fixture, host: string, siteId?: string): Promise<HostResponse> {
  const query = siteId === undefined ? "" : `?siteId=${encodeURIComponent(siteId)}`;
  return call(`${DEFAULTS_PATH}${query}`, host, { cookie: cookieFor(fixture) });
}
function fixtureDefaultsRows(): Record<string, unknown>[] {
  return rows(`SELECT site_id, vendor_org_id, amount_minor, currency, vendor_terms
    FROM engineering_charge_defaults WHERE site_id IN (${tenantIds()}) ORDER BY site_id`);
}

/** RA-NR2-a: the vendor offers and the buyer sees the amount with no private field. */
async function legA(): Promise<string | null> {
  rfq1 = await createAndSubmit(BUYER, HOST, "NR2-a");
  charge1 = await createCharge(BUYER, HOST, rfq1, "NR2-a");
  const response = await offer(VENDOR_ADMIN, HOST, charge1, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD", terms: TERMS_MARKER,
  });
  if (response.status !== HTTP_OK || resultOf(response)?.viewer !== "vendor") {
    return `NR2-a: offer status ${response.status}; body ${clip(response.raw)}`;
  }
  const row = chargeRow(charge1);
  const stored = row !== undefined && String(row.status) === "offered"
    && Number(row.amount_minor) === FIXTURE_AMOUNT_MINOR && String(row.currency) === "AUD"
    && String(row.vendor_terms) === TERMS_MARKER && row.waiver_basis === null && row.waiver_note === null;
  if (!stored) return `NR2-a: stored charge ${clip(row)}`;
  const events = eventsFor(charge1).filter((e) => String(e.event) === "offer");
  if (events.length !== 1 || String(events[0].actor_side) !== "vendor"
      || String(events[0].actor_user_id) !== VENDOR_ADMIN.id
      || Number(events[0].amount_minor) !== FIXTURE_AMOUNT_MINOR
      || String(events[0].currency) !== "AUD") {
    return `NR2-a: offer events ${clip(events)}`;
  }
  const buyer = await getCharge(BUYER, HOST, rfq1);
  const buyerCharge = chargeOf(resultOf(buyer));
  if (buyer.status !== HTTP_OK || Number(buyerCharge?.amountMinor) !== FIXTURE_AMOUNT_MINOR
      || String(buyerCharge?.currency) !== "AUD") {
    return `NR2-a: buyer view status ${buyer.status}; body ${clip(buyer.raw)}`;
  }
  for (const forbidden of ["waiverNote", "waiverBasis", "buyerNote"]) {
    if (buyer.raw.includes(forbidden)) return `NR2-a: buyer body leaks ${forbidden}`;
  }
  return null;
}

/** RA-NR2-b: a member's offer is refused and changes nothing. */
async function legB(): Promise<string | null> {
  if (charge1 === null) return "NR2-b: charge missing (leg a did not run)";
  const before = chargeRow(charge1);
  const response = await offer(VENDOR_MEMBER, HOST, charge1, {
    amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
  });
  const error = errorOf(response);
  if (response.status !== HTTP_FORBIDDEN || response.json?.success !== false || error === null) {
    return `NR2-b: status ${response.status}; body ${clip(response.raw)}`;
  }
  if (String(error.message) !== "Your role cannot change this request") {
    return `NR2-b: message ${String(error.message)}`;
  }
  if (Number(chargeRow(charge1)?.amount_minor) !== Number(before?.amount_minor)
      || eventCount(charge1, "offer") !== 1) {
    return "NR2-b: the refused offer changed the row or the events";
  }
  return null;
}

/** RA-NR2-c: the vendor waives; the buyer body never carries the private basis or note. */
async function legC(): Promise<string | null> {
  rfq2 = await createAndSubmit(BUYER, HOST, "NR2-c");
  const charge2 = await createCharge(BUYER, HOST, rfq2, "NR2-c");
  const response = await waive(VENDOR_ADMIN, HOST, charge2, {
    basis: "relationship", note: WAIVER_MARKER,
  });
  if (response.status !== HTTP_OK) return `NR2-c: waive status ${response.status}; body ${clip(response.raw)}`;
  const row = chargeRow(charge2);
  const stored = row !== undefined && String(row.status) === "waived"
    && row.amount_minor === null && row.currency === null && row.vendor_terms === null
    && String(row.waiver_basis) === "relationship" && String(row.waiver_note) === WAIVER_MARKER;
  if (!stored) return `NR2-c: stored charge ${clip(row)}`;
  const events = eventsFor(charge2).filter((e) => String(e.event) === "waive");
  if (events.length !== 1 || String(events[0].actor_user_id) !== VENDOR_ADMIN.id
      || events[0].amount_minor !== null) {
    return `NR2-c: waive events ${clip(events)}`;
  }
  const buyer = await getCharge(BUYER, HOST, rfq2);
  for (const forbidden of [WAIVER_MARKER, "waiverNote", "waiverBasis"]) {
    if (buyer.raw.includes(forbidden)) return `NR2-c: buyer body leaks ${forbidden}`;
  }
  const vendor = await getCharge(VENDOR_ADMIN, HOST, rfq2);
  for (const present of [WAIVER_MARKER, "waiverNote", "waiverBasis"]) {
    if (!vendor.raw.includes(present)) return `NR2-c: vendor body is missing ${present}`;
  }
  return null;
}

/** RA-NR2-d: every invalid body is 400 and changes nothing. */
async function legD(): Promise<string | null> {
  rfq3 = await createAndSubmit(BUYER, HOST, "NR2-d");
  const charge3 = await createCharge(BUYER, HOST, rfq3, "NR2-d");
  const bodies: Record<string, unknown>[] = [
    { amountMinor: 0, currency: "AUD" },
    { amountMinor: FIXTURE_AMOUNT_MINOR, currency: "XYZ" },
    { amountMinor: 100000001, currency: "AUD" },
  ];
  for (const body of bodies) {
    const response = await offer(VENDOR_ADMIN, HOST, charge3, body);
    if (response.status !== HTTP_BAD_REQUEST || response.json?.success !== false) {
      return `NR2-d: ${clip(body)} answered ${response.status}; body ${clip(response.raw)}`;
    }
  }
  const row = chargeRow(charge3);
  if (String(row?.status) !== "requested" || row?.amount_minor !== null
      || eventCount(charge3, "offer") !== 0) {
    return `NR2-d: a refused body changed the charge ${clip(row)}`;
  }
  return null;
}

/** RA-NR2-e: a non-party and the buyer each get 404 and change nothing. */
async function legE(): Promise<string | null> {
  if (charge1 === null) return "NR2-e: charge missing (leg a did not run)";
  const before = chargeRow(charge1);
  for (const fixture of [OUTSIDER, BUYER]) {
    const response = await offer(fixture, HOST, charge1, {
      amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
    });
    if (response.status !== HTTP_NOT_FOUND || response.json?.success !== false) {
      return `NR2-e: ${fixture.id} status ${response.status}; body ${clip(response.raw)}`;
    }
  }
  if (Number(chargeRow(charge1)?.amount_minor) !== Number(before?.amount_minor)
      || eventCount(charge1, "offer") !== 1) {
    return "NR2-e: a refused caller changed the row or the events";
  }
  return null;
}

/** RA-NR2-f: the site default round-trips, role/ownership is refused, and the off site 404s (A3). */
async function legF(): Promise<string | null> {
  const written = await putDefaults(VENDOR_ADMIN, HOST, {
    siteId: TENANT, amountMinor: DEFAULT_AMOUNT_MINOR, currency: "AUD", terms: DEFAULT_TERMS,
  });
  if (written.status !== HTTP_OK) {
    return `NR2-f: PUT status ${written.status}; body ${clip(written.raw)}`;
  }
  const isDefault = (value: Record<string, unknown> | null): boolean =>
    Number(value?.amountMinor) === DEFAULT_AMOUNT_MINOR && String(value?.currency) === "AUD"
      && String(value?.vendorTerms) === DEFAULT_TERMS;
  const byId = await getDefaults(VENDOR_ADMIN, HOST, TENANT);
  const byIdResult = resultOf(byId);
  const byIdSite = objectOf(byIdResult?.site);
  if (byId.status !== HTTP_OK || String(byIdSite?.id) !== TENANT
      || String(byIdSite?.displayName) !== "RA EC 902" || !isDefault(objectOf(byIdResult?.defaults))) {
    return `NR2-f: GET with siteId status ${byId.status}; body ${clip(byId.raw)}`;
  }
  const noSite = await getDefaults(VENDOR_ADMIN, HOST);
  const noSiteResult = resultOf(noSite);
  if (noSite.status !== HTTP_OK || String(objectOf(noSiteResult?.site)?.id) !== TENANT
      || !isDefault(objectOf(noSiteResult?.defaults))) {
    return `NR2-f: GET without siteId status ${noSite.status}; body ${clip(noSite.raw)}`;
  }
  const before = fixtureDefaultsRows();
  const member = await putDefaults(VENDOR_MEMBER, HOST, {
    siteId: TENANT, amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
  });
  if (member.status !== HTTP_FORBIDDEN) {
    return `NR2-f: member PUT status ${member.status}; body ${clip(member.raw)}`;
  }
  const outsider = await putDefaults(OUTSIDER, HOST, {
    siteId: TENANT, amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
  });
  if (outsider.status !== HTTP_NOT_FOUND) {
    return `NR2-f: outsider PUT status ${outsider.status}; body ${clip(outsider.raw)}`;
  }
  const offGet = await getDefaults(VENDOR_ADMIN, HOST, TENANT_OFF);
  if (offGet.status !== HTTP_NOT_FOUND) {
    return `NR2-f: off-site GET status ${offGet.status}; body ${clip(offGet.raw)}`;
  }
  const offPut = await putDefaults(VENDOR_ADMIN, HOST, {
    siteId: TENANT_OFF, amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
  });
  if (offPut.status !== HTTP_NOT_FOUND) {
    return `NR2-f: off-site PUT status ${offPut.status}; body ${clip(offPut.raw)}`;
  }
  const after = fixtureDefaultsRows();
  const unchanged = before.length === 1 && after.length === 1
    && String(after[0].site_id) === TENANT && String(after[0].vendor_org_id) === ORG
    && Number(after[0].amount_minor) === DEFAULT_AMOUNT_MINOR
    && String(after[0].currency) === "AUD" && String(after[0].vendor_terms) === DEFAULT_TERMS;
  if (!unchanged) return `NR2-f: defaults rows before ${clip(before)} after ${clip(after)}`;
  return null;
}

/** RA-NR2-g: an AU RFQ refuses NZD with offer_currency_mismatch and accepts AUD. */
async function legG(): Promise<string | null> {
  rfq5 = await createAndSubmit(BUYER, HOST, "NR2-g", { deliveryCountry: "AU" });
  const charge5 = await createCharge(BUYER, HOST, rfq5, "NR2-g");
  const refused = await offer(VENDOR_ADMIN, HOST, charge5, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "NZD",
  });
  const details = objectOf(errorOf(refused)?.details);
  if (refused.status !== HTTP_BAD_REQUEST || details?.code !== "offer_currency_mismatch"
      || details?.currency !== "AUD") {
    return `NR2-g: NZD offer status ${refused.status}; body ${clip(refused.raw)}`;
  }
  const row = chargeRow(charge5);
  if (String(row?.status) !== "requested" || row?.amount_minor !== null
      || eventCount(charge5, "offer") !== 0) {
    return `NR2-g: the refused offer changed the charge ${clip(row)}`;
  }
  const accepted = await offer(VENDOR_ADMIN, HOST, charge5, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (accepted.status !== HTTP_OK || String(chargeRow(charge5)?.status) !== "offered") {
    return `NR2-g: AUD offer status ${accepted.status}; body ${clip(accepted.raw)}`;
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR2-seed", async () => {
    const problem = localPreflight();
    if (problem !== null) return problem;
    try {
      seed();
      return readBack();
    } finally {
      cleanup();
    }
  });
  try {
    const left = residue();
    probe.check("NR2-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR2-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-901] seed-only: seeded, read back and cleaned up ${FIXTURES.length} users / ${TENANTS.length} tenants`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR2-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR2-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-901 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("NR2-pre", async () => readBack());
    await probe.leg("NR2-a", legA);
    await probe.leg("NR2-b", legB);
    await probe.leg("NR2-c", legC);
    await probe.leg("NR2-d", legD);
    await probe.leg("NR2-e", legE);
    await probe.leg("NR2-f", legF);
    await probe.leg("NR2-g", legG);
    if (BROWSER_ENABLED) {
      await runBrowserLegs(probe, BASE_URL, {
        adminSession: sessionId(VENDOR_ADMIN),
        rfqOffered: rfq1,
        rfqRequested: rfq3,
        siteDisplayName: TENANTS[0].displayName,
      });
    }
  } catch (error) {
    probe.fail("NR2-setup", errorText(error));
  } finally {
    try {
      cleanup();
      const left = residue();
      probe.check("NR2-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR2-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-901] engineering-charge vendor answer against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR2-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
