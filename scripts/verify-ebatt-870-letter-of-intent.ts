/**
 * EBATT-870 §8.A Runtime Acceptance — the Letter of Intent behind `LETTER_OF_INTENT_ENABLED`.
 *
 * Browser-free. The off-state legs run on the shared preview on BASE_URL; the on-state legs run on
 * a second `wrangler dev` instance that shares `.wrangler/state` and is started with the switch on.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 LETTER_PORT=8792 npm run verify -- ebatt-870-letter-of-intent
 *   npx tsx scripts/verify-ebatt-870-letter-of-intent.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-870x` / `FAIL  RA-870x`; exit 1 on any FAIL or zero legs):
 *   RA-870a  off: POST legacy letter preview → 404 "Not found".
 *   RA-870b  off: POST legacy letter authorise → 404.
 *   RA-870c  off: GET /quotes/{id}/letter → 404.
 *   RA-870d  off: legacy accept → 200; quote completed, accepted response set, no letter row.
 *   RA-870e  on: legacy accept → 409 letter_required with the response-specific letterPath.
 *   RA-870f  on: preview → loi@1, 64-hex hash, nine clause openings, 19 numbered lines.
 *   RA-870g  on: custom end date/order/signatory/address/phone → echoed and hashed differently.
 *   RA-870h  on: authorise with a wrong hash → 409; quote still open.
 *   RA-870i  on: blank signatory then authorityConfirmed false → 400 each; quote still open.
 *   RA-870j  on: authorise the displayed hash → 200; one quote_letters row; quote completed.
 *   RA-870k  on: repeat authorise → 409; still exactly one quote_letters row.
 *   RA-870l  on: q_ accept → 409 letter_required; preview → loi@1 naming the seller org.
 *
 * Never self-skips: a missing preview, session, migrated table or fixture is a FAIL. It seeds only
 * its own rows (every address is under `.invalid`) and deletes them in a `finally`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "../src/lib/legal/order-of-documents";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LETTER_PORT = Number(process.env.LETTER_PORT ?? "8790");
const LETTER_BASE_URL = `http://localhost:${LETTER_PORT}`;
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeout(process.env.PROBE_TIMEOUT_MS);
const INSPECTOR_PORT = "9241";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt870.jsonc";
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

const BUYER_ID = "u_ebatt870_buyer";
const BUYER_EMAIL = "ada@ebatt870.invalid";
const BUYER_ORG = "org_ebatt870_buyer";
const BUYER_SESSION = "sess_ebatt870_buyer";
const SELLER_ORG = "org_ebatt870_seller";
const MFR_ID = 870001;
const MFR_USER_ID = "mu_ebatt870_contact";
const MFR_USER_EMAIL = "contact@ebatt870.invalid";
const LEGACY_OFF = "870e0000-0000-4000-8000-000000000001";
const LEGACY_ON = "870e0000-0000-4000-8000-000000000002";
const RESP_OFF = "870f0000-0000-4000-8000-000000000001";
const RESP_ON = "870f0000-0000-4000-8000-000000000002";
const QID = "q_ra870letter";
const LINE_ONE = "ql_ra870letter_1";
const LINE_TWO = "ql_ra870letter_2";
const REVERSED = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const CLAUSE_OPENINGS = [
  "1. Intention.", "2. Goods and price.", "3. Delivery.", "4. Order of documents.",
  "5. Next step.", "6. Status.", "7. Confidentiality.", "8. Validity.", "9. eBatt.",
];
const ZERO_HASH = "0".repeat(64);
const ON_LEGS = ["870e", "870f", "870g", "870h", "870i", "870j", "870k", "870l"];
const G = {
  signatoryName: "Ada RA Buyer",
  signatoryTitle: "Procurement Lead",
  buyerAddress: "1 RA Street, Perth",
  buyerPhone: "+61 8 1234 5678",
  order: REVERSED,
  endDate: "",
};
let fHash = "";
let letterDate = "";
let gHash = "";

function resolveTimeout(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20_000;
}

const probe = createProbe("EBATT-870");

interface Json { result?: Record<string, unknown>; error?: { message?: string; details?: Record<string, unknown> } }
interface Resp { status: number; text: string; json: Json | null }

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

function authHeaders(): Record<string, string> {
  return { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`, "content-type": "application/json", accept: "application/json" };
}

async function request(base: string, path: string, init: RequestInit = {}): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    { ...init, headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) } },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-870 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function letter(base: string, id: string, body: Record<string, unknown>): Promise<Resp> {
  return request(base, `/api/v1/quotes/${id}/letter`, { method: "POST", body: JSON.stringify(body) });
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) + days * 86_400_000).toISOString().slice(0, 10);
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_letters WHERE quote_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)}, ${sqlLit(QID)});
DELETE FROM quote_responses WHERE id IN (${sqlLit(RESP_OFF)}, ${sqlLit(RESP_ON)});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)});
DELETE FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)});
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(QID)};
DELETE FROM quotes WHERE id = ${sqlLit(QID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(BUYER_ID)} OR org_id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)} OR user_id = ${sqlLit(BUYER_ID)};
DELETE FROM organisations WHERE id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM users WHERE id = ${sqlLit(BUYER_ID)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MFR_ID)};`);
}

function responseRow(id: string, quoteId: string): string {
  return `(${sqlLit(id)}, ${sqlLit(quoteId)}, ${sqlInt(MFR_ID)}, '{}', 'RA-870 model', 'VRLA',
    100, 48, 100, 'AUD', 200, 2, 10, 'FOB', 'submitted', unixepoch())`;
}

function requestRow(id: string, title: string): string {
  return `(${sqlLit(id)}, ${sqlLit(BUYER_ID)}, ${sqlLit(title)}, 'manual', 1, 'responses_received',
    'Perth', 'AU', 'Ada RA Buyer', 'RA Buyer Co', ${sqlLit(BUYER_ORG)})`;
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'ebatt870.invalid', 'business', 'Ada', 'RA',
  'RA Buyer Co', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES (${sqlLit(BUYER_ORG)}, 'ebatt-870-buyer', 'business', 'EBATT-870 buyer org'),
       (${sqlLit(SELLER_ORG)}, 'ebatt-870-seller', 'business', 'EBATT-870 seller org');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_ID)}, 'EBATT-870 RA manufacturer', 'AU');
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_USER_ID)}, ${sqlInt(MFR_ID)}, ${sqlLit(MFR_USER_EMAIL)}, 'Rae', 'admin', 1, 'active');
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
   buyer_name, buyer_company, org_id)
VALUES ${requestRow(LEGACY_OFF, "RA-870 off quote")}, ${requestRow(LEGACY_ON, "RA-870 on quote")};
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency,
   total_price_amount, quantity_offered, lead_time_days, incoterm, status, submitted_at)
VALUES ${responseRow(RESP_OFF, LEGACY_OFF)}, ${responseRow(RESP_ON, LEGACY_ON)};
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, importer_of_record, disclose_supplier, fx_snapshot_json, issued_at, created_by)
VALUES (${sqlLit(QID)}, ${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)}, NULL, NULL, 1, 'issued',
  'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1, 12000, 1200, 13200, NULL, 1, NULL,
  datetime('now'), ${sqlLit(BUYER_ID)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, lead_time_days, confirmation,
   confirmed_at, snapshot_json)
VALUES
  (${sqlLit(LINE_ONE)}, ${sqlLit(QID)}, 1, 'product', 'RA-870 battery', ${sqlLit(SELLER_ORG)}, 2,
   5000, 10000, 4000, 1000, 1, 7, 'confirmed', datetime('now'), '{"kind":"product"}'),
  (${sqlLit(LINE_TWO)}, ${sqlLit(QID)}, 2, 'service', 'RA-870 install', ${sqlLit(SELLER_ORG)}, 1,
   2000, 2000, 1000, 1000, 1, 14, 'confirmed', datetime('now'), '{"kind":"service"}');`);
}

/** Null when local D1 has every table the seed and legs use, else a detail naming what to apply. */
function preflight(): string | null {
  try {
    const tables = [
      "quote_requests", "quote_responses", "quotes", "quote_lines", "quote_letters",
      "organisations", "memberships", "user_sessions", "users", "manufacturers",
      "manufacturer_users", "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("quote_letters")) {
      return "quote_letters is absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function leftoverFixtures(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(BUYER_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}`) +
    count(`SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`) +
    count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(QID)}`) +
    count(`SELECT COUNT(*) AS n FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MFR_ID)}`)
  );
}

function guard(conflict: string | null, fn: () => Promise<LegVerdict>): Promise<LegVerdict> {
  return conflict === null ? fn() : Promise.resolve(conflict);
}

// --- Off-state legs ---

async function offPreview(): Promise<LegVerdict> {
  const res = await letter(BASE_URL, LEGACY_OFF, { responseId: RESP_OFF });
  if (res.status !== HTTP_NOT_FOUND) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  if (res.json?.error?.message !== "Not found") return `message ${JSON.stringify(res.json?.error?.message)}`;
  return null;
}

async function offAuthorise(): Promise<LegVerdict> {
  const res = await request(BASE_URL, `/api/v1/quotes/${LEGACY_OFF}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_OFF, bodySha256: ZERO_HASH, signatoryName: "A", signatoryTitle: "B", authorityConfirmed: true }),
  });
  return res.status === HTTP_NOT_FOUND ? null : `status ${res.status}: ${res.text.slice(0, 160)}`;
}

async function offPage(): Promise<LegVerdict> {
  const res = await request(BASE_URL, `/quotes/${LEGACY_OFF}/letter`, { method: "GET" });
  return res.status === HTTP_NOT_FOUND ? null : `status ${res.status}`;
}

async function offAccept(): Promise<LegVerdict> {
  const res = await request(BASE_URL, `/api/v1/quotes/${LEGACY_OFF}/accept`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_OFF }),
  });
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_OFF)}`,
  )[0];
  if (row?.status !== "completed") return `quote status ${String(row?.status)}`;
  if (row?.accepted_response_id !== RESP_OFF) return `accepted_response_id ${String(row?.accepted_response_id)}`;
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_OFF)}`);
  return letters === 0 ? null : `${letters} quote_letters row(s) written with the switch off`;
}

// --- On-state legs ---

async function onAcceptGate(): Promise<LegVerdict> {
  const res = await request(LETTER_BASE_URL, `/api/v1/quotes/${LEGACY_ON}/accept`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_ON }),
  });
  if (res.status !== 409) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const details = res.json?.error?.details;
  if (details?.code !== "letter_required") return `code ${JSON.stringify(details?.code)}`;
  const expected = `/quotes/${LEGACY_ON}/letter?responseId=${RESP_ON}`;
  if (details?.letterPath !== expected) return `letterPath ${JSON.stringify(details?.letterPath)}`;
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (row?.status !== "responses_received") return `quote status ${String(row?.status)}`;
  if (row?.accepted_response_id !== null) return `accepted_response_id ${String(row?.accepted_response_id)}`;
  return null;
}

async function onPreview(): Promise<LegVerdict> {
  const res = await letter(LETTER_BASE_URL, LEGACY_ON, { responseId: RESP_ON });
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const preview = res.json?.result?.letter as Record<string, unknown> | undefined;
  if (!preview) return "no letter in the preview envelope";
  if (preview.templateVersion !== "loi@1") return `templateVersion ${JSON.stringify(preview.templateVersion)}`;
  if (!/^[0-9a-f]{64}$/.test(String(preview.bodySha256))) return `bodySha256 ${String(preview.bodySha256)}`;
  const bodyText = String(preview.bodyText);
  if (!bodyText.includes("LETTER OF INTENT")) return "bodyText lacks LETTER OF INTENT";
  for (const opening of CLAUSE_OPENINGS) {
    if (!bodyText.includes(opening)) return `bodyText lacks ${opening}`;
  }
  const numbered = bodyText.split("\n").filter((line) => /^\d+\. /.test(line)).length;
  if (numbered !== 19) return `${numbered} numbered lines, expected 19`;
  fHash = String(preview.bodySha256);
  letterDate = String(preview.letterDate);
  return null;
}

async function onChoices(): Promise<LegVerdict> {
  G.endDate = addDays(letterDate, 60);
  const res = await letter(LETTER_BASE_URL, LEGACY_ON, { responseId: RESP_ON, ...G });
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const preview = res.json?.result?.letter as Record<string, unknown> | undefined;
  if (!preview) return "no letter in the choices preview";
  if (preview.endDate !== G.endDate) return `endDate ${String(preview.endDate)} !== ${G.endDate}`;
  const bodyText = String(preview.bodyText);
  for (const value of [G.signatoryName, G.signatoryTitle, G.buyerAddress, G.buyerPhone]) {
    if (!bodyText.includes(value)) return `bodyText lacks ${value}`;
  }
  if (!bodyText.includes(`by ${G.endDate}.`)) return "bodyText lacks the custom end date in clause 5";
  let cursor = -1;
  for (let index = 0; index < REVERSED.length; index += 1) {
    const label = TYPICAL_ORDER_OF_DOCUMENTS.ranks[REVERSED[index] - 1].label;
    const at = bodyText.indexOf(label, cursor + 1);
    if (at <= cursor) return `labels are not in the reversed order at ${label}`;
    cursor = at;
  }
  if (String(preview.bodySha256) === fHash) return "the choices preview hashed the same as the default preview";
  gHash = String(preview.bodySha256);
  return null;
}

async function onWrongHash(): Promise<LegVerdict> {
  const res = await request(LETTER_BASE_URL, `/api/v1/quotes/${LEGACY_ON}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_ON, ...G, bodySha256: ZERO_HASH, authorityConfirmed: true }),
  });
  if (res.status !== 409) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (row?.status !== "responses_received") return `quote status ${String(row?.status)}`;
  return row?.accepted_response_id === null ? null : "the quote was accepted despite the wrong hash";
}

async function onBadInput(): Promise<LegVerdict> {
  const blankName = await request(LETTER_BASE_URL, `/api/v1/quotes/${LEGACY_ON}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_ON, ...G, bodySha256: gHash, signatoryName: "  ", authorityConfirmed: true }),
  });
  if (blankName.status !== 400) return `blank name status ${blankName.status}`;
  const noAuthority = await request(LETTER_BASE_URL, `/api/v1/quotes/${LEGACY_ON}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_ON, ...G, bodySha256: gHash, authorityConfirmed: false }),
  });
  if (noAuthority.status !== 400) return `no-authority status ${noAuthority.status}`;
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`);
  if (letters !== 0) return `${letters} quote_letters row(s) written by a refused authorise`;
  const row = runSqlite(`SELECT status FROM quote_requests WHERE id = ${sqlLit(LEGACY_ON)}`)[0];
  return row?.status === "responses_received" ? null : `quote status ${String(row?.status)}`;
}

async function authoriseG(): Promise<Resp> {
  return request(LETTER_BASE_URL, `/api/v1/quotes/${LEGACY_ON}/letter/authorise`, {
    method: "POST",
    body: JSON.stringify({ responseId: RESP_ON, ...G, bodySha256: gHash, authorityConfirmed: true }),
  });
}

async function onAuthorise(): Promise<LegVerdict> {
  let res = await authoriseG();
  if (res.status === 409 && res.json?.error?.details?.code === "stale_letter") {
    const refreshed = await onChoices();
    if (refreshed !== null) return `stale retry preview failed: ${refreshed}`;
    res = await authoriseG();
  }
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as Record<string, unknown> | undefined;
  if (result?.letterId === undefined || result?.templateVersion !== "loi@1") return `result ${JSON.stringify(result)}`;
  if (result?.bodySha256 !== gHash || result?.authorisedAt === undefined) return `result ${JSON.stringify(result)}`;
  const row = runSqlite(
    `SELECT COUNT(*) AS n, MAX(body_sha256) AS hash FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (Number(row?.n) !== 1) return `${String(row?.n)} quote_letters rows, expected 1`;
  if (row?.hash !== gHash) return `stored hash ${String(row?.hash)} !== ${gHash}`;
  const quote = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (quote?.status !== "completed") return `quote status ${String(quote?.status)}`;
  return quote?.accepted_response_id === RESP_ON ? null : `accepted_response_id ${String(quote?.accepted_response_id)}`;
}

async function onRepeat(): Promise<LegVerdict> {
  const res = await authoriseG();
  if (res.status !== 409) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`);
  return letters === 1 ? null : `${letters} quote_letters rows after a repeat authorise`;
}

async function onGeneric(): Promise<LegVerdict> {
  const accept = await request(LETTER_BASE_URL, `/api/v1/quotes/${QID}/accept`, { method: "POST" });
  if (accept.status !== 409) return `accept status ${accept.status}: ${accept.text.slice(0, 160)}`;
  const details = accept.json?.error?.details;
  if (details?.code !== "letter_required") return `accept code ${JSON.stringify(details?.code)}`;
  if (details?.letterPath !== `/quotes/${QID}/letter`) return `letterPath ${JSON.stringify(details?.letterPath)}`;
  const preview = await letter(LETTER_BASE_URL, QID, {});
  if (preview.status !== HTTP_OK) return `preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const letterResult = preview.json?.result?.letter as Record<string, unknown> | undefined;
  if (letterResult?.templateVersion !== "loi@1") return `templateVersion ${JSON.stringify(letterResult?.templateVersion)}`;
  const supplier = (letterResult?.supplier as { company?: string } | undefined)?.company;
  if (supplier !== "EBATT-870 seller org") return `supplier ${JSON.stringify(supplier)}`;
  return String(letterResult?.bodyText).includes("EBATT-870 seller org") ? null : "bodyText lacks the seller org";
}

// --- Second instance ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

class OutputBuffer {
  private text = "";
  append(chunk: Buffer): void {
    this.text += chunk.toString("utf8").replace(/\u001b\[[0-9;]*m/g, "");
  }
  tail(): string {
    return this.text.split(/\r?\n/).slice(-TAIL_LINES).join("\n");
  }
}

async function waitReady(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    if (await portOpen(LETTER_PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function teardown(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals): void => {
    try { process.kill(-child.pid!, sig); } catch { /* group already gone */ }
  };
  signal("SIGTERM");
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) await sleep(READY_POLL_MS);
  signal("SIGKILL");
}

/** The generated dev config with `LETTER_OF_INTENT_ENABLED` as a plain var; deleted by the caller. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = { ...(config.vars ?? {}), LETTER_OF_INTENT_ENABLED: "true" };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

async function switchOn(): Promise<number> {
  const res = await letter(LETTER_BASE_URL, LEGACY_ON, { responseId: RESP_ON });
  return res.status;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (await portOpen(LETTER_PORT)) {
    return { ok: false, error: `port ${LETTER_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(LETTER_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) args.push("--var", "LETTER_OF_INTENT_ENABLED:true");
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-870] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${LETTER_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  const status = await switchOn().catch(() => -1);
  if (status === HTTP_OK) return { ok: true, child, buf };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch did not read true (preview status ${status}):\n${tail}` };
}

async function startOnInstance(): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the second instance: ${errorText(err)}` };
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("870seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const responses = count(
        `SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`,
      );
      if (responses !== 2) return `${responses} responses, expected 2`;
      const lines = count(`SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id = ${sqlLit(QID)}`);
      if (lines !== 2) return `${lines} quote lines, expected 2`;
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("870clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-870] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("870a", () => guard(seedError, offPreview));
    await probe.leg("870b", () => guard(seedError, offAuthorise));
    await probe.leg("870c", () => guard(seedError, offPage));
    await probe.leg("870d", () => guard(seedError, offAccept));
    if (seedError !== null) {
      for (const id of ON_LEGS) probe.fail(id, seedError);
      return;
    }
    const started = await startOnInstance();
    if (!started.ok) {
      for (const id of ON_LEGS) probe.fail(id, started.error);
      return;
    }
    try {
      await probe.leg("870e", onAcceptGate);
      await probe.leg("870f", onPreview);
      await probe.leg("870g", onChoices);
      await probe.leg("870h", onWrongHash);
      await probe.leg("870i", onBadInput);
      await probe.leg("870j", onAuthorise);
      await probe.leg("870k", onRepeat);
      await probe.leg("870l", onGeneric);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-870] cleanup failed: ${errorText(err)}`); }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("870clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("870clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-870 letter of intent against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-ebatt-870-letter-of-intent(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("870main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
