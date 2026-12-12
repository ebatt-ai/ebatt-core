/**
 * EBATT-684 §8.A Runtime Acceptance — persisted escalation → derived RFQ. A published standard
 * system at an exact version becomes the project's DC origin; an equipment_rack RFQ on that project
 * stores the pair, keeps platform matching and writes one derived_from_publisher invitation the
 * publisher can accept.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0096 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`), then apply the
 * fictional test tenant fixture
 * (`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- tier-escalation
 *
 * Launch routes-stripped (as scripts/verify-mt-p1a-quotes.ts documents): a bare `npm run preview`
 * keeps the production `routes`, fixes the simulated Host to ebatt.ai and turns the Kereru legs
 * into a 401.
 *
 * Fixtures (ids prefixed `ra684-`, every user verified/active/`@e2e.invalid`). Project ids are UUIDs
 * because createQuoteRequestSchema.projectId is z.string().uuid(); the spec's labels ra684-p1/p2/p3
 * are P1/P2/P3 below.
 *   BUYER   tenant `ebatt`, personal org `org_u_ra684-buyer` (owner/all), session acting as it.
 *   SELLER  tenant `kereru`, `org_kereru` owner/team, session acting as `org_kereru`.
 *   OTHER   tenant `ebatt`, personal org `org_u_ra684-other`; owns P3 (no session).
 *   P1      BUYER's project, no studio selection, no DC result.
 *   P2      BUYER's project with a complete cabinet-mode studio selection.
 *   P3      OTHER's project.
 *   dc_systems 684001 `RA684-PB` org_kereru v2 published, manufacturer Eltek, charger_model
 *           '241122.105' (resolves to eltek-flatpack-s-48-1000-he); 684002 `RA684-WD` org_kereru v1
 *           withdrawn; 684003 `RA684-CU` org_ebatt (custodian) v1 published. created_at keeps its
 *           datetime('now') default so the A12 guard (routing.ts) holds for RFQs created later.
 *   VENDOR  manufacturer `RA684-Vendor` (dc_system) with an active, RFQ-accepting profile.
 *
 * Legs (each prints `PASS  RA-684x  [Host …] …`; exit 1 on any FAIL):
 *   RA-684a  BUYER escalates P1 to 684001 v2 → 200, origin {684001,2}, studioMode dc, charger ref.
 *   RA-684b  GET P1 → dcOrigin {684001,2}, dcSystemResult.choice cheapest; escalate P2, GET P2 →
 *            studioSelection.designMode dc, dcOrigin set.
 *   RA-684c  version 1 on 684001 → 409; withdrawn 684002 → 409; P1's D1 row byte-equal throughout.
 *   RA-684d  pick 684003 under standardSystemId 684001 → 400; P3 → 404; no cookie → 401.
 *   RA-684e  PATCH P2 {dcSystemResult} → 200; GET P2 → dcOrigin null.
 *   RA-684f  BUYER POST /api/v1/quotes {equipment_rack, projectId P1} → 201; D1 pair 684001/2.
 *   RA-684g  submit → platform, invitationsCreated 1, derivedPublisherName Kereru Power; D1 one
 *            (org_kereru, prime, derived_from_publisher, pending) row and VENDOR's junction row;
 *            SELLER inbox lists it with reason derived_from_publisher.
 *   RA-684h  SELLER POST /api/v1/quotes/from-rfq on it → 201; invitation accepted.
 *   RA-684i  equipment_rack RFQ on P2 (origin cleared) → NULL pair; submit → zero invitations.
 *   RA-684j  dcsc_configurator RFQ on 684001 → publisher_routed, one selected_publisher, no junction.
 *
 * runSqlite cannot bind, so every interpolated string value passes `lit()` (`/^[A-Za-z0-9@._-]{1,128}$/`);
 * the exceptions are numeric constants and the fixed P2_SELECTION JSON (no single quote, no input).
 * Requests use `node:http` `request()` (WHATWG fetch cannot set Host). Fixtures are
 * delete-then-insert and removed in `finally`, quote rows before project rows (0072 FK).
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
const PROJECTS_PATH = "/api/v1/projects";
const FROM_RFQ_PATH = "/api/v1/quotes/from-rfq";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, session tokens). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-684-probe", "x-forwarded-for": "127.0.0.1",
};

const KERERU_ORG = "org_kereru";
const EBATT_ORG = "org_ebatt";

const BUYER = "ra684-buyer";
const SELLER = "ra684-seller";
const OTHER = "ra684-other";
const USER_IDS = [BUYER, SELLER, OTHER];
const BUYER_ORG = `org_u_${BUYER}`;
const OTHER_ORG = `org_u_${OTHER}`;
const BUYER_SESSION = "ra684-buyer-ebatt-session";
const SELLER_SESSION = "ra684-seller-kereru-session";

/** ra684-p1 / -p2 / -p3 (UUIDs: the quote create schema requires one). */
const P1 = "68400001-0000-4000-8000-000000000001";
const P2 = "68400002-0000-4000-8000-000000000002";
const P3 = "68400003-0000-4000-8000-000000000003";
const PROJECT_IDS = [P1, P2, P3];

const PUBLISHED_ID = 684001;
const PUBLISHED_VERSION = 2;
const WITHDRAWN_ID = 684002;
const CUSTODIAN_ID = 684003;
const SYSTEM_IDS = [PUBLISHED_ID, WITHDRAWN_ID, CUSTODIAN_ID];
const CHARGER_COMPONENT_ID = "eltek-flatpack-s-48-1000-he";
const VENDOR_NAME = "RA684-Vendor";
const PUBLISHER_NAME = "Kereru Power";

/** P2's studio selection: complete and valid (studioSelectionSchema), cabinet mode. */
const P2_SELECTION = JSON.stringify({
  designMode: "cabinet", cabinetMode: "library", cabinetId: null, clearancePreset: "telecom_indoor",
  clearancesMm: { aboveTerminals: 100, rear: 100, side: 100, betweenBlocks: 100, shelfThickness: 100 },
  customCabinetMm: null, includeCharger: true, rackFrameId: null, seismicRequirement: null,
});

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idsSql = (): string => USER_IDS.map(lit).join(", ");
const projectsSql = (): string => PROJECT_IDS.map(lit).join(", ");
const systemsSql = (): string => SYSTEM_IDS.join(", ");

/** Columns 0063 requires NOT NULL, 0090's publisher/version/status and its product model columns. */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries, " +
  "manufacturer_id, battery_model, charger_model";

/** `eltek` names the Eltek manufacturer and the Flatpack S charger model (fixed SQL literals). */
function catalogTuple(opts: {
  id: number; systemCode: string; version: number; status: string; publisherOrgId?: string; eltek?: boolean;
}): string {
  const product = opts.eltek
    ? "(SELECT id FROM manufacturers WHERE name = 'Eltek'), NULL, '241122.105'"
    : "NULL, NULL, NULL";
  return `(${opts.id}, 48, 50, 500, 2100, 800, 800, 'RA684 enclosure',
   2100, 1200, 800, 'RA684 enclosure', 3, 3, 100, 'Kereru Power', 'New Zealand',
   '-36.848500, 174.763300', 1000, 'USD', 'unreviewed', '2026',
   ${lit(opts.publisherOrgId ?? KERERU_ORG)}, ${lit(opts.systemCode)}, ${opts.version}, ${lit(opts.status)}, NULL,
   ${product})`;
}

/** Child-first removal of every fixture row and everything the probe's requests create. */
function deleteSql(): string {
  const rfqs = `SELECT id FROM quote_requests WHERE user_id IN (${idsSql()}) OR project_id IN (${projectsSql()})`;
  return `PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE rfq_id IN (${rfqs}));
DELETE FROM quotes WHERE rfq_id IN (${rfqs});
DELETE FROM rfq_invitations WHERE rfq_id IN (${rfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${rfqs});
DELETE FROM quote_requests WHERE id IN (${rfqs});
DELETE FROM project_contexts WHERE id IN (${projectsSql()});
DELETE FROM dc_systems WHERE id IN (${systemsSql()});
DELETE FROM quote_request_manufacturers WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)});
DELETE FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};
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
  (${lit(BUYER)}, ${lit(`${BUYER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '684', 'active', 'ebatt', 'user'),
  (${lit(SELLER)}, ${lit(`${SELLER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '684', 'active', 'kereru', 'user'),
  (${lit(OTHER)}, ${lit(`${OTHER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '684', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${lit(BUYER_ORG)}, ${lit(BUYER_ORG)}, 'personal', 'RA684 Buyer workspace', ${lit(BUYER)}),
  (${lit(OTHER_ORG)}, ${lit(OTHER_ORG)}, 'personal', 'RA684 Other workspace', ${lit(OTHER)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(BUYER)}, ${lit(BUYER_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(OTHER)}, ${lit(OTHER_ORG)}, 'owner', 'all', 1, 'signup'),
  (${lit(SELLER)}, ${lit(KERERU_ORG)}, 'owner', 'team', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${lit(BUYER_SESSION)}, ${lit(BUYER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(BUYER_ORG)}),
  (${lit(SELLER_SESSION)}, ${lit(SELLER)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${lit(KERERU_ORG)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, org_id, studio_selection_json, dc_system_result_json)
VALUES
  (${lit(P1)}, 'ebatt', ${lit(BUYER)}, 'RA684 P1', 'battery', ${lit(BUYER_ORG)}, NULL, NULL),
  (${lit(P2)}, 'ebatt', ${lit(BUYER)}, 'RA684 P2', 'battery', ${lit(BUYER_ORG)}, '${P2_SELECTION}', NULL),
  (${lit(P3)}, 'ebatt', ${lit(OTHER)}, 'RA684 P3', 'battery', ${lit(OTHER_ORG)}, NULL, NULL);
INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
  ${catalogTuple({ id: PUBLISHED_ID, systemCode: "RA684-PB", version: PUBLISHED_VERSION, status: "published", eltek: true })},
  ${catalogTuple({ id: WITHDRAWN_ID, systemCode: "RA684-WD", version: 1, status: "withdrawn" })},
  ${catalogTuple({ id: CUSTODIAN_ID, systemCode: "RA684-CU", version: 1, status: "published", publisherOrgId: EBATT_ORG })};
INSERT INTO manufacturers (name, country, vendor_type) VALUES (${lit(VENDOR_NAME)}, 'NZ', 'dc_system');
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status)
  SELECT id, 1, 'active' FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};`);
}

function cleanup(): void {
  runSqlite(deleteSql());
}

const countOf = (sql: string): number => Number(runSqlite(sql)[0]?.n);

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
  if (countOf("SELECT COUNT(*) AS n FROM pragma_table_info('project_contexts') WHERE name = 'dc_origin_standard_system_id'") !== 1) {
    throw new Error(`local D1 not migrated through 0096 (project_contexts.dc_origin_standard_system_id missing) — ${migrate}`);
  }
  if (countOf("SELECT COUNT(*) AS n FROM pragma_table_info('quote_requests') WHERE name = 'standard_system_id'") !== 1) {
    throw new Error(`local D1 not migrated through 0094 (quote_requests.standard_system_id missing) — ${migrate}`);
  }
  const catalogColumns = countOf(
    "SELECT COUNT(*) AS n FROM pragma_table_info('dc_systems') WHERE name IN " +
    "('publisher_org_id', 'version', 'status', 'manufacturer_id', 'battery_model', 'charger_model')",
  );
  if (catalogColumns !== 6) {
    throw new Error(`local D1 not migrated through 0090 (dc_systems publisher/model columns missing) — ${migrate}`);
  }
  if (countOf("SELECT COUNT(*) AS n FROM manufacturers WHERE name = 'Eltek'") !== 1 ||
    countOf(`SELECT COUNT(*) AS n FROM power_components WHERE id = ${lit(CHARGER_COMPONENT_ID)}`) !== 1) {
    throw new Error(`local D1 has no Eltek manufacturer or ${CHARGER_COMPONENT_ID} row (0080) — ${migrate}`);
  }
  const res = await probeFetch(`${BASE_URL}${QUOTES_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-684 preview reachability (hostless)" });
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
      req.destroy(new Error(`EBATT-684 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : String(JSON.stringify(v)); // undefined → "undefined"
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string, host: string = HOST): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  [Host ${host}] — ${detail}`);
  if (!ok) failures.push(name);
}
type Json = Record<string, unknown>;
const cookieFor = (id: string): string => `${NAME}=${id}`;
const resultOf = (r: HostResponse): Json | null => (r.json?.result as Json | null | undefined) ?? null;
const errorTypeOf = (r: HostResponse): unknown => (r.json?.error as { type?: unknown } | null | undefined)?.type;
const rowOf = (sql: string): Json | undefined => runSqlite(sql)[0];
const sameOrigin = (o: unknown): boolean =>
  (o as Json | null)?.standardSystemId === PUBLISHED_ID && (o as Json | null)?.version === PUBLISHED_VERSION;

function buyer(path: string, method = "GET", body?: unknown, cookie: string | undefined = cookieFor(BUYER_SESSION)): Promise<HostResponse> {
  return call(path, HOST, { method, body, cookie });
}

/** An escalation body; `pickId`/`pickVersion` let a leg send a mismatched or version-less pick. */
function escalationBody(id: number, version: number, pickId = id, pickVersion: number | undefined = version): Json {
  const system = {
    id: pickId, batteryVoltage: 48, chargerAmps: 50, batteryCapacityAmpHours: 500,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 800, chargerEnclosureDepthMm: 800,
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 800,
  };
  const cheapest = pickVersion === undefined ? { system } : { system, systemVersion: pickVersion };
  return {
    standardSystemId: id, version, choice: "cheapest",
    result: { requirement: {}, recommendation: { cheapest, smallest: null, candidateCount: 1 } },
    input: null,
  };
}

const escalate = (projectId: string, body: Json, cookie?: string): Promise<HostResponse> =>
  buyer(`${PROJECTS_PATH}/${projectId}/design/from-standard-system`, "POST", body, cookie);
const projectOf = async (projectId: string): Promise<{ res: HostResponse; project: Json | null }> => {
  const res = await buyer(`${PROJECTS_PATH}/${projectId}`);
  return { res, project: (resultOf(res)?.project as Json | undefined) ?? null };
};
const p1Row = (): string => JSON.stringify(rowOf(
  `SELECT dc_system_result_json AS r, dc_origin_standard_system_id AS i, dc_origin_standard_system_version AS v
     FROM project_contexts WHERE id = ${lit(P1)}`,
));

/** RA-684a: the escalation persists the origin and resolves the charger ref. */
async function escalateLeg(): Promise<void> {
  const res = await escalate(P1, escalationBody(PUBLISHED_ID, PUBLISHED_VERSION));
  const result = resultOf(res);
  const charger = (result?.productRefs as Json | undefined)?.charger as Json | null | undefined;
  const ok = res.status === HTTP_OK && sameOrigin(result?.origin) && result?.studioMode === "dc" &&
    charger?.componentId === CHARGER_COMPONENT_ID;
  check("RA-684a", ok,
    `escalate P1 ${res.status}, origin ${clip(result?.origin)}, studioMode ${String(result?.studioMode)}, ` +
    `charger ${String(charger?.componentId)}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-684b: the escalation survives a reload; a studio selection switches to DC mode. */
async function reloadLeg(): Promise<void> {
  const p1 = await projectOf(P1);
  const p1Ok = p1.res.status === HTTP_OK && sameOrigin(p1.project?.dcOrigin) &&
    (p1.project?.dcSystemResult as Json | null | undefined)?.choice === "cheapest";
  const esc = await escalate(P2, escalationBody(PUBLISHED_ID, PUBLISHED_VERSION));
  const p2 = await projectOf(P2);
  const mode = (p2.project?.studioSelection as Json | null | undefined)?.designMode;
  const ok = p1Ok && esc.status === HTTP_OK && p2.res.status === HTTP_OK && mode === "dc" &&
    sameOrigin(p2.project?.dcOrigin);
  check("RA-684b", ok,
    `GET P1 ${p1.res.status} dcOrigin ${clip(p1.project?.dcOrigin)}; escalate P2 ${esc.status}, GET P2 ` +
    `${p2.res.status} designMode ${String(mode)} dcOrigin ${clip(p2.project?.dcOrigin)}` +
    (ok ? "" : `; bodies ${clip(p1.res.raw)} / ${clip(esc.raw)}`));
}

/** RA-684c: an unpublished version or a withdrawn row is 409 and P1 is not written. */
async function conflictLeg(): Promise<void> {
  const before = p1Row();
  const wrongVersion = await escalate(P1, escalationBody(PUBLISHED_ID, 1));
  const withdrawn = await escalate(P1, escalationBody(WITHDRAWN_ID, 1, WITHDRAWN_ID, undefined));
  const after = p1Row();
  const ok = wrongVersion.status === HTTP_CONFLICT && errorTypeOf(wrongVersion) === "validation_error" &&
    withdrawn.status === HTTP_CONFLICT && errorTypeOf(withdrawn) === "validation_error" && before === after;
  check("RA-684c", ok,
    `version 1 ${wrongVersion.status} ${String(errorTypeOf(wrongVersion))}; withdrawn ${withdrawn.status} ` +
    `${String(errorTypeOf(withdrawn))}; P1 row ${before === after ? "unchanged" : "CHANGED"}` +
    (ok ? "" : `; bodies ${clip(wrongVersion.raw)} / ${clip(withdrawn.raw)}`));
}

/** RA-684d: a mismatched pick is 400, a foreign project 404, no session 401. */
async function refusalLeg(): Promise<void> {
  const mismatch = await escalate(P1, escalationBody(PUBLISHED_ID, PUBLISHED_VERSION, CUSTODIAN_ID));
  const foreign = await escalate(P3, escalationBody(PUBLISHED_ID, PUBLISHED_VERSION));
  const anonymous = await call(`${PROJECTS_PATH}/${P1}/design/from-standard-system`, HOST,
    { method: "POST", body: escalationBody(PUBLISHED_ID, PUBLISHED_VERSION) });
  const p3Origin = rowOf(`SELECT dc_origin_standard_system_id AS i FROM project_contexts WHERE id = ${lit(P3)}`)?.i;
  const ok = mismatch.status === HTTP_BAD_REQUEST && foreign.status === HTTP_NOT_FOUND &&
    anonymous.status === HTTP_UNAUTHORIZED && p3Origin === null;
  check("RA-684d", ok,
    `mismatched pick ${mismatch.status}; P3 ${foreign.status} (D1 origin ${String(p3Origin)}); ` +
    `no cookie ${anonymous.status}` + (ok ? "" : `; bodies ${clip(mismatch.raw)} / ${clip(foreign.raw)}`));
}

/** RA-684e: a DCSC re-save ends the escalation. */
async function resaveLeg(): Promise<void> {
  const patch = await buyer(`${PROJECTS_PATH}/${P2}`, "PATCH", {
    dcSystemResult: {
      requirement: {}, cheapest: null, smallest: null, candidateCount: 0, input: null,
      savedAt: "2026-11-10T00:00:00.000Z",
    },
  });
  const p2 = await projectOf(P2);
  const ok = patch.status === HTTP_OK && p2.res.status === HTTP_OK && p2.project !== null &&
    p2.project.dcOrigin === null;
  check("RA-684e", ok,
    `PATCH P2 ${patch.status}; GET P2 ${p2.res.status} dcOrigin ${clip(p2.project?.dcOrigin)}` +
    (ok ? "" : `; body ${clip(patch.raw)}`));
}

/** A buyer-created RFQ; null (and a FAIL line) when the create did not answer 201. */
async function createRfq(leg: string, body: Json): Promise<string | null> {
  const res = await buyer(QUOTES_PATH, "POST", body);
  const id = resultOf(res)?.id;
  if (res.status !== HTTP_CREATED || typeof id !== "string") {
    check(leg, false, `create ${String(body.title)} ${res.status}; body ${clip(res.raw)}`);
    return null;
  }
  return id;
}
const pairOf = (rfqId: string): Json | undefined => rowOf(
  `SELECT standard_system_id AS sid, standard_system_version AS sv FROM quote_requests WHERE id = ${lit(rfqId)}`,
);
const invitationsOf = (rfqId: string): Json[] => runSqlite(
  `SELECT invitee_org_id AS org, role, reason, status FROM rfq_invitations WHERE rfq_id = ${lit(rfqId)}`,
);
const junctionOf = (rfqId: string): number[] => runSqlite(
  `SELECT manufacturer_id AS m FROM quote_request_manufacturers WHERE quote_request_id = ${lit(rfqId)}`,
).map((r) => Number(r.m));
const vendorId = (): number => Number(rowOf(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`)?.id);
const submit = (rfqId: string): Promise<HostResponse> => buyer(`${QUOTES_PATH}/${rfqId}/submit`, "POST", {});

/** RA-684f: an equipment_rack RFQ on the escalated project stores the project's pair. */
async function derivedCreateLeg(): Promise<string | null> {
  const rfqId = await createRfq("RA-684f", { title: "ra684-f", sourceType: "equipment_rack", projectId: P1 });
  if (rfqId === null) return null;
  const pair = pairOf(rfqId);
  const ok = pair?.sid === PUBLISHED_ID && pair?.sv === PUBLISHED_VERSION;
  check("RA-684f", ok, `create 201, D1 standard_system_id ${String(pair?.sid)} version ${String(pair?.sv)}`);
  return rfqId;
}

/** RA-684g: submit keeps platform matching and writes one derived invitation the seller sees. */
async function derivedSubmitLeg(rfqId: string): Promise<void> {
  const res = await submit(rfqId);
  const result = resultOf(res);
  const routing = result?.routing as Json | undefined;
  const invitations = invitationsOf(rfqId);
  const inv = invitations[0];
  const junction = junctionOf(rfqId);
  const ok = res.status === HTTP_OK && result?.routingMode === "platform" && result?.invitationsCreated === 1 &&
    routing?.derivedPublisherName === PUBLISHER_NAME && invitations.length === 1 && inv?.org === KERERU_ORG &&
    inv?.role === "prime" && inv?.reason === "derived_from_publisher" && inv?.status === "pending" &&
    junction.includes(vendorId());
  check("RA-684g", ok,
    `submit ${res.status}, routingMode ${String(result?.routingMode)}, invitationsCreated ` +
    `${String(result?.invitationsCreated)}, derivedPublisherName ${String(routing?.derivedPublisherName)}; D1 ` +
    `invitations ${invitations.length} (${String(inv?.org)}/${String(inv?.role)}/${String(inv?.reason)}/` +
    `${String(inv?.status)}), junction rows ${junction.length} (VENDOR ${junction.includes(vendorId()) ? "present" : "absent"})` +
    (ok ? "" : `; body ${clip(res.raw)}`));

  const inbox = await call("/api/v1/rfq-invitations", KERERU_HOST, { cookie: cookieFor(SELLER_SESSION) });
  const listed = resultOf(inbox)?.invitations;
  const entry = Array.isArray(listed) ? (listed as Json[]).find((i) => i.rfqId === rfqId) : undefined;
  const inboxOk = inbox.status === HTTP_OK && entry?.reason === "derived_from_publisher";
  check("RA-684g-inbox", inboxOk,
    `SELLER inbox ${inbox.status}, entry for ${rfqId}: ${entry ? `reason ${String(entry.reason)}` : "absent"}` +
    (inboxOk ? "" : `; body ${clip(inbox.raw)}`), KERERU_HOST);
}

/** RA-684h: the derived invitee builds a quote from the RFQ. */
async function derivedQuoteLeg(rfqId: string): Promise<void> {
  const res = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER_SESSION),
    body: {
      rfqId, marketId: "AU", validUntil: "2030-01-31",
      lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }],
    },
  });
  const invitation = rowOf(
    `SELECT status FROM rfq_invitations WHERE rfq_id = ${lit(rfqId)} AND invitee_org_id = ${lit(KERERU_ORG)}`,
  );
  const ok = res.status === HTTP_CREATED && invitation?.status === "accepted";
  check("RA-684h", ok, `SELLER from-rfq ${res.status}, invitation ${String(invitation?.status)}` +
    (ok ? "" : `; body ${clip(res.raw)}`), KERERU_HOST);
}

/** RA-684i: a project whose escalation ended yields a plain equipment RFQ. */
async function controlLeg(): Promise<void> {
  const rfqId = await createRfq("RA-684i", { title: "ra684-i", sourceType: "equipment_rack", projectId: P2 });
  if (rfqId === null) return;
  const pair = pairOf(rfqId);
  const res = await submit(rfqId);
  const result = resultOf(res);
  const routing = result?.routing as Json | undefined;
  const invitations = invitationsOf(rfqId).length;
  const ok = pair?.sid === null && pair?.sv === null && res.status === HTTP_OK &&
    result?.invitationsCreated === 0 && invitations === 0 && routing !== undefined &&
    !("derivedPublisherName" in routing);
  check("RA-684i", ok,
    `D1 pair ${String(pair?.sid)}/${String(pair?.sv)}; submit ${res.status}, invitationsCreated ` +
    `${String(result?.invitationsCreated)}, D1 invitations ${invitations}, derivedPublisherName ` +
    `${routing && "derivedPublisherName" in routing ? String(routing.derivedPublisherName) : "absent"}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
}

/** RA-684j: a DCSC RFQ on the same system stays publisher_routed (EBATT-679 unchanged). */
async function selectedRegressionLeg(): Promise<void> {
  const rfqId = await createRfq("RA-684j", {
    title: "ra684-j", sourceType: "dcsc_configurator", standardSystemId: PUBLISHED_ID,
    sourceDataJson: JSON.stringify(DCSC_RFQ_SOURCE),
  });
  if (rfqId === null) return;
  const res = await submit(rfqId);
  const result = resultOf(res);
  const invitations = invitationsOf(rfqId);
  const junction = junctionOf(rfqId).length;
  const ok = res.status === HTTP_OK && result?.routingMode === "publisher_routed" &&
    result?.invitationsCreated === 1 && invitations.length === 1 &&
    invitations[0]?.reason === "selected_publisher" && junction === 0;
  check("RA-684j", ok,
    `submit ${res.status}, routingMode ${String(result?.routingMode)}, invitationsCreated ` +
    `${String(result?.invitationsCreated)}; D1 invitations ${invitations.length} ` +
    `(${String(invitations[0]?.reason)}), junction rows ${junction}` + (ok ? "" : `; body ${clip(res.raw)}`));
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-684 seeded ${USER_IDS.length} users, ${PROJECT_IDS.length} projects, ${SYSTEM_IDS.length} ` +
    `dc_systems rows and ${VENDOR_NAME}; BASE_URL=${BASE_URL}`);
  try {
    await escalateLeg();
    await reloadLeg();
    await conflictLeg();
    await refusalLeg();
    await resaveLeg();
    const rfqId = await derivedCreateLeg();
    if (rfqId === null) {
      check("RA-684g", false, "not run: RA-684f created no RFQ");
      check("RA-684h", false, "not run: RA-684f created no RFQ", KERERU_HOST);
    } else {
      await derivedSubmitLeg(rfqId);
      await derivedQuoteLeg(rfqId);
    }
    await controlLeg();
    await selectedRegressionLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-684: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-684: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-684  [Host ${HOST}] — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
