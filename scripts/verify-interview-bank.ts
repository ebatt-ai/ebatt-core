/**
 * EBATT-710 Sprint 5 §8.A Runtime Acceptance — GET /api/v1/admin/interviews/bank on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated through 0101: `npm run verify -- interview-bank`. Seeds two users and two
 * sessions directly (OP_ADMIN has an `org_ebatt` owner membership; NONOP_ADMIN has none) and deletes
 * them in `finally`; no interview row is ever written and no model is called. Kereru-host requests
 * use node:http (WHATWG fetch drops an explicit Host). Legs print `PASS  RA-710x` / `FAIL  RA-710x`;
 * exit 1 on any FAIL:
 *   RA-710a  OP_ADMIN GET ?guide=A4 → 200; version A4@2, 12 ids ending CC.01, A4.08 tags ["H15"],
 *            goalHypotheses ["H5","H9"], contentStatus "draft".
 *   RA-710b  &version=A4@1 → 200 with 8 ids (A4.01–07, CC.01) and version A4@1.
 *   RA-710c  &view=respondent → 200; same ids and texts as RA-710a in the same order; no question
 *            has a tags key, no goalHypotheses on the result, and no H-/K-/OD- token anywhere.
 *   RA-710d  ?guide=A9 → 400; ?guide=A4&version=A4@3 → 404 error.details.code
 *            bank_version_not_found.
 *   RA-710e  no cookie → 401; NONOP_ADMIN → 403 operator staff; OP_ADMIN with Host KERERU_HOST
 *            → 404.
 *   RA-710f  for each of A1–A7 the default set returns 8, 7, 7, 12, 6, 4, 6 questions, each
 *            ending with CC.01.
 *
 * Does NOT prove: the API-key refusal (unit case 11), the guide resolver (no route calls it yet;
 * unit cases 1–4), or remote D1 state. Local D1 must be migrated first:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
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
const NAME = SESSION_CONFIG.COOKIE_NAME;
const BANK_PATH = "/api/v1/admin/interviews/bank";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-710-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const OPERATOR_ONLY = "This action is limited to platform operator staff.";
const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

const A4_CURRENT_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07",
  "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];
const A4_PINNED_IDS = ["A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07", "CC.01"];
const DEFAULT_COUNTS: Readonly<Record<string, number>> = { A1: 8, A2: 7, A3: 7, A4: 12, A5: 6, A6: 4, A7: 6 };

interface Fixture {
  id: string;
  email: string;
  role: "admin";
  sessionId: string;
  operatorStaff: boolean;
}

const OP_ADMIN: Fixture = {
  id: "710e0000-0000-4000-8000-000000000001",
  email: "ra710-op-admin@e2e.invalid",
  role: "admin",
  sessionId: "710e0000-0000-4000-8000-000000000001e2e710adm",
  operatorStaff: true,
};
const NONOP_ADMIN: Fixture = {
  id: "710e0000-0000-4000-8000-000000000002",
  email: "ra710-nonop-admin@e2e.invalid",
  role: "admin",
  sessionId: "710e0000-0000-4000-8000-000000000002e2e710non",
  operatorStaff: false,
};
const FIXTURES = [OP_ADMIN, NONOP_ADMIN];
const FIXTURE_IDS = FIXTURES.map((f) => f.id);
const FIXTURE_SESSIONS = FIXTURES.map((f) => f.sessionId);

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idList = (values: readonly string[]): string => values.map(lit).join(", ");

/** FK-safe: memberships, sessions, then users; no interview row is ever written. */
export function cleanup(): void {
  runSqlite(`DELETE FROM memberships WHERE user_id IN (${idList(FIXTURE_IDS)});
DELETE FROM user_sessions WHERE user_id IN (${idList(FIXTURE_IDS)}) OR id IN (${idList(FIXTURE_SESSIONS)});
DELETE FROM users WHERE id IN (${idList(FIXTURE_IDS)}) OR email LIKE 'ra710-%@e2e.invalid';`);
}

/** Seeds exactly what the probe needs: two users, their sessions, one org_ebatt owner row. */
export function seed(): void {
  cleanup();
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '710', 'active', 'ebatt', ${lit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`)
    .join("\n");
  const staff = FIXTURES.filter((f) => f.operatorStaff)
    .map((f) => `INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(f.id)}, 'org_ebatt', 'owner', 'operator');`).join("\n");
  runSqlite(`${users}
${sessions}
${staff}`);
}

/** Named abort before any leg, rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table'
    AND name IN ('users', 'user_sessions', 'memberships')`);
  if (tables.length !== 3) {
    throw new Error(`local D1 is missing a fixture table — apply migrations first (\`${APPLY_MIGRATIONS}\`)`);
  }
  const res = await probeFetch(`${BASE_URL}${BANK_PATH}?guide=A4`, {
    headers: CLIENT_HEADERS,
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-710 bank route reachability (hostless)" });
  if (res.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${BANK_PATH}?guide=A4 answered 404, expected 401 — the preview was built ` +
      `without this sprint's bank route (stale build?)`,
    );
  }
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${BANK_PATH}?guide=A4 answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions {
  cookie?: string; headers?: Record<string, string>;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A GET with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const headers: Record<string, string> = { ...CLIENT_HEADERS, ...opts.headers, "accept-encoding": "identity" };
  if (opts.cookie) headers.cookie = `${NAME}=${opts.cookie}`;
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method: "GET", headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-710 GET ${path}` });
    return { status: r.status, json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method: "GET",
      headers: { ...headers, host, connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-710 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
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

const result = (r: HostResponse): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;
const error = (r: HostResponse): Record<string, unknown> => (r.json?.error ?? {}) as Record<string, unknown>;
const details = (r: HostResponse): Record<string, unknown> => (error(r).details ?? {}) as Record<string, unknown>;
const questions = (r: HostResponse): Record<string, unknown>[] =>
  (result(r).questions ?? []) as Record<string, unknown>[];
const ids = (r: HostResponse): string[] => questions(r).map((q) => String(q.id));
const bankPath = (query: string): string => `${BANK_PATH}?${query}`;

/** RA-710a: the operator view of A4@2 carries the documented content and tags. */
async function legA(): Promise<void> {
  const r = await call(bankPath("guide=A4"), null, { cookie: OP_ADMIN.sessionId });
  const tagged = questions(r).find((q) => q.id === "A4.08")?.tags;
  const ok = r.status === HTTP_OK && result(r).version === "A4@2" &&
    JSON.stringify(ids(r)) === JSON.stringify(A4_CURRENT_IDS) &&
    JSON.stringify(tagged) === JSON.stringify(["H15"]) &&
    JSON.stringify(result(r).goalHypotheses) === JSON.stringify(["H5", "H9"]) &&
    result(r).contentStatus === "draft";
  check("RA-710a", ok,
    `GET ${r.status}, version=${String(result(r).version)}, ids=${ids(r).length}, ` +
    `A4.08 tags=${JSON.stringify(tagged)}, goals=${JSON.stringify(result(r).goalHypotheses)}` +
    (ok ? "" : `; ${clip(r.raw)}`));
}

/** RA-710b: the pinned A4@1 set is the eight questions a response at that version was asked. */
async function legB(): Promise<void> {
  const r = await call(bankPath("guide=A4&version=A4@1"), null, { cookie: OP_ADMIN.sessionId });
  const ok = r.status === HTTP_OK && result(r).version === "A4@1" &&
    JSON.stringify(ids(r)) === JSON.stringify(A4_PINNED_IDS);
  check("RA-710b", ok,
    `GET ${r.status}, version=${String(result(r).version)}, ids=${ids(r).length}` +
    (ok ? "" : `; ${clip(r.raw)}`));
}

/** RA-710c: the respondent view mirrors the ids and texts and carries no tag token. */
async function legC(): Promise<void> {
  const operator = await call(bankPath("guide=A4"), null, { cookie: OP_ADMIN.sessionId });
  const respondent = await call(bankPath("guide=A4&view=respondent"), null, { cookie: OP_ADMIN.sessionId });
  const serialised = JSON.stringify(result(respondent));
  const tagsKey = questions(respondent).some((q) => Object.prototype.hasOwnProperty.call(q, "tags"));
  const ok = respondent.status === HTTP_OK &&
    JSON.stringify(ids(respondent)) === JSON.stringify(ids(operator)) &&
    JSON.stringify(questions(respondent).map((q) => q.text)) ===
      JSON.stringify(questions(operator).map((q) => q.text)) &&
    !tagsKey && !Object.prototype.hasOwnProperty.call(result(respondent), "goalHypotheses") &&
    !/H\d+/.test(serialised) && !/K\d+/.test(serialised) && !/OD-\d+/.test(serialised);
  check("RA-710c", ok,
    `GET ${respondent.status}, ids=${ids(respondent).length}, tagsKey=${tagsKey}, ` +
    `goalHypotheses=${Object.prototype.hasOwnProperty.call(result(respondent), "goalHypotheses")}` +
    (ok ? "" : `; ${clip(respondent.raw)}`));
}

/** RA-710d: an unknown guide is a 400 and an unknown set version a 404 bank_version_not_found. */
async function legD(): Promise<void> {
  const badGuide = await call(bankPath("guide=A9"), null, { cookie: OP_ADMIN.sessionId });
  const badVersion = await call(bankPath("guide=A4&version=A4@3"), null, { cookie: OP_ADMIN.sessionId });
  const ok = badGuide.status === HTTP_BAD_REQUEST && badVersion.status === HTTP_NOT_FOUND &&
    details(badVersion).code === "bank_version_not_found";
  check("RA-710d", ok,
    `guide=A9 ${badGuide.status}, version=A4@3 ${badVersion.status} ` +
    `(${String(details(badVersion).code)})` +
    (ok ? "" : `; ${clip(badVersion.raw)}`));
}

/** RA-710e: no cookie is 401, a non-operator admin 403, and a tenant host 404. */
async function legE(): Promise<void> {
  const anonymous = await call(bankPath("guide=A4"), null);
  const nonOperator = await call(bankPath("guide=A4"), null, { cookie: NONOP_ADMIN.sessionId });
  const tenantHost = await call(bankPath("guide=A4"), KERERU_HOST, { cookie: OP_ADMIN.sessionId });
  const ok = anonymous.status === HTTP_UNAUTHORIZED &&
    nonOperator.status === HTTP_FORBIDDEN && error(nonOperator).message === OPERATOR_ONLY &&
    tenantHost.status === HTTP_NOT_FOUND;
  check("RA-710e", ok,
    `anonymous ${anonymous.status}, non-operator ${nonOperator.status}, ` +
    `Host ${KERERU_HOST} ${tenantHost.status}` +
    (ok ? "" : `; ${clip(nonOperator.raw)} ${clip(tenantHost.raw)}`));
}

/** RA-710f: every guide's default set has its documented count and closes with CC.01. */
async function legF(): Promise<void> {
  const observed: string[] = [];
  let ok = true;
  for (const [guide, expected] of Object.entries(DEFAULT_COUNTS)) {
    const r = await call(bankPath(`guide=${guide}`), null, { cookie: OP_ADMIN.sessionId });
    const questionIds = ids(r);
    const good = r.status === HTTP_OK && questionIds.length === expected &&
      questionIds[questionIds.length - 1] === "CC.01";
    ok = ok && good;
    observed.push(`${guide}:${questionIds.length}${questionIds.at(-1) === "CC.01" ? "" : "/no-CC.01"}`);
  }
  check("RA-710f", ok, `counts ${observed.join(", ")}`);
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    console.log(`EBATT-710 seeded ${FIXTURES.map((f) => f.email).join(", ")}; BASE_URL=${BASE_URL}`);
    await legA();
    await legB();
    await legC();
    await legD();
    await legE();
    await legF();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-710: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-710: all legs passed");
}

function abort(err: unknown): void {
  console.error(`FAIL  RA-710 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

// Export + gate: the builder runs seed()/cleanup() against local D1, and a test may import this file.
if (process.argv[1]?.endsWith("verify-interview-bank.ts")) {
  main().catch(abort);
}
