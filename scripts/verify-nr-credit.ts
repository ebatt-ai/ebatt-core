/**
 * EBATT-905 (engineering-charge, NR_S4) §8.A Runtime Acceptance — Sprint 2 (creation and delivery).
 *
 * After a vendor records a buyer's engineering charge as received, the firm quote it creates from
 * that RFQ carries one `rebate` line of minus the receipt; a quote in another currency is refused;
 * an RFQ with no charge and one on ebatt.ai write exactly the lines sent. The vendor then confirms
 * and issues the quote and records delivery only when the quote carries (received) or lacks
 * (waived) the credit. Browser-free, against a routes-stripped preview.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-credit.ts
 *   npx tsx scripts/verify-nr-credit.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-NR4-…` / `FAIL  RA-NR4-…`; exit 1 on any FAIL or zero legs):
 *   NR4-pre      the charge and quote tables exist, ebatt and kereru exist, kereru does not
 *                switch the feature on, every fixture row reads back, ra-ec905 has no leftovers.
 *   NR4-a        BUYER creates and submits RFQ_A on ra-ec905.test; a received charge of 123456 AUD
 *                is seeded; VENDOR_ADMIN creates a quote in market AU with one 500000 product →
 *                201 with two lines, the second the S-22 rebate of minus the receipt, and the
 *                totals 376544 / 50000 / 426544.
 *   NR4-b        the same RFQ quoted in market NZ → 409 credit_currency_mismatch with X-7 AUD, and
 *                RFQ_A's quote count is unchanged.
 *   NR4-f        RFQ_F (no charge, ra-ec905.test) and RFQ_EB (ebatt.ai, with a pending site_owner
 *                invitation) each create a quote whose lines are exactly the lines sent.
 *   NR4-g        the quote view lists the S-22 line at unitPriceMinor -123456 and totalMinor 426544.
 *   NR4-c        quote A is confirmed and issued; progress delivered → 200 and the charge stores the
 *                delivery and the credit with one deliver and one credited event.
 *   NR4-d        an issued quote without the credit is refused with 409 credit_missing.
 *   NR4-e        a waived charge quotes without a credit and delivers with credited_amount_minor NULL.
 *   NR4-cleanup  the finally deleted every seeded/created row in FK order; a read-back finds zero.
 *   NR4-seed     (--seed-only) the preflight and fixture read-back pass without HTTP.
 *
 * It seeds only its own ra-ec905-* rows in local D1 and deletes them in a finally; it never writes
 * kereru or org_kereru. What it does not prove: production or real site enablement.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { CHARGE_ERRORS, CREDIT_LINE_DESCRIPTION } from "../src/lib/engineering-charge/copy";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const QUOTES_PATH = "/api/v1/quotes";
const FROM_RFQ_PATH = `${QUOTES_PATH}/from-rfq`;
const CHARGES_PATH = "/api/v1/engineering-charges";
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const TENANT = "ra-ec905";
const HOST = "ra-ec905.test";
const EBATT_HOST = "ebatt.ai";
const DISPLAY_NAME = "RA EC 905";
const SETTINGS_ON = '{"engineeringCharge":true}';
const ORG = "org_ra_ec905";
const ORG_OTHER = "org_ra_ec905_other";
const CREATE_BODY = { sourceType: "manual", quantity: 1 };
const WAIT_AFTER_CLEANUP_MS = 250;
// Arbitrary fixture amount (A$1,234.56), not a price; no real vendor price is stored (R3).
const FIXTURE_AMOUNT_MINOR = 123456;
// Arbitrary fixture product line (A$5,000.00), also not a price (R3).
const PRODUCT_MINOR = 500000;
const PRODUCT_LINES = [
  { kind: "product", description: "RA-NR4 battery rack", quantity: 1, unitPriceMinor: PRODUCT_MINOR },
];

interface FixtureSession {
  tenantId: string;
  actingOrgId: string | null;
}

interface Fixture {
  id: string;
  email: string;
  homeTenant: string;
  /** The fixture's org role in the site's owner org (ORG); absent means not a member. */
  ownerRole: "admin" | "member" | null;
  /** A membership of another org named by its session's acting org. */
  otherOrgRole: "admin" | null;
  sessions: readonly FixtureSession[];
}

const BUYER: Fixture = {
  id: "ra905-user-buyer", email: "ra905-buyer@e2e.invalid", homeTenant: TENANT,
  ownerRole: null, otherOrgRole: null, sessions: [{ tenantId: TENANT, actingOrgId: null }],
};
const VENDOR_ADMIN: Fixture = {
  id: "ra905-user-vendor-admin", email: "ra905-vendor-admin@e2e.invalid", homeTenant: "ebatt",
  ownerRole: "admin", otherOrgRole: null,
  sessions: [
    { tenantId: TENANT, actingOrgId: null },
    { tenantId: "ebatt", actingOrgId: ORG },
  ],
};
const VENDOR_MEMBER: Fixture = {
  id: "ra905-user-vendor-member", email: "ra905-vendor-member@e2e.invalid", homeTenant: TENANT,
  ownerRole: "member", otherOrgRole: null,
  sessions: [{ tenantId: TENANT, actingOrgId: null }],
};
const OUTSIDER: Fixture = {
  id: "ra905-user-outsider", email: "ra905-outsider@e2e.invalid", homeTenant: TENANT,
  ownerRole: null, otherOrgRole: "admin",
  sessions: [{ tenantId: TENANT, actingOrgId: ORG_OTHER }],
};
const EB_BUYER: Fixture = {
  id: "ra905-user-eb-buyer", email: "ra905-eb-buyer@e2e.invalid", homeTenant: "ebatt",
  ownerRole: null, otherOrgRole: null, sessions: [{ tenantId: "ebatt", actingOrgId: null }],
};
const FIXTURES: readonly Fixture[] = [BUYER, VENDOR_ADMIN, VENDOR_MEMBER, OUTSIDER, EB_BUYER];

const probe = createProbe("EBATT-905");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const sqlList = (values: readonly string[]): string => values.map(sqlLit).join(", ");
const userIds = (): string => sqlList(FIXTURES.map((f) => f.id));
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const sessionId = (f: Fixture, tenantId: string): string => `${f.id}-session-${tenantId}`;
const cookieFor = (f: Fixture, tenantId: string): string =>
  `${COOKIE_NAME}=${sessionId(f, tenantId)}`;
const fixtureRfqs = `SELECT id FROM quote_requests WHERE user_id IN (${userIds()})`;
const fixtureQuoteIds = `SELECT id FROM quotes
  WHERE seller_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)}) OR rfq_id IN (${fixtureRfqs})`;
const fixtureChargeOwners = `SELECT id FROM engineering_charges
  WHERE rfq_id IN (${fixtureRfqs}) OR vendor_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`;

let rfqA: string | null = null;
let quoteA: string | null = null;
let chargeA: string | null = null;
let rfqD: string | null = null;
let quoteD: string | null = null;
let rfqE: string | null = null;
let quoteE: string | null = null;
let chargeE: string | null = null;
let rfqF: string | null = null;
let rfqEb: string | null = null;

/** Deletes every row this probe seeds or creates, child-first; runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeOwners});
DELETE FROM engineering_charges WHERE rfq_id IN (${fixtureRfqs}) OR vendor_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)});
DELETE FROM quote_lines WHERE quote_id IN (${fixtureQuoteIds});
DELETE FROM quotes WHERE seller_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)}) OR rfq_id IN (${fixtureRfqs});
DELETE FROM usage_events WHERE tenant_id = ${sqlLit(TENANT)} OR user_id IN (${userIds()});
DELETE FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs});
DELETE FROM quote_requests WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM organisations WHERE personal_user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM tenants WHERE id = ${sqlLit(TENANT)};
DELETE FROM capability_grants WHERE org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)});`);
  rfqA = null;
  quoteA = null;
  chargeA = null;
  rfqD = null;
  quoteD = null;
  rfqE = null;
  quoteE = null;
  chargeE = null;
  rfqF = null;
  rfqEb = null;
}

/** Seeds the tenant, its owner org, the fixture users and their sessions. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status)
VALUES
  (${sqlLit(ORG)}, 'ra-ec905', 'business', ${sqlLit(DISPLAY_NAME)}, 'active'),
  (${sqlLit(ORG_OTHER)}, 'ra-ec905-other', 'business', 'RA EC 905 Other', 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG)}, 'C3', 'active'),
  (${sqlLit(ORG)}, 'C5', 'active');
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(TENANT)}, ${sqlLit(DISPLAY_NAME)}, ${sqlLit(HOST)},
  ${sqlLit(DISPLAY_NAME)}, ${sqlLit(`${TENANT}@e2e.invalid`)}, ${sqlLit(`${TENANT}@e2e.invalid`)},
  ${sqlLit(`https://${HOST}`)}, ${sqlLit(HOST)}, ${sqlLit(TENANT)}, ${sqlLit(HOST)}, 1,
  ${sqlLit(DISPLAY_NAME)}, ${sqlLit(SETTINGS_ON)}, ${sqlLit(ORG)});`);

  for (const fixture of FIXTURES) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'e2e.invalid', 'business',
  'RA', '905', 'active', ${sqlLit(fixture.homeTenant)}, 'user',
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
    if (fixture.otherOrgRole !== null) {
      runSqlite(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(ORG_OTHER)}, ${sqlLit(fixture.otherOrgRole)}, 'own', 0,
  'operator');`);
    }
    for (const session of fixture.sessions) {
      const acting = session.actingOrgId === null ? "NULL" : sqlLit(session.actingOrgId);
      runSqlite(`INSERT INTO user_sessions
  (id, user_id, tenant_id, acting_org_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(sessionId(fixture, session.tenantId))}, ${sqlLit(fixture.id)},
  ${sqlLit(session.tenantId)}, ${acting}, '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1);`);
    }
  }
}

/** True when kereru's stored site_settings switches the feature on. */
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
      "quotes", "quote_lines",
    ]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master
          WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations first`;
      }
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'`) !== 1) {
      return "local D1 has no ebatt tenant — run the migrations first";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru'`) !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(KERERU_HOST)}`) !== 1) {
      return `local D1 has no tenant answering on ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`;
    }
    if (kereruChargeOn()) {
      return "kereru already switches engineeringCharge on — NR4-pre's precondition does not hold";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`) !== 0
        || count(`SELECT COUNT(*) AS n FROM organisations
            WHERE id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`) !== 0
        || count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) !== 0
        || count(`SELECT COUNT(*) AS n FROM quotes WHERE seller_org_id = ${sqlLit(ORG)}`) !== 0) {
      return `${TENANT} already has fixture rows — the run needs a clean start`;
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** The seed read-back; null when every fixture row is present and holds its value. */
function readBack(): string | null {
  const tenant = rows(`SELECT id, domain, product_name, owner_org_id, site_settings FROM tenants
    WHERE id = ${sqlLit(TENANT)}`)[0];
  if (tenant === undefined || String(tenant.domain) !== HOST
      || String(tenant.product_name) !== DISPLAY_NAME || String(tenant.owner_org_id) !== ORG
      || String(tenant.site_settings) !== SETTINGS_ON) {
    return `${TENANT}: seeded tenant row does not match`;
  }
  for (const fixture of FIXTURES) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(fixture.id)}
        AND tenant_id = ${sqlLit(fixture.homeTenant)}`) !== 1) {
      return `${fixture.id}: user row not read back`;
    }
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(personalOrgId(fixture))}`) !== 1) {
      return `${fixture.id}: personal membership not read back`;
    }
    for (const session of fixture.sessions) {
      const acting = session.actingOrgId === null
        ? "acting_org_id IS NULL"
        : `acting_org_id = ${sqlLit(session.actingOrgId)}`;
      if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(sessionId(fixture, session.tenantId))}
          AND tenant_id = ${sqlLit(session.tenantId)} AND ${acting}`) !== 1) {
        return `${fixture.id}: session row (or acting org) not read back`;
      }
    }
  }
  for (const fixture of [VENDOR_ADMIN, VENDOR_MEMBER]) {
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(ORG)} AND role = ${sqlLit(String(fixture.ownerRole))}`) !== 1) {
      return `${fixture.id}: ${String(fixture.ownerRole)} membership of ${ORG} not read back`;
    }
  }
  if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OUTSIDER.id)}
      AND org_id = ${sqlLit(ORG_OTHER)} AND role = 'admin'`) !== 1) {
    return `${OUTSIDER.id}: admin membership of ${ORG_OTHER} not read back`;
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
      WHERE rfq_id IN (${fixtureRfqs}) OR vendor_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`],
    ["quote lines", `SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id IN (${fixtureQuoteIds})`],
    ["quotes", `SELECT COUNT(*) AS n FROM quotes
      WHERE seller_org_id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)}) OR rfq_id IN (${fixtureRfqs})`],
    ["usage events", `SELECT COUNT(*) AS n FROM usage_events
      WHERE tenant_id = ${sqlLit(TENANT)} OR user_id IN (${userIds()})`],
    ["rfq invitations", `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs})`],
    ["rfq junctions", `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs})`],
    ["quote requests", `SELECT COUNT(*) AS n FROM quote_requests WHERE user_id IN (${userIds()})`],
    ["memberships", `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["sessions", `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`],
    ["personal orgs", `SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id IN (${userIds()})`],
    ["users", `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["tenant", `SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`],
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
    "user-agent": "ebatt-ra-905-probe",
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
      req.destroy(new Error(`EBATT-905 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const arrayOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(objectOf).filter((x): x is Record<string, unknown> => x !== null) : [];

/** The error's `details.code` (the credit discriminator), or null. */
function errorCode(response: HostResponse): string | null {
  const details = objectOf(objectOf(response.json?.error)?.details);
  const code = details?.code;
  return typeof code === "string" ? code : null;
}
/** The error envelope's message, or null. */
function errorMessage(response: HostResponse): string | null {
  const message = objectOf(response.json?.error)?.message;
  return typeof message === "string" ? message : null;
}

/** Creates a draft through the real route, then submits it; throws with the body on failure. */
async function createAndSubmit(
  fixture: Fixture, tenantId: string, host: string, label: string,
): Promise<string> {
  const created = await call(QUOTES_PATH, host, {
    method: "POST",
    body: { ...CREATE_BODY, title: `RA-NR4 ${label} RFQ` },
    cookie: cookieFor(fixture, tenantId),
  });
  const id = objectOf(created.json?.result)?.id;
  if (created.status !== HTTP_CREATED || typeof id !== "string") {
    throw new Error(`${label}: create answered ${created.status}; body ${clip(created.raw)}`);
  }
  const submitted = await call(`${QUOTES_PATH}/${id}/submit`, host, {
    method: "POST", cookie: cookieFor(fixture, tenantId),
  });
  if (submitted.status !== HTTP_OK || submitted.json?.success !== true) {
    throw new Error(`${label}: submit answered ${submitted.status}; body ${clip(submitted.raw)}`);
  }
  return id;
}

/** The RFQ's stored buyer org, so the seeded charge names the row the quote writer will read. */
function buyerOrgOf(rfqId: string): string | null {
  const org = rows(`SELECT org_id FROM quote_requests WHERE id = ${sqlLit(rfqId)}`)[0]?.org_id;
  return typeof org === "string" ? org : null;
}

/** Seeds one received charge directly; the receipt flow itself is NR_S3's and already proven. */
function seedReceivedCharge(rfqId: string): string {
  const buyerOrg = buyerOrgOf(rfqId);
  if (buyerOrg === null) throw new Error(`RFQ ${rfqId} has no buyer org`);
  const id = `ec_ra905_received_${rfqId}`;
  const at = "2026-12-05T00:00:00.000Z";
  runSqlite(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     received_amount_minor, received_currency, received_at)
  VALUES (${sqlLit(id)}, ${sqlLit(rfqId)}, ${sqlLit(TENANT)}, ${sqlLit(ORG)},
    ${sqlLit(buyerOrg)}, ${sqlLit(BUYER.id)}, 'received',
    ${sqlInt(FIXTURE_AMOUNT_MINOR)}, 'AUD', ${sqlLit(at)})`);
  return id;
}

/** Seeds one waived charge directly; a waiver writes no receipt. */
function seedWaivedCharge(rfqId: string): string {
  const buyerOrg = buyerOrgOf(rfqId);
  if (buyerOrg === null) throw new Error(`RFQ ${rfqId} has no buyer org`);
  const id = `ec_ra905_waived_${rfqId}`;
  const at = "2026-12-05T00:00:00.000Z";
  runSqlite(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     waiver_basis, waiver_note, created_at, updated_at)
  VALUES (${sqlLit(id)}, ${sqlLit(rfqId)}, ${sqlLit(TENANT)}, ${sqlLit(ORG)},
    ${sqlLit(buyerOrg)}, ${sqlLit(BUYER.id)}, 'waived', 'relationship', NULL,
    ${sqlLit(at)}, ${sqlLit(at)})`);
  return id;
}

/** Confirms each line through the real route, then issues; throws with the body on failure. */
async function confirmAndIssue(
  fixture: Fixture, tenantId: string, host: string, quoteId: string, lineCount: number,
): Promise<void> {
  for (let n = 1; n <= lineCount; n += 1) {
    const confirmed = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/lines/${n}/confirm`, host, {
      method: "POST", cookie: cookieFor(fixture, tenantId),
    });
    if (confirmed.status !== HTTP_OK) {
      throw new Error(`confirm line ${n} answered ${confirmed.status}; body ${clip(confirmed.raw)}`);
    }
  }
  const issued = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/issue`, host, {
    method: "POST", cookie: cookieFor(fixture, tenantId),
  });
  if (issued.status !== HTTP_OK) {
    throw new Error(`issue answered ${issued.status}; body ${clip(issued.raw)}`);
  }
}

/** POST the delivered step as the vendor. */
function deliver(
  fixture: Fixture, tenantId: string, host: string, chargeId: string, quoteId: string,
): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(chargeId)}/progress`, host, {
    method: "POST",
    cookie: cookieFor(fixture, tenantId),
    body: { step: "delivered", quoteId },
  });
}

function chargeRow(chargeId: string): Record<string, unknown> | undefined {
  return rows(`SELECT status, delivered_quote_id, credited_amount_minor, credited_currency
    FROM engineering_charges WHERE id = ${sqlLit(chargeId)}`)[0];
}
function eventCount(chargeId: string, event: string): number {
  return count(`SELECT COUNT(*) AS n FROM engineering_charge_events
    WHERE charge_id = ${sqlLit(chargeId)} AND event = ${sqlLit(event)}`);
}

/** POST /api/v1/quotes/from-rfq as the fixture on `tenantId`; every body carries a 2099 expiry. */
function fromRfq(
  fixture: Fixture, tenantId: string, host: string, rfqId: string, marketId: string,
): Promise<HostResponse> {
  return call(FROM_RFQ_PATH, host, {
    method: "POST",
    cookie: cookieFor(fixture, tenantId),
    body: { rfqId, marketId, validUntil: "2099-12-31", lines: PRODUCT_LINES },
  });
}

function quoteRow(quoteId: string): Record<string, unknown> | undefined {
  return rows(`SELECT subtotal_minor, tax_minor, total_minor FROM quotes
    WHERE id = ${sqlLit(quoteId)}`)[0];
}
function quoteLines(quoteId: string): Record<string, unknown>[] {
  return rows(`SELECT line_no, kind, description, quantity, unit_price_minor, line_total_minor,
      taxable FROM quote_lines WHERE quote_id = ${sqlLit(quoteId)} ORDER BY line_no`);
}

/** RA-NR4-a: the received charge puts one S-22 rebate line on the quote, and the totals are net. */
async function legA(): Promise<string | null> {
  rfqA = await createAndSubmit(BUYER, TENANT, HOST, "NR4-a");
  chargeA = seedReceivedCharge(rfqA);
  const created = await fromRfq(VENDOR_ADMIN, TENANT, HOST, rfqA, "AU");
  if (created.status !== HTTP_CREATED) {
    return `NR4-a: from-rfq ${created.status}; body ${clip(created.raw)}`;
  }
  const id = objectOf(created.json?.result)?.quoteId;
  if (typeof id !== "string") return `NR4-a: no quoteId; body ${clip(created.raw)}`;
  quoteA = id;

  const lines = quoteLines(id);
  if (lines.length !== 2) return `NR4-a: ${lines.length} lines; ${clip(lines)}`;
  const credit = lines[1];
  const okLine = credit.kind === "rebate"
    && credit.description === CREDIT_LINE_DESCRIPTION
    && Number(credit.quantity) === 1
    && Number(credit.unit_price_minor) === -FIXTURE_AMOUNT_MINOR
    && Number(credit.line_total_minor) === -FIXTURE_AMOUNT_MINOR
    && Number(credit.taxable) === 0;
  if (!okLine) return `NR4-a: credit line ${clip(credit)}`;

  const quote = quoteRow(id);
  if (quote === undefined || Number(quote.subtotal_minor) !== PRODUCT_MINOR - FIXTURE_AMOUNT_MINOR
      || Number(quote.tax_minor) !== 50000
      || Number(quote.total_minor) !== PRODUCT_MINOR + 50000 - FIXTURE_AMOUNT_MINOR) {
    return `NR4-a: totals ${clip(quote)}`;
  }
  return null;
}

/** RA-NR4-b: an NZ market refuses an AUD receipt and writes no second quote. */
async function legB(): Promise<string | null> {
  if (rfqA === null) return "NR4-b: RFQ_A missing (NR4-a must run first)";
  const before = count(`SELECT COUNT(*) AS n FROM quotes WHERE rfq_id = ${sqlLit(rfqA)}`);
  const refused = await fromRfq(VENDOR_ADMIN, TENANT, HOST, rfqA, "NZ");
  if (refused.status !== HTTP_CONFLICT) {
    return `NR4-b: NZ quote ${refused.status}; body ${clip(refused.raw)}`;
  }
  if (errorCode(refused) !== "credit_currency_mismatch") {
    return `NR4-b: code ${String(errorCode(refused))}; body ${clip(refused.raw)}`;
  }
  if (errorMessage(refused) !== CHARGE_ERRORS.creditCurrency("AUD")) {
    return `NR4-b: message ${String(errorMessage(refused))}`;
  }
  const after = count(`SELECT COUNT(*) AS n FROM quotes WHERE rfq_id = ${sqlLit(rfqA)}`);
  if (after !== before) return `NR4-b: quote count ${before} → ${after}`;
  return null;
}

/** RA-NR4-f: no charge on ra-ec905.test and the ebatt.ai forced-off site both write as sent. */
async function legF(): Promise<string | null> {
  rfqF = await createAndSubmit(BUYER, TENANT, HOST, "NR4-f");
  const created = await fromRfq(VENDOR_ADMIN, TENANT, HOST, rfqF, "AU");
  if (created.status !== HTTP_CREATED) {
    return `NR4-f: ra-ec905.test ${created.status}; body ${clip(created.raw)}`;
  }
  const quoteF = objectOf(created.json?.result)?.quoteId;
  if (typeof quoteF !== "string") return `NR4-f: no quoteId; body ${clip(created.raw)}`;
  const linesF = quoteLines(quoteF);
  if (linesF.length !== 1 || linesF[0].kind !== "product") {
    return `NR4-f: ra-ec905.test lines ${clip(linesF)}`;
  }

  rfqEb = await createAndSubmit(EB_BUYER, "ebatt", EBATT_HOST, "NR4-eb");
  runSqlite(`INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
    VALUES (${sqlLit(`inv_${rfqEb}_${ORG}`)}, ${sqlLit(rfqEb)}, ${sqlLit(ORG)}, 'prime',
      'site_owner', 'pending')`);
  const onEbatt = await fromRfq(VENDOR_ADMIN, "ebatt", EBATT_HOST, rfqEb, "AU");
  if (onEbatt.status !== HTTP_CREATED) {
    return `NR4-f: ebatt.ai ${onEbatt.status}; body ${clip(onEbatt.raw)}`;
  }
  const quoteEb = objectOf(onEbatt.json?.result)?.quoteId;
  if (typeof quoteEb !== "string") return `NR4-f: no ebatt quoteId; body ${clip(onEbatt.raw)}`;
  const linesEb = quoteLines(quoteEb);
  if (linesEb.length !== 1 || linesEb[0].kind !== "product") {
    return `NR4-f: ebatt.ai lines ${clip(linesEb)}`;
  }
  return null;
}

/**
 * RA-NR4-g: the stored quote view lists the S-22 line and the net total. The read is the seller's:
 * `quote-view.ts:218` hides a draft from the buyer, and a buyer read of an issued quote is NR4-c's
 * after issue in sprint 2.
 */
async function legG(): Promise<string | null> {
  if (quoteA === null) return "NR4-g: quote missing (NR4-a must run first)";
  const read = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteA)}`, HOST, {
    cookie: cookieFor(VENDOR_ADMIN, TENANT),
  });
  if (read.status !== HTTP_OK) return `NR4-g: quote GET ${read.status}; body ${clip(read.raw)}`;
  const quote = objectOf(resultOf(read)?.quote);
  if (quote === null) return `NR4-g: no quote in ${clip(read.raw)}`;
  const credit = arrayOf(quote.lines).find((line) => line.kind === "rebate");
  if (credit === undefined || credit.description !== CREDIT_LINE_DESCRIPTION
      || Number(credit.unitPriceMinor) !== -FIXTURE_AMOUNT_MINOR) {
    return `NR4-g: credit line ${clip(credit)}`;
  }
  if (Number(quote.totalMinor) !== PRODUCT_MINOR + 50000 - FIXTURE_AMOUNT_MINOR) {
    return `NR4-g: totalMinor ${String(quote.totalMinor)}`;
  }
  return null;
}

/** RA-NR4-c: both lines are confirmed and issued; delivery stores the credit and both events. */
async function legC(): Promise<string | null> {
  if (rfqA === null || quoteA === null || chargeA === null) {
    return "NR4-c: RFQ_A, quote A or charge A missing (NR4-a must run first)";
  }
  try {
    await confirmAndIssue(VENDOR_ADMIN, TENANT, HOST, quoteA, 2);
  } catch (error) {
    return `NR4-c: ${errorText(error)}`;
  }
  const delivered = await deliver(VENDOR_ADMIN, TENANT, HOST, chargeA, quoteA);
  if (delivered.status !== HTTP_OK) {
    return `NR4-c: delivery ${delivered.status}; body ${clip(delivered.raw)}`;
  }
  const row = chargeRow(chargeA);
  if (row === undefined || row.status !== "delivered" || row.delivered_quote_id !== quoteA
      || Number(row.credited_amount_minor) !== FIXTURE_AMOUNT_MINOR
      || row.credited_currency !== "AUD") {
    return `NR4-c: charge row ${clip(row)}`;
  }
  if (eventCount(chargeA, "deliver") !== 1 || eventCount(chargeA, "credited") !== 1) {
    return `NR4-c: events deliver=${eventCount(chargeA, "deliver")} credited=${eventCount(chargeA, "credited")}`;
  }
  const read = await call(`${CHARGES_PATH}?rfqId=${encodeURIComponent(rfqA)}`, HOST, {
    cookie: cookieFor(BUYER, TENANT),
  });
  if (read.status !== HTTP_OK) return `NR4-c: buyer charge GET ${read.status}; body ${clip(read.raw)}`;
  const charge = objectOf(resultOf(read)?.charge);
  if (charge === null || charge.status !== "delivered"
      || Number(charge.creditedAmountMinor) !== FIXTURE_AMOUNT_MINOR) {
    return `NR4-c: buyer view ${clip(charge)}`;
  }
  return null;
}

/** RA-NR4-d: an issued quote created before the receipt carries no credit, so delivery is refused. */
async function legD(): Promise<string | null> {
  rfqD = await createAndSubmit(BUYER, TENANT, HOST, "NR4-d");
  const created = await fromRfq(VENDOR_ADMIN, TENANT, HOST, rfqD, "AU");
  if (created.status !== HTTP_CREATED) {
    return `NR4-d: from-rfq ${created.status}; body ${clip(created.raw)}`;
  }
  const id = objectOf(created.json?.result)?.quoteId;
  if (typeof id !== "string") return `NR4-d: no quoteId; body ${clip(created.raw)}`;
  quoteD = id;
  try {
    await confirmAndIssue(VENDOR_ADMIN, TENANT, HOST, quoteD, 1);
  } catch (error) {
    return `NR4-d: ${errorText(error)}`;
  }
  const chargeD = seedReceivedCharge(rfqD);
  const refused = await deliver(VENDOR_ADMIN, TENANT, HOST, chargeD, quoteD);
  if (refused.status !== HTTP_CONFLICT) {
    return `NR4-d: delivery ${refused.status}; body ${clip(refused.raw)}`;
  }
  if (errorCode(refused) !== "credit_missing" || errorMessage(refused) !== CHARGE_ERRORS.creditMissing) {
    return `NR4-d: code ${String(errorCode(refused))} message ${String(errorMessage(refused))}`;
  }
  const row = chargeRow(chargeD);
  if (row === undefined || row.status !== "received" || row.delivered_quote_id !== null) {
    return `NR4-d: charge row ${clip(row)}`;
  }
  if (eventCount(chargeD, "deliver") !== 0 || eventCount(chargeD, "credited") !== 0) {
    return "NR4-d: an event landed on the refused delivery";
  }
  return null;
}

/** RA-NR4-e: a waived charge quotes without a credit and delivers with a NULL credited amount. */
async function legE(): Promise<string | null> {
  rfqE = await createAndSubmit(BUYER, TENANT, HOST, "NR4-e");
  chargeE = seedWaivedCharge(rfqE);
  const created = await fromRfq(VENDOR_ADMIN, TENANT, HOST, rfqE, "AU");
  if (created.status !== HTTP_CREATED) {
    return `NR4-e: from-rfq ${created.status}; body ${clip(created.raw)}`;
  }
  const id = objectOf(created.json?.result)?.quoteId;
  if (typeof id !== "string") return `NR4-e: no quoteId; body ${clip(created.raw)}`;
  quoteE = id;
  const lines = quoteLines(quoteE);
  if (lines.length !== 1 || lines[0].kind !== "product") {
    return `NR4-e: lines ${clip(lines)}`;
  }
  try {
    await confirmAndIssue(VENDOR_ADMIN, TENANT, HOST, quoteE, 1);
  } catch (error) {
    return `NR4-e: ${errorText(error)}`;
  }
  const delivered = await deliver(VENDOR_ADMIN, TENANT, HOST, chargeE, quoteE);
  if (delivered.status !== HTTP_OK) {
    return `NR4-e: delivery ${delivered.status}; body ${clip(delivered.raw)}`;
  }
  const row = chargeRow(chargeE);
  if (row === undefined || row.status !== "delivered" || row.delivered_quote_id !== quoteE
      || row.credited_amount_minor !== null || row.credited_currency !== null) {
    return `NR4-e: charge row ${clip(row)}`;
  }
  if (eventCount(chargeE, "deliver") !== 1 || eventCount(chargeE, "credited") !== 0) {
    return "NR4-e: expected one deliver event and no credited event";
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR4-seed", async () => {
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
    probe.check("NR4-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR4-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-905] seed-only: seeded, read back and cleaned up ${FIXTURES.length} users / 1 tenant`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR4-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR4-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-905 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("NR4-pre", async () => readBack());
    await probe.leg("NR4-a", legA);
    await probe.leg("NR4-b", legB);
    await probe.leg("NR4-f", legF);
    await probe.leg("NR4-g", legG);
    await probe.leg("NR4-c", legC);
    await probe.leg("NR4-d", legD);
    await probe.leg("NR4-e", legE);
  } catch (error) {
    probe.fail("NR4-setup", errorText(error));
  } finally {
    try {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, WAIT_AFTER_CLEANUP_MS));
      cleanup();
      const left = residue();
      probe.check("NR4-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR4-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-905] engineering-charge credit against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR4-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
