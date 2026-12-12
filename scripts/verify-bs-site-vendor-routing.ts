/**
 * EBATT-896 (BS_S3) §8.A Runtime Acceptance — Sprint 1: a siteVendorOnly site refuses the submit
 * and match paths that cannot route to its owner, and keeps today's behaviour for the setting-off
 * control. Sprint 2 extends it to the listing surfaces: vendor leads, the AI tool manifest and the
 * quick-design vendor list.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-site-vendor-routing.ts
 *   npx tsx scripts/verify-bs-site-vendor-routing.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-SV-…` / `FAIL  RA-SV-…`; exit 1 on any FAIL or zero legs):
 *   RA-SV-seed  --seed-only: every fixture row reads back, then cleanup leaves zero rows.
 *   RA-SV-a     owner-routed setting-on submit → 200 owner_only, one site_owner invitation,
 *               zero junction rows, quote submitted.
 *   RA-SV-b     non-routable setting-on match and submit → 409 S-13 with reason site_vendor_only;
 *               quote still draft, zero invitations, zero junction rows, although an eligible
 *               platform vendor exists (the falsifier).
 *   RA-SV-c     the same owner with the setting off submits platform: 200 platform, zero
 *               invitations, a junction row for the platform vendor.
 *   RA-SV-d     anon vendor lead: a non-site vendor on the setting-on fixture host → 404
 *               vendor_not_found and no row; the site vendor → 200, one row; ebatt.ai → 200,
 *               one platform row.
 *   RA-SV-e     GET /api/v1/ai/tools: the setting-on fixture host lists none of the four vendor
 *               tools and still lists calculateIEEE485; ebatt.ai and kereru.example list all four.
 *   RA-SV-f     quick-design vendors: ebatt.ai lists a non-owner manufacturer; the setting-on
 *               fixture host lists only the site owner's manufacturer.
 *   RA-SV-g     no write on refusal: exactly one platform lead exists (the ebatt.ai one).
 *   RA-SV-cleanup  the finally deleted every fixture row.
 *
 * What this does NOT prove: the cost-analysis localSuppliers filter on a preview (it needs a
 * completed simulation with an R2 output; unit cases 14–16 carry it), a warm KV entry for the real
 * kereru row, the chat route's model behaviour when a removed tool is requested
 * (unit-tested through unregistered-tool-repair), or a transient D1 failure in the chat route's
 * access read (unit case 22). It seeds only its own ra-bs-* / RA-BS-* fixtures and deletes them in
 * a finally; the only routes it calls are the RFQ create/submit/match, the vendor-lead, AI-tools
 * and quick-design routes.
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
const QUOTES_PATH = "/api/v1/quotes";
const VENDOR_LEADS_PATH = "/api/v1/vendor-leads";
const AI_TOOLS_PATH = "/api/v1/ai/tools";
const MATCH_PRODUCTS_PATH = "/api/v1/calculate/hybrid/match-products";
const EBATT_HOST = "ebatt.ai";
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const REFUSAL_MESSAGE = "This site cannot send quote requests at the moment. Nothing was sent.";
const DETAIL_MAX_CHARS = 300;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const HTTP_NOT_FOUND = 404;
const VENDOR_DISCOVERY_TOOLS = [
  "listManufacturers", "matchManufacturers", "recommendAtlasManufacturer", "searchLocalVendorProducts",
] as const;

const ORG_OWN = "org_ra_bs_vo";
const ORG_NO_VENDOR = "org_ra_bs_nv";
const OWN_MANUFACTURER = "RA-BS-Own";
const PLATFORM_MANUFACTURER = "RA-BS-Platform";
const MANUFACTURER_NAMES = [OWN_MANUFACTURER, PLATFORM_MANUFACTURER] as const;
const BUSINESS_ORGS = [ORG_OWN, ORG_NO_VENDOR] as const;

interface FixtureTenant {
  id: string;
  host: string;
  productName: string;
  ownerOrgId: string;
  settings: string | null;
  userId: string;
  email: string;
  sessionId: string;
}

const VO_OWN: FixtureTenant = {
  id: "ra-bs-vo-own",
  host: "ra-bs-vo-own.test",
  productName: "RA BS Vendor Owner",
  ownerOrgId: ORG_OWN,
  settings: '{"siteVendorOnly":true}',
  userId: "ra896-user-vo-own",
  email: "ra896-vo-own@e2e.invalid",
  sessionId: "ra896-session-vo-own",
};
const NO_VENDOR: FixtureTenant = {
  id: "ra-bs-novendor",
  host: "ra-bs-novendor.test",
  productName: "RA BS No Vendor",
  ownerOrgId: ORG_NO_VENDOR,
  settings: '{"siteVendorOnly":true}',
  userId: "ra896-user-novendor",
  email: "ra896-novendor@e2e.invalid",
  sessionId: "ra896-session-novendor",
};
const NO_VENDOR_OFF: FixtureTenant = {
  id: "ra-bs-novendor-off",
  host: "ra-bs-novendor-off.test",
  productName: "RA BS No Vendor Off",
  ownerOrgId: ORG_NO_VENDOR,
  settings: null,
  userId: "ra896-user-novendor-off",
  email: "ra896-novendor-off@e2e.invalid",
  sessionId: "ra896-session-novendor-off",
};
const TENANTS: readonly FixtureTenant[] = [VO_OWN, NO_VENDOR, NO_VENDOR_OFF];

const probe = createProbe("EBATT-896");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const sqlList = (values: readonly string[]): string => values.map(sqlLit).join(", ");
const tenantIds = (): string => sqlList(TENANTS.map((t) => t.id));
const userIds = (): string => sqlList(TENANTS.map((t) => t.userId));
const manufacturerNames = (): string => sqlList(MANUFACTURER_NAMES);

const personalOrgId = (tenant: FixtureTenant): string => `org_u_${tenant.userId}`;
const cookieFor = (tenant: FixtureTenant): string => `${COOKIE_NAME}=${tenant.sessionId}`;

/** Deletes every row this probe seeds, in FK order; runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM tenant_domains WHERE tenant_id IN (${tenantIds()});
DELETE FROM vendor_leads WHERE vendor_id IN (SELECT id FROM manufacturers WHERE name IN (${manufacturerNames()}));
DELETE FROM quote_request_manufacturers
  WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id IN (${userIds()}));
DELETE FROM rfq_invitations
  WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${userIds()}));
DELETE FROM quote_requests WHERE user_id IN (${userIds()});
DELETE FROM manufacturer_profiles
  WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name IN (${manufacturerNames()}));
DELETE FROM manufacturers WHERE name IN (${manufacturerNames()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM organisations WHERE personal_user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM tenants WHERE id IN (${tenantIds()});
DELETE FROM capability_grants WHERE org_id IN (${sqlList(BUSINESS_ORGS)});
DELETE FROM organisations WHERE id IN (${sqlList(BUSINESS_ORGS)});`);
}

/** Inserts the two vendor fixtures; returns their ids keyed by name. */
function seedManufacturers(): Map<string, number> {
  runSqlite(`INSERT INTO manufacturers (name, country, org_id)
VALUES (${sqlLit(OWN_MANUFACTURER)}, 'NZ', ${sqlLit(ORG_OWN)}),
       (${sqlLit(PLATFORM_MANUFACTURER)}, 'NZ', NULL);`);
  const ids = new Map<string, number>();
  for (const row of rows(`SELECT id, name FROM manufacturers WHERE name IN (${manufacturerNames()})`)) {
    ids.set(String(row.name), Number(row.id));
  }
  for (const name of MANUFACTURER_NAMES) {
    const id = ids.get(name);
    if (!Number.isInteger(id)) throw new Error(`seed: could not read back the id of ${name}`);
    runSqlite(`INSERT INTO manufacturer_profiles
  (manufacturer_id, accepts_rfq, profile_status, chemistries_offered, voltage_ranges,
   min_capacity_ah, max_capacity_ah)
VALUES (${id}, 1, 'active', '["LiFePO4"]', '[48]', 10, 5000);`);
  }
  return ids;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO organisations (id, slug, kind, name, status) VALUES
  (${sqlLit(ORG_OWN)}, 'ra-bs-vo', 'business', 'RA BS Vendor Owner', 'active'),
  (${sqlLit(ORG_NO_VENDOR)}, 'ra-bs-nv', 'business', 'RA BS No Vendor', 'active');
INSERT INTO capability_grants (org_id, capability, status) VALUES
  (${sqlLit(ORG_OWN)}, 'C1', 'active'),
  (${sqlLit(ORG_OWN)}, 'C2', 'active'),
  (${sqlLit(ORG_NO_VENDOR)}, 'C1', 'active');`);

  for (const tenant of TENANTS) {
    const settings = tenant.settings === null ? "NULL" : sqlLit(tenant.settings);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(tenant.id)}, ${sqlLit(tenant.productName)}, ${sqlLit(tenant.host)},
  ${sqlLit(tenant.productName)}, ${sqlLit(`${tenant.productName} <ra@${tenant.host}>`)},
  ${sqlLit(`ra@${tenant.host}`)}, ${sqlLit(`https://${tenant.host}`)}, ${sqlLit(tenant.host)},
  ${sqlLit(tenant.productName)}, ${sqlLit(tenant.host)}, 1, ${sqlLit(tenant.productName)},
  ${settings}, ${sqlLit(tenant.ownerOrgId)});`);
  }

  seedManufacturers();

  for (const tenant of TENANTS) {
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES (${sqlLit(tenant.userId)}, ${sqlLit(tenant.email)}, 1, 'e2e.invalid', 'business',
  'RA', '896', 'active', ${sqlLit(tenant.id)}, 'user',
  ${sqlLit(`${tenant.userId}-token`)}, datetime('now', '+1 hour'));
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(personalOrgId(tenant))}, ${sqlLit(`u-${tenant.userId}`)}, 'personal',
  'Personal workspace', ${sqlLit(tenant.userId)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(tenant.userId)}, ${sqlLit(personalOrgId(tenant))}, 'owner', 'all', 1, 'backfill');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(tenant.sessionId)}, ${sqlLit(tenant.userId)}, ${sqlLit(tenant.id)},
  '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`);
  }
}

/** The local-D1 part of the preflight, run in both modes; null when ready. */
function localPreflight(): string | null {
  try {
    const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
    if (!column) {
      return "local D1 `tenants` has no site_settings column — run "
        + "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`";
    }
    for (const table of [
      "organisations", "capability_grants", "manufacturer_profiles", "rfq_invitations",
      "quote_request_manufacturers", "vendor_leads",
    ]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations first`;
      }
    }
    for (const id of ["ebatt", "kereru"]) {
      if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(id)}`) !== 1) {
        return id === "kereru"
          ? "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations "
            + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)"
          : `local D1 has no ${id} tenant — run the migrations first`;
      }
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(KERERU_HOST)}`) !== 1) {
      return `local D1 has no tenant answering on ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations `
        + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** Every table this probe writes; each count must be zero after cleanup. */
function residue(): string[] {
  const left: string[] = [];
  const checks: ReadonlyArray<readonly [string, string]> = [
    ["tenants", `SELECT COUNT(*) AS n FROM tenants WHERE id IN (${tenantIds()})`],
    ["users", `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["user_sessions", `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`],
    ["memberships", `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["personal orgs", `SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id IN (${userIds()})`],
    ["business orgs", `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${sqlList(BUSINESS_ORGS)})`],
    ["manufacturers", `SELECT COUNT(*) AS n FROM manufacturers WHERE name IN (${manufacturerNames()})`],
    ["manufacturer profiles", `SELECT COUNT(*) AS n FROM manufacturer_profiles
      WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name IN (${manufacturerNames()}))`],
    ["vendor leads", `SELECT COUNT(*) AS n FROM vendor_leads
      WHERE vendor_id IN (SELECT id FROM manufacturers WHERE name IN (${manufacturerNames()}))`],
    ["quote requests", `SELECT COUNT(*) AS n FROM quote_requests WHERE user_id IN (${userIds()})`],
  ];
  for (const [label, sql] of checks) {
    const n = count(sql);
    if (n !== 0) left.push(`${label}=${n}`);
  }
  return left;
}

/** The seed read-back; null when every fixture row is present and holds its value. */
function readBack(): string | null {
  for (const tenant of TENANTS) {
    const row = rows(`SELECT id, domain, owner_org_id, product_name, site_settings
      FROM tenants WHERE id = ${sqlLit(tenant.id)}`)[0];
    if (!row) return `${tenant.id}: tenant row not read back`;
    const stored = row.site_settings === null || row.site_settings === undefined
      ? null
      : String(row.site_settings);
    if (row.domain !== tenant.host || row.owner_org_id !== tenant.ownerOrgId ||
        stored !== tenant.settings) {
      return `${tenant.id}: seeded tenant row does not match`;
    }
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(tenant.userId)}
        AND tenant_id = ${sqlLit(tenant.id)}`) !== 1) return `${tenant.id}: user row not read back`;
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(tenant.sessionId)}
        AND tenant_id = ${sqlLit(tenant.id)}`) !== 1) return `${tenant.id}: session row not read back`;
  }
  if (count(`SELECT COUNT(*) AS n FROM manufacturers WHERE name IN (${manufacturerNames()})`) !== 2) {
    return "manufacturer fixtures not read back";
  }
  if (count(`SELECT COUNT(*) AS n FROM manufacturer_profiles
      WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name IN (${manufacturerNames()}))`) !== 2) {
    return "manufacturer profile fixtures not read back";
  }
  return null;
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
  ip?: string;
}

/** A request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-896-probe",
    "x-forwarded-for": "127.0.0.1",
    "accept-encoding": "identity",
    host,
    connection: "close",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  // Rate-limit keys: a distinct private (10.96.1.x) address per vendor-lead and match-products call (probe practice).
  if (opts.ip) headers["cf-connecting-ip"] = opts.ip;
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
      req.destroy(new Error(`EBATT-896 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

/** Creates a draft through the real route; throws with the body when it does not answer 201. */
async function createDraft(tenant: FixtureTenant, label: string): Promise<string> {
  const response = await call(QUOTES_PATH, tenant.host, {
    method: "POST",
    body: { title: `RA-896 ${label} RFQ`, sourceType: "manual", quantity: 1 },
    cookie: cookieFor(tenant),
  });
  const result = objectOf(response.json?.result);
  const id = typeof result?.id === "string" ? result.id : null;
  if (response.status !== HTTP_CREATED || id === null) {
    throw new Error(`${label}: create answered ${response.status}; body ${clip(response.raw)}`);
  }
  return id;
}

function invitationsFor(quoteId: string): Record<string, unknown>[] {
  return rows(`SELECT invitee_org_id, role, reason, status FROM rfq_invitations
    WHERE rfq_id = ${sqlLit(quoteId)}`);
}
function junctionsFor(quoteId: string): Record<string, unknown>[] {
  return rows(`SELECT manufacturer_id FROM quote_request_manufacturers
    WHERE quote_request_id = ${sqlLit(quoteId)}`);
}
function quoteRow(quoteId: string): Record<string, unknown> {
  return rows(`SELECT status, org_id, site_id FROM quote_requests WHERE id = ${sqlLit(quoteId)}`)[0] ?? {};
}

/** Asserts a 409 S-13 refusal; null when it holds, else the failing detail. */
function expectRefusal(label: string, response: HostResponse): string | null {
  const error = objectOf(response.json?.error);
  const details = objectOf(error?.details);
  if (response.status !== HTTP_CONFLICT) {
    return `${label}: status ${response.status}, expected 409; body ${clip(response.raw)}`;
  }
  if (response.json?.success !== false || error?.message !== REFUSAL_MESSAGE) {
    return `${label}: body is not the S-13 refusal; ${clip(response.raw)}`;
  }
  if (details?.reason !== "site_vendor_only") {
    return `${label}: details.reason ${String(details?.reason)}, expected site_vendor_only`;
  }
  return null;
}

/** RA-SV-a: an owner-routed setting-on submit writes one site_owner invitation and no junction. */
async function legOwnerRouted(): Promise<string | null> {
  const id = await createDraft(VO_OWN, "RA-SV-a");
  const response = await call(`${QUOTES_PATH}/${id}/submit`, VO_OWN.host, {
    method: "POST",
    cookie: cookieFor(VO_OWN),
  });
  const result = resultOf(response);
  if (response.status !== HTTP_OK || result === null) {
    return `RA-SV-a: submit status ${response.status}; body ${clip(response.raw)}`;
  }
  const invitations = invitationsFor(id);
  const junction = junctionsFor(id);
  const quote = quoteRow(id);
  const ok = result.routingMode === "owner_only" &&
    invitations.length === 1 &&
    invitations[0].invitee_org_id === ORG_OWN &&
    invitations[0].reason === "site_owner" &&
    junction.length === 0 &&
    quote.status === "submitted";
  return ok
    ? null
    : `RA-SV-a: routingMode=${String(result.routingMode)}, invitations=${clip(invitations)}, `
      + `junctions=${junction.length}, quote=${clip(quote)}`;
}

/** RA-SV-b: a non-routable setting-on match and submit both answer 409 S-13 and write nothing. */
async function legRefused(): Promise<string | null> {
  const id = await createDraft(NO_VENDOR, "RA-SV-b");
  const matchResponse = await call(`${QUOTES_PATH}/${id}/match`, NO_VENDOR.host, {
    method: "POST",
    cookie: cookieFor(NO_VENDOR),
  });
  const matchProblem = expectRefusal("RA-SV-b match", matchResponse);
  if (matchProblem !== null) return matchProblem;

  const submitResponse = await call(`${QUOTES_PATH}/${id}/submit`, NO_VENDOR.host, {
    method: "POST",
    cookie: cookieFor(NO_VENDOR),
  });
  const submitProblem = expectRefusal("RA-SV-b submit", submitResponse);
  if (submitProblem !== null) return submitProblem;

  const platformId = Number(rows(`SELECT id FROM manufacturers
    WHERE name = ${sqlLit(PLATFORM_MANUFACTURER)}`)[0]?.id);
  const eligible = count(`SELECT COUNT(*) AS n FROM manufacturer_profiles
    WHERE manufacturer_id = ${Number.isInteger(platformId) ? platformId : -1}
      AND accepts_rfq = 1 AND profile_status = 'active'`) === 1;
  const invitations = invitationsFor(id);
  const junction = junctionsFor(id);
  const quote = quoteRow(id);
  const ok = eligible && invitations.length === 0 && junction.length === 0 && quote.status === "draft";
  return ok
    ? null
    : `RA-SV-b: eligible=${String(eligible)}, invitations=${invitations.length}, `
      + `junctions=${junction.length}, quote=${clip(quote)}`;
}

/** RA-SV-c: the same owner with the setting off keeps today's platform submit. */
async function legSettingOff(): Promise<string | null> {
  const id = await createDraft(NO_VENDOR_OFF, "RA-SV-c");
  const response = await call(`${QUOTES_PATH}/${id}/submit`, NO_VENDOR_OFF.host, {
    method: "POST",
    cookie: cookieFor(NO_VENDOR_OFF),
  });
  const result = resultOf(response);
  if (response.status !== HTTP_OK || result === null) {
    return `RA-SV-c: submit status ${response.status}; body ${clip(response.raw)}`;
  }
  const platformId = Number(rows(`SELECT id FROM manufacturers
    WHERE name = ${sqlLit(PLATFORM_MANUFACTURER)}`)[0]?.id);
  const invitations = invitationsFor(id);
  const junction = junctionsFor(id);
  const quote = quoteRow(id);
  const platformWritten = junction.some((row) => Number(row.manufacturer_id) === platformId);
  const ok = result.routingMode === "platform" && invitations.length === 0 &&
    platformWritten && quote.status === "submitted";
  return ok
    ? null
    : `RA-SV-c: routingMode=${String(result.routingMode)}, invitations=${invitations.length}, `
      + `platformWritten=${String(platformWritten)}, quote=${clip(quote)}`;
}

/** The id of a seeded manufacturer by name; throws when the fixture is missing. */
function manufacturerId(name: string): number {
  const id = Number(rows(`SELECT id FROM manufacturers WHERE name = ${sqlLit(name)}`)[0]?.id);
  if (!Number.isInteger(id)) throw new Error(`probe: ${name} fixture is missing`);
  return id;
}

const leadBody = (vendorId: number): Record<string, unknown> => ({
  vendorId,
  triggerType: "calculator_match",
  systemSpec: { pv_kw: 5, battery_kwh: 10 },
  locationSummary: { country: "NZ", region: "NI" },
  contactDetails: { name: "RA 896", email: "ra896@e2e.invalid" },
});

const countLeads = (vendorId: number): number =>
  count(`SELECT COUNT(*) AS n FROM vendor_leads WHERE vendor_id = ${vendorId}`);

function toolNames(response: HostResponse): string[] | null {
  const tools = resultOf(response)?.tools;
  return Array.isArray(tools) ? tools.map(String) : null;
}

function vendorIds(response: HostResponse): number[] | null {
  const vendors = resultOf(response)?.vendors;
  if (!Array.isArray(vendors)) return null;
  return vendors.map((v) => Number(objectOf(v)?.manufacturerId));
}

/** RA-SV-d: anon lead — a non-site vendor is refused, the site vendor and ebatt.ai are admitted. */
async function legVendorLead(): Promise<string | null> {
  const ownId = manufacturerId(OWN_MANUFACTURER);
  const platformId = manufacturerId(PLATFORM_MANUFACTURER);
  const platformBefore = countLeads(platformId);

  const refused = await call(VENDOR_LEADS_PATH, VO_OWN.host, {
    method: "POST", body: leadBody(platformId), ip: "10.96.1.1",
  });
  const error = objectOf(refused.json?.error);
  if (refused.status !== HTTP_NOT_FOUND || error?.message !== "vendor_not_found") {
    return `RA-SV-d: refused lead status ${refused.status}; body ${clip(refused.raw)}`;
  }
  if (countLeads(platformId) !== platformBefore) {
    return `RA-SV-d: the refused platform lead wrote a vendor_leads row`;
  }

  const own = await call(VENDOR_LEADS_PATH, VO_OWN.host, {
    method: "POST", body: leadBody(ownId), ip: "10.96.1.2",
  });
  if (own.status !== HTTP_OK || own.json?.success !== true || countLeads(ownId) !== 1) {
    return `RA-SV-d: site lead status ${own.status}, rows ${countLeads(ownId)}; body ${clip(own.raw)}`;
  }

  const platform = await call(VENDOR_LEADS_PATH, EBATT_HOST, {
    method: "POST", body: leadBody(platformId), ip: "10.96.1.3",
  });
  if (platform.status !== HTTP_OK || platform.json?.success !== true
      || countLeads(platformId) !== platformBefore + 1) {
    return `RA-SV-d: platform lead status ${platform.status}, rows ${countLeads(platformId)}; body ${clip(platform.raw)}`;
  }
  return null;
}

/** RA-SV-e: the AI tool manifest drops the four vendor tools on the site and keeps them on ebatt/kereru. */
async function legAiTools(): Promise<string | null> {
  const site = await call(AI_TOOLS_PATH, VO_OWN.host);
  const siteTools = toolNames(site);
  if (site.status !== HTTP_OK || siteTools === null) {
    return `RA-SV-e: setting-on tools status ${site.status}; body ${clip(site.raw)}`;
  }
  const listed = VENDOR_DISCOVERY_TOOLS.filter((name) => siteTools.includes(name));
  if (listed.length > 0) {
    return `RA-SV-e: setting-on site still lists ${listed.join(", ")}`;
  }
  if (!siteTools.includes("calculateIEEE485")) {
    return `RA-SV-e: setting-on site dropped calculateIEEE485`;
  }

  for (const host of [EBATT_HOST, KERERU_HOST]) {
    const response = await call(AI_TOOLS_PATH, host);
    const tools = toolNames(response);
    if (response.status !== HTTP_OK || tools === null) {
      return `RA-SV-e: ${host} tools status ${response.status}; body ${clip(response.raw)}`;
    }
    const missing = VENDOR_DISCOVERY_TOOLS.filter((name) => !tools.includes(name));
    if (missing.length > 0) {
      return `RA-SV-e: ${host} lacks ${missing.join(", ")}`;
    }
  }
  return null;
}

/** RA-SV-f: quick-design vendors name a non-owner on ebatt.ai and only the owner on the site. */
async function legQuickDesign(): Promise<string | null> {
  const ownId = manufacturerId(OWN_MANUFACTURER);
  const body = {
    chemistry: "LiFePO4", nominalVoltage: 48, estimatedCapacityKwh: 10, requiredUnits: 1,
  };

  const platform = await call(MATCH_PRODUCTS_PATH, EBATT_HOST, {
    method: "POST", body, ip: "10.96.1.4",
  });
  const platformIds = vendorIds(platform);
  if (platform.status !== HTTP_OK || platformIds === null) {
    return `RA-SV-f: ebatt.ai vendors status ${platform.status}; body ${clip(platform.raw)}`;
  }
  if (!platformIds.some((id) => id !== ownId)) {
    return `RA-SV-f: ebatt.ai vendors ${clip(platformIds)} name no non-owner manufacturer`;
  }

  const site = await call(MATCH_PRODUCTS_PATH, VO_OWN.host, {
    method: "POST", body, ip: "10.96.1.5",
  });
  const siteIds = vendorIds(site);
  if (site.status !== HTTP_OK || siteIds === null) {
    return `RA-SV-f: setting-on vendors status ${site.status}; body ${clip(site.raw)}`;
  }
  const foreign = siteIds.filter((id) => id !== ownId);
  if (foreign.length > 0) {
    return `RA-SV-f: setting-on vendors ${clip(siteIds)} include non-owner ids ${clip(foreign)}`;
  }
  return null;
}

/** RA-SV-g: the refused platform lead from RA-SV-d left no row; only the ebatt.ai lead exists. */
async function legNoWrite(): Promise<string | null> {
  const platformLeads = countLeads(manufacturerId(PLATFORM_MANUFACTURER));
  return platformLeads === 1
    ? null
    : `RA-SV-g: platform vendor leads=${platformLeads}, expected exactly the one ebatt.ai lead`;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("SV-seed", async () => {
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
    const leftovers = residue();
    probe.check("SV-cleanup", leftovers.length === 0,
      leftovers.length === 0 ? "" : `leftover ${leftovers.join(", ")}`);
  } catch (error) {
    probe.fail("SV-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-896] seed-only: seeded, read back and cleaned up ${TENANTS.length} tenants`);
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("SV-setup", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("SV-setup", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" },
      { timeoutMs: TIMEOUT_MS, label: "EBATT-896 preview liveness" });
    if (ready.status !== HTTP_OK) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("SV-a", legOwnerRouted);
    await probe.leg("SV-b", legRefused);
    await probe.leg("SV-c", legSettingOff);
    await probe.leg("SV-d", legVendorLead);
    await probe.leg("SV-e", legAiTools);
    await probe.leg("SV-f", legQuickDesign);
    await probe.leg("SV-g", legNoWrite);
  } catch (error) {
    probe.fail("SV-setup", errorText(error));
  } finally {
    try {
      cleanup();
      const leftovers = residue();
      probe.check("SV-cleanup", leftovers.length === 0,
        leftovers.length === 0 ? "" : `leftover ${leftovers.join(", ")}`);
    } catch (error) {
      probe.fail("SV-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-896] site-vendor routing against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("SV-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
