/**
 * EBATT-894 (engineering-charge, NR_S1) §8.A Runtime Acceptance — Sprint 5.
 *
 * A buyer on a branded site whose stored site_settings holds {"engineeringCharge":true} asks the
 * site's vendor for a firm price on a submitted owner-routed RFQ; off, unbranded, ebatt.ai and a
 * suspended C5 grant all keep today's behaviour. Browser-free, against a routes-stripped preview:
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-request.ts
 *   npx tsx scripts/verify-nr-request.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-NR1-…` / `FAIL  RA-NR1-…`; exit 1 on any FAIL or zero legs):
 *   RA-NR1-pre      the three tables exist, every fixture row reads back, and kereru's
 *                   site_settings does not switch the feature on (leg i's precondition).
 *   RA-NR1-a        BUYER creates and submits RFQ1 on ra-ec-on.test; one site_owner invitation to
 *                   org_ra_ec894; GET ?rfqId opens the buyer view with available true and no charge.
 *   RA-NR1-b        POST writes one requested charge and one request event; the raw 201 body has no
 *                   waiver, note, contact-email or user-id field.
 *   RA-NR1-c        a second identical POST is 409 open_charge_exists; still one row and one event.
 *   RA-NR1-d        OUTSIDER gets 404 by id (success false) and 404 by rfqId.
 *   RA-NR1-e        OFF_BUYER on ra-ec-off (setting NULL): GET available false, POST 404, no row.
 *   RA-NR1-f        EB_BUYER on ebatt.ai: GET available false, POST 404, no row.
 *   RA-NR1-g        C5 suspended: GET available false with the existing charge, POST 404 (not 409),
 *                   still one row; the grant is restored to active in the leg's finally.
 *   RA-NR1-h        VENDOR_ADMIN sees the requested charge and the buyer's note; history[0].
 *                   actorUserId is null and neither the raw body nor the /{id} body carries the
 *                   buyer's user id or email.
 *   RA-NR1-i        PB_BUYER on kereru.example: GET available false, POST 404, no row.
 *   RA-NR1-cleanup  the finally deleted every seeded row in FK order; a read-back finds zero.
 *
 * It seeds only its own ra-ec-* / RA-EC-* rows in local D1 and deletes them in a finally; it never
 * writes kereru or org_kereru. What it does not prove: the vendor's offer, waiver, acceptance,
 * receipt, delivery, credit and notices (NR_S2–NR_S5), the UI panels, or production D1 state.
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

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const CHARGES_PATH = "/api/v1/engineering-charges";
const QUOTES_PATH = "/api/v1/quotes";
const EBATT_HOST = "ebatt.ai";
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const HTTP_NOT_FOUND = 404;
const NOTE_MARKER = "RA-NR1-NOTE-MARKER";
const ORG = "org_ra_ec894";
const ORG_NAME = "RA EC 894";
const TENANT_ON = "ra-ec-on";
const TENANT_OFF = "ra-ec-off";
const HOST_ON = "ra-ec-on.test";
const HOST_OFF = "ra-ec-off.test";
const SETTINGS_ON = '{"engineeringCharge":true}';
const CREATE_BODY = { sourceType: "manual", quantity: 1 };

interface Fixture {
  id: string;
  email: string;
  homeTenant: string;
  sessionTenant: string;
  /** Is the caller an `admin` of the site's owner organisation? */
  ownerAdmin: boolean;
}

const BUYER: Fixture = {
  id: "ra894-user-buyer", email: "ra894-buyer@e2e.invalid",
  homeTenant: TENANT_ON, sessionTenant: TENANT_ON, ownerAdmin: false,
};
const OUTSIDER: Fixture = {
  id: "ra894-user-outsider", email: "ra894-outsider@e2e.invalid",
  homeTenant: TENANT_ON, sessionTenant: TENANT_ON, ownerAdmin: false,
};
const VENDOR_ADMIN: Fixture = {
  id: "ra894-user-vendor-admin", email: "ra894-vendor-admin@e2e.invalid",
  homeTenant: TENANT_ON, sessionTenant: TENANT_ON, ownerAdmin: true,
};
const OFF_BUYER: Fixture = {
  id: "ra894-user-off-buyer", email: "ra894-off-buyer@e2e.invalid",
  homeTenant: TENANT_OFF, sessionTenant: TENANT_OFF, ownerAdmin: false,
};
const EB_BUYER: Fixture = {
  id: "ra894-user-eb-buyer", email: "ra894-eb-buyer@e2e.invalid",
  homeTenant: "ebatt", sessionTenant: "ebatt", ownerAdmin: false,
};
const PB_BUYER: Fixture = {
  id: "ra894-user-pb-buyer", email: "ra894-pb-buyer@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru", ownerAdmin: false,
};
const FIXTURES: readonly Fixture[] = [BUYER, OUTSIDER, VENDOR_ADMIN, OFF_BUYER, EB_BUYER, PB_BUYER];

interface FixtureTenant {
  id: string;
  host: string;
  settings: string | null;
}
const TENANTS: readonly FixtureTenant[] = [
  { id: TENANT_ON, host: HOST_ON, settings: SETTINGS_ON },
  { id: TENANT_OFF, host: HOST_OFF, settings: null },
];

const probe = createProbe("EBATT-894");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const sqlList = (values: readonly string[]): string => values.map(sqlLit).join(", ");
const userIds = (): string => sqlList(FIXTURES.map((f) => f.id));
const tenantIds = (): string => sqlList(TENANTS.map((t) => t.id));
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const personalOrgIds = (): string => sqlList(FIXTURES.map(personalOrgId));
const sessionId = (f: Fixture): string => `${f.id}-session`;
const cookieFor = (f: Fixture): string => `${COOKIE_NAME}=${sessionId(f)}`;
/** The RFQs this run created; they all hang off a fixture user. */
const fixtureRfqs = `SELECT id FROM quote_requests WHERE user_id IN (${userIds()})`;
const fixtureChargeOwners = `SELECT id FROM engineering_charges
  WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()})`;

let rfq1: string | null = null;
let rfq2: string | null = null;
let rfq3: string | null = null;
let rfq4: string | null = null;
let chargeId: string | null = null;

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
DELETE FROM capability_grants WHERE org_id = ${sqlLit(ORG)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};`);
  rfq1 = null;
  rfq2 = null;
  rfq3 = null;
  rfq4 = null;
  chargeId = null;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status)
VALUES (${sqlLit(ORG)}, 'ra-ec894', 'business', ${sqlLit(ORG_NAME)}, 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG)}, 'C3', 'active'),
  (${sqlLit(ORG)}, 'C5', 'active');`);

  for (const tenant of TENANTS) {
    const settings = tenant.settings === null ? "NULL" : sqlLit(tenant.settings);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(tenant.id)}, ${sqlLit(`RA EC ${tenant.id}`)}, ${sqlLit(tenant.host)},
  ${sqlLit(`RA EC ${tenant.id}`)}, ${sqlLit(`${tenant.id}@e2e.invalid`)},
  ${sqlLit(`${tenant.id}@e2e.invalid`)}, ${sqlLit(`https://${tenant.host}`)}, ${sqlLit(tenant.host)},
  ${sqlLit(`RA EC ${tenant.id}`)}, ${sqlLit(tenant.host)}, 1, ${sqlLit(`RA EC ${tenant.id}`)},
  ${settings}, ${sqlLit(ORG)});`);
  }

  for (const fixture of FIXTURES) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'e2e.invalid', 'business',
  'RA', '894', 'active', ${sqlLit(fixture.homeTenant)}, 'user',
  ${sqlLit(`${fixture.id}-token`)}, datetime('now', '+1 hour'));
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(personalOrgId(fixture))}, ${sqlLit(`u-${fixture.id}`)}, 'personal',
  'Personal workspace', ${sqlLit(fixture.id)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(personalOrgId(fixture))}, 'owner', 'all', 1, 'backfill');`);
    if (fixture.ownerAdmin) {
      runSqlite(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(ORG)}, 'admin', 'own', 0, 'operator');`);
    }
    runSqlite(`INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(sessionId(fixture))}, ${sqlLit(fixture.id)}, ${sqlLit(fixture.sessionTenant)},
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
      return `kereru already switches engineeringCharge on — leg i's precondition does not hold`;
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** The seed read-back; null when every fixture row is present and holds its value. */
function readBack(): string | null {
  for (const tenant of TENANTS) {
    const row = rows(`SELECT id, domain, owner_org_id, site_settings FROM tenants
      WHERE id = ${sqlLit(tenant.id)}`)[0];
    if (row === undefined) return `${tenant.id}: tenant row not read back`;
    const stored = row.site_settings === null || row.site_settings === undefined
      ? null
      : String(row.site_settings);
    if (String(row.domain) !== tenant.host || String(row.owner_org_id) !== ORG || stored !== tenant.settings) {
      return `${tenant.id}: seeded tenant row does not match`;
    }
  }
  for (const fixture of FIXTURES) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(fixture.id)}
        AND tenant_id = ${sqlLit(fixture.homeTenant)}`) !== 1) return `${fixture.id}: user row not read back`;
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(sessionId(fixture))}
        AND tenant_id = ${sqlLit(fixture.sessionTenant)}`) !== 1) return `${fixture.id}: session row not read back`;
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(personalOrgId(fixture))}`) !== 1) return `${fixture.id}: personal membership not read back`;
  }
  if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(VENDOR_ADMIN.id)}
      AND org_id = ${sqlLit(ORG)} AND role = 'admin'`) !== 1) return "VENDOR_ADMIN admin membership not read back";
  if (count(`SELECT COUNT(*) AS n FROM capability_grants WHERE org_id = ${sqlLit(ORG)}
      AND capability IN ('C3', 'C5') AND status = 'active'`) !== 2) return "C3/C5 grants not read back";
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
    ["grants", `SELECT COUNT(*) AS n FROM capability_grants WHERE org_id = ${sqlLit(ORG)}`],
    ["business org", `SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}`],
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
    "user-agent": "ebatt-ra-894-probe",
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
      req.destroy(new Error(`EBATT-894 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const historyOf = (result: Record<string, unknown> | null): unknown[] =>
  Array.isArray(result?.history) ? result.history : [];

/** Creates a draft through the real route, then submits it; throws with the body on failure. */
async function createAndSubmit(fixture: Fixture, host: string, label: string): Promise<string> {
  const created = await call(QUOTES_PATH, host, {
    method: "POST",
    body: { ...CREATE_BODY, title: `RA-NR1 ${label} RFQ` },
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

function chargesFor(rfqId: string): Record<string, unknown>[] {
  return rows(`SELECT id, status, vendor_org_id, site_id, buyer_org_id, buyer_user_id, buyer_note
    FROM engineering_charges WHERE rfq_id = ${sqlLit(rfqId)}`);
}
function eventsFor(id: string): Record<string, unknown>[] {
  return rows(`SELECT event, actor_side, actor_user_id FROM engineering_charge_events
    WHERE charge_id = ${sqlLit(id)}`);
}
function getCharge(fixture: Fixture, host: string, rfqId: string): Promise<HostResponse> {
  return call(`${CHARGES_PATH}?rfqId=${encodeURIComponent(rfqId)}`, host, { cookie: cookieFor(fixture) });
}
function postCharge(fixture: Fixture, host: string, rfqId: string, note?: string): Promise<HostResponse> {
  return call(CHARGES_PATH, host, {
    method: "POST", cookie: cookieFor(fixture), body: note === undefined ? { rfqId } : { rfqId, note },
  });
}

/** RA-NR1-a: an owner-routed submit writes one site_owner invitation and the buyer view opens. */
async function legA(): Promise<string | null> {
  rfq1 = await createAndSubmit(BUYER, HOST_ON, "RA-NR1-a");
  const invitations = rows(`SELECT invitee_org_id, reason FROM rfq_invitations
    WHERE rfq_id = ${sqlLit(rfq1)}`);
  if (invitations.length !== 1 || String(invitations[0].invitee_org_id) !== ORG
      || String(invitations[0].reason) !== "site_owner") {
    return `RA-NR1-a: invitations ${clip(invitations)}, expected one ${ORG}/site_owner`;
  }
  const response = await getCharge(BUYER, HOST_ON, rfq1);
  const result = resultOf(response);
  if (response.status !== HTTP_OK || result === null) {
    return `RA-NR1-a: GET status ${response.status}; body ${clip(response.raw)}`;
  }
  if (result.available !== true || result.viewer !== "buyer" || result.charge !== null) {
    return `RA-NR1-a: available=${String(result.available)} viewer=${String(result.viewer)} `
      + `charge=${clip(result.charge)}`;
  }
  return null;
}

/** RA-NR1-b: the request writes one row and one event; the buyer body carries no private field. */
async function legB(): Promise<string | null> {
  if (rfq1 === null) return "RA-NR1-b: RFQ1 missing (leg a did not run)";
  const response = await postCharge(BUYER, HOST_ON, rfq1, NOTE_MARKER);
  const result = resultOf(response);
  if (response.status !== HTTP_CREATED || result === null) {
    return `RA-NR1-b: POST status ${response.status}; body ${clip(response.raw)}`;
  }
  const charges = chargesFor(rfq1);
  const row = charges[0];
  if (charges.length !== 1) return `RA-NR1-b: charges=${charges.length}, expected 1`;
  chargeId = String(row.id);
  const expected = row.status === "requested" && String(row.vendor_org_id) === ORG
    && String(row.site_id) === TENANT_ON && String(row.buyer_org_id) === personalOrgId(BUYER)
    && String(row.buyer_user_id) === BUYER.id && String(row.buyer_note) === NOTE_MARKER;
  if (!expected) return `RA-NR1-b: stored charge ${clip(row)}`;
  const events = eventsFor(chargeId);
  if (events.length !== 1 || String(events[0].event) !== "request" ||
      String(events[0].actor_side) !== "buyer" || String(events[0].actor_user_id) !== BUYER.id) {
    return `RA-NR1-b: events ${clip(events)}`;
  }
  for (const forbidden of ["waiverNote", "waiverBasis", "buyerNote", "buyerContactEmail", NOTE_MARKER]) {
    if (response.raw.includes(forbidden)) return `RA-NR1-b: buyer body leaks ${forbidden}`;
  }
  return null;
}

/** RA-NR1-c: the open index refuses a duplicate; still one row and one event. */
async function legC(): Promise<string | null> {
  if (rfq1 === null || chargeId === null) return "RA-NR1-c: RFQ1/charge missing (leg b did not run)";
  const response = await postCharge(BUYER, HOST_ON, rfq1, NOTE_MARKER);
  const error = errorOf(response);
  const details = objectOf(error?.details);
  if (response.status !== HTTP_CONFLICT || response.json?.success !== false || error === null) {
    return `RA-NR1-c: second POST status ${response.status}; body ${clip(response.raw)}`;
  }
  if (details?.code !== "open_charge_exists") {
    return `RA-NR1-c: details.code ${String(details?.code)}, expected open_charge_exists`;
  }
  if (chargesFor(rfq1).length !== 1 || eventsFor(chargeId).length !== 1) {
    return `RA-NR1-c: duplicate changed the counts`;
  }
  return null;
}

/** RA-NR1-d: a non-party gets 404 from both read shapes. */
async function legD(): Promise<string | null> {
  if (rfq1 === null || chargeId === null) return "RA-NR1-d: RFQ1/charge missing";
  const byId = await call(`${CHARGES_PATH}/${chargeId}`, HOST_ON, { cookie: cookieFor(OUTSIDER) });
  if (byId.status !== HTTP_NOT_FOUND || byId.json?.success !== false) {
    return `RA-NR1-d: outsider by id status ${byId.status}; body ${clip(byId.raw)}`;
  }
  const byRfq = await getCharge(OUTSIDER, HOST_ON, rfq1);
  if (byRfq.status !== HTTP_NOT_FOUND || byRfq.json?.success !== false) {
    return `RA-NR1-d: outsider by rfq status ${byRfq.status}; body ${clip(byRfq.raw)}`;
  }
  return null;
}

/** RA-NR1-e: a setting-NULL tenant keeps today's behaviour and writes nothing. */
async function legE(): Promise<string | null> {
  rfq2 = await createAndSubmit(OFF_BUYER, HOST_OFF, "RA-NR1-e");
  const read = await getCharge(OFF_BUYER, HOST_OFF, rfq2);
  const result = resultOf(read);
  if (read.status !== HTTP_OK || result === null || result.available !== false) {
    return `RA-NR1-e: GET status ${read.status} available=${String(result?.available)}; body ${clip(read.raw)}`;
  }
  const posted = await postCharge(OFF_BUYER, HOST_OFF, rfq2);
  if (posted.status !== HTTP_NOT_FOUND || chargesFor(rfq2).length !== 0) {
    return `RA-NR1-e: POST status ${posted.status}, rows ${chargesFor(rfq2).length}; body ${clip(posted.raw)}`;
  }
  return null;
}

/** RA-NR1-f: ebatt.ai keeps today's behaviour and writes nothing. */
async function legF(): Promise<string | null> {
  rfq3 = await createAndSubmit(EB_BUYER, EBATT_HOST, "RA-NR1-f");
  const read = await getCharge(EB_BUYER, EBATT_HOST, rfq3);
  const result = resultOf(read);
  if (read.status !== HTTP_OK || result === null || result.available !== false) {
    return `RA-NR1-f: GET status ${read.status} available=${String(result?.available)}; body ${clip(read.raw)}`;
  }
  const posted = await postCharge(EB_BUYER, EBATT_HOST, rfq3);
  if (posted.status !== HTTP_NOT_FOUND || chargesFor(rfq3).length !== 0) {
    return `RA-NR1-f: POST status ${posted.status}, rows ${chargesFor(rfq3).length}; body ${clip(posted.raw)}`;
  }
  return null;
}

/** RA-NR1-g: a suspended C5 hides creation but not history; the grant is restored in `finally`. */
async function legG(): Promise<string | null> {
  if (rfq1 === null || chargeId === null) return "RA-NR1-g: RFQ1/charge missing";
  const before = rows(`SELECT status FROM capability_grants
    WHERE org_id = ${sqlLit(ORG)} AND capability = 'C5'`)[0];
  if (before === undefined || String(before.status) !== "active") {
    return `RA-NR1-g: C5 grant is not active before the leg (${String(before?.status)})`;
  }
  runSqlite(`UPDATE capability_grants SET status = 'suspended'
    WHERE org_id = ${sqlLit(ORG)} AND capability = 'C5'`);
  try {
    const read = await getCharge(BUYER, HOST_ON, rfq1);
    const result = resultOf(read);
    if (read.status !== HTTP_OK || result === null || result.available !== false) {
      return `RA-NR1-g: GET status ${read.status} available=${String(result?.available)}; body ${clip(read.raw)}`;
    }
    if (chargeOf(result)?.id !== chargeId) {
      return `RA-NR1-g: the existing charge is not returned while unavailable; ${clip(result)}`;
    }
    const posted = await postCharge(BUYER, HOST_ON, rfq1);
    if (posted.status !== HTTP_NOT_FOUND) {
      return `RA-NR1-g: POST status ${posted.status}, expected 404 (availability before role); body ${clip(posted.raw)}`;
    }
    if (chargesFor(rfq1).length !== 1) return `RA-NR1-g: rows ${chargesFor(rfq1).length}, expected 1`;
    return null;
  } finally {
    runSqlite(`UPDATE capability_grants SET status = 'active'
      WHERE org_id = ${sqlLit(ORG)} AND capability = 'C5'`);
    const restored = rows(`SELECT status FROM capability_grants
      WHERE org_id = ${sqlLit(ORG)} AND capability = 'C5'`)[0];
    if (restored === undefined || String(restored.status) !== "active") {
      throw new Error("RA-NR1-g: C5 grant was not restored to active");
    }
  }
}

/** RA-NR1-h: the vendor reads the request and note with no buyer user id. */
async function legH(): Promise<string | null> {
  if (rfq1 === null || chargeId === null) return "RA-NR1-h: RFQ1/charge missing";
  const read = await getCharge(VENDOR_ADMIN, HOST_ON, rfq1);
  const result = resultOf(read);
  if (read.status !== HTTP_OK || result === null) {
    return `RA-NR1-h: GET status ${read.status}; body ${clip(read.raw)}`;
  }
  const charge = chargeOf(result);
  const history = historyOf(result);
  if (result.viewer !== "vendor" || result.available !== null ||
      String(charge?.status) !== "requested" || String(charge?.buyerNote) !== NOTE_MARKER) {
    return `RA-NR1-h: viewer=${String(result.viewer)} available=${String(result.available)} charge=${clip(charge)}`;
  }
  if (history.length !== 1 || objectOf(history[0])?.actorUserId !== null) {
    return `RA-NR1-h: history ${clip(history)}, expected one entry with actorUserId null`;
  }
  const leak = (raw: string): string | null => {
    if (raw.includes(BUYER.id)) return "buyer user id";
    if (raw.includes(BUYER.email)) return "buyer email";
    return null;
  };
  const readLeak = leak(read.raw);
  if (readLeak !== null) return `RA-NR1-h: vendor body leaks the ${readLeak}`;
  const byId = await call(`${CHARGES_PATH}/${chargeId}`, HOST_ON, { cookie: cookieFor(VENDOR_ADMIN) });
  if (byId.status !== HTTP_OK || resultOf(byId)?.viewer !== "vendor") {
    return `RA-NR1-h: by-id status ${byId.status}; body ${clip(byId.raw)}`;
  }
  const byIdLeak = leak(byId.raw);
  if (byIdLeak !== null) return `RA-NR1-h: vendor by-id body leaks the ${byIdLeak}`;
  return null;
}

/** RA-NR1-i: kereru keeps today's behaviour; the probe writes no kereru row. */
async function legI(): Promise<string | null> {
  rfq4 = await createAndSubmit(PB_BUYER, KERERU_HOST, "RA-NR1-i");
  const read = await getCharge(PB_BUYER, KERERU_HOST, rfq4);
  const result = resultOf(read);
  if (read.status !== HTTP_OK || result === null || result.available !== false) {
    return `RA-NR1-i: GET status ${read.status} available=${String(result?.available)}; body ${clip(read.raw)}`;
  }
  const posted = await postCharge(PB_BUYER, KERERU_HOST, rfq4);
  if (posted.status !== HTTP_NOT_FOUND || chargesFor(rfq4).length !== 0) {
    return `RA-NR1-i: POST status ${posted.status}, rows ${chargesFor(rfq4).length}; body ${clip(posted.raw)}`;
  }
  if (count(`SELECT COUNT(*) AS n FROM engineering_charges WHERE site_id = 'kereru'`) !== 0) {
    return "RA-NR1-i: the probe wrote a kereru charge row";
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR1-seed", async () => {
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
    probe.check("NR1-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR1-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-894] seed-only: seeded, read back and cleaned up ${FIXTURES.length} users / ${TENANTS.length} tenants`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR1-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR1-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-894 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("NR1-pre", async () => readBack());
    await probe.leg("NR1-a", legA);
    await probe.leg("NR1-b", legB);
    await probe.leg("NR1-c", legC);
    await probe.leg("NR1-d", legD);
    await probe.leg("NR1-e", legE);
    await probe.leg("NR1-f", legF);
    await probe.leg("NR1-g", legG);
    await probe.leg("NR1-h", legH);
    await probe.leg("NR1-i", legI);
  } catch (error) {
    probe.fail("NR1-setup", errorText(error));
  } finally {
    try {
      cleanup();
      const left = residue();
      probe.check("NR1-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR1-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-894] engineering-charge request against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR1-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
