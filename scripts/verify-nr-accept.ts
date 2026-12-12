/**
 * EBATT-903 (engineering-charge, NR_S3) §8.A Runtime Acceptance — Sprint 3 (JSON legs).
 *
 * A branded site's buyer accepts, declines or withdraws the vendor's engineering charge and the
 * vendor records receipt or closes it over HTTP; D1, the events and the buyer GET agree.
 * Browser-free, against a routes-stripped preview. Sprint 3 adds the decline/withdraw/receipt/close
 * legs and the ebatt.ai absence leg; sprint 6 adds the opt-in Chromium legs.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-accept.ts
 *   NR3_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-accept.ts
 *   npx tsx scripts/verify-nr-accept.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-NR3-…` / `FAIL  RA-NR3-…`; exit 1 on any FAIL or zero legs):
 *   NR3-pre      the three tables exist, ebatt and kereru are present, kereru does not switch
 *                the feature on, every fixture row reads back, and ra-ec903 has no leftovers.
 *   NR3-a        BUYER creates and submits RFQ_A on ra-ec903.test and creates its charge;
 *                VENDOR_ADMIN offers 123456 AUD; BUYER accepts over HTTP. D1 stores the accepted
 *                amount/currency/wording/consent/email and one accept event; the buyer GET shows
 *                accepted.
 *   NR3-b        a re-offer before acceptance makes a stale accept 409 charge_changed; a missing
 *                consent and a wrong wording are 400 and write nothing.
 *   NR3-c        BUYER declines an offer; D1 and one decline event agree; a later accept is 409.
 *   NR3-d        BUYER withdraws a requested charge; D1 and one withdraw event agree; twice is 409.
 *   NR3-e        VENDOR_ADMIN records receipt of the accepted amount; D1 copies it and one receive
 *                event lands; a second receipt is 409.
 *   NR3-f        VENDOR_ADMIN closes with a note; D1 and one close event agree; the buyer GET carries
 *                the note; a missing close note and a note with received are 400.
 *   NR3-g        a vendor member is 403 and an outsider, the buyer and an unknown id are 404; no row
 *                or event changes.
 *   NR3-h        on ebatt.ai the buyer GET is available:false and a charge POST is 404; zero rows.
 *   NR3-cleanup  the finally deleted every seeded/created row in FK order; a read-back finds zero.
 *   NR3-B1       (opt-in, NR3_BROWSER=1) BUYER's offered RFQ on ra-ec903.test shows S-1, S-6, S-7,
 *                S-21 and the S-9 consent tick.
 *   NR3-B2       (opt-in, NR3_BROWSER=1) BUYER's accepted RFQ shows S-12 with the stored date.
 *   NR3-B3       (opt-in, NR3_BROWSER=1) on ebatt.ai the charge GET answers and the panel is absent.
 *
 * It seeds only its own ra-ec903-* rows in local D1 and deletes them in a finally; it never writes
 * kereru or org_kereru. The Chromium legs are opt-in because CI has no browser; a launch
 * failure under NR3_BROWSER=1 is a FAIL of B1–B3, never a skip. What it does not prove: production.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { BUYER_COPY, formatChargeAmount } from "../src/lib/engineering-charge/copy";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER_ENABLED = process.env.NR3_BROWSER === "1";
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const CHARGES_PATH = "/api/v1/engineering-charges";
const QUOTES_PATH = "/api/v1/quotes";
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const ORG = "org_ra_ec903";
const ORG_OTHER = "org_ra_ec903_other";
const TENANT = "ra-ec903";
const HOST = "ra-ec903.test";
const DISPLAY_NAME = "RA EC 903";
const SETTINGS_ON = '{"engineeringCharge":true}';
const WORDING = "ec-wording@1";
const CREATE_BODY = { sourceType: "manual", quantity: 1 };
// Arbitrary fixture amount (A$1,234.56), not a price; no real vendor price is stored (R3).
const FIXTURE_AMOUNT_MINOR = 123456;
// Second fixture amount (A$6,543.21), also not a price; used for the stale-accept leg.
const SECOND_AMOUNT_MINOR = 654321;
const CLOSE_MARKER = "RA-NR3-CLOSE-MARKER";
const HOST_RULES = "--host-resolver-rules=MAP ra-ec903.test 127.0.0.1, MAP ebatt.ai 127.0.0.1";
const READY_TIMEOUT_MS = 20_000;
const PREVIEW_CHARS = 240;

interface Fixture {
  id: string;
  email: string;
  homeTenant: string;
  sessionTenant: string;
  /** The fixture's org role in the site's owner org (ORG); absent means not a member. */
  ownerRole: "admin" | "member" | null;
  /** The session's stored acting org; absent falls back to the site owner / personal org. */
  actingOrg: string | null;
}

const BUYER: Fixture = {
  id: "ra903-user-buyer", email: "ra903-buyer@e2e.invalid", homeTenant: TENANT,
  sessionTenant: TENANT, ownerRole: null, actingOrg: null,
};
const VENDOR_ADMIN: Fixture = {
  id: "ra903-user-vendor-admin", email: "ra903-vendor-admin@e2e.invalid", homeTenant: TENANT,
  sessionTenant: TENANT, ownerRole: "admin", actingOrg: null,
};
const VENDOR_MEMBER: Fixture = {
  id: "ra903-user-vendor-member", email: "ra903-vendor-member@e2e.invalid", homeTenant: TENANT,
  sessionTenant: TENANT, ownerRole: "member", actingOrg: null,
};
const OUTSIDER: Fixture = {
  id: "ra903-user-outsider", email: "ra903-outsider@e2e.invalid", homeTenant: TENANT,
  sessionTenant: TENANT, ownerRole: null, actingOrg: ORG_OTHER,
};
const EB_BUYER: Fixture = {
  id: "ra903-user-eb-buyer", email: "ra903-eb-buyer@e2e.invalid", homeTenant: "ebatt",
  sessionTenant: "ebatt", ownerRole: null, actingOrg: null,
};
const FIXTURES: readonly Fixture[] = [BUYER, VENDOR_ADMIN, VENDOR_MEMBER, OUTSIDER, EB_BUYER];

interface FixtureTenant {
  id: string;
  host: string;
  settings: string | null;
}
const TENANTS: readonly FixtureTenant[] = [
  { id: TENANT, host: HOST, settings: SETTINGS_ON },
];

const probe = createProbe("EBATT-903");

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

let rfqA: string | null = null;
let chargeA: string | null = null;
let rfqB: string | null = null;
let chargeB: string | null = null;
let rfqC: string | null = null;
let chargeC: string | null = null;
let rfqD: string | null = null;
let chargeD: string | null = null;
let rfqE: string | null = null;
let chargeE: string | null = null;
let rfqF: string | null = null;
let chargeF: string | null = null;
let rfqEb: string | null = null;

/** Deletes every row this probe seeds or creates, child-first; runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeOwners});
DELETE FROM engineering_charges WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()});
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
  rfqA = null;
  chargeA = null;
  rfqB = null;
  chargeB = null;
  rfqC = null;
  chargeC = null;
  rfqD = null;
  chargeD = null;
  rfqE = null;
  chargeE = null;
  rfqF = null;
  chargeF = null;
  rfqEb = null;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status)
VALUES
  (${sqlLit(ORG)}, 'ra-ec903', 'business', ${sqlLit(DISPLAY_NAME)}, 'active'),
  (${sqlLit(ORG_OTHER)}, 'ra-ec903-other', 'business', 'RA EC 903 Other', 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG)}, 'C3', 'active'),
  (${sqlLit(ORG)}, 'C5', 'active');`);

  for (const tenant of TENANTS) {
    const settings = tenant.settings === null ? "NULL" : sqlLit(tenant.settings);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(tenant.id)}, ${sqlLit(DISPLAY_NAME)}, ${sqlLit(tenant.host)},
  ${sqlLit(DISPLAY_NAME)}, ${sqlLit(`${tenant.id}@e2e.invalid`)},
  ${sqlLit(`${tenant.id}@e2e.invalid`)}, ${sqlLit(`https://${tenant.host}`)}, ${sqlLit(tenant.host)},
  ${sqlLit(tenant.id)}, ${sqlLit(tenant.host)}, 1, ${sqlLit(DISPLAY_NAME)},
  ${settings}, ${sqlLit(ORG)});`);
  }

  for (const fixture of FIXTURES) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'e2e.invalid', 'business',
  'RA', '903', 'active', ${sqlLit(fixture.homeTenant)}, 'user',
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
VALUES (${sqlLit(sessionId(fixture))}, ${sqlLit(fixture.id)}, ${sqlLit(fixture.sessionTenant)}, ${acting},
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
    for (const table of ["engineering_charges", "engineering_charge_events", "engineering_charge_defaults"]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations (through 0126) first`;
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
      return "kereru already switches engineeringCharge on — NR3-pre's precondition does not hold";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`) !== 0
        || count(`SELECT COUNT(*) AS n FROM organisations WHERE id IN (${sqlLit(ORG)}, ${sqlLit(ORG_OTHER)})`) !== 0
        || count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) !== 0) {
      return `${TENANT} already has fixture rows — the run needs a clean start`;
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
      && String(row.product_name) === DISPLAY_NAME
      && String(row.owner_org_id) === ORG && stored === tenant.settings;
    if (!expected) return `${tenant.id}: seeded tenant row does not match`;
  }
  for (const fixture of FIXTURES) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(fixture.id)}
        AND tenant_id = ${sqlLit(fixture.homeTenant)}`) !== 1) return `${fixture.id}: user row not read back`;
    const acting = fixture.actingOrg === null
      ? "acting_org_id IS NULL"
      : `acting_org_id = ${sqlLit(fixture.actingOrg)}`;
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(sessionId(fixture))}
        AND tenant_id = ${sqlLit(fixture.sessionTenant)} AND ${acting}`) !== 1) {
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
      WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()})`],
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
    "user-agent": "ebatt-ra-903-probe",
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
      req.destroy(new Error(`EBATT-903 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const chargeOf = (result: Record<string, unknown> | null): Record<string, unknown> | null =>
  objectOf(result?.charge);

/** Creates a draft through the real route, then submits it; throws with the body on failure. */
async function createAndSubmit(
  fixture: Fixture, host: string, label: string, extra: Record<string, unknown> = {},
): Promise<string> {
  const created = await call(QUOTES_PATH, host, {
    method: "POST",
    body: { ...CREATE_BODY, ...extra, title: `RA-NR3 ${label} RFQ` },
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
  return rows(`SELECT id, status, vendor_org_id, site_id, buyer_org_id, buyer_user_id
    FROM engineering_charges WHERE rfq_id = ${sqlLit(rfqId)}`);
}
function chargeRow(id: string): Record<string, unknown> | undefined {
  return rows(`SELECT status, amount_minor, currency, accepted_amount_minor, accepted_currency,
      accepted_wording_version, accepted_at, buyer_contact_email, contact_consent_version,
      received_amount_minor, received_currency, received_at, closed_note
    FROM engineering_charges WHERE id = ${sqlLit(id)}`)[0];
}
function eventsFor(id: string): Record<string, unknown>[] {
  return rows(`SELECT event, actor_side, actor_user_id, amount_minor, currency, notice_status
    FROM engineering_charge_events WHERE charge_id = ${sqlLit(id)} ORDER BY at, rowid`);
}
function eventCount(id: string, event: string): number {
  return eventsFor(id).filter((e) => String(e.event) === event).length;
}
function offer(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/offer`, host, { method: "POST", cookie: cookieFor(fixture), body });
}
function accept(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/accept`, host, { method: "POST", cookie: cookieFor(fixture), body });
}
function getCharge(fixture: Fixture, host: string, rfqId: string): Promise<HostResponse> {
  return call(`${CHARGES_PATH}?rfqId=${encodeURIComponent(rfqId)}`, host, { cookie: cookieFor(fixture) });
}
function decline(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/decline`, host, { method: "POST", cookie: cookieFor(fixture), body });
}
function progress(fixture: Fixture, host: string, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${id}/progress`, host, { method: "POST", cookie: cookieFor(fixture), body });
}

/** The error's `details.code` (the charge_changed/illegal_state discriminator), or null. */
function errorCode(response: HostResponse): string | null {
  const details = objectOf(objectOf(response.json?.error)?.details);
  const code = details?.code;
  return typeof code === "string" ? code : null;
}

/** The error envelope's `type`, or null. */
function errorType(response: HostResponse): string | null {
  const type = objectOf(response.json?.error)?.type;
  return typeof type === "string" ? type : null;
}

/** RA-NR3-a: the buyer accepts the vendor's offer and D1, the event and the buyer GET agree. */
async function legA(): Promise<string | null> {
  rfqA = await createAndSubmit(BUYER, HOST, "NR3-a");
  chargeA = await createCharge(BUYER, HOST, rfqA, "NR3-a");
  const offered = await offer(VENDOR_ADMIN, HOST, chargeA, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (offered.status !== HTTP_OK || String(chargeRow(chargeA)?.status) !== "offered") {
    return `NR3-a: offer status ${offered.status}; body ${clip(offered.raw)}`;
  }

  const accepted = await accept(BUYER, HOST, chargeA, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: WORDING, contactConsent: true,
  });
  if (accepted.status !== HTTP_OK || resultOf(accepted)?.viewer !== "buyer") {
    return `NR3-a: accept status ${accepted.status}; body ${clip(accepted.raw)}`;
  }

  const row = chargeRow(chargeA);
  const stored = row !== undefined && String(row.status) === "accepted"
    && Number(row.accepted_amount_minor) === FIXTURE_AMOUNT_MINOR
    && String(row.accepted_currency) === "AUD"
    && String(row.accepted_wording_version) === WORDING
    && row.accepted_at !== null && row.accepted_at !== undefined
    && String(row.buyer_contact_email) === BUYER.email
    && String(row.contact_consent_version) === WORDING;
  if (!stored) return `NR3-a: stored charge ${clip(row)}`;

  const acceptEvents = eventsFor(chargeA).filter((e) => String(e.event) === "accept");
  if (acceptEvents.length !== 1 || String(acceptEvents[0].actor_side) !== "buyer"
      || String(acceptEvents[0].actor_user_id) !== BUYER.id
      || Number(acceptEvents[0].amount_minor) !== FIXTURE_AMOUNT_MINOR
      || String(acceptEvents[0].currency) !== "AUD") {
    return `NR3-a: accept events ${clip(acceptEvents)}`;
  }

  const buyer = await getCharge(BUYER, HOST, rfqA);
  if (buyer.status !== HTTP_OK || String(chargeOf(resultOf(buyer))?.status) !== "accepted") {
    return `NR3-a: buyer GET status ${buyer.status}; body ${clip(buyer.raw)}`;
  }
  return null;
}

/** RA-NR3-b: a re-offer makes a stale accept 409 charge_changed; bad bodies write nothing. */
async function legB(): Promise<string | null> {
  rfqB = await createAndSubmit(BUYER, HOST, "NR3-b");
  chargeB = await createCharge(BUYER, HOST, rfqB, "NR3-b");
  const first = await offer(VENDOR_ADMIN, HOST, chargeB, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (first.status !== HTTP_OK) return `NR3-b: first offer ${first.status}; body ${clip(first.raw)}`;
  const second = await offer(VENDOR_ADMIN, HOST, chargeB, {
    amountMinor: SECOND_AMOUNT_MINOR, currency: "AUD",
  });
  if (second.status !== HTTP_OK || String(chargeRow(chargeB)?.status) !== "offered") {
    return `NR3-b: second offer ${second.status}; body ${clip(second.raw)}`;
  }

  const stale = await accept(BUYER, HOST, chargeB, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: WORDING, contactConsent: true,
  });
  if (stale.status !== HTTP_CONFLICT || errorCode(stale) !== "charge_changed") {
    return `NR3-b: stale accept ${stale.status}; body ${clip(stale.raw)}`;
  }
  const row = chargeRow(chargeB);
  if (row === undefined || String(row.status) !== "offered"
      || row.accepted_at !== null && row.accepted_at !== undefined) {
    return `NR3-b: row after stale accept ${clip(row)}`;
  }
  if (eventCount(chargeB, "accept") !== 0) return "NR3-b: stale accept wrote an accept event";

  const noConsent = await accept(BUYER, HOST, chargeB, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: WORDING, contactConsent: false,
  });
  if (noConsent.status !== HTTP_BAD_REQUEST) {
    return `NR3-b: no-consent accept ${noConsent.status}; body ${clip(noConsent.raw)}`;
  }
  const wrongWording = await accept(BUYER, HOST, chargeB, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: "ec-wording@0", contactConsent: true,
  });
  if (wrongWording.status !== HTTP_BAD_REQUEST) {
    return `NR3-b: wrong-wording accept ${wrongWording.status}; body ${clip(wrongWording.raw)}`;
  }
  if (eventCount(chargeB, "accept") !== 0) return "NR3-b: a bad body wrote an accept event";
  return null;
}

/** RA-NR3-c: the buyer declines an offer; D1 and one decline event agree; accept is then 409. */
async function legC(): Promise<string | null> {
  rfqC = await createAndSubmit(BUYER, HOST, "NR3-c");
  chargeC = await createCharge(BUYER, HOST, rfqC, "NR3-c");
  const offered = await offer(VENDOR_ADMIN, HOST, chargeC, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (offered.status !== HTTP_OK) return `NR3-c: offer ${offered.status}; body ${clip(offered.raw)}`;

  const declined = await decline(BUYER, HOST, chargeC, { action: "decline" });
  if (declined.status !== HTTP_OK || resultOf(declined)?.viewer !== "buyer") {
    return `NR3-c: decline ${declined.status}; body ${clip(declined.raw)}`;
  }
  const row = chargeRow(chargeC);
  if (row === undefined || String(row.status) !== "declined") {
    return `NR3-c: row after decline ${clip(row)}`;
  }
  const declineEvents = eventsFor(chargeC).filter((e) => String(e.event) === "decline");
  if (declineEvents.length !== 1 || String(declineEvents[0].actor_side) !== "buyer"
      || String(declineEvents[0].actor_user_id) !== BUYER.id) {
    return `NR3-c: decline events ${clip(declineEvents)}`;
  }

  const later = await accept(BUYER, HOST, chargeC, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: WORDING, contactConsent: true,
  });
  if (later.status !== HTTP_CONFLICT) {
    return `NR3-c: later accept ${later.status}; body ${clip(later.raw)}`;
  }
  if (eventCount(chargeC, "decline") !== 1 || eventCount(chargeC, "accept") !== 0) {
    return "NR3-c: later accept changed the events";
  }
  return null;
}

/** RA-NR3-d: the buyer withdraws a requested charge; D1 and one withdraw event agree; twice is 409. */
async function legD(): Promise<string | null> {
  rfqF = await createAndSubmit(BUYER, HOST, "NR3-d");
  chargeF = await createCharge(BUYER, HOST, rfqF, "NR3-d");
  if (String(chargeRow(chargeF)?.status) !== "requested") {
    return `NR3-d: new charge not requested: ${clip(chargeRow(chargeF))}`;
  }

  const withdrawn = await decline(BUYER, HOST, chargeF, { action: "withdraw" });
  if (withdrawn.status !== HTTP_OK || resultOf(withdrawn)?.viewer !== "buyer") {
    return `NR3-d: withdraw ${withdrawn.status}; body ${clip(withdrawn.raw)}`;
  }
  const row = chargeRow(chargeF);
  if (row === undefined || String(row.status) !== "withdrawn") {
    return `NR3-d: row after withdraw ${clip(row)}`;
  }
  const withdrawEvents = eventsFor(chargeF).filter((e) => String(e.event) === "withdraw");
  if (withdrawEvents.length !== 1 || String(withdrawEvents[0].actor_side) !== "buyer"
      || String(withdrawEvents[0].actor_user_id) !== BUYER.id) {
    return `NR3-d: withdraw events ${clip(withdrawEvents)}`;
  }

  const second = await decline(BUYER, HOST, chargeF, { action: "withdraw" });
  if (second.status !== HTTP_CONFLICT) {
    return `NR3-d: second withdraw ${second.status}; body ${clip(second.raw)}`;
  }
  if (eventCount(chargeF, "withdraw") !== 1) return "NR3-d: second withdraw wrote an event";
  return null;
}

/** RA-NR3-e: the vendor records receipt; D1 copies the accepted values and one receive event lands. */
async function legE(): Promise<string | null> {
  rfqD = await createAndSubmit(BUYER, HOST, "NR3-e");
  chargeD = await createCharge(BUYER, HOST, rfqD, "NR3-e");
  const offered = await offer(VENDOR_ADMIN, HOST, chargeD, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (offered.status !== HTTP_OK) return `NR3-e: offer ${offered.status}; body ${clip(offered.raw)}`;
  const accepted = await accept(BUYER, HOST, chargeD, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
    wordingVersion: WORDING, contactConsent: true,
  });
  if (accepted.status !== HTTP_OK) return `NR3-e: accept ${accepted.status}; body ${clip(accepted.raw)}`;

  const received = await progress(VENDOR_ADMIN, HOST, chargeD, { step: "received" });
  if (received.status !== HTTP_OK || resultOf(received)?.viewer !== "vendor") {
    return `NR3-e: receipt ${received.status}; body ${clip(received.raw)}`;
  }
  const row = chargeRow(chargeD);
  const stored = row !== undefined && String(row.status) === "received"
    && Number(row.received_amount_minor) === FIXTURE_AMOUNT_MINOR
    && String(row.received_currency) === "AUD"
    && row.received_at !== null && row.received_at !== undefined;
  if (!stored) return `NR3-e: stored receipt ${clip(row)}`;
  const receiveEvents = eventsFor(chargeD).filter((e) => String(e.event) === "receive");
  if (receiveEvents.length !== 1
      || Number(receiveEvents[0].amount_minor) !== FIXTURE_AMOUNT_MINOR
      || String(receiveEvents[0].currency) !== "AUD") {
    return `NR3-e: receive events ${clip(receiveEvents)}`;
  }

  const second = await progress(VENDOR_ADMIN, HOST, chargeD, { step: "received" });
  if (second.status !== HTTP_CONFLICT) {
    return `NR3-e: second receipt ${second.status}; body ${clip(second.raw)}`;
  }
  if (eventCount(chargeD, "receive") !== 1) return "NR3-e: second receipt wrote an event";
  return null;
}

/** RA-NR3-f: the vendor closes with a note; D1, one close event and the buyer GET agree. */
async function legF(): Promise<string | null> {
  rfqE = await createAndSubmit(BUYER, HOST, "NR3-f");
  chargeE = await createCharge(BUYER, HOST, rfqE, "NR3-f");
  const offered = await offer(VENDOR_ADMIN, HOST, chargeE, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD",
  });
  if (offered.status !== HTTP_OK) return `NR3-f: offer ${offered.status}; body ${clip(offered.raw)}`;

  const closed = await progress(VENDOR_ADMIN, HOST, chargeE, { step: "closed", note: CLOSE_MARKER });
  if (closed.status !== HTTP_OK || resultOf(closed)?.viewer !== "vendor") {
    return `NR3-f: close ${closed.status}; body ${clip(closed.raw)}`;
  }
  const row = chargeRow(chargeE);
  if (row === undefined || String(row.status) !== "vendor_closed"
      || String(row.closed_note) !== CLOSE_MARKER) {
    return `NR3-f: row after close ${clip(row)}`;
  }
  const closeEvents = eventsFor(chargeE).filter((e) => String(e.event) === "close");
  if (closeEvents.length !== 1 || closeEvents[0].amount_minor !== null) {
    return `NR3-f: close events ${clip(closeEvents)}`;
  }

  const buyer = await getCharge(BUYER, HOST, rfqE);
  const buyerCharge = chargeOf(resultOf(buyer));
  if (buyer.status !== HTTP_OK || String(buyerCharge?.status) !== "vendor_closed"
      || String(buyerCharge?.closedNote) !== CLOSE_MARKER) {
    return `NR3-f: buyer GET ${buyer.status}; body ${clip(buyer.raw)}`;
  }

  const missingNote = await progress(VENDOR_ADMIN, HOST, chargeE, { step: "closed" });
  if (missingNote.status !== HTTP_BAD_REQUEST) {
    return `NR3-f: close without note ${missingNote.status}; body ${clip(missingNote.raw)}`;
  }
  const noteWithReceived = await progress(VENDOR_ADMIN, HOST, chargeE, { step: "received", note: "x" });
  if (noteWithReceived.status !== HTTP_BAD_REQUEST) {
    return `NR3-f: received with note ${noteWithReceived.status}; body ${clip(noteWithReceived.raw)}`;
  }
  if (eventCount(chargeE, "close") !== 1) return "NR3-f: a bad body wrote a close event";
  return null;
}

/** RA-NR3-g: role and party refusals on RFQ_B leave the row and its events unchanged. */
async function legG(): Promise<string | null> {
  if (chargeB === null) return "NR3-g: RFQ_B charge missing (NR3-b must run first)";
  const before = chargeRow(chargeB);
  const beforeEvents = eventsFor(chargeB).length;

  const member = await progress(VENDOR_MEMBER, HOST, chargeB, { step: "received" });
  if (member.status !== HTTP_FORBIDDEN || errorType(member) !== "authorization_error") {
    return `NR3-g: vendor member ${member.status}; body ${clip(member.raw)}`;
  }
  const outsider = await progress(OUTSIDER, HOST, chargeB, { step: "received" });
  if (outsider.status !== HTTP_NOT_FOUND) {
    return `NR3-g: outsider ${outsider.status}; body ${clip(outsider.raw)}`;
  }
  const buyer = await progress(BUYER, HOST, chargeB, { step: "received" });
  if (buyer.status !== HTTP_NOT_FOUND) {
    return `NR3-g: buyer ${buyer.status}; body ${clip(buyer.raw)}`;
  }
  const unknown = await progress(VENDOR_ADMIN, HOST, "ec_ra903_unknown", { step: "received" });
  if (unknown.status !== HTTP_NOT_FOUND) {
    return `NR3-g: unknown id ${unknown.status}; body ${clip(unknown.raw)}`;
  }

  const after = chargeRow(chargeB);
  if (JSON.stringify(before) !== JSON.stringify(after) || eventsFor(chargeB).length !== beforeEvents) {
    return `NR3-g: a refusal changed RFQ_B; before ${clip(before)} after ${clip(after)}`;
  }
  return null;
}

/** RA-NR3-h: on ebatt.ai the feature is unavailable and no charge can be created. */
async function legH(): Promise<string | null> {
  rfqEb = await createAndSubmit(EB_BUYER, "ebatt.ai", "NR3-eb");
  const buyer = await getCharge(EB_BUYER, "ebatt.ai", rfqEb);
  const result = resultOf(buyer);
  if (buyer.status !== HTTP_OK || result?.available !== false || chargeOf(result) !== null) {
    return `NR3-h: buyer GET ${buyer.status}; body ${clip(buyer.raw)}`;
  }
  const created = await call(CHARGES_PATH, "ebatt.ai", {
    method: "POST", cookie: cookieFor(EB_BUYER), body: { rfqId: rfqEb },
  });
  if (created.status !== HTTP_NOT_FOUND) {
    return `NR3-h: charge POST ${created.status}; body ${clip(created.raw)}`;
  }
  if (chargesFor(rfqEb).length !== 0) return "NR3-h: ebatt.ai wrote a charge row";
  return null;
}

/** `<origin>` for a fixture host on the preview's port (the NR2 leg's pattern). */
function originFor(host: string, baseUrl: string): string {
  const port = new URL(baseUrl).port;
  return port === "" ? `http://${host}` : `http://${host}:${port}`;
}

/** A fresh context carrying the fixture session cookie for `origin`. */
async function openContext(browser: Browser, origin: string, session: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies([{ name: COOKIE_NAME, value: session, url: origin }]);
  return context;
}

/** Flattened page text, short enough for one failure line. */
function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** Asserts the page body contains `expected`; returns the failure reason or null. */
async function requireText(page: Page, expected: string, leg: string): Promise<string | null> {
  const text = await page.locator("body").innerText();
  return text.includes(expected) ? null : `${leg}: page does not show ${JSON.stringify(expected)}: ${preview(text)}`;
}

/** RA-NR3-B1: the offered RFQ shows S-1, S-6, S-7, S-21 and the S-9 consent tick. */
async function browserB1(browser: Browser): Promise<string | null> {
  if (rfqB === null) return "leg NR3-b did not run";
  const origin = originFor(HOST, BASE_URL);
  const context = await openContext(browser, origin, sessionId(BUYER));
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/quotes/${encodeURIComponent(rfqB)}`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    await page.locator('[data-testid="buyer-charge-panel"]')
      .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    await page.getByText(BUYER_COPY.consent(DISPLAY_NAME), { exact: true })
      .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const amount = formatChargeAmount(SECOND_AMOUNT_MINOR, "AUD");
    for (const expected of [
      BUYER_COPY.heading(DISPLAY_NAME),
      BUYER_COPY.offered(DISPLAY_NAME, amount),
      BUYER_COPY.nonRefundable(DISPLAY_NAME),
      BUYER_COPY.creditPromise(DISPLAY_NAME, amount),
    ]) {
      const problem = await requireText(page, expected, "NR3-B1");
      if (problem !== null) return problem;
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** RA-NR3-B2: the accepted RFQ shows S-12 with the stored accepted date and amount. */
async function browserB2(browser: Browser): Promise<string | null> {
  if (rfqA === null || chargeA === null) return "leg NR3-a did not run";
  const acceptedAt = chargeRow(chargeA)?.accepted_at;
  if (acceptedAt === null || acceptedAt === undefined) return "NR3-B2: accepted_at not stored";
  const origin = originFor(HOST, BASE_URL);
  const context = await openContext(browser, origin, sessionId(BUYER));
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/quotes/${encodeURIComponent(rfqA)}`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    await page.locator('[data-testid="buyer-charge-panel"]')
      .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const expected = BUYER_COPY.accepted(
      DISPLAY_NAME, formatChargeAmount(FIXTURE_AMOUNT_MINOR, "AUD"), String(acceptedAt).slice(0, 10),
    );
    return requireText(page, expected, "NR3-B2");
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** RA-NR3-B3: on ebatt.ai the charge GET answers and the buyer panel is absent. */
async function browserB3(browser: Browser): Promise<string | null> {
  if (rfqEb === null) return "leg NR3-h did not run";
  const origin = originFor("ebatt.ai", BASE_URL);
  const context = await openContext(browser, origin, sessionId(EB_BUYER));
  try {
    const page = await context.newPage();
    const chargeRead = page.waitForResponse(
      (res) => res.url().includes("/api/v1/engineering-charges?rfqId="),
      { timeout: READY_TIMEOUT_MS },
    );
    await page.goto(`${origin}/quotes/${encodeURIComponent(rfqEb)}`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    const response = await chargeRead;
    if (response.status() !== HTTP_OK) return `NR3-B3: charge GET answered ${response.status()}`;
    const panels = await page.locator('[data-testid="buyer-charge-panel"]').count();
    if (panels !== 0) return `NR3-B3: buyer panel present on ebatt.ai (${panels})`;
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** Runs B1–B3; a launch failure is a FAIL of all three, never a skip. */
async function runBrowserLegs(): Promise<void> {
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch({
      ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      args: [HOST_RULES],
    });
  } catch (err) {
    const detail = `Chromium unavailable (NR3_BROWSER=1 is set): ${errorText(err)}`;
    probe.fail("NR3-B1", detail);
    probe.fail("NR3-B2", detail);
    probe.fail("NR3-B3", detail);
    return;
  }
  try {
    await probe.leg("NR3-B1", async () => browserB1(browser));
    await probe.leg("NR3-B2", async () => browserB2(browser));
    await probe.leg("NR3-B3", async () => browserB3(browser));
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR3-seed", async () => {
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
    probe.check("NR3-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR3-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-903] seed-only: seeded, read back and cleaned up ${FIXTURES.length} users / ${TENANTS.length} tenants`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR3-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR3-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-903 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("NR3-pre", async () => readBack());
    await probe.leg("NR3-a", legA);
    await probe.leg("NR3-b", legB);
    await probe.leg("NR3-c", legC);
    await probe.leg("NR3-d", legD);
    await probe.leg("NR3-e", legE);
    await probe.leg("NR3-f", legF);
    await probe.leg("NR3-g", legG);
    await probe.leg("NR3-h", legH);
    if (BROWSER_ENABLED) await runBrowserLegs();
  } catch (error) {
    probe.fail("NR3-setup", errorText(error));
  } finally {
    try {
      cleanup();
      const left = residue();
      probe.check("NR3-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR3-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-903] engineering-charge accept against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR3-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
