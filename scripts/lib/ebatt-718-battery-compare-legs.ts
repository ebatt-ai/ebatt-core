/**
 * EBATT-718 §8.A fixture, local-D1 seeds and legs RA-718a–g, used only by
 * scripts/verify-battery-datasheet-compare.ts (split only to keep that probe under the file-length
 * cap; precedent scripts/lib/ebatt-715-battery-review-legs.ts:1-10). Each leg returns `null` on pass
 * or the reason string; the probe records them with `probe.leg`. `seedOnlyCheck` embeds a read-back.
 */
import { sqlInt, sqlLit } from "./probe-sql";
import { probeFetch } from "./probe-fetch";
import { runSqlite } from "./local-d1-sqlite";
import { OPERATOR_ORG_ID } from "../../src/lib/orgs/types";
import { brandsFromManufacturersSql, productsFromBatteriesSql } from "../../src/lib/products/registry-writer";
import { MACHINE_READ_LABEL } from "../../src/lib/datasheet-compare/types";

const MANUFACTURER_ID = 7180000;
const MANUFACTURER_NAME = "EBATT-718 Fixture Co";
const BATTERY_ID = 7180001;
const MODEL = "EBATT718-12V150";
const PRODUCT_RANGE = "EBATT718";
const EXTRACTION_READY = 7180001, EXTRACTION_EVIDENCE = 7180002, EXTRACTION_PENDING = 7180003;
const UPLOAD_SIZE_MESSAGE = "content-length is missing, not an integer, or over the upload limit";
const PDF_TEXT = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF";
const SUMMARY = "1 difference found by the machine reading; 4 values it did not read";
const FIELDS_COUNTS = { differs: 0, missing: 4, extractedOnly: 0, equal: 11 }, CELLS_COUNTS = { differs: 1, missing: 0, extractedOnly: 0, equal: 5 };
const RATES = [[1.75, 60, 100], [1.75, 120, 60], [1.75, 240, 35], [1.8, 60, 90], [1.8, 120, 55], [1.8, 240, 32]] as const;
/** The reading agrees except one current (+5 %: 100 -> 105 A). */
const EXTRACTED_RATES = [[1.75, 60, 105], ...RATES.slice(1)] as const;
const NOT_READ = ["design_life_years", "capacity_rate_hours", "end_cell_voltage", "capacity_ref_temp_c"];

type Json = Record<string, unknown>;
interface Resp { status: number; text: string; headers: Headers; rawBody: Uint8Array; json: Json | null }
interface RequestOptions { method?: string; json?: unknown; body?: BodyInit; contentType?: string; contentLength?: string; cookie?: string }
export interface Snapshot { batteryReviewStatus: string | null; batteryLastReviewId: string | null; batteryUpdatedAt: string | null; reviewCount: string | null; extractionStatus: string | null; extractionUpdatedAt: string | null }
interface Principal { id: string; email: string; session: string }
export interface CompareProbeContext {
  baseUrl: string; timeoutMs: number; cookie: string; kereruCookie: string;
  operator: Principal; kereru: Principal;
  /** Never inline the literal: review-record-writers.test.ts rule 3 forbids the assignment. */
  raisedStatus: string;
  evidence: { title: string; documentDate: string; sourceUrl: string };
}

const clip = (value: unknown): string => { const text = typeof value === "string" ? value : JSON.stringify(value); return text === undefined ? "undefined" : text.length > 300 ? `${text.slice(0, 300)}…` : text; };
const scalar = (sql: string): string | null => { const value = Object.values(runSqlite(sql)[0] ?? {})[0]; return value === null || value === undefined ? null : String(value); };
const parseJson = (text: string): Json | null => { try { return JSON.parse(text) as Json; } catch { return null; } };
const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
const errorMessage = (response: Resp): string => { const error = response.json?.error as Json | undefined; return typeof error?.message === "string" ? error.message : ""; };
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

export function createBatteryCompareFixture(ctx: CompareProbeContext) {
  const encoder = new TextEncoder();
  const pdfBytes = encoder.encode(PDF_TEXT);
  let evidenceKey = "";
  const createdEvidence: string[] = [];
  let queueRow: { id: string; attested: Json; sets: Record<string, number[][]> } | null = null;
  let afterA: Snapshot | null = null;

  /** One same-origin request through the bounded helper; a cookie at most, never a bearer. */
  async function request(path: string, options: RequestOptions = {}): Promise<Resp> {
    const headers: Record<string, string> = {};
    if (options.cookie) headers.cookie = options.cookie;
    if (options.contentType) headers["content-type"] = options.contentType;
    if (options.contentLength) headers["content-length"] = options.contentLength;
    const body = options.json === undefined ? options.body : JSON.stringify(options.json);
    if (options.json !== undefined) headers["content-type"] = "application/json";
    const method = options.method ?? "GET";
    const response = await probeFetch(`${ctx.baseUrl}${path}`, { method, body, headers }, { timeoutMs: ctx.timeoutMs, label: `EBATT-718 ${method} ${path}` });
    return { status: response.status, text: response.text, headers: response.headers, rawBody: response.rawBody, json: parseJson(response.text) };
  }

  function multipartForm(fields: Record<string, string>): FormData {
    const form = new FormData();
    form.set("file", new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" }), "ra-718.pdf");
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return form;
  }
  /** A hand-built multipart body with an explicit content-length (the 714 fallback). */
  function handBuiltMultipart(fields: Record<string, string>): { body: Uint8Array; contentType: string; contentLength: string } {
    const boundary = "----ebatt718boundary";
    const parts: Uint8Array[] = [];
    for (const [name, value] of Object.entries(fields)) parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ra-718.pdf"\r\nContent-Type: application/pdf\r\n\r\n`));
    parts.push(pdfBytes, encoder.encode(`\r\n--${boundary}--\r\n`));
    const body = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
    let offset = 0;
    for (const part of parts) { body.set(part, offset); offset += part.byteLength; }
    return { body, contentType: `multipart/form-data; boundary=${boundary}`, contentLength: String(body.byteLength) };
  }
  /** POST the PDF as multipart; retry with the hand-built body when the route refuses undici's length. */
  async function uploadEvidence(cookie: string): Promise<Resp> {
    const metadata = { documentType: "datasheet", title: ctx.evidence.title, issuedDate: ctx.evidence.documentDate };
    const first = await request("/api/v1/admin/catalogue/evidence", { method: "POST", body: multipartForm(metadata), cookie });
    if (first.status !== 400 || !first.text.includes(UPLOAD_SIZE_MESSAGE)) return first;
    const fallback = handBuiltMultipart(metadata);
    const options: RequestOptions = { method: "POST", body: fallback.body as unknown as BodyInit, contentType: fallback.contentType, contentLength: fallback.contentLength, cookie };
    return request("/api/v1/admin/catalogue/evidence", options);
  }
  /** Deletes every fixture this probe writes, in FK-safe order; cited evidence rows stay. */
  function cleanup(): void {
    const ids = createdEvidence.map((id) => sqlLit(id)).join(", ");
    const keyed = evidenceKey === "" ? "" : ` OR r2_key = ${sqlLit(evidenceKey)}`;
    const scope = ids === "" ? `title = ${sqlLit(ctx.evidence.title)}` : `(id IN (${ids}) OR title = ${sqlLit(ctx.evidence.title)}${keyed})`;
    runSqlite(`DELETE FROM product_documents WHERE source_table = 'catalogue_evidence' AND owner_org_id = ${sqlLit(OPERATOR_ORG_ID)} AND ${scope} AND id NOT IN (SELECT evidence_document_id FROM catalogue_reviews WHERE evidence_document_id IS NOT NULL);
DELETE FROM products WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))};
DELETE FROM brands WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)}; DELETE FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)};
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} OR manufacturer_id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_READY)}, ${sqlInt(EXTRACTION_EVIDENCE)}, ${sqlInt(EXTRACTION_PENDING)})${keyed};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER_NAME)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.kereru.id)}); DELETE FROM user_sessions WHERE user_id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.kereru.id)});
DELETE FROM users WHERE id IN (${sqlLit(ctx.operator.id)}, ${sqlLit(ctx.kereru.id)});`);
  }
  /** The reading: the stored model, one current +5 %, no design life and no rating basis. */
  function reading(): Json {
    const battery = {
      model_name: MODEL, product_range: PRODUCT_RANGE, chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 150,
      weight_kg: 55.5, length_mm: 330, width_mm: 171, height_mm: 220, source_page: 2,
    };
    const dischargeRates = EXTRACTED_RATES.map((rate) => ({ model_name: MODEL, end_voltage_vpc: rate[0], duration_minutes: rate[1], amps: rate[2], source_page: 3 }));
    return { manufacturer: { name: MANUFACTURER_NAME }, batteries: [battery], dischargeRates, confidence: 0.86, warnings: [], pageCount: 4 };
  }

  const seedExtraction = (id: number, status: string, key: string, data: string | null, filename: string): string => `(${sqlInt(id)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(key)}, ${sqlLit(filename)}, 1024, 4, 'claude', 0.86, ${sqlLit(status)}, ${data === null ? "NULL" : sqlLit(data)})`;

  /** Seeds the fixture: manufacturer, battery with its table, products, brand, users, sessions, extractions. */
  function seed(): void {
    cleanup();
    const user = (id: string, email: string, first: string): string =>
      `(${sqlLit(id)}, ${sqlLit(email)}, 1, 'example.test', 'business', ${sqlLit(first)}, '718', 'active', 'ebatt', 'admin')`;
    const session = (id: string, userId: string): string => `(${sqlLit(id)}, ${sqlLit(userId)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1)`;
    const rates = RATES.map((rate) => `(${sqlInt(BATTERY_ID)}, ${rate[0]}, ${sqlInt(rate[1])}, ${rate[2]})`).join(", ");
    runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER_NAME)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id) VALUES (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, ${sqlLit(PRODUCT_RANGE)}, 'VRLA', 12.0, 6, 150.0, 55.5, 330, 171, 220, 10, 'ebatt');
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES ${user(ctx.operator.id, ctx.operator.email, "RA718")}, ${user(ctx.kereru.id, ctx.kereru.email, "RA718PB")};
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source) VALUES (${sqlLit(ctx.operator.id)}, 'org_ebatt', 'admin', 'operator'), (${sqlLit(ctx.kereru.id)}, 'org_kereru', 'admin', 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES ${session(ctx.operator.session, ctx.operator.id)}, ${session(ctx.kereru.session, ctx.kereru.id)};
INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, status, extracted_data_json) VALUES ${seedExtraction(EXTRACTION_READY, "review", "datasheets/7180001.pdf", JSON.stringify(reading()), "ra-718-datasheet.pdf")}, ${seedExtraction(EXTRACTION_PENDING, "extracting", "datasheets/7180003.pdf", null, "ra-718-pending.pdf")};`);
    runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MANUFACTURER_ID)}`));
    runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`));
  }

  function assertMigration(): void {
    const table = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalogue_reviews'");
    const column = scalar("SELECT COUNT(*) FROM pragma_table_info('batteries') WHERE name = 'review_status'");
    const extractions = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'datasheet_extractions'");
    if (table === null || column !== "1" || extractions === null) {
      throw new Error("migrations through 0103 are not applied; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    }
  }
  /** The fixture row, its review count and the ready reading, as stored before and after (a)/(d). */
  function snapshot(): Snapshot {
    const id = sqlInt(BATTERY_ID), ready = sqlInt(EXTRACTION_READY);
    const battery = (column: string): string | null => scalar(`SELECT ${column} FROM batteries WHERE id = ${id}`);
    return {
      batteryReviewStatus: battery("review_status"), batteryLastReviewId: battery("last_review_id"), batteryUpdatedAt: battery("updated_at"),
      reviewCount: scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`),
      extractionStatus: scalar(`SELECT status FROM datasheet_extractions WHERE id = ${ready}`), extractionUpdatedAt: scalar(`SELECT updated_at FROM datasheet_extractions WHERE id = ${ready}`),
    };
  }

  const compareUrl = (extractionId: number, model?: string): string =>
    `/api/v1/admin/catalogue/battery-compare?batteryId=${BATTERY_ID}&extractionId=${extractionId}${model === undefined ? "" : `&model=${encodeURIComponent(model)}`}`;

  async function legA(): Promise<string | null> {
    const response = await request(compareUrl(EXTRACTION_READY), { cookie: ctx.cookie });
    if (response.status !== 200) return `GET ${response.status} ${errorMessage(response)} ${clip(response.text)}`;
    const result = resultOf(response);
    if (result.label !== MACHINE_READ_LABEL) return `label=${clip(result.label)}`;
    if (result.summary !== SUMMARY) return `summary=${clip(result.summary)}`;
    if (Number(result.extractionId) !== EXTRACTION_READY) return `extractionId=${clip(result.extractionId)}`;
    if (result.extractedModel !== MODEL) return `extractedModel=${clip(result.extractedModel)}`;
    const counts = (result.counts ?? {}) as Json;
    if (!same(counts.fields, FIELDS_COUNTS)) return `counts.fields=${clip(counts.fields)}`;
    if (!same(counts.cells, CELLS_COUNTS)) return `counts.cells=${clip(counts.cells)}`;
    const first = (Array.isArray(result.cells) ? (result.cells as Json[]) : [])[0] ?? {};
    if (first.verdict !== "differs" || first.storedAmps !== 100 || first.extractedAmps !== 105) return `cells[0]=${clip(first)}`;
    if (first.endVoltageVpc !== 1.75 || first.durationMinutes !== 60 || first.page !== 3) return `cells[0]=${clip(first)}`;
    for (const field of Array.isArray(result.fields) ? (result.fields as Json[]) : []) {
      const column = String(field.column);
      if (field.verdict !== (NOT_READ.includes(column) ? "missing" : "equal")) return `${column} verdict=${clip(field.verdict)}`;
    }
    afterA = snapshot();
    return null;
  }

  async function legB(baseline: Snapshot): Promise<string | null> {
    if (afterA === null) return "RA-718a captured no snapshot";
    if (!same(afterA, baseline)) return `fixture moved after (a): before=${clip(baseline)} after=${clip(afterA)}`;
    const now = snapshot();
    return same(now, baseline) ? null : `fixture moved after (d): before=${clip(baseline)} after=${clip(now)}`;
  }

  async function legC(): Promise<string | null> {
    const nonOperator = await request(compareUrl(EXTRACTION_READY), { cookie: ctx.kereruCookie });
    if (nonOperator.status !== 403) return `non-operator GET ${nonOperator.status} ${clip(nonOperator.text)}`;
    const anonymous = await request(compareUrl(EXTRACTION_READY));
    return anonymous.status === 401 ? null : `anonymous GET ${anonymous.status} ${clip(anonymous.text)}`;
  }

  async function legD(): Promise<string | null> {
    const upload = await uploadEvidence(ctx.cookie);
    if (upload.status !== 201) return `evidence POST ${upload.status} ${errorMessage(upload)} ${clip(upload.text)}`;
    const document = (resultOf(upload).document ?? {}) as Json;
    if (typeof document.id !== "string") return `document.id=${clip(document.id)}`;
    createdEvidence.push(document.id);
    const key = scalar(`SELECT r2_key FROM product_documents WHERE id = ${sqlLit(document.id)}`);
    if (key === null) return "the evidence row has no r2_key";
    evidenceKey = key;
    const prepareBody = { batteryId: String(BATTERY_ID), evidenceDocumentId: document.id, reuseOnly: true };
    const count0 = Number(scalar(`SELECT COUNT(*) FROM datasheet_extractions`) ?? "0");
    const missing = await request("/api/v1/admin/catalogue/battery-compare/prepare", { method: "POST", json: prepareBody, cookie: ctx.cookie });
    if (missing.status !== 404) return `reuseOnly without a reading ${missing.status} ${clip(missing.text)}`;
    runSqlite(`INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, status, extracted_data_json) VALUES ${seedExtraction(EXTRACTION_EVIDENCE, "review", evidenceKey, JSON.stringify(reading()), ctx.evidence.title)};`);
    const count1 = Number(scalar(`SELECT COUNT(*) FROM datasheet_extractions`) ?? "0");
    if (count1 !== count0 + 1) return `extraction count ${count0} -> ${count1}`;
    const reused = await request("/api/v1/admin/catalogue/battery-compare/prepare", { method: "POST", json: prepareBody, cookie: ctx.cookie });
    if (reused.status !== 200) return `reuse POST ${reused.status} ${clip(reused.text)}`;
    const reuse = resultOf(reused);
    if (Number(reuse.extractionId) !== EXTRACTION_EVIDENCE || reuse.reused !== true) return `reuse result=${clip(reuse)}`;
    if (Number(scalar(`SELECT COUNT(*) FROM datasheet_extractions`) ?? "0") !== count1) return "the reuse POST wrote an extraction";
    const approveBody = {
      batteries: [{ model_name: MODEL, chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 150, length_mm: 330, width_mm: 171, height_mm: 220 }],
      dischargeRates: [{ model_name: MODEL, end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }],
    };
    const approve = await request(`/api/v1/admin/extract-datasheet/${EXTRACTION_EVIDENCE}/approve`, { method: "POST", json: approveBody, cookie: ctx.cookie });    if (approve.status !== 409) return `approve ${approve.status} ${clip(approve.text)}`;
    const status = scalar(`SELECT status FROM datasheet_extractions WHERE id = ${sqlInt(EXTRACTION_EVIDENCE)}`);
    return status === "review" ? null : `extraction ${EXTRACTION_EVIDENCE} status=${String(status)}`;
  }

  async function legE(): Promise<string | null> {
    const response = await request(`/api/v1/admin/catalogue/queue?table=batteries&status=unreviewed&manufacturerId=${MANUFACTURER_ID}`, { cookie: ctx.cookie });
    if (response.status !== 200) return `queue ${response.status} ${clip(response.text)}`;
    const result = resultOf(response);
    const sets = Array.isArray(result.sets) ? (result.sets as Json[]) : [];
    if (sets.length === 0 || sets[0].key !== "discharge_rates") return `queue.sets=${clip(sets)}`;
    const rows = Array.isArray(result.rows) ? (result.rows as Json[]) : [];
    const row = rows.find((entry) => entry.id === String(BATTERY_ID));
    if (row === undefined) return `rows=${clip(rows.map((entry) => entry.id))}`;
    const table = (row.sets ?? {}) as Record<string, number[][]>;
    if (!same(table.discharge_rates, RATES)) return `row.sets.discharge_rates=${clip(table.discharge_rates)}`;
    if (typeof row.attested !== "object" || row.attested === null) return "the row carries no attested values";
    queueRow = { id: String(row.id), attested: row.attested as Json, sets: table };
    return null;
  }

  async function legF(): Promise<string | null> {
    if (queueRow === null) return "RA-718e read no queue row";
    const body = { table: "batteries", status: ctx.raisedStatus, rows: [{ id: queueRow.id, attested: queueRow.attested }], evidence: ctx.evidence, note: "RA-718 probe" };
    const withoutSets = await request("/api/v1/admin/catalogue/reviews", { method: "POST", cookie: ctx.cookie, json: body });
    if (withoutSets.status !== 400) return `no-sets POST ${withoutSets.status} ${clip(withoutSets.text)}`;
    const status = await request(`/api/v1/batteries/${BATTERY_ID}`, { cookie: ctx.cookie });
    if (status.status !== 200) return `battery GET ${status.status} ${clip(status.text)}`;
    if ((resultOf(status).battery as Json).review_status !== "unreviewed") return "the refused POST moved the status";
    const reviewed = await request("/api/v1/admin/catalogue/reviews", {
      method: "POST", cookie: ctx.cookie, json: { ...body, rows: [{ id: queueRow.id, attested: queueRow.attested, sets: queueRow.sets }] },
    });
    if (reviewed.status !== 200) return `sets POST ${reviewed.status} ${errorMessage(reviewed)} ${clip(reviewed.text)}`;
    const after = await request(`/api/v1/batteries/${BATTERY_ID}`, { cookie: ctx.cookie });
    if (after.status !== 200) return `battery GET ${after.status} ${clip(after.text)}`;
    return (resultOf(after).battery as Json).review_status === ctx.raisedStatus ? null : "the battery is not verified";
  }

  async function legG(): Promise<string | null> {
    const noReading = await request(compareUrl(EXTRACTION_PENDING), { cookie: ctx.cookie });
    if (noReading.status !== 409) return `pending extraction GET ${noReading.status} ${clip(noReading.text)}`;
    const noModel = await request(compareUrl(EXTRACTION_READY, "NO SUCH MODEL"), { cookie: ctx.cookie });
    if (noModel.status !== 422) return `unknown model GET ${noModel.status} ${clip(noModel.text)}`;
    const details = (noModel.json?.error as Json | undefined)?.details as Json | undefined;
    const models = Array.isArray(details?.models) ? (details?.models as unknown[]) : [];
    return models.includes(MODEL) ? null : `details.models=${clip(models)}`;
  }

  /** D5-5: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
  function seedOnlyCheck(): { ok: boolean; detail: string } {
    try {
      assertMigration();
      seed();
      const q = (sql: string): string | null => scalar(sql);
      const states = [
        q(`SELECT COUNT(*) FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`),
        q(`SELECT COUNT(*) FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)}`),
        q(`SELECT COUNT(*) FROM datasheet_extractions WHERE id IN (${sqlInt(EXTRACTION_READY)}, ${sqlInt(EXTRACTION_PENDING)})`),
        q(`SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(ctx.operator.id)} AND org_id = 'org_ebatt' AND source = 'operator'`),
        q(`SELECT review_status FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`),
      ];
      const expected = ["1", "6", "2", "1", "unreviewed"];
      if (!same(states, expected)) return { ok: false, detail: `read back ${states.map((value) => String(value)).join("/")}` };
      return { ok: true, detail: `fixture read back (batteries=${String(states[0])} rates=${String(states[1])} extractions=${String(states[2])} memberships=${String(states[3])} status=${String(states[4])})` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    } finally {
      cleanup();
    }
  }

  function leftBehind(): string {
    return scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`) ?? "?";
  }

  return { assertMigration, cleanup, seed, snapshot, seedOnlyCheck, leftBehind, legs: { a: legA, b: legB, c: legC, d: legD, e: legE, f: legF, g: legG } };
}
