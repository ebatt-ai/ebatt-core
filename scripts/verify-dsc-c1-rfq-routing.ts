/**
 * EBATT-679 (MT-C1-S4B) §8.A Runtime Acceptance — publisher-addressed RFQ from a picked standard
 * system. Sprint 2 shipped legs RA-679a–d; Sprint 3 added e–h (publisher_routed match and submit).
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0094 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`), then apply the
 * fictional test tenant fixture
 * (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-c1-rfq-routing
 *
 * Launch routes-stripped (as scripts/verify-mt-p1a-quotes.ts documents): a bare `npm run preview`
 * keeps the production `routes`, fixes the simulated Host to ebatt.ai and turns the Kereru leg
 * into a 401.
 *
 * Fixtures (ids prefixed `ra679-`, every user verified/active/`@e2e.invalid`):
 *   BUYER   tenant `ebatt`, personal org `org_u_ra679-buyer` (owner/all), session acting as it.
 *           Without the org and membership the create stores a NULL org_id and RA-679d would
 *           answer 409 `buyer_org_missing` (A16).
 *   SELLER  tenant `kereru`, `org_kereru` owner/team, session acting as `org_kereru`.
 *   dc_systems 679001 `RA679-PB` org_kereru v2 published; 679002 `RA679-WD` org_kereru v1
 *           withdrawn; 679003 `RA679-CU` org_ebatt (custodian) v1 published (`market_countries` NULL).
 *   VENDOR  manufacturer `RA679-Vendor` (dc_system) with an active, RFQ-accepting profile: an
 *           eligible platform match for every DCSC RFQ, so its absence on e/f means something.
 *   RFQs    `ra679-rfq-sp` submitted with one `selected_publisher` invitation for org_kereru
 *           (seeded directly: nothing writes that reason before Sprint 3); `ra679-rfq-none`
 *           submitted with no invitation (control).
 *
 * Legs (each prints `PASS  RA-679x  [Host …] …`; exit 1 on any FAIL):
 *   RA-679a  BUYER POST /api/v1/quotes {dcsc_configurator, standardSystemId 679001,
 *            standardSystemVersion 99} [ebatt.ai] → 201; D1 standard_system_id 679001,
 *            standard_system_version 2 (not 99), org_id org_u_ra679-buyer; result carries 679001/2.
 *   RA-679b  withdrawn id 679002 → 400 validation_error; unknown id 679999 → 400; no rows created.
 *   RA-679c  sourceType manual + id 679001 → 400 validation_error; no row created.
 *   RA-679d  SELLER POST /api/v1/quotes/from-rfq on ra679-rfq-sp [kereru.example] → 201 and the
 *            invitation reads `accepted`; the same POST on ra679-rfq-none → 404 (falsifier: without
 *            the selected_publisher widening the first call is 404 too).
 *   RA-679e  BUYER creates a DCSC RFQ on 679001 and POSTs …/match [ebatt.ai] → 200,
 *            routing.mode publisher_routed, publisherName Kereru Power, no matches although VENDOR is
 *            eligible, filtersSummary names Kereru Power.
 *   RA-679f  BUYER submits that RFQ → routingMode publisher_routed, invitationsCreated 1,
 *            manufacturersNotified 0 (no junction row, so no manufacturer to email); D1 one
 *            rfq_invitations row (org_kereru, prime,
 *            selected_publisher, pending), zero junction rows. A15: SELLER GET
 *            /api/v1/rfq-invitations [kereru.example] lists it with reason selected_publisher.
 *   RA-679g  SELLER POST /api/v1/quotes/from-rfq on that RFQ [kereru.example] → 201 and the
 *            invitation reads `accepted` (create → route → authorise, end to end).
 *   RA-679h  BUYER creates on custodian 679003 and submits → routingMode platform, zero
 *            invitations, VENDOR among the junction rows (junction rows = manufacturersMatched).
 *
 * A16: runSqlite cannot bind, so every interpolated value passes `lit()`
 * (`/^[A-Za-z0-9@._-]{1,128}$/`); anything with a space is a fixed SQL literal in the template.
 *
 * Requests use `node:http` `request()` (WHATWG fetch cannot set Host). Fixtures are
 * delete-then-insert and removed in `finally`, including every `quote_requests` row the probe's
 * POSTs create (matched by `user_id`) and every quote built from the fixture RFQs.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { DCSC_RFQ_SOURCE } from "./lib/rfq-premises";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const HOST = "ebatt.ai";
const KERERU_HOST = "kereru.example";
const QUOTES_PATH = "/api/v1/quotes";
const FROM_RFQ_PATH = "/api/v1/quotes/from-rfq";
/** EBATT-766: premise-complete source data for every dcsc_configurator create (not RA-679c). */
const DCSC_SOURCE_JSON = JSON.stringify(DCSC_RFQ_SOURCE);
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, session tokens). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-679-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ORG = "org_kereru";
const EBATT_ORG = "org_ebatt";

const BUYER = "ra679-buyer";
const SELLER = "ra679-seller";
const USER_IDS = [BUYER, SELLER];
const BUYER_ORG = `org_u_${BUYER}`;
const BUYER_SESSION = "ra679-buyer-ebatt-session";
const SELLER_SESSION = "ra679-seller-kereru-session";

const PUBLISHED_ID = 679001;
const PUBLISHED_VERSION = 2;
const WITHDRAWN_ID = 679002;
const CUSTODIAN_ID = 679003;
const UNKNOWN_ID = 679999;
const SYSTEM_IDS = [PUBLISHED_ID, WITHDRAWN_ID, CUSTODIAN_ID];
/** An eligible dc_system vendor, so a missing platform match on the publisher path is meaningful. */
const VENDOR_NAME = "RA679-Vendor";
const PUBLISHER_NAME = "Kereru Power";
/** A client-sent version the server must ignore (RA-679a). */
const CLIENT_VERSION = 99;

const RFQ_SP = "ra679-rfq-sp";
const RFQ_NONE = "ra679-rfq-none";
const RFQ_IDS = [RFQ_SP, RFQ_NONE];

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idsSql = (): string => USER_IDS.map(lit).join(", ");
const rfqsSql = (): string => RFQ_IDS.map(lit).join(", ");
const systemsSql = (): string => SYSTEM_IDS.join(", ");

/** Columns 0063 requires NOT NULL plus 0090's publisher/version/status (verify-dsc-c1-market.ts). */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries";

function catalogTuple(opts: {
  id: number; systemCode: string; version: number; status: string; publisherOrgId?: string;
}): string {
  return `(${opts.id}, 48, 100, 500, 2100, 800, 800, 'RA679 enclosure',
   2100, 1200, 800, 'RA679 enclosure', 3, 3, 100, 'Kereru Power', 'New Zealand',
   '-36.848500, 174.763300', 1000, 'USD', 'unreviewed', '2026',
   ${lit(opts.publisherOrgId ?? KERERU_ORG)}, ${lit(opts.systemCode)}, ${opts.version}, ${lit(opts.status)}, NULL)`;
}

/** Child-first removal of every fixture row and everything the probe's POSTs create. */
function deleteSql(): string {
  return `PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()})));
DELETE FROM quotes WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}));
DELETE FROM quote_requests WHERE user_id IN (${idsSql()}) OR id IN (${rfqsSql()});
DELETE FROM dc_systems WHERE id IN (${systemsSql()});
DELETE FROM quote_request_manufacturers WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)});
DELETE FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};
DELETE FROM memberships WHERE user_id IN (${idsSql()});
DELETE FROM user_sessions WHERE user_id IN (${idsSql()});
DELETE FROM organisations WHERE id = ${lit(BUYER_ORG)};
DELETE FROM users WHERE id IN (${idsSql()});`;
}

function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${lit(BUYER)}, ${lit(`${BUYER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '679', 'active', 'ebatt', 'user'),
  (${lit(SELLER)}, ${lit(`${SELLER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '679', 'active', 'kereru', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(BUYER_ORG)}, ${lit(BUYER_ORG)}, 'personal', 'RA679 Buyer workspace', ${lit(BUYER)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(BUYER)}, ${lit(BUYER_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(SELLER)}, ${lit(KERERU_ORG)}, 'owner', 'team', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(BUYER_SESSION)}, ${lit(BUYER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(BUYER_ORG)}),
  (${lit(SELLER_SESSION)}, ${lit(SELLER)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(KERERU_ORG)});
INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
  ${catalogTuple({ id: PUBLISHED_ID, systemCode: "RA679-PB", version: PUBLISHED_VERSION, status: "published" })},
  ${catalogTuple({ id: WITHDRAWN_ID, systemCode: "RA679-WD", version: 1, status: "withdrawn" })},
  ${catalogTuple({ id: CUSTODIAN_ID, systemCode: "RA679-CU", version: 1, status: "published", publisherOrgId: EBATT_ORG })};
INSERT INTO manufacturers (name, country, vendor_type) VALUES (${lit(VENDOR_NAME)}, 'NZ', 'dc_system');
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status)
  SELECT id, 1, 'active' FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, org_id, delivery_country, created_at, updated_at)
VALUES
  (${lit(RFQ_SP)}, ${lit(BUYER)}, ${lit(RFQ_SP)}, 'dcsc_configurator', 1, 'submitted', ${lit(BUYER_ORG)}, 'Australia', unixepoch(), unixepoch()),
  (${lit(RFQ_NONE)}, ${lit(BUYER)}, ${lit(RFQ_NONE)}, 'dcsc_configurator', 1, 'submitted', ${lit(BUYER_ORG)}, 'Australia', unixepoch(), unixepoch());
INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
VALUES (${lit(`inv-${RFQ_SP}`)}, ${lit(RFQ_SP)}, ${lit(KERERU_ORG)}, 'prime', 'selected_publisher', 'pending');`);
}

function cleanup(): void {
  runSqlite(deleteSql());
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview is not
 * migrated or not answering. The reachability check is hostless, so an unauthenticated quote
 * list must be 401.
 */
async function preflight(): Promise<void> {
  const FIXTURE = "apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
  const migrate = "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
  for (const domain of [HOST, KERERU_HOST]) {
    if (runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(domain)}`).length !== 1) {
      throw new Error(`local D1 has no tenants row for domain ${domain} — ${domain === KERERU_HOST ? FIXTURE : migrate}`);
    }
  }
  for (const org of [KERERU_ORG, EBATT_ORG]) {
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${lit(org)}`).length !== 1) {
      throw new Error(`local D1 has no ${org} organisation${org === KERERU_ORG ? "" : " (0086)"} — ${org === KERERU_ORG ? FIXTURE : migrate}`);
    }
  }
  const standardColumn = runSqlite(
    "SELECT COUNT(*) AS n FROM pragma_table_info('quote_requests') WHERE name = 'standard_system_id'",
  )[0]?.n;
  if (standardColumn !== 1) {
    throw new Error(`local D1 not migrated through 0094 (quote_requests.standard_system_id missing) — ${migrate}`);
  }
  const catalogColumns = runSqlite(
    "SELECT COUNT(*) AS n FROM pragma_table_info('dc_systems') WHERE name IN ('publisher_org_id', 'version', 'status')",
  )[0]?.n;
  if (catalogColumns !== 3) {
    throw new Error(`local D1 not migrated through 0090 (dc_systems publisher columns missing) — ${migrate}`);
  }
  const res = await probeFetch(`${BASE_URL}${QUOTES_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-679 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${QUOTES_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS, "accept-encoding": "identity", host, connection: "close",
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
        resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-679 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string, host: string = HOST): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${host}] — ${detail}`);
  if (!ok) failures.push(name);
}
const cookieFor = (id: string): string => `${NAME}=${id}`;
const resultOf = (r: HostResponse): Record<string, unknown> | null =>
  (r.json?.result as Record<string, unknown> | null | undefined) ?? null;
const errorTypeOf = (r: HostResponse): unknown =>
  (r.json?.error as { type?: unknown } | null | undefined)?.type;
const rowOf = (sql: string): Record<string, unknown> | undefined => runSqlite(sql)[0];
/** Rows with a given title owned by the buyer (titles are SQL_SAFE). */
const titledRows = (title: string): number =>
  Number(rowOf(`SELECT COUNT(*) AS n FROM quote_requests WHERE user_id = ${lit(BUYER)} AND title = ${lit(title)}`)?.n);

function buyerCreate(body: Record<string, unknown>): Promise<HostResponse> {
  return call(QUOTES_PATH, HOST, { method: "POST", body, cookie: cookieFor(BUYER_SESSION) });
}

/** RA-679a: the server resolves the published row and stores its own version. */
async function resolvedCreateLeg(): Promise<void> {
  const res = await buyerCreate({
    title: "ra679-a", sourceType: "dcsc_configurator",
    standardSystemId: PUBLISHED_ID, standardSystemVersion: CLIENT_VERSION,
    sourceDataJson: DCSC_SOURCE_JSON,
  });
  const result = resultOf(res);
  const id = typeof result?.id === "string" ? result.id : null;
  const row = id === null ? undefined : rowOf(
    `SELECT standard_system_id AS sid, standard_system_version AS sv, org_id AS org FROM quote_requests WHERE id = ${lit(id)}`,
  );
  const ok = res.status === HTTP_CREATED && id !== null &&
    row?.sid === PUBLISHED_ID && row?.sv === PUBLISHED_VERSION && row?.org === BUYER_ORG &&
    result?.standardSystemId === PUBLISHED_ID && result?.standardSystemVersion === PUBLISHED_VERSION;
  check("RA-679a", ok,
    `POST status ${res.status}, D1 standard_system_id ${String(row?.sid)} version ${String(row?.sv)} ` +
    `(client sent ${CLIENT_VERSION}), org_id ${String(row?.org)}; result ${String(result?.standardSystemId)}/` +
    `${String(result?.standardSystemVersion)}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-679b: a withdrawn or unknown id is refused with 400 and creates nothing. */
async function hiddenSystemLeg(): Promise<void> {
  const withdrawn = await buyerCreate({
    title: "ra679-b-withdrawn", sourceType: "dcsc_configurator", standardSystemId: WITHDRAWN_ID,
    sourceDataJson: DCSC_SOURCE_JSON,
  });
  const unknown = await buyerCreate({
    title: "ra679-b-unknown", sourceType: "dcsc_configurator", standardSystemId: UNKNOWN_ID,
    sourceDataJson: DCSC_SOURCE_JSON,
  });
  const created = titledRows("ra679-b-withdrawn") + titledRows("ra679-b-unknown");
  const ok = withdrawn.status === HTTP_BAD_REQUEST && errorTypeOf(withdrawn) === "validation_error" &&
    unknown.status === HTTP_BAD_REQUEST && errorTypeOf(unknown) === "validation_error" && created === 0;
  check("RA-679b", ok,
    `withdrawn ${withdrawn.status} ${String(errorTypeOf(withdrawn))}; unknown ${unknown.status} ` +
    `${String(errorTypeOf(unknown))}; D1 rows created ${created}` +
    (ok ? "" : `; body ${clip(withdrawn.raw)} / ${clip(unknown.raw)}`));
}

/** RA-679c: a standard system on a non-DCSC source type is refused with 400 and creates nothing. */
async function manualSourceLeg(): Promise<void> {
  const res = await buyerCreate({
    title: "ra679-c-manual", sourceType: "manual", standardSystemId: PUBLISHED_ID,
  });
  const created = titledRows("ra679-c-manual");
  const ok = res.status === HTTP_BAD_REQUEST && errorTypeOf(res) === "validation_error" && created === 0;
  check("RA-679c", ok,
    `manual POST ${res.status} ${String(errorTypeOf(res))}; D1 rows created ${created}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

function fromRfq(rfqId: string): Promise<HostResponse> {
  return call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER_SESSION),
    body: {
      rfqId, marketId: "AU", validUntil: "2030-01-31",
      lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }],
    },
  });
}

/** RA-679d: a selected_publisher invitee builds a quote; with no invitation the RFQ is 404. */
async function selectedPublisherLeg(): Promise<void> {
  const invited = await fromRfq(RFQ_SP);
  const invitation = rowOf(
    `SELECT status FROM rfq_invitations WHERE rfq_id = ${lit(RFQ_SP)} AND invitee_org_id = ${lit(KERERU_ORG)}`,
  );
  const control = await fromRfq(RFQ_NONE);
  const ok = invited.status === HTTP_CREATED && invitation?.status === "accepted" &&
    control.status === HTTP_NOT_FOUND;
  check("RA-679d", ok,
    `SELLER from-rfq ${RFQ_SP} ${invited.status}, invitation ${String(invitation?.status)}; ` +
    `${RFQ_NONE} ${control.status}` + (ok ? "" : `; body ${clip(invited.raw)} / ${clip(control.raw)}`),
    KERERU_HOST);
}

const vendorId = (): number =>
  Number(rowOf(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`)?.id);
const countOf = (sql: string): number => Number(rowOf(sql)?.n);

/** A buyer-created DCSC RFQ on one standard system; null when the create did not answer 201. */
async function createOn(title: string, standardSystemId: number): Promise<string | null> {
  const res = await buyerCreate({
    title, sourceType: "dcsc_configurator", standardSystemId, sourceDataJson: DCSC_SOURCE_JSON,
  });
  const id = resultOf(res)?.id;
  if (res.status !== HTTP_CREATED || typeof id !== "string") {
    check(`create ${title}`, false, `POST status ${res.status}; body ${clip(res.raw)}`);
    return null;
  }
  return id;
}

function buyerPost(path: string): Promise<HostResponse> {
  return call(path, HOST, { method: "POST", body: {}, cookie: cookieFor(BUYER_SESSION) });
}

/** RA-679e: the match preview routes to the publisher and lists no manufacturer. */
async function publisherMatchLeg(rfqId: string): Promise<void> {
  const res = await buyerPost(`${QUOTES_PATH}/${rfqId}/match`);
  const result = resultOf(res);
  const routing = result?.routing as Record<string, unknown> | undefined;
  const matches = Array.isArray(result?.matches) ? result.matches : null;
  const summary = typeof result?.filtersSummary === "string" ? result.filtersSummary : "";
  const ok = res.status === HTTP_OK && routing?.mode === "publisher_routed" &&
    routing?.publisherName === PUBLISHER_NAME && matches !== null && matches.length === 0 &&
    summary.includes(PUBLISHER_NAME) && Number.isInteger(vendorId());
  check("RA-679e", ok,
    `match ${res.status}, mode ${String(routing?.mode)}, publisherName ${String(routing?.publisherName)}, ` +
    `matches ${matches?.length ?? "n/a"} (VENDOR ${vendorId()} eligible), summary "${clip(summary)}"` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-679f + A15: submit writes one selected_publisher invitation and the seller inbox lists it. */
async function publisherSubmitLeg(rfqId: string): Promise<void> {
  const res = await buyerPost(`${QUOTES_PATH}/${rfqId}/submit`);
  const result = resultOf(res);
  const invitations = runSqlite(
    `SELECT invitee_org_id AS org, role, reason, status FROM rfq_invitations WHERE rfq_id = ${lit(rfqId)}`,
  );
  const junction = countOf(
    `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${lit(rfqId)}`,
  );
  const inv = invitations[0];
  const ok = res.status === HTTP_OK && result?.routingMode === "publisher_routed" &&
    result?.invitationsCreated === 1 && result?.manufacturersNotified === 0 &&
    invitations.length === 1 && inv?.org === KERERU_ORG && inv?.role === "prime" &&
    inv?.reason === "selected_publisher" && inv?.status === "pending" && junction === 0;
  check("RA-679f", ok,
    `submit ${res.status}, routingMode ${String(result?.routingMode)}, invitationsCreated ` +
    `${String(result?.invitationsCreated)}, manufacturersNotified ${String(result?.manufacturersNotified)}; ` +
    `D1 invitations ${invitations.length} (${String(inv?.org)}/${String(inv?.role)}/${String(inv?.reason)}/` +
    `${String(inv?.status)}), junction rows ${junction}` + (ok ? "" : `; body ${clip(res.raw)}`));

  const inbox = await call("/api/v1/rfq-invitations", KERERU_HOST, { cookie: cookieFor(SELLER_SESSION) });
  const listed = resultOf(inbox)?.invitations;
  const entry = Array.isArray(listed)
    ? (listed as Array<Record<string, unknown>>).find((i) => i.rfqId === rfqId)
    : undefined;
  const inboxOk = inbox.status === HTTP_OK && entry?.reason === "selected_publisher";
  check("RA-679f-inbox", inboxOk,
    `SELLER inbox ${inbox.status}, entry for ${rfqId}: ${entry ? `reason ${String(entry.reason)}` : "absent"}` +
    (inboxOk ? "" : `; body ${clip(inbox.raw)}`), KERERU_HOST);
}

/** RA-679g: the invited publisher builds a quote from the routed RFQ. */
async function publisherQuoteLeg(rfqId: string): Promise<void> {
  const res = await fromRfq(rfqId);
  const invitation = rowOf(
    `SELECT status FROM rfq_invitations WHERE rfq_id = ${lit(rfqId)} AND invitee_org_id = ${lit(KERERU_ORG)}`,
  );
  const ok = res.status === HTTP_CREATED && invitation?.status === "accepted";
  check("RA-679g", ok,
    `SELLER from-rfq ${res.status}, invitation ${String(invitation?.status)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-679h: a custodian (operator) row keeps platform matching and writes no invitation. */
async function custodianLeg(): Promise<void> {
  const rfqId = await createOn("ra679-h", CUSTODIAN_ID);
  if (rfqId === null) return;
  const res = await buyerPost(`${QUOTES_PATH}/${rfqId}/submit`);
  const result = resultOf(res);
  const invitations = countOf(`SELECT COUNT(*) AS n FROM rfq_invitations WHERE rfq_id = ${lit(rfqId)}`);
  const junction = runSqlite(
    `SELECT manufacturer_id AS m FROM quote_request_manufacturers WHERE quote_request_id = ${lit(rfqId)}`,
  ).map((r) => Number(r.m));
  const ok = res.status === HTTP_OK && result?.routingMode === "platform" &&
    result?.invitationsCreated === 0 && invitations === 0 && junction.includes(vendorId()) &&
    result?.manufacturersMatched === junction.length;
  check("RA-679h", ok,
    `submit ${res.status}, routingMode ${String(result?.routingMode)}, invitations ${invitations}, ` +
    `junction rows ${junction.length} (VENDOR ${vendorId()} ${junction.includes(vendorId()) ? "present" : "absent"}), ` +
    `manufacturersMatched ${String(result?.manufacturersMatched)}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-679e–g share one publisher-routed RFQ (one create keeps the probe under the limiter). */
async function publisherRoutedLegs(): Promise<void> {
  const rfqId = await createOn("ra679-e", PUBLISHED_ID);
  if (rfqId === null) return;
  await publisherMatchLeg(rfqId);
  await publisherSubmitLeg(rfqId);
  await publisherQuoteLeg(rfqId);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-679 seeded ${USER_IDS.length} users, ${BUYER_ORG}, ${SYSTEM_IDS.length} dc_systems rows, ` +
    `${VENDOR_NAME} and ${RFQ_IDS.length} RFQs; BASE_URL=${BASE_URL}`);
  try {
    await resolvedCreateLeg();
    await hiddenSystemLeg();
    await manualSourceLeg();
    await selectedPublisherLeg();
    await publisherRoutedLegs();
    await custodianLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-679: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-679: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-679  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
