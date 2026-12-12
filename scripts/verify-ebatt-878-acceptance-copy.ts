/**
 * EBATT-878 §8.A Runtime Acceptance — accepted copy, the letter read page and the losing-bidder
 * notice.
 *
 * Browser-free. The off-state legs run on the shared preview on BASE_URL; the on-state legs run on
 * a second `wrangler dev` that shares `.wrangler/state`, has the switch on, and points Resend at a
 * loopback capture server so a send is observed rather than inferred.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 LETTER_PORT=8794 npm run verify -- ebatt-878-acceptance-copy
 *   npx tsx scripts/verify-ebatt-878-acceptance-copy.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-878x` / `FAIL  RA-878x`; exit 1 on any FAIL or zero legs):
 *   878a  off: legacy accept 200, quote completed, no letter/release; both letter reads 404.
 *   878b  off, pre-switch: no letter, the read page is 404, the quote detail is completed.
 *   878c  on: accept 409 letter_required; authorise 200; exactly one quote_letters row, loi@1.
 *   878d  on: buyer read page 200 with the stored body; stranger/seller 404; anonymous redirect.
 *   878e  on: one outcome-only losing-bidder email per rejected manufacturer with a contact.
 *   878f  on: the winner and buyer emails are the P05 notices, no order/PO claim.
 *   878g  legal unchanged: /privacy and /terms keep "They may also see …"; TERMS_VERSION terms@1.
 *   878h  on, no letter: the read page is 404 for a completed quote with no letter.
 *   878i  off after on-authorise: the off-state preview still returns the stored letter to the
 *         owning buyer (200) and 404 to a stranger (operator amendment 1).
 *
 * Never self-skips: a missing preview, migrated table or fixture is a FAIL. It seeds only its own
 * `ebatt878` rows (every address is under `.invalid`) and deletes them in a `finally`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { TERMS_VERSION } from "../src/lib/legal/versions";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LETTER_PORT = Number(process.env.LETTER_PORT ?? "8794");
const LETTER_BASE_URL = `http://localhost:${LETTER_PORT}`;
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeout(process.env.PROBE_TIMEOUT_MS);
const INSPECTOR_PORT = "9243";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt878.jsonc";
const RA_READ_WAIT_MS = 10_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BUYER_ID = "u_ebatt878_buyer";
const BUYER_EMAIL = "ada@ebatt878.invalid";
const BUYER_ORG = "org_ebatt878_buyer";
const BUYER_SESSION = "sess_ebatt878_buyer";
const BUYER_NAME = "Ada RA878";
const BUYER_COMPANY = "RA878 Buyer Co";
const STRANGER_ID = "u_ebatt878_stranger";
const STRANGER_EMAIL = "stranger@ebatt878.invalid";
const STRANGER_ORG = "org_ebatt878_stranger";
const STRANGER_SESSION = "sess_ebatt878_stranger";
const SELLER_ID = "u_ebatt878_seller";
const SELLER_EMAIL = "seller@ebatt878.invalid";
const SELLER_ORG = "org_ebatt878_seller";
const SELLER_SESSION = "sess_ebatt878_seller";
const MFR_WIN = 878001;
const MFR_LOSE = 878002;
const MFR_NOCONTACT = 878003;
const MFR_PRE = 878004;
const MFR_WIN_USER = "mu_ebatt878_win";
const MFR_LOSE_USER = "mu_ebatt878_lose";
const MFR_PRE_USER = "mu_ebatt878_pre";
const MFR_WIN_EMAIL = "win@ebatt878.invalid";
const MFR_LOSE_EMAIL = "lose@ebatt878.invalid";
const MFR_PRE_EMAIL = "pre@ebatt878.invalid";
const LEGACY_OFF = "878e0000-0000-4000-8000-000000000001";
const LEGACY_ON = "878e0000-0000-4000-8000-000000000002";
const Q_GENERIC = "q_ra878generic";
const Q_LINE = "ql_ra878generic_1";
const RESP_OFF_WIN = "878f0000-0000-4000-8000-000000000001";
const RESP_OFF_LOSE1 = "878f0000-0000-4000-8000-000000000002";
const RESP_OFF_LOSE2 = "878f0000-0000-4000-8000-000000000003";
const RESP_WIN_ON = "878f0000-0000-4000-8000-000000000004";
const RESP_LOSE_ON = "878f0000-0000-4000-8000-000000000005";
const RESP_NOCONTACT_ON = "878f0000-0000-4000-8000-000000000006";
const RESP_PRE_ON = "878f0000-0000-4000-8000-000000000007";
const ON_ADDRESS = "1 RA878 Street, Perth";
const ON_PHONE = "+61 8 8780 0000";
const LEGAL_SENTENCE = "They may also see your name and company";
const ON_LEGS = ["878c", "878d", "878e", "878f", "878g", "878h", "878i"];

const buyerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`;
const strangerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${STRANGER_SESSION}`;
const sellerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SELLER_SESSION}`;

const probe = createProbe("EBATT-878");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string; details?: Record<string, unknown> };
}
interface Resp {
  status: number;
  text: string;
  json: Json | null;
  location: string | null;
}

interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string | null;
}

interface CaptureState {
  emails: CapturedEmail[];
}

function resolveTimeout(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20_000;
}

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

async function call(
  base: string,
  path: string,
  init: RequestInit = {},
  cookie?: string,
): Promise<Resp> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${base}${path}`,
    { ...init, headers },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-878 ${init.method ?? "GET"} ${path}` },
  );
  const location = res.headers.get("location");
  return { status: res.status, text: res.text, json: parse(res.text), location };
}

function resultOf(res: Resp): Record<string, unknown> {
  return res.json?.result ?? {};
}

// --- Capture server (Resend loopback) ---

function startCapture(state: CaptureState): Promise<Server> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const key = request.headers["idempotency-key"];
      const idempotencyKey = typeof key === "string" ? key : null;
      const body = parse(Buffer.concat(chunks).toString("utf8")) as
        | { to?: string; subject?: string; text?: string; html?: string }
        | null;
      state.emails.push({
        to: typeof body?.to === "string" ? body.to : "",
        subject: typeof body?.subject === "string" ? body.subject : "",
        text: typeof body?.text === "string" ? body.text : "",
        html: typeof body?.html === "string" ? body.html : "",
        idempotencyKey,
      });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "ra878-captured" }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function capturePort(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("capture server has no TCP address");
  return address.port;
}

function closeCapture(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

function emailsForKey(state: CaptureState, prefix: string): CapturedEmail[] {
  return state.emails.filter((email) => email.idempotencyKey?.startsWith(prefix) === true);
}

// --- Local D1 ---

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function cleanup(): void {
  const quoteIds = [LEGACY_OFF, LEGACY_ON];
  const quotes = quoteIds.map((id) => sqlLit(id)).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM lead_releases WHERE quote_id IN (${quotes});
DELETE FROM quote_letters WHERE quote_id IN (${quotes});
DELETE FROM quote_responses WHERE quote_request_id IN (${quotes});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${quotes});
DELETE FROM quote_requests WHERE id IN (${quotes});
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(Q_GENERIC)};
DELETE FROM quotes WHERE id = ${sqlLit(Q_GENERIC)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(STRANGER_ID)}, ${sqlLit(SELLER_ID)})
   OR org_id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(STRANGER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(BUYER_SESSION)}, ${sqlLit(STRANGER_SESSION)}, ${sqlLit(SELLER_SESSION)})
   OR user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(STRANGER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM organisations WHERE id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(STRANGER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(STRANGER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM manufacturer_users WHERE id IN (${sqlLit(MFR_WIN_USER)}, ${sqlLit(MFR_LOSE_USER)}, ${sqlLit(MFR_PRE_USER)});
DELETE FROM manufacturers WHERE id IN (${sqlInt(MFR_WIN)}, ${sqlInt(MFR_LOSE)}, ${sqlInt(MFR_NOCONTACT)}, ${sqlInt(MFR_PRE)});`);
}

function responseRow(id: string, quoteId: string, manufacturerId: number, status: string): string {
  return `(${sqlLit(id)}, ${sqlLit(quoteId)}, ${sqlInt(manufacturerId)}, '{}', 'RA-878 model', 'VRLA',
    100, 48, 100, 'AUD', 200, 2, 10, 'FOB', ${sqlLit(status)}, unixepoch())`;
}

function requestRow(
  id: string,
  title: string,
  status: string,
  acceptedResponse: string | null,
): string {
  return `(${sqlLit(id)}, ${sqlLit(BUYER_ID)}, ${sqlLit(title)}, 'manual', 1, ${sqlLit(status)},
    'Perth', 'AU', ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)}, ${sqlLit(BUYER_ORG)},
    ${acceptedResponse === null ? "NULL" : sqlLit(acceptedResponse)})`;
}

function manufacturerLink(quoteId: string, manufacturerId: number): string {
  return `(${sqlLit(quoteId)}, ${sqlInt(manufacturerId)}, 'responded')`;
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'ebatt878.invalid', 'business', 'Ada', 'RA878',
  ${sqlLit(BUYER_COMPANY)}, 'active', 'ebatt', 'user'),
       (${sqlLit(STRANGER_ID)}, ${sqlLit(STRANGER_EMAIL)}, 1, 'ebatt878.invalid', 'business', 'Sid', 'Stranger',
  'RA878 Stranger Co', 'active', 'ebatt', 'user'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_EMAIL)}, 1, 'ebatt878.invalid', 'business', 'Sam', 'Seller',
  'RA878 Seller Co', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES (${sqlLit(BUYER_ORG)}, 'ebatt-878-buyer', 'business', ${sqlLit(BUYER_COMPANY)}),
       (${sqlLit(STRANGER_ORG)}, 'ebatt-878-stranger', 'business', 'RA878 Stranger Co'),
       (${sqlLit(SELLER_ORG)}, 'ebatt-878-seller', 'business', 'RA878 Seller Co');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_ORG)}, 'owner', 'all', 1, 'operator'),
       (${sqlLit(STRANGER_ID)}, ${sqlLit(STRANGER_ORG)}, 'owner', 'all', 1, 'operator'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)}),
       (${sqlLit(STRANGER_SESSION)}, ${sqlLit(STRANGER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(STRANGER_ORG)}),
       (${sqlLit(SELLER_SESSION)}, ${sqlLit(SELLER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(SELLER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_WIN)}, 'EBATT-878 winning manufacturer', 'AU'),
       (${sqlInt(MFR_LOSE)}, 'EBATT-878 losing manufacturer', 'AU'),
       (${sqlInt(MFR_NOCONTACT)}, 'EBATT-878 no-contact manufacturer', 'AU'),
       (${sqlInt(MFR_PRE)}, 'EBATT-878 pre-rejected manufacturer', 'AU');
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_WIN_USER)}, ${sqlInt(MFR_WIN)}, ${sqlLit(MFR_WIN_EMAIL)}, 'Win', 'admin', 1, 'active'),
       (${sqlLit(MFR_LOSE_USER)}, ${sqlInt(MFR_LOSE)}, ${sqlLit(MFR_LOSE_EMAIL)}, 'Lose', 'admin', 1, 'active'),
       (${sqlLit(MFR_PRE_USER)}, ${sqlInt(MFR_PRE)}, ${sqlLit(MFR_PRE_EMAIL)}, 'Pre', 'admin', 1, 'active');
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
   buyer_name, buyer_company, org_id, accepted_response_id)
VALUES ${requestRow(LEGACY_OFF, "RA-878 off quote", "responses_received", null)},
       ${requestRow(LEGACY_ON, "RA-878 on quote", "responses_received", null)};
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, status)
VALUES ${manufacturerLink(LEGACY_OFF, MFR_WIN)},
       ${manufacturerLink(LEGACY_OFF, MFR_LOSE)},
       ${manufacturerLink(LEGACY_OFF, MFR_NOCONTACT)},
       ${manufacturerLink(LEGACY_ON, MFR_WIN)},
       ${manufacturerLink(LEGACY_ON, MFR_LOSE)},
       ${manufacturerLink(LEGACY_ON, MFR_NOCONTACT)},
       ${manufacturerLink(LEGACY_ON, MFR_PRE)};
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency,
   total_price_amount, quantity_offered, lead_time_days, incoterm, status, submitted_at)
VALUES ${responseRow(RESP_OFF_WIN, LEGACY_OFF, MFR_WIN, "submitted")},
       ${responseRow(RESP_OFF_LOSE1, LEGACY_OFF, MFR_LOSE, "submitted")},
       ${responseRow(RESP_OFF_LOSE2, LEGACY_OFF, MFR_NOCONTACT, "submitted")},
       ${responseRow(RESP_WIN_ON, LEGACY_ON, MFR_WIN, "submitted")},
       ${responseRow(RESP_LOSE_ON, LEGACY_ON, MFR_LOSE, "submitted")},
       ${responseRow(RESP_NOCONTACT_ON, LEGACY_ON, MFR_NOCONTACT, "submitted")},
       ${responseRow(RESP_PRE_ON, LEGACY_ON, MFR_PRE, "rejected")};
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, importer_of_record, disclose_supplier, fx_snapshot_json, issued_at, created_by)
VALUES (${sqlLit(Q_GENERIC)}, ${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)}, NULL, NULL, 1, 'accepted',
  'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1, 12000, 1200, 13200, NULL, 1, NULL,
  datetime('now'), ${sqlLit(BUYER_ID)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, lead_time_days, confirmation,
   confirmed_at, snapshot_json)
VALUES (${sqlLit(Q_LINE)}, ${sqlLit(Q_GENERIC)}, 1, 'product', 'RA-878 battery', ${sqlLit(SELLER_ORG)}, 2,
  5000, 10000, 4000, 1000, 1, 7, 'confirmed', datetime('now'), '{"kind":"product"}');`);
}

/** Null when local D1 has every table and column the seed and legs use, else the detail. */
function preflight(): string | null {
  try {
    const tables = [
      "lead_releases",
      "quote_requests",
      "quote_responses",
      "quotes",
      "quote_lines",
      "quote_letters",
      "organisations",
      "memberships",
      "user_sessions",
      "users",
      "manufacturers",
      "manufacturer_users",
      "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("lead_releases") || missing.includes("quote_letters")) {
      return "the EBATT-878 tables are absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    const columns = runSqlite("PRAGMA table_info(quote_letters)").map((row) => String(row.name));
    const required = ["buyer_address", "buyer_phone", "end_date", "vendor_email_sent_at"];
    const absent = required.filter((column) => !columns.includes(column));
    if (absent.length > 0) return `quote_letters lacks columns: ${absent.join(", ")}`;
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(STRANGER_ID)}, ${sqlLit(SELLER_ID)})`) +
    count(`SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`) +
    count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(Q_GENERIC)}`) +
    count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`) +
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id IN (${sqlInt(MFR_WIN)}, ${sqlInt(MFR_LOSE)}, ${sqlInt(MFR_NOCONTACT)}, ${sqlInt(MFR_PRE)})`)
  );
}

// --- Request helpers ---

function acceptQuoteAt(base: string, quoteId: string, responseId: string): Promise<Resp> {
  return call(
    base,
    `/api/v1/quotes/${quoteId}/accept`,
    { method: "POST", body: JSON.stringify({ responseId }) },
    buyerCookie(),
  );
}

async function previewLetter(
  quoteId: string,
  responseId: string,
  extra: Record<string, unknown> = {},
): Promise<Resp> {
  return call(
    LETTER_BASE_URL,
    `/api/v1/quotes/${quoteId}/letter`,
    { method: "POST", body: JSON.stringify({ responseId, ...extra }) },
    buyerCookie(),
  );
}

async function authorise(
  quoteId: string,
  responseId: string,
  signatoryName: string,
  signatoryTitle: string,
  address: string,
  phone: string,
): Promise<Resp> {
  const preview = await previewLetter(quoteId, responseId, {
    signatoryName,
    signatoryTitle,
    buyerAddress: address,
    buyerPhone: phone,
  });
  if (preview.status !== HTTP_OK) return preview;
  const letter = resultOf(preview).letter as Record<string, unknown> | undefined;
  if (letter === undefined) return { ...preview, status: 0, text: "preview has no letter", json: null };
  const order = (letter.order as { rank: number }[] | undefined)?.map((entry) => entry.rank) ?? [];
  return call(
    LETTER_BASE_URL,
    `/api/v1/quotes/${quoteId}/letter/authorise`,
    {
      method: "POST",
      body: JSON.stringify({
        responseId,
        bodySha256: letter.bodySha256,
        signatoryName,
        signatoryTitle,
        authorityConfirmed: true,
        endDate: letter.endDate,
        order,
        buyerAddress: address,
        buyerPhone: phone,
      }),
    },
    buyerCookie(),
  );
}

function getStatus(base: string, quoteId: string, cookie: string): Promise<Resp> {
  return call(base, `/api/v1/quotes/${quoteId}/letter/status`, {}, cookie);
}

function readPage(base: string, quoteId: string, cookie?: string): Promise<Resp> {
  return call(base, `/quotes/${quoteId}/letter/read`, { method: "GET" }, cookie);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(250);
  }
  return predicate();
}

// --- Legs ---

async function offLeg(): Promise<LegVerdict> {
  const accept = await acceptQuoteAt(BASE_URL, LEGACY_OFF, RESP_OFF_WIN);
  if (accept.status !== HTTP_OK) return `accept status ${accept.status}: ${accept.text.slice(0, 180)}`;
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_OFF)}`,
  )[0];
  if (row?.status !== "completed") return `quote status ${String(row?.status)}`;
  if (row?.accepted_response_id !== RESP_OFF_WIN) {
    return `accepted_response_id ${String(row?.accepted_response_id)}`;
  }
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_OFF)}`);
  if (letters !== 0) return `${letters} quote_letters row(s) written with the switch off`;
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_OFF)}`);
  if (releases !== 0) return `${releases} lead_releases row(s) written with the switch off`;
  const status = await getStatus(BASE_URL, LEGACY_OFF, buyerCookie());
  if (status.status !== HTTP_NOT_FOUND) return `status route status ${status.status} with no letter`;
  const page = await readPage(BASE_URL, LEGACY_OFF, buyerCookie());
  if (page.status !== HTTP_NOT_FOUND) return `read page status ${page.status} with no letter`;
  return null;
}

async function offPreSwitch(): Promise<LegVerdict> {
  const page = await readPage(BASE_URL, LEGACY_OFF, buyerCookie());
  if (page.status !== HTTP_NOT_FOUND) return `read page status ${page.status} for a pre-switch acceptance`;
  const detail = await call(BASE_URL, `/api/v1/quotes/${LEGACY_OFF}`, {}, buyerCookie());
  if (detail.status !== HTTP_OK) return `quote detail status ${detail.status}`;
  const quote = resultOf(detail).quote as Record<string, unknown> | undefined;
  if (quote?.status !== "completed") return `quote detail status ${String(quote?.status)}`;
  return null;
}

async function onAuthorise(): Promise<LegVerdict> {
  const accept = await acceptQuoteAt(LETTER_BASE_URL, LEGACY_ON, RESP_WIN_ON);
  if (accept.status !== HTTP_CONFLICT) return `accept status ${accept.status} with the switch on`;
  if (accept.json?.error?.details?.code !== "letter_required") {
    return `code ${JSON.stringify(accept.json?.error?.details?.code)}`;
  }
  const letterPath = accept.json?.error?.details?.letterPath;
  if (typeof letterPath !== "string" || !letterPath.includes(LEGACY_ON) || !letterPath.includes(`responseId=${RESP_WIN_ON}`)) {
    return `letterPath ${JSON.stringify(letterPath)}`;
  }
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (row?.status !== "responses_received") return `quote status ${String(row?.status)} after letter_required`;
  if (row?.accepted_response_id !== null) return "accepted_response_id set after letter_required";
  const res = await authorise(LEGACY_ON, RESP_WIN_ON, BUYER_NAME, "Procurement Lead", ON_ADDRESS, ON_PHONE);
  if (res.status !== HTTP_OK) return `authorise status ${res.status}: ${res.text.slice(0, 220)}`;
  const letters = runSqlite(
    `SELECT template_version FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  );
  if (letters.length !== 1) return `${letters.length} quote_letters rows after authorise`;
  if (letters[0].template_version !== "loi@1") return `template_version ${String(letters[0].template_version)}`;
  return null;
}

async function onReadPage(): Promise<LegVerdict> {
  const buyer = await readPage(LETTER_BASE_URL, LEGACY_ON, buyerCookie());
  if (buyer.status !== HTTP_OK) return `buyer read page status ${buyer.status}`;
  for (const needle of ["LETTER OF INTENT", BUYER_NAME, "loi@1"]) {
    if (!buyer.text.includes(needle)) return `the read page lacks ${JSON.stringify(needle)}`;
  }
  const stranger = await readPage(LETTER_BASE_URL, LEGACY_ON, strangerCookie());
  if (stranger.status !== HTTP_NOT_FOUND) return `stranger read page status ${stranger.status}`;
  const seller = await readPage(LETTER_BASE_URL, Q_GENERIC, sellerCookie());
  if (seller.status !== HTTP_NOT_FOUND) return `q_ seller read page status ${seller.status}`;
  const anonymous = await call(
    LETTER_BASE_URL,
    `/quotes/${LEGACY_ON}/letter/read`,
    { method: "GET", redirect: "manual" },
    undefined,
  );
  if (!REDIRECT_STATUSES.has(anonymous.status)) return `anonymous read page status ${anonymous.status}`;
  const location = anonymous.location ?? "";
  if (!location.includes("/auth/login") || !location.includes("returnTo=")) {
    return `anonymous redirect location ${JSON.stringify(location)}`;
  }
  return null;
}

async function onLosingBidders(state: CaptureState): Promise<LegVerdict> {
  const lose = emailsForKey(state, `loi-loser/${LEGACY_ON}/${MFR_LOSE}`);
  const pre = emailsForKey(state, `loi-loser/${LEGACY_ON}/${MFR_PRE}`);
  const noContact = emailsForKey(state, `loi-loser/${LEGACY_ON}/${MFR_NOCONTACT}`);
  if (lose.length !== 1) return `${lose.length} losing-bidder emails for manufacturer ${MFR_LOSE}`;
  if (pre.length !== 1) return `${pre.length} losing-bidder emails for the pre-rejected ${MFR_PRE}`;
  if (noContact.length !== 0) return `${noContact.length} losing-bidder emails for the no-contact ${MFR_NOCONTACT}`;
  if (lose[0].to !== MFR_LOSE_EMAIL) return `losing email sent to ${JSON.stringify(lose[0].to)}`;
  if (pre[0].to !== MFR_PRE_EMAIL) return `pre-rejected email sent to ${JSON.stringify(pre[0].to)}`;
  const link = `https://ebatt.ai/manufacturer/portal/rfq/${LEGACY_ON}`;
  const secrets = [BUYER_NAME, BUYER_COMPANY, BUYER_EMAIL, ON_ADDRESS, ON_PHONE];
  const claims = ["Order", "PO", "AUD", "$", "price", "Price"];
  for (const email of [lose[0], pre[0]]) {
    if (email.subject !== "Your bid was not selected") return `subject ${JSON.stringify(email.subject)}`;
    for (const body of [email.text, email.html]) {
      if (!body.includes(LEGACY_ON)) return "the losing-bidder email lacks the quote id";
      if (!body.includes(link)) return "the losing-bidder email lacks the portal link";
      for (const secret of secrets) {
        if (body.includes(secret)) return `the losing-bidder email carries ${secret}`;
      }
      for (const claim of claims) {
        if (body.includes(claim)) return `the losing-bidder email carries ${JSON.stringify(claim)}`;
      }
    }
  }
  return null;
}

async function onWinnerWords(state: CaptureState): Promise<LegVerdict> {
  const waiting = emailsForKey(state, `loi-waiting/${LEGACY_ON}`);
  if (waiting.length !== 1) return `${waiting.length} captured waiting emails for the accepted quote`;
  if (waiting[0].subject !== "A Letter of Intent is waiting for your agreement") {
    return `waiting subject ${JSON.stringify(waiting[0].subject)}`;
  }
  const confirmations = emailsForKey(state, `loi-buyer-confirmation/${LEGACY_ON}`);
  if (confirmations.length !== 1) return `${confirmations.length} captured buyer confirmations`;
  if (confirmations[0].subject !== "Your Letter of Intent has been authorised") {
    return `buyer confirmation subject ${JSON.stringify(confirmations[0].subject)}`;
  }
  for (const email of [waiting[0], confirmations[0]]) {
    for (const body of [email.subject, email.text, email.html]) {
      if (body.includes("Order confirmed")) return "a P05 letter email says Order confirmed";
      if (body.includes("Bid accepted — PO")) return "a P05 letter email says Bid accepted — PO";
    }
  }
  return null;
}

async function legalUnchanged(): Promise<LegVerdict> {
  for (const path of ["/privacy", "/terms"]) {
    const res = await call(BASE_URL, path, { method: "GET" });
    if (res.status !== HTTP_OK) return `${path} status ${res.status}`;
    if (!res.text.includes(LEGAL_SENTENCE)) return `${path} lacks ${JSON.stringify(LEGAL_SENTENCE)}`;
  }
  if (TERMS_VERSION !== "terms@1") return `TERMS_VERSION ${JSON.stringify(TERMS_VERSION)}`;
  return null;
}

async function onNoLetter(): Promise<LegVerdict> {
  const page = await readPage(LETTER_BASE_URL, LEGACY_OFF, buyerCookie());
  if (page.status !== HTTP_NOT_FOUND) return `read page status ${page.status} for a no-letter quote`;
  return null;
}

async function offAfterOn(): Promise<LegVerdict> {
  const ok = await waitFor(async () => {
    const status = await getStatus(BASE_URL, LEGACY_ON, buyerCookie());
    if (status.status !== HTTP_OK) return false;
    const page = await readPage(BASE_URL, LEGACY_ON, buyerCookie());
    return page.status === HTTP_OK && page.text.includes("LETTER OF INTENT");
  }, RA_READ_WAIT_MS);
  if (!ok) return "the off-state preview did not return the stored letter to the owning buyer within 10s";
  const strangerStatus = await getStatus(BASE_URL, LEGACY_ON, strangerCookie());
  if (strangerStatus.status !== HTTP_NOT_FOUND) return `stranger status route status ${strangerStatus.status}`;
  const strangerPage = await readPage(BASE_URL, LEGACY_ON, strangerCookie());
  if (strangerPage.status !== HTTP_NOT_FOUND) return `stranger read page status ${strangerPage.status}`;
  return null;
}

// --- Second instance ---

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

/** The generated dev config with the switch and the Resend capture seam as plain vars. */
function writeTempConfig(captureUrl: string): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    LETTER_OF_INTENT_ENABLED: "true",
    RESEND_API_KEY: "test-key",
    RESEND_API_BASE: captureUrl,
  };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

/** The on-state instance is ready only when an anonymous vendor request answers 401 (switch on). */
async function switchOn(): Promise<number> {
  const res = await call(LETTER_BASE_URL, "/api/v1/quotes/ra-probe/letter/vendor", {}, undefined);
  return res.status;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(useVar: boolean, captureUrl: string): Promise<StartResult> {
  if (await portOpen(LETTER_PORT)) {
    return { ok: false, error: `port ${LETTER_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig(captureUrl);
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(LETTER_PORT), "--inspector-port", INSPECTOR_PORT, "--test-scheduled",
  ];
  if (useVar) {
    args.push(
      "--var", "LETTER_OF_INTENT_ENABLED:true",
      "--var", "RESEND_API_KEY:test-key",
      "--var", `RESEND_API_BASE:${captureUrl}`,
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-878] spawning: npx ${args.join(" ")}`);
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
  if (status === 401) return { ok: true, child, buf };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch did not read on (anonymous vendor status ${status}, expected 401):\n${tail}` };
}

async function startOnInstance(captureUrl: string): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true, captureUrl);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false, captureUrl);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the second instance: ${errorText(err)}` };
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("878seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const quotes = count(
        `SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`,
      );
      if (quotes !== 2) return `${quotes} legacy quotes, expected 2`;
      const offResponses = count(
        `SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_OFF)}`,
      );
      if (offResponses !== 3) return `${offResponses} Q_OFF responses, expected 3`;
      const onResponses = count(
        `SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_ON)}`,
      );
      if (onResponses !== 4) return `${onResponses} Q_ON responses, expected 4`;
      const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)})`);
      if (letters !== 0) return `${letters} seeded letters, expected 0`;
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("878clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-878] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: CaptureState = { emails: [] };
  const capture = await startCapture(state);
  const captureUrl = `http://127.0.0.1:${capturePort(capture)}`;
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("878a", () => (seedError === null ? offLeg() : Promise.resolve(seedError)));
    if (seedError !== null) {
      for (const id of ON_LEGS) probe.fail(id, seedError);
      return;
    }
    await probe.leg("878b", offPreSwitch);
    const started = await startOnInstance(captureUrl);
    if (!started.ok) {
      for (const id of ON_LEGS) probe.fail(id, started.error);
      return;
    }
    try {
      await probe.leg("878c", onAuthorise);
      await probe.leg("878d", onReadPage);
      await probe.leg("878e", () => onLosingBidders(state));
      await probe.leg("878f", () => onWinnerWords(state));
      await probe.leg("878g", legalUnchanged);
      await probe.leg("878h", onNoLetter);
      await probe.leg("878i", offAfterOn);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-878] cleanup failed: ${errorText(err)}`); }
    try { await closeCapture(capture); } catch { /* already closed */ }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("878clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("878clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-878 acceptance copy against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-ebatt-878-acceptance-copy(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("878main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
