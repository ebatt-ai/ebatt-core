/**
 * EBATT-687 §8.A Runtime Acceptance — brands/product registry on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated through the product-registry and
 * battery-review-status migrations:
 *
 *   npm run verify -- product-registry
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`), own fixtures only: manufacturer 6870000, battery 6870001 (12 V VRLA,
 * 100 Ah, three 1.75 Vpc discharge rows), one Kereru-private rectifier component
 * (`ra687-pb-rect`), one global controller component (`ra687-glob`) and one ebatt admin
 * (`ra687-admin@example.test`, org_ebatt admin).
 * It then replays migration 0097's BEGIN/END backfill block (idempotent) with its battery
 * product statement swapped for migration 0103's marked block (EBATT-715: the battery product
 * copies `b.review_status`, because since 0103 the products guard refuses a NULL), so the
 * registry rows exist exactly as the shipped migrations create them. Everything is deleted again
 * in a `finally`, in the A4 order: product_documents (scoped), products by fixture id,
 * brand, typed rows, manufacturer, then the admin's memberships/sessions/user.
 *
 * Legs (each prints `PASS  RA-687x` / `FAIL  RA-687x`; exit 1 on any FAIL):
 *   RA-687a  anonymous GET /api/v1/products?category=rectifier_module → 200; its
 *            `spec_id` set equals the global rectifier set read from local D1, all seven
 *            0080 ids are present, and every row is public/T1/unreviewed with the
 *            source row's `data_vintage`.
 *   RA-687b  signed-in GET /api/v1/batteries/6870001 → 200 with a non-empty
 *            `result.product_id`; GET /api/v1/products/{id} → 200 resolving to the
 *            money-free battery spec (spec_table batteries, spec_id "6870001").
 *   RA-687c  anonymous lists on the default and Kereru hosts never contain the
 *            private component's product; anonymous detail of that product and of the
 *            battery product both 404.
 *   RA-687d  an admin description edit reaches the product's spec; a review-status edit
 *            is refused (EBATT-704), and the tier stays T1.
 *
 * Kereru-host requests use `node:http` `request()` (WHATWG fetch drops an explicit
 * `host` header). The leg is self-contained, so the manifest carries no `# ra-shard: all`.
 */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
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
  "user-agent": "ebatt-ra-687-probe", "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const TOKEN_BYTES = 32;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;

const MFR = { id: 6870000, name: "EBATT-687 Fixture Co" };
const BATTERY = { id: 6870001, model: "EBATT687-12V100", capacityAh: 100 };
const RATES = [[60, 60], [120, 34], [480, 10]] as const; // [minutes, amps] at 1.75 Vpc
const COMPONENT_ID = "ra687-pb-rect";
const COMPONENT_MODEL = "RA687-PB-RECT";
const COMPONENT_PRODUCT = "prd_pc_ra687-pb-rect";
const GLOB_COMPONENT_ID = "ra687-glob";
const GLOB_COMPONENT_MODEL = "RA687-GLOB-CTRL";
const GLOB_COMPONENT_PRODUCT = "prd_pc_ra687-glob";
const PRODUCT_IDS = ["prd_bat_6870001", "prd_pc_ra687-pb-rect", "prd_pc_ra687-glob"];
const PRODUCT_ID_LIST = PRODUCT_IDS.map((id) => `'${id}'`).join(",");
const RECTIFIER_IDS = [
  "eltek-flatpack-s-24-1000-he",
  "eltek-flatpack-s-48-1000-he",
  "eltek-flatpack-s-48-1800-he",
  "eltek-flatpack2-24-1800-he",
  "eltek-flatpack2-48-1800",
  "eltek-flatpack2-48-2000-he",
  "eltek-flatpack2-48-3000-he",
] as const;
const ADMIN = { id: "687e0000-0000-4000-8000-000000000001", email: "ra687-admin@example.test" };
const BACKFILL_BEGIN = "-- BEGIN product-registry-backfill";
const BACKFILL_END = "-- END product-registry-backfill";
const BATTERY_BLOCK_BEGIN = "-- BEGIN battery-product-review-status";
const BATTERY_BLOCK_END = "-- END battery-product-review-status";

const MIGRATIONS_DIR = join(process.cwd(), "migrations");

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** A4 order: mirrors first (scoped), products by fixture id, brand, typed rows, manufacturer, admin. */
function cleanup(): void {
  runSqlite(`DELETE FROM product_documents
 WHERE product_id IN (${PRODUCT_ID_LIST})
    OR brand_id = 'brd_6870000'
    OR (source_table = 'battery_documents' AND source_id IN
        (SELECT id FROM battery_documents WHERE manufacturer_id = ${MFR.id}));
DELETE FROM products WHERE id IN (${PRODUCT_ID_LIST});
DELETE FROM brands WHERE id = 'brd_6870000';
DELETE FROM discharge_rates WHERE battery_id = ${BATTERY.id};
DELETE FROM batteries WHERE id = ${BATTERY.id};
DELETE FROM power_components WHERE id IN ('ra687-pb-rect', 'ra687-glob');
DELETE FROM manufacturers WHERE id = ${MFR.id};
DELETE FROM memberships WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM users WHERE id = ${lit(ADMIN.id)};`);
}

/** The text between `begin` and `end` (inclusive) of the one migration whose name ends in `suffix`. */
function markedBlock(suffix: string, begin: string, end: string): string {
  const files = readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith(suffix));
  if (files.length !== 1) throw new Error(`expected one *${suffix} migration, found ${files.length}`);
  const source = readFileSync(join(MIGRATIONS_DIR, files[0]), "utf-8");
  const from = source.indexOf(begin);
  const to = source.indexOf(end);
  if (from < 0 || to < from) throw new Error(`${files[0]}: markers ${begin} / ${end} not found`);
  return source.slice(from, to + end.length);
}

/**
 * 0097's backfill block with its battery product statement replaced by 0103's marked block, which
 * copies b.review_status: since 0103 the products guard refuses a battery product that writes NULL.
 */
function registryBackfillBlock(): string {
  const registry = markedBlock("_product-registry.sql", BACKFILL_BEGIN, BACKFILL_END);
  const start = registry.indexOf("INSERT INTO products");
  const end = registry.indexOf(";", registry.indexOf("FROM batteries b", start)) + 1;
  if (start < 0 || end <= start || !registry.slice(start, end).includes("'prd_bat_'")) {
    throw new Error("0097 backfill: the battery product statement is not the first product statement");
  }
  const batteries = markedBlock("_battery-review-status.sql", BATTERY_BLOCK_BEGIN, BATTERY_BLOCK_END);
  return registry.slice(0, start) + batteries + registry.slice(end);
}

function seed(): void {
  cleanup();
  const rates = RATES.map(([minutes, amps]) => `(${BATTERY.id}, 1.75, ${minutes}, ${amps})`).join(", ");
  runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${MFR.id}, '${MFR.name}', 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,
  nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES (${BATTERY.id}, ${MFR.id}, ${lit(BATTERY.model)}, 'RA-687', 'VRLA', 12.0, 6,
  ${BATTERY.capacityAh}, 30.0, 330, 173, 220, 10, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name,
  source_citation, review_status, data_vintage)
VALUES ('ra687-pb-rect', 'rectifier_module', 'kereru',
  (SELECT id FROM manufacturers WHERE name = 'Eltek'), '${COMPONENT_MODEL}',
  'RA687 Kereru rectifier', 'RA-687 fixture', 'unreviewed', 'ra-2026-11');
INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name,
  source_citation, review_status, data_vintage)
VALUES ('ra687-glob', 'controller', NULL,
  (SELECT id FROM manufacturers WHERE name = 'Eltek'), '${GLOB_COMPONENT_MODEL}',
  'RA687 global controller', 'RA-687 fixture', 'unreviewed', 'ra-2026-11');
DELETE FROM memberships WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${lit(ADMIN.id)}, ${lit(ADMIN.email)}, 1, 'example.test', 'business', 'RA', '687', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(ADMIN.id)}, 'org_ebatt', 'admin', 'operator');
${registryBackfillBlock()}`);
}

/** Writes a fresh login token for the admin fixture and returns it. */
function issueToken(): string {
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  runSqlite(`UPDATE users SET verification_token = ${lit(token)}, verification_expires = datetime('now', '+1 hour')
WHERE id = ${lit(ADMIN.id)}`);
  return token;
}

interface HostResponse { status: number; setCookie: string[]; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-687 ${method} ${path}` });
    return { status: r.status, setCookie: r.headers.getSetCookie(), json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method,
      headers: { ...headers, host, connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, setCookie: res.headers["set-cookie"] ?? [], json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-687 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

async function signIn(host: string | null): Promise<string> {
  const done = await call("/api/auth/login/complete", host, { method: "POST", body: { token: issueToken() } });
  for (const c of done.setCookie) {
    const id = new RegExp(`(?:^|;\\s*)${NAME}=([^;]+)`).exec(c)?.[1];
    if (id && done.status === HTTP_OK) return `${NAME}=${id}`;
  }
  throw new Error(`login/complete on ${host ?? "default host"}: ${done.status} ${clip(done.raw)}`);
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

interface ProductItem {
  id: string;
  spec_id: string | null;
  visibility: string;
  trust_tier: string;
  review_status: string | null;
  data_vintage: string | null;
}

interface Page { status: number; products: ProductItem[]; total: number; raw: string }
interface ListOptions { cookie?: string; category?: string }

/** One page of the product list (anonymous unless a cookie is given). */
async function listPage(host: string | null, offset: number, opts: ListOptions = {}): Promise<Page> {
  const category = opts.category === undefined ? "" : `&category=${encodeURIComponent(opts.category)}`;
  const r = await call(`/api/v1/products?limit=${PAGE_LIMIT}&offset=${offset}${category}`, host, { cookie: opts.cookie });
  const body = result(r);
  return {
    status: r.status,
    products: (body.products as ProductItem[] | undefined) ?? [],
    total: Number(body.total ?? 0),
    raw: r.raw,
  };
}

/** Every visible product, paged in 200-row steps. */
async function listAll(host: string | null, opts: ListOptions = {}): Promise<Page & { products: ProductItem[] }> {
  const products: ProductItem[] = [];
  let offset = 0;
  let status = HTTP_OK;
  let total = 0;
  let raw = "";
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

interface RectifierRow { id: string; data_vintage: string }

function rectifierRows(): RectifierRow[] {
  return runSqlite(`SELECT id, data_vintage FROM power_components
WHERE component_type = 'rectifier_module' AND tenant_id IS NULL ORDER BY id`).map((row) => ({
    id: String(row.id),
    data_vintage: String(row.data_vintage),
  }));
}

/** RA-687a: anonymous rectifier list equals local D1's global rectifier set. */
async function legA(): Promise<void> {
  const expected = rectifierRows();
  const expectedBySpec = new Map(expected.map((row) => [row.id, row.data_vintage]));
  const list = await listAll(null, { category: "rectifier_module" });
  const returned = list.products.map((p) => String(p.spec_id));
  const sameSet = JSON.stringify([...returned].sort()) === JSON.stringify([...expectedBySpec.keys()].sort());
  const hasAll = RECTIFIER_IDS.every((id) => expectedBySpec.has(id) && returned.includes(id));
  const provenance = list.products.every((p) =>
    p.visibility === "public" && p.trust_tier === "T1" && p.review_status === "unreviewed" &&
    p.data_vintage === expectedBySpec.get(String(p.spec_id)));
  check("RA-687a", list.status === HTTP_OK && sameSet && hasAll && provenance,
    `list ${list.status}, total=${list.total}, returned=${returned.length}, expected=${expectedBySpec.size}, ` +
    `all7=${hasAll}, provenance=${provenance}` + (list.status === HTTP_OK ? "" : `; ${clip(list.raw)}`));
}

/** RA-687b: signed-in battery detail carries a product id that resolves to the battery spec. */
async function legB(cookie: string): Promise<string> {
  const detail = await call(`/api/v1/batteries/${BATTERY.id}`, null, { cookie });
  const productId = String(result(detail).product_id ?? "");
  const detailOk = detail.status === HTTP_OK && productId.length > 0;
  let resolved = false;
  let fields = "";
  if (productId.length > 0) {
    const product = await call(`/api/v1/products/${encodeURIComponent(productId)}`, null, { cookie });
    const body = result(product);
    const view = body.product as Record<string, unknown> | null | undefined;
    const spec = body.spec as Record<string, unknown> | null | undefined;
    resolved = product.status === HTTP_OK && view?.spec_table === "batteries" &&
      view?.spec_id === String(BATTERY.id) && Number(spec?.id) === BATTERY.id &&
      spec?.model_name === BATTERY.model;
    fields = `product ${product.status} spec_table=${String(view?.spec_table)} spec_id=${String(view?.spec_id)} ` +
      `spec.id=${String(spec?.id)} spec.model_name=${String(spec?.model_name)}` +
      (product.status === HTTP_OK ? "" : `; ${clip(product.raw)}`);
  }
  check("RA-687b", detailOk && resolved,
    `battery detail ${detail.status} product_id=${productId || "(none)"}; ${fields}` +
    (detail.status === HTTP_OK ? "" : `; ${clip(detail.raw)}`));
  return productId;
}

/** RA-687c: the private component is absent from both hosts and both details are 404 anonymously. */
async function legC(batteryProductId: string): Promise<void> {
  if (batteryProductId.length === 0) {
    check("RA-687c", false, "no battery product id captured by RA-687b; cannot assert the anonymous 404");
    return;
  }
  const defaultList = await listAll(null);
  const kereruList = await listAll(KERERU_HOST);
  const absent = (page: Page): boolean => !page.products.some((p) => p.id === COMPONENT_PRODUCT);
  const component = await call(`/api/v1/products/${encodeURIComponent(COMPONENT_PRODUCT)}`, null);
  const battery = await call(`/api/v1/products/${encodeURIComponent(batteryProductId)}`, null);
  const ok = defaultList.status === HTTP_OK && kereruList.status === HTTP_OK &&
    absent(defaultList) && absent(kereruList) &&
    component.status === HTTP_NOT_FOUND && battery.status === HTTP_NOT_FOUND;
  check("RA-687c", ok,
    `default list ${defaultList.status} (component absent=${absent(defaultList)}), ` +
    `kereru list ${kereruList.status} (component absent=${absent(kereruList)}), ` +
    `component detail ${component.status}, battery product detail ${battery.status}`);
}

/** RA-687d: an admin description edit reaches the public spec; a review-status edit is refused (EBATT-704). */
async function legD(cookie: string): Promise<void> {
  const before = await call(`/api/v1/products/${encodeURIComponent(GLOB_COMPONENT_PRODUCT)}`, null);
  const beforeView = result(before).product as Record<string, unknown> | null | undefined;
  const refused = await call(`/api/v1/admin/components/${GLOB_COMPONENT_ID}`, null, { method: "PATCH", body: { review_status: "flagged" }, cookie });
  const patched = await call(`/api/v1/admin/components/${GLOB_COMPONENT_ID}`, null, { method: "PATCH", body: { description: "RA-687d" }, cookie });
  const after = await call(`/api/v1/products/${encodeURIComponent(GLOB_COMPONENT_PRODUCT)}`, null);
  const view = result(after).product as Record<string, unknown> | null | undefined;
  const spec = result(after).spec as Record<string, unknown> | null | undefined;
  const ok = before.status === HTTP_OK && beforeView?.review_status === "unreviewed" &&
    refused.status === 400 && patched.status === HTTP_OK && after.status === HTTP_OK &&
    view?.review_status === "unreviewed" && view?.trust_tier === "T1" && spec?.description === "RA-687d";
  check("RA-687d", ok,
    `pre ${before.status} review_status=${String(beforeView?.review_status)}, refused ${refused.status}, patched ${patched.status}, post ${after.status} review_status=${String(view?.review_status)} trust_tier=${String(view?.trust_tier)} spec.description=${String(spec?.description)}` +
    (refused.status === 400 ? "" : `; ${clip(refused.raw)}`));
}

async function main(): Promise<void> {
  try {
    seed();
    console.log(`EBATT-687 seeded battery ${BATTERY.id}, components ${COMPONENT_ID}/${GLOB_COMPONENT_ID} and admin ${ADMIN.email}; BASE_URL=${BASE_URL}`);
    await legA();
    const cookie = await signIn(null);
    const productId = await legB(cookie);
    await legC(productId);
    await legD(cookie);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-687: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-687: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-687 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
