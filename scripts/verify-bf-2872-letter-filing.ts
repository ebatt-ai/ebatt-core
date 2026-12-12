/**
 * EBATT-BUGFIX-2872 §8.A Runtime Acceptance — the letter authorise payload and the browser's save.
 *
 * Browser-free. Runs against a real `wrangler dev` instance on port 8797 (inspector 9246) that
 * shares `.wrangler/state` with the preview and turns `LETTER_OF_INTENT_ENABLED` on through a
 * temporary config derived from the gitignored `wrangler.dev.jsonc`.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-bf-2872-letter-filing.ts
 *   npx tsx scripts/verify-bf-2872-letter-filing.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-2872x` / `FAIL  RA-2872x`; exit 1 on any FAIL or zero legs):
 *   RA-2872a  BUYER authorises a legacy letter → 200 carrying letterId plus the accepted response,
 *             projectId and a numeric acceptedAt; no poNumber; D1 files 0 QUOTE_RESPONSE rows.
 *   RA-2872b  BUYER sends the multipart save the browser filer sends → 201; D1 holds exactly one
 *             QUOTE_RESPONSE row for the project, owned by BUYER, at S3 with the sent title.
 *   RA-2872c  BUYER authorises a `q_` letter → 200 whose result has none of the three legacy keys.
 *
 * What this does NOT prove: the browser render of the PDF, and the letter screen calling the filer
 * (that wiring is the jsdom test's evidence only), and production. It never self-skips: a missing
 * preview, build, migrated table or fixture is a leg FAIL. It seeds only its own `bf2872` rows
 * (every address under `.invalid`) and deletes them in a `finally`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const LETTER_PORT = 8797;
const INSPECTOR_PORT = "9246";
const LETTER_BASE_URL = `http://localhost:${LETTER_PORT}`;
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.bf2872.jsonc";
const HTTP_OK = 200;
const HTTP_CREATED = 201;

const BUYER_ID = "u_bf2872_buyer";
const BUYER_EMAIL = "ada@bf2872.invalid";
const BUYER_ORG = "org_bf2872_buyer";
const BUYER_SESSION = "sess_bf2872_buyer";
const BUYER_NAME = "Ada BF2872";
const BUYER_COMPANY = "BF2872 Buyer Co";
const SELLER_ID = "u_bf2872_seller";
const SELLER_EMAIL = "seller@bf2872.invalid";
const SELLER_ORG = "org_bf2872_seller";
const MFR_ID = 287201;
const MFR_USER = "mu_bf2872_win";
const MFR_EMAIL = "win@bf2872.invalid";
const LEGACY_PROJECT = "2872e000-0000-4000-8000-000000000001";
const Q_PROJECT = "2872e000-0000-4000-8000-000000000002";
const LEGACY_QUOTE = "2872a000-0000-4000-8000-000000000001";
const Q_ID = "q_bf2872letter";
const Q_LINE = "ql_bf2872letter_1";
const RESPONSE_ID = "2872f000-0000-4000-8000-000000000001";
const ADDRESS = "1 BF2872 Street, Perth";
const PHONE = "+61 8 2872 0000";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const PDF_SHA = createHash("sha256").update(PDF).digest("hex");
const buyerCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`;
const probe = createProbe("EBATT-BUGFIX-2872");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string; details?: Record<string, unknown> };
}
interface Resp {
  status: number;
  text: string;
  json: Json | null;
}

interface ProbeState {
  projectId: string | null;
  manufacturerName: string | null;
}

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

async function call(path: string, init: RequestInit = {}, cookie?: string): Promise<Resp> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${LETTER_BASE_URL}${path}`,
    { ...init, headers },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-BUGFIX-2872 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function resultOf(res: Resp): Record<string, unknown> {
  return res.json?.result ?? {};
}

/** Multipart must keep its own boundary; this path deliberately sets no content-type. */
async function callMultipart(path: string, form: FormData, cookie?: string): Promise<Resp> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${LETTER_BASE_URL}${path}`,
    { method: "POST", body: form, headers },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-BUGFIX-2872 POST ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function cleanup(): void {
  const projects = `${sqlLit(LEGACY_PROJECT)}, ${sqlLit(Q_PROJECT)}`;
  const quotes = `${sqlLit(LEGACY_QUOTE)}, ${sqlLit(Q_ID)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${projects});
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${projects}));
DELETE FROM doc_register WHERE project_id IN (${projects});
DELETE FROM quote_letters WHERE quote_id IN (${quotes});
DELETE FROM lead_releases WHERE quote_id IN (${quotes});
DELETE FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_request_manufacturers WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(Q_ID)};
DELETE FROM quotes WHERE id = ${sqlLit(Q_ID)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)})
   OR org_id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}
   OR user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM organisations WHERE id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM manufacturer_sessions WHERE manufacturer_user_id = ${sqlLit(MFR_USER)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MFR_ID)};
DELETE FROM project_contexts WHERE id IN (${projects});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'bf2872.invalid', 'business', 'Ada', 'BF2872',
  ${sqlLit(BUYER_COMPANY)}, 'active', 'ebatt', 'user'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_EMAIL)}, 1, 'bf2872.invalid', 'business', 'Sam', 'Seller',
  'BF2872 Seller Co', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES (${sqlLit(BUYER_ORG)}, 'bf2872-buyer', 'business', ${sqlLit(BUYER_COMPANY)}),
       (${sqlLit(SELLER_ORG)}, 'bf2872-seller', 'business', 'BF2872 Seller Co');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_ORG)}, 'owner', 'all', 1, 'operator'),
       (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
  '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_ID)}, 'BF2872 manufacturer', 'AU');
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_USER)}, ${sqlInt(MFR_ID)}, ${sqlLit(MFR_EMAIL)}, 'Win', 'admin', 1, 'active');
INSERT INTO project_contexts (id, tenant_id, user_id, name, org_id, project_code, created_at, updated_at)
VALUES (${sqlLit(LEGACY_PROJECT)}, 'ebatt', ${sqlLit(BUYER_ID)}, 'BF2872 legacy project',
  ${sqlLit(BUYER_ORG)}, 'BF2872L', datetime('now'), datetime('now')),
       (${sqlLit(Q_PROJECT)}, 'ebatt', ${sqlLit(BUYER_ID)}, 'BF2872 q project',
  ${sqlLit(BUYER_ORG)}, 'BF2872Q', datetime('now'), datetime('now'));
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, delivery_city, delivery_country,
   buyer_name, buyer_company, org_id, accepted_response_id, project_id)
VALUES (${sqlLit(LEGACY_QUOTE)}, ${sqlLit(BUYER_ID)}, 'BF2872 legacy quote', 'manual', 1,
  'responses_received', 'Perth', 'Australia', ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)},
  ${sqlLit(BUYER_ORG)}, NULL, ${sqlLit(LEGACY_PROJECT)});
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, status)
VALUES (${sqlLit(LEGACY_QUOTE)}, ${sqlInt(MFR_ID)}, 'responded');
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency,
   total_price_amount, quantity_offered, lead_time_days, incoterm, status, submitted_at)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(LEGACY_QUOTE)}, ${sqlInt(MFR_ID)}, '{}', 'BF2872 model',
  'VRLA', 100, 48, 1500, 'AUD', 1500, 1, 14, 'DAP', 'submitted', unixepoch());
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, importer_of_record, disclose_supplier, fx_snapshot_json, issued_at, created_by)
VALUES (${sqlLit(Q_ID)}, ${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)}, NULL,
  ${sqlLit(Q_PROJECT)}, 1, 'issued', 'firm', '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1,
  10000, 1000, 11000, NULL, 1, NULL, datetime('now'), ${sqlLit(BUYER_ID)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, lead_time_days, confirmation,
   confirmed_at, snapshot_json)
VALUES (${sqlLit(Q_LINE)}, ${sqlLit(Q_ID)}, 1, 'product', 'BF2872 battery', ${sqlLit(SELLER_ORG)}, 2,
  5000, 10000, 4000, 1000, 1, 7, 'confirmed', datetime('now'), '{"kind":"product"}');`);
}

/** Null when local D1 has every table and column the seed and legs use, else the detail. */
function preflight(): string | null {
  try {
    const tables = [
      "doc_register",
      "doc_versions",
      "quote_letters",
      "lead_releases",
      "quote_requests",
      "quote_responses",
      "quotes",
      "quote_lines",
      "project_contexts",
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
    if (missing.includes("doc_register") || missing.includes("quote_letters")) {
      return "the EBATT-BUGFIX-2872 tables are absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    const projectColumns = runSqlite("PRAGMA table_info(project_contexts)").map((row) => String(row.name));
    if (!projectColumns.includes("org_id")) return "project_contexts lacks org_id (migration 0091)";
    const requestColumns = runSqlite("PRAGMA table_info(quote_requests)").map((row) => String(row.name));
    if (!requestColumns.includes("project_id")) return "quote_requests lacks project_id (migration 0028)";
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  const projects = `${sqlLit(LEGACY_PROJECT)}, ${sqlLit(Q_PROJECT)}`;
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)})`) +
    count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${projects})`) +
    count(`SELECT COUNT(*) AS n FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)}`) +
    count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(Q_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id IN (${projects})`) +
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MFR_ID)}`)
  );
}

async function previewLetter(
  quoteId: string,
  responseId: string | null,
  name: string,
  title: string,
  address: string,
  phone: string,
): Promise<Resp> {
  return call(
    `/api/v1/quotes/${encodeURIComponent(quoteId)}/letter`,
    {
      method: "POST",
      body: JSON.stringify({
        ...(responseId !== null ? { responseId } : {}),
        signatoryName: name,
        signatoryTitle: title,
        buyerAddress: address,
        buyerPhone: phone,
      }),
    },
    buyerCookie(),
  );
}

async function authorise(
  quoteId: string,
  responseId: string | null,
  name: string,
  title: string,
  address: string,
  phone: string,
): Promise<Resp> {
  const preview = await previewLetter(quoteId, responseId, name, title, address, phone);
  if (preview.status !== HTTP_OK) return preview;
  const letter = resultOf(preview).letter as Record<string, unknown> | undefined;
  if (letter === undefined) return { ...preview, status: 0, text: "preview has no letter", json: null };
  const order = (letter.order as { rank: number }[] | undefined)?.map((entry) => entry.rank) ?? [];
  return call(
    `/api/v1/quotes/${encodeURIComponent(quoteId)}/letter/authorise`,
    {
      method: "POST",
      body: JSON.stringify({
        ...(responseId !== null ? { responseId } : {}),
        bodySha256: letter.bodySha256,
        signatoryName: name,
        signatoryTitle: title,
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

function saveForm(projectId: string, title: string): FormData {
  const form = new FormData();
  form.append("pdfBlob", new Blob([new Uint8Array(PDF)], { type: "application/pdf" }), "quote-response.pdf");
  form.append("projectId", projectId);
  form.append("docType", "QUOTE_RESPONSE");
  form.append("status", "S3");
  form.append("sha256", PDF_SHA);
  form.append("title", title);
  return form;
}

/** RA-2872a: the legacy 200 carries the accepted row, project and timestamp and files nothing. */
async function legA(state: ProbeState): Promise<LegVerdict> {
  const res = await authorise(LEGACY_QUOTE, RESPONSE_ID, BUYER_NAME, "Procurement Lead", ADDRESS, PHONE);
  if (res.status !== HTTP_OK) return `authorise status ${res.status}: ${res.text.slice(0, 220)}`;
  const result = resultOf(res);
  const accepted = result.acceptedResponse as Record<string, unknown> | undefined;
  if (typeof result.letterId !== "string" || result.letterId === "") return "letterId is not a string";
  if (accepted?.status !== "accepted") return `acceptedResponse.status ${String(accepted?.status)}`;
  if (accepted?.id !== RESPONSE_ID) return `acceptedResponse.id ${String(accepted?.id)}`;
  if (result.projectId !== LEGACY_PROJECT) return `projectId ${String(result.projectId)}`;
  if (typeof result.acceptedAt !== "number" || !Number.isFinite(result.acceptedAt)) {
    return `acceptedAt ${String(result.acceptedAt)} (${typeof result.acceptedAt})`;
  }
  if (Object.prototype.hasOwnProperty.call(result, "poNumber")) return "result carries poNumber";
  const rows = count(
    `SELECT COUNT(*) AS n FROM doc_register
      WHERE project_id = ${sqlLit(LEGACY_PROJECT)} AND doc_type = 'QUOTE_RESPONSE'`,
  );
  if (rows !== 0) return `${rows} QUOTE_RESPONSE row(s) before the browser save`;
  state.projectId = result.projectId as string;
  state.manufacturerName = typeof accepted?.manufacturerName === "string" ? accepted.manufacturerName : null;
  return null;
}

/** RA-2872b: the browser's multipart save files exactly one QUOTE_RESPONSE owned by BUYER. */
async function legB(state: ProbeState): Promise<LegVerdict> {
  if (state.projectId === null || state.manufacturerName === null) {
    return "RA-2872a did not supply projectId/manufacturerName";
  }
  const title = `Quote Response — ${state.manufacturerName}`;
  const res = await callMultipart(
    "/api/v1/doc-register/save",
    saveForm(state.projectId, title),
    buyerCookie(),
  );
  if (res.status !== HTTP_CREATED) return `save status ${res.status}: ${res.text.slice(0, 220)}`;
  const rows = runSqlite(
    `SELECT doc_type, project_id, user_id, current_status, title FROM doc_register
      WHERE project_id = ${sqlLit(state.projectId)} AND doc_type = 'QUOTE_RESPONSE'`,
  );
  if (rows.length !== 1) return `${rows.length} QUOTE_RESPONSE row(s) for the project, expected 1`;
  const row = rows[0];
  if (row.project_id !== state.projectId) return `project_id ${String(row.project_id)}`;
  if (row.user_id !== BUYER_ID) return `user_id ${String(row.user_id)}`;
  if (row.current_status !== "S3") return `current_status ${String(row.current_status)}`;
  if (row.title !== title) return `title ${String(row.title)}`;
  return null;
}

/** RA-2872c: a q_ authorise keeps its success body free of the three legacy keys. */
async function legC(): Promise<LegVerdict> {
  const res = await authorise(Q_ID, null, BUYER_NAME, "Procurement Lead", ADDRESS, PHONE);
  if (res.status !== HTTP_OK) return `q_ authorise status ${res.status}: ${res.text.slice(0, 220)}`;
  const result = resultOf(res);
  if (typeof result.letterId !== "string" || result.letterId === "") return "q_ letterId is not a string";
  for (const key of ["acceptedResponse", "projectId", "acceptedAt"]) {
    if (Object.prototype.hasOwnProperty.call(result, key)) return `q_ result carries ${key}`;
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

/** The generated dev config with the switch on and no Resend credentials. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  const vars: Record<string, string> = { ...(config.vars ?? {}) };
  delete vars.RESEND_API_KEY;
  delete vars.RESEND_API_BASE;
  config.vars = { ...vars, LETTER_OF_INTENT_ENABLED: "true" };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

/** The on-state instance is ready only when an anonymous vendor request answers 401 (switch on). */
async function switchOn(): Promise<number> {
  const res = await call("/api/v1/quotes/ra-probe/letter/vendor", {}, undefined);
  return res.status;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
type StartResult = Started | { ok: false; error: string };

async function startInstance(): Promise<StartResult> {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (!existsSync(join(process.cwd(), ".open-next/worker.js"))) {
    return { ok: false, error: ".open-next/worker.js is absent — run npx opennextjs-cloudflare build" };
  }
  if (await portOpen(LETTER_PORT)) {
    return { ok: false, error: `port ${LETTER_PORT} is already in use; refusing to drive a foreign process` };
  }
  try {
    const config = writeTempConfig();
    const args = [
      "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
      "--port", String(LETTER_PORT), "--inspector-port", INSPECTOR_PORT,
    ];
    const buf = new OutputBuffer();
    console.log(`[§8.A EBATT-BUGFIX-2872] spawning: npx ${args.join(" ")}`);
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
    return { ok: false, error: `the switch did not read on (anonymous vendor status ${status}, expected 401):\n${tail}` };
  } catch (err) {
    return { ok: false, error: `could not start the switch-on instance: ${errorText(err)}` };
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("2872seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const requests = count(`SELECT COUNT(*) AS n FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)}`);
      if (requests !== 1) return `${requests} legacy quotes, expected 1`;
      const responses = count(`SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)}`);
      if (responses !== 1) return `${responses} responses, expected 1`;
      const quotes = count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(Q_ID)}`);
      if (quotes !== 1) return `${quotes} q_ quotes, expected 1`;
      const lines = count(`SELECT COUNT(*) AS n FROM quote_lines WHERE quote_id = ${sqlLit(Q_ID)}`);
      if (lines !== 1) return `${lines} quote lines, expected 1`;
      const projects = count(
        `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${sqlLit(LEGACY_PROJECT)}, ${sqlLit(Q_PROJECT)})`,
      );
      if (projects !== 2) return `${projects} project contexts, expected 2`;
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("2872clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-BUGFIX-2872] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: ProbeState = { projectId: null, manufacturerName: null };
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    if (seedError !== null) {
      probe.fail("2872a", seedError);
      probe.fail("2872b", seedError);
      probe.fail("2872c", seedError);
      return;
    }
    const started = await startInstance();
    if (!started.ok) {
      probe.fail("2872a", started.error);
      probe.fail("2872b", started.error);
      probe.fail("2872c", started.error);
      return;
    }
    try {
      const a = await probe.leg("2872a", () => legA(state));
      const b = await probe.leg("2872b", () => legB(state));
      const c = await probe.leg("2872c", legC);
      if (!a || !b || !c) console.error(`[EBATT-BUGFIX-2872] wrangler tail:\n${started.buf.tail()}`);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-BUGFIX-2872] cleanup failed: ${errorText(err)}`); }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("2872clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("2872clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-2872 letter filing against ${LETTER_BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-bf-2872-letter-filing(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("2872main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
