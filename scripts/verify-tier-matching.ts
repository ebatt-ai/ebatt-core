/**
 * EBATT-686 §8.A Runtime Acceptance — OD-33 design → standard-system matching. GET
 * /api/v1/standard-systems/matches returns the published systems whose Ah and charger A lie in
 * [need, need × 1.25], filtered by the project's market, each with its differences and a price
 * comparison only where both prices exist in one currency and OD-15 does not withhold either side.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0105 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`), then apply the
 * fictional test tenant fixture
 * (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- tier-matching
 *
 * Launch routes-stripped (as scripts/verify-mt-p1a-quotes.ts documents):
 * `node scripts/preview-local.mjs --config-only`, then
 * `npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788`.
 *
 * Fixtures (ids prefixed `ra686-`, every user verified/active/`@e2e.invalid`). Project ids are UUIDs
 * so a later leg can pass them to a UUID-validated route (plan S3.2.4).
 *   BUYER   tenant `ebatt`, personal org `org_u_ra686-buyer` (owner/all), session acting as it.
 *   OTHER   tenant `ebatt`, personal org `org_u_ra686-other` (owner/all), no session; owns P5.
 *   P1      BUYER, NZ, DCSC 96 V / 600 Ah / 50 A, pick 686099 (unseeded, A1) org_kereru 2025 10000 USD.
 *   P2      BUYER, NZ, no sizing.            P3  BUYER, NZ, IEEE 485 600 Ah at 96 V (no charger).
 *   P4      BUYER, NZ, P1's DCSC, origin 686001 v1.
 *   P5      OTHER, NZ, no sizing.            P6  BUYER, NZ, P1's DCSC with pick org_ebatt 2019-2020 (A2).
 *   dc_systems 686001–686008, all 96 V (migration 0064 seeds only 24/48/108 V), version 1:
 *     686001 600 Ah/50 A 9000 USD kereru NULL market   686005 600/63 (above 62.5 A)
 *     686002 750/62.5 12000 AUD kereru ["NZ"]          686006 650/55 withdrawn
 *     686003 700/55 8000 USD org_ebatt '2019-2020'       686007 650/55 ["AU"]
 *     686004 751/50 (above 750 Ah)                       686008 599/50 (below 600 Ah)
 *   Every non-custodian row has data_vintage '2025' (A6), or the OD-15 legs invert.
 *
 * Legs (each prints `PASS  RA-686x  [Host …] …`; exit 1 on any FAIL). From Sprint 2 on, every
 * in-tolerance row is read from `noCommonBasis` (every fixture states no basis; DV-3, EBATT-729) and
 * `totalMatches` must be 0, so no basis-less row is claimed as a match:
 *   RA-686a  no cookie → 401; no projectId → 400; P5 → 404 (both validation_error).
 *   RA-686b  P1 → requirement dcsc 96/600/50 ×1.25, market NZ, noCommonBasis ids exactly
 *            [686001, 686003, 686002], totalNoCommonBasis 3; totalMatches 0.
 *   RA-686c  P1 → every listed row 96 V within bounds with reviewStatus/dataVintage; 686002 Ah/A differences.
 *   RA-686d  P1 → 686001 comparison {USD, 10000, 9000, lower}; none on 686002 (AUD) or 686003 (withheld).
 *   RA-686e  P2 → no_requirement, requirement null, both lists empty.
 *   RA-686f  P3 → ieee485, no charger bound: 686005 present, 686004 absent; totalMatches 0.
 *   RA-686g  P4 → origin 686001 absent, 686003 and 686002 present; totalMatches 0.
 *   RA-686h  P6 → rows listed, none carries a priceComparison key (A2); totalMatches 0.
 *
 * runSqlite cannot bind, so every interpolated string value passes `lit()` (`/^[A-Za-z0-9@._-]{1,128}$/`);
 * the exceptions are numeric constants, the fixed market_countries literals and the fixed JSON
 * constants below (asserted free of `'`). Requests use `node:http` `request()` (WHATWG fetch cannot
 * set Host). Fixtures are delete-then-insert and removed in `finally`. Read-only: the probe's only
 * writes are fixture SQL.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const HOST = "ebatt.ai";
const MATCHES_PATH = "/api/v1/standard-systems/matches";
const PROJECTS_PATH = "/api/v1/projects";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, session tokens). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-686-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ORG = "org_kereru";
const EBATT_ORG = "org_ebatt";

const BUYER = "ra686-buyer";
const OTHER = "ra686-other";
const USER_IDS = [BUYER, OTHER];
const BUYER_ORG = `org_u_${BUYER}`;
const OTHER_ORG = `org_u_${OTHER}`;
const BUYER_SESSION = "ra686-buyer-ebatt-session";

const P1 = "68600001-0000-4000-8000-000000000001";
const P2 = "68600002-0000-4000-8000-000000000002";
const P3 = "68600003-0000-4000-8000-000000000003";
const P4 = "68600004-0000-4000-8000-000000000004";
const P5 = "68600005-0000-4000-8000-000000000005";
const P6 = "68600006-0000-4000-8000-000000000006";
const PROJECT_IDS = [P1, P2, P3, P4, P5, P6];

/** 0064 seeds no 96 V row, so every published 96 V row in a clean local D1 is a fixture. */
const VOLTAGE = 96;
const NEED_AH = 600;
const NEED_A = 50;
const UPPER_TOLERANCE = 1.25;
const PICK_ID = 686099;
const PICK_PRICE = 10000;
const SYSTEM_IDS = [686001, 686002, 686003, 686004, 686005, 686006, 686007, 686008];
const EXPECTED_P1_IDS = [686001, 686003, 686002];

interface FixtureRow {
  id: number; ah: number; amps: number; price: number; currency: string; publisher: string;
  status: string; market: "NULL" | "'[\"NZ\"]'" | "'[\"AU\"]'"; vintage: string;
}
const row = (id: number, ah: number, amps: number, extra: Partial<FixtureRow> = {}): FixtureRow => ({
  id, ah, amps, price: 9000, currency: "USD", publisher: KERERU_ORG, status: "published",
  market: "NULL", vintage: "2025", ...extra,
});
const FIXTURE_ROWS: readonly FixtureRow[] = [
  row(686001, 600, 50),
  row(686002, 750, 62.5, { price: 12000, currency: "AUD", market: "'[\"NZ\"]'" }),
  row(686003, 700, 55, { price: 8000, publisher: EBATT_ORG, vintage: "2019-2020" }),
  row(686004, 751, 50),
  row(686005, 600, 63),
  row(686006, 650, 55, { status: "withdrawn" }),
  row(686007, 650, 55, { market: "'[\"AU\"]'" }),
  row(686008, 599, 50),
];

/** The stored DCSC snapshot; the pick's publisher and vintage vary between P1 and P6 (A2). */
function dcsc(publisherOrgId: string, dataVintage: string): string {
  return JSON.stringify({
    requirement: { optimumBatteryCapacityAh: NEED_AH, optimumChargerContinuousRatingA: NEED_A },
    input: { nominalBatteryVoltage: VOLTAGE },
    cheapest: {
      system: {
        id: PICK_ID, batteryVoltage: VOLTAGE, totalPrice: PICK_PRICE, currencyType: "USD",
        chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 800, chargerEnclosureDepthMm: 800,
        batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 800,
      },
      publisherName: "Kereru Power", publisherOrgId, dataVintage,
    },
    smallest: null,
  });
}
const DCSC_P1 = dcsc(KERERU_ORG, "2025");
const DCSC_P6 = dcsc(EBATT_ORG, "2019-2020");
const IEEE_P3 = JSON.stringify({ requiredCellCapacity: NEED_AH });
const LOCATION_NZ = JSON.stringify({
  country: "NZ", region: null, lat: null, lng: null, altitudeM: null, seismicZone: null,
});

/** A fixed JSON constant as a SQL literal; throws if it could break out of the quotes. */
function jsonLit(value: string): string {
  if (value.includes("'")) throw new Error(`refusing to interpolate JSON containing a quote: ${value}`);
  return `'${value}'`;
}

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idsSql = (): string => USER_IDS.map(lit).join(", ");
const projectsSql = (): string => PROJECT_IDS.map(lit).join(", ");
const systemsSql = (): string => SYSTEM_IDS.join(", ");

/** Columns 0063 requires NOT NULL plus 0090's publisher/code/version/status/market columns. */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries";

function catalogTuple(r: FixtureRow, index: number): string {
  const vendor = r.publisher === EBATT_ORG ? "RA686 Custodian" : "RA686 Vendor";
  return `(${r.id}, ${VOLTAGE}, ${r.amps}, ${r.ah}, 2100, 800, 800, 'RA686 enclosure',
   2100, 1200, 800, 'RA686 enclosure', 3, 3, 100, '${vendor}', 'New Zealand',
   '-36.848500, 174.763300', ${r.price}, ${lit(r.currency)}, 'unreviewed', ${lit(r.vintage)},
   ${lit(r.publisher)}, ${lit(`RA686-M${index + 1}`)}, 1, ${lit(r.status)}, ${r.market})`;
}

function projectTuple(opts: {
  id: string; owner: string; org: string; dcsc?: string; ieee?: string; volts?: number; origin?: number;
}): string {
  const json = (v: string | undefined): string => (v === undefined ? "NULL" : jsonLit(v));
  return `(${lit(opts.id)}, 'ebatt', ${lit(opts.owner)}, ${lit(`RA686-${opts.id.slice(0, 8)}`)}, 'battery',
   ${lit(opts.org)}, ${jsonLit(LOCATION_NZ)}, ${opts.volts ?? "NULL"}, ${json(opts.ieee)}, ${json(opts.dcsc)},
   ${opts.origin ?? "NULL"}, ${opts.origin === undefined ? "NULL" : 1})`;
}

function deleteSql(): string {
  return `PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id IN (${projectsSql()});
DELETE FROM dc_systems WHERE id IN (${systemsSql()});
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id IN (${lit(BUYER_ORG)}, ${lit(OTHER_ORG)});
DELETE FROM users WHERE id IN (${idsSql()});`;
}

function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${lit(BUYER)}, ${lit(`${BUYER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '686', 'active', 'ebatt', 'user'),
  (${lit(OTHER)}, ${lit(`${OTHER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '686', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(BUYER_ORG)}, ${lit(BUYER_ORG)}, 'personal', 'RA686 Buyer workspace', ${lit(BUYER)}),
  (${lit(OTHER_ORG)}, ${lit(OTHER_ORG)}, 'personal', 'RA686 Other workspace', ${lit(OTHER)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(BUYER)}, ${lit(BUYER_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(OTHER)}, ${lit(OTHER_ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(BUYER_SESSION)}, ${lit(BUYER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(BUYER_ORG)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, org_id, location_json, system_voltage_v,
   ieee485_result_json, dc_system_result_json, dc_origin_standard_system_id, dc_origin_standard_system_version)
VALUES
  ${projectTuple({ id: P1, owner: BUYER, org: BUYER_ORG, dcsc: DCSC_P1 })},
  ${projectTuple({ id: P2, owner: BUYER, org: BUYER_ORG })},
  ${projectTuple({ id: P3, owner: BUYER, org: BUYER_ORG, ieee: IEEE_P3, volts: VOLTAGE })},
  ${projectTuple({ id: P4, owner: BUYER, org: BUYER_ORG, dcsc: DCSC_P1, origin: 686001 })},
  ${projectTuple({ id: P5, owner: OTHER, org: OTHER_ORG })},
  ${projectTuple({ id: P6, owner: BUYER, org: BUYER_ORG, dcsc: DCSC_P6 })};
INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
  ${FIXTURE_ROWS.map(catalogTuple).join(",\n  ")};`);
}

function cleanup(): void {
  runSqlite(deleteSql());
}

const countOf = (sql: string): number => Number(runSqlite(sql)[0]?.n);

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated, not answering, or holds a foreign 96 V row (which would change every exact set).
 */
async function preflight(): Promise<void> {
  const FIXTURE = "apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
  const migrate = "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
  if (runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(HOST)}`).length !== 1) {
    throw new Error(`local D1 has no tenants row for domain ${HOST} — ${migrate}`);
  }
  for (const org of [KERERU_ORG, EBATT_ORG]) {
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${lit(org)}`).length !== 1) {
      throw new Error(`local D1 has no ${org} organisation${org === KERERU_ORG ? "" : " (0086)"} — ${org === KERERU_ORG ? FIXTURE : migrate}`);
    }
  }
  if (countOf("SELECT COUNT(*) AS n FROM pragma_table_info('project_contexts') WHERE name = 'dc_origin_standard_system_id'") !== 1) {
    throw new Error(`local D1 not migrated through 0096 (project_contexts.dc_origin_standard_system_id missing) — ${migrate}`);
  }
  const catalogColumns = countOf(
    "SELECT COUNT(*) AS n FROM pragma_table_info('dc_systems') WHERE name IN " +
    "('publisher_org_id', 'version', 'status', 'market_countries')",
  );
  if (catalogColumns !== 4) {
    throw new Error(`local D1 not migrated through 0090 (dc_systems publisher/version/status columns missing) — ${migrate}`);
  }
  const foreign = runSqlite(
    `SELECT id FROM dc_systems WHERE battery_voltage = ${VOLTAGE} AND status = 'published' ` +
    `AND id NOT IN (${systemsSql()})`,
  ).map((r) => String(r.id));
  if (foreign.length > 0) {
    throw new Error(
      `isolation pre-check: ${foreign.length} published ${VOLTAGE} V dc_systems row(s) outside the fixture ` +
      `ids (${clip(foreign.join(", "))}) would change every exact-set leg — use a freshly migrated local D1 ` +
      `(${migrate}); the probe never deletes rows it does not own`,
    );
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-686 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running? (${migrate})`,
    );
  }
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A GET with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, cookie?: string): Promise<HostResponse> {
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS, "accept-encoding": "identity", host: HOST, connection: "close",
  };
  if (cookie) headers.cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-686 GET ${path} Host ${HOST}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : String(JSON.stringify(v)); // undefined → "undefined"
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${HOST}] — ${detail}`);
  if (!ok) failures.push(name);
}
type Json = Record<string, unknown>;
const BUYER_COOKIE = `${NAME}=${BUYER_SESSION}`;
const errorTypeOf = (r: HostResponse): unknown => (r.json?.error as { type?: unknown } | null | undefined)?.type;

interface Matches {
  res: HostResponse;
  result: Json | null;
  /** The rows inside the tolerance with no common basis (DV-3: never claimed as matches). */
  matches: Json[];
  ids: number[];
  /** result.totalMatches, or null when the response does not carry a number. */
  claimed: number | null;
}

async function matchesOf(projectId: string): Promise<Matches> {
  const res = await call(`${MATCHES_PATH}?projectId=${projectId}`, BUYER_COOKIE);
  const result = (res.json?.result as Json | null | undefined) ?? null;
  const matches = Array.isArray(result?.noCommonBasis) ? (result.noCommonBasis as Json[]) : [];
  const claimed = typeof result?.totalMatches === "number" ? result.totalMatches : null;
  return { res, result, matches, ids: matches.map((m) => Number(m.standardSystemId)), claimed };
}
const byId = (m: Matches, id: number): Json | undefined => m.matches.find((x) => x.standardSystemId === id);
/** DV-3: nothing is claimed as a match, and the matches list is empty. */
const noneClaimed = (m: Matches): boolean =>
  m.claimed === 0 && Array.isArray(m.result?.matches) && (m.result?.matches as Json[]).length === 0;
const sameIds = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** RA-686a: no session 401, no projectId 400, a project BUYER cannot read 404. */
async function refusalLeg(): Promise<void> {
  const anonymous = await call(`${MATCHES_PATH}?projectId=${P1}`);
  const missing = await call(MATCHES_PATH, BUYER_COOKIE);
  const foreign = await call(`${MATCHES_PATH}?projectId=${P5}`, BUYER_COOKIE);
  const ok = anonymous.status === HTTP_UNAUTHORIZED &&
    missing.status === HTTP_BAD_REQUEST && errorTypeOf(missing) === "validation_error" &&
    foreign.status === HTTP_NOT_FOUND && errorTypeOf(foreign) === "validation_error";
  check("RA-686a", ok,
    `no cookie ${anonymous.status}; no projectId ${missing.status} ${String(errorTypeOf(missing))}; ` +
    `P5 ${foreign.status} ${String(errorTypeOf(foreign))}` + (ok ? "" : `; bodies ${clip(missing.raw)} / ${clip(foreign.raw)}`));
}

/** RA-686b: the exact OD-33 set — upper bound, market and status filters all applied. */
function exactSetLeg(p1: Matches): void {
  const req = p1.result?.requirement as Json | null | undefined;
  const ok = p1.res.status === HTTP_OK && p1.result?.reason === "matched" && req?.source === "dcsc" &&
    req.nominalBatteryVoltage === VOLTAGE && req.optimumBatteryCapacityAh === NEED_AH &&
    req.optimumChargerContinuousRatingA === NEED_A && req.upperTolerance === UPPER_TOLERANCE &&
    p1.result?.market === "NZ" && sameIds(p1.ids, EXPECTED_P1_IDS) &&
    p1.result?.totalNoCommonBasis === EXPECTED_P1_IDS.length && noneClaimed(p1);
  check("RA-686b", ok,
    `P1 ${p1.res.status}, reason ${String(p1.result?.reason)}, requirement ${clip(req)}, market ` +
    `${String(p1.result?.market)}, noCommonBasis ids [${p1.ids.join(", ")}] ` +
    `(expected [${EXPECTED_P1_IDS.join(", ")}]), totalMatches ${String(p1.result?.totalMatches)}, ` +
    `totalNoCommonBasis ${String(p1.result?.totalNoCommonBasis)}` + (ok ? "" : `; body ${clip(p1.res.raw)}`));
}

/** RA-686c: every match inside the bounds and carrying its review state; 686002's differences. */
function boundsLeg(p1: Matches): void {
  const inBounds = p1.matches.length > 0 && p1.matches.every((m) => {
    const ah = Number(m.batteryCapacityAmpHours);
    const amps = Number(m.chargerAmps);
    return m.batteryVoltage === VOLTAGE && ah >= NEED_AH && ah <= NEED_AH * UPPER_TOLERANCE &&
      amps >= NEED_A && amps <= NEED_A * UPPER_TOLERANCE &&
      typeof m.reviewStatus === "string" && m.reviewStatus.length > 0 &&
      typeof m.dataVintage === "string" && m.dataVintage.length > 0;
  });
  const diffs = (byId(p1, 686002)?.differences as Json[] | undefined) ?? [];
  const has = (want: Json): boolean => diffs.some((d) => sameJson(d, want));
  const diffOk = has({ field: "batteryCapacityAh", project: 600, match: 750 }) &&
    has({ field: "chargerAmps", project: 50, match: 62.5 });
  check("RA-686c", inBounds && diffOk && noneClaimed(p1),
    `${p1.matches.length} listed row(s) ${inBounds ? "all" : "NOT all"} 96 V within [600, 750] Ah / [50, 62.5] A ` +
    `with reviewStatus+dataVintage; 686002 differences ${clip(diffs)}; ` +
    `totalMatches ${String(p1.result?.totalMatches)}`);
}

/** RA-686d: one-currency comparison only, and none for an OD-15-withheld row. */
function priceLeg(p1: Matches): void {
  const m1 = byId(p1, 686001);
  const m2 = byId(p1, 686002);
  const m3 = byId(p1, 686003);
  const expected = { currency: "USD", projectPrice: PICK_PRICE, matchPrice: 9000, lower: true };
  const ok = sameJson(m1?.priceComparison, expected) &&
    m2 !== undefined && !("priceComparison" in m2) &&
    m3 !== undefined && m3.price === null && !("priceComparison" in m3);
  check("RA-686d", ok && noneClaimed(p1),
    `686001 priceComparison ${clip(m1?.priceComparison)}; 686002 ${m2 && "priceComparison" in m2 ? "HAS" : "no"} ` +
    `comparison (AUD); 686003 price ${clip(m3?.price)}, ${m3 && "priceComparison" in m3 ? "HAS" : "no"} comparison; ` +
    `totalMatches ${String(p1.result?.totalMatches)}`);
}

/** RA-686e: no sizing → no_requirement, nothing matched. */
async function noRequirementLeg(): Promise<void> {
  const p2 = await matchesOf(P2);
  const ok = p2.res.status === HTTP_OK && p2.result?.reason === "no_requirement" &&
    p2.result?.requirement === null && p2.result?.totalMatches === 0 && noneClaimed(p2) &&
    p2.result?.totalNoCommonBasis === 0 && Array.isArray(p2.result?.noCommonBasis) &&
    Array.isArray(p2.result?.matches) && p2.matches.length === 0;
  check("RA-686e", ok,
    `P2 ${p2.res.status}, reason ${String(p2.result?.reason)}, requirement ${clip(p2.result?.requirement)}, ` +
    `totalMatches ${String(p2.result?.totalMatches)}, totalNoCommonBasis ${String(p2.result?.totalNoCommonBasis)}` +
    (ok ? "" : `; body ${clip(p2.res.raw)}`));
}

/** RA-686f: an IEEE 485 requirement applies no charger bound. */
async function ieeeLeg(): Promise<void> {
  const p3 = await matchesOf(P3);
  const req = p3.result?.requirement as Json | null | undefined;
  const ok = p3.res.status === HTTP_OK && req?.source === "ieee485" &&
    req.optimumChargerContinuousRatingA === null && p3.ids.includes(686005) && !p3.ids.includes(686004) &&
    noneClaimed(p3);
  check("RA-686f", ok,
    `P3 ${p3.res.status}, source ${String(req?.source)}, charger need ${String(req?.optimumChargerContinuousRatingA)}, ` +
    `noCommonBasis ids [${p3.ids.join(", ")}], totalMatches ${String(p3.result?.totalMatches)}` +
    (ok ? "" : `; body ${clip(p3.res.raw)}`));
}

/** RA-686g: the project's escalated origin is not offered as its own replacement. */
async function originLeg(): Promise<void> {
  const p4 = await matchesOf(P4);
  const ok = p4.res.status === HTTP_OK && !p4.ids.includes(686001) &&
    p4.ids.includes(686003) && p4.ids.includes(686002) && noneClaimed(p4);
  check("RA-686g", ok, `P4 ${p4.res.status} (origin 686001 v1), noCommonBasis ids [${p4.ids.join(", ")}], ` +
    `totalMatches ${String(p4.result?.totalMatches)}` + (ok ? "" : `; body ${clip(p4.res.raw)}`));
}

/** RA-686h: A2 — an aged custodian pick is never compared against. */
async function comparatorLeg(): Promise<void> {
  const p6 = await matchesOf(P6);
  const compared = p6.matches.filter((m) => "priceComparison" in m).map((m) => m.standardSystemId);
  const ok = p6.res.status === HTTP_OK && p6.matches.length > 0 && compared.length === 0 && noneClaimed(p6);
  check("RA-686h", ok,
    `P6 ${p6.res.status} (pick org_ebatt 2019-2020), ${p6.matches.length} listed row(s), ` +
    `with priceComparison: [${compared.join(", ")}], totalMatches ${String(p6.result?.totalMatches)}` +
    (ok ? "" : `; body ${clip(p6.res.raw)}`));
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-686 seeded ${USER_IDS.length} users, ${PROJECT_IDS.length} projects and ${SYSTEM_IDS.length} ` +
    `${VOLTAGE} V dc_systems rows; BASE_URL=${BASE_URL}`);
  try {
    await refusalLeg();
    const p1 = await matchesOf(P1);
    exactSetLeg(p1);
    boundsLeg(p1);
    priceLeg(p1);
    await noRequirementLeg();
    await ieeeLeg();
    await originLeg();
    await comparatorLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-686: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-686: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-686  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
