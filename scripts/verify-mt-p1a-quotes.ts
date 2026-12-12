/**
 * EBATT-664 (MT_P1A_S3R) Sprint 7 §8.A Runtime Acceptance — seller quote builder.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated
 * through 0088 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-quotes
 *
 * Launch routes-stripped (CLAUDE.md, EBATT-650/656): a bare `npm run preview` keeps the
 * production `routes`, fixes the simulated Host to ebatt.ai and turns every Kereru leg into
 * a 401. See the plan's §9 launch block.
 *
 * Five fixtures (deterministic ids 664e0000-…-00000000000N, emails ra664-<name>@e2e.invalid,
 * sessions …e2e664cookie):
 *   SELLER     kereru, org_kereru member (can_see_cost = 1) — creates, confirms, reads.
 *   BUYER      kereru, personal org only — submits RFQ through the real routes.
 *   VIEWER     kereru, org_kereru viewer (can_see_cost = 0) — previews but may not write.
 *   SAME_SITE  kereru, personal org only — same-host non-party (A10).
 *   NON_PARTY  ebatt, personal org only — cross-tenant control.
 *
 * Two RFQs: RFQ (BUYER on kereru, one site_owner invitation to org_kereru) and EB_RFQ
 * (NON_PARTY on ebatt, no invitation). A4/A6/A9/A10 override the spec's stale §8.A text:
 * create by an unauthorised seller is 404, a buyer reading a draft is 404, and
 * importerOfRecord must equal marketId (RA-664h uses "AU").
 *
 * Legs RA-664a–j print `PASS  RA-664x` / `FAIL  RA-664x`; exits 1 on any FAIL.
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
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-664-probe", "x-forwarded-for": "127.0.0.1",
};
const validUntil = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

interface Fixture {
  id: string;
  email: string;
  homeTenant: "ebatt" | "kereru";
  sessionTenant: "ebatt" | "kereru";
  memberships: { org: string; role: string; canSeeCost: number }[];
}

const SELLER: Fixture = {
  id: "664e0000-0000-4000-8000-000000000001",
  email: "ra664-seller@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru",
  memberships: [{ org: "org_kereru", role: "member", canSeeCost: 1 }],
};
const BUYER: Fixture = {
  id: "664e0000-0000-4000-8000-000000000002",
  email: "ra664-buyer@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru", memberships: [],
};
const VIEWER: Fixture = {
  id: "664e0000-0000-4000-8000-000000000003",
  email: "ra664-viewer@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru",
  memberships: [{ org: "org_kereru", role: "viewer", canSeeCost: 0 }],
};
const SAME_SITE: Fixture = {
  id: "664e0000-0000-4000-8000-000000000004",
  email: "ra664-same-site@e2e.invalid",
  homeTenant: "kereru", sessionTenant: "kereru", memberships: [],
};
const NON_PARTY: Fixture = {
  id: "664e0000-0000-4000-8000-000000000005",
  email: "ra664-non-party@e2e.invalid",
  homeTenant: "ebatt", sessionTenant: "ebatt", memberships: [],
};
const ALL = [SELLER, BUYER, VIEWER, SAME_SITE, NON_PARTY];

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value.replace(/'/g, "''")}'`;
}
const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;
const cookieFor = (f: Fixture): string => `${NAME}=${f.id}e2e664cookie`;

function seed(): void {
  cleanup();
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '664', 'active', ${lit(f.homeTenant)}, 'user', ${lit(`${f.id.replace(/-/g, "")}664token`)},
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
  const sessions = ALL.map((f) => `(${lit(`${f.id}e2e664cookie`)}, ${lit(f.id)}, ${lit(f.sessionTenant)},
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
  for (const table of ["quotes", "quote_lines", "rfq_invitations", "markets"]) {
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
    { timeoutMs: TIMEOUT_MS, label: "EBATT-664 preview reachability (hostless)" });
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
      req.destroy(new Error(`EBATT-664 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

async function createRfq(f: Fixture, host: string, label: string): Promise<string> {
  const res = await call(QUOTES_PATH, host, {
    method: "POST", cookie: cookieFor(f),
    body: { title: label, sourceType: "manual", quantity: 1, deliveryCountry: "Australia" },
  });
  const id = objectOf(res.json?.result)?.id;
  if (res.status !== HTTP_CREATED || typeof id !== "string") {
    throw new Error(`${label} create failed: status ${res.status}; body ${clip(res.raw)}`);
  }
  const submitted = await call(`${QUOTES_PATH}/${id}/submit`, host, { method: "POST", cookie: cookieFor(f) });
  if (submitted.status !== HTTP_OK) throw new Error(`${label} submit failed: status ${submitted.status}; body ${clip(submitted.raw)}`);
  return id;
}

async function legA(rfq: string): Promise<void> {
  const res = await call(`${FROM_RFQ_PATH}?rfqId=${encodeURIComponent(rfq)}`, KERERU_HOST, { cookie: cookieFor(SELLER) });
  const result = resultOf(res);
  const markets = arrayOf(result?.markets).map(objectOf);
  const au = markets.find((m) => m?.marketId === "AU");
  const nz = markets.find((m) => m?.marketId === "NZ");
  const ok = res.status === HTTP_OK && result?.sellerOrgId === "org_kereru" &&
    result?.buyerOrgId === personalOrgId(BUYER) && result?.suggestedMarketId === "AU" &&
    au?.currency === "AUD" && au?.taxName === "GST" && au?.taxRateBp === 1000 &&
    nz?.currency === "NZD" && nz?.taxName === "GST" && nz?.taxRateBp === 1500;
  check("RA-664a", ok, `SELLER preview; status ${res.status}, seller=${String(result?.sellerOrgId)}, ` +
    `buyer=${String(result?.buyerOrgId)}, market=${String(result?.suggestedMarketId)}, markets=${markets.length}`);
}

async function legB(rfq: string): Promise<string> {
  const res = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: {
      rfqId: rfq, marketId: "AU", validUntil,
      lines: [
        { kind: "product", description: "Battery", quantity: 2, unitPriceMinor: 100000, costMinor: 80000 },
        { kind: "service", description: "Install", quantity: 1, unitPriceMinor: 50000 },
      ],
    },
  });
  const result = resultOf(res);
  const quoteId = typeof result?.quoteId === "string" ? result.quoteId : "";
  const row = runSqlite(`SELECT seller_org_id, buyer_org_id, subtotal_minor, tax_minor, total_minor
    FROM quotes WHERE id = ${lit(quoteId || "missing")}`)[0] ?? {};
  const invitation = runSqlite(`SELECT status FROM rfq_invitations
    WHERE rfq_id = ${lit(rfq)} AND invitee_org_id = 'org_kereru' AND reason = 'site_owner'`)[0] ?? {};
  const ok = res.status === HTTP_CREATED && quoteId.startsWith("q_") && result?.lineCount === 2 &&
    row.seller_org_id === "org_kereru" && row.buyer_org_id === personalOrgId(BUYER) &&
    Number(row.subtotal_minor) === 250000 && Number(row.tax_minor) === 25000 &&
    Number(row.total_minor) === 275000 && invitation.status === "accepted";
  check("RA-664b", ok, `SELLER create; status ${res.status}, quote=${quoteId}, lines=${String(result?.lineCount)}, ` +
    `row=${clip(row)}, invitation=${String(invitation.status)}`);
  return quoteId;
}

async function legC(quoteId: string): Promise<void> {
  let last: HostResponse | null = null;
  for (const lineNo of [1, 2]) {
    last = await call(`${QUOTES_PATH}/${quoteId}/lines/${lineNo}/confirm`, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  }
  const quote = last === null ? null : quoteOf(last);
  const lines = arrayOf(quote?.lines).map(objectOf);
  const ok = last?.status === HTTP_OK && lines.length === 2 &&
    lines.every((line) => line?.confirmation === "confirmed");
  check("RA-664c", ok, `confirm lines 1 and 2; last status ${String(last?.status)}, ` +
    `confirmations=${clip(lines.map((line) => line?.confirmation))}`);
}

async function legD(quoteId: string): Promise<void> {
  const res = await call(`${QUOTES_PATH}/${quoteId}`, KERERU_HOST, { cookie: cookieFor(SELLER) });
  const quote = quoteOf(res);
  const lines = arrayOf(quote?.lines).map(objectOf);
  const ok = res.status === HTTP_OK && quote?.viewer === "seller" && quote?.firmness === "firm" &&
    arrayOf(quote?.firmnessReasons).length === 0 && quote?.currency === "AUD" && quote?.marketId === "AU" &&
    quote?.taxName === "GST" && quote?.taxRateBp === 1000 && quote?.subtotalMinor === 250000 &&
    quote?.taxMinor === 25000 && quote?.totalMinor === 275000 && lines[0]?.costMinor === 80000;
  check("RA-664d", ok, `SELLER read; status ${res.status}, viewer=${String(quote?.viewer)}, ` +
    `firmness=${String(quote?.firmness)}, reasons=${clip(quote?.firmnessReasons)}, ` +
    `totals=${String(quote?.subtotalMinor)}/${String(quote?.taxMinor)}/${String(quote?.totalMinor)}, ` +
    `cost=${String(lines[0]?.costMinor)}`);
}

async function legE(quoteId: string): Promise<void> {
  const seller = await call(`${QUOTES_PATH}/${quoteId}`, KERERU_HOST, { cookie: cookieFor(SELLER) });
  const buyer = await call(`${QUOTES_PATH}/${quoteId}`, KERERU_HOST, { cookie: cookieFor(BUYER) });
  const sameSite = await call(`${QUOTES_PATH}/${quoteId}`, KERERU_HOST, { cookie: cookieFor(SAME_SITE) });
  const ok = seller.status === HTTP_OK && quoteOf(seller)?.totalMinor === 275000 &&
    buyer.status === HTTP_NOT_FOUND && sameSite.status === HTTP_NOT_FOUND;
  check("RA-664e", ok, `A9 draft scoping; seller=${seller.status}, buyer=${buyer.status}, same-site=${sameSite.status}`);
}

async function legF(quoteId: string, ebRfq: string): Promise<void> {
  // §9 RA-664f: a cross-tenant actor reads the seller's quote on ebatt.ai; the q_ read answers 404.
  const nonParty = await call(`${QUOTES_PATH}/${encodeURIComponent(quoteId)}`, EBATT_HOST, { cookie: cookieFor(NON_PARTY) });
  const viewerConfirm = await call(`${QUOTES_PATH}/${quoteId}/lines/1/confirm`, KERERU_HOST, { method: "POST", cookie: cookieFor(VIEWER) });
  const sellerControl = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: { rfqId: ebRfq, marketId: "AU", validUntil, lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }] },
  });
  // §21.2 item 7: assert the authorisation facts, not a literal zero junction-row count.
  const invitation = runSqlite(`SELECT COUNT(*) AS n FROM rfq_invitations
    WHERE rfq_id = ${lit(ebRfq)} AND invitee_org_id = 'org_kereru'`)[0]?.n;
  const junction = runSqlite(`SELECT COUNT(*) AS n FROM quote_request_manufacturers qrm
    JOIN manufacturers m ON m.id = qrm.manufacturer_id
    WHERE qrm.quote_request_id = ${lit(ebRfq)} AND m.org_id = 'org_kereru'`)[0]?.n;
  const quotes = runSqlite(`SELECT COUNT(*) AS n FROM quotes WHERE rfq_id = ${lit(ebRfq)}`)[0]?.n;
  const ok = nonParty.status === HTTP_NOT_FOUND && nonParty.json?.success === false &&
    errorType(nonParty) === "validation_error" &&
    viewerConfirm.status === HTTP_FORBIDDEN && viewerConfirm.json?.success === false &&
    errorType(viewerConfirm) === "authorization_error" &&
    sellerControl.status === HTTP_NOT_FOUND && Number(invitation) === 0 &&
    Number(junction) === 0 && Number(quotes) === 0;
  check("RA-664f", ok, `non-party=${nonParty.status}/${errorType(nonParty)}, ` +
    `viewer confirm=${viewerConfirm.status}/${errorType(viewerConfirm)}, seller EB_RFQ=${sellerControl.status}, ` +
    `invitations=${String(invitation)}, junctions=${String(junction)}, quotes=${String(quotes)}`);
}

async function legG(rfq: string): Promise<void> {
  const unknown = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: { rfqId: rfq, marketId: "US", validUntil, lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }] },
  });
  const mismatch = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: { rfqId: rfq, marketId: "NZ", validUntil, lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }] },
  });
  const ok = unknown.status === HTTP_BAD_REQUEST && mismatch.status === HTTP_BAD_REQUEST;
  check("RA-664g", ok, `unknown market=${unknown.status}, mismatched market=${mismatch.status}`);
}

async function legH(rfq: string): Promise<void> {
  const created = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(SELLER),
    body: {
      rfqId: rfq, marketId: "AU", validUntil, importerOfRecord: "AU",
      lines: [
        { kind: "product", description: "Imported battery", quantity: 1, unitPriceMinor: 100000 },
        { kind: "service", description: "Imported installation", quantity: 1, unitPriceMinor: 50000 },
      ],
    },
  });
  const quoteId = String(resultOf(created)?.quoteId ?? "");
  let confirmed: HostResponse | null = null;
  for (const lineNo of [1, 2]) {
    confirmed = await call(`${QUOTES_PATH}/${quoteId}/lines/${lineNo}/confirm`, KERERU_HOST, { method: "POST", cookie: cookieFor(SELLER) });
  }
  const read = await call(`${QUOTES_PATH}/${quoteId}`, KERERU_HOST, { cookie: cookieFor(SELLER) });
  const quote = quoteOf(read);
  const lines = arrayOf(quote?.lines).map(objectOf);
  const ok = created.status === HTTP_CREATED && quoteId.startsWith("q_") && confirmed?.status === HTTP_OK &&
    lines.length === 2 && lines.every((line) => line?.confirmation === "confirmed") &&
    read.status === HTTP_OK && quote?.taxMinor === 0 && quote?.taxResolved === true &&
    quote?.totalMinor === quote?.subtotalMinor && quote?.firmness === "firm";
  check("RA-664h", ok, `importer AU; create=${created.status}, confirm=${String(confirmed?.status)}, read=${read.status}, ` +
    `tax=${String(quote?.taxMinor)}/${String(quote?.taxResolved)}, ` +
    `total=${String(quote?.totalMinor)}/${String(quote?.subtotalMinor)}, firmness=${String(quote?.firmness)}`);
}

async function legI(rfq: string): Promise<void> {
  const preview = await call(`${FROM_RFQ_PATH}?rfqId=${encodeURIComponent(rfq)}`, KERERU_HOST, { cookie: cookieFor(VIEWER) });
  const create = await call(FROM_RFQ_PATH, KERERU_HOST, {
    method: "POST", cookie: cookieFor(VIEWER),
    body: { rfqId: rfq, marketId: "AU", validUntil, lines: [{ kind: "product", description: "Battery", quantity: 1, unitPriceMinor: 100000 }] },
  });
  const ok = preview.status === HTTP_OK && resultOf(preview) !== null &&
    create.status === HTTP_FORBIDDEN && errorType(create) === "authorization_error";
  check("RA-664i", ok, `VIEWER preview=${preview.status}, create=${create.status}/${errorType(create)}`);
}

async function legJ(rfq: string): Promise<void> {
  const res = await call(`/seller/rfqs/${encodeURIComponent(rfq)}/quote`, KERERU_HOST, { cookie: cookieFor(SELLER) });
  const ok = res.status === HTTP_OK && res.raw.includes("Build a quote");
  check("RA-664j", ok, `seller page; status ${res.status}, heading=${res.raw.includes("Build a quote")}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-664 seeded ${ALL.length} users; BASE_URL=${BASE_URL}`);
  try {
    const rfq = await createRfq(BUYER, KERERU_HOST, "RA-664 seller RFQ");
    const ebRfq = await createRfq(NON_PARTY, EBATT_HOST, "RA-664 control RFQ");
    await legA(rfq);
    const quoteId = await legB(rfq);
    await legC(quoteId);
    await legD(quoteId);
    await legE(quoteId);
    await legF(quoteId, ebRfq);
    await legG(rfq);
    await legH(rfq);
    await legI(rfq);
    await legJ(rfq);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-664: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-664: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-664 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
