/**
 * EBATT-711 §8.A Runtime Acceptance — review records and the reviewer action. Browser-free,
 * against a Workers preview whose local D1 is migrated through 0102:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- catalogue-review
 * Legs RA-711a–i: operator review + evidence + product (a), API key refused (b), non-operator
 * admin refused (c), verified without a document date 400 (d), a changed attested value lapses
 * row/product/record (e), a stale re-review 409 (f), rectifier baseline unchanged (g), and two
 * raw UPDATEs raise on the live database (h, i).
 * Local-only: `new URL(BASE_URL).hostname` must be localhost, 127.0.0.1, [::1] or ::1; a
 * non-local target is one FAIL before any seed. `catalogue_reviews` is append-only, so records
 * are NOT deleted: counts are baseline-relative and the script prints what it left. It never
 * verifies a seeded row and never uses a product_documents id.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { sqlLit } from "./lib/probe-sql";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS } from "../src/lib/components/types";
import { extractKeyPrefix, generateRawKey, hashKey } from "../src/lib/api-keys/generate";
import { brandsFromManufacturersSql, productsFromPowerComponentsSql } from "../src/lib/products/registry-writer";
import { REVIEW_GUARD_MESSAGES, REVIEW_GUARD_TRIGGERS } from "../src/lib/catalogue-review/types";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const COMPONENT_A = "ra-711-a";
const COMPONENT_B = "ra-711-b";
const PRODUCT_A = "prd_pc_ra-711-a";
const PRODUCT_B = "prd_pc_ra-711-b";
const API_KEY_ID = "ak_ra711_probe";
const RAISED_STATUS = "verified";
const OPERATOR = { id: "711e0000-0000-4000-8000-000000000001", email: "ra711-operator@example.test", session: "711e0000-0000-4000-8000-000000000002" };
const KERERU = { id: "711e0000-0000-4000-8000-000000000003", email: "ra711-kereru@example.test", session: "711e0000-0000-4000-8000-000000000004" };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR.session}`;
const KERERU_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${KERERU.session}`;
const EVIDENCE = { title: "RA-711 datasheet", documentDate: "2026-10-01", sourceUrl: "https://example.test/ra-711.pdf" };
type Json = Record<string, unknown>;
interface Resp { status: number; raw: string; json: Json | null }
interface Snapshot { count: number; newest: Json | null; current: Json | null }
interface Baseline { rectifiers: Map<string, string>; a: Snapshot; b: Snapshot; min: { id: string; status: string; attested: unknown } }
const probe = createProbe("EBATT-711");
let seeded = false;
const clip = (value: unknown): string => { const text = typeof value === "string" ? value : JSON.stringify(value); return text.length > 300 ? `${text.slice(0, 300)}…` : text; };
const scalar = (sql: string): string | null => { const value = Object.values(runSqlite(sql)[0] ?? {})[0]; return value === null || value === undefined ? null : String(value); };
const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
const errorMessage = (response: Resp): string => { const error = response.json?.error as Json | undefined; return typeof error?.message === "string" ? error.message : ""; };
/** One same-origin request through the bounded helper; cookie or bearer, never both. */
async function request(path: string, init: { method?: string; body?: string; contentType?: string; cookie?: string; bearer?: string } = {}): Promise<Resp> {
  const headers: Record<string, string> = {};
  if (init.contentType) headers["content-type"] = init.contentType;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.bearer) headers.authorization = `Bearer ${init.bearer}`;
  const method = init.method ?? "GET";
  const response = await probeFetch(`${BASE_URL}${path}`, { method, body: init.body, headers }, { timeoutMs: TIMEOUT_MS, label: `EBATT-711 ${method} ${path}` });
  let json: Json | null = null;
  try {
    json = JSON.parse(response.text) as Json;
  } catch {
    json = null;
  }
  return { status: response.status, raw: response.text, json };
}
/** The operator-visible history for one power_components row; throws when the GET is not 200. */
async function history(id: string): Promise<Snapshot> {
  const response = await request(`/api/v1/admin/catalogue/reviews?table=power_components&id=${encodeURIComponent(id)}`, { cookie: COOKIE });
  if (response.status !== 200) throw new Error(`history ${id}: status ${response.status} ${clip(response.raw)}`);
  const result = resultOf(response);
  const records = Array.isArray(result.records) ? (result.records as Json[]) : [];
  return { count: records.length, newest: records[0] ?? null, current: (result.current ?? null) as Json | null };
}
/** A product's review_status, or null when the product route does not answer 200. */
async function productStatus(id: string): Promise<string | null> {
  const response = await request(`/api/v1/products/${id}`);
  if (response.status !== 200) return null;
  const product = (resultOf(response).product ?? {}) as Json;
  return product.review_status === undefined ? null : String(product.review_status);
}
/** id → review_status of every rectifier row (the RA-704e pattern). */
async function rectifiers(): Promise<Map<string, string>> {
  const response = await request("/api/v1/components?type=rectifier_module&review_status=all");
  if (response.status !== 200) throw new Error(`rectifiers: status ${response.status} ${clip(response.raw)}`);
  const list = resultOf(response).components;
  if (!Array.isArray(list)) throw new Error(`rectifiers: result.components is ${clip(list)}`);
  return new Map((list as Json[]).map((row) => [String(row.id), String(row.review_status)]));
}
/** Deletes every fixture this probe writes, in FK-safe order. Runs before seeding and in `finally`. */
function cleanup(): void {
  const a = sqlLit(COMPONENT_A);
  const b = sqlLit(COMPONENT_B);
  runSqlite(`DELETE FROM products WHERE spec_table = 'power_components' AND spec_id IN (${a}, ${b});
DELETE FROM power_components WHERE id IN (${a}, ${b});
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});
DELETE FROM users WHERE id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});`);
}
/** Seeds two components with their products, two admins with sessions and one API key. */
async function seed(): Promise<string> {
  cleanup();
  const rawKey = generateRawKey();
  const keyHash = await hashKey(rawKey);
  const users = (id: string, email: string, first: string): string =>
    `(${sqlLit(id)}, ${sqlLit(email)}, 1, 'example.test', 'business', ${sqlLit(first)}, '711', 'active', 'ebatt', 'admin')`;
  const session = (id: string, userId: string): string =>
    `(${sqlLit(id)}, ${sqlLit(userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1)`;
  runSqlite(`INSERT OR REPLACE INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name, depth_mm, source_citation, data_vintage)
VALUES (${sqlLit(COMPONENT_A)}, 'controller', NULL, (SELECT id FROM manufacturers WHERE name = 'Eltek'), 'RA-711-A', 'RA-711 probe A', 100, 'EBATT-711 fixture', 'ra-2026-11'),
       (${sqlLit(COMPONENT_B)}, 'controller', NULL, (SELECT id FROM manufacturers WHERE name = 'Eltek'), 'RA-711-B', 'RA-711 probe B', 100, 'EBATT-711 fixture', 'ra-2026-11');
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES ${users(OPERATOR.id, OPERATOR.email, "RA711")}, ${users(KERERU.id, KERERU.email, "RA711PB")};
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES
  (${sqlLit(OPERATOR.id)}, 'org_ebatt', 'admin', 'operator'),
  (${sqlLit(KERERU.id)}, 'org_kereru', 'admin', 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${session(OPERATOR.session, OPERATOR.id)}, ${session(KERERU.session, KERERU.id)};
INSERT OR REPLACE INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(API_KEY_ID)}, ${sqlLit(keyHash)}, ${sqlLit(extractKeyPrefix(rawKey))}, 'ebatt', ${sqlLit(OPERATOR.id)}, 'RA-711 probe key');`);
  runSqlite(brandsFromManufacturersSql(`m.id = (SELECT manufacturer_id FROM power_components WHERE id = ${sqlLit(COMPONENT_A)})`));
  runSqlite(productsFromPowerComponentsSql(`pc.id IN (${sqlLit(COMPONENT_A)}, ${sqlLit(COMPONENT_B)})`));
  return rawKey;
}
/** The baseline every leg counts against: rectifier statuses, A/B history and the A6 no-op row. */
async function readBaseline(): Promise<Baseline> {
  const a = await history(COMPONENT_A);
  const b = await history(COMPONENT_B);
  const minId = scalar("SELECT id FROM power_components ORDER BY id LIMIT 1");
  if (minId === null) throw new Error("no power_components row exists for the A6 baseline");
  const min = await history(minId);
  if (min.current === null) throw new Error(`A6 baseline row ${minId} has no history current`);
  const status = min.current.reviewStatus;
  if (typeof status !== "string") throw new Error(`A6 baseline row ${minId} has no review status`);
  return { rectifiers: await rectifiers(), a, b, min: { id: minId, status, attested: min.current.attested } };
}
/** The RA-711a body: one row, verified, with the values the caller was shown. */
function reviewBody(id: string, attested: unknown): string {
  return JSON.stringify({ table: "power_components", status: "verified", rows: [{ id, attested }], evidence: EVIDENCE, note: "RA-711 probe" });
}
/** A raw UPDATE expected to raise `REVIEW_GUARD_MESSAGES.raise`; null when it did. */
function rawUpdateRefused(sql: string): string | null {
  try {
    runSqlite(sql);
    return "the raw UPDATE was accepted";
  } catch (error) {
    const message = errorText(error);
    return message.includes(REVIEW_GUARD_MESSAGES.raise) ? null : `aborted with "${message}"`;
  }
}
async function legA(base: Baseline): Promise<string | null> {
  const attested = base.a.current?.attested;
  if (attested === undefined) return "baseline A has no current.attested";
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(COMPONENT_A, attested), cookie: COOKIE });
  if (response.status !== 200) return `POST ${response.status} ${errorMessage(response)} ${clip(response.raw)}`;
  const reviewed = resultOf(response).reviewed;
  const reviewId = Array.isArray(reviewed) ? Number((reviewed[0] as Json | undefined)?.reviewId) : NaN;
  if (!Number.isFinite(reviewId)) return `result.reviewed=${clip(reviewed)}`;
  if (await productStatus(PRODUCT_A) !== "verified") return `${PRODUCT_A} is not verified`;
  if (await productStatus(PRODUCT_B) !== "unreviewed") return `${PRODUCT_B} is not unreviewed`;
  const after = await history(COMPONENT_A);
  if (after.count !== base.a.count + 1) return `A history ${base.a.count} -> ${after.count}`;
  if (after.newest?.action !== "review") return `newest action=${String(after.newest?.action)}`;
  if (after.newest?.statusAfter !== "verified") return `newest statusAfter=${String(after.newest?.statusAfter)}`;
  const reviewer = (after.newest?.reviewer ?? {}) as Json;
  if (reviewer.email !== OPERATOR.email) return `reviewer.email=${String(reviewer.email)}`;
  const evidence = (after.newest?.evidence ?? {}) as Json;
  if (evidence.title !== EVIDENCE.title || evidence.documentDate !== EVIDENCE.documentDate) return `evidence=${clip(evidence)}`;
  const min = await history(base.min.id);
  if (min.current === null) return `A6 row ${base.min.id} lost its history current`;
  if (min.current.reviewStatus !== base.min.status) return `A6 row ${base.min.id} status moved`;
  if (JSON.stringify(min.current.attested) !== JSON.stringify(base.min.attested)) return `A6 row ${base.min.id} attested values moved`;
  return null;
}
async function legB(rawKey: string): Promise<string | null> {
  const before = (await history(COMPONENT_A)).count;
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(COMPONENT_A, {}), bearer: rawKey });
  if (response.status !== 403) return `API-key POST ${response.status} ${clip(response.raw)}`;
  const after = (await history(COMPONENT_A)).count;
  return after === before ? null : `A history moved ${before} -> ${after}`;
}
async function legC(base: Baseline): Promise<string | null> {
  const before = (await history(COMPONENT_B)).count;
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(COMPONENT_B, base.b.current?.attested ?? {}), cookie: KERERU_COOKIE });
  if (response.status !== 403) return `non-operator POST ${response.status} ${clip(response.raw)}`;
  if (await productStatus(PRODUCT_B) !== "unreviewed") return `${PRODUCT_B} is not unreviewed`;
  const after = (await history(COMPONENT_B)).count;
  return after === before ? null : `B history moved ${before} -> ${after}`;
}
async function legD(): Promise<string | null> {
  const before = (await history(COMPONENT_B)).count;
  const body = JSON.stringify({ table: "power_components", status: "verified", rows: [{ id: COMPONENT_B, attested: {} }], evidence: { title: "RA-711 datasheet", sourceUrl: EVIDENCE.sourceUrl }, note: "RA-711 probe" });
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body, cookie: COOKIE });
  if (response.status !== 400) return `no-date POST ${response.status} ${clip(response.raw)}`;
  if (await productStatus(PRODUCT_B) !== "unreviewed") return `${PRODUCT_B} is not unreviewed`;
  const after = (await history(COMPONENT_B)).count;
  return after === before ? null : `B history moved ${before} -> ${after}`;
}
async function legE(): Promise<string | null> {
  const before = (await history(COMPONENT_A)).count;
  const row: Readonly<Record<string, string>> = {
    id: COMPONENT_A, component_type: "controller", sector: "dc_power", tenant_id: "", manufacturer: "Eltek",
    model_number: "RA-711-A", name: "RA-711 probe A", depth_mm: "120", source_citation: "EBATT-711 fixture",
    review_status: "verified", data_vintage: "ra-2026-11",
  };
  const csv = [COMPONENT_CSV_COLUMNS.join(","), COMPONENT_CSV_COLUMNS.map((column) => row[column] ?? "").join(",")].join("\n");
  const response = await request("/api/v1/components/import", { method: "POST", contentType: "text/csv", body: csv, cookie: COOKIE });
  if (response.status !== 200) return `import ${response.status} ${clip(response.raw)}`;
  const result = resultOf(response);
  if (result.updated !== 1) return `result.updated=${String(result.updated)}`;
  if (await productStatus(PRODUCT_A) !== "unreviewed") return `${PRODUCT_A} is not unreviewed`;
  const after = await history(COMPONENT_A);
  if (after.count !== before + 1) return `A history ${before} -> ${after.count}`;
  if (after.newest?.action !== "lapse") return `newest action=${String(after.newest?.action)}`;
  if (after.newest?.statusBefore !== "verified") return `newest statusBefore=${String(after.newest?.statusBefore)}`;
  const pointer = scalar(`SELECT last_review_id FROM power_components WHERE id = ${sqlLit(COMPONENT_A)}`);
  return pointer === String(after.newest?.id) ? null : `last_review_id=${String(pointer)} newest=${String(after.newest?.id)}`;
}
async function legF(base: Baseline): Promise<string | null> {
  const before = (await history(COMPONENT_A)).count;
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body: reviewBody(COMPONENT_A, base.a.current?.attested ?? {}), cookie: COOKIE });
  if (response.status !== 409) return `stale POST ${response.status} ${clip(response.raw)}`;
  const after = (await history(COMPONENT_A)).count;
  if (after !== before) return `A history moved ${before} -> ${after}`;
  const status = scalar(`SELECT review_status FROM power_components WHERE id = ${sqlLit(COMPONENT_A)}`);
  return status === "unreviewed" ? null : `A review_status=${String(status)}`;
}
async function legG(base: Baseline): Promise<string | null> {
  const after = await rectifiers();
  if (after.size !== base.rectifiers.size) return `rectifier count ${base.rectifiers.size} -> ${after.size}`;
  for (const [id, status] of base.rectifiers) {
    if (!after.has(id)) return `rectifier ${id} disappeared`;
    if (after.get(id) !== status) return `rectifier ${id} moved ${status} -> ${String(after.get(id))}`;
    if (after.get(id) !== "unreviewed") return `rectifier ${id} status=${String(after.get(id))}`;
  }
  return null;
}
async function legH(): Promise<string | null> {
  const names = REVIEW_GUARD_TRIGGERS.map((name) => sqlLit(name)).join(", ");
  const present = new Set(runSqlite(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN (${names})`).map((row) => String(row.name)));
  const missing = REVIEW_GUARD_TRIGGERS.filter((name) => !present.has(name));
  if (missing.length > 0) return `missing trigger(s): ${missing.join(", ")}`;
  const refused = rawUpdateRefused(`UPDATE power_components SET review_status = ${sqlLit(RAISED_STATUS)} WHERE id = ${sqlLit(COMPONENT_B)}`);
  if (refused !== null) return refused;
  const status = scalar(`SELECT review_status FROM power_components WHERE id = ${sqlLit(COMPONENT_B)}`);
  return status === "unreviewed" ? null : `B review_status=${String(status)}`;
}
async function legI(): Promise<string | null> {
  const refused = rawUpdateRefused(
    `UPDATE power_components SET review_status = ${sqlLit(RAISED_STATUS)}, last_review_id = ` +
      `(SELECT MAX(id) FROM catalogue_reviews WHERE spec_table = ${sqlLit("power_components")} ` +
      `AND spec_id = ${sqlLit(COMPONENT_A)} AND action = ${sqlLit("review")}) WHERE id = ${sqlLit(COMPONENT_B)}`,
  );
  if (refused !== null) return refused;
  const status = scalar(`SELECT review_status FROM power_components WHERE id = ${sqlLit(COMPONENT_B)}`);
  return status === "unreviewed" ? null : `B review_status=${String(status)}`;
}
async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("711-setup", `refusing non-local target ${host}: this probe inserts review records`);
    probe.finish();
    return;
  }
  try {
    const table = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalogue_reviews'");
    if (table === null) throw new Error("catalogue_reviews is absent; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    const rawKey = await seed();
    seeded = true;
    const base = await readBaseline();
    await probe.leg("711a", () => legA(base));
    await probe.leg("711b", () => legB(rawKey));
    await probe.leg("711c", () => legC(base));
    await probe.leg("711d", () => legD());
    await probe.leg("711e", () => legE());
    await probe.leg("711f", () => legF(base));
    await probe.leg("711g", () => legG(base));
    await probe.leg("711h", () => legH());
    await probe.leg("711i", () => legI());
  } catch (error) {
    probe.fail("711-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  const left = scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'power_components' AND spec_id IN (${sqlLit(COMPONENT_A)}, ${sqlLit(COMPONENT_B)})`);
  console.log(`EBATT-711 left ${String(left)} catalogue_reviews row(s) for ${COMPONENT_A}/${COMPONENT_B} (append-only).`);
  probe.finish();
}
main().catch((error: unknown) => {
  console.error(`FAIL  RA-711 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
