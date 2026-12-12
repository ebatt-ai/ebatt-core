/**
 * EBATT-867 §8.A Runtime Acceptance — one atomic, guarded quote acceptance.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through the
 * latest migration:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only        # routes-stripped wrangler.dev.jsonc
 *   npx opennextjs-cloudflare build                     # once
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-867-atomic-accept
 *   npx tsx scripts/verify-ebatt-867-atomic-accept.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Launch routes-stripped (CLAUDE.md, EBATT-650/656): a bare `npm run preview` keeps the production
 * `routes`, fixes the simulated Host to ebatt.ai and 401s every Host-override request. A raw
 * `node:wrangler` invocation is never required; `npm run preview:local` builds and launches the same
 * config in one step.
 *
 * Legs (each prints `PASS  RA-867x` / `FAIL  RA-867x`; exit 1 on any FAIL or on zero legs):
 *   RA-867a  two concurrent legacy accepts with different responseIds → exactly one 200 and one 409;
 *            D1 has one accepted and one rejected response; the quote is completed with the winner.
 *   RA-867b  a third accept for the losing response → 409 already_accepted; stored state unchanged.
 *   RA-867c  two concurrent `q_` accepts → exactly one 200 and one 409; `quotes.status` is accepted.
 *   RA-867d  source check: `ee/quotes/acceptance.ts` ACCEPT_SQL is one guarded `UPDATE quotes`.
 *
 * Never self-skips: a non-200/409 status, a second accepted response, a non-completed quote or a
 * missing source marker is a FAIL with the observed value in the detail. Seeds only its own rows and
 * deletes them in a `finally`; a leftover fixture aborts the run.
 *
 * What it does not prove: a real browser render, acceptance email delivery (the probe configures no
 * Resend key), or production D1. The real-SQLite tests prove the in-WHERE guards; this probe proves
 * the same guards through the Workers runtime and the HTTP route.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const QUOTES_PATH = "/api/v1/quotes";
const PROJECTS_PATH = "/api/v1/projects";

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const ALREADY_ACCEPTED_MESSAGE = "A response has already been accepted for this quote";

const BUYER_ID = "867e0000-0000-4000-8000-000000000001";
const BUYER_EMAIL = "ra867-buyer@e2e.invalid";
const BUYER_SESSION = `${BUYER_ID}e2e867cookie`;
const ORG_ID = `org_u_${BUYER_ID}`;
const PROJECT = "867e0000-0000-4000-8000-000000000002";
const LEGACY_QUOTE = "867e0000-0000-4000-8000-000000000003";
const RESPONSE_A = "867e0000-0000-4000-8000-000000000004";
const RESPONSE_B = "867e0000-0000-4000-8000-000000000005";
const Q_QUOTE = "q_ra867atomic";
const MANUFACTURER = 867001;
const LEGACY_TITLE = "RA-867 legacy RFQ";
const MANUFACTURER_NAME = "EBATT-867 RA probe manufacturer";

const NAME = SESSION_CONFIG.COOKIE_NAME;
const COOKIE = `${NAME}=${BUYER_SESSION}`;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-867-probe",
  "x-forwarded-for": "127.0.0.1",
};

const probe = createProbe("EBATT-867");

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
const resultOf = (response: HostResponse): Record<string, unknown> | null => {
  const result = response.json?.result;
  return response.json?.success === true && objectOf(result) !== null
    ? (result as Record<string, unknown>)
    : null;
};
const errorOf = (response: HostResponse): Record<string, unknown> | null =>
  objectOf(response.json?.error);

/** The one node:http sender: an explicit `Host` is the only way to address a tenant on the preview. */
function send(
  path: string,
  method: string,
  headers: Record<string, string>,
  payload?: string,
): Promise<HostResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json: Record<string, unknown> | null = null;
          try {
            json = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode ?? 0, json, raw });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-867 ${method} ${path}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function call(path: string, body?: unknown): Promise<HostResponse> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    "accept-encoding": "identity",
    cookie: COOKIE,
    host: KERERU_HOST,
    connection: "close",
  };
  if (payload !== undefined) headers["content-type"] = "application/json";
  return send(path, "POST", headers, payload);
}

const acceptPath = (id: string): string =>
  `${QUOTES_PATH}/${encodeURIComponent(id)}/accept`;
const acceptLegacy = (responseId: string): Promise<HostResponse> =>
  call(acceptPath(LEGACY_QUOTE), { responseId });
const acceptGeneric = (): Promise<HostResponse> => call(acceptPath(Q_QUOTE));

/** Deletes every row this probe seeds, child-first; also removes an aborted earlier run. */
function cleanup(): void {
  const userId = sqlLit(BUYER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_request_manufacturers WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)};
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(Q_QUOTE)};
DELETE FROM quotes WHERE id = ${sqlLit(Q_QUOTE)};
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT)};
DELETE FROM memberships WHERE user_id = ${userId} OR org_id = ${sqlLit(ORG_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM user_sessions WHERE user_id = ${userId} OR id = ${sqlLit(BUYER_SESSION)};
DELETE FROM users WHERE id = ${userId};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER)} OR name = ${sqlLit(MANUFACTURER_NAME)};`);
}

/** Seeds one buyer (user, personal org, owner membership, session, project) and both quote paths. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'e2e.invalid', 'business', 'RA', '867',
   'active', 'kereru', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_ID)}, ${sqlLit("ra867-atomic")}, 'personal', 'RA-867 probe workspace',
        ${sqlLit(BUYER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(BUYER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'kereru', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
VALUES
  (${sqlLit(PROJECT)}, 'kereru', ${sqlLit(BUYER_ID)}, 'RA-867 probe project', 'battery', NULL,
   'RA-867', datetime('now'), datetime('now'), ${sqlLit(ORG_ID)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MANUFACTURER)}, ${sqlLit(MANUFACTURER_NAME)}, 'AU');
INSERT INTO quote_requests
  (id, user_id, title, source_type, status, quantity, project_id, accepted_response_id)
VALUES
  (${sqlLit(LEGACY_QUOTE)}, ${sqlLit(BUYER_ID)}, ${sqlLit(LEGACY_TITLE)}, 'manual',
   'responses_received', 1, NULL, NULL);
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
   unit_price_currency, quantity_offered, lead_time_days, status)
VALUES
  (${sqlLit(RESPONSE_A)}, ${sqlLit(LEGACY_QUOTE)}, ${sqlInt(MANUFACTURER)}, '{}', 'RA-867-A',
   'VRLA', 200, 12, 150, 'AUD', 10, 14, 'submitted'),
  (${sqlLit(RESPONSE_B)}, ${sqlLit(LEGACY_QUOTE)}, ${sqlInt(MANUFACTURER)}, '{}', 'RA-867-B',
   'VRLA', 200, 12, 160, 'AUD', 10, 14, 'submitted');
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, project_id, version, status, firmness, valid_until,
   currency, market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor,
   total_minor, disclose_supplier, issued_at, created_by)
VALUES
  (${sqlLit(Q_QUOTE)}, 'org_kereru', ${sqlLit(ORG_ID)}, ${sqlLit(PROJECT)}, 1, 'issued', 'firm',
   '2099-12-31', 'AUD', 'AU', 'GST', 1000, 1, 250000, 25000, 275000, 0,
   datetime('now'), ${sqlLit(BUYER_ID)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, confirmation, confirmed_at, engine_check,
   snapshot_json)
VALUES
  (${sqlLit(`ql_${Q_QUOTE}_1`)}, ${sqlLit(Q_QUOTE)}, 1, 'product', 'RA-867 line 1', 'org_kereru',
   2, 100000, 200000, 80000, 1000, 1, 'confirmed', '2026-11-01 00:00:00', NULL, '{"kind":"product"}'),
  (${sqlLit(`ql_${Q_QUOTE}_2`)}, ${sqlLit(Q_QUOTE)}, 2, 'product', 'RA-867 line 2', 'org_kereru',
   1, 50000, 50000, 40000, 1000, 1, 'confirmed', '2026-11-01 00:00:00', NULL, '{"kind":"product"}');`);
}

/** The stored legacy accept state; a refused accept must leave it byte-identical. */
function legacySnapshot(): string {
  return JSON.stringify({
    responses: runSqlite(
      `SELECT id, status, quote_request_id, valid_until, reviewed_at, updated_at
         FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)} ORDER BY id`,
    ),
    quote: runSqlite(
      `SELECT id, status, accepted_response_id, accepted_at, updated_at
         FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)}`,
    ),
  });
}

function legacyResponseRows(): Record<string, unknown>[] {
  return runSqlite(
    `SELECT id, status FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)}
      ORDER BY id`,
  );
}

async function preflight(): Promise<void> {
  const tenants = runSqlite(
    "SELECT id FROM tenants WHERE id IN ('ebatt', 'kereru') ORDER BY id",
  );
  if (tenants.length !== 2) {
    throw new Error(
      "local D1 has no kereru/ebatt tenants — apply scripts/fixtures/test-tenant.sql after migrations " +
        "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`)",
    );
  }
  for (const table of [
    "quote_requests",
    "quote_responses",
    "quotes",
    "quote_lines",
    "manufacturers",
    "user_sessions",
    "project_contexts",
    "tenants",
  ]) {
    if (
      runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(table)}`)
        .length !== 1
    ) {
      throw new Error(
        `local D1 has no ${table} table — apply migrations ` +
          "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`) first",
      );
    }
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {}, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-867 preview reachability (hostless)",
  });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 ` +
        "— is the routes-stripped preview running?",
    );
  }
}

/** RA-867a: two concurrent legacy accepts; exactly one wins and D1 reflects the winner. */
async function legA(): Promise<{ winnerId: string; snapshot: string } | string> {
  const [first, second] = await Promise.all([acceptLegacy(RESPONSE_A), acceptLegacy(RESPONSE_B)]);
  const outcomes = [first, second];
  const ok = outcomes.find((response) => response.status === HTTP_OK);
  const conflict = outcomes.find((response) => response.status === HTTP_CONFLICT);
  if (!ok || !conflict) {
    return `expected one 200 and one 409, observed ${outcomes.map((r) => r.status).join("/")}`;
  }
  const result = resultOf(ok);
  const error = errorOf(conflict);
  const winnerId = String(objectOf(result?.acceptedResponse)?.id ?? "");
  const rows = legacyResponseRows();
  const accepted = rows.filter((row) => row.status === "accepted");
  const rejected = rows.filter((row) => row.status === "rejected");
  const quote = runSqlite(
    `SELECT status, accepted_response_id FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)}`,
  )[0] ?? {};
  const okConditions =
    result?.quoteStatus === "completed" &&
    winnerId !== "" &&
    error?.type === "validation_error" &&
    error?.message === ALREADY_ACCEPTED_MESSAGE &&
    accepted.length === 1 &&
    rejected.length === 1 &&
    quote.status === "completed" &&
    quote.accepted_response_id === winnerId;
  if (!okConditions) {
    return (
      `200 quoteStatus=${String(result?.quoteStatus)}, winner=${winnerId}, ` +
      `409=${String(error?.type)}/${String(error?.message)}, ` +
      `accepted=${accepted.length}, rejected=${rejected.length}, ` +
      `quote=${String(quote.status)}/${String(quote.accepted_response_id)}`
    );
  }
  return { winnerId, snapshot: legacySnapshot() };
}

/** RA-867b: a third accept for the losing response is refused and writes nothing. */
async function legB(winnerId: string, before: string): Promise<LegVerdict> {
  const loser = winnerId === RESPONSE_A ? RESPONSE_B : RESPONSE_A;
  const response = await acceptLegacy(loser);
  const error = errorOf(response);
  const after = legacySnapshot();
  const ok =
    response.status === HTTP_CONFLICT &&
    error?.type === "validation_error" &&
    error?.message === ALREADY_ACCEPTED_MESSAGE &&
    after === before;
  return ok
    ? null
    : `second accept=${response.status}/${String(error?.type)}, unchanged=${after === before}`;
}

/** RA-867c: two concurrent `q_` accepts; exactly one wins and the quote is accepted once. */
async function legC(): Promise<LegVerdict> {
  const [first, second] = await Promise.all([acceptGeneric(), acceptGeneric()]);
  const outcomes = [first, second];
  const ok = outcomes.find((response) => response.status === HTTP_OK);
  const conflict = outcomes.find((response) => response.status === HTTP_CONFLICT);
  if (!ok || !conflict) {
    return `expected one 200 and one 409, observed ${outcomes.map((r) => r.status).join("/")}`;
  }
  const quote = objectOf(resultOf(ok)?.quote);
  const stored = runSqlite(
    `SELECT status FROM quotes WHERE id = ${sqlLit(Q_QUOTE)}`,
  )[0] ?? {};
  const okConditions = quote?.status === "accepted" && stored.status === "accepted";
  return okConditions
    ? null
    : `200 quote.status=${String(quote?.status)}, stored=${String(stored.status)}`;
}

/** RA-867d: the `q_` source still exports exactly one guarded `UPDATE quotes`. */
function legD(): LegVerdict {
  const source = readFileSync(join(process.cwd(), "ee/quotes/acceptance.ts"), "utf-8");
  const start = source.indexOf("export const ACCEPT_SQL");
  const end = start < 0 ? -1 : source.indexOf("`;", start);
  if (start < 0 || end < 0) return "ACCEPT_SQL marker not found";
  const statement = source.slice(start, end);
  const updates = statement.match(/UPDATE\s+quotes/gi) ?? [];
  const guarded = statement.includes("status = 'issued'");
  return updates.length === 1 && guarded
    ? null
    : `UPDATE quotes count=${updates.length}, status='issued'=${guarded}`;
}

/** Rows of this probe's fixtures still present after cleanup. */
function leftoverFixtures(): number {
  const rows = runSqlite(`SELECT
    (SELECT COUNT(*) FROM users WHERE id = ${sqlLit(BUYER_ID)}) +
    (SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(BUYER_SESSION)}) +
    (SELECT COUNT(*) FROM quote_requests WHERE id = ${sqlLit(LEGACY_QUOTE)}) +
    (SELECT COUNT(*) FROM quotes WHERE id = ${sqlLit(Q_QUOTE)}) +
    (SELECT COUNT(*) FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER)}) AS n`);
  return Number(rows[0]?.n ?? 0);
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    seed();
    const counts = runSqlite(`SELECT
      (SELECT COUNT(*) FROM quote_responses WHERE quote_request_id = ${sqlLit(LEGACY_QUOTE)}) AS responses,
      (SELECT COUNT(*) FROM quote_lines WHERE quote_id = ${sqlLit(Q_QUOTE)}) AS lines`);
    const responses = Number(counts[0]?.responses ?? 0);
    const lines = Number(counts[0]?.lines ?? 0);
    cleanup();
    if (responses !== 2 || lines !== 2 || leftoverFixtures() !== 0) {
      throw new Error(
        `seed-only read-back failed: responses=${responses}, lines=${lines}, ` +
          `leftover=${leftoverFixtures()}`,
      );
    }
    console.log("EBATT-867 seed() applied to local D1, read back, and cleaned up");
    return;
  }
  await preflight();
  seed();
  console.log(`EBATT-867 seeded buyer ${BUYER_ID}; BASE_URL=${BASE_URL}`);

  const holder: { value: { winnerId: string; snapshot: string } | string } = {
    value: "RA-867a did not run",
  };
  try {
    await probe.leg("867a", async () => {
      const result = await legA();
      holder.value = result;
      return typeof result === "string" ? result : null;
    });
    const outcome = holder.value;
    if (typeof outcome === "string") {
      probe.fail("867b", `RA-867a produced no winner: ${outcome}`);
      probe.fail("867c", "RA-867a produced no winner");
    } else {
      await probe.leg("867b", () => legB(outcome.winnerId, outcome.snapshot));
      await probe.leg("867c", legC);
    }
    probe.check("867d", legD() === null, legD() ?? "one guarded UPDATE quotes with status='issued'");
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
  console.error(`FAIL  RA-867 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
