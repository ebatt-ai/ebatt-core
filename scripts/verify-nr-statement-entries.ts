/**
 * EBATT-907 (engineering-charge, NR_S6) §8.A Runtime Acceptance — the final sprint.
 *
 * A switched-on site's vendor statement shows the engineering charge received, the order at its
 * value BEFORE the credit, the credit itself, and one net total per currency; a switched-off site
 * returns the shipped `{ period, lines }` with the net order value. The receipt, order and credit
 * are one month each; a waived charge shows no charge entry; two currencies never add. Browser-free
 * JSON legs against a real `wrangler dev` instance; the page leg is opt-in under NR6_BROWSER=1.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-nr-statement-entries.ts           # starts its own :8799 instance
 *   npx tsx scripts/verify-nr-statement-entries.ts --seed-only  # seed read-back + cleanup, no HTTP
 *
 * The probe starts its own short-lived `wrangler dev` on port 8799 (inspector 9248) from
 * wrangler.dev.jsonc with `--persist-to .wrangler/state` and `--var VENDOR_STATEMENTS_ENABLED:true`;
 * if an unauthenticated GET still answers 404 it retries once with a temp config that sets the var.
 * A certified instance answers 401, not 404. It seeds only its own ra-ec907-* rows in local D1 and
 * deletes them in a finally with a zero read-back; it never writes kereru or org_kereru.
 * What it does not prove: production D1, a real site's switch-on, a real vendor's amount, or owner
 * approval of the new strings. NR6_BROWSER=1 needs Chromium; without it the page leg is not run.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runBrowserLegs } from "./lib/nr-statement-browser-leg";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { CREDIT_LINE_DESCRIPTION } from "../src/lib/engineering-charge/copy";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const PROBE_PORT = Number(process.env.NR6_PORT ?? "8799");
const PROBE_BASE = `http://localhost:${PROBE_PORT}`;
const INSPECTOR_PORT = "9248";
const TEMP_CONFIG = "wrangler.dev.ebatt907.jsonc";
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER = process.env.NR6_BROWSER === "1";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 120_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const SETTLE_MS = 2_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const DETAIL_MAX_CHARS = 300;

// Arbitrary fixture amounts (A$1,234.56 charge, A$5,000.00 product line, 10% GST), not prices (R3).
const FIXTURE_AMOUNT_MINOR = 123456;
const PRODUCT_MINOR = 500000;
const CREDIT_TOTAL_MINOR = 426544;
const PRE_CREDIT_MINOR = PRODUCT_MINOR + 50000;
const PLAIN_TOTAL_MINOR = 100000;

const TENANT = "ra-ec907";
const HOST = "ra-ec907.test";
const DISPLAY = "RA EC 907";
const SETTINGS_ON = '{"engineeringCharge":true}';
const ORG = "org_ra_ec907";
const VENDOR_USER = "ra907-user-vendor-admin";
const VENDOR_EMAIL = "ra907-vendor-admin@ra-ec907.test";
const VENDOR_SESSION = "ra907-session-vendor";
const BUYER_USER = "ra907-user-buyer";
const BUYER_EMAIL = "ra907-buyer@ra-ec907.test";
const RFQ_MAIN = "req_ra907_main";
const RFQ_PLAIN = "req_ra907_plain";
const QUOTE_CREDIT = "q_ra907_credit";
const QUOTE_PLAIN = "q_ra907_plain";
const CHARGE = "ec_ra907";
const CHARGE_WAIVED = "ec_ra907_waived";
const WAIVER_BASIS = "relationship";
const WAIVER_NOTE = "ra907-waiver-marker";
const MAIN_AT = "2026-11-12 08:00:00";
const PLAIN_AT = "2027-01-10 08:00:00";
const MOVED_AT = "2026-12-03 08:00:00";
const RECEIVED_AT = "2026-11-05T00:00:00.000Z";

const probe = createProbe("EBATT-907");

const personOrg = (userId: string): string => `org_u_${userId}`;
const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${VENDOR_SESSION}`;
const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

/** Deletes every row this probe seeds, child-first; runs before seeding and twice in the `finally`. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM engineering_charge_events WHERE charge_id IN (${sqlLit(CHARGE)}, ${sqlLit(CHARGE_WAIVED)});
DELETE FROM engineering_charges WHERE id IN (${sqlLit(CHARGE)}, ${sqlLit(CHARGE_WAIVED)})
   OR vendor_org_id = ${sqlLit(ORG)};
DELETE FROM quote_lines WHERE quote_id IN (${sqlLit(QUOTE_CREDIT)}, ${sqlLit(QUOTE_PLAIN)});
DELETE FROM quotes WHERE id IN (${sqlLit(QUOTE_CREDIT)}, ${sqlLit(QUOTE_PLAIN)})
   OR seller_org_id = ${sqlLit(ORG)};
DELETE FROM quote_requests WHERE id IN (${sqlLit(RFQ_MAIN)}, ${sqlLit(RFQ_PLAIN)});
DELETE FROM user_sessions WHERE id = ${sqlLit(VENDOR_SESSION)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)})
   OR org_id IN (${sqlLit(ORG)}, ${sqlLit(personOrg(VENDOR_USER))}, ${sqlLit(personOrg(BUYER_USER))});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG)}, ${sqlLit(personOrg(VENDOR_USER))}, ${sqlLit(personOrg(BUYER_USER))})
   OR personal_user_id IN (${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)});
DELETE FROM users WHERE id IN (${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)});
DELETE FROM tenants WHERE id = ${sqlLit(TENANT)};`);
}

/** Seeds the tenant, its owner org, the two fixture users, the session, and the ledger rows. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO organisations (id, slug, kind, name, status, personal_user_id) VALUES
  (${sqlLit(ORG)}, 'ra-ec907', 'business', ${sqlLit(DISPLAY)}, 'active', NULL),
  (${sqlLit(personOrg(VENDOR_USER))}, 'u-ra907-vendor', 'personal', 'Personal workspace', 'active',
   ${sqlLit(VENDOR_USER)}),
  (${sqlLit(personOrg(BUYER_USER))}, 'u-ra907-buyer', 'personal', 'Personal workspace', 'active',
   ${sqlLit(BUYER_USER)});
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings, owner_org_id)
VALUES (${sqlLit(TENANT)}, ${sqlLit(DISPLAY)}, ${sqlLit(HOST)}, ${sqlLit(DISPLAY)},
  ${sqlLit(`${TENANT}@e2e.invalid`)}, ${sqlLit(`${TENANT}@e2e.invalid`)},
  ${sqlLit(`https://${HOST}`)}, ${sqlLit(HOST)}, ${sqlLit(TENANT)}, ${sqlLit(HOST)}, 1,
  ${sqlLit(DISPLAY)}, ${sqlLit(SETTINGS_ON)}, ${sqlLit(ORG)});
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(VENDOR_USER)}, ${sqlLit(VENDOR_EMAIL)}, 1, 'ra-ec907.test', 'business', 'RA', '907',
   ${sqlLit(DISPLAY)}, 'active', ${sqlLit(TENANT)}, 'user'),
       (${sqlLit(BUYER_USER)}, ${sqlLit(BUYER_EMAIL)}, 1, 'ra-ec907.test', 'personal', 'RA', '907',
   ${sqlLit(DISPLAY)}, 'active', ${sqlLit(TENANT)}, 'user');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(VENDOR_USER)}, ${sqlLit(personOrg(VENDOR_USER))}, 'owner', 'all', 1, 'backfill'),
  (${sqlLit(VENDOR_USER)}, ${sqlLit(ORG)}, 'admin', 'own', 0, 'operator'),
  (${sqlLit(BUYER_USER)}, ${sqlLit(personOrg(BUYER_USER))}, 'owner', 'all', 1, 'backfill');
INSERT INTO user_sessions
  (id, user_id, tenant_id, acting_org_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(VENDOR_SESSION)}, ${sqlLit(VENDOR_USER)}, ${sqlLit(TENANT)}, ${sqlLit(ORG)},
  '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status) VALUES
  (${sqlLit(RFQ_MAIN)}, ${sqlLit(BUYER_USER)}, 'RA EC 907 main', 'manual', 1, 'completed'),
  (${sqlLit(RFQ_PLAIN)}, ${sqlLit(BUYER_USER)}, 'RA EC 907 plain', 'manual', 1, 'completed');
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, version, status, firmness, valid_until, currency,
   market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
   disclose_supplier, updated_at)
VALUES
  (${sqlLit(QUOTE_CREDIT)}, ${sqlLit(ORG)}, ${sqlLit(personOrg(BUYER_USER))}, ${sqlLit(RFQ_MAIN)},
   1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1,
   ${sqlInt(CREDIT_TOTAL_MINOR - 50000)}, 50000, ${sqlInt(CREDIT_TOTAL_MINOR)}, 0, ${sqlLit(MAIN_AT)}),
  (${sqlLit(QUOTE_PLAIN)}, ${sqlLit(ORG)}, ${sqlLit(personOrg(BUYER_USER))}, ${sqlLit(RFQ_PLAIN)},
   1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1,
   ${sqlInt(PLAIN_TOTAL_MINOR)}, 0, ${sqlInt(PLAIN_TOTAL_MINOR)}, 0, ${sqlLit(PLAIN_AT)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, tax_rate_bp, taxable, snapshot_json)
VALUES
  ('ql_ra907_1', ${sqlLit(QUOTE_CREDIT)}, 1, 'product', 'RA-NR6 battery rack', ${sqlLit(ORG)}, 1,
   ${sqlInt(PRODUCT_MINOR)}, ${sqlInt(PRODUCT_MINOR)}, 1000, 1, '{}'),
  ('ql_ra907_2', ${sqlLit(QUOTE_CREDIT)}, 2, 'rebate', ${sqlLit(CREDIT_LINE_DESCRIPTION)},
   ${sqlLit(ORG)}, 1, ${sqlInt(-FIXTURE_AMOUNT_MINOR)}, ${sqlInt(-FIXTURE_AMOUNT_MINOR)}, 1000, 0, '{}');
INSERT INTO engineering_charges
  (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
   received_amount_minor, received_currency, received_at, delivered_quote_id,
   credited_amount_minor, credited_currency, waiver_basis, waiver_note)
VALUES
  (${sqlLit(CHARGE)}, ${sqlLit(RFQ_MAIN)}, ${sqlLit(TENANT)}, ${sqlLit(ORG)},
   ${sqlLit(personOrg(BUYER_USER))}, ${sqlLit(BUYER_USER)}, 'delivered',
   ${sqlInt(FIXTURE_AMOUNT_MINOR)}, 'AUD', ${sqlLit(RECEIVED_AT)}, ${sqlLit(QUOTE_CREDIT)},
   ${sqlInt(FIXTURE_AMOUNT_MINOR)}, 'AUD', NULL, NULL),
  (${sqlLit(CHARGE_WAIVED)}, ${sqlLit(RFQ_PLAIN)}, ${sqlLit(TENANT)}, ${sqlLit(ORG)},
   ${sqlLit(personOrg(BUYER_USER))}, ${sqlLit(BUYER_USER)}, 'waived',
   NULL, NULL, NULL, NULL, NULL, NULL, ${sqlLit(WAIVER_BASIS)}, ${sqlLit(WAIVER_NOTE)});`);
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

/** Schema and cleanliness checks that need no fixtures; null when ready. */
function localPreflight(): string | null {
  try {
    for (const table of [
      "engineering_charges", "engineering_charge_events", "quotes", "quote_lines", "quote_requests",
      "tenants", "organisations", "users", "memberships", "user_sessions",
    ]) {
      if (count(`SELECT COUNT(*) AS n FROM sqlite_master
          WHERE type = 'table' AND name = ${sqlLit(table)}`) !== 1) {
        return `local D1 has no ${table} table — run the migrations first`;
      }
    }
    for (const id of ["ebatt", "kereru"]) {
      if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(id)}`) !== 1) {
        return `local D1 has no ${id} tenant — apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)`;
      }
    }
    if (kereruChargeOn()) {
      return "kereru already switches engineeringCharge on — NR6-pre's precondition does not hold";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`) !== 0
        || count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}`) !== 0
        || count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)})`) !== 0) {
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
      || String(tenant.product_name) !== DISPLAY || String(tenant.owner_org_id) !== ORG
      || String(tenant.site_settings) !== SETTINGS_ON) {
    return `${TENANT}: seeded tenant row does not match`;
  }
  if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}
      AND kind = 'business' AND status = 'active'`) !== 1) {
    return `${ORG}: business org row not read back`;
  }
  if (count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)})`) !== 2) {
    return "fixture users not read back";
  }
  if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(VENDOR_USER)}
      AND org_id = ${sqlLit(ORG)} AND role = 'admin'`) !== 1) {
    return `${VENDOR_USER}: admin membership of ${ORG} not read back`;
  }
  if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(VENDOR_SESSION)}
      AND tenant_id = ${sqlLit(TENANT)} AND acting_org_id = ${sqlLit(ORG)}`) !== 1) {
    return `${VENDOR_SESSION}: session row not read back`;
  }
  const quote = rows(`SELECT status, currency, total_minor, updated_at FROM quotes
    WHERE id = ${sqlLit(QUOTE_CREDIT)}`)[0];
  if (quote === undefined || quote.status !== "accepted" || quote.currency !== "AUD"
      || Number(quote.total_minor) !== CREDIT_TOTAL_MINOR || String(quote.updated_at) !== MAIN_AT) {
    return `quote ${QUOTE_CREDIT} not read back`;
  }
  const lines = rows(`SELECT line_no, kind, description, unit_price_minor, line_total_minor, taxable
    FROM quote_lines WHERE quote_id = ${sqlLit(QUOTE_CREDIT)} ORDER BY line_no`);
  if (lines.length !== 2 || lines[1]?.kind !== "rebate"
      || lines[1]?.description !== CREDIT_LINE_DESCRIPTION
      || Number(lines[1]?.unit_price_minor) !== -FIXTURE_AMOUNT_MINOR
      || Number(lines[1]?.line_total_minor) !== -FIXTURE_AMOUNT_MINOR
      || Number(lines[1]?.taxable) !== 0) {
    return `quote ${QUOTE_CREDIT} credit line not read back`;
  }
  const charge = rows(`SELECT status, received_amount_minor, received_currency, received_at,
      delivered_quote_id, credited_amount_minor, credited_currency
    FROM engineering_charges WHERE id = ${sqlLit(CHARGE)}`)[0];
  if (charge === undefined || charge.status !== "delivered"
      || Number(charge.received_amount_minor) !== FIXTURE_AMOUNT_MINOR
      || charge.received_currency !== "AUD" || String(charge.received_at) !== RECEIVED_AT
      || charge.delivered_quote_id !== QUOTE_CREDIT
      || Number(charge.credited_amount_minor) !== FIXTURE_AMOUNT_MINOR
      || charge.credited_currency !== "AUD") {
    return `charge ${CHARGE} not read back`;
  }
  const waived = rows(`SELECT status, waiver_basis, waiver_note FROM engineering_charges
    WHERE id = ${sqlLit(CHARGE_WAIVED)}`)[0];
  if (waived === undefined || waived.status !== "waived"
      || waived.waiver_basis !== WAIVER_BASIS || waived.waiver_note !== WAIVER_NOTE) {
    return `charge ${CHARGE_WAIVED} not read back`;
  }
  return null;
}

/** Every table this probe writes; each count must be zero after cleanup. */
function residue(): string[] {
  const users = `${sqlLit(VENDOR_USER)}, ${sqlLit(BUYER_USER)}`;
  const checks: ReadonlyArray<readonly [string, string]> = [
    ["charge events", `SELECT COUNT(*) AS n FROM engineering_charge_events WHERE charge_id IN (${sqlLit(CHARGE)}, ${sqlLit(CHARGE_WAIVED)})`],
    ["charges", `SELECT COUNT(*) AS n FROM engineering_charges WHERE vendor_org_id = ${sqlLit(ORG)}`],
    ["quote lines", `SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id IN (${sqlLit(QUOTE_CREDIT)}, ${sqlLit(QUOTE_PLAIN)})`],
    ["quotes", `SELECT COUNT(*) AS n FROM quotes WHERE seller_org_id = ${sqlLit(ORG)}`],
    ["quote requests", `SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(RFQ_MAIN)}, ${sqlLit(RFQ_PLAIN)})`],
    ["sessions", `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(VENDOR_SESSION)}`],
    ["memberships", `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${users})`],
    ["personal orgs", `SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id IN (${users})`],
    ["users", `SELECT COUNT(*) AS n FROM users WHERE id IN (${users})`],
    ["tenant", `SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT)}`],
  ];
  const left: string[] = [];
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
  cookie?: string;
}

const base = new URL(PROBE_BASE);

/** A request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-907-probe",
    "x-forwarded-for": "127.0.0.1",
    "accept-encoding": "identity",
    host,
    connection: "close",
  };
  if (opts.cookie) headers.cookie = opts.cookie;
  const method = opts.method ?? "GET";

  return new Promise((resolve, reject) => {
    const req = request({ hostname: base.hostname, port: base.port, path, method, headers }, (res) => {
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
      req.destroy(new Error(`EBATT-907 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const arrayOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(objectOf).filter((x): x is Record<string, unknown> => x !== null) : [];

/** GET the vendor statement for `period` as the fixture vendor on its own site. */
function statement(period: string): Promise<HostResponse> {
  return call(`/api/v1/vendor/statements?period=${period}`, HOST, { cookie });
}

const kindsOf = (entries: readonly Record<string, unknown>[]): string[] =>
  entries.map((entry) => String(entry.kind));
const findKind = (entries: readonly Record<string, unknown>[], kind: string): Record<string, unknown> | undefined =>
  entries.find((entry) => entry.kind === kind);
const totalsMatch = (value: unknown, expected: Array<{ currency: string; netMinor: number }>): boolean =>
  JSON.stringify(value) === JSON.stringify(expected);

/** NR6-a: the three signed entries for 2026-11 and the single AUD net total. */
async function legA(): Promise<LegVerdict> {
  const res = await statement("2026-11");
  if (res.status !== HTTP_OK) return `NR6-a: GET ${res.status}; body ${clip(res.raw)}`;
  const result = objectOf(res.json?.result);
  if (result === null) return `NR6-a: no result object; body ${clip(res.raw)}`;
  const entries = arrayOf(result.entries);
  if (entries.length !== 3) return `NR6-a: ${entries.length} entries; ${clip(entries)}`;
  if (kindsOf(entries).join(",") !== "charge_received,order,charge_credited") {
    return `NR6-a: kinds ${kindsOf(entries).join(",")}`;
  }
  const received = findKind(entries, "charge_received");
  const order = findKind(entries, "order");
  const credited = findKind(entries, "charge_credited");
  if (Number(received?.amountMinor) !== FIXTURE_AMOUNT_MINOR || received?.currency !== "AUD") {
    return `NR6-a: receipt ${clip(received)}`;
  }
  if (Number(order?.amountMinor) !== PRE_CREDIT_MINOR || order?.quoteRef !== QUOTE_CREDIT
      || order?.currency !== "AUD") {
    return `NR6-a: order ${clip(order)}`;
  }
  if (Number(credited?.amountMinor) !== -FIXTURE_AMOUNT_MINOR || credited?.currency !== "AUD") {
    return `NR6-a: credit ${clip(credited)}`;
  }
  for (const entry of entries) {
    if (entry.feeMinor !== 0) return `NR6-a: feeMinor ${clip(entry.feeMinor)} on ${clip(entry.kind)}`;
  }
  if (!totalsMatch(result.totals, [{ currency: "AUD", netMinor: PRE_CREDIT_MINOR }])) {
    return `NR6-a: totals ${clip(result.totals)}`;
  }
  return null;
}

/** NR6-b: moving the quote splits the receipt (November) from the order and credit (December). */
async function legB(): Promise<LegVerdict> {
  try {
    runSqlite(`UPDATE quotes SET updated_at = ${sqlLit(MOVED_AT)} WHERE id = ${sqlLit(QUOTE_CREDIT)}`);
    const november = await statement("2026-11");
    if (november.status !== HTTP_OK) return `NR6-b: November GET ${november.status}; ${clip(november.raw)}`;
    const nov = objectOf(november.json?.result);
    const novEntries = arrayOf(nov?.entries);
    if (novEntries.length !== 1 || novEntries[0]?.kind !== "charge_received"
        || Number(novEntries[0]?.amountMinor) !== FIXTURE_AMOUNT_MINOR) {
      return `NR6-b: November entries ${clip(novEntries)}`;
    }
    if (!totalsMatch(nov?.totals, [{ currency: "AUD", netMinor: FIXTURE_AMOUNT_MINOR }])) {
      return `NR6-b: November totals ${clip(nov?.totals)}`;
    }
    const december = await statement("2026-12");
    if (december.status !== HTTP_OK) return `NR6-b: December GET ${december.status}; ${clip(december.raw)}`;
    const dec = objectOf(december.json?.result);
    const decEntries = arrayOf(dec?.entries);
    if (decEntries.length !== 2 || kindsOf(decEntries).join(",") !== "order,charge_credited") {
      return `NR6-b: December entries ${clip(decEntries)}`;
    }
    if (Number(decEntries[0]?.amountMinor) !== PRE_CREDIT_MINOR
        || Number(decEntries[1]?.amountMinor) !== -FIXTURE_AMOUNT_MINOR) {
      return `NR6-b: December amounts ${clip(decEntries)}`;
    }
    if (!totalsMatch(dec?.totals, [{ currency: "AUD", netMinor: CREDIT_TOTAL_MINOR }])) {
      return `NR6-b: December totals ${clip(dec?.totals)}`;
    }
    return null;
  } finally {
    runSqlite(`UPDATE quotes SET updated_at = ${sqlLit(MAIN_AT)} WHERE id = ${sqlLit(QUOTE_CREDIT)}`);
  }
}

/** NR6-c: a waived charge and an uncredited order show the order only, with no waiver marker. */
async function legC(): Promise<LegVerdict> {
  const res = await statement("2027-01");
  if (res.status !== HTTP_OK) return `NR6-c: GET ${res.status}; body ${clip(res.raw)}`;
  const result = objectOf(res.json?.result);
  const entries = arrayOf(result?.entries);
  if (entries.length !== 1 || entries[0]?.kind !== "order"
      || entries[0]?.quoteRef !== QUOTE_PLAIN
      || Number(entries[0]?.amountMinor) !== PLAIN_TOTAL_MINOR) {
    return `NR6-c: entries ${clip(entries)}`;
  }
  if (!totalsMatch(result?.totals, [{ currency: "AUD", netMinor: PLAIN_TOTAL_MINOR }])) {
    return `NR6-c: totals ${clip(result?.totals)}`;
  }
  const json = JSON.stringify(entries);
  if (json.includes(WAIVER_NOTE) || json.includes("waiver_basis") || json.includes("waiverBasis")) {
    return "NR6-c: an entry carries a waiver field or its marker";
  }
  return null;
}

/** NR6-d: a NULL site setting returns the shipped `{ period, lines }`; restoring it returns entries. */
async function legD(): Promise<LegVerdict> {
  let off: HostResponse;
  try {
    runSqlite(`UPDATE tenants SET site_settings = NULL WHERE id = ${sqlLit(TENANT)}`);
    off = await statement("2026-11");
  } finally {
    runSqlite(`UPDATE tenants SET site_settings = ${sqlLit(SETTINGS_ON)} WHERE id = ${sqlLit(TENANT)}`);
  }
  if (off.status !== HTTP_OK) return `NR6-d: GET ${off.status}; body ${clip(off.raw)}`;
  const result = objectOf(off.json?.result);
  if (result === null) return `NR6-d: no result; body ${clip(off.raw)}`;
  const keys = Object.keys(result);
  if (JSON.stringify(keys) !== JSON.stringify(["period", "lines"])) {
    return `NR6-d: result keys ${JSON.stringify(keys)}`;
  }
  const lines = arrayOf(result.lines);
  const orderLine = lines.find((line) => line.quoteRef === QUOTE_CREDIT);
  if (orderLine === undefined || Number(orderLine.orderValueMinor) !== CREDIT_TOTAL_MINOR) {
    return `NR6-d: off order value ${clip(orderLine?.orderValueMinor)}`;
  }
  const on = await statement("2026-11");
  if (on.status !== HTTP_OK) return `NR6-d: restored GET ${on.status}; body ${clip(on.raw)}`;
  const onEntries = arrayOf(objectOf(on.json?.result)?.entries);
  if (onEntries.length !== 3 || kindsOf(onEntries).join(",") !== "charge_received,order,charge_credited") {
    return `NR6-d: entries did not return; ${clip(onEntries)}`;
  }
  return null;
}

// --- The probe's own `wrangler dev` instance ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

async function waitPortClosed(port: number): Promise<void> {
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && (await portOpen(port))) await sleep(READY_POLL_MS);
}

class OutputBuffer {
  private text = "";
  append(chunk: Buffer): void {
    this.text += chunk.toString("utf8").replace(/\u001b\[[0-9;]*m/g, "");
  }
  tail(): string {
    return this.text.split(/\r?\n/).slice(-TAIL_LINES).join("\n");
  }
}

async function waitReady(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    if (await portOpen(PROBE_PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function teardown(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals): void => {
    try { process.kill(-child.pid!, sig); } catch { /* group already gone */ }
  };
  signal("SIGTERM");
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) await sleep(READY_POLL_MS);
  signal("SIGKILL");
}

/** The generated dev config with `VENDOR_STATEMENTS_ENABLED` forced on (the --var fallback). */
function writeTempConfig(): string {
  const source = readFileSync(CONFIG_FILE, "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = { ...(config.vars ?? {}), VENDOR_STATEMENTS_ENABLED: "true" };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

interface Started { ok: true; child: ChildProcess }
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (!existsSync(CONFIG_FILE)) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (await portOpen(PROBE_PORT)) {
    return { ok: false, error: `port ${PROBE_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(PROBE_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) args.push("--var", "VENDOR_STATEMENTS_ENABLED:true");
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-907] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${PROBE_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  const ready = await probeFetch(`${PROBE_BASE}/`, { method: "GET" },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-907 preview liveness" }).catch((err) => {
    buf.append(Buffer.from(`\n[liveness error] ${errorText(err)}\n`));
    return null;
  });
  if (ready === null || ready.status !== HTTP_OK) {
    const tail = buf.tail();
    await teardown(child);
    await sleep(500);
    return { ok: false, error: `preview liveness answered ${String(ready?.status)}:\n${tail}` };
  }
  const certified = await call("/api/v1/vendor/statements", HOST).catch(() => null);
  if (certified?.status === HTTP_UNAUTHORIZED) return { ok: true, child };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return {
    ok: false,
    error: `the instance was not certified (expected 401, got ${String(certified?.status)}):\n${tail}`,
  };
}

async function startInstance(): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the instance: ${errorText(err)}` };
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("NR6-seed", async () => {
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
    probe.check("NR6-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
  } catch (error) {
    probe.fail("NR6-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log("[§8.A EBATT-907] seed-only: seeded, read back and cleaned up 2 users / 1 tenant");
}

async function runProbe(): Promise<void> {
  const problem = localPreflight();
  if (problem !== null) {
    probe.fail("NR6-pre", problem);
    return;
  }
  if (!existsSync(CONFIG_FILE)) {
    probe.fail("NR6-pre", "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first");
    return;
  }
  try {
    cleanup();
    seed();
    await probe.leg("NR6-pre", async () => readBack());

    const started = await startInstance();
    if (!started.ok) {
      for (const id of ["NR6-a", "NR6-b", "NR6-c", "NR6-d"]) probe.fail(id, started.error);
    } else {
      try {
        await probe.leg("NR6-a", legA);
        await probe.leg("NR6-b", legB);
        await probe.leg("NR6-c", legC);
        await probe.leg("NR6-d", legD);
        if (BROWSER) await runBrowserLegs(probe, PROBE_BASE, { adminSession: VENDOR_SESSION });
      } finally {
        await teardown(started.child);
        await waitPortClosed(PROBE_PORT);
      }
    }
  } catch (error) {
    probe.fail("NR6-setup", errorText(error));
  } finally {
    try {
      cleanup();
      await sleep(SETTLE_MS);
      cleanup();
      const left = residue();
      probe.check("NR6-cleanup", left.length === 0, left.length === 0 ? "" : `leftover ${left.join(", ")}`);
    } catch (error) {
      probe.fail("NR6-cleanup", `cleanup failed: ${errorText(error)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-907] statement entries against ${PROBE_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("NR6-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
