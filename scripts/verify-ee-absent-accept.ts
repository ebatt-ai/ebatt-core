/**
 * EBATT-915 §8.A Runtime Acceptance — quote acceptance with and without the commercial tree.
 *
 * Browser-free. RA-4900a runs against the shared opennext/workerd preview (`ee/` present, port
 * 8788); RA-4900b runs against the preview `scripts/ee-absent-check.sh --preview` builds from a
 * copy with `ee/` deleted and both stubs swapped in (port 8789, its own local D1):
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only        # routes-stripped wrangler.dev.jsonc
 *   npx opennextjs-cloudflare build                     # once
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ee-absent-accept.ts --present
 *   npx tsx scripts/verify-ee-absent-accept.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-4900x` / `FAIL  RA-4900x`; exit 1 on any FAIL or on zero legs):
 *   RA-4900a  `ee/` present: a seeded issued, firm `q_` quote accepts with HTTP 200, and local D1
 *             stores `quotes.status = 'accepted'` with `updated_at` equal to the returned
 *             `acceptedAt`.
 *   RA-4900b  `ee/` absent: `GET /` answers 200 and the same accept answers HTTP 501 — not 500,
 *             not 200 — with `details.code = 'commercial_layer_required'`, the exact commercial
 *             layer message, and the quote still `issued` with its `updated_at` unchanged.
 *
 * The probe uses the default `ebatt` tenant (host `localhost`, src/lib/api/tenant.ts) so it does
 * not depend on any branded-tenant fixture. It seeds only its own rows and deletes them in a
 * `finally`; a leftover fixture aborts the run rather than reporting a pass. Never self-skips.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const ABSENT = process.argv.includes("--absent");
const SEED_ONLY = process.argv.includes("--seed-only");

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_IMPLEMENTED = 501;
const PROJECTS_PATH = "/api/v1/projects";

const COMMERCIAL_LAYER_MESSAGE =
  "Quote acceptance requires the commercial layer, which is not included in this build.";

const BUYER_ID = "915e0000-0000-4000-8000-000000000001";
const BUYER_EMAIL = "ra915-buyer@e2e.invalid";
const BUYER_SESSION = `${BUYER_ID}ra915cookie`;
const ORG_ID = `org_u_${BUYER_ID}`;
const PROJECT_ID = "915e0000-0000-4000-8000-000000000002";
const QUOTE_ID = "q_ra915accept";
const SELLER_ORG_ID = "org_ebatt";
/** A quote accepted before the 2026-01-01 seed time must not compare equal to a fresh accept. */
const SEEDED_UPDATED_AT = "2026-01-01 00:00:00";
const VALID_UNTIL = "2099-12-31";

const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${BUYER_SESSION}`;
const ACCEPT_PATH = `/api/v1/quotes/${encodeURIComponent(QUOTE_ID)}/accept`;

const probe = createProbe("EBATT-915");

type Row = Record<string, unknown>;

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

/** `quotes` as this probe reads it, before and after a call. */
function quoteRow(): Row {
  return (
    runSqlite(`SELECT status, updated_at FROM quotes WHERE id = ${sqlLit(QUOTE_ID)}`)[0] ?? {}
  );
}

/** Deletes every row this probe seeds, child-first; also removes an aborted earlier run. */
function cleanup(): void {
  const userId = sqlLit(BUYER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(QUOTE_ID)};
DELETE FROM quotes WHERE id = ${sqlLit(QUOTE_ID)};
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM memberships WHERE user_id = ${userId} OR org_id = ${sqlLit(ORG_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM user_sessions WHERE user_id = ${userId} OR id = ${sqlLit(BUYER_SESSION)};
DELETE FROM users WHERE id = ${userId};`);
}

/** Seeds one buyer (user, personal org, owner membership, session, project) and one firm quote. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'e2e.invalid', 'business', 'RA', '915',
   'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_ID)}, 'ra915-buyer', 'personal', 'RA-915 probe workspace', ${sqlLit(BUYER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
VALUES
  (${sqlLit(PROJECT_ID)}, 'ebatt', ${sqlLit(BUYER_ID)}, 'RA-915 probe project', 'battery', NULL,
   'RA-915', datetime('now'), datetime('now'), ${sqlLit(ORG_ID)});
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, disclose_supplier, issued_at, created_by, updated_at)
VALUES
  (${sqlLit(QUOTE_ID)}, ${sqlLit(SELLER_ORG_ID)}, ${sqlLit(ORG_ID)}, ${sqlLit(PROJECT_ID)}, 1,
   'issued', 'firm', ${sqlLit(VALID_UNTIL)}, 'AUD', 'AU', 'GST', 1000, 1, 250000, 25000, 275000,
   0, datetime('now'), ${sqlLit(BUYER_ID)}, ${sqlLit(SEEDED_UPDATED_AT)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, confirmation, confirmed_at, engine_check,
   snapshot_json)
VALUES
  (${sqlLit(`ql_${QUOTE_ID}_1`)}, ${sqlLit(QUOTE_ID)}, 1, 'product', 'RA-915 line 1',
   ${sqlLit(SELLER_ORG_ID)}, 2, 100000, 200000, 80000, 1000, 1, 'confirmed',
   '2026-11-01 00:00:00', NULL, '{"kind":"product"}'),
  (${sqlLit(`ql_${QUOTE_ID}_2`)}, ${sqlLit(QUOTE_ID)}, 2, 'product', 'RA-915 line 2',
   ${sqlLit(SELLER_ORG_ID)}, 1, 50000, 50000, 40000, 1000, 1, 'confirmed',
   '2026-11-01 00:00:00', NULL, '{"kind":"product"}');`);
}

/** Fails loud before any leg: the migrated `ebatt` tenant, eight tables and a reachable preview. */
async function preflight(): Promise<void> {
  const tenants = runSqlite("SELECT id FROM tenants WHERE id = 'ebatt'");
  if (tenants.length !== 1) {
    throw new Error(
      "local D1 has no migrated 'ebatt' tenant — apply migrations first " +
        "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)",
    );
  }
  for (const table of [
    "quote_requests",
    "quote_responses",
    "quotes",
    "quote_lines",
    "markets",
    "user_sessions",
    "project_contexts",
    "tenants",
  ]) {
    const hit = runSqlite(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(table)}`,
    );
    if (hit.length !== 1) {
      throw new Error(
        `local D1 has no ${table} table — apply migrations ` +
          "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) first",
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {}, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-915 preview reachability (hostless)",
  });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 ` +
        "— is the routes-stripped preview running?",
    );
  }
}

const accept = (label: string): Promise<Awaited<ReturnType<typeof probeFetch>>> =>
  probeFetch(
    `${BASE_URL}${ACCEPT_PATH}`,
    { method: "POST", headers: { cookie: COOKIE } },
    { timeoutMs: TIMEOUT_MS, label },
  );

/** The body fields an unexpected-status failure must name. */
function refusalDetail(res: { status: number; text: string }): string {
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const error = objectOf(json?.error);
  const details = objectOf(error?.details);
  return (
    `status=${res.status}, type=${String(error?.type)}, ` +
    `message=${String(error?.message)}, code=${String(details?.code)}`
  );
}

/** RA-4900a: `ee/` present, the accept succeeds and the stored row matches the response. */
async function legPresent(): Promise<string | null> {
  const res = await accept("EBATT-915 present accept");
  if (res.status !== HTTP_OK) return `expected 200, observed ${refusalDetail(res)}`;
  const json = objectOf(JSON.parse(res.text));
  const result = objectOf(json?.result);
  const view = objectOf(result?.quote);
  const acceptedAt = result?.acceptedAt;
  if (json?.success !== true || view?.status !== "accepted" || typeof acceptedAt !== "string" || acceptedAt === "") {
    return `200 but success=${String(json?.success)}, quote.status=${String(view?.status)}, acceptedAt=${String(acceptedAt)}`;
  }
  const stored = quoteRow();
  if (stored.status !== "accepted" || stored.updated_at !== acceptedAt) {
    return `stored status=${String(stored.status)}, updated_at=${String(stored.updated_at)} but acceptedAt=${acceptedAt}`;
  }
  return null;
}

/** RA-4900b: `ee/` absent, the same accept answers 501 and the stored row is unchanged. */
async function legAbsent(): Promise<string | null> {
  const home = await probeFetch(`${BASE_URL}/`, {}, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-915 absent home",
  });
  if (home.status !== HTTP_OK) return `GET / answered ${home.status}, expected 200`;

  const before = quoteRow();
  const res = await accept("EBATT-915 absent accept");
  if (res.status !== HTTP_NOT_IMPLEMENTED) return `expected 501, observed ${refusalDetail(res)}`;
  const json = objectOf(JSON.parse(res.text));
  const error = objectOf(json?.error);
  const details = objectOf(error?.details);
  if (
    json?.success !== false ||
    error?.type !== "internal_error" ||
    details?.code !== "commercial_layer_required" ||
    error?.message !== COMMERCIAL_LAYER_MESSAGE
  ) {
    return `501 body success=${String(json?.success)}, type=${String(error?.type)}, code=${String(details?.code)}, message=${String(error?.message)}`;
  }
  const after = quoteRow();
  if (before.status !== "issued" || after.status !== "issued" || after.updated_at !== before.updated_at) {
    return `stored status before=${String(before.status)} after=${String(after.status)}, updated_at changed=${after.updated_at !== before.updated_at}`;
  }
  return null;
}

/** Rows of this probe's fixtures still present after cleanup. */
function leftoverFixtures(): number {
  const rows = runSqlite(`SELECT
    (SELECT COUNT(*) FROM users WHERE id = ${sqlLit(BUYER_ID)}) +
    (SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}) +
    (SELECT COUNT(*) FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)}) +
    (SELECT COUNT(*) FROM quotes WHERE id = ${sqlLit(QUOTE_ID)}) +
    (SELECT COUNT(*) FROM quote_lines WHERE quote_id = ${sqlLit(QUOTE_ID)}) AS n`);
  return Number(rows[0]?.n ?? 0);
}

/** Seeds, reads back, cleans up and reports; records no leg so it cannot inflate the floor. */
function seedOnly(): void {
  seed();
  const counts = runSqlite(`SELECT
    (SELECT COUNT(*) FROM quotes WHERE id = ${sqlLit(QUOTE_ID)}) AS quotes,
    (SELECT COUNT(*) FROM quote_lines WHERE quote_id = ${sqlLit(QUOTE_ID)}) AS lines,
    (SELECT COUNT(*) FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)}) AS projects,
    (SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(BUYER_ID)}) AS memberships,
    (SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}) AS sessions`);
  const row = counts[0] ?? {};
  const actual = {
    quotes: Number(row.quotes ?? 0),
    lines: Number(row.lines ?? 0),
    projects: Number(row.projects ?? 0),
    memberships: Number(row.memberships ?? 0),
    sessions: Number(row.sessions ?? 0),
  };
  cleanup();
  const expected = { quotes: 1, lines: 2, projects: 1, memberships: 1, sessions: 1 };
  const mismatch = (Object.keys(expected) as Array<keyof typeof expected>).filter(
    (key) => actual[key] !== expected[key],
  );
  if (mismatch.length > 0 || leftoverFixtures() !== 0) {
    throw new Error(
      `seed-only read-back failed: ${JSON.stringify(actual)}, leftover=${leftoverFixtures()}`,
    );
  }
  console.log("EBATT-915 seed() applied to local D1, read back, and cleaned up");
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    seedOnly();
    return;
  }
  await preflight();
  seed();
  console.log(`EBATT-915 seeded buyer ${BUYER_ID}; BASE_URL=${BASE_URL}; mode=${ABSENT ? "absent" : "present"}`);
  try {
    if (ABSENT) await probe.leg("4900b", legAbsent);
    else await probe.leg("4900a", legPresent);
  } finally {
    cleanup();
  }

  const leftover = leftoverFixtures();
  if (leftover !== 0) {
    throw new Error(`cleanup left ${leftover} fixture row(s); refusing to report a pass`);
  }
  probe.finish();
}

main().catch((err: unknown) => {
  try {
    cleanup();
  } catch {
    /* the original error is the one to report */
  }
  console.error(`FAIL  RA-4900 — probe aborted: ${errorText(err)}`);
  process.exit(1);
});
