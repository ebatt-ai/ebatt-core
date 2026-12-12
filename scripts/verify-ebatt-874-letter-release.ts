/**
 * EBATT-874 §8.A Runtime Acceptance — the Letter of Intent, clause-7 release and notifications.
 *
 * Browser-free. The off-state legs run on the shared preview on BASE_URL; the on-state legs run on
 * a second `wrangler dev` that shares `.wrangler/state`, has the switch on, and points Resend at a
 * loopback capture server so a send is observed rather than inferred.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 LETTER_PORT=8793 npm run verify -- ebatt-874-letter-release
 *   npx tsx scripts/verify-ebatt-874-letter-release.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-874x` / `FAIL  RA-874x`; exit 1 on any FAIL or zero legs):
 *   874a  off: legacy accept 200, quote completed, no letter/release; every letter route 404.
 *   874b  on: authorise LEGACY_ON; vendor GET is clause 7 only; zero lead_releases.
 *   874c  the captured vendor email has the link and no letter/buyer details; buyer confirmed.
 *   874d  agree; the release has the buyer details; the vendor GET returns the stored letter.
 *   874e  repeat agree: one release, no second waiting/reminder email.
 *   874f  loser 404, anonymous 401 with or without a letter; the body never says "letter".
 *   874g  q_ seller sees clause 7 then the letter; buyer 404; release vendor_kind=org.
 *   874h  buyer status: null before, agreed after; "sent" only with sent_at.
 *   874i  a failed waiting send is recorded and retried by the cron to sent.
 *   874j  a 4-day-old unagreed letter gets exactly one reminder; a second run sends none.
 *   874k  a lapsed letter answers 409 and releases/reminds nothing.
 *   874l  a supplier with no contact refuses the accept (409) with no letter or release.
 *
 * Never self-skips: a missing preview, migrated table or fixture is a FAIL. It seeds only its own
 * `ebatt874` rows (every address is under `.invalid`) and deletes them in a `finally`.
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
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LETTER_PORT = Number(process.env.LETTER_PORT ?? "8793");
const LETTER_BASE_URL = `http://localhost:${LETTER_PORT}`;
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeout(process.env.PROBE_TIMEOUT_MS);
const INSPECTOR_PORT = "9242";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt874.jsonc";
const CRON = "0+5+*+*+*";
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const BUYER_ID = "u_ebatt874_buyer";
const BUYER_EMAIL = "ada@ebatt874.invalid";
const BUYER_ORG = "org_ebatt874_buyer";
const BUYER_SESSION = "sess_ebatt874_buyer";
const BUYER_NAME = "Ada RA874";
const BUYER_COMPANY = "RA874 Buyer Co";
const SELLER_ID = "u_ebatt874_seller";
const SELLER_EMAIL = "seller@ebatt874.invalid";
const SELLER_ORG = "org_ebatt874_seller";
const SELLER_SESSION = "sess_ebatt874_seller";
const MFR_WIN = 874001;
const MFR_LOSE = 874002;
const MFR_NOCONTACT = 874003;
const MFR_WIN_USER = "mu_ebatt874_win";
const MFR_LOSE_USER = "mu_ebatt874_lose";
const MFR_WIN_EMAIL = "win@ebatt874.invalid";
const MFR_LOSE_EMAIL = "lose@ebatt874.invalid";
const MFR_WIN_SESSION = "ms_ebatt874_win";
const MFR_LOSE_SESSION = "ms_ebatt874_lose";
const MFR_EXPIRES = 4_102_444_800;
const LEGACY_OFF = "874e0000-0000-4000-8000-000000000001";
const LEGACY_ON = "874e0000-0000-4000-8000-000000000002";
const LEGACY_FAIL = "874e0000-0000-4000-8000-000000000003";
const LEGACY_NOCONTACT = "874e0000-0000-4000-8000-000000000004";
const LEGACY_REMIND = "874e0000-0000-4000-8000-000000000005";
const LEGACY_LAPSED = "874e0000-0000-4000-8000-000000000006";
const Q_ON = "q_ra874letter";
const Q_LINE = "ql_ra874letter_1";
const RESP_OFF = "874f0000-0000-4000-8000-000000000001";
const RESP_WIN_ON = "874f0000-0000-4000-8000-000000000002";
const RESP_LOSE_ON = "874f0000-0000-4000-8000-000000000003";
const RESP_WIN_FAIL = "874f0000-0000-4000-8000-000000000004";
const RESP_WIN_NOCONTACT = "874f0000-0000-4000-8000-000000000005";
const RESP_WIN_REMIND = "874f0000-0000-4000-8000-000000000006";
const RESP_WIN_LAPSED = "874f0000-0000-4000-8000-000000000007";
const ON_ADDRESS = "1 RA874 Street, Perth";
const ON_PHONE = "+61 8 8740 0000";
const SEEDED_BODIES = {
  q: "RA-874 q_ stored letter body",
  remind: "RA-874 reminder stored letter body",
  lapsed: "RA-874 lapsed stored letter body",
};
const ON_LEGS = ["874b", "874c", "874d", "874e", "874f", "874g", "874h", "874i", "874j", "874k", "874l"];

const buyerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`;
const sellerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SELLER_SESSION}`;
const winCookie = (): string => `${MFR_SESSION_CONFIG.COOKIE_NAME}=${MFR_WIN_SESSION}`;
const loseCookie = (): string => `${MFR_SESSION_CONFIG.COOKIE_NAME}=${MFR_LOSE_SESSION}`;

const probe = createProbe("EBATT-874");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string; details?: Record<string, unknown> };
}
interface Resp {
  status: number;
  text: string;
  json: Json | null;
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
  failNext: number;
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
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-874 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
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
      const isWaiting = idempotencyKey !== null && idempotencyKey.startsWith("loi-waiting/");
      const failing = isWaiting && state.failNext > 0;
      if (failing) state.failNext -= 1;
      if (!failing) {
        state.emails.push({
          to: typeof body?.to === "string" ? body.to : "",
          subject: typeof body?.subject === "string" ? body.subject : "",
          text: typeof body?.text === "string" ? body.text : "",
          html: typeof body?.html === "string" ? body.html : "",
          idempotencyKey,
        });
      }
      response
        .writeHead(failing ? 500 : 200, { "content-type": "application/json" })
        .end(JSON.stringify(failing ? { error: "captured failure" } : { id: "ra874-captured" }));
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
  const quoteIds = [
    LEGACY_OFF,
    LEGACY_ON,
    LEGACY_FAIL,
    LEGACY_NOCONTACT,
    LEGACY_REMIND,
    LEGACY_LAPSED,
    Q_ON,
  ];
  const quotes = quoteIds.map((id) => sqlLit(id)).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM lead_releases WHERE quote_id IN (${quotes});
DELETE FROM quote_letters WHERE quote_id IN (${quotes});
DELETE FROM quote_responses WHERE quote_request_id IN (${quotes});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${quotes});
DELETE FROM quote_requests WHERE id IN (${quotes});
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(Q_ON)};
DELETE FROM quotes WHERE id = ${sqlLit(Q_ON)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)})
   OR org_id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(BUYER_SESSION)}, ${sqlLit(SELLER_SESSION)})
   OR user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM manufacturer_sessions WHERE id IN (${sqlLit(MFR_WIN_SESSION)}, ${sqlLit(MFR_LOSE_SESSION)});
DELETE FROM organisations WHERE id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM manufacturer_users WHERE id IN (${sqlLit(MFR_WIN_USER)}, ${sqlLit(MFR_LOSE_USER)});
DELETE FROM manufacturers WHERE id IN (${sqlInt(MFR_WIN)}, ${sqlInt(MFR_LOSE)}, ${sqlInt(MFR_NOCONTACT)});`);
}

function responseRow(id: string, quoteId: string, manufacturerId: number, status: string): string {
  return `(${sqlLit(id)}, ${sqlLit(quoteId)}, ${sqlInt(manufacturerId)}, '{}', 'RA-874 model', 'VRLA',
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

function storedLetterRow(
  id: string,
  quoteId: string,
  responseId: string | null,
  body: string,
  endDateSql: string,
  authorisedAtSql: string,
): string {
  return `(${sqlLit(id)}, ${sqlLit(quoteId)}, ${responseId === null ? "NULL" : sqlLit(responseId)},
    'loi@1', ${sqlLit(body)}, ${sqlLit("b".repeat(64))}, 'Ada RA874', 'Procurement Lead', 1,
    'loi-authority@1', ${authorisedAtSql}, ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)},
    ${sqlLit(BUYER_EMAIL)}, ${sqlLit(ON_ADDRESS)}, ${sqlLit(ON_PHONE)}, ${endDateSql},
    datetime('now'), 1)`;
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'ebatt874.invalid', 'business', 'Ada', 'RA874',
  ${sqlLit(BUYER_COMPANY)}, 'active', 'ebatt', 'user'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_EMAIL)}, 1, 'ebatt874.invalid', 'business', 'Sam', 'Seller',
  'RA874 Seller Co', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES (${sqlLit(BUYER_ORG)}, 'ebatt-874-buyer', 'business', ${sqlLit(BUYER_COMPANY)}),
       (${sqlLit(SELLER_ORG)}, 'ebatt-874-seller', 'business', 'RA874 Seller Co');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_ORG)}, 'owner', 'all', 1, 'operator'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)}),
       (${sqlLit(SELLER_SESSION)}, ${sqlLit(SELLER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(SELLER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_WIN)}, 'EBATT-874 winning manufacturer', 'AU'),
       (${sqlInt(MFR_LOSE)}, 'EBATT-874 losing manufacturer', 'AU'),
       (${sqlInt(MFR_NOCONTACT)}, 'EBATT-874 no-contact manufacturer', 'AU');
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_WIN_USER)}, ${sqlInt(MFR_WIN)}, ${sqlLit(MFR_WIN_EMAIL)}, 'Win', 'admin', 1, 'active'),
       (${sqlLit(MFR_LOSE_USER)}, ${sqlInt(MFR_LOSE)}, ${sqlLit(MFR_LOSE_EMAIL)}, 'Lose', 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active)
VALUES (${sqlLit(MFR_WIN_SESSION)}, ${sqlLit(MFR_WIN_USER)}, ${sqlInt(MFR_EXPIRES)}, 1),
       (${sqlLit(MFR_LOSE_SESSION)}, ${sqlLit(MFR_LOSE_USER)}, ${sqlInt(MFR_EXPIRES)}, 1);
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
   buyer_name, buyer_company, org_id, accepted_response_id)
VALUES ${requestRow(LEGACY_OFF, "RA-874 off quote", "responses_received", null)},
       ${requestRow(LEGACY_ON, "RA-874 on quote", "responses_received", null)},
       ${requestRow(LEGACY_FAIL, "RA-874 failed-send quote", "responses_received", null)},
       ${requestRow(LEGACY_NOCONTACT, "RA-874 no-contact quote", "responses_received", null)},
       ${requestRow(LEGACY_REMIND, "RA-874 reminder quote", "completed", RESP_WIN_REMIND)},
       ${requestRow(LEGACY_LAPSED, "RA-874 lapsed quote", "completed", RESP_WIN_LAPSED)};
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, status)
VALUES ${manufacturerLink(LEGACY_OFF, MFR_WIN)},
       ${manufacturerLink(LEGACY_ON, MFR_WIN)},
       ${manufacturerLink(LEGACY_ON, MFR_LOSE)},
       ${manufacturerLink(LEGACY_FAIL, MFR_WIN)},
       ${manufacturerLink(LEGACY_NOCONTACT, MFR_NOCONTACT)},
       ${manufacturerLink(LEGACY_REMIND, MFR_WIN)},
       ${manufacturerLink(LEGACY_LAPSED, MFR_WIN)};
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency,
   total_price_amount, quantity_offered, lead_time_days, incoterm, status, submitted_at)
VALUES ${responseRow(RESP_OFF, LEGACY_OFF, MFR_WIN, "submitted")},
       ${responseRow(RESP_WIN_ON, LEGACY_ON, MFR_WIN, "submitted")},
       ${responseRow(RESP_LOSE_ON, LEGACY_ON, MFR_LOSE, "submitted")},
       ${responseRow(RESP_WIN_FAIL, LEGACY_FAIL, MFR_WIN, "submitted")},
       ${responseRow(RESP_WIN_NOCONTACT, LEGACY_NOCONTACT, MFR_NOCONTACT, "submitted")},
       ${responseRow(RESP_WIN_REMIND, LEGACY_REMIND, MFR_WIN, "accepted")},
       ${responseRow(RESP_WIN_LAPSED, LEGACY_LAPSED, MFR_WIN, "accepted")};
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, importer_of_record, disclose_supplier, fx_snapshot_json, issued_at, created_by)
VALUES (${sqlLit(Q_ON)}, ${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)}, NULL, NULL, 1, 'accepted',
  'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1, 12000, 1200, 13200, NULL, 1, NULL,
  datetime('now'), ${sqlLit(BUYER_ID)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, lead_time_days, confirmation,
   confirmed_at, snapshot_json)
VALUES (${sqlLit(Q_LINE)}, ${sqlLit(Q_ON)}, 1, 'product', 'RA-874 battery', ${sqlLit(SELLER_ORG)}, 2,
  5000, 10000, 4000, 1000, 1, 7, 'confirmed', datetime('now'), '{"kind":"product"}');
INSERT INTO quote_letters
  (id, quote_id, response_id, template_version, body_text, body_sha256, signatory_name,
   signatory_title, authority_confirmed, consent_text_version, authorised_at,
   buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone, end_date,
   vendor_email_sent_at, vendor_email_attempts)
VALUES ${storedLetterRow("letter_ra874_q", Q_ON, null, SEEDED_BODIES.q, "'2099-12-31'", "datetime('now')")},
       ${storedLetterRow("letter_ra874_remind", LEGACY_REMIND, RESP_WIN_REMIND, SEEDED_BODIES.remind, "'2099-12-31'", "datetime('now')")},
       ${storedLetterRow("letter_ra874_lapsed", LEGACY_LAPSED, RESP_WIN_LAPSED, SEEDED_BODIES.lapsed, "date('now', '-1 day')", "datetime('now', '-4 days')")};`);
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
      "manufacturer_sessions",
      "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("lead_releases") || missing.includes("quote_letters")) {
      return "the EBATT-874 tables are absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    const columns = runSqlite("PRAGMA table_info(quote_letters)").map((row) => String(row.name));
    const required = [
      "vendor_reminder_claimed_at",
      "buyer_address",
      "buyer_phone",
      "end_date",
      "vendor_email_sent_at",
    ];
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
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)})`) +
    count(`SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)}, ${sqlLit(LEGACY_FAIL)}, ${sqlLit(LEGACY_NOCONTACT)}, ${sqlLit(LEGACY_REMIND)}, ${sqlLit(LEGACY_LAPSED)})`) +
    count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(Q_ON)}`) +
    count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)}, ${sqlLit(LEGACY_FAIL)}, ${sqlLit(LEGACY_NOCONTACT)}, ${sqlLit(LEGACY_REMIND)}, ${sqlLit(LEGACY_LAPSED)}, ${sqlLit(Q_ON)})`) +
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id IN (${sqlInt(MFR_WIN)}, ${sqlInt(MFR_LOSE)}, ${sqlInt(MFR_NOCONTACT)})`)
  );
}

// --- Request helpers ---

async function previewLetter(quoteId: string, responseId: string, extra: Record<string, unknown> = {}): Promise<Resp> {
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
  const preview = await previewLetter(quoteId, responseId, { signatoryName, signatoryTitle, buyerAddress: address, buyerPhone: phone });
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

function vendorGet(quoteId: string, base: string, cookie: string | undefined): Promise<Resp> {
  return call(base, `/api/v1/quotes/${quoteId}/letter/vendor`, {}, cookie);
}

function vendorAgree(quoteId: string, base: string, cookie: string | undefined): Promise<Resp> {
  return call(
    base,
    `/api/v1/quotes/${quoteId}/letter/vendor/agree`,
    {
      method: "POST",
      body: JSON.stringify({ signatoryName: "Sam Supplier", signatoryTitle: "Director", authorityConfirmed: true }),
    },
    cookie,
  );
}

function getStatus(quoteId: string): Promise<Resp> {
  return call(LETTER_BASE_URL, `/api/v1/quotes/${quoteId}/letter/status`, {}, buyerCookie());
}

async function fireCron(): Promise<Resp> {
  return call(LETTER_BASE_URL, `/__scheduled?cron=${CRON}`, { method: "GET" });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(250);
  }
  return predicate();
}

// --- Off-state leg ---

async function offLeg(state: CaptureState): Promise<LegVerdict> {
  const accept = await call(
    BASE_URL,
    `/api/v1/quotes/${LEGACY_OFF}/accept`,
    { method: "POST", body: JSON.stringify({ responseId: RESP_OFF }) },
    buyerCookie(),
  );
  if (accept.status !== HTTP_OK) return `accept status ${accept.status}: ${accept.text.slice(0, 180)}`;
  const row = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_OFF)}`,
  )[0];
  if (row?.status !== "completed") return `quote status ${String(row?.status)}`;
  if (row?.accepted_response_id !== RESP_OFF) return `accepted_response_id ${String(row?.accepted_response_id)}`;
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_OFF)}`);
  if (letters !== 0) return `${letters} quote_letters row(s) written with the switch off`;
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_OFF)}`);
  if (releases !== 0) return `${releases} lead_releases row(s) written with the switch off`;
  const vendor = await vendorGet(LEGACY_OFF, BASE_URL, winCookie());
  if (vendor.status !== HTTP_NOT_FOUND) return `vendor GET status ${vendor.status} with the switch off`;
  const agree = await vendorAgree(LEGACY_OFF, BASE_URL, winCookie());
  if (agree.status !== HTTP_NOT_FOUND) return `vendor agree status ${agree.status} with the switch off`;
  const status = await call(BASE_URL, `/api/v1/quotes/${LEGACY_OFF}/letter/status`, {}, buyerCookie());
  if (status.status !== HTTP_NOT_FOUND) return `status route status ${status.status} with the switch off`;
  const page = await call(BASE_URL, `/quotes/${LEGACY_OFF}/letter`, { method: "GET" }, buyerCookie());
  if (page.status !== HTTP_NOT_FOUND) return `letter page status ${page.status} with the switch off`;
  if (state.emails.some((email) => email.idempotencyKey?.includes(LEGACY_OFF) === true)) {
    return "an email was captured with the switch off";
  }
  return null;
}

// --- On-state legs (sequential; later legs read earlier state) ---

interface OnState {
  statusBeforeAgree: Record<string, unknown> | null;
}

async function onClauseSeven(state: OnState): Promise<LegVerdict> {
  const res = await authorise(LEGACY_ON, RESP_WIN_ON, "Ada RA874", "Procurement Lead", ON_ADDRESS, ON_PHONE);
  if (res.status !== HTTP_OK) return `authorise status ${res.status}: ${res.text.slice(0, 220)}`;
  const stored = runSqlite(
    `SELECT body_text FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (stored === undefined) return "no quote_letters row after authorise";

  const vendor = await vendorGet(LEGACY_ON, LETTER_BASE_URL, winCookie());
  if (vendor.status !== HTTP_OK) return `vendor GET status ${vendor.status}: ${vendor.text.slice(0, 180)}`;
  const view = resultOf(vendor);
  if (view.agreementRequired !== true) return `agreementRequired ${String(view.agreementRequired)}`;
  if (typeof view.clause7 !== "string" || view.clause7 === "") return "clause7 is empty";
  if (typeof view.letterDate !== "string" || view.letterDate === "") return "letterDate is empty";
  if (view.letter !== null) return "the pre-agreement view carries the letter";
  if (view.released !== null) return "the pre-agreement view carries the release";
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_ON)}`);
  if (releases !== 0) return `${releases} lead_releases row(s) before agreement`;

  const status = await getStatus(LEGACY_ON);
  if (status.status !== HTTP_OK) return `status route status ${status.status}: ${status.text.slice(0, 180)}`;
  const statusBody = resultOf(status).status as Record<string, unknown> | undefined;
  if (statusBody?.vendorAgreedAt !== null) return `vendorAgreedAt ${String(statusBody?.vendorAgreedAt)} before agreement`;
  if (statusBody?.vendorEmail !== "sent") return `vendorEmail ${String(statusBody?.vendorEmail)} after a sent first email`;
  state.statusBeforeAgree = statusBody ?? null;
  return null;
}

async function onVendorEmail(state: CaptureState): Promise<LegVerdict> {
  const waiting = emailsForKey(state, `loi-waiting/${LEGACY_ON}`);
  if (waiting.length !== 1) return `${waiting.length} captured waiting emails for the accepted quote`;
  const email = waiting[0];
  if (email.to !== MFR_WIN_EMAIL) return `vendor email sent to ${JSON.stringify(email.to)}`;
  const link = `/quotes/${LEGACY_ON}/letter/vendor`;
  for (const body of [email.text, email.html]) {
    if (!body.includes(LEGACY_ON)) return "the vendor email lacks the quote id";
    if (!body.includes(link)) return "the vendor email lacks the vendor link";
    if (body.includes("LETTER OF INTENT")) return "the vendor email carries the letter body";
    for (const secret of [BUYER_EMAIL, ON_ADDRESS, ON_PHONE]) {
      if (body.includes(secret)) return `the vendor email carries ${secret}`;
    }
  }
  const confirmations = emailsForKey(state, `loi-buyer-confirmation/${LEGACY_ON}`);
  if (confirmations.length !== 1) return `${confirmations.length} captured buyer confirmations`;
  if (confirmations[0].to !== BUYER_EMAIL) return `buyer confirmation sent to ${JSON.stringify(confirmations[0].to)}`;
  return null;
}

async function onAgreement(): Promise<LegVerdict> {
  const agree = await vendorAgree(LEGACY_ON, LETTER_BASE_URL, winCookie());
  if (agree.status !== HTTP_OK) return `agree status ${agree.status}: ${agree.text.slice(0, 200)}`;
  const stored = runSqlite(
    `SELECT body_text FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  )[0];
  if (stored === undefined) return "no stored letter for the accepted quote";

  const vendor = await vendorGet(LEGACY_ON, LETTER_BASE_URL, winCookie());
  if (vendor.status !== HTTP_OK) return `vendor GET after agree status ${vendor.status}`;
  const view = resultOf(vendor);
  if (view.agreementRequired !== false) return `agreementRequired ${String(view.agreementRequired)} after agree`;
  const letter = view.letter as { bodyText?: string } | null;
  if (letter?.bodyText !== stored.body_text) return "the post-agreement view does not return the stored body";
  const released = view.released as Record<string, unknown> | null;
  if (released === null) return "the post-agreement view carries no release";
  const expected: Record<string, string> = {
    name: BUYER_NAME,
    company: BUYER_COMPANY,
    email: BUYER_EMAIL,
    address: ON_ADDRESS,
    phone: ON_PHONE,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (released[key] !== value) return `released.${key} is ${JSON.stringify(released[key])}, expected ${JSON.stringify(value)}`;
  }
  const releases = runSqlite(
    `SELECT consent_text_version, agreed_by_name, agreed_by_title FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  );
  if (releases.length !== 1) return `${releases.length} lead_releases rows, expected 1`;
  if (releases[0].consent_text_version !== "loi-clause7@1") return `consent ${String(releases[0].consent_text_version)}`;
  if (releases[0].agreed_by_name !== "Sam Supplier") return `agreed_by_name ${String(releases[0].agreed_by_name)}`;
  if (releases[0].agreed_by_title !== "Director") return `agreed_by_title ${String(releases[0].agreed_by_title)}`;
  return null;
}

async function onRepeat(state: CaptureState): Promise<LegVerdict> {
  const agree = await vendorAgree(LEGACY_ON, LETTER_BASE_URL, winCookie());
  if (agree.status !== HTTP_OK) return `repeat agree status ${agree.status}`;
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_ON)}`);
  if (releases !== 1) return `${releases} lead_releases rows after a repeat agree`;
  if (emailsForKey(state, `loi-waiting/${LEGACY_ON}`).length !== 1) return "a repeat agree sent a second waiting email";
  if (emailsForKey(state, `loi-reminder/${LEGACY_ON}`).length !== 0) return "a repeat agree sent a reminder";
  return null;
}

async function onLosers(): Promise<LegVerdict> {
  const loseGet = await vendorGet(LEGACY_ON, LETTER_BASE_URL, loseCookie());
  if (loseGet.status !== HTTP_NOT_FOUND) return `losing GET status ${loseGet.status}`;
  const loseAgree = await vendorAgree(LEGACY_ON, LETTER_BASE_URL, loseCookie());
  if (loseAgree.status !== HTTP_NOT_FOUND) return `losing agree status ${loseAgree.status}`;
  const anonymousWithLetter = await vendorGet(LEGACY_ON, LETTER_BASE_URL, undefined);
  if (anonymousWithLetter.status !== 401) return `anonymous (letter) status ${anonymousWithLetter.status}`;
  const anonymousNoLetter = await vendorGet(LEGACY_NOCONTACT, LETTER_BASE_URL, undefined);
  if (anonymousNoLetter.status !== 401) return `anonymous (no letter) status ${anonymousNoLetter.status}`;
  for (const body of [loseGet.text, loseAgree.text]) {
    if (body.toLowerCase().includes("letter")) return `a losing body mentions a letter: ${body.slice(0, 160)}`;
  }
  return null;
}

async function onGenericPath(): Promise<LegVerdict> {
  const before = await vendorGet(Q_ON, LETTER_BASE_URL, sellerCookie());
  if (before.status !== HTTP_OK) return `q_ seller GET status ${before.status}: ${before.text.slice(0, 180)}`;
  if (resultOf(before).agreementRequired !== true) return "the q_ seller is not asked for clause 7 first";
  const buyer = await vendorGet(Q_ON, LETTER_BASE_URL, buyerCookie());
  if (buyer.status !== HTTP_NOT_FOUND) return `q_ buyer vendor GET status ${buyer.status}`;
  const agree = await vendorAgree(Q_ON, LETTER_BASE_URL, sellerCookie());
  if (agree.status !== HTTP_OK) return `q_ seller agree status ${agree.status}: ${agree.text.slice(0, 180)}`;
  const after = await vendorGet(Q_ON, LETTER_BASE_URL, sellerCookie());
  if (after.status !== HTTP_OK) return `q_ seller GET after agree status ${after.status}`;
  const letter = resultOf(after).letter as { bodyText?: string } | null;
  if (letter?.bodyText !== SEEDED_BODIES.q) return "the q_ letter body was not returned after agreement";
  const release = runSqlite(
    `SELECT vendor_kind, vendor_ref FROM lead_releases WHERE quote_id = ${sqlLit(Q_ON)}`,
  )[0];
  if (release === undefined) return "no q_ lead_releases row";
  if (release.vendor_kind !== "org") return `q_ vendor_kind ${String(release.vendor_kind)}`;
  if (release.vendor_ref !== SELLER_ORG) return `q_ vendor_ref ${String(release.vendor_ref)}`;
  return null;
}

async function onBuyerStatus(state: OnState): Promise<LegVerdict> {
  if (state.statusBeforeAgree === null) return "the pre-agreement status was not captured";
  const res = await getStatus(LEGACY_ON);
  if (res.status !== HTTP_OK) return `status route status ${res.status}`;
  const status = resultOf(res).status as Record<string, unknown> | undefined;
  if (typeof status?.vendorAgreedAt !== "string") return `vendorAgreedAt ${String(status?.vendorAgreedAt)} after agreement`;
  if (status?.vendorEmail !== "sent") return `vendorEmail ${String(status?.vendorEmail)}`;
  const sentAt = runSqlite(
    `SELECT vendor_email_sent_at FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_ON)}`,
  )[0]?.vendor_email_sent_at;
  if (sentAt === null || sentAt === undefined) return "status says sent but vendor_email_sent_at is null";
  return null;
}

async function onFailedRetry(state: CaptureState): Promise<LegVerdict> {
  state.failNext = 1;
  const res = await authorise(LEGACY_FAIL, RESP_WIN_FAIL, "Ada RA874", "Procurement Lead", ON_ADDRESS, ON_PHONE);
  if (res.status !== HTTP_OK) return `authorise status ${res.status}: ${res.text.slice(0, 200)}`;
  const failed = runSqlite(
    `SELECT vendor_email_attempts, vendor_email_last_error, vendor_email_sent_at FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_FAIL)}`,
  )[0];
  if (Number(failed?.vendor_email_attempts) !== 1) return `attempts ${String(failed?.vendor_email_attempts)} after a failed send`;
  if (failed?.vendor_email_last_error !== "send_failed") return `last_error ${String(failed?.vendor_email_last_error)}`;
  if (failed?.vendor_email_sent_at !== null) return "vendor_email_sent_at was set for a failed send";
  const status = await getStatus(LEGACY_FAIL);
  const emailState = (resultOf(status).status as Record<string, unknown> | undefined)?.vendorEmail;
  if (emailState !== "failed") return `status vendorEmail ${String(emailState)}`;

  const cron = await fireCron();
  if (cron.status !== HTTP_OK) return `cron status ${cron.status}`;
  const retried = await waitFor(() => {
    const row = runSqlite(
      `SELECT vendor_email_sent_at FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_FAIL)}`,
    )[0];
    return row?.vendor_email_sent_at !== null && row?.vendor_email_sent_at !== undefined;
  }, 30_000);
  if (!retried) return "the cron did not retry the failed waiting email";
  const after = runSqlite(
    `SELECT vendor_email_attempts, vendor_email_last_error FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_FAIL)}`,
  )[0];
  if (Number(after?.vendor_email_attempts) !== 2) return `attempts ${String(after?.vendor_email_attempts)} after the retry`;
  if (after?.vendor_email_last_error !== null) return `last_error ${String(after?.vendor_email_last_error)} after a successful retry`;
  return null;
}

async function onReminder(state: CaptureState): Promise<LegVerdict> {
  runSqlite(
    `UPDATE quote_letters
        SET authorised_at = datetime('now', '-4 days'),
            vendor_email_sent_at = datetime('now', '-4 days')
      WHERE quote_id = ${sqlLit(LEGACY_REMIND)}`,
  );
  const before = emailsForKey(state, `loi-reminder/${LEGACY_REMIND}`).length;
  const cron = await fireCron();
  if (cron.status !== HTTP_OK) return `cron status ${cron.status}`;
  const sent = await waitFor(() => {
    const row = runSqlite(
      `SELECT vendor_reminder_sent_at FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_REMIND)}`,
    )[0];
    return row?.vendor_reminder_sent_at !== null && row?.vendor_reminder_sent_at !== undefined;
  }, 30_000);
  if (!sent) return "the cron did not send the reminder";
  if (emailsForKey(state, `loi-reminder/${LEGACY_REMIND}`).length !== before + 1) {
    return "the reminder was not captured exactly once";
  }
  const claimed = runSqlite(
    `SELECT vendor_reminder_claimed_at FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_REMIND)}`,
  )[0]?.vendor_reminder_claimed_at;
  if (claimed === null || claimed === undefined) return "vendor_reminder_claimed_at is null";

  const after = emailsForKey(state, `loi-reminder/${LEGACY_REMIND}`).length;
  const second = await fireCron();
  if (second.status !== HTTP_OK) return `second cron status ${second.status}`;
  await sleep(1_500);
  if (emailsForKey(state, `loi-reminder/${LEGACY_REMIND}`).length !== after) return "a second cron sent a second reminder";
  return null;
}

async function onLapsed(state: CaptureState): Promise<LegVerdict> {
  const view = await vendorGet(LEGACY_LAPSED, LETTER_BASE_URL, winCookie());
  if (view.status !== HTTP_OK) return `vendor GET status ${view.status}`;
  const body = resultOf(view);
  if (body.lapsed !== true) return `lapsed ${String(body.lapsed)}`;
  if (body.letter !== null || body.released !== null) return "the lapsed view carries the letter or the release";
  const agree = await vendorAgree(LEGACY_LAPSED, LETTER_BASE_URL, winCookie());
  if (agree.status !== HTTP_CONFLICT) return `agree status ${agree.status}`;
  if (agree.json?.error?.details?.code !== "letter_lapsed") return `code ${JSON.stringify(agree.json?.error?.details?.code)}`;
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_LAPSED)}`);
  if (releases !== 0) return `${releases} lead_releases row(s) for a lapsed letter`;
  const cron = await fireCron();
  if (cron.status !== HTTP_OK) return `cron status ${cron.status}`;
  await sleep(1_500);
  if (emailsForKey(state, `loi-reminder/${LEGACY_LAPSED}`).length !== 0) return "a lapsed letter was reminded";
  return null;
}

async function onNoContact(state: CaptureState): Promise<LegVerdict> {
  const res = await authorise(LEGACY_NOCONTACT, RESP_WIN_NOCONTACT, "Ada RA874", "Procurement Lead", ON_ADDRESS, ON_PHONE);
  if (res.status !== HTTP_CONFLICT) return `authorise status ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.json?.error?.details?.code !== "vendor_email_missing") return `code ${JSON.stringify(res.json?.error?.details?.code)}`;
  const quote = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_NOCONTACT)}`,
  )[0];
  if (quote?.status !== "responses_received") return `quote status ${String(quote?.status)}`;
  if (quote?.accepted_response_id !== null) return "the quote was accepted";
  const letters = count(`SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id = ${sqlLit(LEGACY_NOCONTACT)}`);
  if (letters !== 0) return `${letters} quote_letters row(s) for a refused accept`;
  const releases = count(`SELECT COUNT(*) AS n FROM lead_releases WHERE quote_id = ${sqlLit(LEGACY_NOCONTACT)}`);
  if (releases !== 0) return `${releases} lead_releases row(s) for a refused accept`;
  if (emailsForKey(state, `loi-vendor-missing/${LEGACY_NOCONTACT}`).length !== 1) {
    return "the R-3 operator alert was not captured exactly once";
  }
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
  console.log(`[§8.A EBATT-874] spawning: npx ${args.join(" ")}`);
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
  await probe.leg("874seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const quotes = count(
        `SELECT COUNT(*) AS n FROM quote_requests WHERE id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)}, ${sqlLit(LEGACY_FAIL)}, ${sqlLit(LEGACY_NOCONTACT)}, ${sqlLit(LEGACY_REMIND)}, ${sqlLit(LEGACY_LAPSED)})`,
      );
      if (quotes !== 6) return `${quotes} legacy quotes, expected 6`;
      const responses = count(
        `SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id IN (${sqlLit(LEGACY_OFF)}, ${sqlLit(LEGACY_ON)}, ${sqlLit(LEGACY_FAIL)}, ${sqlLit(LEGACY_NOCONTACT)}, ${sqlLit(LEGACY_REMIND)}, ${sqlLit(LEGACY_LAPSED)})`,
      );
      if (responses !== 7) return `${responses} responses, expected 7`;
      const letters = count(
        `SELECT COUNT(*) AS n FROM quote_letters WHERE quote_id IN (${sqlLit(Q_ON)}, ${sqlLit(LEGACY_REMIND)}, ${sqlLit(LEGACY_LAPSED)})`,
      );
      if (letters !== 3) return `${letters} seeded letters, expected 3`;
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("874clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-874] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: CaptureState = { emails: [], failNext: 0 };
  const capture = await startCapture(state);
  const captureUrl = `http://127.0.0.1:${capturePort(capture)}`;
  const onState: OnState = { statusBeforeAgree: null };
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("874a", () => (seedError === null ? offLeg(state) : Promise.resolve(seedError)));
    if (seedError !== null) {
      for (const id of ON_LEGS) probe.fail(id, seedError);
      return;
    }
    const started = await startOnInstance(captureUrl);
    if (!started.ok) {
      for (const id of ON_LEGS) probe.fail(id, started.error);
      return;
    }
    try {
      await probe.leg("874b", () => onClauseSeven(onState));
      await probe.leg("874c", () => onVendorEmail(state));
      await probe.leg("874d", onAgreement);
      await probe.leg("874e", () => onRepeat(state));
      await probe.leg("874f", onLosers);
      await probe.leg("874g", onGenericPath);
      await probe.leg("874h", () => onBuyerStatus(onState));
      await probe.leg("874i", () => onFailedRetry(state));
      await probe.leg("874j", () => onReminder(state));
      await probe.leg("874k", () => onLapsed(state));
      await probe.leg("874l", () => onNoContact(state));
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-874] cleanup failed: ${errorText(err)}`); }
    try { await closeCapture(capture); } catch { /* already closed */ }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("874clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("874clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-874 letter release against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-ebatt-874-letter-release(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("874main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
