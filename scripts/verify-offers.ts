/**
 * EBATT-689 §8.A Runtime Acceptance — POST /api/v1/offers on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated through 0099: `npm run verify -- offers`. Signs in by seeding sessions
 * directly (verify-dsc-c1-upsert.ts:253-300), not via /api/auth/login/complete, and sends no
 * Origin header (auth-middleware treats that as same-origin). Seeding writes only users,
 * user_sessions and memberships; offers/products/brands are written ONLY through the API under
 * test and removed in `finally` (offers -> pending product -> pending brand -> membership ->
 * sessions -> users). Legs print `PASS  RA-689x` / `FAIL  RA-689x`; exit 1 on any FAIL:
 *   RA-689a  owner POST on the seeded Eltek product → 201, reused product, price 123450 AUD.
 *   RA-689b  buyer (signed in, no membership) reads it → 200 with price/stock/org "Kereru Power"; anon 401.
 *   RA-689c  unknown brand/model → 201 pending product (org_private/T0/NULL spec/pending) + brand.
 *   RA-689d  pending product hidden from anon and buyer lists (all pages), 404 for buyer, visible to owner.
 * Kereru-host requests use node:http (WHATWG fetch drops an explicit host); no `# ra-shard`.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-689-probe", "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;

const POST_PATH = "/api/v1/offers";
const ELTEK_PRODUCT = "prd_pc_eltek-flatpack-s-48-1800-he";
const ELTEK_OFFER = { priceMinor: 123450, currency: "AUD", stockQty: 12, stockAsOf: "2026-11-13T00:00:00Z" };
const UNKNOWN = { brand: "RA689 Fixture Brand", modelNumber: "RA689-UNKNOWN-1", name: "RA689 unknown inverter", category: "inverter" };
const PENDING_BRAND_ID = "brd_n_ra689fixturebrand"; // normalisedSql("RA689 Fixture Brand")
const PB = { id: "689e0000-0000-4000-8000-000000000001", email: "ra689-pb@example.test", session: "689e0000-0000-4000-8000-000000000001e2e689pbcookie" };
const BUYER = { id: "689e0000-0000-4000-8000-000000000002", email: "ra689-buyer@example.test", session: "689e0000-0000-4000-8000-000000000002e2e689buycookie" };
const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** FK-safe: offers first, then the pending product, its brand, membership, sessions, users. */
function cleanup(): void {
  runSqlite(`DELETE FROM offers WHERE created_by_user_id IN (${lit(PB.id)}, ${lit(BUYER.id)});
DELETE FROM products WHERE model_number = ${lit(UNKNOWN.modelNumber)};
DELETE FROM brands WHERE id = ${lit(PENDING_BRAND_ID)};
DELETE FROM memberships WHERE user_id IN (${lit(PB.id)}, ${lit(BUYER.id)});
DELETE FROM user_sessions WHERE id IN (${lit(PB.session)}, ${lit(BUYER.session)});
DELETE FROM users WHERE id IN (${lit(PB.id)}, ${lit(BUYER.id)});`);
}

/** Seeds exactly what the probe needs: two users, their sessions, one Kereru Power owner membership. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role) VALUES
  (${lit(PB.id)}, ${lit(PB.email)}, 1, 'example.test', 'business', 'RA', '689', 'active', 'kereru', 'user'),
  (${lit(BUYER.id)}, ${lit(BUYER.email)}, 1, 'example.test', 'business', 'RA', '689', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${lit(PB.session)}, ${lit(PB.id)}, 'kereru', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, 'org_kereru'),
  (${lit(BUYER.session)}, ${lit(BUYER.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, NULL);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${lit(PB.id)}, 'org_kereru', 'owner', 'all', 0, 'operator');`);
}

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);
const tableColumns = (table: string): string[] => runSqlite(`PRAGMA table_info(${table})`).map((r) => String(r.name));

/** Named abort before any leg, rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  const migrate = `apply migrations through 0099 to local D1 first (\`${APPLY_MIGRATIONS}\`)`;
  if (runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(KERERU_HOST)}`).length !== 1) {
    throw new Error(`local D1 has no tenants row for domain ${KERERU_HOST} — apply scripts/fixtures/test-tenant.sql after migrations `
      + `(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql) first`);
  }
  if (!tableColumns("products").includes("status")) throw new Error(`products has no status column — ${migrate}`);
  for (const column of ["price_minor", "source_listing_id"]) {
    if (!tableColumns("offers").includes(column)) throw new Error(`offers has no ${column} column — ${migrate}`);
  }
  if (count(`SELECT COUNT(*) AS n FROM products WHERE id = ${lit(ELTEK_PRODUCT)}`) !== 1) {
    throw new Error(`products has no ${ELTEK_PRODUCT} row — ${migrate}`);
  }
  if (count("SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_kereru' AND status = 'active'") !== 1) {
    throw new Error("organisations.org_kereru is absent or not active — apply scripts/fixtures/test-tenant.sql after migrations "
      + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)");
  }
  if (count("SELECT COUNT(*) AS n FROM capability_grants WHERE org_id = 'org_kereru' AND capability = 'C2' AND status = 'active'") !== 1) {
    throw new Error("capability_grants has no active (org_kereru, C2) row — apply scripts/fixtures/test-tenant.sql after migrations "
      + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)");
  }
  const res = await probeFetch(`${BASE_URL}/api/v1/products/${ELTEK_PRODUCT}/offers`, { method: "GET" },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-689 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET /api/v1/products/${ELTEK_PRODUCT}/offers answered ${res.status}, expected 401 — is the preview running?`);
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = `${NAME}=${opts.cookie}`;
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-689 ${method} ${path}` });
    return { status: r.status, json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method,
      headers: { ...headers, host, connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-689 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

const result = (r: HostResponse): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;

interface ProductItem { id: string }
interface Page { status: number; products: ProductItem[]; total: number; raw: string }
interface ListOptions { cookie?: string; category?: string }

/** One page of the product list (anonymous unless a cookie is given). */
async function listPage(host: string | null, offset: number, opts: ListOptions = {}): Promise<Page> {
  const category = opts.category === undefined ? "" : `&category=${encodeURIComponent(opts.category)}`;
  const r = await call(`/api/v1/products?limit=${PAGE_LIMIT}&offset=${offset}${category}`, host, { cookie: opts.cookie });
  const body = result(r);
  return { status: r.status, products: (body.products as ProductItem[] | undefined) ?? [], total: Number(body.total ?? 0), raw: r.raw };
}

/** Every visible product, paged in 200-row steps (RA-689d must see every page). */
async function listAll(host: string | null, opts: ListOptions = {}): Promise<Page & { products: ProductItem[] }> {
  const products: ProductItem[] = [];
  let offset = 0, status = HTTP_OK, total = 0, raw = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const current = await listPage(host, offset, opts);
    status = current.status;
    total = current.total;
    if (current.status !== HTTP_OK) { raw = current.raw; break; }
    products.push(...current.products);
    offset += current.products.length || PAGE_LIMIT;
    if (offset >= total || current.products.length === 0) break;
  }
  return { status, products, total, raw };
}

/** RA-689a: the Kereru Power owner writes an offer on the seeded Eltek product. */
async function legA(): Promise<string | null> {
  const res = await call(POST_PATH, KERERU_HOST, { method: "POST", cookie: PB.session, body: { product: { id: ELTEK_PRODUCT }, ...ELTEK_OFFER, incoterm: "FOB", originCountry: "CN" } });
  const body = result(res);
  const offer = (body.offer ?? {}) as Record<string, unknown>;
  const product = (body.product ?? {}) as Record<string, unknown>;
  const ok = res.status === HTTP_CREATED && body.productCreated === false &&
    product.id === ELTEK_PRODUCT && typeof offer.id === "string" && offer.id.length > 0 &&
    Number.isInteger(offer.price_minor) && offer.price_minor === ELTEK_OFFER.priceMinor &&
    offer.currency === ELTEK_OFFER.currency;
  check("RA-689a", ok,
    `POST ${res.status}, productCreated=${String(body.productCreated)}, product.id=${String(product.id)}, ` +
    `offer.id=${String(offer.id)}, price_minor=${String(offer.price_minor)} (${typeof offer.price_minor}), ` +
    `currency=${String(offer.currency)}` + (res.status === HTTP_CREATED ? "" : `; ${clip(res.raw)}`));
  return typeof offer.id === "string" && offer.id.length > 0 ? offer.id : null;
}

/** RA-689b: a signed-in non-member reads the offer; the anonymous call is refused. */
async function legB(offerId: string | null): Promise<void> {
  if (offerId === null) {
    check("RA-689b", false, "no offer id captured by RA-689a; cannot assert the read path");
    return;
  }
  const path = `/api/v1/products/${encodeURIComponent(ELTEK_PRODUCT)}/offers`;
  const buyer = await call(path, null, { cookie: BUYER.session });
  const anon = await call(path, null);
  const offers = (result(buyer).offers as Record<string, unknown>[] | undefined) ?? [];
  const found = offers.find((o) => o.id === offerId);
  const ok = buyer.status === HTTP_OK && found !== undefined &&
    Number.isInteger(found.price_minor) && found.price_minor === ELTEK_OFFER.priceMinor &&
    found.currency === ELTEK_OFFER.currency &&
    found.stock_as_of === ELTEK_OFFER.stockAsOf && found.stock_qty === ELTEK_OFFER.stockQty &&
    found.org_name === "Kereru Power" && anon.status === HTTP_UNAUTHORIZED;
  check("RA-689b", ok,
    `buyer offers ${buyer.status} (${offers.length} rows, own offer=${found !== undefined}), ` +
    `price_minor=${String(found?.price_minor)}, stock_qty=${String(found?.stock_qty)}, ` +
    `stock_as_of=${String(found?.stock_as_of)}, org_name=${String(found?.org_name)}, anonymous ${anon.status}` +
    (buyer.status === HTTP_OK ? "" : `; ${clip(buyer.raw)}`));
}

/** RA-689c: an unknown brand/model becomes a pending brand and an org_private T0 product. */
async function legC(): Promise<string | null> {
  const res = await call(POST_PATH, KERERU_HOST, { method: "POST", cookie: PB.session, body: { product: UNKNOWN, currency: "AUD", incoterm: "FOB", originCountry: "CN" } });
  const body = result(res);
  const product = (body.product ?? {}) as Record<string, unknown>;
  const pendingId = typeof product.id === "string" && product.id.length > 0 ? product.id : null;
  const shape = res.status === HTTP_CREATED && body.productCreated === true && product.status === "pending";
  if (pendingId === null) {
    check("RA-689c", false, `POST ${res.status}, productCreated=${String(body.productCreated)}, no product id; ${clip(res.raw)}`);
    return null;
  }
  if (!SQL_SAFE.test(pendingId)) {
    check("RA-689c", false, `pending product id ${JSON.stringify(pendingId)} is not SQL-safe; cannot read it back`);
    return null;
  }
  const row = runSqlite(`SELECT visibility, owner_org_id, trust_tier, spec_table, status FROM products WHERE id = ${lit(pendingId)}`)[0] ?? {};
  const brand = runSqlite(`SELECT status FROM brands WHERE id = ${lit(PENDING_BRAND_ID)}`)[0] ?? {};
  const stored = row.visibility === "org_private" && row.owner_org_id === "org_kereru" &&
    row.trust_tier === "T0" && (row.spec_table === null || row.spec_table === undefined) && row.status === "pending";
  check("RA-689c", shape && stored && brand.status === "pending",
    `POST ${res.status}, productCreated=${String(body.productCreated)}, product.status=${String(product.status)}, ` +
    `stored visibility=${String(row.visibility)} owner=${String(row.owner_org_id)} tier=${String(row.trust_tier)} ` +
    `spec_table=${String(row.spec_table)} status=${String(row.status)}, brand status=${String(brand.status)}` +
    (res.status === HTTP_CREATED ? "" : `; ${clip(res.raw)}`));
  return pendingId;
}

/** RA-689d: the pending product is hidden from anon and the buyer, visible to its owning org. */
async function legD(pendingId: string | null): Promise<void> {
  if (pendingId === null) {
    check("RA-689d", false, "no pending product id captured by RA-689c; cannot assert list visibility");
    return;
  }
  const anon = await listAll(null, { category: "inverter" });
  const buyer = await listAll(null, { category: "inverter", cookie: BUYER.session });
  const detail = await call(`/api/v1/products/${encodeURIComponent(pendingId)}`, null, { cookie: BUYER.session });
  const owner = await listAll(KERERU_HOST, { category: "inverter", cookie: PB.session });
  const absent = (page: Page): boolean => !page.products.some((p) => p.id === pendingId);
  const present = owner.products.some((p) => p.id === pendingId);
  const ok = anon.status === HTTP_OK && buyer.status === HTTP_OK && owner.status === HTTP_OK &&
    absent(anon) && absent(buyer) && detail.status === HTTP_NOT_FOUND && present;
  check("RA-689d", ok,
    `anon list ${anon.status} (${anon.products.length}/${anon.total}, absent=${absent(anon)}), ` +
    `buyer list ${buyer.status} (${buyer.products.length}/${buyer.total}, absent=${absent(buyer)}), ` +
    `buyer detail ${detail.status}, Kereru Power owner list ${owner.status} ` +
    `(${owner.products.length}/${owner.total}, present=${present})` +
    (anon.status === HTTP_OK ? "" : `; ${clip(anon.raw)}`));
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    console.log(`EBATT-689 seeded PB owner ${PB.email} and buyer ${BUYER.email}; BASE_URL=${BASE_URL}`);
    const offerId = await legA();
    await legB(offerId);
    const pendingId = await legC();
    await legD(pendingId);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-689: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-689: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-689 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
