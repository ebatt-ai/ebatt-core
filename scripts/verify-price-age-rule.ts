/**
 * EBATT-703 §8.A Runtime Acceptance — the OD-37 price-age rule is unconditional (DV-5): a price
 * whose data vintage ended more than 24 months ago is withheld in every market, for every
 * publisher, with the vintage still named; the row stays a recommendable price-on-request option,
 * is never `cheapest`, and, when it has the least footprint among the feasible rows, is `smallest`
 * — price on request (DV-1, EBATT-709). The same rule applies to both sides of the matches
 * comparison (the project's own pick included, A2).
 *
 * Browser-free. Runs against a real opennext/workerd preview (`npm run preview`, BASE_URL defaults
 * to http://localhost:8788) whose local D1 is migrated through 0090+ (`npx wrangler d1 migrations
 * apply DB --local --config wrangler.jsonc`):
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- price-age-rule
 *
 * Fixtures are probe-owned `dc_systems` rows at 220 V — migration 0064 seeds only 24/48/108 V, so
 * a clean local D1 has no 220 V row and the baseline `candidateCount` is 0 (A2's precondition; the
 * probe FAILs RA-703a and stops if it is not). Charger A and battery Ah sit between 1.05× and
 * 1.20× of the recommend body's own requirement, so they are feasible for the recommend body and
 * within the matches tolerance (×1.25) of the project's `requiredCellCapacity`:
 *   703001  org_ebatt    vintage '2019-2020'  aged custodian
 *   703002  org_ebatt    vintage <current UTC year>  fresh custodian
 *   703003  org_kereru vintage '2019-2020'  aged non-custodian (leg d only), lower Ah and a
 *           higher price than 703001
 * delete-then-insert at the start, deleted in `finally`. The probe never reads, edits or asserts a
 * seeded row's price. It also seeds its own user/session/org/project by SQL (the
 * scripts/verify-tier-matching.ts:196-224 idiom) and removes them in `finally`.
 *
 * Legs (each prints `PASS  RA-703x` / `FAIL  RA-703x`; exit 1 on any FAIL):
 *   RA-703a  no deliveryCountry → 200; cheapest is the fresh 703002 with a numeric landed cost;
 *            options ids exactly [703002, 703001]; 703002 is priced; 703001 is price on request
 *            with vintage "2019-2020" and no price key at either level; smallest is that same aged
 *            703001 (equal footprint, lower id), price on request; candidateCount = baseline+2.
 *   RA-703b  delete 703002 → cheapest null, smallest the withheld 703001 (price on request, no price
 *            key at either level); options [703001], price on request; candidateCount = baseline+1.
 *   RA-703c  GET /api/v1/standard-systems/matches for the fixture IEEE 485 project (220 V, no
 *            market) → 200, reason "matched", market null, requirement ieee485/220 V; the 703001
 *            row is listed in noCommonBasis (not claimed as a match: no basis stated, EBATT-729
 *            DV-3) with price null and no priceComparison; totalMatches is 0.
 *   RA-703d  insert 703003 → both 703001 and 703003 are price-on-request options, 703003 first
 *            (lower Ah, higher price: ordered on fit, never by price); smallest is the withheld
 *            703001 (all three fixtures share one footprint, so the lower id wins over 703003's
 *            lower Ah); candidateCount = baseline+2; 703003's publisher proves a non-custodian row
 *            is withheld with no country (DV-5).
 *   RA-703e  deliveryCountry "NZ" → the same option ids, all price on request: the market plays no
 *            part. A2's caveat: with no publisher listing NZ the old rule gives the same answer, so
 *            this leg is a regression check, not a proof.
 *
 * What it does not prove: the client-rendered UI (options list, PDF, assistant card) — that is the
 * browser suite's job, and the unit tests cover the components.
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
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const MATCHES_PATH = "/api/v1/standard-systems/matches";
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

/** 0064 seeds no 220 V row, so every published 220 V row in a clean local D1 is a fixture. */
const VOLTAGE = 220;
const AGED_CUSTODIAN_ID = 703001;
const FRESH_CUSTODIAN_ID = 703002;
const AGED_PUBLISHER_ID = 703003;
const FIXTURE_IDS = [AGED_CUSTODIAN_ID, FRESH_CUSTODIAN_ID, AGED_PUBLISHER_ID];

/** Source: src/lib/orgs/types.ts; hard-coded (importing it pulls `server-only` into tsx). */
const OPERATOR_ORG_ID = "org_ebatt";
const PUBLISHER_ORG_ID = "org_kereru";
const SYSTEM_CODE_PREFIX = "RA703-";

const USER703 = {
  id: "ra703-user",
  email: "ra703-user@e2e.invalid",
  sessionId: "ra703-user-ebatt-session",
};
const BUYER_ORG = "org_u_ra703-user";
const PROJECT_ID = "70300001-0000-4000-8000-000000000001";

/** A2's named multipliers and prices; every fixture is derived from the baseline requirement. */
const AH_FACTOR_AGED = 1.15;
const AH_FACTOR_FRESH = 1.2;
const AH_FACTOR_PUBLISHER = 1.05;
const CHARGER_FACTOR = 1.1;
const TOTAL_PRICE_AGED = 5000;
const TOTAL_PRICE_FRESH = 4000;
const TOTAL_PRICE_PUBLISHER = 9000;

/** A price-on-request option must carry none of these at either level. */
const PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
];

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-703-probe",
  "x-forwarded-for": "127.0.0.1",
};

/** The 678 body (scripts/verify-dsc-c1-market.ts:100-111) with one continuous 2000 W load. */
const RECOMMEND_BODY = {
  calculation: {
    nominalBatteryVoltage: VOLTAGE,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    batteryTemperatureDegreesC: -5,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    loads: [{ isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
  },
  landedCostCurrency: "USD",
};

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/** A fixed JSON constant as a SQL literal; throws if it could break out of the quotes. */
function jsonLit(value: string): string {
  if (value.includes("'")) throw new Error(`refusing to interpolate JSON containing a quote: ${value}`);
  return `'${value}'`;
}

/** Columns 0063 requires NOT NULL plus 0090's publisher/code/version/status/market/price columns. */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries, price_minor";

interface FixtureRow {
  id: number;
  ah: number;
  vintage: string;
  publisherOrgId: string;
  totalPrice: number;
}

/** One A2 row; `amps` is the same for all three, `ah` already rounded by the caller. */
function catalogTuple(row: FixtureRow, amps: number): string {
  const code = `${SYSTEM_CODE_PREFIX}${row.id}`;
  return `(${row.id}, ${VOLTAGE}, ${amps}, ${row.ah}, 2100, 800, 800, 'RA703 enclosure',
   2100, 1200, 800, 'RA703 enclosure', 3, 3, 100, 'RA703 vendor', 'New Zealand',
   '-36.848500, 174.763300', ${row.totalPrice}, 'USD', 'unreviewed', ${lit(row.vintage)},
   ${lit(row.publisherOrgId)}, ${lit(code)}, 1, 'published', NULL,
   CAST(ROUND(${row.totalPrice} * 100) AS INTEGER))`;
}

const LOCATION_NO_COUNTRY = JSON.stringify({
  country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null,
});

/** Session/user/org/membership rows only; the project needs the baseline Ah (A2). */
function seedSession(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM user_sessions WHERE user_id = ${lit(USER703.id)};
DELETE FROM memberships WHERE user_id = ${lit(USER703.id)};
DELETE FROM organisations WHERE id = ${lit(BUYER_ORG)};
DELETE FROM users WHERE id = ${lit(USER703.id)};
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${lit(USER703.id)}, ${lit(USER703.email)}, 1, 'e2e.invalid', 'business', 'RA', '703', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(BUYER_ORG)}, ${lit(BUYER_ORG)}, 'personal', 'RA703 Buyer workspace', ${lit(USER703.id)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(USER703.id)}, ${lit(BUYER_ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(USER703.sessionId)}, ${lit(USER703.id)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${lit(BUYER_ORG)});`);
}

/** The fixture project for RA-703c: IEEE 485 result at 220 V, no country (market null). */
function seedProject(requiredCellCapacityAh: number): void {
  const ieee = JSON.stringify({ requiredCellCapacity: requiredCellCapacityAh });
  runSqlite(`DELETE FROM project_contexts WHERE id = ${lit(PROJECT_ID)};
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, org_id, location_json, system_voltage_v,
   ieee485_result_json, dc_system_result_json, dc_origin_standard_system_id, dc_origin_standard_system_version)
VALUES
  (${lit(PROJECT_ID)}, 'ebatt', ${lit(USER703.id)}, 'RA703 fixture project', 'battery',
   ${lit(BUYER_ORG)}, ${jsonLit(LOCATION_NO_COUNTRY)}, ${VOLTAGE}, ${jsonLit(ieee)}, NULL, NULL, NULL);`);
}

/** Delete-then-insert exactly the given rows (never a wider id range than it writes). */
function insertRows(rows: readonly FixtureRow[], amps: number): void {
  const ids = rows.map((row) => row.id).join(", ");
  runSqlite(`DELETE FROM dc_systems WHERE id IN (${ids});
INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
${rows.map((row) => catalogTuple(row, amps)).join(",\n")};`);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id = ${lit(PROJECT_ID)};
DELETE FROM dc_systems WHERE id IN (${FIXTURE_IDS.join(", ")});
DELETE FROM user_sessions WHERE user_id = ${lit(USER703.id)};
DELETE FROM memberships WHERE user_id = ${lit(USER703.id)};
DELETE FROM organisations WHERE id = ${lit(BUYER_ORG)};
DELETE FROM users WHERE id = ${lit(USER703.id)};`);
}

/** Non-throwing: a malformed response fails the calling leg, not the probe. */
function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Abort with a named failure rather than every leg misreporting when the preview is not ready. */
async function preflight(): Promise<void> {
  const migrate =
    "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
  const fixture =
    "apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
  if (runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(HOST)}`).length !== 1) {
    throw new Error(`local D1 has no tenants row for domain ${HOST} — ${migrate}`);
  }
  for (const org of [OPERATOR_ORG_ID, PUBLISHER_ORG_ID]) {
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${lit(org)}`).length !== 1) {
      throw new Error(`local D1 has no ${org} organisation — ${fixture}`);
    }
  }
  const columns = runSqlite("PRAGMA table_info(dc_systems)").map((r) => String(r.name));
  for (const column of ["publisher_org_id", "version", "status", "market_countries", "price_minor"]) {
    if (!columns.includes(column)) {
      throw new Error(`dc_systems has no ${column} column — apply migrations through 0090 first (${migrate})`);
    }
  }
  const res = await probeFetch(`${BASE_URL}${RECOMMEND_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(RECOMMEND_BODY),
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-703 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `POST ${BASE_URL}${RECOMMEND_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}

interface CallOptions {
  cookie?: string;
  body?: unknown;
  method?: "GET" | "POST";
  path?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS, host: HOST, connection: "close", "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const path = opts.path ?? RECOMMEND_PATH;
  const method = opts.method ?? "POST";

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-703 ${method} ${path}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const recommend = (body: unknown): Promise<HostResponse> =>
  call({ cookie: USER703.sessionId, body });

const matchesOf = (projectId: string): Promise<HostResponse> =>
  call({
    cookie: USER703.sessionId,
    method: "GET",
    path: `${MATCHES_PATH}?projectId=${projectId}`,
  });

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const resultBody = (res: HostResponse): Record<string, unknown> =>
  asObject(res.json?.result) ?? {};
const recommendationOf = (res: HostResponse): Record<string, unknown> | null =>
  asObject(resultBody(res).recommendation);
const recEntry = (
  rec: Record<string, unknown> | null,
  key: string,
): Record<string, unknown> | null => asObject(rec?.[key]);
const optionsOf = (res: HostResponse): Record<string, unknown>[] => {
  const options = recommendationOf(res)?.options;
  return Array.isArray(options)
    ? options.map(asObject).filter((o): o is Record<string, unknown> => o !== null)
    : [];
};
const idOf = (entry: Record<string, unknown> | null): number | null =>
  finiteOrNull(asObject(entry?.system)?.id);

function summary(res: HostResponse): string {
  return `${res.status} ${clip(res.raw)}`;
}

/** A price-on-request option carries no price at either level (OD-37 withheld shape). */
function withholdsPrice(option: Record<string, unknown>): boolean {
  const system = asObject(option.system) ?? {};
  return (
    PRICE_KEYS.every((key) => !(key in option)) &&
    !("totalPrice" in system) &&
    !("currencyType" in system)
  );
}

function sameIds(actual: (number | null)[], expected: number[]): boolean {
  return actual.length === expected.length && actual.every((id, i) => id === expected[i]);
}

/** DV-1 (EBATT-709): the least-footprint aged row is `smallest`, price on request, no price key. */
function isWithheldSmallest(entry: Record<string, unknown> | null, id: number): boolean {
  return (
    entry !== null && idOf(entry) === id && entry.priceOnRequest === true &&
    entry.dataVintage === "2019-2020" && withholdsPrice(entry)
  );
}

/** RA-703a — the fresh custodian is priced and cheapest; the aged one is price on request. */
function legA(res: HostResponse, baseline: number): void {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map(idOf);
  const fresh = options[0];
  const aged = options[1];
  const smallest = recEntry(rec, "smallest");
  check("RA-703a",
    res.status === HTTP_OK && res.json?.success === true &&
      sameIds(ids, [FRESH_CUSTODIAN_ID, AGED_CUSTODIAN_ID]) &&
      fresh !== undefined && !("priceOnRequest" in fresh) &&
      finiteOrNull(fresh.estimatedLandedCost) !== null &&
      idOf(recEntry(rec, "cheapest")) === FRESH_CUSTODIAN_ID &&
      aged !== undefined && aged.priceOnRequest === true &&
      aged.dataVintage === "2019-2020" && aged.publisherOrgId === OPERATOR_ORG_ID &&
      withholdsPrice(aged) &&
      isWithheldSmallest(smallest, AGED_CUSTODIAN_ID) &&
      rec?.candidateCount === baseline + 2,
    `no country: ${summary(res)}; options=${ids.join(",")} ` +
      `cheapest=${idOf(recEntry(rec, "cheapest"))} smallest=${idOf(smallest)} ` +
      `smallestWithholdsPrice=${smallest === null ? "n/a" : withholdsPrice(smallest)} ` +
      `baseline=${baseline} ` +
      `candidateCount=${JSON.stringify(rec?.candidateCount)} ` +
      `agedVintage=${JSON.stringify(aged?.dataVintage)} agedWithholdsPrice=${aged === undefined ? "n/a" : withholdsPrice(aged)}`);
}

/** RA-703b — with the only priced row gone, cheapest is null and the aged row is the withheld smallest. */
function legB(res: HostResponse, baseline: number): void {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map(idOf);
  const aged = options[0];
  const smallest = recEntry(rec, "smallest");
  check("RA-703b",
    res.status === HTTP_OK && res.json?.success === true &&
      recEntry(rec, "cheapest") === null && isWithheldSmallest(smallest, AGED_CUSTODIAN_ID) &&
      sameIds(ids, [AGED_CUSTODIAN_ID]) &&
      aged !== undefined && aged.priceOnRequest === true &&
      aged.dataVintage === "2019-2020" && withholdsPrice(aged) &&
      rec?.candidateCount === baseline + 1,
    `no country (703002 deleted): ${summary(res)}; options=${ids.join(",")} ` +
      `cheapest=${idOf(recEntry(rec, "cheapest"))} smallest=${idOf(smallest)} ` +
      `smallestWithholdsPrice=${smallest === null ? "n/a" : withholdsPrice(smallest)} ` +
      `candidateCount=${JSON.stringify(rec?.candidateCount)} baseline=${baseline}`);
}

/** RA-703c — the aged catalogue row is listed with no price to compare, and never claimed as a
 *  match (both sides of A2; DV-3, EBATT-729). */
function legC(res: HostResponse): void {
  const result = resultBody(res);
  const requirement = asObject(result.requirement);
  const rows = Array.isArray(result.noCommonBasis) ? result.noCommonBasis.map(asObject) : [];
  const aged = rows.find((m) => m?.standardSystemId === AGED_CUSTODIAN_ID) ?? null;
  check("RA-703c",
    res.status === HTTP_OK && res.json?.success === true &&
      result.reason === "matched" && result.market === null &&
      requirement?.source === "ieee485" && requirement?.nominalBatteryVoltage === VOLTAGE &&
      result.totalMatches === 0 &&
      aged !== null && aged.price === null && !("priceComparison" in aged),
    `matches project ${PROJECT_ID}: ${res.status}; reason=${JSON.stringify(result.reason)} ` +
      `market=${JSON.stringify(result.market)} source=${JSON.stringify(requirement?.source)} ` +
      `volts=${JSON.stringify(requirement?.nominalBatteryVoltage)} ` +
      `totalMatches=${JSON.stringify(result.totalMatches)} ` +
      `totalNoCommonBasis=${JSON.stringify(result.totalNoCommonBasis)} ` +
      `aged=${aged === null ? "absent" : `${JSON.stringify(aged.price)}/${"priceComparison" in aged}`} ` +
      `ids=${clip(rows.map((m) => m?.standardSystemId))}`);
}

/** RA-703d — a non-custodian aged row is withheld with no country; the order is fit order. */
function legD(res: HostResponse, baseline: number): void {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map(idOf);
  const first = options[0];
  const smallest = recEntry(rec, "smallest");
  check("RA-703d",
    res.status === HTTP_OK && res.json?.success === true &&
      recEntry(rec, "cheapest") === null && isWithheldSmallest(smallest, AGED_CUSTODIAN_ID) &&
      sameIds(ids, [AGED_PUBLISHER_ID, AGED_CUSTODIAN_ID]) &&
      options.every((o) => o.priceOnRequest === true && o.dataVintage === "2019-2020" && withholdsPrice(o)) &&
      first?.publisherOrgId === PUBLISHER_ORG_ID &&
      rec?.candidateCount === baseline + 2,
    `no country (703003 inserted): ${summary(res)}; options=${ids.join(",")} ` +
      `publishers=${clip(options.map((o) => o.publisherOrgId))} ` +
      `smallest=${idOf(smallest)} ` +
      `smallestWithholdsPrice=${smallest === null ? "n/a" : withholdsPrice(smallest)} ` +
      `candidateCount=${JSON.stringify(rec?.candidateCount)} baseline=${baseline}`);
}

/** RA-703e — deliveryCountry "NZ" changes nothing: the market plays no part in the rule. */
function legE(res: HostResponse): void {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map(idOf);
  check("RA-703e",
    res.status === HTTP_OK && res.json?.success === true &&
      recEntry(rec, "cheapest") === null &&
      sameIds(ids, [AGED_PUBLISHER_ID, AGED_CUSTODIAN_ID]) &&
      options.every((o) => o.priceOnRequest === true),
    `deliveryCountry NZ: ${summary(res)}; options=${ids.join(",")} ` +
      `cheapest=${idOf(recEntry(rec, "cheapest"))} deliveryCountry=${JSON.stringify(rec?.deliveryCountry)}`);
}

async function main(): Promise<void> {
  await preflight();
  cleanup();
  seedSession();
  try {
    const baselineRes = await recommend(RECOMMEND_BODY);
    const requirement = asObject(resultBody(baselineRes).requirement);
    const ah = finiteOrNull(requirement?.optimumBatteryCapacityAh);
    const amps = finiteOrNull(requirement?.optimumChargerContinuousRatingA);
    const baseline = finiteOrNull(recommendationOf(baselineRes)?.candidateCount);
    if (baselineRes.status !== HTTP_OK || ah === null || amps === null || baseline === null) {
      throw new Error(
        `first ${VOLTAGE} V recommend did not return the requirement and candidateCount: ${summary(baselineRes)}`,
      );
    }
    if (baseline !== 0) {
      check("RA-703a", false,
        `baseline candidateCount is ${baseline}; another ${VOLTAGE} V row exists — delete it and re-run ` +
          `(the probe never deletes rows it does not own)`);
      return;
    }
    const chargerAmps = Math.ceil(amps * CHARGER_FACTOR);
    const agedCustodian: FixtureRow = {
      id: AGED_CUSTODIAN_ID, ah: Math.ceil(ah * AH_FACTOR_AGED), vintage: "2019-2020",
      publisherOrgId: OPERATOR_ORG_ID, totalPrice: TOTAL_PRICE_AGED,
    };
    const freshCustodian: FixtureRow = {
      id: FRESH_CUSTODIAN_ID, ah: Math.ceil(ah * AH_FACTOR_FRESH),
      vintage: String(new Date().getUTCFullYear()),
      publisherOrgId: OPERATOR_ORG_ID, totalPrice: TOTAL_PRICE_FRESH,
    };
    const agedPublisher: FixtureRow = {
      id: AGED_PUBLISHER_ID, ah: Math.ceil(ah * AH_FACTOR_PUBLISHER), vintage: "2019-2020",
      publisherOrgId: PUBLISHER_ORG_ID, totalPrice: TOTAL_PRICE_PUBLISHER,
    };

    seedProject(ah);
    insertRows([agedCustodian, freshCustodian], chargerAmps);
    console.log(
      `EBATT-703 seeded ${USER703.email} (Host ${HOST}), project ${PROJECT_ID} and rows ` +
        `${AGED_CUSTODIAN_ID}/${FRESH_CUSTODIAN_ID} at ${chargerAmps} A (need ${amps} A, ${ah} Ah); ` +
        `BASE_URL=${BASE_URL}`,
    );

    legA(await recommend(RECOMMEND_BODY), baseline);

    runSqlite(`DELETE FROM dc_systems WHERE id = ${FRESH_CUSTODIAN_ID}`);
    legB(await recommend(RECOMMEND_BODY), baseline);

    legC(await matchesOf(PROJECT_ID));

    insertRows([agedPublisher], chargerAmps);
    legD(await recommend(RECOMMEND_BODY), baseline);

    legE(await recommend({ ...RECOMMEND_BODY, deliveryCountry: "NZ" }));
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-703: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-703: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-703 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
