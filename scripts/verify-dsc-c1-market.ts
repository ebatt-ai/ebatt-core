/**
 * EBATT-678 §8.A Runtime Acceptance — catalogue-aware DCSC recommendation
 * (market filter, up to 5 options, price-age rule). Browser-free; runs against
 * a real opennext/workerd preview (`npm run preview`, BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated through 0090
 * (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`),
 * then apply the fictional test tenant fixture:
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-market
 *
 * Seeds one session (USER678, Host ebatt.ai) and two org_kereru dc_systems
 * rows through scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert;
 * removed in `finally`):
 *   678001 `RA678-NZ` market_countries '["NZ"]', price 1
 *   678002 `RA678-AU` market_countries '["AU"]', price 2
 * Their charger_amps / battery_capacity_amp_hours are twice the requirement a
 * first, country-less call reports, so they are feasible and (by price) rank
 * first.
 *
 * OD-37 / DV-5: an aged price (vintage ended more than 24 months ago) is
 * withheld in every market for every publisher, custodian or not. So every
 * seeded row is a price-on-request option in every leg below, and only the two
 * fresh fixtures are priced.
 *
 * Legs (each prints `PASS  RA-678x` / `FAIL  RA-678x`; exit 1 on any FAIL):
 *   RA-678a  no deliveryCountry → 200; options is 1–5 items; options[0] is the
 *            priced 678001 and options[1] the priced 678002 (engine cost order),
 *            options[0] is cheapest; every further option is a custodian row
 *            (org_ebatt, vintage "2019-2020") with priceOnRequest true and no
 *            price key at either level, in battery Ah, charger A, id order;
 *            deliveryCountry is null.
 *   RA-678b  deliveryCountry "NZ" → 200; ≤ 5 options; 678002 absent; cheapest is
 *            678001 (vintage "2026", publisher "Kereru Power"); deliveryCountry "NZ";
 *            every option's market_countries is NULL or a JSON array listing NZ.
 *   RA-678c  same NZ response: at least one price-on-request option is the
 *            custodian (org_ebatt, vintage "2019-2020") and carries no price key
 *            at either level; cheapest is not a custodian row, and a custodian
 *            smallest, when it is one, is price on request with no price key at
 *            either level.
 *   RA-678d  delete 678002; precondition: zero published active non-custodian
 *            rows list AU (else FAIL naming them). deliveryCountry "AU" →
 *            cheapest is null and smallest is a custodian "2019-2020" row, price
 *            on request with no price key at either level; every option is a
 *            custodian row (org_ebatt, vintage "2019-2020") with priceOnRequest
 *            true and no price key at either level; 678001 absent.
 *   RA-678e  every option in a–d has a string publisherName and a reviewStatus
 *            in unreviewed|verified|flagged.
 *   RA-678f  deliveryCountry "nz" and "NZL" → 400 validation_error, never 500.
 *   RA-678g  the wizard's Auckland body (delivery at -36.8485, 174.7633 plus
 *            deliveryCountry "NZ") → 200; deliveryEstimated true; cheapest is
 *            678001; deliveryCountry "NZ"; options is 1–5 items.
 *   RA-678h  GET /tools/dc-system-configurator → 200; the server-rendered HTML
 *            names both vintage sources (2019–2020 catalogue, per-row publisher
 *            vintage) and no longer carries the single-vintage sentence.
 *
 * What it does not prove: the options list and the PDF note are client-rendered
 * (`ssr: false` wizard, client PDF), so their rendering is proven by the
 * component and unit tests; this probe proves the API payload they read. The
 * AI preamble line is proven by unit tests only. It also does not prove that
 * production D1 runs JSON1 (spec §9); the local workerd preview is the closest
 * check this pipeline can make.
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
const PAGE_PATH = "/tools/dc-system-configurator";
/** The page notice's asserted substrings, copied as literals (the probe convention
 *  is not to import `src/` modules). */
const PAGE_VINTAGE_MARKERS = [
  "2019–2020 vintage",
  "indicative",
  "publisher systems show their own vintage",
];
/** RA-678h's must-be-absent marker: the single-vintage sentence the page replaced. */
const OLD_PAGE_SENTENCE = "Vendor catalog data is 2019–2020 vintage; all pricing is indicative.";

/** Source: src/lib/orgs/types.ts. Hard-coded because importing that module (or
 *  anything under src/lib/calculations) pulls `server-only` into tsx. */
const OPERATOR_ORG_ID = "org_ebatt";
const NZ_ID = 678001;
const AU_ID = 678002;
const FIXTURE_IDS = [NZ_ID, AU_ID];
const REVIEW_STATUSES = ["unreviewed", "verified", "flagged"];
const PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
];

const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-678-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
/** A market_countries fixture: a JSON array of upper-case ISO 3166-1 alpha-2 codes. */
const MARKET_JSON_SAFE = /^\[(?:"[A-Z]{2}"(?:,"[A-Z]{2}")*)?\]$/;

/** Golden body of scripts/verify-dc-recommend-runtime.ts at 48 V with one
 *  continuous load (spec §8.A). */
const RECOMMEND_BODY = {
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
};

interface Fixture {
  id: string;
  email: string;
  sessionId: string;
}

const USER678: Fixture = {
  id: "678e0000-0000-4000-8000-000000000001",
  email: "ra678-user@e2e.invalid",
  sessionId: "678e0000-0000-4000-8000-000000000001e2e678usercookie",
};

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** market_countries is a JSON array, so it cannot pass the generic SQL_SAFE allow-list.
 *  The array form carries no single quote, so the value is safe inside a SQL literal. */
function marketLit(value: string): string {
  if (!MARKET_JSON_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries";

/** One fixture row; charger amps / battery Ah are twice the request requirement. */
function catalogTuple(opts: {
  id: number;
  systemCode: string;
  market: string;
  totalPrice: number;
  amps: number;
  ah: number;
}): string {
  return `(${opts.id}, 48, ${opts.amps}, ${opts.ah}, 2100, 800, 800, 'RA678 enclosure',
   2100, 1200, 800, 'RA678 enclosure', 3, 3, 100, 'Kereru Power', 'New Zealand',
   '-36.848500, 174.763300', ${opts.totalPrice}, 'USD', 'unreviewed', '2026',
   'org_kereru', ${lit(opts.systemCode)}, 1, 'published', ${marketLit(opts.market)})`;
}

function seedSession(): void {
  runSqlite(`DELETE FROM user_sessions WHERE id = ${lit(USER678.sessionId)};
DELETE FROM users WHERE id = ${lit(USER678.id)};
DELETE FROM dc_systems WHERE id IN (${FIXTURE_IDS.join(", ")});
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(USER678.id)}, ${lit(USER678.email)}, 1, 'e2e.invalid', 'business',
   'RA', '678', 'active', 'ebatt', 'user');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(USER678.sessionId)}, ${lit(USER678.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`);
}

function seedCatalog(amps: number, ah: number): void {
  runSqlite(`INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
${catalogTuple({ id: NZ_ID, systemCode: "RA678-NZ", market: '["NZ"]', totalPrice: 1, amps, ah })},
${catalogTuple({ id: AU_ID, systemCode: "RA678-AU", market: '["AU"]', totalPrice: 2, amps, ah })};`);
}

function cleanup(): void {
  runSqlite(`DELETE FROM user_sessions WHERE id = ${lit(USER678.sessionId)};
DELETE FROM users WHERE id = ${lit(USER678.id)};
DELETE FROM dc_systems WHERE id IN (${FIXTURE_IDS.join(", ")});`);
}

/** Non-throwing: a malformed response fails the calling leg, not the probe. */
function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Abort with a named failure rather than letting every leg misreport when the
 * preview is not migrated or not answering.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
    );
  }
  const columns = runSqlite("PRAGMA table_info(dc_systems)").map((r) => String(r.name));
  if (!columns.includes("market_countries")) {
    throw new Error("dc_systems has no market_countries column — apply migrations through 0090 first");
  }
  const res = await probeFetch(`${BASE_URL}${RECOMMEND_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(RECOMMEND_BODY),
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-678 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `POST ${BASE_URL}${RECOMMEND_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { cookie?: string; body?: unknown; method?: "GET" | "POST"; path?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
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
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, json: parseJson(raw), raw });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-678 ${method} ${path}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const recommend = (body: unknown): Promise<HostResponse> =>
  call({ cookie: USER678.sessionId, body });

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
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const resultBody = (r: HostResponse): Record<string, unknown> => asObject(r.json?.result) ?? {};
const recommendationOf = (r: HostResponse): Record<string, unknown> | null =>
  asObject(resultBody(r).recommendation);
const recEntry = (rec: Record<string, unknown> | null, key: string): Record<string, unknown> | null =>
  asObject(rec?.[key]);
const optionsOf = (r: HostResponse): Record<string, unknown>[] => {
  const options = recommendationOf(r)?.options;
  return Array.isArray(options) ? options.map(asObject).filter((o): o is Record<string, unknown> => o !== null) : [];
};
const idOf = (entry: Record<string, unknown> | null): number | null =>
  finiteOrNull(asObject(entry?.system)?.id);

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

/** The DV-1 fit tuple (battery Ah, charger A, id) an option is ordered by; absent → Infinity
 *  so a malformed entry sorts last and fails the non-decreasing check. */
function fitTuple(option: Record<string, unknown>): number[] {
  const system = asObject(option.system);
  const value = (key: string): number => finiteOrNull(system?.[key]) ?? Infinity;
  return [value("batteryCapacityAmpHours"), value("chargerAmps"), value("id")];
}

/** True when `list` is non-decreasing by `fitTuple`. */
function orderedOnFit(list: readonly Record<string, unknown>[]): boolean {
  for (let i = 1; i < list.length; i += 1) {
    const prev = fitTuple(list[i - 1]);
    const next = fitTuple(list[i]);
    let cmp = 0;
    for (let k = 0; k < prev.length && cmp === 0; k += 1) cmp = prev[k] - next[k];
    if (cmp > 0) return false;
  }
  return true;
}

/** A price-on-request option carries no price at either level (OD-37 withheld shape). */
function withholdsPrice(option: Record<string, unknown>): boolean {
  const noOptionKey = PRICE_KEYS.every((key) => !(key in option));
  const noSystemPrice = !("totalPrice" in (asObject(option.system) ?? {})) &&
    !("currencyType" in (asObject(option.system) ?? {}));
  return noOptionKey && noSystemPrice;
}

/** RA-678a — no country: the two fresh fixtures are priced and lead; every seeded aged row is
 *  a price-on-request option in battery Ah, charger A, id order (OD-37 / DV-1). */
function legA(res: HostResponse): Record<string, unknown>[] {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map((o) => idOf(o));
  const hidden = options.slice(2);
  const hiddenOk = hidden.every(
    (o) =>
      o.priceOnRequest === true &&
      o.dataVintage === "2019-2020" &&
      o.publisherOrgId === OPERATOR_ORG_ID &&
      withholdsPrice(o),
  );
  const fitOk = orderedOnFit(hidden);
  const detail = hidden.map((o) => `${idOf(o)}/${String(o.dataVintage)}`).join(",");
  check("RA-678a",
    res.status === 200 && res.json?.success === true &&
      options.length >= 1 && options.length <= 5 &&
      ids[0] === NZ_ID && ids[1] === AU_ID &&
      !("priceOnRequest" in (options[0] ?? {})) && !("priceOnRequest" in (options[1] ?? {})) &&
      idOf(recEntry(rec, "cheapest")) === NZ_ID &&
      hidden.length > 0 && hiddenOk && fitOk &&
      rec?.deliveryCountry === null,
    `no deliveryCountry: ${summary(res)}; options=${ids.join(",")} cheapest=${idOf(recEntry(rec, "cheapest"))} ` +
      `hidden=[${detail}] hiddenOk=${hiddenOk} fitOrder=${fitOk} ` +
      `deliveryCountry=${JSON.stringify(rec?.deliveryCountry)}`);
  return options;
}

/** RA-678b — NZ keeps the NZ row and drops the AU row. */
function marketCountries(id: number): string | null {
  const row = runSqlite(`SELECT market_countries AS mc FROM dc_systems WHERE id = ${id}`)[0];
  return row === undefined ? null : (row.mc as string | null);
}

function listsCountry(stored: string | null, country: string): boolean {
  if (stored === null) return true;
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) && parsed.includes(country);
  } catch {
    return false;
  }
}

function legB(res: HostResponse): Record<string, unknown>[] {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map((o) => idOf(o));
  const cheapest = recEntry(rec, "cheapest");
  const cheapestId = idOf(cheapest);
  const allListNz = ids.every((id) => id !== null && listsCountry(marketCountries(id), "NZ"));
  check("RA-678b",
    res.status === 200 && res.json?.success === true &&
      options.length >= 1 && options.length <= 5 &&
      !ids.includes(AU_ID) &&
      cheapestId === NZ_ID && cheapest?.dataVintage === "2026" &&
      cheapest?.publisherName === "Kereru Power" &&
      rec?.deliveryCountry === "NZ" && allListNz,
    `deliveryCountry NZ: ${summary(res)}; options=${ids.join(",")} cheapest=${cheapestId} ` +
      `vintage=${JSON.stringify(cheapest?.dataVintage)} publisher=${JSON.stringify(cheapest?.publisherName)} ` +
      `everyOptionListsNz=${allListNz}`);
  return options;
}

/** RA-678c — aged custodian prices are withheld where Kereru Power competes. */
function legC(res: HostResponse): Record<string, unknown>[] {
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const hidden = options.filter((o) => o.priceOnRequest === true);
  const custodians = hidden.filter(
    (o) => o.publisherOrgId === OPERATOR_ORG_ID && o.dataVintage === "2019-2020",
  );
  const sample = custodians[0];
  const sampleKeys = sample === undefined ? [] : Object.keys(sample);
  const systemKeys = sample === undefined ? [] : Object.keys(asObject(sample.system) ?? {});
  const noPriceKeys = sampleKeys.every((key) => !PRICE_KEYS.includes(key));
  const noSystemPrice = !systemKeys.includes("totalPrice") && !systemKeys.includes("currencyType");
  const cheapest = recEntry(rec, "cheapest");
  const smallest = recEntry(rec, "smallest");
  // DV-1 (EBATT-709): smallest is the least-footprint row over every feasible row, so it may now be
  // a custodian — but then it must be a withheld (price-on-request) custodian, never a priced one.
  const smallestOk =
    smallest === null ||
    smallest.publisherOrgId !== OPERATOR_ORG_ID ||
    (smallest.priceOnRequest === true && withholdsPrice(smallest));
  check("RA-678c",
    res.status === 200 && custodians.length >= 1 && noPriceKeys && noSystemPrice &&
      cheapest?.publisherOrgId !== OPERATOR_ORG_ID && smallestOk,
    `deliveryCountry NZ: ${summary(res)}; priceOnRequest=${hidden.length} custodianHidden=${custodians.length} ` +
      `noPriceKeys=${noPriceKeys} noSystemPrice=${noSystemPrice} ` +
      `cheapest.publisher=${JSON.stringify(cheapest?.publisherOrgId)} ` +
      `smallest.publisher=${JSON.stringify(smallest?.publisherOrgId)} ` +
      `smallestWithholdsPrice=${smallest === null ? "n/a" : withholdsPrice(smallest)}`);
  return options;
}

/** RA-678d — no competing publisher for AU: aged custodian prices are still withheld (OD-37). */
async function legD(): Promise<Record<string, unknown>[]> {
  runSqlite(`DELETE FROM dc_systems WHERE id = ${AU_ID}`);
  // json_each would throw on a malformed market_countries value; read one as [] like the
  // product SQL (queries.ts MARKET_JSON) so a bad row cannot abort the probe.
  const competing = runSqlite(`SELECT d.id FROM dc_systems d
    JOIN organisations o ON o.id = d.publisher_org_id
    WHERE d.status = 'published' AND o.status = 'active' AND d.publisher_org_id != ${lit(OPERATOR_ORG_ID)}
      AND d.market_countries IS NOT NULL
      AND EXISTS (SELECT 1 FROM json_each(
        CASE WHEN json_valid(d.market_countries) THEN d.market_countries ELSE '[]' END) j
        WHERE j.value = 'AU')`);
  if (competing.length > 0) {
    check("RA-678d", false,
      `precondition failed: ${competing.length} published active non-custodian row(s) list AU: ${clip(competing)}`);
    return [];
  }
  const res = await recommend({ ...RECOMMEND_BODY, deliveryCountry: "AU" });
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  const ids = options.map((o) => idOf(o));
  const allWithheld = options.length > 0 && options.every(
    (o) =>
      o.priceOnRequest === true &&
      o.dataVintage === "2019-2020" &&
      o.publisherOrgId === OPERATOR_ORG_ID &&
      withholdsPrice(o),
  );
  const detail = options.map((o) => `${idOf(o)}/${String(o.dataVintage)}`).join(",");
  const smallest = recEntry(rec, "smallest");
  const smallestOk =
    smallest !== null &&
    smallest.publisherOrgId === OPERATOR_ORG_ID &&
    smallest.dataVintage === "2019-2020" &&
    smallest.priceOnRequest === true &&
    withholdsPrice(smallest);
  check("RA-678d",
    res.status === 200 && res.json?.success === true &&
      recEntry(rec, "cheapest") === null && smallestOk &&
      options.length >= 1 && options.length <= 5 && allWithheld &&
      !ids.includes(NZ_ID),
    `deliveryCountry AU (no competitor): ${summary(res)}; cheapest=${idOf(recEntry(rec, "cheapest"))} ` +
      `smallest=${idOf(smallest)} smallestVintage=${JSON.stringify(smallest?.dataVintage)} ` +
      `smallestWithholdsPrice=${smallest === null ? "n/a" : withholdsPrice(smallest)} ` +
      `options=[${detail}] ` +
      `allWithheld=${allWithheld} includesNz=${ids.includes(NZ_ID)}`);
  return options;
}

/**
 * RA-678g — the wizard's Auckland body: delivery + deliveryCountry "NZ".
 * `configurator-form.test.ts` pins `buildRecommendBody` for `nz-auckland` to the
 * same delivery + deliveryCountry shape. The calculation differs (this probe
 * keeps its own 48 V body so the seeded fixtures stay feasible).
 */
async function legG(): Promise<Record<string, unknown>[]> {
  const res = await recommend({
    ...RECOMMEND_BODY,
    delivery: { latitudeDeg: -36.8485, longitudeDeg: 174.7633 },
    deliveryCountry: "NZ",
  });
  const rec = recommendationOf(res);
  const options = optionsOf(res);
  check("RA-678g",
    res.status === 200 && res.json?.success === true &&
      rec?.deliveryEstimated === true &&
      idOf(recEntry(rec, "cheapest")) === NZ_ID &&
      rec?.deliveryCountry === "NZ" &&
      options.length >= 1 && options.length <= 5,
    `Auckland wizard body: ${summary(res)}; deliveryEstimated=${JSON.stringify(rec?.deliveryEstimated)} ` +
      `cheapest=${idOf(recEntry(rec, "cheapest"))} deliveryCountry=${JSON.stringify(rec?.deliveryCountry)} ` +
      `options=${options.length}`);
  return options;
}

/** RA-678e — every option names its publisher and review status. */
function legE(legs: Record<string, unknown>[][]): void {
  const all = legs.flat();
  const bad = all.filter(
    (o) => typeof o.publisherName !== "string" || !REVIEW_STATUSES.includes(String(o.reviewStatus)),
  );
  check("RA-678e",
    all.length > 0 && bad.length === 0,
    `${all.length} option(s) across a–d; missing/unknown publisher or reviewStatus: ${clip(bad.map((o) => ({
      publisherName: o.publisherName, reviewStatus: o.reviewStatus, id: idOf(o),
    })))}`);
}

/** RA-678f — a malformed country is a 400 contract error, never a 500. */
async function legF(): Promise<void> {
  const details: string[] = [];
  let ok = true;
  for (const bad of ["nz", "NZL"]) {
    const res = await recommend({ ...RECOMMEND_BODY, deliveryCountry: bad });
    const err = asObject(res.json?.error);
    const thisOk = res.status === 400 && err?.type === "validation_error";
    ok = ok && thisOk;
    details.push(`${JSON.stringify(bad)}→${res.status} ${JSON.stringify(err?.type)}`);
  }
  check("RA-678f", ok, `invalid deliveryCountry: ${details.join(", ")}`);
}

/**
 * RA-678h — the configurator page is server-rendered and names both vintage
 * sources (operator catalogue and per-row publisher vintage), and no longer
 * carries the single-vintage sentence.
 */
async function legH(): Promise<void> {
  const res = await call({ method: "GET", path: PAGE_PATH });
  const missing = PAGE_VINTAGE_MARKERS.filter((m) => !res.raw.includes(m));
  const old = res.raw.includes(OLD_PAGE_SENTENCE);
  check("RA-678h",
    res.status === 200 && missing.length === 0 && !old,
    `GET ${PAGE_PATH}: ${res.status}; missing=${clip(missing)}; oldSingleVintageSentence=${old}`);
}

async function main(): Promise<void> {
  await preflight();
  seedSession();
  try {
    const baseline = await recommend(RECOMMEND_BODY);
    const requirement = asObject(resultBody(baseline).requirement);
    const reqAmps = finiteOrNull(requirement?.optimumChargerContinuousRatingA);
    const reqAh = finiteOrNull(requirement?.optimumBatteryCapacityAh);
    if (baseline.status !== 200 || reqAmps === null || reqAh === null) {
      throw new Error(
        `first country-less recommend did not return the requirement thresholds: ${summary(baseline)}`,
      );
    }
    const amps = Math.ceil(2 * reqAmps);
    const ah = Math.ceil(2 * reqAh);
    seedCatalog(amps, ah);
    console.log(`EBATT-678 seeded ${USER678.email} (Host ${HOST}) and rows ${FIXTURE_IDS.join("/")} ` +
      `at ${amps} A / ${ah} Ah; BASE_URL=${BASE_URL}`);
    const a = legA(await recommend(RECOMMEND_BODY));
    const nz = await recommend({ ...RECOMMEND_BODY, deliveryCountry: "NZ" });
    const b = legB(nz);
    const c = legC(nz);
    const d = await legD();
    const g = await legG();
    legE([a, b, c, d, g]);
    await legF();
    await legH();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-678: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-678: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-678 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
