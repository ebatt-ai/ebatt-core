/**
 * EBATT-659 (MT-P1A-S2) Sprint 3 §8.A Runtime Acceptance — site-owner RFQ routing.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated
 * through 0087 (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-p1a-site-routing
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts` `runSqlite`, the
 * same file the RA job migrates), three users with the personal org and memberships migration
 * 0086 would have backfilled, and one active battery vendor:
 *   PB_CUSTOMER   ra659-pb-customer@e2e.invalid   personal org only, no org_kereru membership,
 *                                                 session on kereru. Creates and submits RFQs.
 *   PB_COLLEAGUE  ra659-pb-colleague@e2e.invalid  personal + org_kereru member, session on
 *                                                 kereru. Submits PB_CUSTOMER's draft (RA-659e).
 *   EB_USER       ra659-eb-user@e2e.invalid       personal only, session on ebatt.
 *   VENDOR        one manufacturer + active manufacturer_profiles row (accepts_rfq = 1).
 *
 * Legs (each prints `PASS  RA-659x` / `FAIL  RA-659x`; exit 1 on any FAIL):
 *   RA-659a  PB_CUSTOMER on the Kereru host: create + submit → 200, routingMode owner_only,
 *            invitationsCreated 1, manufacturersNotified 0, zero matches, site owner "Kereru Power",
 *            quote submitted.
 *   RA-659b  local D1 after a: exactly one rfq_invitations row (org_kereru / prime / site_owner /
 *            pending, sla_deadline = expires_at), zero junction rows, quote org_id/site_id/status.
 *   RA-659c  control: EB_USER on the ebatt host previews and submits → platform, the seeded vendor
 *            is in the preview and in exactly one junction row, zero invitations.
 *   RA-659d  the R3 falsifier: the seeded vendor is active and accepts RFQs, yet it has zero
 *            junction rows for the Kereru RFQ.
 *   RA-659e  PB_COLLEAGUE cannot submit PB_CUSTOMER's draft (404); no invitation or junction row
 *            is written for it.
 *   RA-659i  A1 preview: PB_CUSTOMER's Kereru draft previews with zero matches, routing.mode
 *            owner_only, siteOwnerName "Kereru Power" and a filtersSummary naming Kereru Power.
 *   RA-659f  (Sprint 4) PB_COLLEAGUE (not the creator) on the Kereru host: the inbox returns the
 *            RA-659a RFQ for org_kereru (prime / site_owner / pending) with its title.
 *   RA-659g  (Sprint 4) EB_USER on the ebatt host: the inbox is empty (no cross-org leak).
 *   RA-659h  (Sprint 4) no cookie: the inbox answers 401 in the error envelope, never 200 or 5xx.
 *   RA-659j  (Sprint 4, A3) PB_CUSTOMER on the Kereru host: the buyer's acting org is their
 *            personal org, so their own inbox is empty (same-host isolation).
 *
 * What this does not prove: production C2/C3 state (spec §9), how a Kereru member builds a quote
 * from the RFQ (MT-P1A-S3), or any notification/SLA delivery job (none exists).
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const PROJECTS_PATH = "/api/v1/projects";
const QUOTES_PATH = "/api/v1/quotes";
const INVITATIONS_PATH = "/api/v1/rfq-invitations";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;
const DETAIL_MAX_CHARS = 300;
const NAME = SESSION_CONFIG.COOKIE_NAME;
/** Every value interpolated into SQL must match this (ids, emails, tokens). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-659-probe", "x-forwarded-for": "127.0.0.1",
};
const VENDOR_NAME = "RA659-Vendor";
const CREATE_BODY = { title: "RA-659 site routing RFQ", sourceType: "manual", quantity: 1 };

interface Fixture {
  id: string;
  email: string;
  /** users.tenant_id — the home tenant admitOnSite accepts without a membership read. */
  homeTenant: "ebatt" | "kereru";
  /** The seeded session's tenant. */
  sessionTenant: "ebatt" | "kereru";
  /** Memberships besides the personal owner row. */
  memberships: { org: string; role: string }[];
}

const PB_CUSTOMER: Fixture = {
  id: "659e0000-0000-4000-8000-000000000001",
  email: "ra659-pb-customer@e2e.invalid",
  homeTenant: "kereru",
  sessionTenant: "kereru",
  memberships: [],
};
const PB_COLLEAGUE: Fixture = {
  id: "659e0000-0000-4000-8000-000000000002",
  email: "ra659-pb-colleague@e2e.invalid",
  homeTenant: "kereru",
  sessionTenant: "kereru",
  memberships: [{ org: "org_kereru", role: "member" }],
};
const EB_USER: Fixture = {
  id: "659e0000-0000-4000-8000-000000000003",
  email: "ra659-eb-user@e2e.invalid",
  homeTenant: "ebatt",
  sessionTenant: "ebatt",
  memberships: [],
};
const ALL = [PB_CUSTOMER, PB_COLLEAGUE, EB_USER];

let vendorManufacturerId: number | null = null;
/** Quote ids this run created, removed in `finally`. */
const createdQuotes: string[] = [];

/** A quoted SQL literal; throws on anything outside SQL_SAFE. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value.replace(/'/g, "''")}'`;
}

const personalOrgId = (f: Fixture): string => `org_u_${f.id}`;

function seed(): void {
  cleanup();
  const users = ALL.map((f) => `(${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
    'RA', '659', 'active', ${lit(f.homeTenant)}, 'user', ${lit(`${f.id.replace(/-/g, "")}659token`)},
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
  VALUES (${lit(f.id)}, ${lit(m.org)}, ${lit(m.role)}, 'own', 0, 'operator');`);
    }
    return rows;
  }).join("\n");
  const sessions = ALL.map((f) => `(${lit(`${f.id}e2e659cookie`)}, ${lit(f.id)}, ${lit(f.sessionTenant)},
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n");

  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};`);

  runSqlite(`INSERT INTO manufacturers (name, country) VALUES (${lit(VENDOR_NAME)}, 'NZ');`);
  const id = Number(runSqlite(`SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)}`)[0]?.id);
  if (!Number.isInteger(id)) throw new Error(`seed: could not read back the id of ${VENDOR_NAME}`);
  vendorManufacturerId = id;
  runSqlite(`INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status)
  VALUES (${id}, 1, 'active');`);
}

/** Deletes every row this probe seeds, in FK order; runs before seeding and in `finally`. */
function cleanup(): void {
  const ids = ALL.map((f) => lit(f.id)).join(", ");
  runSqlite(`DELETE FROM rfq_invitations
  WHERE rfq_id IN (SELECT id FROM quote_requests WHERE user_id IN (${ids}));
DELETE FROM quote_request_manufacturers
  WHERE quote_request_id IN (SELECT id FROM quote_requests WHERE user_id IN (${ids}));
DELETE FROM quote_requests WHERE user_id IN (${ids});
DELETE FROM manufacturer_profiles
  WHERE manufacturer_id IN (SELECT id FROM manufacturers WHERE name = ${lit(VENDOR_NAME)});
DELETE FROM manufacturers WHERE name = ${lit(VENDOR_NAME)};
DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM organisations WHERE personal_user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
  vendorManufacturerId = null;
  createdQuotes.length = 0;
}

/** Abort with a named failure rather than letting every leg misreport an unmigrated preview. */
async function preflight(): Promise<void> {
  const tenants = runSqlite(
    `SELECT t.id, t.owner_org_id FROM tenants t
      WHERE t.id IN ('ebatt', 'kereru') ORDER BY t.id`,
  );
  const byId = new Map(tenants.map((t) => [String(t.id), t.owner_org_id as string | null]));
  if (byId.get("kereru") !== "org_kereru" || byId.get("ebatt") !== "org_ebatt") {
    throw new Error(
      "local D1 has no migrated kereru/ebatt tenant (tenants.owner_org_id) — apply scripts/fixtures/test-tenant.sql after migrations " +
      "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`) first",
    );
  }
  const org = runSqlite(
    `SELECT id, status FROM organisations WHERE id = 'org_kereru'`,
  )[0];
  if (org?.status !== "active") {
    throw new Error("local D1 has no active org_kereru organisation — apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql) first");
  }
  const caps = runSqlite(
    `SELECT capability FROM capability_grants
      WHERE org_id = 'org_kereru' AND status = 'active'`,
  ).map((r) => String(r.capability));
  if (!["C2", "C3"].every((c) => caps.includes(c))) {
    throw new Error(
      `org_kereru has no active C2/C3 grants (found ${caps.join(",") || "none"}) — apply scripts/fixtures/test-tenant.sql after migrations (npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql) first`,
    );
  }
  for (const column of ["org_id", "site_id"]) {
    if (runSqlite(`SELECT name FROM pragma_table_info('quote_requests') WHERE name = ${lit(column)}`).length !== 1) {
      throw new Error(
        `quote_requests has no ${column} column — apply migration 0087 ` +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) first",
      );
    }
  }
  if (runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rfq_invitations'`).length !== 1) {
    throw new Error("local D1 has no rfq_invitations table — apply migration 0087 first");
  }
  if (runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'manufacturer_profiles'`).length !== 1) {
    throw new Error("local D1 has no manufacturer_profiles table — run the migrations first");
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-659 preview reachability (hostless)" });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  setCookie: string[];
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions { method?: string; body?: unknown; cookie?: string }

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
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
        resolve({ status: res.statusCode ?? 0, setCookie: res.headers["set-cookie"] ?? [], json, raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-659 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const cookieFor = (f: Fixture): string => `${NAME}=${f.id}e2e659cookie`;

const resultOf = (r: HostResponse): Record<string, unknown> | null => {
  const result = r.json?.result;
  return r.status === HTTP_OK && r.json?.success === true && typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : null;
};
const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const numberAt = (value: unknown): number => (typeof value === "number" ? value : NaN);

/** Creates a draft through the real route and records its id for cleanup. */
async function createDraft(f: Fixture, host: string, label: string): Promise<string | null> {
  const res = await call(QUOTES_PATH, host, {
    method: "POST", body: { ...CREATE_BODY, title: `RA-659 ${label} RFQ` }, cookie: cookieFor(f),
  });
  const result = objectOf(res.json?.result);
  const id = typeof result?.id === "string" ? result.id : null;
  const ok = res.status === HTTP_CREATED && res.json?.success === true && id !== null;
  if (id !== null) createdQuotes.push(id);
  check(`${label}-create`, ok, `${f.email} on ${host} created a draft; status ${res.status}` +
    (ok ? "" : `; body ${clip(res.raw)}`));
  return ok ? id : null;
}

async function submit(f: Fixture, host: string, quoteId: string, label: string): Promise<HostResponse> {
  const res = await call(`${QUOTES_PATH}/${quoteId}/submit`, host, {
    method: "POST", cookie: cookieFor(f),
  });
  check(`${label}-status`, res.status === HTTP_OK && res.json?.success === true,
    `${label} submit; status ${res.status}` + (res.status === HTTP_OK ? "" : `; body ${clip(res.raw)}`));
  return res;
}

function invitationsFor(quoteId: string): Record<string, unknown>[] {
  return runSqlite(`SELECT invitee_org_id, role, reason, status, sla_deadline
    FROM rfq_invitations WHERE rfq_id = ${lit(quoteId)}`);
}
function junctionsFor(quoteId: string): Record<string, unknown>[] {
  return runSqlite(`SELECT manufacturer_id FROM quote_request_manufacturers
    WHERE quote_request_id = ${lit(quoteId)}`);
}
function quoteRow(quoteId: string): Record<string, unknown> {
  return runSqlite(`SELECT status, org_id, site_id, expires_at FROM quote_requests
    WHERE id = ${lit(quoteId)}`)[0] ?? {};
}

/** RA-659a: the Kereru submit routes to its owner and writes no junction row. */
async function ownerRoutedLeg(): Promise<string | null> {
  const id = await createDraft(PB_CUSTOMER, KERERU_HOST, "RA-659a");
  if (id === null) return null;
  const res = await submit(PB_CUSTOMER, KERERU_HOST, id, "RA-659a");
  const result = resultOf(res);
  const routing = objectOf(result?.routing);
  const matches = arrayOf(objectOf(result?.matchResults)?.matches);
  const ok = result !== null && result.routingMode === "owner_only" &&
    result.invitationsCreated === 1 && result.manufacturersNotified === 0 &&
    matches.length === 0 && routing?.siteOwnerName === "Kereru Power" &&
    objectOf(result.quote)?.status === "submitted";
  check("RA-659a", ok, `Kereru submit routed to the owner; status ${res.status}, ` +
    `routingMode=${String(result?.routingMode)}, invitationsCreated=${String(result?.invitationsCreated)}, ` +
    `manufacturersNotified=${String(result?.manufacturersNotified)}, matches=${matches.length}, ` +
    `siteOwnerName=${String(routing?.siteOwnerName)}`);
  return id;
}

/** RA-659b: D1 holds one stored invitation and no junction row for the Kereru RFQ. */
function ownerRoutedD1Leg(quoteId: string): void {
  const invitations = invitationsFor(quoteId);
  const quote = quoteRow(quoteId);
  const junction = junctionsFor(quoteId);
  const row = invitations[0];
  const ok = invitations.length === 1 && row.invitee_org_id === "org_kereru" &&
    row.role === "prime" && row.reason === "site_owner" && row.status === "pending" &&
    Number(row.sla_deadline) === Number(quote.expires_at) &&
    junction.length === 0 && quote.status === "submitted" &&
    quote.org_id === personalOrgId(PB_CUSTOMER) && quote.site_id === "kereru";
  check("RA-659b", ok, `Kereru RFQ ${quoteId}: invitations=${invitations.length}, ` +
    `stored=${clip(row)}, junctions=${junction.length}, quote=${clip(quote)}`);
}

/** RA-659c: the ebatt control keeps the legacy platform match. */
async function platformControlLeg(): Promise<void> {
  const id = await createDraft(EB_USER, EBATT_HOST, "RA-659c");
  if (id === null) return;
  const matchRes = await call(`${QUOTES_PATH}/${id}/match`, EBATT_HOST, {
    method: "POST", cookie: cookieFor(EB_USER),
  });
  const preview = resultOf(matchRes);
  const previewIds = arrayOf(preview?.matches).map((m) => numberAt(objectOf(m)?.manufacturerId));
  const previewOk = preview !== null && vendorManufacturerId !== null &&
    previewIds.includes(vendorManufacturerId);
  check("RA-659c-preview", previewOk, `ebatt preview lists the seeded vendor; status ${matchRes.status}, ` +
    `matches=${clip(previewIds)}` + (previewOk ? "" : `; body ${clip(matchRes.raw)}`));

  const res = await submit(EB_USER, EBATT_HOST, id, "RA-659c");
  const result = resultOf(res);
  const invitations = invitationsFor(id);
  const junction = junctionsFor(id);
  const quote = quoteRow(id);
  const ok = result?.routingMode === "platform" && result?.invitationsCreated === 0 &&
    invitations.length === 0 && junction.length === 1 &&
    Number(junction[0]?.manufacturer_id) === vendorManufacturerId &&
    quote.org_id === personalOrgId(EB_USER) && quote.site_id === "ebatt";
  check("RA-659c", ok, `ebatt submit kept platform matching; routingMode=${String(result?.routingMode)}, ` +
    `invitations=${invitations.length}, junctions=${junction.length}, quote=${clip(quote)}`);
}

/** RA-659d: the R3 falsifier — an eligible vendor is never written for the Kereru RFQ. */
function r3FalsifierLeg(kereruQuoteId: string): void {
  const vendor = runSqlite(`SELECT mp.accepts_rfq, mp.profile_status FROM manufacturer_profiles mp
    WHERE mp.manufacturer_id = ${vendorManufacturerId === null ? "NULL" : vendorManufacturerId}`)[0];
  const eligible = vendor?.accepts_rfq === 1 && vendor?.profile_status === "active";
  const junction = junctionsFor(kereruQuoteId);
  const mentionsVendor = junction.some((r) => Number(r.manufacturer_id) === vendorManufacturerId);
  check("RA-659d", eligible && junction.length === 0 && !mentionsVendor,
    `seeded vendor eligible=${String(eligible)}; Kereru RFQ junctions=${junction.length}, ` +
    `vendor written=${String(mentionsVendor)}`);
}

/** RA-659e: ownership is unchanged — a colleague cannot submit the customer's draft. */
async function ownershipLeg(): Promise<void> {
  const id = await createDraft(PB_CUSTOMER, KERERU_HOST, "RA-659e");
  if (id === null) return;
  const res = await call(`${QUOTES_PATH}/${id}/submit`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(PB_COLLEAGUE),
  });
  const invitations = invitationsFor(id);
  const junction = junctionsFor(id);
  const ok = res.status === HTTP_NOT_FOUND && invitations.length === 0 && junction.length === 0 &&
    quoteRow(id).status === "draft";
  check("RA-659e", ok, `colleague submitted the customer's draft; status ${res.status}, ` +
    `invitations=${invitations.length}, junctions=${junction.length}, quote=${clip(quoteRow(id))}`);
}

/** RA-659i: A1 — the Kereru match preview advertises no manufacturer and names the owner. */
async function ownerPreviewLeg(): Promise<void> {
  const id = await createDraft(PB_CUSTOMER, KERERU_HOST, "RA-659i");
  if (id === null) return;
  const res = await call(`${QUOTES_PATH}/${id}/match`, KERERU_HOST, {
    method: "POST", cookie: cookieFor(PB_CUSTOMER),
  });
  const result = resultOf(res);
  const routing = objectOf(result?.routing);
  const matches = arrayOf(result?.matches);
  const summary = typeof result?.filtersSummary === "string" ? result.filtersSummary : "";
  const ok = result !== null && matches.length === 0 && routing?.mode === "owner_only" &&
    routing?.siteOwnerName === "Kereru Power" && summary.includes("Kereru Power");
  check("RA-659i", ok, `Kereru preview; status ${res.status}, matches=${matches.length}, ` +
    `mode=${String(routing?.mode)}, siteOwnerName=${String(routing?.siteOwnerName)}, ` +
    `summary=${clip(summary)}`);
}

/** RA-659f/g/h/j (Sprint 4): the invitation inbox, its org isolation and its auth gate. */
async function inboxLegs(routedQuoteId: string): Promise<void> {
  /** The GET as `cookie` (or anonymous when omitted) on `host`. */
  const inbox = (host: string, cookie?: string): Promise<HostResponse> =>
    call(INVITATIONS_PATH, host, cookie === undefined ? {} : { cookie });

  // RA-659f: a KERERU colleague who did not create the RFQ sees its stored invitation.
  const colleague = await inbox(KERERU_HOST, cookieFor(PB_COLLEAGUE));
  const items = arrayOf(resultOf(colleague)?.invitations).map(objectOf);
  const own = items.find((item) => item?.rfqId === routedQuoteId) ?? null;
  const title = typeof objectOf(own?.rfq)?.title === "string" ? String(objectOf(own?.rfq)?.title) : "";
  // Drift 5: the shared local D1 can hold stale rows from a crashed run, so the leg pins the
  // RA-659a item and the acting org on every returned item, not the total list length.
  const ok = colleague.status === HTTP_OK && own !== null &&
    own.inviteeOrgId === "org_kereru" && own.reason === "site_owner" &&
    own.status === "pending" && title.includes("RA-659a") &&
    items.length > 0 && items.every((item) => item?.inviteeOrgId === "org_kereru");
  check("RA-659f", ok, `Kereru colleague inbox; status ${colleague.status}, items=${items.length}, ` +
    `rfqId=${String(own?.rfqId)}, invitee=${String(own?.inviteeOrgId)}, ` +
    `reason=${String(own?.reason)}, status=${String(own?.status)}, title=${clip(title)}`);

  // RA-659g: the ebatt control's personal org has no invitation (no cross-org leak).
  const control = await inbox(EBATT_HOST, cookieFor(EB_USER));
  const controlItems = arrayOf(resultOf(control)?.invitations);
  check("RA-659g", control.status === HTTP_OK && controlItems.length === 0,
    `ebatt user inbox; status ${control.status}, invitations=${controlItems.length}`);

  // RA-659h: no session cookie is a 401 envelope, never 200 and never 5xx.
  const anonymous = await inbox(KERERU_HOST);
  const anonymousError = objectOf(anonymous.json?.error);
  check("RA-659h",
    anonymous.status === HTTP_UNAUTHORIZED && anonymous.json?.success === false &&
      anonymousError?.type === "authentication_error",
    `anonymous inbox; status ${anonymous.status}, success=${String(anonymous.json?.success)}, ` +
    `error.type=${String(anonymousError?.type)}`);

  // RA-659j (A3): the buyer's acting org is their personal org, so the same host is isolated.
  const buyer = await inbox(KERERU_HOST, cookieFor(PB_CUSTOMER));
  const buyerItems = arrayOf(resultOf(buyer)?.invitations);
  check("RA-659j", buyer.status === HTTP_OK && buyerItems.length === 0,
    `Kereru customer inbox; status ${buyer.status}, invitations=${buyerItems.length}`);
}

async function main(): Promise<void> {
  await preflight();
  seed();
  console.log(`EBATT-659 seeded ${ALL.length} users + vendor ${String(vendorManufacturerId)}; BASE_URL=${BASE_URL}`);
  try {
    const routed = await ownerRoutedLeg();
    if (routed !== null) {
      ownerRoutedD1Leg(routed);
      r3FalsifierLeg(routed);
      // The RA-659a invitation must still exist here: cleanup() is the only deleter.
      await inboxLegs(routed);
    }
    await platformControlLeg();
    await ownershipLeg();
    await ownerPreviewLeg();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-659: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-659: all legs passed");
}

main().catch((err: unknown) => {
  try { cleanup(); } catch { /* the original error is the one to report */ }
  console.error(`FAIL  RA-659 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
