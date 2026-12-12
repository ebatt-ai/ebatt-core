/**
 * EBATT-680 §8.A Runtime Acceptance (Sprints 1, 3, 4, 5 and 6) — the publisher console
 * page, its SSR render, the list request it issues, the server-rendered seeding
 * headline, a code's version history, the viewer-403 / admin-200 withdraw, a
 * CSV range preview plus a one-row confirm, the edit form's row round trip, and
 * the ranking-preview request.
 * Browser-free; runs against a real opennext/workerd preview (`npm run preview`,
 * BASE_URL defaults to http://localhost:8788) whose local D1 is migrated through
 * the latest migration:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-console-ui
 *   (equivalently: bash .github/ra-legs/2430-dsc-c1-console-ui.sh)
 *
 * Fixtures are delete-then-insert through scripts/lib/local-d1-sqlite.ts
 * `runSqlite` (removed in `finally`). Every request names its Host:
 *   PB680   user  home/session kereru, Host kereru.example, org_kereru admin
 *   PBV680  user  home/session kereru, Host kereru.example, org_kereru viewer
 *
 * `org_ra680_second` (active, business) is seeded with its C1 grant so RA680-S
 * belongs to a different publisher. Fixture rows are cloned from the 48 V row
 * `/recommend` names as cheapest, else its first served option (after OD-37,
 * EBATT-703, a 48 V recommend can have no priced pick), so they pass body B's
 * prefilter by construction; they carry the current vintage, so they stay priced
 * before and after the OD-37 flip. PBV680 is the viewer half of the withdraw leg.
 *
 * Legs (each prints `PASS  RA-680x` / `FAIL  RA-680x`; exit 1 on any FAIL or
 * any 5xx). Run order is a–i; f, g, h and i run last (f and g mutate fixtures; h
 * and i are read-only):
 *   RA-680a  GET /publisher/standard-systems with no cookie → 3xx whose Location
 *            resolves to /auth/login?returnTo=%2Fpublisher%2Fstandard-systems, or
 *            200 carrying the __next-page-redirect meta pointing there (RA-669t
 *            precedent: opennext may stream the meta form; a literal 3xx is not
 *            pinned).
 *   RA-680b  PB680 GET the page → 200; SSR HTML carries
 *            data-testid="publisher-console-page" and "Standard systems", and no
 *            __next-page-redirect meta. This is not a 500 (the drawings-500 class).
 *   RA-680c  PB680 GET PUBLISHER_API + listQueryString({status:"live"}) (both
 *            imported from src/lib/dc-systems/publisher-console-client.ts) → 200;
 *            every row is org_kereru; codes include RA680-A, RA680-H and
 *            RA680-P; RA680-S is absent and RA680-H v1 (superseded) is not listed.
 *   RA-680d  PB680 page HTML carries data-testid="publisher-seeding-copy" and the
 *            seeding headline, which this probe computes independently from
 *            schema/config.json $defs.seeding and today's UTC day (never from the
 *            server-only module).
 *   RA-680e  PB680 GET the history query for RA680-H → exactly v2 published then
 *            v1 superseded, both org_kereru.
 *   RA-680f  the screen's own withdrawRequestInit("RA680-A"): PBV680 (viewer) → 403
 *            with SQL still published; PB680 (admin) → 200 withdrawn:1 with SQL
 *            withdrawn; the live list no longer lists RA680-A but still lists
 *            RA680-H.
 *   RA-680g  the screen's uploadRequest: a one-row CSV (RA680-N) as a range
 *            preview → 200, counts.new=1, counts.withdrawn equal to the
 *            org_kereru live-row count read from SQL just before (amendment
 *            A2), no RA680-N in SQL afterwards. Then the same row through the
 *            rows-scope JSON branch preview + confirm by hash → 200 written, SQL
 *            holds RA680-N published and withdrew nothing.
 *   RA-680h  the edit form's mapping: the unmodified rowToFormValues prefill of
 *            RA680-H v2 sent through formValuesToRow previews `unchanged: 1`, and
 *            a battery_capacity_amp_hours +10 edit previews `changed: 1` with
 *            fields exactly ["battery_capacity_amp_hours"]; both previews write
 *            nothing (SQL Ah/row_version/status identical before and after).
 *   RA-680i  the screen's ranking request (rankingPreviewRequest): PB680 and
 *            PBV680 both get 200; `recommendation` and `requirement` are
 *            identical to POST /api/v1/dc-systems/recommend for the same body;
 *            `ownRowIds` contains every published org_kereru RA680 row (the
 *            ids read from SQL) and none of RA680-S or the withdrawn /
 *            pending / superseded rows; `ownPicks` carries two booleans.
 *
 * What it does not prove: production D1, the 1000-row truncation, the CSV
 * CONFIRM (the route branch is shared with the proven rows confirm,
 * upload/route.ts:120-129), the 20/hour confirm limiter, the edit CONFIRM (the
 * rows-scope confirm branch is proven by leg g), the ranking panel's rendering
 * (jsdom tests T6.x prove it; the probe proves the request it sends), click
 * behaviour in a real browser (the non-gating e2e spec proves the click), or
 * the operator approval flow.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { currentVintage } from "./lib/dc-fresh-fixture";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  PUBLISHER_API,
  PUBLISHER_CONSOLE_PATH,
  listQueryString,
  rankingPreviewRequest,
  uploadRequest,
  withdrawRequestInit,
} from "../src/lib/dc-systems/publisher-console-client";
import { formValuesToRow, rowToFormValues } from "../src/lib/dc-systems/publisher-row-form";
import type { DcSystemRow } from "../src/lib/dc-systems/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const PAGE_PATH = PUBLISHER_CONSOLE_PATH;
const LOGIN_TARGET = `/auth/login?returnTo=${encodeURIComponent(PUBLISHER_CONSOLE_PATH)}`;
const PAGE_MARKER = 'data-testid="publisher-console-page"';
const NEXT_REDIRECT_META = /<meta[^>]*id="__next-page-redirect"[^>]*content="[^"]*?url=([^"]*)"/i;

const KERERU_ORG_ID = "org_kereru";
const SECOND_ORG_ID = "org_ra680_second";

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-680-probe",
  "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

interface SeedingConfig {
  endsOn: string;
  maxActivePublishers: number;
  inWindowStarterGrant: number;
}

/** Read `$defs.seeding` from schema/config.json with readFileSync, never an
 *  import: `seeding-window.ts` is server-only and RA-680d needs an independent
 *  oracle (spec §8.A). Mirrors verify-dsc-c1-console.ts:108-135. */
function readSeedingConfig(): SeedingConfig {
  const path = join(process.cwd(), "schema/config.json");
  const config = JSON.parse(readFileSync(path, "utf8")) as {
    $defs?: { seeding?: { properties?: Record<string, { default?: unknown }> } };
  };
  const properties = config.$defs?.seeding?.properties;
  if (!properties) throw new Error(`EBATT-680: ${path} has no $defs.seeding.properties`);
  const value = (key: keyof SeedingConfig): unknown => {
    const entry = properties[key];
    if (!entry || entry.default === undefined) {
      throw new Error(`EBATT-680: ${path} $defs.seeding.properties.${key}.default is missing`);
    }
    return entry.default;
  };
  return {
    endsOn: String(value("endsOn")),
    maxActivePublishers: Number(value("maxActivePublishers")),
    inWindowStarterGrant: Number(value("inWindowStarterGrant")),
  };
}

const SEEDING = readSeedingConfig();
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** `"2027-03-31"` → `"31 March 2027"`, matching formatSeedingEndsOn without importing it. */
function formatEndsOn(endsOn: string): string {
  const [year, month, day] = endsOn.split("-");
  const monthName = MONTH_NAMES[Number(month) - 1];
  if (!monthName) throw new Error(`EBATT-680: seeding.endsOn has an invalid month: ${endsOn}`);
  return `${Number(day)} ${monthName} ${year}`;
}

/** The headline buildSeedingCopy renders for `now`, derived from config only. */
function expectedSeedingHeadline(now: Date = new Date()): string {
  const endsOn = formatEndsOn(SEEDING.endsOn);
  return now.toISOString().slice(0, 10) <= SEEDING.endsOn
    ? `Free during launch, until ${endsOn} at the latest.`
    : `The launch window ended on ${endsOn}.`;
}

/** 48 V body of scripts/verify-dsc-c1-owned-rows.ts (spec §8.A), copied so the
 *  fixture template is the row `/recommend` names cheapest. */
const RECOMMEND_BODY = JSON.stringify({
  calculation: {
    nominalBatteryVoltage: 48,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: -5,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    loads: [{ isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
  },
  landedCostCurrency: "USD",
});

/**
 * One-row CSV range fixture. The header and row are copied from
 * `scripts/verify-dsc-c1-upsert.ts` (the RA-671a fixture); both copies must
 * change together if `PUBLISHER_ROW_FIELDS` changes.
 */
const CSV_HEADER =
  "system_code,battery_voltage,charger_amps,battery_capacity_amp_hours," +
  "charger_enclosure_height_mm,charger_enclosure_width_mm,charger_enclosure_depth_mm," +
  "charger_enclosure_description,battery_enclosure_height_mm,battery_enclosure_width_mm," +
  "battery_enclosure_depth_mm,battery_enclosure_description,charger_input_supply," +
  "charger_input_mcb_poles_count,charger_input_mcb_poles_rating,vendor_description," +
  "country_of_origin,origin_lat_lng,total_price,currency_type,market_countries," +
  "capacity_rate_hours,end_cell_voltage,capacity_ref_temp_c";

const CSV_N = `${CSV_HEADER}
RA680-N,48,100,200,2100,800,800,Floor-standing,2100,1200,800,Battery cabinet,3,3,32,Kereru Power,New Zealand,"1.342051, 103.942513",1000,AUD,NZ;AU,8,1.80,25
`;

/** The same row as strings, keyed by the CSV header names (rows-scope confirm). */
const RA680_N_ROW: Record<string, string> = {
  system_code: "RA680-N",
  battery_voltage: "48",
  charger_amps: "100",
  battery_capacity_amp_hours: "200",
  charger_enclosure_height_mm: "2100",
  charger_enclosure_width_mm: "800",
  charger_enclosure_depth_mm: "800",
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: "2100",
  battery_enclosure_width_mm: "1200",
  battery_enclosure_depth_mm: "800",
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: "3",
  charger_input_mcb_poles_count: "3",
  charger_input_mcb_poles_rating: "32",
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: "1000",
  currency_type: "AUD",
  market_countries: "NZ;AU",
  capacity_rate_hours: "8",
  end_cell_voltage: "1.80",
  capacity_ref_temp_c: "25",
};

interface Fixture {
  id: string;
  email: string;
  role: "user" | "admin" | "super_admin";
  homeTenantId: string;
  sessionTenantId: string;
  sessionId: string;
  host: string;
  name: string;
}

const PB680: Fixture = {
  id: "680e0000-0000-4000-8000-000000000001",
  email: "ra680-publisher@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "680e0000-0000-4000-8000-000000000001e2e680pbcookie",
  host: KERERU_HOST,
  name: "RA-680 Kereru publisher (org admin)",
};
const PBV680: Fixture = {
  id: "680e0000-0000-4000-8000-000000000002",
  email: "ra680-viewer@e2e.invalid",
  role: "user",
  homeTenantId: "kereru",
  sessionTenantId: "kereru",
  sessionId: "680e0000-0000-4000-8000-000000000002e2e680pvcookie",
  host: KERERU_HOST,
  name: "RA-680 Kereru viewer",
};

const USERS = [PB680, PBV680];

const MEMBERSHIPS: ReadonlyArray<{ fixture: Fixture; org: string; role: string }> = [
  { fixture: PB680, org: KERERU_ORG_ID, role: "admin" },
  { fixture: PBV680, org: KERERU_ORG_ID, role: "viewer" },
];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

function cleanupSql(): string {
  const sessionIds = USERS.map((f) => f.sessionId);
  return [
    "DELETE FROM dc_systems WHERE system_code LIKE 'RA680-%';",
    `DELETE FROM memberships WHERE org_id = ${lit(SECOND_ORG_ID)} OR user_id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM user_sessions WHERE id IN (${sessionIds.map(lit).join(", ")});`,
    `DELETE FROM users WHERE id IN (${USERS.map((f) => lit(f.id)).join(", ")});`,
    `DELETE FROM capability_grants WHERE org_id = ${lit(SECOND_ORG_ID)};`,
    `DELETE FROM organisations WHERE id = ${lit(SECOND_ORG_ID)};`,
  ].join("\n");
}

function cleanup(): void {
  runSqlite(cleanupSql());
}

function seed(): void {
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '680', 'active', ${lit(f.homeTenantId)}, ${lit(f.role)});`).join("\n");
  const sessions = USERS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, ${lit(f.sessionTenantId)},
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL);`).join("\n");
  const memberships = MEMBERSHIPS.map((m) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES
  (${lit(m.fixture.id)}, ${lit(m.org)}, ${lit(m.role)}, 'operator');`).join("\n");

  runSqlite(cleanupSql());
  runSqlite(`INSERT OR IGNORE INTO organisations (id, slug, kind, name) VALUES
  (${lit(SECOND_ORG_ID)}, 'ra680-second', 'business', 'RA680 Second Publisher');
INSERT OR REPLACE INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${lit(SECOND_ORG_ID)}, 'C1', 'active', 'probe:EBATT-680');
${users}
${sessions}
${memberships}`);
}

const tableColumns = (table: string): string[] =>
  runSqlite(`PRAGMA table_info(${table})`).map((r) => String(r.name));

/** Clone the template row once, overriding the named columns. */
function cloneRow(templateId: number, overrides: Record<string, string>): void {
  const cols = tableColumns("dc_systems").filter((column) => column !== "id");
  const columnList = cols.map((column) => `"${column}"`).join(", ");
  const selectList = cols.map((column) => overrides[column] ?? `"${column}"`).join(", ");
  runSqlite(
    `INSERT INTO dc_systems (${columnList}) ` +
      `SELECT ${selectList} FROM dc_systems WHERE id = ${templateId}`,
  );
}

interface RowFixture {
  code: string;
  org: string;
  version: number;
  status: string;
}

const ROW_FIXTURES: readonly RowFixture[] = [
  { code: "RA680-A", org: KERERU_ORG_ID, version: 1, status: "published" },
  { code: "RA680-H", org: KERERU_ORG_ID, version: 1, status: "superseded" },
  { code: "RA680-H", org: KERERU_ORG_ID, version: 2, status: "published" },
  { code: "RA680-P", org: KERERU_ORG_ID, version: 1, status: "pending_review" },
  { code: "RA680-S", org: SECOND_ORG_ID, version: 1, status: "published" },
];

/** Clone the template row once per fixture, overriding the ownership columns.
 *  A3: only regex-safe values go through lit(); names and dates are fixed
 *  literals and every other column is copied by INSERT … SELECT. */
function insertFixtureRows(templateId: number): void {
  for (const row of ROW_FIXTURES) {
    cloneRow(templateId, {
      publisher_org_id: lit(row.org),
      system_code: lit(row.code),
      version: String(row.version),
      status: lit(row.status),
      published_at: row.status === "pending_review" ? "NULL" : '"created_at"',
      superseded_by: "NULL",
      // EBATT-703: every fixture clone carries the current vintage, so it stays
      // priced under both the conditional OD-15 and unconditional OD-37 rules.
      data_vintage: lit(currentVintage()),
      // EBATT-725 A1: Sprint 6 requires a basis on a changed row, and leg RA-680h
      // re-uploads RA680-H v2 from its stored values.
      capacity_rate_hours: "8",
      end_cell_voltage: "1.8",
      capacity_ref_temp_c: "25",
    });
  }

  const hV2 = runSqlite(
    "SELECT id FROM dc_systems WHERE system_code = 'RA680-H' AND version = 2",
  )[0];
  const hV2Id = Number(hV2?.id ?? -1);
  if (!Number.isFinite(hV2Id) || hV2Id < 0) {
    throw new Error("RA680-H v2 was not inserted — probe fixtures are broken");
  }
  runSqlite(
    `UPDATE dc_systems SET superseded_by = ${hV2Id} WHERE system_code = 'RA680-H' AND version = 1;`,
  );
}

interface HostResponse {
  status: number;
  location: string | null;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  method?: string;
  body?: string;
  contentType?: string;
  cookie?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: legs report raw
  }
}

/** A request with an explicit Host header (node:http; fetch cannot set Host),
 *  and no automatic redirect following, so RA-680a can read a 3xx. */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const method = opts.method ?? "GET";
  const payload = opts.body;
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host,
    connection: "close",
    "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;

  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const location = res.headers.location ?? null;
        resolve({
          status: res.statusCode ?? HTTP_UNKNOWN,
          location: Array.isArray(location) ? location[0] ?? null : location,
          json: parseJson(raw),
          raw,
        });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-680 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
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

const asObject = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const resultBody = (r: HostResponse): Record<string, unknown> => asObject(r.json?.result) ?? {};

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

function listRows(res: HostResponse): Record<string, unknown>[] {
  const rows = resultBody(res).rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(asObject).filter((row): row is Record<string, unknown> => row !== null);
}

/** Where a redirect target points, compared by pathname+search so a literal 3xx is never pinned. */
function resolvesTo(location: string | null, target: string): boolean {
  if (!location) return false;
  const url = new URL(location, BASE_URL);
  return url.pathname + url.search === target;
}

/** The meta-refresh redirect form opennext may stream instead of a 3xx. */
function metaRedirectOf(raw: string): string | null {
  const meta = NEXT_REDIRECT_META.exec(raw);
  return meta ? meta[1].replace(/&amp;/g, "&") : null;
}

/** Abort with a named failure rather than letting every leg misreport when the
 *  preview is not migrated or not answering. */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations (\`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql\`)`,
    );
  }
  const columns = tableColumns("dc_systems");
  for (const required of ["publisher_org_id", "system_code", "status", "published_at", "superseded_by", "row_version"]) {
    if (!columns.includes(required)) {
      throw new Error(
        `dc_systems has no ${required} column — apply migrations through 0092 to local D1 first`,
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${PUBLISHER_API}`, { method: "GET" }, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-680 preview reachability (hostless)",
  });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${PUBLISHER_API} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

/** The fixture template is the cheapest pick, else the first served option: after
 *  OD-37 (EBATT-703) a 48 V recommend has no priced row, and `options[0]` is still
 *  a feasible 48 V custodian row. Aborts with a named FAIL when local D1 has no
 *  48 V candidate. */
async function prepareFixtures(): Promise<number> {
  const rec = await call("/api/v1/dc-systems/recommend", KERERU_HOST, {
    method: "POST",
    contentType: "application/json",
    cookie: PB680.sessionId,
    body: RECOMMEND_BODY,
  });
  const recResult = resultBody(rec);
  const recommendation = asObject(recResult.recommendation);
  const options = Array.isArray(recommendation?.options) ? recommendation.options : [];
  const templateEntry = asObject(recommendation?.cheapest) ?? asObject(options[0]);
  const template = asObject(templateEntry?.system);
  const templateId = Number(template?.id ?? -1);
  if (rec.status !== 200 || !Number.isFinite(templateId) || templateId < 0) {
    throw new Error(
      `RA-680c fixture template: PB680 /recommend on Host ${KERERU_HOST} — ${summary(rec)} ` +
        "— no cheapest pick and no served option; local D1 has no 48 V candidate — " +
        "migrate and seed local D1 through 0064/0090",
    );
  }
  insertFixtureRows(templateId);
  return templateId;
}

/** RA-680a — an anonymous page visit redirects to login (3xx or the meta form). */
async function legA(): Promise<void> {
  const res = await call(PAGE_PATH, KERERU_HOST);
  const meta = metaRedirectOf(res.raw);
  const viaLocation =
    res.status >= 300 && res.status < 400 && resolvesTo(res.location, LOGIN_TARGET);
  const viaMeta = res.status === 200 && resolvesTo(meta, LOGIN_TARGET);
  const form = viaLocation
    ? `${res.status} Location ${String(res.location)}`
    : viaMeta
      ? `200 meta ${String(meta)}`
      : `status ${res.status}, Location ${String(res.location)}, meta ${String(meta)}`;
  check("RA-680a", viaLocation || viaMeta, `GET ${PAGE_PATH} without a cookie: ${form}`);
}

/** RA-680b — the page renders its section for a Kereru admin (SSR HTML). */
async function legB(): Promise<void> {
  const res = await call(PAGE_PATH, KERERU_HOST, { cookie: PB680.sessionId });
  const marker = res.raw.includes(PAGE_MARKER);
  const heading = res.raw.includes("Standard systems");
  const redirected = metaRedirectOf(res.raw) !== null;
  check(
    "RA-680b",
    res.status === 200 && marker && heading && !redirected,
    `PB680 GET ${PAGE_PATH} → ${res.status}; ${PAGE_MARKER} ${marker ? "found" : "missing"}; ` +
      `"Standard systems" ${heading ? "found" : "missing"}; ` +
      `__next-page-redirect meta ${redirected ? "present" : "absent"}` +
      (res.status === 200 && marker && heading && !redirected ? "" : `; body ${clip(res.raw)}`),
  );
}

/** RA-680c — the screen's first request lists only the caller's own live rows. */
async function legC(): Promise<void> {
  const path = `${PUBLISHER_API}${listQueryString({ status: "live" })}`;
  const res = await call(path, KERERU_HOST, { cookie: PB680.sessionId });
  const rows = listRows(res);
  const codes = rows.map((row) => String(row.system_code));
  const allKereru =
    rows.length > 0 && rows.every((row) => row.publisher_org_id === KERERU_ORG_ID);
  const hasCodes = ["RA680-A", "RA680-H", "RA680-P"].every((code) => codes.includes(code));
  const noSecondOrg = !codes.includes("RA680-S");
  const noSupersededV1 = rows.every(
    (row) => !(row.system_code === "RA680-H" && Number(row.version) === 1),
  );
  check(
    "RA-680c",
    res.status === 200 &&
      res.json?.success === true &&
      allKereru &&
      hasCodes &&
      noSecondOrg &&
      noSupersededV1,
    `PB680 GET ${path} on Host ${KERERU_HOST}: ${summary(res)}; codes=${clip(codes)}; ` +
      `all org_kereru=${allKereru}; no RA680-S=${noSecondOrg}; ` +
      `no H v1=${noSupersededV1}`,
  );
}

/** RA-680d — the server-rendered OD-14 seeding headline matches the config oracle. */
async function legD(): Promise<void> {
  const res = await call(PAGE_PATH, KERERU_HOST, { cookie: PB680.sessionId });
  const expected = expectedSeedingHeadline();
  const marker = res.raw.includes('data-testid="publisher-seeding-copy"');
  const headline = res.raw.includes(expected);
  const ok = res.status === 200 && marker && headline;
  check(
    "RA-680d",
    ok,
    `PB680 GET ${PAGE_PATH} → ${res.status}; seeding marker ${marker ? "found" : "missing"}; ` +
      `expected headline ${JSON.stringify(expected)} ${headline ? "found" : "missing"}` +
      (ok ? "" : `; body ${clip(res.raw)}`),
  );
}

/** RA-680e — the history query returns exactly v2 published then v1 superseded. */
async function legE(): Promise<void> {
  const path = `${PUBLISHER_API}${listQueryString({ status: "all", systemCode: "RA680-H" })}`;
  const res = await call(path, KERERU_HOST, { cookie: PB680.sessionId });
  const rows = listRows(res);
  const ordered =
    rows.length === 2 &&
    Number(rows[0].version) === 2 &&
    rows[0].status === "published" &&
    Number(rows[1].version) === 1 &&
    rows[1].status === "superseded";
  const ownOrg = rows.every((row) => row.publisher_org_id === KERERU_ORG_ID);
  check(
    "RA-680e",
    res.status === 200 && res.json?.success === true && ordered && ownOrg,
    `PB680 GET ${path}: ${summary(res)}; versions=${clip(
      rows.map((row) => `${String(row.version)}/${String(row.status)}`),
    )}; all org_kereru=${ownOrg}`,
  );
}

/** Every status of one code in SQL order (fixed-literal SQL; `lit` for the code). */
function codeStatuses(systemCode: string): string[] {
  return runSqlite(
    `SELECT status FROM dc_systems WHERE system_code = ${lit(systemCode)} ORDER BY version`,
  ).map((row) => String(row.status));
}

/** RA-680f — the screen's withdraw init: viewer 403, admin 200, list updated. */
async function legF(): Promise<void> {
  const init = withdrawRequestInit("RA680-A");
  const path = `${PUBLISHER_API}/withdraw`;
  const body = String(init.body);
  const contentType = String((init.headers as Record<string, string>)["content-type"]);

  const viewer = await call(path, KERERU_HOST, {
    method: init.method,
    body,
    contentType,
    cookie: PBV680.sessionId,
  });
  const afterViewer = codeStatuses("RA680-A");
  const viewerOk =
    viewer.status === 403 && afterViewer.length === 1 && afterViewer[0] === "published";

  const admin = await call(path, KERERU_HOST, {
    method: init.method,
    body,
    contentType,
    cookie: PB680.sessionId,
  });
  const result = resultBody(admin);
  const afterAdmin = codeStatuses("RA680-A");
  const adminOk =
    admin.status === 200 &&
    Number(result.withdrawn) === 1 &&
    result.systemCode === "RA680-A" &&
    afterAdmin.length === 1 &&
    afterAdmin[0] === "withdrawn";

  const live = await call(`${PUBLISHER_API}${listQueryString({ status: "live" })}`, KERERU_HOST, {
    cookie: PB680.sessionId,
  });
  const codes = listRows(live).map((row) => String(row.system_code));
  const listOk = live.status === 200 && !codes.includes("RA680-A") && codes.includes("RA680-H");

  check(
    "RA-680f",
    viewerOk && adminOk && listOk,
    `PBV680 POST ${path} → ${viewer.status} (SQL ${clip(afterViewer)}); ` +
      `PB680 POST ${path} → ${admin.status} withdrawn=${clip(result.withdrawn)} ` +
      `code=${clip(result.systemCode)} (SQL ${clip(afterAdmin)}); ` +
      `live list ${live.status} codes=${clip(codes)}`,
  );
}

/** Live org_kereru rows (A2: one entry per row, fixed-literal SQL — no binds). */
function liveKereruRows(): number {
  const rows = runSqlite(
    "SELECT COUNT(*) AS n FROM dc_systems WHERE publisher_org_id = 'org_kereru' " +
      "AND status IN ('pending_review','published') AND system_code IS NOT NULL",
  );
  return Number(rows[0]?.n ?? -1);
}

function countCode(systemCode: string): number {
  const rows = runSqlite(
    `SELECT COUNT(*) AS n FROM dc_systems WHERE system_code = ${lit(systemCode)}`,
  );
  return Number(rows[0]?.n ?? -1);
}

/** RA-680g — CSV range preview (writes nothing) then a rows-scope confirm. */
async function legG(): Promise<void> {
  const liveRows = liveKereruRows();
  const nBefore = countCode("RA680-N");
  const csv = uploadRequest({ kind: "csv", text: CSV_N, dataVintage: "2026" }, "preview");
  const csvRes = await call(csv.path, KERERU_HOST, {
    method: csv.init.method,
    body: String(csv.init.body),
    contentType: String((csv.init.headers as Record<string, string>)["content-type"]),
    cookie: PB680.sessionId,
  });
  const csvResult = resultBody(csvRes);
  const csvCounts = asObject(csvResult.counts) ?? {};
  const csvDiff = asObject(csvResult.diff) ?? {};
  const withdrawnCodes = (Array.isArray(csvDiff.withdrawn) ? csvDiff.withdrawn : [])
    .map(asObject)
    .filter((entry): entry is Record<string, unknown> => entry !== null)
    .map((entry) => String(entry.systemCode));
  const hash = csvResult.previewHash;
  const hashOk = typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash);
  const csvOk =
    csvRes.status === 200 &&
    csvResult.mode === "preview" &&
    csvResult.written === false &&
    hashOk &&
    Number(csvCounts.new) === 1 &&
    Number(csvCounts.withdrawn) === liveRows &&
    withdrawnCodes.includes("RA680-H") &&
    withdrawnCodes.includes("RA680-P") &&
    !withdrawnCodes.includes("RA680-S") &&
    csvResult.firstPublication === false;
  const nAfterCsv = countCode("RA680-N");
  const liveAfterCsv = liveKereruRows();
  const previewWroteNothing = nBefore === 0 && nAfterCsv === 0 && liveAfterCsv === liveRows;

  const rowSrc = { kind: "row" as const, dataVintage: "2026", row: RA680_N_ROW };
  const rowPreview = uploadRequest(rowSrc, "preview");
  const rowPrevRes = await call(rowPreview.path, KERERU_HOST, {
    method: rowPreview.init.method,
    body: String(rowPreview.init.body),
    contentType: String((rowPreview.init.headers as Record<string, string>)["content-type"]),
    cookie: PB680.sessionId,
  });
  const rowPrevResult = resultBody(rowPrevRes);
  const rowCounts = asObject(rowPrevResult.counts) ?? {};
  const rowHash = rowPrevResult.previewHash;
  const rowPreviewOk =
    rowPrevRes.status === 200 &&
    Number(rowCounts.new) === 1 &&
    Number(rowCounts.withdrawn) === 0 &&
    typeof rowHash === "string";

  const rowConfirm = uploadRequest(rowSrc, "confirm", String(rowHash));
  const confirmRes = await call(rowConfirm.path, KERERU_HOST, {
    method: rowConfirm.init.method,
    body: String(rowConfirm.init.body),
    contentType: String((rowConfirm.init.headers as Record<string, string>)["content-type"]),
    cookie: PB680.sessionId,
  });
  const confirmResult = resultBody(confirmRes);
  const confirmOk = confirmRes.status === 200 && confirmResult.written === true;

  const nStatuses = codeStatuses("RA680-N");
  const hStatuses = codeStatuses("RA680-H");
  const pStatuses = codeStatuses("RA680-P");
  const sqlOk =
    nStatuses.length === 1 &&
    nStatuses[0] === "published" &&
    hStatuses.join(",") === "superseded,published" &&
    pStatuses.join(",") === "pending_review";

  check(
    "RA-680g",
    csvOk && previewWroteNothing && rowPreviewOk && confirmOk && sqlOk,
    `liveRows=${liveRows}; CSV preview ${csvRes.status} new=${clip(csvCounts.new)} ` +
      `withdrawn=${clip(csvCounts.withdrawn)} firstPublication=${clip(csvResult.firstPublication)} ` +
      `hash=${hashOk ? "64hex" : clip(hash)} withdrawnCodes=${clip(withdrawnCodes)} ` +
      `noRA680-N=${nBefore === 0 && nAfterCsv === 0} liveUnchanged=${liveAfterCsv === liveRows}; ` +
      `row preview ${rowPrevRes.status} new=${clip(rowCounts.new)} ` +
      `withdrawn=${clip(rowCounts.withdrawn)}; row confirm ${confirmRes.status} ` +
      `written=${clip(confirmResult.written)}; SQL N=${clip(nStatuses)} H=${clip(hStatuses)} ` +
      `P=${clip(pStatuses)}`,
  );
}

/** Preview one rows-scope source; the leg never confirms (it would write a version). */
async function previewRowSource(source: {
  kind: "row";
  dataVintage: string;
  row: Record<string, string>;
}): Promise<{ res: HostResponse; result: Record<string, unknown> }> {
  const init = uploadRequest(source, "preview");
  const res = await call(init.path, KERERU_HOST, {
    method: init.init.method,
    body: String(init.init.body),
    contentType: String((init.init.headers as Record<string, string>)["content-type"]),
    cookie: PB680.sessionId,
  });
  return { res, result: resultBody(res) };
}

/** Every changed-entry fields array from a preview result. */
function changedFieldsOf(result: Record<string, unknown>): unknown[] {
  const diff = asObject(result.diff) ?? {};
  const entries = (Array.isArray(diff.changed) ? diff.changed : [])
    .map(asObject)
    .filter((entry): entry is Record<string, unknown> => entry !== null);
  return entries.map((entry) => entry.fields);
}

/**
 * RA-680h — the edit form's mapping on a live row, preview only. The unmodified
 * prefill must preview unchanged (a lossy mapping shows up as a spurious
 * `changed` naming the field), and Ah +10 must preview exactly that field. Both
 * previews must leave SQL untouched. No confirm: the route's 20/hour limiter is
 * shared and a confirm would write a new version.
 */
async function legH(): Promise<void> {
  const listPath = `${PUBLISHER_API}${listQueryString({ status: "live", systemCode: "RA680-H" })}`;
  const list = await call(listPath, KERERU_HOST, { cookie: PB680.sessionId });
  const row = listRows(list).find((entry) => Number(entry.version) === 2);
  const snapshotSql =
    "SELECT battery_capacity_amp_hours, row_version, status FROM dc_systems " +
    `WHERE system_code = ${lit("RA680-H")} ORDER BY version`;
  const snapshot = (): string[] =>
    runSqlite(snapshotSql).map(
      (entry) =>
        `${String(entry.battery_capacity_amp_hours)}/${String(entry.row_version)}/${String(entry.status)}`,
    );
  const before = snapshot();
  if (row === undefined) {
    check("RA-680h", false, `PB680 GET ${listPath} → ${list.status}; no RA680-H v2 row`);
    return;
  }

  const values = rowToFormValues(row as unknown as DcSystemRow);
  const vintage = String(row.data_vintage);
  const unchanged = await previewRowSource({
    kind: "row",
    dataVintage: vintage,
    row: formValuesToRow(values),
  });
  const unchangedCounts = asObject(unchanged.result.counts) ?? {};
  const unchangedOk =
    unchanged.res.status === 200 &&
    unchanged.result.mode === "preview" &&
    unchanged.result.written === false &&
    Number(unchangedCounts.new) === 0 &&
    Number(unchangedCounts.changed) === 0 &&
    Number(unchangedCounts.unchanged) === 1 &&
    Number(unchangedCounts.withdrawn) === 0;

  const changedValues = {
    ...values,
    battery_capacity_amp_hours: String(Number(values.battery_capacity_amp_hours) + 10),
  };
  const changed = await previewRowSource({
    kind: "row",
    dataVintage: vintage,
    row: formValuesToRow(changedValues),
  });
  const changedCounts = asObject(changed.result.counts) ?? {};
  const changedFields = changedFieldsOf(changed.result);
  const changedOk =
    changed.res.status === 200 &&
    Number(changedCounts.changed) === 1 &&
    Number(changedCounts.withdrawn) === 0 &&
    JSON.stringify(changedFields[0]) === JSON.stringify(["battery_capacity_amp_hours"]);

  const after = snapshot();
  const nothingWritten = JSON.stringify(before) === JSON.stringify(after);

  check(
    "RA-680h",
    unchangedOk && changedOk && nothingWritten,
    `RA680-H v2 unchanged preview ${unchanged.res.status} ` +
      `new=${clip(unchangedCounts.new)} changed=${clip(unchangedCounts.changed)} ` +
      `unchanged=${clip(unchangedCounts.unchanged)} withdrawn=${clip(unchangedCounts.withdrawn)}` +
      (unchanged.res.status === 200 ? "" : ` body=${clip(unchanged.res.raw)}`) +
      `; Ah+10 preview ${changed.res.status} changed=${clip(changedCounts.changed)} ` +
      `withdrawn=${clip(changedCounts.withdrawn)} fields=${clip(changedFields)}` +
      (changed.res.status === 200 ? "" : ` body=${clip(changed.res.raw)}`) +
      `; SQL ${clip(before)} → ${clip(after)}`,
  );
}


/** RA680 rows from one fixed-literal SQL query (A3: no interpolation). */
interface Ra680Row {
  id: number;
  systemCode: string;
  version: number;
  publisherOrgId: string;
  status: string;
  batteryVoltage: number;
  chargerAmps: number;
  capacityAh: number;
}

function ra680Rows(): Ra680Row[] {
  return runSqlite(
    "SELECT id, system_code, version, publisher_org_id, status, battery_voltage, " +
      "charger_amps, battery_capacity_amp_hours FROM dc_systems " +
      "WHERE system_code LIKE 'RA680-%'",
  ).map((row) => ({
    id: Number(row.id),
    systemCode: String(row.system_code),
    version: Number(row.version),
    publisherOrgId: String(row.publisher_org_id),
    status: String(row.status),
    batteryVoltage: Number(row.battery_voltage),
    chargerAmps: Number(row.charger_amps),
    capacityAh: Number(row.battery_capacity_amp_hours),
  }));
}

/** prefilterCandidateDcSystems' numeric predicate (queries.ts), applied to the
 *  requirement /recommend returned: a published row the 48 V body cannot use
 *  (RA680-N, 200 Ah, left published by leg g) is never in ownRowIds. */
function feasibleFor(row: Ra680Row, requirement: Record<string, unknown> | null): boolean {
  const voltage = (JSON.parse(RECOMMEND_BODY) as { calculation: { nominalBatteryVoltage: number } })
    .calculation.nominalBatteryVoltage;
  const amps = Number(requirement?.optimumChargerContinuousRatingA);
  const ah = Number(requirement?.optimumBatteryCapacityAh);
  return (
    Number.isFinite(amps) &&
    Number.isFinite(ah) &&
    row.batteryVoltage === voltage &&
    row.chargerAmps >= amps &&
    row.capacityAh >= ah
  );
}

const numericIds = (v: unknown): number[] =>
  (Array.isArray(v) ? v : []).map(Number).filter((id) => Number.isFinite(id));

/**
 * RA-680i — the screen's ranking request (read-only). Both roles get 200, the
 * ranking is identical to /recommend for the same body, and ownRowIds holds the
 * published org_kereru rows that pass the body's numeric prefilter and none
 * of RA680-S / withdrawn / pending / superseded rows. Expected ids come from SQL
 * and the /recommend requirement at run time, and the assertion is "contains"
 * so another probe's published org_kereru rows do not fail it.
 */
async function legI(): Promise<void> {
  const rows = ra680Rows();
  const excludedIds = rows
    .filter((row) => row.publisherOrgId === SECOND_ORG_ID || row.status !== "published")
    .map((row) => row.id);

  const body = JSON.parse(RECOMMEND_BODY) as Parameters<typeof rankingPreviewRequest>[0];
  const recommend = await call("/api/v1/dc-systems/recommend", KERERU_HOST, {
    method: "POST",
    contentType: "application/json",
    cookie: PB680.sessionId,
    body: RECOMMEND_BODY,
  });
  const { path, init } = rankingPreviewRequest(body);
  const contentType = String((init.headers as Record<string, string>)["content-type"]);
  const send = (cookie: string): Promise<HostResponse> =>
    call(path, KERERU_HOST, {
      method: init.method,
      body: String(init.body),
      contentType,
      cookie,
    });
  const admin = await send(PB680.sessionId);
  const viewer = await send(PBV680.sessionId);

  const recResult = resultBody(recommend);
  const prevResult = resultBody(admin);
  const requirement = asObject(recResult.requirement);
  const expectedOwn = rows
    .filter(
      (row) =>
        row.publisherOrgId === KERERU_ORG_ID &&
        row.status === "published" &&
        feasibleFor(row, requirement),
    )
    .map((row) => row.id);
  if (expectedOwn.length === 0) {
    check(
      "RA-680i",
      false,
      `no feasible published RA680 kereru fixture after legs f/g; /recommend ` +
        `${recommend.status} requirement=${clip(requirement)} body=${clip(recommend.raw)}`,
    );
    return;
  }
  const parity =
    JSON.stringify(asObject(recResult.recommendation)) ===
      JSON.stringify(asObject(prevResult.recommendation)) &&
    JSON.stringify(asObject(recResult.requirement)) ===
      JSON.stringify(asObject(prevResult.requirement));

  const ownIds = numericIds(prevResult.ownRowIds);
  const viewerIds = numericIds(resultBody(viewer).ownRowIds);
  const adminRowsOk =
    expectedOwn.every((id) => ownIds.includes(id)) &&
    excludedIds.every((id) => !ownIds.includes(id));
  const viewerRowsOk =
    viewer.status === 200 &&
    expectedOwn.every((id) => viewerIds.includes(id)) &&
    excludedIds.every((id) => !viewerIds.includes(id));
  const picks = asObject(prevResult.ownPicks);
  const picksOk =
    typeof picks?.cheapest === "boolean" && typeof picks?.smallest === "boolean";

  check(
    "RA-680i",
    recommend.status === 200 && admin.status === 200 && parity && adminRowsOk && viewerRowsOk && picksOk,
    `expect=${clip(expectedOwn)} excluded=${clip(excludedIds)}; ` +
      `/recommend ${recommend.status}` +
      (recommend.status === 200 ? "" : ` body=${clip(recommend.raw)}`) +
      `; admin ${admin.status} ownRowIds=${clip(ownIds)} ` +
      `picks=${clip(prevResult.ownPicks)} parity=${parity} rowsOk=${adminRowsOk}` +
      (admin.status === 200 ? "" : ` body=${clip(admin.raw)}`) +
      `; viewer ${viewer.status} ownRowIds=${clip(viewerIds)} rowsOk=${viewerRowsOk}` +
      (viewer.status === 200 ? "" : ` body=${clip(viewer.raw)}`),
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(
      `EBATT-680 seeded ${USERS.length} users + ${USERS.length} sessions, ` +
        `${MEMBERSHIPS.length} memberships and ${SECOND_ORG_ID}; BASE_URL=${BASE_URL}`,
    );
    await prepareFixtures();
    await legA();
    await legB();
    await legC();
    await legD();
    await legE();
    await legF();
    await legG();
    await legH();
    await legI();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-680: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-680: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-680 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
