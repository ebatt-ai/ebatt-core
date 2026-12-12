/**
 * EBATT-666 (MT_P1A_S4A) Sprint 3 §8.A Runtime Acceptance — quote issue and the buyer read.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through
 * 0088 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-issue
 *
 * Launch routes-stripped (CLAUDE.md, EBATT-650/656): a bare `npm run preview` keeps the
 * production `routes`, fixes the simulated Host to ebatt.ai and turns every Kereru leg into a
 * 401. See spec §8.A.
 *
 * Five fixtures (deterministic ids 666e0000-…-00000000000N, emails ra666-<name>@e2e.invalid,
 * sessions …e2e666cookie — distinct from the 664 probe so both legs can share one local D1):
 *   SELLER     kereru, org_kereru member (can_see_cost = 1) — creates, confirms, issues.
 *   BUYER      kereru, personal org only — creates and submits the RFQ, then reads.
 *   VIEWER     kereru, org_kereru viewer (can_see_cost = 0) — issue is refused.
 *   SAME_SITE  kereru, personal org only — same-host non-party (A3).
 *   NON_PARTY  ebatt, personal org only — cross-tenant control sent to ebatt.ai (A3).
 *
 * The RFQ is created through the real `POST /api/v1/quotes` with `sourceType "equipment_rack"`
 * and a literal version-1 `sourceDataJson` (two lines), then submitted through the real route.
 *
 * Legs RA-666a–i print `PASS  RA-666a` / `FAIL  RA-666a`; exits 1 on any FAIL.
 *
 * RA-666i asks the page for a `q_` id and for the RFQ uuid and checks which component the
 * server-rendered HTML selects. Per A11 it proves only that dispatch: the server HTML is the
 * auth probe's loading state, so neither the buyer's quote data nor the hydrated render is
 * visible here (RTL covers the rendered view; RA-666f is the real-route buyer read).
 *
 * What it does not prove: the in-UPDATE guard under a race (that is `quote-issue.test.ts`, A5),
 * client hydration, production D1.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const QUOTES_PATH = "/api/v1/quotes";
const FROM_RFQ_PATH = "/api/v1/quotes/from-rfq";
const PROJECTS_PATH = "/api/v1/projects";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-666-probe", "x-forwarded-for": "127.0.0.1",
};
const ENVELOPE_LABEL = "Indicative (envelope)";
const CONFIRMED_LABEL = "Vendor confirmed";
const NON_NULL = "__non_null__";
const validUntil = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

interface Fixture {
  id: string;
  email: string;
  homeTenant: "ebatt" | "kereru";
  sessionTenant: "ebatt" | "kereru";
  memberships: { org: string; role: string; canSeeCost: number }[];
}

const SELLER: Fixture = {
  id: "666e0000-0000-4000-8000-000000000001",
  email: "ra666-seller@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru",
  memberships: [{ org: "org_kereru", role: "member", canSeeCost: 1 }],
};
const BUYER: Fixture = {
  id: "666e0000-0000-4000-8000-000000000002",
  email: "ra666-buyer@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru", memberships: [],
};
const VIEWER: Fixture = {
  id: "666e0000-0000-4000-8000-000000000003",
  email: "ra666-viewer@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru",
  memberships: [{ org: "org_kereru", role: "viewer", canSeeCost: 0 }],
};
const SAME_SITE: Fixture = {
  id: "666e0000-0000-4000-8000-000000000004",
  email: "ra666-same-site@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru", memberships: [],
};
const NON_PARTY: Fixture = {
  id: "666e0000-0000-4000-8000-000000000005",
  email: "ra666-non-party@e2e.invalid",
  homeTenant: "ebatt", sessionTenant: "ebatt", memberships: [],
};
const ALL = [SELLER, BUYER, VIEWER, SAME_SITE, NON_PARTY];

/** The literal version-1 equipment_rack source sent through POST /api/v1/quotes (RA-666a). */
const RFQ_SOURCE = JSON.stringify({
  version: 1,
  projectId: null,
  sceneRackId: "ra666-rack",
  profileId: "ra666-profile",
  lines: [
    {
      lineNo: 1, componentId: "ra666-cmp-r", componentType: "rectifier_module",
      modelNumber: "RA666-R", label: "Rectifier module", quantity: 1,
      envelope: { ruHeight: 1, widthMm: 483, depthMm: 300, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
    {
      lineNo: 2, componentId: "ra666-cmp-s", componentType: "subrack",
      modelNumber: "RA666-S", label: "Subrack", quantity: 1,
      envelope: { ruHeight: 2, widthMm: 483, depthMm: null, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "unreviewed", provenance: "catalog",
    },
  ],
});

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value.replace(/'/g, "''")}'`;
}
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const cookieFor = (f: Fixture): string => `${NAME}=${f.id}e2e666cookie`;

function seed(): void {
  cleanup();
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '666', 'active', ${lit(f.homeTenant)}, 'user', ${lit(`${f.id.replace(/-/g, "")}666token`)},
    datetime('now', '+1 hour'))`).join(",\n");
  const orgs = ALL.map((f) => `INSERT INTO organisations
  (id, slug, kind, name, personal_user_id)
  VALUES (${lit(personalOrgId(f))}, ${lit(`u-${f.id}`)}, 'personal', 'Personal workspace', ${lit(f.id)});`)
    .join("\n");
  const memberships = ALL.flatMap((f) => {
    const rows = [`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(personalOrgId(f))}, 'owner', 'all', 1, 'backfill');`];
    for (const m of f.memberships) {
      rows.push(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${lit(f.id)}, ${lit(m.org)}, ${lit(m.role)}, 'own', ${m.canSeeCost}, 'operator');`);
    }
    return rows;
  }).join("\n");
  const sessions = ALL.map((f) => `(${lit(`${f.id}e2e666cookie`)}, ${lit(f.id)}, ${lit(f.sessionTenant)},
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};`);
}

/** Deletes every row this probe seeds, child-first (every 0088 FK is NO ACTION). */
function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  const rfqs = `SELECT id FROM quote_requests WHERE user_id IN (${ids})`;
  runSqlite(`DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE rfq_id IN (${rfqs}));
DELETE FROM quotes WHERE rfq_id IN (${rfqs});
DELETE FROM rfq_invitations WHERE rfq_id IN (${rfqs});
DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${rfqs});
DELETE FROM quote_requests WHERE user_id IN (${ids});
DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM organisations WHERE personal_user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

async function preflight(): Promise<void> {
  const tenants = runSqlite(`SELECT t.id, t.owner_org_id FROM tenants t WHERE t.id IN ('ebatt', 'kereru') ORDER BY t.id`);
  const byId = new Map(tenants.map((t) => [String(t.id), t.owner_org_id as string | null]));
  if (byId.get("kereru") !== "org_kereru" || byId.get("ebatt") !== "org_ebatt") {
    throw new Error("local D1 has no migrated kereru/ebatt tenant — apply scripts/fixtures/test-tenant.sql after migrations " +
      "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)");
  }
  for (const table of ["quotes", "quote_lines", "rfq_invitations", "markets", "quote_requests"]) {
    if (runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${lit(table)}`).length !== 1) {
      throw new Error(`local D1 has no ${table} table — apply migration 0088 ` +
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
    { timeoutMs: TIMEOUT_MS, label: "EBATT-666 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`);
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string; }
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  headers.host = host;
  headers.connection = "close";
  const method = opts.method ?? "GET";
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
      req.destroy(new Error(`EBATT-666 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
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
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const resultOf = (r: HostResponse): Record<string, unknown> | null => {
  const result = r.json?.result;
  return r.json?.success === true && objectOf(result) !== null ? (result as Record<string, unknown>) : null;
};
const errorType = (r: HostResponse): string => String(objectOf(r.json?.error)?.type ?? "");
const quoteOf = (r: HostResponse): Record<string, unknown> | null => objectOf(resultOf(r)?.quote);

/** Full-object match; `NON_NULL` asserts a non-empty string without pinning the timestamp. */
function entryMatches(
  entry: Record<string, unknown> | null,
  expected: Record<string, unknown>,
): boolean {
  if (entry === null) return false;
  const keys = Object.keys(expected);
  if (Object.keys(entry).length !== keys.length) return false;
  return keys.every((key) => {
    const want = expected[key];
    const got = entry[key];
    return want === NON_NULL ? typeof got === "string" && got.length > 0 : got === want;
  });
}

const ENVELOPE_ONE = {
  state: "envelope", label: ENVELOPE_LABEL, at: null, modelNumber: "RA666-R",
  ruHeight: 1, widthMm: 483, depthMm: 300, weightKg: null, unitPriceMinor: null, currency: null,
};
const ENVELOPE_TWO = {
  state: "envelope", label: ENVELOPE_LABEL, at: null, modelNumber: "RA666-S",
  ruHeight: 2, widthMm: 483, depthMm: null, weightKg: null, unitPriceMinor: null, currency: null,
};
const CONFIRMED_ONE = {
  state: "confirmed", label: CONFIRMED_LABEL, at: NON_NULL, modelNumber: "RA666-R",
  ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
  unitPriceMinor: 100000, currency: "AUD",
};
const CONFIRMED_TWO = {
  state: "confirmed", label: CONFIRMED_LABEL, at: NON_NULL, modelNumber: null,
  ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
  unitPriceMinor: 50000, currency: "AUD",
};

function quoteRow(quoteId: string): Record<string, unknown> {
  return runSqlite(`SELECT status, issued_at FROM quotes WHERE id = ${lit(quoteId)}`)[0] ?? {};
}

function sourceRow(rfqId: string): Record<string, unknown> {
  return runSqlite(`SELECT source_type, source_data_json FROM quote_requests WHERE id = ${lit(rfqId)}`)[0] ?? {};
}

/** RA-666a: create the equipment_rack RFQ through the real route and submit it. */
async function legA(): Promise<{ rfqId: string; sourceBytes: string }> {
  const created = await call(QUOTES_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
    body: {
      title: "RA-666 equipment rack RFQ", sourceType: "equipment_rack",
      sourceDataJson: RFQ_SOURCE, quantity: 1, deliveryCountry: "Australia",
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
  const invitations = runSqlite(`SELECT invitee_org_id, reason FROM rfq_invitations WHERE rfq_id = ${lit(rfqId || "missing")}`);
  const invitation = invitations[0] ?? {};
  const ok = created.status === HTTP_CREATED && rfqId !== "" &&
    submitted?.status === HTTP_OK &&
    row.source_type === "equipment_rack" && sourceBytes === RFQ_SOURCE &&
    invitations.length === 1 && invitation.invitee_org_id === "org_kereru" &&
    invitation.reason === "site_owner";
  check("RA-666a", ok, `create=${created.status}, submit=${String(submitted?.status)}, rfq=${rfqId}, ` +
    `type=${String(row.source_type)}, source-bytes-equal=${sourceBytes === RFQ_SOURCE}, ` +
    `invitations=${invitations.length}/${String(invitation.invitee_org_id)}/${String(invitation.reason)}`);
  return { rfqId, sourceBytes };
}

/** RA-666b: seller creates a draft, the buyer cannot read it, and an unconfirmed draft is not issued. */
async function legB(rfqId: string): Promise<string> {
  const created = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: {
      rfqId, marketId: "AU", validUntil,
      lines: [
        { kind: "product", description: "RA666-R", model: "RA666-R", quantity: 2, unitPriceMinor: 100000 },
        { kind: "service", description: "RA666-S", quantity: 1, unitPriceMinor: 50000 },
      ],
    },
  });
  const quoteId = String(resultOf(created)?.quoteId ?? "");
  const draft = quoteId === ""
    ? null
    : await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}`, KERERU_HOST, { cookie: cookieFor(BUYER) });
  const confirmOne = quoteId === ""
    ? null
    : await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/lines/1/confirm`, KERERU_HOST, {
        method: "POST", cookie: cookieFor(SELLER),
      });
  const issue = quoteId === ""
    ? null
    : await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}/issue`, KERERU_HOST, {
        method: "POST", cookie: cookieFor(SELLER),
      });
  const row = quoteRow(quoteId);
  const ok = created.status === HTTP_CREATED && quoteId.startsWith("q_") &&
    draft?.status === HTTP_NOT_FOUND && confirmOne?.status === HTTP_OK &&
    issue?.status === HTTP_CONFLICT && row.status === "draft" && row.issued_at === null;
  check("RA-666b", ok, `create=${created.status}, quote=${quoteId}, buyer draft=${String(draft?.status)}, ` +
    `confirm 1=${String(confirmOne?.status)}, issue=${String(issue?.status)}, ` +
    `stored=${String(row.status)}/${String(row.issued_at)}`);
  return quoteId;
}

/** RA-666c: viewer, same-site non-party and cross-tenant non-party are refused; nothing changes. */
async function legC(quoteId: string): Promise<void> {
  const path = `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/issue`;
  const viewer = await call(path, KERERU_HOST, { method: "POST", cookie: cookieFor(VIEWER) });
  const sameSite = await call(path, KERERU_HOST, { method: "POST", cookie: cookieFor(SAME_SITE) });
  const nonParty = await call(path, EBATT_HOST, { method: "POST", cookie: cookieFor(NON_PARTY) });
  const row = quoteRow(quoteId);
  const ok = viewer.status === HTTP_FORBIDDEN && errorType(viewer) === "authorization_error" &&
    sameSite.status === HTTP_NOT_FOUND && nonParty.status === HTTP_NOT_FOUND &&
    row.status === "draft" && row.issued_at === null;
  check("RA-666c", ok, `viewer=${viewer.status}/${errorType(viewer)}, same-site=${sameSite.status}, ` +
    `non-party=${nonParty.status}, stored=${String(row.status)}/${String(row.issued_at)}`);
}

/** RA-666d: the firm draft issues. */
async function legD(quoteId: string): Promise<void> {
  const path = `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`;
  const confirmTwo = await call(`${path}/lines/2/confirm`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
  });
  const issued = await call(`${path}/issue`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
  });
  const quote = quoteOf(issued);
  const row = quoteRow(quoteId);
  const ok = confirmTwo.status === HTTP_OK && issued.status === HTTP_OK &&
    quote?.status === "issued" && typeof quote?.issuedAt === "string" &&
    String(quote.issuedAt).length > 0 && row.status === "issued" && row.issued_at !== null;
  check("RA-666d", ok, `confirm 2=${confirmTwo.status}, issue=${issued.status}, ` +
    `quote=${String(quote?.status)}/${String(quote?.issuedAt)}, stored=${String(row.status)}/${String(row.issued_at)}`);
}

/** RA-666e: a second issue and a confirm after issue are both refused. */
async function legE(quoteId: string): Promise<void> {
  const path = `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`;
  const second = await call(`${path}/issue`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
  });
  const confirm = await call(`${path}/lines/1/confirm`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
  });
  const ok = second.status === HTTP_CONFLICT && confirm.status === HTTP_CONFLICT;
  check("RA-666e", ok, `second issue=${second.status}, confirm after issue=${confirm.status}`);
}

/** RA-666f: the buyer reads the issued quote with the A1 line history. */
async function legF(quoteId: string): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}`, KERERU_HOST, {
    cookie: cookieFor(BUYER),
  });
  const quote = quoteOf(res);
  const lines = arrayOf(quote?.lines).map(objectOf);
  const history = arrayOf(quote?.lineHistory).map(objectOf);
  const byLine = new Map(history.map((entry) => [Number(entry?.lineNo), arrayOf(entry?.entries).map(objectOf)]));
  const lineOne = byLine.get(1) ?? [];
  const lineTwo = byLine.get(2) ?? [];
  const ok = res.status === HTTP_OK && quote?.viewer === "buyer" && quote?.status === "issued" &&
    quote?.firmness === "firm" && arrayOf(quote?.firmnessReasons).length === 0 &&
    quote?.subtotalMinor === 250000 && quote?.taxMinor === 25000 && quote?.totalMinor === 275000 &&
    lines.length === 2 && lines.every((line) => line?.costMinor === null) &&
    history.length === 2 && lineOne.length === 2 && lineTwo.length === 2 &&
    entryMatches(lineOne[0] ?? null, ENVELOPE_ONE) &&
    entryMatches(lineOne[1] ?? null, CONFIRMED_ONE) &&
    entryMatches(lineTwo[0] ?? null, ENVELOPE_TWO) &&
    entryMatches(lineTwo[1] ?? null, CONFIRMED_TWO);
  check("RA-666f", ok, `buyer read=${res.status}, viewer=${String(quote?.viewer)}, ` +
    `status=${String(quote?.status)}, firmness=${String(quote?.firmness)}, ` +
    `reasons=${clip(quote?.firmnessReasons)}, totals=${String(quote?.subtotalMinor)}/` +
    `${String(quote?.taxMinor)}/${String(quote?.totalMinor)}, cost=${clip(lines.map((l) => l?.costMinor))}, ` +
    `history=${clip(history.map((h) => h?.lineNo))}, line1=${clip(lineOne.map((e) => e?.label))}, ` +
    `line2=${clip(lineTwo.map((e) => e?.label))}`);
}

/** RA-666g: existence is not disclosed to a non-party, and a buyer may not issue. */
async function legG(quoteId: string): Promise<void> {
  const path = `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`;
  const nonParty = await call(path, EBATT_HOST, { cookie: cookieFor(NON_PARTY) });
  const buyerIssue = await call(`${path}/issue`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(BUYER),
  });
  const sameSite = await call(path, KERERU_HOST, { cookie: cookieFor(SAME_SITE) });
  const ok = nonParty.status === HTTP_NOT_FOUND && buyerIssue.status === HTTP_NOT_FOUND &&
    sameSite.status === HTTP_NOT_FOUND;
  check("RA-666g", ok, `non-party read=${nonParty.status}, buyer issue=${buyerIssue.status}, ` +
    `same-site read=${sameSite.status}`);
}

/** RA-666h: a confirmation never writes the RFQ source. */
function legH(rfqId: string, recorded: string): void {
  const row = sourceRow(rfqId);
  const bytes = String(row.source_data_json ?? "");
  check("RA-666h", row.source_type === "equipment_rack" && bytes === recorded,
    `type=${String(row.source_type)}, unchanged=${bytes === recorded}, bytes=${bytes.length}`);
}

/** RA-666i: a `q_` page selects the buyer view; an RFQ uuid keeps the legacy page. */
async function legI(quoteId: string, rfqId: string): Promise<void> {
  const marker = 'data-testid="buyer-quote-view"';
  const quotePage = await call(`/quotes/${encodeURIComponent(quoteId)}`, KERERU_HOST, {
    cookie: cookieFor(BUYER),
  });
  const rfqPage = await call(`/quotes/${encodeURIComponent(rfqId)}`, KERERU_HOST, {
    cookie: cookieFor(BUYER),
  });
  const quoteHas = quotePage.raw.includes(marker);
  const rfqHas = rfqPage.raw.includes(marker);
  const ok = quotePage.status === HTTP_OK && quoteHas &&
    rfqPage.status === HTTP_OK && !rfqHas;
  check("RA-666i", ok, `quote page=${quotePage.status}/${quoteHas}, ` +
    `rfq page=${rfqPage.status}/${rfqHas}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-666 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  let rfqId = "";
  let sourceBytes = "";
  try {
    ({ rfqId, sourceBytes } = await legA());
    if (rfqId === "") throw new Error("RA-666a produced no RFQ id; later legs cannot run");
    const quoteId = await legB(rfqId);
    if (quoteId === "") throw new Error("RA-666b produced no quote id; later legs cannot run");
    await legC(quoteId);
    await legD(quoteId);
    await legE(quoteId);
    await legF(quoteId);
    await legG(quoteId);
    legH(rfqId, sourceBytes);
    await legI(quoteId, rfqId);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-666: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-666: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-666 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
