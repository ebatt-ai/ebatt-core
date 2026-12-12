/**
 * EBATT-714 §8.A Runtime Acceptance — the evidence store and the reviewer console. Browser-free,
 * against a Workers preview whose local D1 is migrated through 0102:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- review-console
 * Legs RA-714a–g: the operator stores a PDF (a), the file streams and refuses (b), the queue groups
 * by brand with a label for every attested value (c), the action records what was shown (d), the
 * console page gate (e), the evidence list (f), and refusals write nothing (g).
 * Local-only: `new URL(BASE_URL).hostname` must be localhost, 127.0.0.1, [::1] or ::1; a non-local
 * target is one FAIL before any seed. The probe seeds its own manufacturer, brand, component,
 * product, two admins and their sessions, and removes them in `finally`. The review record it causes
 * and the evidence row that record cites are append-only / protected by a foreign key, so they are
 * left in place and the probe prints how many. It never verifies a seeded row and never fetches an
 * external URL.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { OPERATOR_ORG_ID } from "../src/lib/orgs/types";
import { computeSha256 } from "../src/lib/doc-register/storage";
import { brandsFromManufacturersSql, productsFromPowerComponentsSql } from "../src/lib/products/registry-writer";
import { EVIDENCE_ID_PREFIX, EVIDENCE_SOURCE_TABLE, evidenceFilePath } from "../src/lib/products/evidence-types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const MAKER_ID = 714714;
const MAKER_NAME = "RA-714 Probe Maker";
const BRAND_ID = "brd_714714";
const COMPONENT_ID = "ra-714-a";
const OPERATOR = { id: "714e0000-0000-4000-8000-000000000001", email: "ra714-operator@example.test", session: "714e0000-0000-4000-8000-000000000002" };
const KERERU = { id: "714e0000-0000-4000-8000-000000000003", email: "ra714-kereru@example.test", session: "714e0000-0000-4000-8000-000000000004" };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR.session}`;
const KERERU_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${KERERU.session}`;
const EVIDENCE_TITLE = "RA-714 evidence";
const EVIDENCE_DATE = "2026-10-01";
const LOGIN_LOCATION = "/auth/login?returnTo=%2Fadmin-catalogue-review";
const EVIDENCE_PATH = "/api/v1/admin/catalogue/evidence";
const UPLOAD_SIZE_MESSAGE = "content-length is missing, not an integer, or over the upload limit";
const PDF_TEXT = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF";
const NOT_PDF_TEXT = "RA-714 not a pdf";

type Json = Record<string, unknown>;
interface Resp { status: number; text: string; headers: Headers; rawBody: Uint8Array }
interface EvidenceDoc { id: string; title: string; issuedDate: string; sourceUrl: string; sha256: string }
interface RequestOptions { method?: string; json?: unknown; body?: BodyInit; contentType?: string; contentLength?: string; cookie?: string; redirect?: RequestRedirect }

const probe = createProbe("EBATT-714");
const encoder = new TextEncoder();
const pdfBytes = encoder.encode(PDF_TEXT);
let seeded = false;
/** Evidence rows this probe's own 201 responses created; cleanup deletes the uncited ones. */
const createdEvidence: string[] = [];
/** The queue row RA-714c read, re-sent unchanged by RA-714d (§2.1). */
let readRow: { id: string; attested: Json; columns: { column?: unknown; label?: unknown }[] } | null = null;
let evidenceId = "";
let baselineTotal = 0;

const clip = (value: unknown): string => { const text = typeof value === "string" ? value : JSON.stringify(value); return text.length > 300 ? `${text.slice(0, 300)}…` : text; };
const scalar = (sql: string): string | null => { const value = Object.values(runSqlite(sql)[0] ?? {})[0]; return value === null || value === undefined ? null : String(value); };
const resultOf = (response: { json: Json | null }): Json => (response.json?.result ?? {}) as Json;
const errorMessage = (response: { json: Json | null }): string => { const error = response.json?.error as Json | undefined; return typeof error?.message === "string" ? error.message : ""; };
const parseJson = (text: string): Json | null => { try { return JSON.parse(text) as Json; } catch { return null; } };

/** One same-origin request through the bounded helper; a cookie at most, never a bearer. */
async function request(path: string, options: RequestOptions = {}): Promise<Resp & { json: Json | null }> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.contentType) headers["content-type"] = options.contentType;
  if (options.contentLength) headers["content-length"] = options.contentLength;
  const body = options.json === undefined ? options.body : JSON.stringify(options.json);
  if (options.json !== undefined) headers["content-type"] = "application/json";
  const method = options.method ?? "GET";
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method, body, headers, redirect: options.redirect },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-714 ${method} ${path}` },
  );
  return { status: response.status, text: response.text, headers: response.headers, rawBody: response.rawBody, json: parseJson(response.text) };
}

/** The multipart envelope: a single `file` part plus one part per metadata field. */
function multipartForm(fields: Record<string, string>): FormData {
  const form = new FormData();
  form.set("file", new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" }), "ra-714.pdf");
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

/** A hand-built multipart body with an explicit content-length (plan T1, B1's fallback). */
function handBuiltMultipart(fields: Record<string, string>): { body: Uint8Array; contentType: string; contentLength: string } {
  const boundary = "----ebatt714boundary";
  const parts: Uint8Array[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ra-714.pdf"\r\nContent-Type: application/pdf\r\n\r\n`));
  parts.push(pdfBytes);
  parts.push(encoder.encode(`\r\n--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { body.set(part, offset); offset += part.byteLength; }
  return { body, contentType: `multipart/form-data; boundary=${boundary}`, contentLength: String(body.byteLength) };
}

const METADATA = { documentType: "datasheet", title: EVIDENCE_TITLE, issuedDate: EVIDENCE_DATE };

/**
 * POST the PDF as multipart. `FormData` lets undici set content-length; when the preview's A2 gate
 * refuses that header anyway, the same upload is retried with a hand-built body (plan T1). The gate
 * is never weakened in the route.
 */
async function uploadEvidence(cookie: string): Promise<Resp & { json: Json | null }> {
  const first = await request(EVIDENCE_PATH, { method: "POST", body: multipartForm(METADATA), cookie });
  if (first.status !== 400 || !first.text.includes(UPLOAD_SIZE_MESSAGE)) return first;
  const fallback = handBuiltMultipart(METADATA);
  return request(EVIDENCE_PATH, {
    method: "POST", body: fallback.body as unknown as BodyInit,
    contentType: fallback.contentType, contentLength: fallback.contentLength, cookie,
  });
}

/** Deletes every fixture this probe writes, in FK-safe order; cited evidence rows stay. */
function cleanup(): void {
  const ids = createdEvidence.map((id) => sqlLit(id)).join(", ");
  const scope = ids === "" ? `title = ${sqlLit(EVIDENCE_TITLE)}` : `(id IN (${ids}) OR title = ${sqlLit(EVIDENCE_TITLE)})`;
  runSqlite(`DELETE FROM product_documents WHERE source_table = ${sqlLit(EVIDENCE_SOURCE_TABLE)}
  AND owner_org_id = ${sqlLit(OPERATOR_ORG_ID)} AND ${scope}
  AND id NOT IN (SELECT evidence_document_id FROM catalogue_reviews WHERE evidence_document_id IS NOT NULL);
DELETE FROM products WHERE spec_table = 'power_components' AND spec_id = ${sqlLit(COMPONENT_ID)};
DELETE FROM power_components WHERE id = ${sqlLit(COMPONENT_ID)};
DELETE FROM brands WHERE id = ${sqlLit(BRAND_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MAKER_ID)} OR name = ${sqlLit(MAKER_NAME)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});
DELETE FROM users WHERE id IN (${sqlLit(OPERATOR.id)}, ${sqlLit(KERERU.id)});`);
}

/** Seeds the fixture: one manufacturer/brand/component/product and two admins with sessions. */
function seed(): void {
  cleanup();
  const users = (id: string, email: string, first: string): string =>
    `(${sqlLit(id)}, ${sqlLit(email)}, 1, 'example.test', 'business', ${sqlLit(first)}, '714', 'active', 'ebatt', 'admin')`;
  const session = (id: string, userId: string): string =>
    `(${sqlLit(id)}, ${sqlLit(userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1)`;
  runSqlite(`INSERT OR REPLACE INTO manufacturers (id, name) VALUES (${sqlInt(MAKER_ID)}, ${sqlLit(MAKER_NAME)});
INSERT OR REPLACE INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name, depth_mm, source_citation, data_vintage)
VALUES (${sqlLit(COMPONENT_ID)}, 'controller', NULL, ${sqlInt(MAKER_ID)}, 'RA-714-A', 'RA-714 probe', 100, 'EBATT-714 fixture', 'ra-2026-11');
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES ${users(OPERATOR.id, OPERATOR.email, "RA714")}, ${users(KERERU.id, KERERU.email, "RA714PB")};
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES
  (${sqlLit(OPERATOR.id)}, 'org_ebatt', 'admin', 'operator'),
  (${sqlLit(KERERU.id)}, 'org_kereru', 'admin', 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${session(OPERATOR.session, OPERATOR.id)}, ${session(KERERU.session, KERERU.id)};`);
  runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MAKER_ID)}`));
  runSqlite(productsFromPowerComponentsSql(`pc.id = ${sqlLit(COMPONENT_ID)}`));
}

/** The evidence rows a review record cites, and the review records for the fixture row. */
function leftInPlace(): { citedEvidence: number; reviewRecords: number } {
  return {
    citedEvidence: Number(scalar(`SELECT COUNT(*) FROM product_documents WHERE source_table = ${sqlLit(EVIDENCE_SOURCE_TABLE)} AND owner_org_id = ${sqlLit(OPERATOR_ORG_ID)} AND title = ${sqlLit(EVIDENCE_TITLE)}`) ?? 0),
    reviewRecords: Number(scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'power_components' AND spec_id = ${sqlLit(COMPONENT_ID)}`) ?? 0),
  };
}

/** The unfiltered unreviewed queue total, or null with the failure text. */
async function unreviewedTotal(): Promise<{ total: number | null; failure: string | null }> {
  const response = await request(`/api/v1/admin/catalogue/queue?table=power_components&status=unreviewed`, { cookie: COOKIE });
  if (response.status !== 200) return { total: null, failure: `queue ${response.status} ${clip(response.text)}` };
  const total = resultOf(response).total;
  return typeof total === "number" ? { total, failure: null } : { total: null, failure: `total=${clip(total)}` };
}

async function legA(): Promise<string | null> {
  const response = await uploadEvidence(COOKIE);
  if (response.status !== 201) return `POST ${response.status} ${errorMessage(response)} ${clip(response.text)}`;
  const document = (resultOf(response).document ?? {}) as Partial<EvidenceDoc>;
  if (typeof document.id !== "string" || !document.id.startsWith(EVIDENCE_ID_PREFIX)) return `id=${clip(document.id)}`;
  evidenceId = document.id;
  createdEvidence.push(evidenceId);
  const expected = await computeSha256(pdfBytes.buffer as ArrayBuffer);
  if (document.sha256 !== expected) return `sha256=${clip(document.sha256)} (expected ${expected})`;
  if (document.sourceUrl !== evidenceFilePath(evidenceId)) return `sourceUrl=${clip(document.sourceUrl)}`;
  const row = runSqlite(`SELECT visibility, owner_org_id, source_table, source_id FROM product_documents WHERE id = ${sqlLit(evidenceId)}`)[0];
  if (row === undefined) return "no product_documents row";
  if (row.visibility !== "org_private") return `visibility=${String(row.visibility)}`;
  if (row.owner_org_id !== OPERATOR_ORG_ID) return `owner_org_id=${String(row.owner_org_id)}`;
  if (row.source_table !== EVIDENCE_SOURCE_TABLE) return `source_table=${String(row.source_table)}`;
  return row.source_id === evidenceId ? null : `source_id=${String(row.source_id)}`;
}

async function legB(): Promise<string | null> {
  if (evidenceId === "") return "RA-714a produced no evidence id";
  const operator = await request(evidenceFilePath(evidenceId), { cookie: COOKIE });
  if (operator.status !== 200) return `operator GET ${operator.status} ${clip(operator.text)}`;
  if (operator.rawBody.byteLength !== pdfBytes.byteLength) return `bytes ${pdfBytes.byteLength} -> ${operator.rawBody.byteLength}`;
  for (let index = 0; index < pdfBytes.byteLength; index += 1) {
    if (operator.rawBody[index] !== pdfBytes[index]) return `byte ${index} differs`;
  }
  const kereru = await request(evidenceFilePath(evidenceId), { cookie: KERERU_COOKIE });
  if (kereru.status !== 403) return `non-operator GET ${kereru.status} ${clip(kereru.text)}`;
  const anonymous = await request(evidenceFilePath(evidenceId));
  return anonymous.status === 401 ? null : `anonymous GET ${anonymous.status} ${clip(anonymous.text)}`;
}

async function legC(): Promise<string | null> {
  const all = await unreviewedTotal();
  if (all.failure !== null || all.total === null) return all.failure ?? "no total";
  baselineTotal = all.total;
  const filtered = await request(`/api/v1/admin/catalogue/queue?table=power_components&status=unreviewed&manufacturerId=${sqlInt(MAKER_ID)}`, { cookie: COOKIE });
  if (filtered.status !== 200) return `filtered queue ${filtered.status} ${clip(filtered.text)}`;
  const result = resultOf(filtered);
  if (result.total !== 1) return `filtered total=${String(result.total)}`;
  const rows = Array.isArray(result.rows) ? (result.rows as Json[]) : [];
  const row = rows.find((entry) => entry.id === COMPONENT_ID);
  if (row === undefined) return `rows=${clip(rows.map((entry) => entry.id))}`;
  const brand = (row.brand ?? {}) as Json;
  if (brand.name !== MAKER_NAME) return `brand.name=${clip(brand.name)}`;
  const attested = (row.attested ?? {}) as Json;
  if (attested.model_number !== "RA-714-A") return `attested.model_number=${clip(attested.model_number)}`;
  const columns = Array.isArray(result.columns) ? (result.columns as { column?: unknown; label?: unknown }[]) : [];
  const labelled = new Set(columns.filter((column) => typeof column.label === "string" && column.label !== "").map((column) => String(column.column)));
  const unlabelled = Object.keys(attested).filter((key) => !labelled.has(key));
  if (unlabelled.length > 0) return `no labelled column for ${unlabelled.join(", ")}`;
  readRow = { id: COMPONENT_ID, attested, columns };
  return null;
}

async function legD(): Promise<string | null> {
  if (readRow === null) return "RA-714c read no queue row";
  if (evidenceId === "") return "RA-714a produced no evidence id";
  const body = {
    table: "power_components",
    status: "verified",
    rows: [{ id: readRow.id, attested: readRow.attested }],
    evidence: { documentId: evidenceId },
    note: "RA-714 probe",
  };
  const response = await request("/api/v1/admin/catalogue/reviews", { method: "POST", json: body, cookie: COOKIE });
  if (response.status !== 200) return `POST ${response.status} ${errorMessage(response)} ${clip(response.text)}`;
  const reviewed = resultOf(response).reviewed;
  if (!Array.isArray(reviewed) || reviewed.length !== 1) return `reviewed=${clip(reviewed)}`;
  const after = await unreviewedTotal();
  if (after.failure !== null || after.total === null) return after.failure ?? "no total";
  if (after.total !== baselineTotal - 1) return `unreviewed total ${baselineTotal} -> ${after.total}`;
  const history = await request(`/api/v1/admin/catalogue/reviews?table=power_components&id=${encodeURIComponent(COMPONENT_ID)}`, { cookie: COOKIE });
  if (history.status !== 200) return `history ${history.status} ${clip(history.text)}`;
  const records = resultOf(history).records;
  const newest = Array.isArray(records) ? ((records[0] ?? {}) as Json) : {};
  const evidence = (newest.evidence ?? {}) as Json;
  if (evidence.documentId !== evidenceId) return `history evidence.documentId=${clip(evidence.documentId)}`;
  if (evidence.title !== EVIDENCE_TITLE) return `history evidence.title=${clip(evidence.title)}`;
  if (evidence.documentDate !== EVIDENCE_DATE) return `history evidence.documentDate=${clip(evidence.documentDate)}`;
  const verified = await request(`/api/v1/admin/catalogue/queue?table=power_components&status=verified&manufacturerId=${sqlInt(MAKER_ID)}`, { cookie: COOKIE });
  if (verified.status !== 200) return `verified queue ${verified.status} ${clip(verified.text)}`;
  const rows = Array.isArray(resultOf(verified).rows) ? (resultOf(verified).rows as Json[]) : [];
  const row = rows.find((entry) => entry.id === COMPONENT_ID);
  if (row === undefined) return "the verified queue does not list the fixture row";
  const latest = (row.latestReview ?? {}) as Json;
  const latestEvidence = (latest.evidence ?? {}) as Json;
  return latestEvidence.documentId === evidenceId ? null : `latestReview.evidence.documentId=${clip(latestEvidence.documentId)}`;
}

async function legE(): Promise<string | null> {
  const operator = await request("/admin-catalogue-review", { cookie: COOKIE, redirect: "manual" });
  if (operator.status !== 200) return `operator page ${operator.status} ${clip(operator.text)}`;
  if (!operator.text.includes("Catalogue Review")) return "the page HTML does not name the console";
  const kereru = await request("/admin-catalogue-review", { cookie: KERERU_COOKIE, redirect: "manual" });
  if (kereru.status !== 404) return `non-operator page ${kereru.status}`;
  const anonymous = await request("/admin-catalogue-review", { redirect: "manual" });
  if (anonymous.status !== 307) return `anonymous page ${anonymous.status}`;
  const location = anonymous.headers.get("location") ?? "";
  return location.includes(LOGIN_LOCATION) ? null : `location=${clip(location)}`;
}

async function legF(): Promise<string | null> {
  if (evidenceId === "") return "RA-714a produced no evidence id";
  const operator = await request(EVIDENCE_PATH, { cookie: COOKIE });
  if (operator.status !== 200) return `operator list ${operator.status} ${clip(operator.text)}`;
  const documents = resultOf(operator).documents;
  if (!Array.isArray(documents)) return `documents=${clip(documents)}`;
  const document = (documents as Json[]).find((entry) => entry.id === evidenceId);
  if (document === undefined) return "the stored document is not listed";
  if (document.title !== EVIDENCE_TITLE) return `title=${clip(document.title)}`;
  if (document.issuedDate !== EVIDENCE_DATE) return `issuedDate=${clip(document.issuedDate)}`;
  const kereru = await request(EVIDENCE_PATH, { cookie: KERERU_COOKIE });
  return kereru.status === 403 ? null : `non-operator list ${kereru.status} ${clip(kereru.text)}`;
}

async function legG(): Promise<string | null> {
  const before = scalar(`SELECT COUNT(*) FROM product_documents WHERE source_table = ${sqlLit(EVIDENCE_SOURCE_TABLE)} AND owner_org_id = ${sqlLit(OPERATOR_ORG_ID)}`);
  const httpUrl = await request(EVIDENCE_PATH, {
    method: "POST", cookie: COOKIE,
    json: { ...METADATA, url: "http://example.test/ra-714.pdf" },
  });
  if (httpUrl.status !== 400) return `http URL POST ${httpUrl.status} ${clip(httpUrl.text)}`;
  const notPdf = multipartForm(METADATA);
  notPdf.set("file", new Blob([NOT_PDF_TEXT as unknown as BlobPart], { type: "application/pdf" }), "ra-714.pdf");
  const nonPdf = await request(EVIDENCE_PATH, { method: "POST", body: notPdf, cookie: COOKIE });
  if (nonPdf.status !== 400) return `non-PDF POST ${nonPdf.status} ${clip(nonPdf.text)}`;
  const refused = await uploadEvidence(KERERU_COOKIE);
  if (refused.status !== 403) return `non-operator POST ${refused.status} ${clip(refused.text)}`;
  const after = scalar(`SELECT COUNT(*) FROM product_documents WHERE source_table = ${sqlLit(EVIDENCE_SOURCE_TABLE)} AND owner_org_id = ${sqlLit(OPERATOR_ORG_ID)}`);
  return after === before ? null : `evidence rows moved ${String(before)} -> ${String(after)}`;
}

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("714-setup", `refusing non-local target ${host}: this probe writes review records`);
    probe.finish();
    return;
  }
  try {
    const table = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalogue_reviews'");
    if (table === null) throw new Error("catalogue_reviews is absent; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    seed();
    seeded = true;
    await probe.leg("714a", () => legA());
    await probe.leg("714b", () => legB());
    await probe.leg("714c", () => legC());
    await probe.leg("714d", () => legD());
    await probe.leg("714e", () => legE());
    await probe.leg("714f", () => legF());
    await probe.leg("714g", () => legG());
  } catch (error) {
    probe.fail("714-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  const left = leftInPlace();
  console.log(`EBATT-714 left ${left.citedEvidence} cited evidence row(s) and ${left.reviewRecords} catalogue_reviews row(s) for ${COMPONENT_ID} (append-only / foreign key).`);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-714 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
