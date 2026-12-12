/**
 * EBATT-887 §8.A Runtime Acceptance — the firmness cache write leaves a non-draft quote
 * byte-identical, and the signed-out catalogue prompt carries no fixed model count.
 *
 * Browser-free. Runs against a real opennext/workerd preview whose local D1 is migrated through the
 * latest migration:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only        # routes-stripped wrangler.dev.jsonc
 *   npx opennextjs-cloudflare build                     # once
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- tu-firmness-catalogue
 *   npx tsx scripts/verify-tu-firmness-catalogue.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-887x` / `FAIL  RA-887x`; exit 1 on any FAIL or on zero legs):
 *   RA-887a  POST confirm on an accepted quote → 409 not_draft, stored status/firmness/updated_at
 *            byte-identical.
 *   RA-887b  the exported FIRMNESS_SQL executed directly leaves the accepted quote unchanged and
 *            still sets the draft quote to firm.
 *   RA-887c  the built client chunk carries the prompt with no fixed model count.
 *
 * Never self-skips: a missing table, a missing preview, a missing build directory or no matching
 * client chunk is a FAIL. Seeds only its own ebatt887 rows and deletes them in a `finally`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIRMNESS_SQL } from "../src/lib/quotes/quote-view";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const QUOTES_PATH = "/api/v1/quotes";
const PROJECTS_PATH = "/api/v1/projects";

const HTTP_CONFLICT = 409;
const HTTP_UNAUTHORIZED = 401;
const NOT_DRAFT_MESSAGE = "Only a draft quote can be confirmed";
const PROMPT = "Sign in to browse the battery database and detailed discharge rate data.";
const PROMPT_MARKER = "Sign in to browse the battery database";
const STALE_COUNT = "95 models";
const FIXED_UPDATED_AT = "2020-01-01 00:00:00";

const SELLER_ID = "887e0000-0000-4000-8000-000000000001";
const SELLER_EMAIL = "ra887-seller@e2e.invalid";
const SELLER_SESSION = `${SELLER_ID}e2e887cookie`;
const PERSONAL_ORG = `org_u_${SELLER_ID}`;
const ACCEPTED_QUOTE = "q_ra887accepted";
const DRAFT_QUOTE = "q_ra887draft";

const NAME = SESSION_CONFIG.COOKIE_NAME;
const COOKIE = `${NAME}=${SELLER_SESSION}`;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-887-probe",
  "x-forwarded-for": "127.0.0.1",
};

const BUILD_DIRS = [".open-next/assets/_next/static/chunks", ".next/static/chunks"];

const probe = createProbe("EBATT-887");

interface HostResponse {
  status: number;
  json: Record<string, unknown> | null;
  raw: string;
}

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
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
      req.destroy(new Error(`EBATT-887 ${method} ${path}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end(payload);
  });
}

function call(path: string): Promise<HostResponse> {
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    "accept-encoding": "identity",
    cookie: COOKIE,
    host: KERERU_HOST,
    connection: "close",
  };
  return send(path, "POST", headers);
}

const confirmPath = (id: string): string =>
  `${QUOTES_PATH}/${encodeURIComponent(id)}/lines/1/confirm`;

/** Deletes every row this probe seeds, child-first; also removes an aborted earlier run. */
function cleanup(): void {
  const userId = sqlLit(SELLER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_lines WHERE quote_id IN (${sqlLit(ACCEPTED_QUOTE)}, ${sqlLit(DRAFT_QUOTE)});
DELETE FROM quotes WHERE id IN (${sqlLit(ACCEPTED_QUOTE)}, ${sqlLit(DRAFT_QUOTE)});
DELETE FROM memberships WHERE user_id = ${userId};
DELETE FROM user_sessions WHERE user_id = ${userId} OR id = ${sqlLit(SELLER_SESSION)};
DELETE FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM users WHERE id = ${userId};`);
}

/** Seeds one seller with a kereru membership/session and the accepted + draft quotes. */
function seed(): void {
  cleanup();
  const userId = sqlLit(SELLER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${userId}, ${sqlLit(SELLER_EMAIL)}, 1, 'e2e.invalid', 'business', 'RA', '887',
   'active', 'kereru', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(PERSONAL_ORG)}, ${sqlLit("ra887-personal")}, 'personal', 'RA-887 probe workspace',
        ${userId});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${userId}, ${sqlLit(PERSONAL_ORG)}, 'owner', 'all', 1, 'backfill'),
       (${userId}, 'org_kereru', 'member', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SELLER_SESSION)}, ${userId}, 'kereru', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, 'org_kereru');
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, version, status, firmness, valid_until, currency, market_id,
   tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor, disclose_supplier,
   created_by, updated_at)
VALUES
  (${sqlLit(ACCEPTED_QUOTE)}, 'org_kereru', NULL, 1, 'accepted', 'indicative', '2030-01-31',
   'AUD', 'AU', 'GST', 1000, 1, 250000, 25000, 275000, 0, ${userId}, ${sqlLit(FIXED_UPDATED_AT)}),
  (${sqlLit(DRAFT_QUOTE)}, 'org_kereru', NULL, 1, 'draft', 'indicative', '2030-01-31',
   'AUD', 'AU', 'GST', 1000, 1, 250000, 25000, 275000, 0, ${userId}, ${sqlLit(FIXED_UPDATED_AT)});
INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, supplier_org_id, quantity, unit_price_minor,
   line_total_minor, cost_minor, tax_rate_bp, taxable, confirmation, snapshot_json)
VALUES
  (${sqlLit(`ql_${ACCEPTED_QUOTE}_1`)}, ${sqlLit(ACCEPTED_QUOTE)}, 1, 'product', 'RA-887 accepted line',
   'org_kereru', 2, 100000, 200000, 80000, 1000, 1, 'indicative', '{"kind":"product"}'),
  (${sqlLit(`ql_${DRAFT_QUOTE}_1`)}, ${sqlLit(DRAFT_QUOTE)}, 1, 'product', 'RA-887 draft line',
   'org_kereru', 2, 100000, 200000, 80000, 1000, 1, 'indicative', '{"kind":"product"}');`);
}

/** The stored quote fields a refused confirm must leave byte-identical. */
function quoteSnapshot(quoteId: string): string {
  return JSON.stringify(
    runSqlite(
      `SELECT status, firmness, updated_at FROM quotes WHERE id = ${sqlLit(quoteId)}`,
    ),
  );
}

/** Every file under `dir`, recursively. */
function listFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(full));
    else if (entry.isFile()) found.push(full);
  }
  return found;
}

/** The build directories that exist, first one preferred. */
function chunkDirs(): string[] {
  return BUILD_DIRS.filter((dir) => existsSync(dir));
}

async function preflight(): Promise<void> {
  const tenants = runSqlite(
    "SELECT id FROM tenants WHERE id IN ('ebatt', 'kereru') ORDER BY id",
  );
  if (tenants.length !== 2) {
    throw new Error(
      "local D1 has no migrated kereru/ebatt tenants — apply scripts/fixtures/test-tenant.sql after migrations " +
        "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)",
    );
  }
  for (const table of ["quotes", "quote_lines", "memberships", "user_sessions", "users", "tenants"]) {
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
  if (chunkDirs().length === 0) {
    throw new Error(
      `no built client chunk directory (${BUILD_DIRS.join(" or ")}) — run ` +
        "`npx opennextjs-cloudflare build` first",
    );
  }
  const res = await probeFetch(`${BASE_URL}${PROJECTS_PATH}`, {}, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-887 preview reachability (hostless)",
  });
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `GET ${BASE_URL}${PROJECTS_PATH} without credentials answered ${res.status}, expected 401 ` +
        "— is the routes-stripped preview running?",
    );
  }
}

/** RA-887a: the confirm route refuses an accepted quote and writes nothing. */
async function legA(): Promise<LegVerdict> {
  const before = quoteSnapshot(ACCEPTED_QUOTE);
  const response = await call(confirmPath(ACCEPTED_QUOTE));
  const error = errorOf(response);
  const after = quoteSnapshot(ACCEPTED_QUOTE);
  const ok =
    response.status === HTTP_CONFLICT &&
    error?.message === NOT_DRAFT_MESSAGE &&
    after === before;
  return ok
    ? null
    : `status=${response.status}, error=${String(error?.message)}, unchanged=${after === before}`;
}

/** RA-887b: the exported statement itself is live and draft-only. */
async function legB(): Promise<LegVerdict> {
  const acceptedBefore = quoteSnapshot(ACCEPTED_QUOTE);
  const runOnQuote = (quoteId: string): void => {
    const statement = FIRMNESS_SQL.replace("?1", sqlLit("firm")).replace("?2", sqlLit(quoteId));
    runSqlite(statement);
  };

  runOnQuote(ACCEPTED_QUOTE);
  const acceptedAfter = quoteSnapshot(ACCEPTED_QUOTE);
  const acceptedFirmness = String(
    runSqlite(`SELECT firmness FROM quotes WHERE id = ${sqlLit(ACCEPTED_QUOTE)}`)[0]?.firmness,
  );

  runOnQuote(DRAFT_QUOTE);
  const draftFirmness = String(
    runSqlite(`SELECT firmness FROM quotes WHERE id = ${sqlLit(DRAFT_QUOTE)}`)[0]?.firmness,
  );

  const ok = acceptedAfter === acceptedBefore && acceptedFirmness === "indicative" && draftFirmness === "firm";
  return ok
    ? null
    : `accepted unchanged=${acceptedAfter === acceptedBefore} ` +
        `accepted firmness=${acceptedFirmness}, draft firmness=${draftFirmness}`;
}

/** RA-887c: the built client chunk carries the corrected prompt and no fixed count. */
function legC(): LegVerdict {
  const files = chunkDirs().flatMap(listFiles);
  const carrying = files.filter((file) => readFileSync(file, "utf-8").includes(PROMPT_MARKER));
  if (carrying.length === 0) {
    return `no client chunk under ${chunkDirs().join(", ")} contains ${JSON.stringify(PROMPT_MARKER)}`;
  }
  const flat = carrying.map((file) => readFileSync(file, "utf-8").replace(/\s+/g, " "));
  const exact = flat.filter((text) => text.includes(PROMPT)).length;
  const stale = files.filter((file) => readFileSync(file, "utf-8").includes(STALE_COUNT)).length;
  const ok = exact > 0 && stale === 0;
  return ok
    ? null
    : `chunks carrying marker=${carrying.length}, exact prompt=${exact}, chunks with "${STALE_COUNT}"=${stale}`;
}

/** Rows of this probe's fixtures still present after cleanup. */
function leftoverFixtures(): number {
  const rows = runSqlite(`SELECT
    (SELECT COUNT(*) FROM users WHERE id = ${sqlLit(SELLER_ID)}) +
    (SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(SELLER_SESSION)}) +
    (SELECT COUNT(*) FROM quotes WHERE id IN (${sqlLit(ACCEPTED_QUOTE)}, ${sqlLit(DRAFT_QUOTE)})) AS n`);
  return Number(rows[0]?.n ?? 0);
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    seed();
    const counts = runSqlite(`SELECT
      (SELECT COUNT(*) FROM quotes WHERE id IN (${sqlLit(ACCEPTED_QUOTE)}, ${sqlLit(DRAFT_QUOTE)}))
        AS quotes,
      (SELECT COUNT(*) FROM quote_lines WHERE quote_id IN (${sqlLit(ACCEPTED_QUOTE)}, ${sqlLit(DRAFT_QUOTE)}))
        AS lines,
      (SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(SELLER_ID)}) AS memberships`);
    const quotes = Number(counts[0]?.quotes ?? 0);
    const lines = Number(counts[0]?.lines ?? 0);
    const memberships = Number(counts[0]?.memberships ?? 0);
    cleanup();
    if (quotes !== 2 || lines !== 2 || memberships !== 2 || leftoverFixtures() !== 0) {
      throw new Error(
        `seed-only read-back failed: quotes=${quotes}, lines=${lines}, ` +
          `memberships=${memberships}, leftover=${leftoverFixtures()}`,
      );
    }
    console.log("EBATT-887 seed() applied to local D1, read back, and cleaned up");
    return;
  }
  await preflight();
  seed();
  console.log(`EBATT-887 seeded seller ${SELLER_ID}; BASE_URL=${BASE_URL}`);

  try {
    await probe.leg("887a", legA);
    await probe.leg("887b", legB);
    const legCVerdict = legC();
    probe.check("887c", legCVerdict === null, legCVerdict ?? "corrected prompt in the built client chunk");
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
  console.error(`FAIL  RA-887 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
