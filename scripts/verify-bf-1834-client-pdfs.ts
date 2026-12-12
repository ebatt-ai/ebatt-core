/**
 * EBATT-672 §8.A Runtime Acceptance — the client-side PDF filing path (#1834).
 *
 * Browser-free; runs against a real opennext/workerd preview whose local D1 is migrated:
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- bf-1834-client-pdfs
 *
 * A bare `npm run preview` keeps the production `routes`, so the simulated Host is `ebatt.ai`
 * and the seeded sessions live in tenant `ebatt`. Read the `Ready on` port from the preview and
 * pass it as BASE_URL (do not assume :8788).
 *
 * Legs (each prints `PASS  RA-672x [ebatt.ai] …`, exit 1 on any FAIL):
 *   RA-672a  BUYER creates an RFQ with projectId PROJECT and submits it → 200; D1 holds 0
 *            QUOTE_RFQ rows for PROJECT (the server files nothing).
 *   RA-672b  BUYER reads the RFQ back → 200 with result.quote.projectId === PROJECT and a numeric
 *            sentAt (the read-back the browser filer uses).
 *   RA-672c  BUYER multipart doc-register save (QUOTE_RFQ, S3, sha256 of the fixture) → 201; the
 *            D1 row is QUOTE_RFQ / PROJECT / owned by BUYER.
 *   RA-672d  BUYER downloads it → 200 and the body begins `%PDF-`.
 *   RA-672e  OTHER downloads the same doc with projectId=OTHER_PROJECT → 404 and no PDF body.
 *   RA-672f  A seeded manufacturer + submitted quote_responses row; BUYER accepts → 200 carrying
 *            acceptedResponse.status "accepted", rejectedCount, poNumber, quoteStatus
 *            "completed", projectId PROJECT and a numeric acceptedAt; D1 holds 0 QUOTE_RESPONSE
 *            rows for PROJECT.
 *   RA-672g  OTHER's upgrade on PROJECT → 403; BUYER files an S0 FLOOR draft, a credits row with
 *            ≥3 credits is seeded, BUYER's upgrade with the draft + the upgrade fixture persists
 *            the browser bytes. The persistence is proven from D1: an S3 doc_versions row whose
 *            sha256 equals the upgrade fixture's, a package_purchases row, and the 3-credit
 *            deduct. The route mints the ZIP download token AFTER that atomic write; on a
 *            preview without SECRET_DOWNLOAD_KEY (the CI §8.A preview — see EBATT-537 leg 1120)
 *            the mint fails and the route answers 201 with zipDownloadUrl and zipDownloadToken
 *            null (#1870, EBATT-690), creditsDeducted 3 and items[0].sha256 === the upgrade
 *            fixture's.
 *   RA-672h  Compose-input GET: no cookie → 401; OTHER on PROJECT → 404; BUYER on PROJECT (no
 *            drawing set) → 404 "No persisted drawing input".
 *
 * What it does not prove: the browser render of the three PDFs (jsdom tests + the Tester's manual
 * check), the composed-sheet render itself (needs a persisted drawing set; this probe reaches the
 * 404 path only), production D1/R2.
 *
 * Seeds two users, two sessions and two projects in local D1 through
 * scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert; removed in `finally`). R2
 * objects written by the saves are left in place, keyed by the probe's projects, overwritten on the
 * next run. Limiter budget: BUYER makes 1 RFQ create + 1 submit (20/min), 2 doc-register saves
 * (20/min), 1 accept (10/min) and 1 upgrade; OTHER makes 1 download (RA-672e), 1 upgrade and 1
 * compose-input GET.
 */
import { createHash } from "node:crypto";
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const QUOTES_PATH = "/api/v1/quotes";
const DOCS_PATH = "/api/v1/doc-register";
const UPGRADE_PATH = "/api/v1/packages/upgrade";
const COMPOSE_SUFFIX = "/drawings/compose-input";
const composePath = (projectId: string): string =>
  `/api/v1/projects/${encodeURIComponent(projectId)}${COMPOSE_SUFFIX}`;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const NAME = SESSION_CONFIG.COOKIE_NAME;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-672-probe",
  "x-forwarded-for": "127.0.0.1",
};

interface Fixture {
  id: string;
  email: string;
  sessionId: string;
}

const BUYER: Fixture = {
  id: "672e0000-0000-4000-8000-000000000001",
  email: "ra672-buyer@e2e.invalid",
  sessionId: "672e0000-0000-4000-8000-000000000001e2e672buyercookie",
};
const OTHER: Fixture = {
  id: "672e0000-0000-4000-8000-000000000002",
  email: "ra672-other@e2e.invalid",
  sessionId: "672e0000-0000-4000-8000-000000000002e2e672othercookie",
};
const USERS = [BUYER, OTHER];

/** The seeded projects. UUIDs because `createQuoteRequestSchema.projectId` is `.uuid()`. */
const PROJECT = "672e0000-0000-4000-8000-000000000003";
const OTHER_PROJECT = "672e0000-0000-4000-8000-000000000004";
const RESPONSE_ID = "672e0000-0000-4000-8000-000000000005";
const OTHER_ITEM_ID = "672e0000-0000-4000-8000-000000000006";
const MANUFACTURER_ID = 672001;
/** SQL_SAFE token (no spaces): seeded through `lit()` below. */
const MANUFACTURER_NAME = "RA-672-Probe-Manufacturer";

/** RA-672c/d/e fixture: the bytes the browser filer uploads. */
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const PDF_SHA = createHash("sha256").update(PDF).digest("hex");
/** RA-672g fixture: distinct bytes so the upgrade save is not an idempotency hit on the S0 draft. */
const UPGRADE_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n% EBATT-672 upgrade bytes\n",
);
const UPGRADE_SHA = createHash("sha256").update(UPGRADE_PDF).digest("hex");

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value.replace(/'/g, "''")}'`;
}
const cookieFor = (f: Fixture): string => `${NAME}=${f.sessionId}`;
const legName = (id: string): string => `${id} [${EBATT_HOST}]`;

function cleanup(): void {
  const ids = USERS.map((f) => lit(f.id)).join(", ");
  const projects = `${lit(PROJECT)}, ${lit(OTHER_PROJECT)}`;
  const rfqs = `SELECT id FROM quote_requests WHERE user_id IN (${ids})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${projects});
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${projects}));
DELETE FROM doc_register WHERE project_id IN (${projects});
DELETE FROM package_purchases WHERE user_id IN (${ids});
DELETE FROM credits WHERE user_id IN (${ids});
DELETE FROM quote_responses WHERE quote_request_id IN (${rfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${rfqs});
DELETE FROM rfq_invitations WHERE rfq_id IN (${rfqs});
DELETE FROM quote_requests WHERE user_id IN (${ids});
DELETE FROM manufacturers WHERE id = ${MANUFACTURER_ID};
DELETE FROM project_contexts WHERE id IN (${projects});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

function seed(): void {
  cleanup();
  const users = USERS.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '672', 'active', 'ebatt', 'user')`).join(",\n");
  const sessions = USERS.map((f) => `(${lit(f.sessionId)}, ${lit(f.id)}, 'ebatt',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES ${users};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
VALUES
  (${lit(PROJECT)}, 'ebatt', ${lit(BUYER.id)}, 'RA-672 Buyer Project', 'battery', NULL, 'RA-672', datetime('now'), datetime('now')),
  (${lit(OTHER_PROJECT)}, 'ebatt', ${lit(OTHER.id)}, 'RA-672 Other Project', 'battery', NULL, 'RA-672O', datetime('now'), datetime('now'));
INSERT INTO manufacturers (id, name, country) VALUES (${MANUFACTURER_ID}, ${lit(MANUFACTURER_NAME)}, 'AU');`);
}

/** Seeds the submitted response RA-672f accepts, then flips the RFQ to responses_received. */
function seedResponse(rfqId: string): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
   unit_price_currency, quantity_offered, lead_time_days, status)
VALUES
  (${lit(RESPONSE_ID)}, ${lit(rfqId)}, ${MANUFACTURER_ID}, '{}', 'RA672-MODEL',
   'VRLA', 100, 48, 1000, 'AUD', 1, 30, 'submitted');
UPDATE quote_requests SET status = 'responses_received', response_count = 1
  WHERE id = ${lit(rfqId)};`);
}

function seedCredits(userId: string): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM credits WHERE user_id = ${lit(userId)};
INSERT INTO credits
  (user_id, credit_type, credits_granted, credits_used, credits_remaining,
   granted_date, expiry_date, expires, tenant_id)
VALUES
  (${lit(userId)}, 'purchased', 10, 0, 10, datetime('now'), NULL, 0, 'ebatt');`);
}

async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(EBATT_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${EBATT_HOST} — apply migrations first ` +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  for (const table of [
    "users", "user_sessions", "project_contexts", "manufacturers", "quote_responses",
    "quote_requests", "credits", "doc_register", "doc_versions", "package_purchases",
  ]) {
    if (runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${lit(table)}`).length !== 1) {
      throw new Error(`local D1 has no ${table} table — apply migrations first ` +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)");
    }
  }
  const res = await probeFetch(
    `${BASE_URL}${composePath(PROJECT)}`,
    {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-672 preview reachability (hostless)" },
  );
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${composePath(PROJECT)} without credentials answered ` +
        `${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: legs report raw
  }
}

/** The one node:http sender: an explicit `Host` is the only way to address a tenant on the preview. */
function send(
  path: string,
  method: string,
  headers: Record<string, string>,
  payload?: Buffer | string,
): Promise<HostResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-672 ${method} ${path} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function call(path: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  return send(path, opts.method ?? "GET", headers, payload);
}

/**
 * Multipart over node:http. `fetch` cannot set `Host` (a forbidden header), so the body is
 * serialised from a `Request`, then sent through the same explicit-Host path as `call`.
 */
async function callMultipart(path: string, cookie: string, form: FormData): Promise<HostResponse> {
  const serialized = new Request("http://probe.invalid", { method: "POST", body: form });
  const payload = Buffer.from(await serialized.arrayBuffer());
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": serialized.headers.get("content-type") ?? "multipart/form-data",
    cookie,
  };
  return send(path, "POST", headers, payload);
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
const errorMessage = (r: HostResponse): string => String(objectOf(r.json?.error)?.message ?? "");
const quoteOf = (r: HostResponse): Record<string, unknown> | null => objectOf(resultOf(r)?.quote);

const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);

function saveForm(projectId: string, docType: string, status: string, title: string, pdf: Buffer, sha: string): FormData {
  const form = new FormData();
  form.append("pdfBlob", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), `${docType}.pdf`);
  form.append("projectId", projectId);
  form.append("docType", docType);
  form.append("status", status);
  form.append("sha256", sha);
  form.append("title", title);
  return form;
}

/** RA-672a: create the RFQ through the real route with projectId PROJECT, then submit it. */
async function legA(): Promise<string> {
  const created = await call(QUOTES_PATH, {
    method: "POST",
    cookie: cookieFor(BUYER),
    body: {
      title: "RA-672 client PDF RFQ",
      sourceType: "manual",
      quantity: 1,
      deliveryCountry: "Australia",
      projectId: PROJECT,
    },
  });
  const rfqId = String(resultOf(created)?.id ?? "");
  const submitted =
    rfqId === ""
      ? null
      : await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}/submit`, {
          method: "POST",
          cookie: cookieFor(BUYER),
        });
  const rows = count(
    `SELECT COUNT(*) AS n FROM doc_register
      WHERE project_id = ${lit(PROJECT)} AND doc_type = 'QUOTE_RFQ'`,
  );
  const ok = created.status === HTTP_CREATED && rfqId !== "" && submitted?.status === HTTP_OK && rows === 0;
  check(
    legName("RA-672a"),
    ok,
    `create=${created.status}, submit=${String(submitted?.status)}, rfq=${rfqId}, quote_rfq rows=${rows}`,
  );
  return rfqId;
}

/** RA-672b: the browser's read-back carries the project and a numeric sentAt. */
async function legB(rfqId: string): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}`, { cookie: cookieFor(BUYER) });
  const quote = quoteOf(res);
  const sentAt = quote?.sentAt;
  const ok =
    res.status === HTTP_OK &&
    quote?.projectId === PROJECT &&
    typeof sentAt === "number" &&
    Number.isFinite(sentAt);
  check(
    legName("RA-672b"),
    ok,
    `read=${res.status}, projectId=${String(quote?.projectId)}, sentAt=${String(sentAt)} (${typeof sentAt})`,
  );
}

/** RA-672c: the browser's multipart save files QUOTE_RFQ under PROJECT, owned by BUYER. */
async function legC(rfqId: string): Promise<string> {
  const saved = await callMultipart(
    `${DOCS_PATH}/save`,
    cookieFor(BUYER),
    saveForm(PROJECT, "QUOTE_RFQ", "S3", `RFQ — ${rfqId}`, PDF, PDF_SHA),
  );
  const docRegisterId = String(resultOf(saved)?.docRegisterId ?? "");
  const row =
    docRegisterId === ""
      ? {}
      : (runSqlite(
          `SELECT doc_type, project_id, user_id, current_status FROM doc_register WHERE id = ${lit(docRegisterId)}`,
        )[0] ?? {});
  const ok =
    saved.status === HTTP_CREATED &&
    docRegisterId !== "" &&
    row.doc_type === "QUOTE_RFQ" &&
    row.project_id === PROJECT &&
    row.user_id === BUYER.id &&
    row.current_status === "S3";
  check(
    legName("RA-672c"),
    ok,
    `save=${saved.status}/${docRegisterId}, stored=${String(row.doc_type)}/${String(row.project_id)}/` +
      `${String(row.user_id)}/${String(row.current_status)}`,
  );
  return docRegisterId;
}

/** RA-672d: the owner downloads the filed PDF. */
async function legD(docRegisterId: string): Promise<void> {
  const res = await call(
    `${DOCS_PATH}/${encodeURIComponent(docRegisterId)}/download?projectId=${PROJECT}`,
    { cookie: cookieFor(BUYER) },
  );
  check(
    legName("RA-672d"),
    res.status === HTTP_OK && res.raw.startsWith("%PDF-"),
    `download=${res.status}, pdf=${res.raw.startsWith("%PDF-")}, bytes=${Buffer.byteLength(res.raw)}`,
  );
}

/** RA-672e: a same-tenant non-owner cannot read the document through their own project id. */
async function legE(docRegisterId: string): Promise<void> {
  const res = await call(
    `${DOCS_PATH}/${encodeURIComponent(docRegisterId)}/download?projectId=${OTHER_PROJECT}`,
    { cookie: cookieFor(OTHER) },
  );
  check(
    legName("RA-672e"),
    res.status === HTTP_NOT_FOUND && !res.raw.startsWith("%PDF-"),
    `other download=${res.status}, pdf=${res.raw.startsWith("%PDF-")}`,
  );
}

/** RA-672f: the legacy accept returns the project + acceptedAt and files nothing server-side. */
async function legF(rfqId: string): Promise<void> {
  seedResponse(rfqId);
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(rfqId)}/accept`, {
    method: "POST",
    cookie: cookieFor(BUYER),
    body: { responseId: RESPONSE_ID },
  });
  const result = resultOf(res);
  const accepted = objectOf(result?.acceptedResponse);
  const acceptedAt = result?.acceptedAt;
  const expectedPo = `EB-PO-${rfqId.slice(0, 8).toUpperCase()}`;
  const rows = count(
    `SELECT COUNT(*) AS n FROM doc_register
      WHERE project_id = ${lit(PROJECT)} AND doc_type = 'QUOTE_RESPONSE'`,
  );
  const ok =
    res.status === HTTP_OK &&
    accepted?.status === "accepted" &&
    typeof result?.rejectedCount === "number" &&
    result?.poNumber === expectedPo &&
    result?.quoteStatus === "completed" &&
    result?.projectId === PROJECT &&
    typeof acceptedAt === "number" &&
    Number.isFinite(acceptedAt) &&
    rows === 0;
  check(
    legName("RA-672f"),
    ok,
    `accept=${res.status}, response=${String(accepted?.status)}, rejected=${String(result?.rejectedCount)}, ` +
      `po=${String(result?.poNumber)}, quote=${String(result?.quoteStatus)}, project=${String(result?.projectId)}, ` +
      `acceptedAt=${String(acceptedAt)} (${typeof acceptedAt}), quote_response rows=${rows}`,
  );
}

/**
 * RA-672g: the upgrade persists the browser's FLOOR bytes (and refuses a non-owner).
 *
 * The claim under test is persistence, so it is asserted from D1 post-conditions rather than
 * from the HTTP body: `atomicUpgradeAndDeduct` writes the S3 doc_versions row, the
 * package_purchases row and the 3-credit deduct BEFORE the route mints the ZIP download token.
 * On the CI §8.A preview SECRET_DOWNLOAD_KEY is unset (EBATT-537 leg 1120 depends on that), so
 * the token mint throws after the work is already durable and the route must answer 201 with a
 * null ZIP link pair (#1870). The body must also echo creditsDeducted 3 and the fixture's sha256.
 */
async function legG(): Promise<void> {
  const denied = await call(UPGRADE_PATH, {
    method: "POST",
    cookie: cookieFor(OTHER),
    body: { projectId: PROJECT, items: [{ docRegisterId: OTHER_ITEM_ID, pdfBase64: UPGRADE_PDF.toString("base64") }] },
  });

  const saved = await callMultipart(
    `${DOCS_PATH}/save`,
    cookieFor(BUYER),
    saveForm(PROJECT, "FLOOR", "S0", "Floor plan draft", PDF, PDF_SHA),
  );
  const draftId = String(resultOf(saved)?.docRegisterId ?? "");
  seedCredits(BUYER.id);

  const upgraded =
    draftId === ""
      ? null
      : await call(UPGRADE_PATH, {
          method: "POST",
          cookie: cookieFor(BUYER),
          body: {
            projectId: PROJECT,
            items: [{ docRegisterId: draftId, pdfBase64: UPGRADE_PDF.toString("base64") }],
          },
        });
  const result = upgraded === null ? null : resultOf(upgraded);
  const items = arrayOf(result?.items).map(objectOf);
  const item = items[0] ?? null;
  // Persistence is proven from D1, not from the response: the S3 version carrying the upgrade
  // fixture's bytes, the purchase row, and the guarded 3-credit deduct all commit before the
  // route mints the download token (which needs SECRET_DOWNLOAD_KEY, absent on the CI preview).
  const stored = count(
    `SELECT COUNT(*) AS n FROM doc_versions v
       JOIN doc_register r ON r.id = v.doc_id
      WHERE r.project_id = ${lit(PROJECT)} AND r.doc_type = 'FLOOR'
        AND v.sha256 = ${lit(UPGRADE_SHA)} AND v.status = 'S3'`,
  );
  const credits =
    runSqlite(
      `SELECT COALESCE(SUM(credits_used), 0) AS used,
              COALESCE(SUM(credits_remaining), 0) AS remaining
         FROM credits WHERE user_id = ${lit(BUYER.id)}`,
    )[0] ?? {};
  const used = Number(credits.used ?? -1);
  const remaining = Number(credits.remaining ?? -1);
  const purchases = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${lit(BUYER.id)} AND project_id = ${lit(PROJECT)}
        AND purchase_type = 'credits' AND credits_deducted = 3`,
  );
  const created = upgraded?.status === HTTP_CREATED;
  // #1870 / EBATT-690: the keyless preview cannot mint the token, so the route must answer 201
  // with BOTH link fields null — a 500 here means the post-commit failure leaked again.
  const nullLink = result?.zipDownloadUrl === null && result?.zipDownloadToken === null;
  const persisted = stored >= 1 && used === 3 && remaining === 7 && purchases === 1;
  const bodyOk =
    created && nullLink &&
    result?.creditsDeducted === 3 && items.length === 1 && item?.sha256 === UPGRADE_SHA;
  const ok =
    denied.status === HTTP_FORBIDDEN &&
    saved.status === HTTP_CREATED &&
    draftId !== "" &&
    persisted &&
    bodyOk;
  // N1: a preview that DOES have SECRET_DOWNLOAD_KEY mints a token; this leg needs a keyless one.
  // Name the lost precondition in the FAIL detail instead of printing a bare FAIL.
  const preconditionLost =
    created && typeof result?.zipDownloadUrl === "string" && result.zipDownloadUrl !== "";
  check(
    legName("RA-672g"),
    ok,
    `other upgrade=${denied.status}, draft=${saved.status}/${draftId}, upgrade=${String(upgraded?.status)}` +
      `${preconditionLost ? " (precondition lost: the preview minted a download token, so SECRET_DOWNLOAD_KEY is set; RA-672g needs a keyless preview (EBATT-690))" : ""}` +
      `, zip link=${String(result?.zipDownloadUrl)}/${String(result?.zipDownloadToken)}` +
      `, creditsDeducted=${String(result?.creditsDeducted)}, items=${items.length}` +
      `, sha-match=${item?.sha256 === UPGRADE_SHA}, stored S3 versions=${stored}` +
      `, credits used/remaining=${used}/${remaining}, purchases=${purchases}`,
  );
}

/** RA-672h: the compose-input GET is auth- and owner-gated, one 404 for absent input. */
async function legH(): Promise<void> {
  const path = composePath(PROJECT);
  const anonymous = await call(path);
  const other = await call(path, { cookie: cookieFor(OTHER) });
  const buyer = await call(path, { cookie: cookieFor(BUYER) });
  const ok =
    anonymous.status === HTTP_UNAUTHORIZED &&
    other.status === HTTP_NOT_FOUND &&
    other.json?.success === false &&
    buyer.status === HTTP_NOT_FOUND &&
    errorMessage(buyer) === "No persisted drawing input";
  check(
    legName("RA-672h"),
    ok,
    `anon=${anonymous.status}, other=${other.status}, buyer=${buyer.status}/${errorMessage(buyer)}`,
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-672 seeded ${USERS.length} users; BASE_URL=${BASE_URL}`);
  try {
    const rfqId = await legA();
    if (rfqId !== "") {
      await legB(rfqId);
      const docRegisterId = await legC(rfqId);
      if (docRegisterId !== "") {
        await legD(docRegisterId);
        await legE(docRegisterId);
      }
      await legF(rfqId);
      await legG();
      await legH();
    } else {
      check(legName("RA-672b"), false, "no RFQ id from RA-672a; dependent legs skipped");
    }
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-672: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-672: all legs passed");
}

main().catch((err: unknown) => {
  try {
    cleanup();
  } catch {
    /* the original error is the one to report */
  }
  console.error(`FAIL  RA-672 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
