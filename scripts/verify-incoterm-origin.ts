/**
 * EBATT-805 §8.A Runtime Acceptance — Incoterm and origin country on quote replies and offers
 * (K2.1, OD-6).
 *
 * Why: migration 0108 adds two nullable TEXT columns to `quote_responses` and two to `offers`;
 * both write boundaries must refuse a body with no stated term, both must store a stated one, and
 * both read paths must serve it back — a legacy row (NULL) stays NULL so the buyer card can render
 * the OD-6 labels. This probe proves all of that on a real opennext/workerd preview.
 *
 * Legs (browser-free; each prints `PASS  RA-805x` / `FAIL  RA-805x`; exit 1 on any FAIL):
 *   RA-805a  local D1: `quote_responses` and `offers` each carry `incoterm` and `origin_country`
 *            as nullable TEXT with no default.
 *   RA-805b  POST /api/v1/manufacturer/rfqs/<A>/respond as the seeded vendor, body valid except
 *            no `incoterm` → 400 and `error.type === "validation_error"`.
 *   RA-805c  the same body with `incoterm: "CIF"`, `originCountry: "CN"` → 201; the response
 *            carries both and the quote_responses row for quote A reads CIF/CN back by SQL.
 *   RA-805d  GET /api/v1/quotes/<A> as the buyer → 200; `result.responses[0]` carries CIF/CN.
 *   RA-805e  GET /api/v1/quotes/<B> (SQL-seeded legacy reply, both columns NULL) → both `null`.
 *   RA-805f  POST /api/v1/offers as the buyer, body valid except no `incoterm` → 400
 *            `validation_error`.
 *   RA-805g  POST /api/v1/offers with FOB/CN → 201; GET /api/v1/products/<id>/offers serves it
 *            with `incoterm: "FOB"`, `origin_country: "CN"` and the matching labels.
 *   RA-805h  a SQL-seeded legacy offer on the same product (both columns NULL) is served with
 *            `incoterm: null`, `origin_country: null`, `incoterm_label: "FOB (assumed)"`,
 *            `origin_country_label: "unknown"`.
 *
 * Falsifiability: dropping the two required schema fields turns RA-805b/RA-805f from 400 into 201;
 * dropping the INSERT columns turns RA-805c/RA-805g into stored NULL; a missing label derivation
 * fails RA-805h.
 *
 * Never self-skips: a missing fixture, a failed seed or a failed quote setup fails the dependent
 * legs and names the cause. A FAIL line carries statuses, ids and scalar fields only, never a
 * response body. The probe seeds only its own `ra805-` fixtures (buyer user/session/personal
 * org/membership/C2 grant, manufacturer/user/session, two quotes, the legacy rows) and deletes
 * them in a `finally`. It never verifies a row it did not create.
 *
 * Usage (local D1 migrated through 0108, `npm run preview:local -- --port 8788`):
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-incoterm-origin.ts
 *   npx tsx scripts/verify-incoterm-origin.ts --seed-only   (seeds, reads back, cleans up, exits 0)
 *
 * The probe writes the LOCAL D1 file, so a non-loopback BASE_URL is refused before any seed.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SEED_ONLY = process.argv.includes("--seed-only");

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const QUOTES_PATH = "/api/v1/quotes";
const OFFERS_PATH = "/api/v1/offers";
const RESPOND_PATH = (quoteId: string): string =>
  `/api/v1/manufacturer/rfqs/${encodeURIComponent(quoteId)}/respond`;
const PRODUCT_OFFERS_PATH = (productId: string): string =>
  `/api/v1/products/${encodeURIComponent(productId)}/offers`;

const BUYER_ID = "ra805-buyer";
const BUYER_EMAIL = "ra805-buyer@e2e.invalid";
const BUYER_SESSION = "ra805-buyer-session";
const ORG_ID = "org_ra805";
const MFR_ID = 980501;
const MFR_USER_ID = "ra805-mfr-user";
const MFR_SESSION = "ra805-mfr-session";
const MFR_EXPIRES_AT = 4102444800; // 2100-01-01T00:00:00Z

const BRAND = "RA805 probe brand";
const MODEL = "RA805-PROBE";
const PRODUCT_NAME = "RA805 probe product";
const BRAND_ID = "brd_n_ra805probebrand"; // normalisedSql("RA805 probe brand")
const LEGACY_OFFER_ID = "ra805-legacy-offer";
const LEGACY_RESPONSE_ID = "ra805-quote-b-response";
const QUOTE_A_TITLE = "RA805 probe reply";
const QUOTE_B_TITLE = "RA805 probe legacy reply";
const LEG_IDS = ["805a", "805b", "805c", "805d", "805e", "805f", "805g", "805h"];

const probe = createProbe("EBATT-805");
/** Quote ids this run created through the API. */
let quoteA = "";
let quoteB = "";
/** The offer/product/brand ids captured from the 201. */
let offerId = "";
let productId = "";
let brandId = "";

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === "";

/** True only for a loopback host: this probe writes the local D1 file. */
function isLocalHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** One request as `cookie`; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, cookie: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `EBATT-805 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML error page: legs assert on the status instead.
    json = null;
  }
  return { status: res.status, json };
}

const buyerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`;
const mfrCookie = (): string => `${MFR_SESSION_CONFIG.COOKIE_NAME}=${MFR_SESSION}`;

/** The response's error type, for a FAIL line that names the refusal without echoing the body. */
function errorType(r: Resp): string {
  const type = r.json?.error?.type;
  return typeof type === "string" ? type : "none";
}

/** A quoted JSON `{}` stays in the SQL template; every value goes through sqlLit/sqlInt. */
const EMPTY_JSON = "'{}'";

/**
 * Deletes leftovers of this probe (an aborted earlier run), children before parents. Called at the
 * start of `seed()` so delete-then-insert is idempotent, and in the `finally` after the legs.
 */
function cleanup(): void {
  const userId = sqlLit(BUYER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_responses WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id = ${userId});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id = ${userId});
DELETE FROM rfq_invitations WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id = ${userId});
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id = ${userId});
DELETE FROM quote_requests WHERE user_id = ${userId};
DELETE FROM offers WHERE org_id = ${sqlLit(ORG_ID)} OR product_id IN (SELECT id FROM products WHERE owner_org_id = ${sqlLit(ORG_ID)});
DELETE FROM products WHERE owner_org_id = ${sqlLit(ORG_ID)};
DELETE FROM brands WHERE id IN (${sqlLit(BRAND_ID)}, ${sqlLit(brandId)});
DELETE FROM capability_grants WHERE org_id = ${sqlLit(ORG_ID)};
DELETE FROM memberships WHERE org_id = ${sqlLit(ORG_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION)} OR manufacturer_user_id = ${sqlLit(MFR_USER_ID)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MFR_ID)};
DELETE FROM user_sessions WHERE user_id = ${userId};
DELETE FROM users WHERE id = ${userId};`);
  quoteA = "";
  quoteB = "";
  offerId = "";
  productId = "";
  brandId = "";
}

/** Seeds the buyer (user/session/personal org/membership/C2 grant) and the vendor fixtures. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role) VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, ${sqlLit("e2e.invalid")}, ${sqlLit("business")},
   ${sqlLit("RA")}, ${sqlLit("805")}, ${sqlLit("active")}, ${sqlLit("ebatt")}, ${sqlLit("user")});
INSERT INTO organisations (id, slug, kind, name, status, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit("ra805")}, ${sqlLit("personal")}, ${sqlLit("RA805 probe workspace")},
   ${sqlLit("active")}, ${sqlLit(BUYER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(ORG_ID)}, ${sqlLit("owner")}, ${sqlLit("all")}, 1, ${sqlLit("operator")});
INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit("C2")}, ${sqlLit("active")}, ${sqlLit("migration:0086")});
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, ${sqlLit("ebatt")}, ${sqlLit("2099-01-01T00:00:00.000Z")},
   ${sqlLit("2026-01-01 00:00:00")}, 1, ${sqlLit(ORG_ID)});
INSERT INTO manufacturers (id, name, country, vendor_type) VALUES
  (${sqlInt(MFR_ID)}, ${sqlLit("RA805 probe vendor")}, ${sqlLit("XX")}, ${sqlLit("battery")});
INSERT INTO manufacturer_users (id, manufacturer_id, email, role, account_status) VALUES
  (${sqlLit(MFR_USER_ID)}, ${sqlInt(MFR_ID)}, ${sqlLit("ra805-vendor@vendor.example")},
   ${sqlLit("sales_rep")}, ${sqlLit("active")});
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active) VALUES
  (${sqlLit(MFR_SESSION)}, ${sqlLit(MFR_USER_ID)}, ${sqlInt(MFR_EXPIRES_AT)}, 1);`);
}

/** The reply body; `withTerm` false leaves both required fields out (RA-805b). */
function replyBody(withTerm: boolean): Json {
  const body: Json = {
    offeredModelName: MODEL,
    offeredChemistry: "VRLA",
    offeredCapacityAh: 100,
    offeredVoltage: 48,
    unitPriceAmount: 123.45,
    unitPriceCurrency: "USD",
    quantityOffered: 1,
    leadTimeDays: 30,
  };
  if (withTerm) {
    body.incoterm = "CIF";
    body.originCountry = "CN";
  }
  return body;
}

/** The offer body; `withTerm` false leaves `incoterm` out and keeps `originCountry` (RA-805f). */
function offerBody(withTerm: boolean): Json {
  const body: Json = {
    product: { brand: BRAND, modelNumber: MODEL, category: "battery", name: PRODUCT_NAME },
    currency: "USD",
    originCountry: "CN",
  };
  if (withTerm) body.incoterm = "FOB";
  return body;
}

/** POST a manual draft as the buyer; returns its id or the reason it failed. */
async function createQuote(title: string): Promise<{ id?: string; reason?: string }> {
  const r = await call("POST", QUOTES_PATH, buyerCookie(), { title, sourceType: "manual", quantity: 1 });
  const id = r.json?.result?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string" || id.length === 0) {
    return { reason: `POST ${QUOTES_PATH} → ${r.status}, error.type ${errorType(r)}` };
  }
  return { id };
}

/**
 * Creates the two quotes through the API (the only writer under test), links quote A to the vendor
 * and seeds quote B's legacy reply row. Returns the reason it failed, or null.
 */
async function prepare(): Promise<string | null> {
  const a = await createQuote(QUOTE_A_TITLE);
  if (!a.id) return a.reason ?? "quote A has no id";
  quoteA = a.id;
  const b = await createQuote(QUOTE_B_TITLE);
  if (!b.id) return b.reason ?? "quote B has no id";
  quoteB = b.id;

  runSqlite(`UPDATE quote_requests SET status = ${sqlLit("sent")}
  WHERE id IN (${sqlLit(quoteA)}, ${sqlLit(quoteB)});
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, sent_at, status) VALUES
  (${sqlLit(quoteA)}, ${sqlInt(MFR_ID)}, unixepoch(), ${sqlLit("sent")});
INSERT INTO quote_responses (
  id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_id, battery_snapshot_json,
  offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage,
  unit_price_amount, unit_price_currency, total_price_amount, quantity_offered, lead_time_days,
  incoterm, origin_country, status)
VALUES
  (${sqlLit(LEGACY_RESPONSE_ID)}, ${sqlLit(quoteB)}, ${sqlInt(MFR_ID)}, ${sqlLit(MFR_USER_ID)}, NULL,
   ${EMPTY_JSON}, ${sqlLit("RA805-LEGACY")}, ${sqlLit("VRLA")}, 100, 48, 100.0, ${sqlLit("USD")},
   100.0, 1, 30, NULL, NULL, ${sqlLit("submitted")});`);
  return null;
}

interface QuoteResponseView {
  incoterm?: unknown;
  originCountry?: unknown;
}

interface OfferView {
  id?: unknown;
  incoterm?: unknown;
  origin_country?: unknown;
  incoterm_label?: unknown;
  origin_country_label?: unknown;
}

/** RA-805a: the four columns exist, are nullable TEXT and carry no default. */
function schemaLeg(): LegVerdict {
  const problems: string[] = [];
  for (const table of ["quote_responses", "offers"]) {
    const rows = runSqlite(`PRAGMA table_info(${table})`);
    for (const column of ["incoterm", "origin_country"]) {
      const row = rows.find((r) => String(r.name) === column);
      if (!row) {
        problems.push(`${table}.${column} missing`);
        continue;
      }
      if (String(row.type).toUpperCase() !== "TEXT") problems.push(`${table}.${column} type ${String(row.type)}`);
      if (Number(row.notnull) !== 0) problems.push(`${table}.${column} notnull ${String(row.notnull)}`);
      if (!isEmpty(row.dflt_value)) problems.push(`${table}.${column} default ${String(row.dflt_value)}`);
    }
  }
  return problems.length === 0 ? null : problems.join("; ");
}

/** RA-805b: the reply route refuses a body with no incoterm. */
async function replyRejectLeg(): Promise<LegVerdict> {
  const r = await call("POST", RESPOND_PATH(quoteA), mfrCookie(), replyBody(false));
  if (r.status !== 400) return `POST respond → ${r.status}, expected 400`;
  return errorType(r) === "validation_error" ? null : `error.type ${errorType(r)}, expected validation_error`;
}

/** RA-805c: a stated term is stored and returned by the 201. */
async function replyAcceptLeg(): Promise<LegVerdict> {
  const r = await call("POST", RESPOND_PATH(quoteA), mfrCookie(), replyBody(true));
  if (r.status !== HTTP_CREATED) return `POST respond → ${r.status}, error.type ${errorType(r)}`;
  const response: QuoteResponseView = r.json?.result?.response ?? {};
  if (response.incoterm !== "CIF" || response.originCountry !== "CN") {
    return `201 carries incoterm ${String(response.incoterm)} / originCountry ${String(response.originCountry)}`;
  }
  const rows = runSqlite(`SELECT incoterm, origin_country FROM quote_responses
  WHERE quote_request_id = ${sqlLit(quoteA)}`);
  const row = rows[0];
  if (!row) return `no quote_responses row for quote A ${quoteA}`;
  if (row.incoterm !== "CIF" || row.origin_country !== "CN") {
    return `stored ${String(row.incoterm)}/${String(row.origin_country)}, expected CIF/CN`;
  }
  return null;
}

/** RA-805d: the buyer's detail read serves the stored term. */
async function replyReadLeg(): Promise<LegVerdict> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(quoteA)}`, buyerCookie());
  if (r.status !== HTTP_OK) return `GET quote A → ${r.status}, error.type ${errorType(r)}`;
  const responses: QuoteResponseView[] = Array.isArray(r.json?.result?.responses) ? r.json.result.responses : [];
  const first = responses[0];
  if (!first) return `quote A detail carries no response (${responses.length})`;
  if (first.incoterm !== "CIF" || first.originCountry !== "CN") {
    return `served incoterm ${String(first.incoterm)} / originCountry ${String(first.originCountry)}`;
  }
  return null;
}

/** RA-805e: a legacy reply (both columns NULL) is served with both null. */
async function legacyReplyLeg(): Promise<LegVerdict> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(quoteB)}`, buyerCookie());
  if (r.status !== HTTP_OK) return `GET quote B → ${r.status}, error.type ${errorType(r)}`;
  const responses: QuoteResponseView[] = Array.isArray(r.json?.result?.responses) ? r.json.result.responses : [];
  const first = responses[0];
  if (!first) return `quote B detail carries no response (${responses.length})`;
  return first.incoterm === null && first.originCountry === null
    ? null
    : `served incoterm ${String(first.incoterm)} / originCountry ${String(first.originCountry)}, expected null/null`;
}

/** RA-805f: the offers route refuses a body with no incoterm. */
async function offerRejectLeg(): Promise<LegVerdict> {
  const r = await call("POST", OFFERS_PATH, buyerCookie(), offerBody(false));
  if (r.status !== 400) return `POST offers → ${r.status}, expected 400`;
  return errorType(r) === "validation_error" ? null : `error.type ${errorType(r)}, expected validation_error`;
}

/** RA-805g: a stated term is stored and served with its labels. */
async function offerAcceptLeg(): Promise<LegVerdict> {
  const r = await call("POST", OFFERS_PATH, buyerCookie(), offerBody(true));
  if (r.status !== HTTP_CREATED) return `POST offers → ${r.status}, error.type ${errorType(r)}`;
  const result: Json = r.json?.result ?? {};
  const offer: OfferView = result.offer ?? {};
  const product: Json = result.product ?? {};
  if (typeof offer.id !== "string" || offer.id.length === 0) return "201 carries no offer.id";
  if (typeof product.id !== "string" || product.id.length === 0) return "201 carries no product.id";
  offerId = offer.id;
  productId = product.id;
  const productRow = runSqlite(`SELECT brand_id FROM products WHERE id = ${sqlLit(productId)}`)[0];
  if (!productRow) return `product ${productId} not in local D1`;
  brandId = String(productRow.brand_id);

  const read = await call("GET", PRODUCT_OFFERS_PATH(productId), buyerCookie());
  if (read.status !== HTTP_OK) return `GET product offers → ${read.status}, error.type ${errorType(read)}`;
  const offers: OfferView[] = Array.isArray(read.json?.result?.offers) ? read.json.result.offers : [];
  const served = offers.find((o) => o.id === offerId);
  if (!served) return `offer ${offerId} not served among ${offers.length}`;
  const ok = served.incoterm === "FOB" && served.origin_country === "CN" &&
    served.incoterm_label === "FOB" && served.origin_country_label === "CN";
  return ok
    ? null
    : `served incoterm ${String(served.incoterm)}/${String(served.origin_country)}, ` +
        `labels ${String(served.incoterm_label)}/${String(served.origin_country_label)}`;
}

/** RA-805h: a legacy offer on the same product is served NULL with the OD-6 labels. */
async function legacyOfferLeg(): Promise<LegVerdict> {
  if (productId === "") return "prerequisite RA-805g (product id) failed";
  runSqlite(`DELETE FROM offers WHERE id = ${sqlLit(LEGACY_OFFER_ID)};
INSERT INTO offers (id, org_id, product_id, currency, incoterm, origin_country, created_by_user_id) VALUES
  (${sqlLit(LEGACY_OFFER_ID)}, ${sqlLit(ORG_ID)}, ${sqlLit(productId)}, ${sqlLit("USD")},
   NULL, NULL, ${sqlLit(BUYER_ID)});`);
  const r = await call("GET", PRODUCT_OFFERS_PATH(productId), buyerCookie());
  if (r.status !== HTTP_OK) return `GET product offers → ${r.status}, error.type ${errorType(r)}`;
  const offers: OfferView[] = Array.isArray(r.json?.result?.offers) ? r.json.result.offers : [];
  const served = offers.find((o) => o.id === LEGACY_OFFER_ID);
  if (!served) return `legacy offer ${LEGACY_OFFER_ID} not served among ${offers.length}`;
  const ok = served.incoterm === null && served.origin_country === null &&
    served.incoterm_label === "FOB (assumed)" && served.origin_country_label === "unknown";
  return ok
    ? null
    : `served incoterm ${String(served.incoterm)}/${String(served.origin_country)}, ` +
        `labels ${String(served.incoterm_label)}/${String(served.origin_country_label)}`;
}

/** Runs the legs in order, carrying the seed/setup failure into each dependent leg. */
async function legs(seedError: string | null, prepareError: string | null): Promise<void> {
  await probe.leg("805a", async (): Promise<LegVerdict> => schemaLeg());

  const setup = (): string | null =>
    seedError !== null ? `seed() failed: ${seedError}` : prepareError !== null ? `prepare() failed: ${prepareError}` : null;

  await probe.leg("805b", async (): Promise<LegVerdict> => setup() ?? replyRejectLeg());
  await probe.leg("805c", async (): Promise<LegVerdict> => setup() ?? replyAcceptLeg());
  await probe.leg("805d", async (): Promise<LegVerdict> => setup() ?? replyReadLeg());
  await probe.leg("805e", async (): Promise<LegVerdict> => setup() ?? legacyReplyLeg());
  await probe.leg("805f", async (): Promise<LegVerdict> => setup() ?? offerRejectLeg());
  await probe.leg("805g", async (): Promise<LegVerdict> => setup() ?? offerAcceptLeg());
  await probe.leg("805h", async (): Promise<LegVerdict> => setup() ?? legacyOfferLeg());
}

/** --seed-only: seed, read every fixture group back (counts and scalars only), clean up, exit 0. */
function seedOnly(): void {
  try {
    seed();
    const checks: Array<{ label: string; ok: boolean; detail: string }> = [
      fixtureCheck("users", `SELECT COUNT(*) AS n, tenant_id FROM users WHERE id = ${sqlLit(BUYER_ID)}`, (r) =>
        Number(r.n) === 1 && r.tenant_id === "ebatt"),
      fixtureCheck("user_sessions", `SELECT COUNT(*) AS n, is_active FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}`,
        (r) => Number(r.n) === 1 && Number(r.is_active) === 1),
      fixtureCheck("organisations", `SELECT COUNT(*) AS n, status FROM organisations WHERE id = ${sqlLit(ORG_ID)}`,
        (r) => Number(r.n) === 1 && r.status === "active"),
      fixtureCheck("memberships", `SELECT COUNT(*) AS n, role FROM memberships WHERE user_id = ${sqlLit(BUYER_ID)} AND org_id = ${sqlLit(ORG_ID)}`,
        (r) => Number(r.n) === 1 && r.role === "owner"),
      fixtureCheck("capability_grants", `SELECT COUNT(*) AS n, status FROM capability_grants WHERE org_id = ${sqlLit(ORG_ID)} AND capability = ${sqlLit("C2")}`,
        (r) => Number(r.n) === 1 && r.status === "active"),
      fixtureCheck("manufacturers", `SELECT COUNT(*) AS n, vendor_type FROM manufacturers WHERE id = ${sqlInt(MFR_ID)}`,
        (r) => Number(r.n) === 1 && r.vendor_type === "battery"),
      fixtureCheck("manufacturer_users", `SELECT COUNT(*) AS n, account_status FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER_ID)}`,
        (r) => Number(r.n) === 1 && r.account_status === "active"),
      fixtureCheck("manufacturer_sessions", `SELECT COUNT(*) AS n, is_active FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION)}`,
        (r) => Number(r.n) === 1 && Number(r.is_active) === 1),
    ];
    const bad = checks.filter((c) => !c.ok);
    for (const c of checks) console.log(`[seed-only] ${c.ok ? "ok" : "FAIL"} ${c.label} ${c.detail}`);
    if (bad.length > 0) throw new Error(`${bad.length} fixture group(s) did not read back: ${bad.map((b) => b.label).join(", ")}`);
  } finally {
    cleanup();
  }
}

/** One seed-only readback: counts and scalar fields only, never a row body. */
function fixtureCheck(label: string, sql: string, predicate: (row: Record<string, unknown>) => boolean): {
  label: string; ok: boolean; detail: string;
} {
  const rows = runSqlite(sql);
  const row = rows[0] ?? {};
  const scalars = Object.entries(row)
    .filter(([key]) => key !== "n")
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
  return {
    label,
    ok: rows.length === 1 && predicate(row),
    detail: `rows=${rows.length}${scalars ? ` ${scalars}` : ""}`,
  };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-805 incoterm/origin against ${BASE_URL}`);
  if (!isLocalHost(BASE_URL)) {
    const detail = `BASE_URL ${BASE_URL} is not loopback — this probe seeds and cleans the LOCAL D1 file`;
    if (SEED_ONLY) throw new Error(detail);
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  if (SEED_ONLY) {
    seedOnly();
    console.log("[seed-only] fixtures seeded, read back and removed");
    return;
  }

  let seeded = false;
  let seedError: string | null = null;
  try {
    seed();
    seeded = true;
  } catch (err) {
    seedError = errorText(err);
  }

  let prepareError: string | null = seedError === null ? null : "skipped: seed() failed";
  if (seedError === null) {
    try {
      prepareError = await prepare();
    } catch (err) {
      prepareError = errorText(err);
    }
  }

  try {
    await legs(seedError, prepareError);
  } finally {
    try {
      cleanup();
    } catch (err) {
      // Logged, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      console.error(`[EBATT-805] cleanup failed: ${errorText(err)}`);
    }
    if (!seeded) console.error("[EBATT-805] seed() failed; cleanup ran anyway");
  }
}

if (SEED_ONLY) {
  main()
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      console.error(`[EBATT-805] --seed-only failed: ${errorText(err)}`);
      process.exit(1);
    });
} else {
  main()
    .catch((err: unknown) => probe.fail("805-main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
