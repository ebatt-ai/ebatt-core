/**
 * EBATT-906 (engineering-charge, NR_S5) §8.A Runtime Acceptance — email notices (sprint 1).
 *
 * After each engineering-charge action writes its event over HTTP, the matching
 * `engineering_charge_events` row carries a non-null `notice_status` within 10 s. A templated event
 * is `skipped` (no Resend key) or `failed` (the preview's dummy key is refused) and is never `sent`;
 * `receive` and `credited` are exactly `skipped`; and the charge's status and event count never
 * change. Browser-free, against a routes-stripped preview.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nr-notices.ts
 *   npx tsx scripts/verify-nr-notices.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-NR5-…` / `FAIL  RA-NR5-…`; exit 1 on any FAIL or zero legs):
 *   NR5-pre      the charge, tenant and quote tables exist and notice_status is a column; ebatt and
 *                kereru are present, kereru does not switch the feature on, .dev.vars carries no
 *                real Resend key, every fixture row reads back on ra-ec906.test, no leftovers.
 *   NR5-a        RFQ_A: request → offer 123456 AUD → waive; D1 has one request/offer/waive, waived.
 *   NR5-b        RFQ_B: request → offer → accept → receive → from-RFQ quote (S-22 credit) → confirm
 *                and issue → deliver; D1 has request/offer/accept/receive/deliver/credited and the
 *                credited amount equals the receipt.
 *   NR5-c        RFQ_C: request → offer → decline; D1 has request/offer/decline and declined.
 *   NR5-notices  poll 10 s: every event row is non-null; the templated events are skipped/failed
 *                and never sent; receive and credited are skipped; statuses and counts unchanged.
 *   NR5-cleanup  the finally deleted every seeded/created row in FK order; a read-back finds zero.
 *
 * It seeds only its own ra-ec906-* rows in local D1 and deletes them in a finally; it never writes
 * kereru or org_kereru. Every fixture and tenant address is on ra-ec906.test and the probe
 * prints no address (A3). What it does not prove: production, real deliveries or site enablement.
 */
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { ENGINEERING_CHARGE_WORDING_VERSION } from "../src/lib/engineering-charge/copy";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const DEV_VARS_FILE = join(process.cwd(), ".dev.vars");
const CHARGES_PATH = "/api/v1/engineering-charges";
const QUOTES_PATH = "/api/v1/quotes";
const FROM_RFQ_PATH = `${QUOTES_PATH}/from-rfq`;
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const TENANT = "ra-ec906";
const HOST = "ra-ec906.test";
const DISPLAY_NAME = "RA EC 906";
const SETTINGS_ON = '{"engineeringCharge":true}';
const ORG = "org_ra_ec906";
const CREATE_BODY = { sourceType: "manual", quantity: 1 };
const WORDING = ENGINEERING_CHARGE_WORDING_VERSION;
// Arbitrary fixture amount (A$1,234.56), not a price; no real vendor price is stored (R3).
const FIXTURE_AMOUNT_MINOR = 123456;
// Arbitrary fixture product line (A$5,000.00), also not a price (R3).
const PRODUCT_MINOR = 500000;
const PRODUCT_LINES = [
  { kind: "product", description: "RA-NR5 battery rack", quantity: 1, unitPriceMinor: PRODUCT_MINOR },
];
const POLL_INTERVAL_MS = 250;
const POLL_LIMIT_MS = 10_000;

interface Fixture {
  id: string;
  email: string;
  ownerRole: "admin" | "member" | null;
}

const BUYER: Fixture = { id: "ra906-user-buyer", email: "ra906-buyer@ra-ec906.test", ownerRole: null };
const VENDOR_ADMIN: Fixture = { id: "ra906-user-vendor-admin", email: "ra906-vendor-admin@ra-ec906.test", ownerRole: "admin" };
const VENDOR_MEMBER: Fixture = { id: "ra906-user-vendor-member", email: "ra906-vendor-member@ra-ec906.test", ownerRole: "member" };
const FIXTURES: readonly Fixture[] = [BUYER, VENDOR_ADMIN, VENDOR_MEMBER];
const TENANT_FROM = "ra906@ra-ec906.test";
const TENANT_REPLY = "ra906-reply@ra-ec906.test";

const probe = createProbe("EBATT-906");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const sqlList = (values: readonly string[]): string => values.map(sqlLit).join(", ");
const userIds = (): string => sqlList(FIXTURES.map((f) => f.id));
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const personalOrgIds = (): string => sqlList(FIXTURES.map(personalOrgId));
const sessionId = (f: Fixture): string => `${f.id}-session`;
const cookieFor = (f: Fixture): string => `${COOKIE_NAME}=${sessionId(f)}`;
const fixtureRfqs = `SELECT id FROM quote_requests WHERE user_id IN (${userIds()})`;
const fixtureChargeIds = `SELECT id FROM engineering_charges
  WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()}) OR vendor_org_id = ${sqlLit(ORG)}`;
const fixtureQuoteIds = `SELECT id FROM quotes
  WHERE seller_org_id = ${sqlLit(ORG)} OR rfq_id IN (${fixtureRfqs})`;

let rfqA: string | null = null;
let chargeA: string | null = null;
let rfqB: string | null = null;
let chargeB: string | null = null;
let rfqC: string | null = null;
let chargeC: string | null = null;
const snapshots: Record<string, { status: string; eventCount: number }> = {};

/** Replaces any address-shaped run with `[redacted]` so a failure line never prints one (A3). */
function redact(text: string): string {
  return text.replace(/[^\s"@]+@[^\s"@]+/g, "[redacted]");
}

/** Deletes every row this probe seeds or creates, child-first; runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeIds});
DELETE FROM engineering_charges WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()}) OR vendor_org_id = ${sqlLit(ORG)};
DELETE FROM quote_lines WHERE quote_id IN (${fixtureQuoteIds});
DELETE FROM quotes WHERE seller_org_id = ${sqlLit(ORG)} OR rfq_id IN (${fixtureRfqs});
DELETE FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs});
DELETE FROM quote_requests WHERE user_id IN (${userIds()});
DELETE FROM usage_events WHERE tenant_id = ${sqlLit(TENANT)} OR user_id IN (${userIds()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM organisations WHERE personal_user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM tenants WHERE id = ${sqlLit(TENANT)};
DELETE FROM capability_grants WHERE org_id = ${sqlLit(ORG)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};`);
  rfqA = null;
  chargeA = null;
  rfqB = null;
  chargeB = null;
  rfqC = null;
  chargeC = null;
  for (const key of Object.keys(snapshots)) delete snapshots[key];
}

/** Seeds the tenant, its owner org, the fixture users and their personal orgs, memberships and sessions. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status)
VALUES (${sqlLit(ORG)}, 'ra-ec906', 'business', ${sqlLit(DISPLAY_NAME)}, 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG)}, 'C3', 'active'),
  (${sqlLit(ORG)}, 'C5', 'active');
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(TENANT)}, ${sqlLit(DISPLAY_NAME)}, ${sqlLit(HOST)}, ${sqlLit(DISPLAY_NAME)},
  ${sqlLit(TENANT_FROM)}, ${sqlLit(TENANT_REPLY)}, ${sqlLit(`https://${HOST}`)}, ${sqlLit(HOST)},
  ${sqlLit(TENANT)}, ${sqlLit(HOST)}, 1, ${sqlLit(DISPLAY_NAME)}, ${sqlLit(SETTINGS_ON)},
  ${sqlLit(ORG)});`);

  for (const fixture of FIXTURES) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'ra-ec906.test', 'business',
  'RA', '906', 'active', ${sqlLit(TENANT)}, 'user',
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
    runSqlite(`INSERT INTO user_sessions
  (id, user_id, tenant_id, acting_org_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(sessionId(fixture))}, ${sqlLit(fixture.id)}, ${sqlLit(TENANT)}, NULL,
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

/** The RESEND_API_KEY value in .dev.vars, or null when the file or the key is absent. */
function devVarsResendKey(): string | null {
  if (!existsSync(DEV_VARS_FILE)) return null;
  for (const line of readFileSync(DEV_VARS_FILE, "utf-8").split("\n")) {
    const match = /^\s*(?:export\s+)?RESEND_API_KEY\s*=\s*(.*)$/.exec(line);
    if (match !== null) return match[1].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

/** Schema/precondition checks that do not need the fixtures; null when ready. */
function localPreflight(): string | null {
  try {
    for (const table of [
      "engineering_charges", "engineering_charge_events", "engineering_charge_defaults",
      "quotes", "quote_lines", "quote_requests", "users", "memberships", "user_sessions",
      "organisations", "capability_grants", "rfq_invitations", "quote_request_manufacturers",
      "usage_events",
    ]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master
          WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations first`;
      }
    }
    if (count(`SELECT COUNT(*) AS n FROM pragma_table_info(${sqlLit("engineering_charge_events")})
        WHERE name = 'notice_status'`) !== 1) {
      return "engineering_charge_events has no notice_status column — run the migrations first";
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
      return "kereru already switches engineeringCharge on — NR5-pre's precondition does not hold";
    }
    const key = devVarsResendKey();
    if (key !== null && key !== "" && key !== "test-dummy") {
      return ".dev.vars names a RESEND_API_KEY other than test-dummy — refusing to run the live probe";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`) !== 0
        || count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}`) !== 0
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
  const tenant = rows(`SELECT id, domain, product_name, owner_org_id, site_settings, from_email,
      reply_to_email FROM tenants WHERE id = ${sqlLit(TENANT)}`)[0];
  if (tenant === undefined || String(tenant.domain) !== HOST
      || String(tenant.product_name) !== DISPLAY_NAME || String(tenant.owner_org_id) !== ORG
      || String(tenant.site_settings) !== SETTINGS_ON
      || !String(tenant.from_email).endsWith("@ra-ec906.test")
      || !String(tenant.reply_to_email).endsWith("@ra-ec906.test")) {
    return `${TENANT}: seeded tenant row does not match`;
  }
  for (const fixture of FIXTURES) {
    const user = rows(`SELECT email FROM users WHERE id = ${sqlLit(fixture.id)}
        AND tenant_id = ${sqlLit(TENANT)}`)[0];
    if (user === undefined || !String(user.email).endsWith("@ra-ec906.test")) {
      return `${fixture.id}: user row not read back on ra-ec906.test`;
    }
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(personalOrgId(fixture))}`) !== 1) {
      return `${fixture.id}: personal membership not read back`;
    }
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(sessionId(fixture))}
        AND tenant_id = ${sqlLit(TENANT)} AND acting_org_id IS NULL`) !== 1) {
      return `${fixture.id}: session row not read back`;
    }
  }
  for (const fixture of [VENDOR_ADMIN, VENDOR_MEMBER]) {
    if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(fixture.id)}
        AND org_id = ${sqlLit(ORG)} AND role = ${sqlLit(String(fixture.ownerRole))}`) !== 1) {
      return `${fixture.id}: ${String(fixture.ownerRole)} membership of ${ORG} not read back`;
    }
  }
  if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}
      AND kind = 'business' AND status = 'active'`) !== 1) {
    return `${ORG}: business org row not read back`;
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
    ["charge events", `SELECT COUNT(*) AS n FROM engineering_charge_events WHERE charge_id IN (${fixtureChargeIds})`],
    ["charges", `SELECT COUNT(*) AS n FROM engineering_charges
      WHERE rfq_id IN (${fixtureRfqs}) OR buyer_org_id IN (${personalOrgIds()}) OR vendor_org_id = ${sqlLit(ORG)}`],
    ["quote lines", `SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id IN (${fixtureQuoteIds})`],
    ["quotes", `SELECT COUNT(*) AS n FROM quotes
      WHERE seller_org_id = ${sqlLit(ORG)} OR rfq_id IN (${fixtureRfqs})`],
    ["rfq invitations", `SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id IN (${fixtureRfqs})`],
    ["rfq junctions", `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id IN (${fixtureRfqs})`],
    ["quote requests", `SELECT COUNT(*) AS n FROM quote_requests WHERE user_id IN (${userIds()})`],
    ["usage events", `SELECT COUNT(*) AS n FROM usage_events WHERE tenant_id = ${sqlLit(TENANT)} OR user_id IN (${userIds()})`],
    ["memberships", `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["sessions", `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`],
    ["personal orgs", `SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id IN (${userIds()})`],
    ["users", `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["tenant", `SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`],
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
    "user-agent": "ebatt-ra-906-probe",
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
      req.destroy(new Error(`EBATT-906 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const flat = redact(text);
  return flat.length > DETAIL_MAX_CHARS ? `${flat.slice(0, DETAIL_MAX_CHARS)}…` : flat;
};
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

/** Creates a draft through the real route, then submits it; throws with the body on failure. */
async function createAndSubmit(fixture: Fixture, label: string): Promise<string> {
  const created = await call(QUOTES_PATH, HOST, {
    method: "POST",
    body: { ...CREATE_BODY, title: `RA-NR5 ${label} RFQ` },
    cookie: cookieFor(fixture),
  });
  const id = objectOf(created.json?.result)?.id;
  if (created.status !== HTTP_CREATED || typeof id !== "string") {
    throw new Error(`${label}: create answered ${created.status}; body ${clip(created.raw)}`);
  }
  const submitted = await call(`${QUOTES_PATH}/${id}/submit`, HOST, {
    method: "POST", cookie: cookieFor(fixture),
  });
  if (submitted.status !== HTTP_OK || submitted.json?.success !== true) {
    throw new Error(`${label}: submit answered ${submitted.status}; body ${clip(submitted.raw)}`);
  }
  return id;
}

/** Creates a charge through the real buyer route and returns its id, or throws. */
async function createCharge(fixture: Fixture, rfqId: string, label: string): Promise<string> {
  const response = await call(CHARGES_PATH, HOST, {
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
  return rows(`SELECT id, status FROM engineering_charges WHERE rfq_id = ${sqlLit(rfqId)}`);
}
function chargeRow(id: string): Record<string, unknown> | undefined {
  return rows(`SELECT status, delivered_quote_id, credited_amount_minor, credited_currency
    FROM engineering_charges WHERE id = ${sqlLit(id)}`)[0];
}
function eventsFor(id: string): Record<string, unknown>[] {
  return rows(`SELECT event, actor_side, actor_user_id, amount_minor, currency, notice_status
    FROM engineering_charge_events WHERE charge_id = ${sqlLit(id)} ORDER BY at, rowid`);
}
function eventCount(id: string, event: string): number {
  return eventsFor(id).filter((e) => String(e.event) === event).length;
}
function offer(fixture: Fixture, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(id)}/offer`, HOST, {
    method: "POST", cookie: cookieFor(fixture), body,
  });
}
function waive(fixture: Fixture, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(id)}/waive`, HOST, {
    method: "POST", cookie: cookieFor(fixture), body,
  });
}
function accept(fixture: Fixture, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(id)}/accept`, HOST, {
    method: "POST", cookie: cookieFor(fixture), body,
  });
}
function decline(fixture: Fixture, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(id)}/decline`, HOST, {
    method: "POST", cookie: cookieFor(fixture), body,
  });
}
function progress(fixture: Fixture, id: string, body: Record<string, unknown>): Promise<HostResponse> {
  return call(`${CHARGES_PATH}/${encodeURIComponent(id)}/progress`, HOST, {
    method: "POST", cookie: cookieFor(fixture), body,
  });
}

/** POST /api/v1/quotes/from-rfq as the vendor; every body carries a 2099 expiry. */
function fromRfq(rfqId: string): Promise<HostResponse> {
  return call(FROM_RFQ_PATH, HOST, {
    method: "POST",
    cookie: cookieFor(VENDOR_ADMIN),
    body: { rfqId, marketId: "AU", validUntil: "2099-12-31", lines: PRODUCT_LINES },
  });
}

/** Confirms each line through the real route, then issues; throws with the body on failure. */
async function confirmAndIssue(quoteId: string, lineCount: number): Promise<void> {
  for (let n = 1; n <= lineCount; n += 1) {
    const confirmed = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/lines/${n}/confirm`, HOST, {
      method: "POST", cookie: cookieFor(VENDOR_ADMIN),
    });
    if (confirmed.status !== HTTP_OK) {
      throw new Error(`confirm line ${n} answered ${confirmed.status}; body ${clip(confirmed.raw)}`);
    }
  }
  const issued = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/issue`, HOST, {
    method: "POST", cookie: cookieFor(VENDOR_ADMIN),
  });
  if (issued.status !== HTTP_OK) {
    throw new Error(`issue answered ${issued.status}; body ${clip(issued.raw)}`);
  }
}

/** The status and event count a path recorded after its last action, for NR5-notices. */
function snapshot(key: string, chargeId: string): { status: string; eventCount: number } {
  const row = chargeRow(chargeId);
  snapshots[key] = { status: String(row?.status ?? ""), eventCount: eventsFor(chargeId).length };
  return snapshots[key];
}

/** RA-NR5-a: RFQ_A request → offer → waive; D1 has one of each event and the status is waived. */
async function legA(): Promise<string | null> {
  rfqA = await createAndSubmit(BUYER, "NR5-a");
  chargeA = await createCharge(BUYER, rfqA, "NR5-a");

  const offered = await offer(VENDOR_ADMIN, chargeA, { amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD" });
  if (offered.status !== HTTP_OK) return `NR5-a: offer ${offered.status}; body ${clip(offered.raw)}`;
  const waived = await waive(VENDOR_ADMIN, chargeA, { basis: "relationship" });
  if (waived.status !== HTTP_OK) return `NR5-a: waive ${waived.status}; body ${clip(waived.raw)}`;

  const row = chargeRow(chargeA);
  if (row === undefined || String(row.status) !== "waived") {
    return `NR5-a: charge row ${clip(row)}`;
  }
  const expected = ["request", "offer", "waive"];
  for (const event of expected) {
    if (eventCount(chargeA, event) !== 1) return `NR5-a: ${event} events ${eventCount(chargeA, event)}`;
  }
  snapshot("a", chargeA);
  return null;
}

/** RA-NR5-b: request → offer → accept → receive → quote → issue → deliver; credit equals receipt. */
async function legB(): Promise<string | null> {
  rfqB = await createAndSubmit(BUYER, "NR5-b");
  chargeB = await createCharge(BUYER, rfqB, "NR5-b");

  const offered = await offer(VENDOR_ADMIN, chargeB, { amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD" });
  if (offered.status !== HTTP_OK) return `NR5-b: offer ${offered.status}; body ${clip(offered.raw)}`;
  const accepted = await accept(BUYER, chargeB, {
    amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD", wordingVersion: WORDING, contactConsent: true,
  });
  if (accepted.status !== HTTP_OK) return `NR5-b: accept ${accepted.status}; body ${clip(accepted.raw)}`;
  const received = await progress(VENDOR_ADMIN, chargeB, { step: "received" });
  if (received.status !== HTTP_OK) return `NR5-b: receipt ${received.status}; body ${clip(received.raw)}`;

  const created = await fromRfq(rfqB);
  if (created.status !== HTTP_CREATED) return `NR5-b: from-rfq ${created.status}; body ${clip(created.raw)}`;
  const quoteId = objectOf(created.json?.result)?.quoteId;
  if (typeof quoteId !== "string") return `NR5-b: no quoteId; body ${clip(created.raw)}`;
  try {
    await confirmAndIssue(quoteId, 2);
  } catch (error) {
    return `NR5-b: ${errorText(error)}`;
  }

  const delivered = await progress(VENDOR_ADMIN, chargeB, { step: "delivered", quoteId });
  if (delivered.status !== HTTP_OK) return `NR5-b: delivery ${delivered.status}; body ${clip(delivered.raw)}`;

  const row = chargeRow(chargeB);
  if (row === undefined || String(row.status) !== "delivered"
      || String(row.delivered_quote_id) !== quoteId
      || Number(row.credited_amount_minor) !== FIXTURE_AMOUNT_MINOR
      || String(row.credited_currency) !== "AUD") {
    return `NR5-b: charge row ${clip(row)}`;
  }
  for (const event of ["request", "offer", "accept", "receive", "deliver", "credited"]) {
    if (eventCount(chargeB, event) !== 1) return `NR5-b: ${event} events ${eventCount(chargeB, event)}`;
  }
  snapshot("b", chargeB);
  return null;
}

/** RA-NR5-c: RFQ_C request → offer → decline; D1 has one of each event and the status is declined. */
async function legC(): Promise<string | null> {
  rfqC = await createAndSubmit(BUYER, "NR5-c");
  chargeC = await createCharge(BUYER, rfqC, "NR5-c");

  const offered = await offer(VENDOR_ADMIN, chargeC, { amountMinor: FIXTURE_AMOUNT_MINOR, currency: "AUD" });
  if (offered.status !== HTTP_OK) return `NR5-c: offer ${offered.status}; body ${clip(offered.raw)}`;
  const declined = await decline(BUYER, chargeC, { action: "decline" });
  if (declined.status !== HTTP_OK) return `NR5-c: decline ${declined.status}; body ${clip(declined.raw)}`;

  const row = chargeRow(chargeC);
  if (row === undefined || String(row.status) !== "declined") {
    return `NR5-c: charge row ${clip(row)}`;
  }
  for (const event of ["request", "offer", "decline"]) {
    if (eventCount(chargeC, event) !== 1) return `NR5-c: ${event} events ${eventCount(chargeC, event)}`;
  }
  snapshot("c", chargeC);
  return null;
}

/** True when every charge row exists and no event row is still NULL. */
function allEventsWritten(): boolean {
  for (const chargeId of [chargeA, chargeB, chargeC]) {
    if (chargeId === null) return false;
    const pending = count(`SELECT COUNT(*) AS n FROM engineering_charge_events
      WHERE charge_id = ${sqlLit(chargeId)} AND notice_status IS NULL`);
    if (pending !== 0) return false;
  }
  return true;
}

/** RA-NR5-notices: poll; templated events are skipped/failed (never sent); receive/credited skipped. */
async function legNotices(): Promise<string | null> {
  if (chargeA === null || chargeB === null || chargeC === null) {
    return "NR5-notices: a charge path did not run";
  }
  const deadline = Date.now() + POLL_LIMIT_MS;
  while (!allEventsWritten() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  if (!allEventsWritten()) return "NR5-notices: an event row is still NULL after 10 s";

  const allowed = new Set(["skipped", "failed"]);
  for (const chargeId of [chargeA, chargeB, chargeC]) {
    for (const event of eventsFor(chargeId)) {
      const status = String(event.notice_status);
      const name = String(event.event);
      if (name === "receive" || name === "credited") {
        if (status !== "skipped") return `NR5-notices: ${name} is ${status}, not skipped`;
      } else if (!allowed.has(status)) {
        return `NR5-notices: ${name} is ${status}`;
      }
    }
  }

  for (const [key, chargeId] of [["a", chargeA], ["b", chargeB], ["c", chargeC]] as const) {
    const expected = snapshots[key];
    const row = chargeRow(chargeId);
    if (expected === undefined || String(row?.status ?? "") !== expected.status
        || eventsFor(chargeId).length !== expected.eventCount) {
      return `NR5-notices: charge ${key} changed (${clip(row)})`;
    }
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR5-seed", async () => {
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
    probe.check("NR5-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR5-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-906] seed-only: seeded, read back and cleaned up ${FIXTURES.length} users / 1 tenant`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR5-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR5-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-906 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("NR5-pre", async () => readBack());
    await probe.leg("NR5-a", legA);
    await probe.leg("NR5-b", legB);
    await probe.leg("NR5-c", legC);
    await probe.leg("NR5-notices", legNotices);
  } catch (error) {
    probe.fail("NR5-setup", errorText(error));
  } finally {
    try {
      cleanup();
      const left = residue();
      probe.check("NR5-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR5-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-906] engineering-charge notices against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR5-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
