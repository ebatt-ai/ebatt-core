/**
 * EBATT-709 §8.A Runtime Acceptance — the server picks `smallest` on technical fit (DV-1) and
 * withholds aged stored prices at read time (A4). Browser-free, against a real opennext/workerd
 * preview whose local D1 is migrated through 0102:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- unpriced-picks
 *
 * Legs (each prints `PASS  RA-709x` / `FAIL  RA-709x`; exit 1 on any FAIL):
 *   RA-709a  709001+709002 only: `cheapest` null; `smallest` is the aged 709001 (least footprint,
 *            1,080,000 mm²), `priceOnRequest: true`, vintage "2019-2020" and none of the seven price
 *            keys at either level; candidateCount = baseline + 2.
 *   RA-709b  add the priced current-vintage 709003 (2,400,000 mm²): `cheapest` is 709003 with a
 *            numeric landed cost and `priceIndicative: true`; `smallest` is still the withheld
 *            709001; candidateCount = baseline + 3.
 *   RA-709c  an RFQ created from that unpriced pick stores the withheld `sourceDataJson`
 *            (`priceOnRequest: true`, `choice: "smallest"`, no `estimatedLandedCost`) and the
 *            chosen `standard_system_id` 709001.
 *   RA-709d  swap 709003 for 709004 (same footprint as 709001, lower Ah, lower price): `smallest`
 *            is still 709001 — the id tie-break, never Ah or price; `cheapest` null.
 *   RA-709e  GET /api/v1/projects/{id} on a project storing an aged FLAT snapshot: the returned
 *            `dcSystemResult.cheapest` carries `priceOnRequest: true` and no price key at either
 *            level (A4: OD-37 at read time; D1 is not rewritten).
 *
 * What it does not prove: the client-rendered surfaces (cards, studio panel, BOM, PDF, AI card),
 * which the sprint 1–5 tests and the browser checklist cover. RA-709c shows only that the server
 * stores what the probe sends (A10).
 *
 * Fixtures (A10): every row this probe touches is one it inserted at 220 V (0064 seeds only
 * 24/48/108 V, so the baseline `candidateCount` is 0 and a non-zero one fails RA-709a without
 * deleting anything), and every one of them — plus the seed session and the RFQ — is removed in
 * `finally`, including on failure. The probe never reads, edits or asserts a seeded row's price.
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { sqlLit, sqlInt } from "./lib/probe-sql";
import { DCSC_RFQ_PREMISES } from "./lib/rfq-premises";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const QUOTES_PATH = "/api/v1/quotes";
const HOST = "ebatt.ai";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;

/** 0064 seeds no 220 V row, so every published 220 V row in a clean local D1 is a fixture. */
const VOLTAGE = 220;
const SMALLEST_ID = 709001;
const LARGER_AGED_ID = 709002;
const PRICED_ID = 709003;
const TIE_BREAKER_ID = 709004;
const FIXTURE_IDS = [SMALLEST_ID, LARGER_AGED_ID, PRICED_ID, TIE_BREAKER_ID];

/** Source: src/lib/orgs/types.ts; hard-coded (importing it pulls `server-only` into tsx). */
const OPERATOR_ORG_ID = "org_ebatt";
const SYSTEM_CODE_PREFIX = "RA709-";
const AGED_VINTAGE = "2019-2020";

const USER709 = {
  id: "ra709-user",
  email: "ra709-user@e2e.invalid",
  sessionId: "ra709-user-ebatt-session",
};
const BUYER_ORG = "org_u_ra709-user";
const PROJECT_ID = "70900001-0000-4000-8000-000000000001";

const AH_FACTOR_MAIN = 1.15;
const AH_FACTOR_PRICED = 1.1;
const AH_FACTOR_TIE = 1.05;
const CHARGER_FACTOR = 1.1;
const TOTAL_PRICE_AGED = 5000;
const TOTAL_PRICE_PRICED = 4000;
const TOTAL_PRICE_TIE = 100;

/** The five pick-level keys plus the system's two (A10's seven): a withheld pick carries none. */
const PICK_PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
];
const SYSTEM_PRICE_KEYS = ["totalPrice", "currencyType"];

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-709-probe",
  "x-forwarded-for": "127.0.0.1",
};

/** The 220 V body of scripts/verify-price-age-rule.ts:109-120 (one continuous 2000 W load). */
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

/** Columns 0063 requires NOT NULL plus 0090's publisher/code/version/status/market/price columns. */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries, price_minor";

/** One probe-owned catalogue row; the enclosure columns are named so the footprint is readable. */
interface FixtureRow {
  id: number;
  ah: number;
  vintage: string;
  chargerHeight: number;
  chargerWidth: number;
  chargerDepth: number;
  batteryHeight: number;
  batteryWidth: number;
  batteryDepth: number;
  totalPrice: number;
}

const probe = createProbe("EBATT-709");
let seeded = false;
let quoteId: string | null = null;

/** One same-origin request; the preview's `localhost` origin resolves to the `ebatt` tenant. */
interface Resp {
  status: number;
  text: string;
  json: Record<string, unknown> | null;
}

async function request(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string } = {},
): Promise<Resp> {
  const headers: Record<string, string> = { ...CLIENT_HEADERS };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${init.cookie}`;
  const method = init.method ?? "GET";
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method, body: init.body === undefined ? undefined : JSON.stringify(init.body), headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-709 ${method} ${path}` },
  );
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(response.text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: response.status, text: response.text, json };
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value);
};
const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const resultOf = (res: Resp): Record<string, unknown> => asObject(res.json?.result) ?? {};
const recommendationOf = (res: Resp): Record<string, unknown> | null =>
  asObject(resultOf(res).recommendation);
const pickOf = (rec: Record<string, unknown> | null, key: string): Record<string, unknown> | null =>
  asObject(rec?.[key]);
const idOf = (entry: Record<string, unknown> | null): number | null => {
  const id = asObject(entry?.system)?.id;
  return typeof id === "number" && Number.isFinite(id) ? id : null;
};
const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** A withheld pick carries none of the seven price keys at either level (A10). */
function withholdsPrice(entry: Record<string, unknown>): boolean {
  const system = asObject(entry.system) ?? {};
  return (
    PICK_PRICE_KEYS.every((key) => !(key in entry)) &&
    SYSTEM_PRICE_KEYS.every((key) => !(key in system))
  );
}

/** The withheld, aged `smallest` shape both the recommend legs and A4 require. */
function isWithheldAgedPick(entry: Record<string, unknown> | null, id: number): boolean {
  return (
    entry !== null && idOf(entry) === id && entry.priceOnRequest === true &&
    entry.dataVintage === AGED_VINTAGE && withholdsPrice(entry)
  );
}

/** One catalogue row; `amps` is shared, `ah` is already rounded by the caller. */
function catalogTuple(row: FixtureRow, amps: number): string {
  const code = `${SYSTEM_CODE_PREFIX}${row.id}`;
  return `(${sqlInt(row.id)}, ${sqlInt(VOLTAGE)}, ${sqlInt(amps)}, ${sqlInt(row.ah)}, ${sqlInt(row.chargerHeight)},
   ${sqlInt(row.chargerWidth)}, ${sqlInt(row.chargerDepth)}, 'RA709 charger enclosure',
   ${sqlInt(row.batteryHeight)}, ${sqlInt(row.batteryWidth)}, ${sqlInt(row.batteryDepth)},
   'RA709 battery enclosure', 3, 3, 100, 'RA709 vendor', 'New Zealand',
   '-36.848500, 174.763300', ${sqlInt(row.totalPrice)}, 'USD', 'unreviewed', ${sqlLit(row.vintage)},
   ${sqlLit(OPERATOR_ORG_ID)}, ${sqlLit(code)}, 1, 'published', NULL,
   CAST(ROUND(${row.totalPrice} * 100) AS INTEGER))`;
}

/** Session/user/org/membership rows only; the project is seeded by RA-709e's own helper. */
function seedSession(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER709.id)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER709.id)};
DELETE FROM organisations WHERE id = ${sqlLit(BUYER_ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER709.id)};
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER709.id)}, ${sqlLit(USER709.email)}, 1, 'e2e.invalid', 'business', 'RA', '709', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(BUYER_ORG)}, ${sqlLit(BUYER_ORG)}, 'personal', 'RA709 Buyer workspace', ${sqlLit(USER709.id)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER709.id)}, ${sqlLit(BUYER_ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(USER709.sessionId)}, ${sqlLit(USER709.id)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)});`);
}

/** A4 (RA-709e): a project storing an aged FLAT snapshot, exactly as both writers store one. */
function seedProject(): void {
  const pick = {
    system: {
      id: SMALLEST_ID,
      batteryVoltage: VOLTAGE,
      chargerAmps: 30,
      batteryCapacityAmpHours: 400,
      chargerEnclosureHeightMm: 2100,
      chargerEnclosureWidthMm: 600,
      chargerEnclosureDepthMm: 600,
      batteryEnclosureHeightMm: 2100,
      batteryEnclosureWidthMm: 1200,
      batteryEnclosureDepthMm: 600,
      totalPrice: 40425,
      currencyType: "AUD",
    },
    surplusChargingCapacity: 0.87,
    surplusBatteryCapacity: 0.87,
    typicalHeatLoadW: 1200,
    footprintSqMm: 1080000,
    genericSystemId: `${VOLTAGE}V.30A.400Ah`,
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    reviewStatus: "unreviewed",
    dataVintage: AGED_VINTAGE,
    priceIndicative: true,
    publisherOrgId: OPERATOR_ORG_ID,
    publisherName: "eBatt.ai",
    brandName: "Eltek",
    systemVersion: 1,
  };
  const snapshot = {
    requirement: {},
    cheapest: pick,
    smallest: null,
    candidateCount: 1,
    input: {
      nominalBatteryVoltage: VOLTAGE,
      depthOfDischargePercent: 75,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 10,
      rechargeRatePercent: 10,
    },
    savedAt: "2026-01-01T00:00:00.000Z",
  };
  runSqlite(`DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, org_id, system_voltage_v, dc_system_result_json)
VALUES
  (${sqlLit(PROJECT_ID)}, 'ebatt', ${sqlLit(USER709.id)}, 'RA709 fixture project', 'battery',
   ${sqlLit(BUYER_ORG)}, ${sqlInt(VOLTAGE)}, ${sqlLit(JSON.stringify(snapshot))});`);
}

/** Delete-then-insert exactly the given rows (never a wider id range than it writes). */
function insertRows(rows: readonly FixtureRow[], amps: number): void {
  const ids = rows.map((row) => sqlInt(row.id)).join(", ");
  runSqlite(`DELETE FROM dc_systems WHERE id IN (${ids});
INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
${rows.map((row) => catalogTuple(row, amps)).join(",\n")};`);
}

/** Deletes every fixture this probe writes, in FK-safe order; runs before seeding and in `finally`. */
function cleanup(): void {
  if (quoteId !== null) runSqlite(`DELETE FROM quote_requests WHERE id = ${sqlLit(quoteId)};`);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM dc_systems WHERE id IN (${FIXTURE_IDS.map(sqlInt).join(", ")});
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER709.id)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER709.id)};
DELETE FROM organisations WHERE id = ${sqlLit(BUYER_ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER709.id)};`);
  quoteId = null;
}

/** Named failures before any leg, so an unmigrated D1 or a dead preview is not reported per leg. */
async function preflight(): Promise<void> {
  const migrate =
    "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
  if (runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(HOST)}`).length !== 1) {
    throw new Error(`local D1 has no tenants row for domain ${HOST} — ${migrate}`);
  }
  if (runSqlite(`SELECT id FROM organisations WHERE id = ${sqlLit(OPERATOR_ORG_ID)}`).length !== 1) {
    throw new Error(`local D1 has no ${OPERATOR_ORG_ID} organisation (0086) — ${migrate}`);
  }
  const columns = runSqlite("PRAGMA table_info(dc_systems)").map((row) => String(row.name));
  for (const column of ["publisher_org_id", "version", "status", "market_countries", "price_minor"]) {
    if (!columns.includes(column)) {
      throw new Error(`dc_systems has no ${column} column — apply migrations through 0102 first (${migrate})`);
    }
  }
  if (runSqlite("PRAGMA table_info(quote_requests)")
    .every((row) => String(row.name) !== "standard_system_id")) {
    throw new Error(`quote_requests has no standard_system_id column — ${migrate}`);
  }
  if (runSqlite("PRAGMA table_info(project_contexts)")
    .every((row) => String(row.name) !== "dc_system_result_json")) {
    throw new Error(`project_contexts has no dc_system_result_json column — ${migrate}`);
  }
  const anonymous = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY });
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `POST ${RECOMMEND_PATH} without credentials answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-709a — two aged rows: smallest is the aged 709001, price on request; cheapest null. */
async function legA(baseline: number): Promise<string | null> {
  const res = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY, cookie: USER709.sessionId });
  const rec = recommendationOf(res);
  const smallest = pickOf(rec, "smallest");
  if (res.status !== HTTP_OK || res.json?.success !== true) return `recommend ${res.status} ${clip(res.text)}`;
  if (pickOf(rec, "cheapest") !== null) return `cheapest is ${clip(pickOf(rec, "cheapest"))}, expected null`;
  if (!isWithheldAgedPick(smallest, SMALLEST_ID)) {
    return `smallest=${clip(smallest)} (expected withheld ${SMALLEST_ID})`;
  }
  return rec?.candidateCount === baseline + 2
    ? null
    : `candidateCount=${String(rec?.candidateCount)}, expected ${baseline + 2}`;
}

/** RA-709b — the priced 709003 is cheapest; the aged 709001 stays smallest. */
async function legB(baseline: number): Promise<{ smallest: Record<string, unknown>; requirement: Record<string, unknown> } | string> {
  const res = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY, cookie: USER709.sessionId });
  const rec = recommendationOf(res);
  const cheapest = pickOf(rec, "cheapest");
  const smallest = pickOf(rec, "smallest");
  const requirement = asObject(resultOf(res).requirement);
  if (res.status !== HTTP_OK || res.json?.success !== true) return `recommend ${res.status} ${clip(res.text)}`;
  if (idOf(cheapest) !== PRICED_ID) return `cheapest=${idOf(cheapest)}, expected ${PRICED_ID}`;
  if (finite(cheapest?.estimatedLandedCost) === null) return `cheapest has no numeric landed cost: ${clip(cheapest)}`;
  if (cheapest?.priceIndicative !== true) return `cheapest.priceIndicative=${String(cheapest?.priceIndicative)}`;
  if (!isWithheldAgedPick(smallest, SMALLEST_ID)) return `smallest=${clip(smallest)} (expected withheld ${SMALLEST_ID})`;
  if (rec?.candidateCount !== baseline + 3) return `candidateCount=${String(rec?.candidateCount)}, expected ${baseline + 3}`;
  if (smallest === null || requirement === null) return "smallest/requirement missing";
  return { smallest, requirement };
}

/** RA-709c — an RFQ from the unpriced pick stores the withheld source and the chosen system id. */
async function legC(state: { smallest: Record<string, unknown>; requirement: Record<string, unknown> }): Promise<string | null> {
  const r = state.requirement;
  // The field names of serializeDcscSourceData (src/lib/quotes/dcsc-source-data.ts); no price.
  const sourceDataJson = JSON.stringify({
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: VOLTAGE,
    optimumBatteryCapacityAh: r.optimumBatteryCapacityAh,
    optimumChargerContinuousRatingA: r.optimumChargerContinuousRatingA,
    continuousLoadCurrentA: r.continuousLoadCurrentA,
    totalLoadWatts: r.totalLoadWatts,
    ...DCSC_RFQ_PREMISES,
    choice: "smallest",
    selectedSystemId: String(SMALLEST_ID),
    dataVintage: AGED_VINTAGE,
    reviewStatus: "unreviewed",
    priceOnRequest: true,
  });
  const created = await request(QUOTES_PATH, {
    method: "POST",
    cookie: USER709.sessionId,
    body: {
      title: "RA-709 unpriced smallest",
      sourceType: "dcsc_configurator",
      systemVoltage: VOLTAGE,
      standardSystemId: SMALLEST_ID,
      quantity: 1,
      sourceDataJson,
    },
  });
  const id = resultOf(created).id;
  if (typeof id === "string") quoteId = id; // recorded before the assertions, so `finally` deletes it
  if (created.status !== HTTP_CREATED) return `POST ${QUOTES_PATH} → ${created.status} ${clip(created.text)}`;
  if (typeof id !== "string") return `POST result.id=${clip(id)}`;
  const detail = await request(`${QUOTES_PATH}/${id}`, { cookie: USER709.sessionId });
  if (detail.status !== HTTP_OK) return `GET ${QUOTES_PATH}/${id} → ${detail.status} ${clip(detail.text)}`;
  const quote = asObject(resultOf(detail).quote);
  const stored = typeof quote?.sourceDataJson === "string"
    ? (JSON.parse(quote.sourceDataJson) as Record<string, unknown>)
    : null;
  if (stored === null) return `stored sourceDataJson=${clip(quote?.sourceDataJson)}`;
  if (stored.priceOnRequest !== true) return `stored priceOnRequest=${String(stored.priceOnRequest)}`;
  if (stored.choice !== "smallest") return `stored choice=${String(stored.choice)}`;
  if (stored.dataVintage !== AGED_VINTAGE) return `stored dataVintage=${String(stored.dataVintage)}`;
  if ("estimatedLandedCost" in stored) return `stored estimatedLandedCost=${String(stored.estimatedLandedCost)}`;
  const systemId = scalar(`SELECT standard_system_id FROM quote_requests WHERE id = ${sqlLit(id)}`);
  return systemId === String(SMALLEST_ID) ? null : `standard_system_id=${String(systemId)}`;
}

/** RA-709d — an equal-footprint, lower-Ah, cheaper row does not take smallest: the id tie-break. */
async function legD(): Promise<string | null> {
  const res = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY, cookie: USER709.sessionId });
  const rec = recommendationOf(res);
  if (res.status !== HTTP_OK || res.json?.success !== true) return `recommend ${res.status} ${clip(res.text)}`;
  if (pickOf(rec, "cheapest") !== null) return `cheapest is ${clip(pickOf(rec, "cheapest"))}, expected null`;
  const smallest = pickOf(rec, "smallest");
  return isWithheldAgedPick(smallest, SMALLEST_ID)
    ? null
    : `smallest=${clip(smallest)} (expected withheld ${SMALLEST_ID}, not ${TIE_BREAKER_ID})`;
}

/** RA-709e — A4: the project GET withholds the stored aged price at read time. */
async function legE(): Promise<string | null> {
  const res = await request(`/api/v1/projects/${PROJECT_ID}`, { cookie: USER709.sessionId });
  if (res.status !== HTTP_OK) return `project GET ${res.status} ${clip(res.text)}`;
  const stored = asObject(asObject(resultOf(res).project)?.dcSystemResult);
  const cheapest = asObject(stored?.cheapest);
  if (cheapest === null) return `dcSystemResult.cheapest=${clip(stored?.cheapest)}`;
  if (cheapest.priceOnRequest !== true) return `cheapest.priceOnRequest=${String(cheapest.priceOnRequest)}`;
  if (!withholdsPrice(cheapest)) return `cheapest still carries a price key: ${clip(cheapest)}`;
  return null;
}

async function main(): Promise<void> {
  try {
    await preflight();
    cleanup();
    seedSession();
    seedProject();
    seeded = true;
    const baselineRes = await request(RECOMMEND_PATH, {
      method: "POST", body: RECOMMEND_BODY, cookie: USER709.sessionId,
    });
    const requirement = asObject(resultOf(baselineRes).requirement);
    const ah = finite(requirement?.optimumBatteryCapacityAh);
    const amps = finite(requirement?.optimumChargerContinuousRatingA);
    const baseline = finite(recommendationOf(baselineRes)?.candidateCount);
    if (baselineRes.status !== HTTP_OK || ah === null || amps === null || baseline === null) {
      throw new Error(`first ${VOLTAGE} V recommend did not return the requirement and candidateCount: ${clip(baselineRes.text)}`);
    }
    if (baseline !== 0) {
      probe.fail("709a", `baseline candidateCount is ${baseline}; another ${VOLTAGE} V row exists — delete it and re-run ` +
        "(the probe never deletes rows it does not own)");
      return;
    }

    const chargerAmps = Math.ceil(amps * CHARGER_FACTOR);
    const baseRow = (id: number, ahFactor: number, totalPrice: number, vintage: string): FixtureRow => ({
      id, ah: Math.ceil(ah * ahFactor), vintage,
      chargerHeight: 2100, chargerWidth: 600, chargerDepth: 600,
      batteryHeight: 2100, batteryWidth: 1200, batteryDepth: 600,
      totalPrice,
    });
    const agedSmallest = baseRow(SMALLEST_ID, AH_FACTOR_MAIN, TOTAL_PRICE_AGED, AGED_VINTAGE);
    const larger: FixtureRow = { ...agedSmallest, id: LARGER_AGED_ID, chargerWidth: 800, chargerDepth: 800, batteryWidth: 1600, batteryDepth: 800 };
    const priced: FixtureRow = {
      ...agedSmallest, id: PRICED_ID, ah: Math.ceil(ah * AH_FACTOR_PRICED), totalPrice: TOTAL_PRICE_PRICED,
      vintage: String(new Date().getUTCFullYear()),
      chargerWidth: 1000, chargerDepth: 800, batteryWidth: 2000, batteryDepth: 800,
    };
    // Same 1,080,000 mm² footprint as 709001, but a lower Ah and a lower price.
    const tieBreaker: FixtureRow = { ...agedSmallest, id: TIE_BREAKER_ID, ah: Math.ceil(ah * AH_FACTOR_TIE), totalPrice: TOTAL_PRICE_TIE };

    console.log(
      `EBATT-709 seeded ${USER709.email} (Host ${HOST}), project ${PROJECT_ID} and ${VOLTAGE} V rows ` +
        `${FIXTURE_IDS.join("/")} at ${chargerAmps} A (need ${amps} A, ${ah} Ah); BASE_URL=${BASE_URL}`,
    );

    insertRows([agedSmallest, larger], chargerAmps);
    await probe.leg("709a", () => legA(baseline));

    insertRows([priced], chargerAmps);
    const state: { picked: { smallest: Record<string, unknown>; requirement: Record<string, unknown> } | null } = { picked: null };
    await probe.leg("709b", async () => {
      const outcome = await legB(baseline);
      if (typeof outcome === "string") return outcome;
      state.picked = outcome;
      return null;
    });
    await probe.leg("709c", async () => {
      if (state.picked === null) return "RA-709b did not return a smallest/requirement to quote";
      return legC(state.picked);
    });

    runSqlite(`DELETE FROM dc_systems WHERE id = ${PRICED_ID}`);
    insertRows([tieBreaker], chargerAmps);
    await probe.leg("709d", () => legD());
    await probe.leg("709e", () => legE());
  } catch (error) {
    probe.fail("709-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-709 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
