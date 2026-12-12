/**
 * EBATT-668 (MT_P1A_S4B) Sprint 5 §8.A Runtime Acceptance — the buyer's accept and the filed copy.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0088 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-accept
 *
 * Launch routes-stripped (CLAUDE.md, EBATT-650/656): a bare `npm run preview` keeps the production
 * `routes`, fixes the simulated Host to ebatt.ai and turns every Kereru leg into a 401. See
 * SPEC §8.A.
 *
 * Legs RA-668a–RA-668j print `PASS  RA-668x [kereru.example] …` or `FAIL …`; exits 1 on any FAIL.
 *
 *   a  the equipment_rack RFQ is created and submitted, and its source is stored byte-equal
 *   b  the seller creates a draft from the RFQ, confirms both lines and issues it
 *   c  a same-host non-party, the seller and a viewer-role buyer are refused on accept; nothing changes
 *   d  an issued, non-firm quote (seeded) is refused with 409 and stays issued
 *   e  the buyer accepts with no body: 200, buyer view accepted, cost/provenance masked, D1 stamped
 *   f  a second accept answers 409 and writes nothing
 *   g  the browser's filing path: multipart doc-register save and schedule attach, checked in D1
 *   h  the buyer downloads both documents; the seller sees 404 for its own project / the list and
 *      403 for the buyer's project, and never a PDF body
 *   i  the RFQ source is still byte-equal and still `equipment_rack`
 *   j  the legacy uuid accept path still parses JSON first (a raw `not json` body is a 400)
 *
 * What it does not prove: the browser render and the filing UI (Sprint 5 jsdom tests, §8.2), the
 * race guards of the accept UPDATE (Sprint 4 `quote-acceptance.test.ts` 3–5), production D1/R2.
 */
import { createHash } from "node:crypto";
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const QUOTES_PATH = "/api/v1/quotes";
const FROM_RFQ_PATH = "/api/v1/quotes/from-rfq";
const PROJECTS_PATH = "/api/v1/projects";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const NAME = SESSION_CONFIG.COOKIE_NAME;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-668-probe", "x-forwarded-for": "127.0.0.1",
};
const validUntil = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

/** The seeded project ids (also the doc_register cleanup keys). */
const PROJECT = "668e0000-0000-4000-8000-000000000005";
const SELLER_PROJECT = "668e0000-0000-4000-8000-000000000006";
const BUYER_PERSONAL_ORG = "org_u_668e0000-0000-4000-8000-000000000002";
const UNFIRM_QUOTE = "q_ra668unfirm";

interface Fixture {
  id: string;
  email: string;
  /** Whether the precedent's personal-org + owner membership is seeded for this fixture. */
  personal: boolean;
  memberships: { org: string; role: string; canSeeCost: number }[];
}

const SELLER: Fixture = {
  id: "668e0000-0000-4000-8000-000000000001",
  email: "ra668-seller@e2e.invalid",
  personal: true,
  memberships: [{ org: "org_kereru", role: "member", canSeeCost: 1 }],
};
const BUYER: Fixture = {
  id: "668e0000-0000-4000-8000-000000000002",
  email: "ra668-buyer@e2e.invalid",
  personal: true,
  memberships: [],
};
/** No personal org and no owner membership: it acts as the buyer org with role `viewer`. */
const BUYER_VIEWER: Fixture = {
  id: "668e0000-0000-4000-8000-000000000003",
  email: "ra668-buyer-viewer@e2e.invalid",
  personal: false,
  memberships: [{ org: BUYER_PERSONAL_ORG, role: "viewer", canSeeCost: 0 }],
};
const SAME_SITE: Fixture = {
  id: "668e0000-0000-4000-8000-000000000004",
  email: "ra668-same-site@e2e.invalid",
  personal: true,
  memberships: [],
};
const ALL = [SELLER, BUYER, BUYER_VIEWER, SAME_SITE];

/** The literal version-1 equipment_rack source for RA-668a/RA-668i (the 666 probe's shape). */
const SOURCE_JSON = JSON.stringify({
  version: 1,
  projectId: PROJECT,
  sceneRackId: "ra668-rack",
  profileId: "ra668-profile",
  lines: [
    {
      lineNo: 1, componentId: "ra668-cmp-r", componentType: "rectifier_module",
      modelNumber: "RA668-R", label: "Rectifier module", quantity: 1,
      envelope: { ruHeight: 1, widthMm: 483, depthMm: 300, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
    {
      lineNo: 2, componentId: "ra668-cmp-s", componentType: "subrack",
      modelNumber: "RA668-S", label: "Subrack", quantity: 1,
      envelope: { ruHeight: 2, widthMm: 483, depthMm: null, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
  ],
});

/** Minimal PDF bytes (same shape as the doc-register RA probe) + a self-computed digest. */
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const SHA256 = createHash("sha256").update(PDF).digest("hex");

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value.replace(/'/g, "''")}'`;
}
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const cookieFor = (f: Fixture): string => `${NAME}=${f.id}e2e668cookie`;
const legName = (id: string): string => `${id} [${KERERU_HOST}]`;

function seed(): void {
  cleanup();
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '668', 'active', 'kereru', 'user', ${lit(`${f.id.replace(/-/g, "")}668token`)},
    datetime('now', '+1 hour'))`).join(",\n");
  const orgs = ALL.filter((f) => f.personal).map((f) => `INSERT INTO organisations
  (id, slug, kind, name, personal_user_id)
  VALUES (${lit(personalOrgId(f))}, ${lit(`u-${f.id}`)}, 'personal', 'Personal workspace', ${lit(f.id)});`)
    .join("\n");
  const memberships = ALL.flatMap((f) => {
    const rows = f.personal
      ? [`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(personalOrgId(f))}, 'owner', 'all', 1, 'backfill');`]
      : [];
    for (const m of f.memberships) {
      rows.push(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(m.org)}, ${lit(m.role)}, 'own', ${m.canSeeCost}, 'operator');`);
    }
    return rows;
  }).join("\n");
  const sessions = ALL.map((f) => `(${lit(`${f.id}e2e668cookie`)}, ${lit(f.id)}, 'kereru',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};
-- The seller is an org_kereru member acting as org_kereru, so their own project must carry that
-- org explicitly: the 0091 insert trigger would otherwise assign the seller's personal org and the
-- org read gate would deny RA-668h's seller-own-project lookup with 403 instead of the pinned 404
-- (EBATT-673 spec §7 R3). The buyer's row keeps NULL so the trigger assigns their personal org.
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
VALUES
  (${lit(PROJECT)}, 'kereru', ${lit(BUYER.id)}, 'RA-668 Buyer Project', 'battery', NULL, 'RA-668', datetime('now'), datetime('now'), NULL),
  (${lit(SELLER_PROJECT)}, 'kereru', ${lit(SELLER.id)}, 'RA-668 Seller Project', 'battery', NULL, 'RA-668S', datetime('now'), datetime('now'), 'org_kereru');`);
}

/**
 * Deletes every row this probe seeds, child-first. `doc_register` by project removes any
 * `QUOTE_RFQ` row the submit route's server-side pdf post-hook may have filed (S5-R5).
 */
function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const rfqs = `SELECT id FROM quote_requests WHERE user_id IN (${ids})`;
  const projects = `${lit(PROJECT)}, ${lit(SELLER_PROJECT)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (${rfqs});
DELETE FROM revision_events WHERE project_id IN (${projects});
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${projects}));
DELETE FROM doc_register WHERE project_id IN (${projects});
DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE rfq_id IN (${rfqs}))
  OR quote_id = ${lit(UNFIRM_QUOTE)};
DELETE FROM quotes WHERE rfq_id IN (${rfqs}) OR id = ${lit(UNFIRM_QUOTE)};
DELETE FROM rfq_invitations WHERE rfq_id IN (${rfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${rfqs});
DELETE FROM quote_requests WHERE user_id IN (${ids});
DELETE FROM project_contexts WHERE id IN (${projects});
DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM organisations WHERE personal_user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

/** Seeds the issued, non-firm quote RA-668d refuses (it needs the RFQ id from RA-668a). */
function seedUnfirm(rfqId: string): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, issued_at, created_by)
VALUES
  (${lit(UNFIRM_QUOTE)}, 'org_kereru', ${lit(BUYER_PERSONAL_ORG)}, ${lit(rfqId)}, ${lit(PROJECT)},
   1, 'issued', 'indicative', date('now', '+30 day'), 'AUD', 'AU', 'GST', 1000, 1,
   100000, 10000, 110000, datetime('now'), ${lit(SELLER.id)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, tax_rate_bp, confirmation, snapshot_json)
VALUES
  ('ql_ra668unfirm1', ${lit(UNFIRM_QUOTE)}, 1, 'product', 'RA668 indicative line',
   'org_kereru', 1, 100000, 100000, 1000, 'indicative', '{}');`);
}

async function preflight(): Promise<void> {
  const tenants = runSqlite("SELECT t.id, t.owner_org_id FROM tenants t WHERE t.id IN ('ebatt', 'kereru') ORDER BY t.id");
  const byId = new Map(tenants.map((t) => [String(t.id), t.owner_org_id as string | null]));
  if (byId.get("kereru") !== "org_kereru" || byId.get("ebatt") !== "org_ebatt") {
    throw new Error("local D1 has no migrated kereru/ebatt tenant — apply scripts/fixtures/test-tenant.sql after migrations " +
      "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)");
  }
  for (const table of [
    "quotes", "quote_lines", "rfq_invitations", "markets", "quote_requests",
    "rfq_schedule_documents", "doc_register",
  ]) {
    if (runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${lit(table)}`).length !== 1) {
      throw new Error(`local D1 has no ${table} table — apply migrations through 0088 ` +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) first");
    }
  }
  for (const column of ["org_id", "site_id"]) {
    if (runSqlite(`SELECT name FROM pragma_table_info('quote_requests') WHERE name = ${lit(column)}`).length !== 1) {
      throw new Error(`quote_requests has no ${column} column — apply migration 0087 ` +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) first");
    }
  }
  const markets = runSqlite(`SELECT market_id, currency, tax_name, tax_rate_bp FROM markets
    WHERE market_id IN ('AU', 'NZ') ORDER BY market_id`);
  const au = markets.find((m) => m.market_id === "AU");
  const nz = markets.find((m) => m.market_id === "NZ");
  if (au?.currency !== "AUD" || au?.tax_name !== "GST" || Number(au?.tax_rate_bp) !== 1000 ||
      nz?.currency !== "NZD" || nz?.tax_name !== "GST" || Number(nz?.tax_rate_bp) !== 1500) {
    throw new Error(`markets has no AU/NZ GST seed rows — apply migration 0088 (found ${JSON.stringify(markets)})`);
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-668 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`);
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string; }
interface CallOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  /** A literal body, sent with `contentType` instead of a JSON-serialised `body` (RA-668j). */
  rawBody?: string;
  contentType?: string;
}

/** The one node:http sender: an explicit `Host` is the only way to address a tenant on the preview. */
function send(
  path: string,
  host: string,
  method: string,
  headers: Record<string, string>,
  payload?: Buffer | string,
): Promise<HostResponse> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let json: Record<string, unknown> | null = null;
        try { json = JSON.parse(raw) as Record<string, unknown>; } catch { json = null; }
        resolve({ status: res.statusCode ?? 0, json, raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-668 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.rawBody !== undefined
    ? opts.rawBody
    : opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  headers.host = host;
  headers.connection = "close";
  const method = opts.method ?? "GET";
  return send(path, host, method, headers, payload);
}

/**
 * Multipart over node:http. `fetch`/`probeFetch` cannot set `Host` (a forbidden header), so the
 * body is serialised from a `Request`, then sent through the same explicit-Host path as `call`.
 */
async function callMultipart(
  path: string,
  host: string,
  cookie: string,
  form: FormData,
): Promise<HostResponse> {
  const serialized = new Request("http://probe.invalid", { method: "POST", body: form });
  const payload = Buffer.from(await serialized.arrayBuffer());
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    "accept-encoding": "identity",
    "content-type": serialized.headers.get("content-type") ?? "multipart/form-data",
    cookie,
    host,
    connection: "close",
  };
  return send(path, host, "POST", headers, payload);
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const resultOf = (r: HostResponse): Record<string, unknown> | null => {
  const result = r.json?.result;
  return r.json?.success === true && objectOf(result) !== null ? (result as Record<string, unknown>) : null;
};
const errorType = (r: HostResponse): string => String(objectOf(r.json?.error)?.type ?? "");
const quoteOf = (r: HostResponse): Record<string, unknown> | null => objectOf(resultOf(r)?.quote);

function quoteRow(quoteId: string): Record<string, unknown> {
  return runSqlite(`SELECT status, updated_at FROM quotes WHERE id = ${lit(quoteId)}`)[0] ?? {};
}
function sourceRow(rfqId: string): Record<string, unknown> {
  return runSqlite(`SELECT source_type, source_data_json FROM quote_requests WHERE id = ${lit(rfqId)}`)[0] ?? {};
}

function saveForm(projectId: string, quoteId: string): FormData {
  const form = new FormData();
  form.append("pdfBlob", new Blob([PDF], { type: "application/pdf" }), "accepted-quote.pdf");
  form.append("projectId", projectId);
  form.append("docType", "QUOTE_RESPONSE");
  form.append("status", "S3");
  form.append("sha256", SHA256);
  form.append("title", `Accepted quote — ${quoteId}`);
  return form;
}

function scheduleForm(): FormData {
  const form = new FormData();
  form.append("file", new Blob([PDF], { type: "application/pdf" }), "technical-schedule.pdf");
  return form;
}

/** RA-668a: create the equipment_rack RFQ through the real route, then submit it. */
async function legA(): Promise<string> {
  const created = await call(QUOTES_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
    body: {
      title: "RA-668 equipment rack RFQ", sourceType: "equipment_rack",
      sourceDataJson: SOURCE_JSON, quantity: 1, deliveryCountry: "Australia", projectId: PROJECT,
    },
  });
  const rfqId = String(resultOf(created)?.id ?? "");
  const submitted = rfqId === ""
    ? null
    : await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}/submit`, KERERU_HOST, {
        method: "POST", cookie: cookieFor(BUYER),
      });
  const row = sourceRow(rfqId);
  const sourceBytes = String(row.source_data_json ?? "");
  const ok = created.status === HTTP_CREATED && rfqId !== "" &&
    submitted?.status === HTTP_OK && row.source_type === "equipment_rack" &&
    sourceBytes === SOURCE_JSON;
  check(legName("RA-668a"), ok, `create=${created.status}, submit=${String(submitted?.status)}, ` +
    `rfq=${rfqId}, type=${String(row.source_type)}, source-bytes-equal=${sourceBytes === SOURCE_JSON}`);
  return rfqId;
}

/** RA-668b: the seller creates a draft from the RFQ, confirms both lines and issues it. */
async function legB(rfqId: string): Promise<string> {
  const created = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: {
      rfqId, marketId: "AU", validUntil,
      lines: [
        { kind: "product", description: "RA668-R", model: "RA668-R", quantity: 2, unitPriceMinor: 100000 },
        { kind: "service", description: "RA668-S", quantity: 1, unitPriceMinor: 50000 },
      ],
    },
  });
  const quoteId = String(resultOf(created)?.quoteId ?? "");
  const path = quoteId === "" ? "" : `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`;
  const confirmOne = path === ""
    ? null
    : await call(`${path}/lines/1/confirm`, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  const confirmTwo = path === ""
    ? null
    : await call(`${path}/lines/2/confirm`, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  const issue = path === ""
    ? null
    : await call(`${path}/issue`, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  const issued = issue === null ? null : quoteOf(issue);
  const ok = created.status === HTTP_CREATED && quoteId.startsWith("q_") &&
    confirmOne?.status === HTTP_OK && confirmTwo?.status === HTTP_OK &&
    issue?.status === HTTP_OK && issued?.status === "issued";
  check(legName("RA-668b"), ok, `create=${created.status}, quote=${quoteId}, ` +
    `confirm=${String(confirmOne?.status)}/${String(confirmTwo?.status)}, ` +
    `issue=${String(issue?.status)}/${String(issued?.status)}`);
  return quoteId;
}

/** RA-668c: non-party, seller and a viewer-role buyer are refused on accept; nothing changes. */
async function legC(quoteId: string): Promise<void> {
  const path = `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/accept`;
  const sameSiteRead = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}`, KERERU_HOST, {
    cookie: cookieFor(SAME_SITE),
  });
  const sameSiteAccept = await call(path, KERERU_HOST, { method: "POST", cookie: cookieFor(SAME_SITE) });
  const sellerAccept = await call(path, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  const viewerAccept = await call(path, KERERU_HOST, { method: "POST", cookie: cookieFor(BUYER_VIEWER) });
  const row = quoteRow(quoteId);
  const ok = sameSiteRead.status === HTTP_NOT_FOUND && sameSiteAccept.status === HTTP_NOT_FOUND &&
    sellerAccept.status === HTTP_FORBIDDEN && errorType(sellerAccept) === "authorization_error" &&
    viewerAccept.status === HTTP_FORBIDDEN && errorType(viewerAccept) === "authorization_error" &&
    row.status === "issued";
  check(legName("RA-668c"), ok, `same-site read=${sameSiteRead.status}, ` +
    `same-site accept=${sameSiteAccept.status}, seller accept=${sellerAccept.status}/${errorType(sellerAccept)}, ` +
    `viewer accept=${viewerAccept.status}/${errorType(viewerAccept)}, stored=${String(row.status)}`);
}

/** RA-668d: an issued, non-firm quote is refused and stays issued. */
async function legD(): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(UNFIRM_QUOTE)}/accept`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
  });
  const row = quoteRow(UNFIRM_QUOTE);
  const ok = res.status === HTTP_CONFLICT && errorType(res) === "validation_error" && row.status === "issued";
  check(legName("RA-668d"), ok, `accept=${res.status}/${errorType(res)}, stored=${String(row.status)}`);
}

/** RA-668e: the buyer accepts with no body; the buyer view masks cost/provenance and D1 is stamped. */
async function legE(quoteId: string): Promise<Record<string, unknown>> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/accept`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
  });
  const quote = quoteOf(res);
  const acceptedAt = typeof resultOf(res)?.acceptedAt === "string" ? String(resultOf(res)?.acceptedAt) : "";
  const lines = arrayOf(quote?.lines).map(objectOf);
  const row = quoteRow(quoteId);
  const masked = lines.length > 0 &&
    lines.every((line) => line?.costMinor === null && line?.sourcedFromLineId === null);
  const ok = res.status === HTTP_OK && quote?.status === "accepted" && masked &&
    acceptedAt.length > 0 && row.status === "accepted" && row.updated_at === acceptedAt;
  check(legName("RA-668e"), ok, `accept=${res.status}, status=${String(quote?.status)}, ` +
    `lines=${lines.length}, masked=${masked}, acceptedAt=${acceptedAt}, ` +
    `stored=${String(row.status)}/${String(row.updated_at)}`);
  return row;
}

/** RA-668f: a second accept answers 409 and writes nothing. */
async function legF(quoteId: string, before: Record<string, unknown>): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/accept`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
  });
  const row = quoteRow(quoteId);
  const ok = res.status === HTTP_CONFLICT && errorType(res) === "validation_error" &&
    row.status === "accepted" && row.updated_at === before.updated_at;
  check(legName("RA-668f"), ok, `second accept=${res.status}/${errorType(res)}, ` +
    `stored=${String(row.status)}/${String(row.updated_at)}, unchanged=${row.updated_at === before.updated_at}`);
}

/** RA-668g: the browser's filing path — multipart doc-register save and schedule attach. */
async function legG(rfqId: string, quoteId: string): Promise<{ docRegisterId: string; scheduleDocId: string }> {
  const saved = await callMultipart("/api/v1/doc-register/save", KERERU_HOST, cookieFor(BUYER),
    saveForm(PROJECT, quoteId));
  const docRegisterId = String(resultOf(saved)?.docRegisterId ?? "");
  const scheduled = await callMultipart(
    `${QUOTES_PATH}/${encodeURIComponent(rfqId)}/schedules`, KERERU_HOST, cookieFor(BUYER), scheduleForm(),
  );
  const scheduleDocId = String(resultOf(scheduled)?.docId ?? "");
  const docs = docRegisterId === "" || scheduleDocId === ""
    ? []
    : runSqlite(`SELECT id, user_id, tenant_id, project_id, doc_type FROM doc_register
        WHERE id IN (${lit(docRegisterId)}, ${lit(scheduleDocId)})`);
  const byId = new Map(docs.map((doc) => [String(doc.id), doc]));
  const quoteDoc = byId.get(docRegisterId);
  const scheduleDoc = byId.get(scheduleDocId);
  const links = scheduleDocId === ""
    ? []
    : runSqlite(`SELECT created_by, direction, manufacturer_id, doc_id FROM rfq_schedule_documents
        WHERE quote_request_id = ${lit(rfqId)}`);
  const link = links[0] ?? {};
  const sameShape = (doc: Record<string, unknown> | undefined, docType: string): boolean =>
    doc !== undefined && doc.user_id === BUYER.id && doc.tenant_id === "kereru" &&
    doc.project_id === PROJECT && doc.doc_type === docType;
  const ok = saved.status === HTTP_CREATED && docRegisterId !== "" &&
    scheduled.status === HTTP_CREATED && scheduleDocId !== "" &&
    sameShape(quoteDoc, "QUOTE_RESPONSE") && sameShape(scheduleDoc, "TECH_SCHEDULE") &&
    links.length === 1 && link.created_by === BUYER.id && link.direction === "blank" &&
    link.manufacturer_id === null && link.doc_id === scheduleDocId;
  check(legName("RA-668g"), ok, `save=${saved.status}/${docRegisterId}, ` +
    `schedule=${scheduled.status}/${scheduleDocId}, ` +
    `types=${String(quoteDoc?.doc_type)}/${String(scheduleDoc?.doc_type)}, ` +
    `link=${String(link.created_by)}/${String(link.direction)}/${String(link.manufacturer_id)}/` +
    `${String(link.doc_id)}`);
  return { docRegisterId, scheduleDocId };
}

/** RA-668h: ownership gates on download and on the schedule list; no seller body is a PDF. */
async function legH(rfqId: string, docRegisterId: string, scheduleDocId: string): Promise<void> {
  const download = (docId: string, projectId: string, cookie: string): Promise<HostResponse> =>
    call(`/api/v1/doc-register/${encodeURIComponent(docId)}/download?projectId=${projectId}`,
      KERERU_HOST, { cookie });
  const quoteDownload = await download(docRegisterId, PROJECT, cookieFor(BUYER));
  const scheduleDownload = await download(scheduleDocId, PROJECT, cookieFor(BUYER));
  const sellerOwnProject = await download(docRegisterId, SELLER_PROJECT, cookieFor(SELLER));
  const sellerBuyerProject = await download(docRegisterId, PROJECT, cookieFor(SELLER));
  const sellerSchedules = await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}/schedules`,
    KERERU_HOST, { cookie: cookieFor(SELLER) });
  const isPdf = (r: HostResponse): boolean => r.raw.startsWith("%PDF-");
  const ok = quoteDownload.status === HTTP_OK && isPdf(quoteDownload) &&
    scheduleDownload.status === HTTP_OK && isPdf(scheduleDownload) &&
    sellerOwnProject.status === HTTP_NOT_FOUND &&
    sellerBuyerProject.status === HTTP_FORBIDDEN &&
    sellerSchedules.status === HTTP_NOT_FOUND &&
    !isPdf(sellerOwnProject) && !isPdf(sellerBuyerProject);
  check(legName("RA-668h"), ok, `buyer quote doc=${quoteDownload.status}/${isPdf(quoteDownload)}, ` +
    `buyer schedule doc=${scheduleDownload.status}/${isPdf(scheduleDownload)}, ` +
    `seller own project=${sellerOwnProject.status}, seller buyer project=${sellerBuyerProject.status}, ` +
    `seller list=${sellerSchedules.status}`);
}

/** RA-668i: the RFQ source survives confirm, issue and accept byte-equal and typed. */
function legI(rfqId: string): void {
  const row = sourceRow(rfqId);
  const bytes = String(row.source_data_json ?? "");
  check(legName("RA-668i"), row.source_type === "equipment_rack" && bytes === SOURCE_JSON,
    `type=${String(row.source_type)}, unchanged=${bytes === SOURCE_JSON}, bytes=${bytes.length}`);
}

/** RA-668j: the legacy uuid accept path still parses JSON first. */
async function legJ(rfqId: string): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}/accept`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER), rawBody: "not json", contentType: "application/json",
  });
  const ok = res.status === HTTP_BAD_REQUEST && errorType(res) === "validation_error";
  check(legName("RA-668j"), ok, `legacy accept=${res.status}/${errorType(res)}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-668 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  let rfqId = "";
  try {
    rfqId = await legA();
    if (rfqId === "") throw new Error("RA-668a produced no RFQ id; later legs cannot run");
    seedUnfirm(rfqId);
    const quoteId = await legB(rfqId);
    if (quoteId === "") throw new Error("RA-668b produced no quote id; later legs cannot run");
    await legC(quoteId);
    await legD();
    const acceptedRow = await legE(quoteId);
    await legF(quoteId, acceptedRow);
    const { docRegisterId, scheduleDocId } = await legG(rfqId, quoteId);
    await legH(rfqId, docRegisterId, scheduleDocId);
    legI(rfqId);
    await legJ(rfqId);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-668: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-668: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-668 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
