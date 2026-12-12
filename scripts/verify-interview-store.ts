/**
 * EBATT-701 Sprint 5 §8.A Runtime Acceptance — GET|POST /api/v1/admin/interviews/cohorts on a real
 * preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated through 0101: `npm run verify -- interview-store`. Signs in by seeding two
 * users, two sessions and one `org_ebatt` owner membership directly, then creates every cohort
 * THROUGH the API under test and deletes every fixture cohort in `finally`. Kereru-host requests
 * use node:http (WHATWG fetch drops an explicit Host). Legs print `PASS  RA-701x` / `FAIL  RA-701x`;
 * exit 1 on any FAIL:
 *   RA-701a  OP_SUPER POSTs an invited A4 cohort → 201, open, aiEnabled false; GET lists it.
 *   RA-701b  a second open registration_users cohort → 409 registration_cohort_open; exactly one stays.
 *   RA-701c  NONOP_ADMIN (admin, no org_ebatt membership) is refused on GET and POST.
 *   RA-701d  no cookie → 401 on GET and POST.
 *   RA-701e  guide A9 and registration_users with A4 → 400 validation_error, no row written.
 *   RA-701f  OP_SUPER GET with Host: kereru.example → 404.
 *   RA-701g  local D1 holds the eleven interview_* tables and idx_interview_invitations_live.
 *
 * Does NOT prove: the API-key refusal (unit-tested), concurrent creates racing on the registration
 * guard (the single INSERT … WHERE NOT EXISTS statement is the guarantee; unit-tested sequentially),
 * or remote D1 state. No model is called.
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
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-701-probe", "x-forwarded-for": "127.0.0.1",
};
const NAME = SESSION_CONFIG.COOKIE_NAME;
const PATH = "/api/v1/admin/interviews/cohorts";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const INTERVIEW_TABLES = 11;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const OPERATOR_ONLY = "This action is limited to platform operator staff.";
const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
}

const OP_SUPER: Fixture = {
  id: "701e0000-0000-4000-8000-000000000001",
  email: "ra701-op-super@e2e.invalid",
  role: "super_admin",
  sessionId: "701e0000-0000-4000-8000-000000000001e2e701op",
};
const NONOP_ADMIN: Fixture = {
  id: "701e0000-0000-4000-8000-000000000002",
  email: "ra701-nonop-admin@e2e.invalid",
  role: "admin",
  sessionId: "701e0000-0000-4000-8000-000000000002e2e701nonop",
};
const FIXTURES = [OP_SUPER, NONOP_ADMIN];
const FIXTURE_IDS = FIXTURES.map((f) => f.id);
const FIXTURE_SESSIONS = FIXTURES.map((f) => f.sessionId);

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idList = (values: readonly string[]): string => values.map(lit).join(", ");
const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);

/** FK-safe: fixture cohorts first, then membership, sessions, users. */
function cleanup(): void {
  runSqlite(`DELETE FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)});
DELETE FROM memberships WHERE user_id IN (${idList(FIXTURE_IDS)});
DELETE FROM user_sessions WHERE id IN (${idList(FIXTURE_SESSIONS)});
DELETE FROM users WHERE id IN (${idList(FIXTURE_IDS)});`);
}

/** Seeds exactly what the probe needs: two users, their sessions, one org_ebatt owner membership. */
function seed(): void {
  cleanup();
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '701', 'active', 'ebatt', ${lit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(f.sessionId)}, ${lit(f.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`)
    .join("\n");
  runSqlite(`${users}
${sessions}
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(OP_SUPER.id)}, 'org_ebatt', 'owner', 'operator');`);
}

const interviewTables = (): string[] =>
  runSqlite("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'interview_%' ORDER BY name")
    .map((row) => String(row.name));

const hasInvitationsLiveIndex = (): boolean =>
  runSqlite(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_invitations_live'",
  ).length === 1;

/** Named abort before any leg, rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  if (interviewTables().length !== INTERVIEW_TABLES) {
    throw new Error(
      `local D1 holds ${interviewTables().length} interview_* tables, expected ${INTERVIEW_TABLES} — ` +
      `apply migrations through 0101 first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const foreignOpen = count(
    `SELECT COUNT(*) AS n FROM interview_cohorts WHERE kind = 'registration_users' AND status = 'open' ` +
    `AND created_by NOT IN (${idList(FIXTURE_IDS)})`,
  );
  if (foreignOpen !== 0) {
    throw new Error(
      `local D1 holds ${foreignOpen} open registration_users cohort(s) this probe did not create — ` +
      `close or delete them before running the probe (RA-701b counts open rows)`,
    );
  }
  const res = await probeFetch(`${BASE_URL}${PATH}`, {}, {
    timeoutMs: TIMEOUT_MS, label: "EBATT-701 preview reachability (hostless)",
  });
  if (res.status === HTTP_NOT_FOUND) {
    throw new Error(
      `GET ${PATH} answered 404, expected 401 — the preview was built without this route (stale build?)`,
    );
  }
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET ${PATH} answered ${res.status}, expected 401 — is the preview running?`);
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown; cookie?: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = `${NAME}=${opts.cookie}`;
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-701 ${method} ${path}` });
    return { status: r.status, json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method,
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
      req.destroy(new Error(`EBATT-701 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

const result = (r: HostResponse): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;
const error = (r: HostResponse): Record<string, unknown> => (r.json?.error ?? {}) as Record<string, unknown>;
const details = (r: HostResponse): Record<string, unknown> => (error(r).details ?? {}) as Record<string, unknown>;

/** RA-701a: operator staff create an invited cohort and read it back. */
async function legA(): Promise<string | null> {
  const created = await call(PATH, null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { kind: "invited", guideId: "A4", name: "RA-701 A4" },
  });
  const cohort = (result(created).cohort ?? {}) as Record<string, unknown>;
  const id = typeof cohort.id === "string" && cohort.id.length > 0 ? cohort.id : null;
  const list = await call(PATH, null, { cookie: OP_SUPER.sessionId });
  const cohorts = (result(list).cohorts as Record<string, unknown>[] | undefined) ?? [];
  const listed = id !== null && cohorts.some((row) => row.id === id);
  const ok = created.status === HTTP_CREATED && id !== null &&
    cohort.guideId === "A4" && cohort.status === "open" && cohort.aiEnabled === false &&
    list.status === HTTP_OK && listed;
  check("RA-701a", ok,
    `POST ${created.status}, id=${String(id)}, guideId=${String(cohort.guideId)}, ` +
    `status=${String(cohort.status)}, aiEnabled=${String(cohort.aiEnabled)}, GET ${list.status}, listed=${listed}` +
    (created.status === HTTP_CREATED ? "" : `; ${clip(created.raw)}`));
  return id;
}

/** RA-701b: a second open registration_users cohort is refused; exactly one row stays. */
async function legB(): Promise<void> {
  const body = { kind: "registration_users", guideId: "NS", name: "RA-701 reg" };
  const first = await call(PATH, null, { method: "POST", cookie: OP_SUPER.sessionId, body });
  const second = await call(PATH, null, { method: "POST", cookie: OP_SUPER.sessionId, body });
  const open = count(
    "SELECT COUNT(*) AS n FROM interview_cohorts WHERE kind = 'registration_users' AND status = 'open'",
  );
  const ok = first.status === HTTP_CREATED && second.status === HTTP_CONFLICT &&
    details(second).code === "registration_cohort_open" && open === 1;
  check("RA-701b", ok,
    `first POST ${first.status}, second POST ${second.status}, ` +
    `code=${String(details(second).code)}, open registration_users rows=${open}` +
    (second.status === HTTP_CONFLICT ? "" : `; ${clip(second.raw)}`));
}

/** RA-701c: an admin outside org_ebatt is refused on both methods and writes nothing. */
async function legC(): Promise<void> {
  const get = await call(PATH, null, { cookie: NONOP_ADMIN.sessionId });
  const post = await call(PATH, null, {
    method: "POST", cookie: NONOP_ADMIN.sessionId,
    body: { kind: "invited", guideId: "A4", name: "RA-701 nonop" },
  });
  const written = count(
    `SELECT COUNT(*) AS n FROM interview_cohorts WHERE created_by = ${lit(NONOP_ADMIN.id)}`,
  );
  const refused = (r: HostResponse): boolean =>
    r.status === HTTP_FORBIDDEN && error(r).message === OPERATOR_ONLY;
  const ok = refused(get) && refused(post) && written === 0;
  check("RA-701c", ok,
    `GET ${get.status} (${String(error(get).message)}), POST ${post.status} ` +
    `(${String(error(post).message)}), rows created=${written}` +
    (refused(get) && refused(post) ? "" : `; ${clip(get.raw)} ${clip(post.raw)}`));
}

/** RA-701d: an anonymous caller gets 401 on both methods. */
async function legD(): Promise<void> {
  const get = await call(PATH, null);
  const post = await call(PATH, null, {
    method: "POST", body: { kind: "invited", guideId: "A4", name: "RA-701 anon" },
  });
  const ok = get.status === HTTP_UNAUTHORIZED && post.status === HTTP_UNAUTHORIZED;
  check("RA-701d", ok, `GET ${get.status}, POST ${post.status}` +
    (ok ? "" : `; ${clip(get.raw)} ${clip(post.raw)}`));
}

/** RA-701e: invalid guides are refused by Zod before any write. */
async function legE(): Promise<void> {
  const before = count(
    `SELECT COUNT(*) AS n FROM interview_cohorts WHERE created_by = ${lit(OP_SUPER.id)}`,
  );
  const badGuide = await call(PATH, null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { kind: "invited", guideId: "A9", name: "RA-701 bad guide" },
  });
  const badRegistrationGuide = await call(PATH, null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { kind: "registration_users", guideId: "A4", name: "RA-701 bad registration guide" },
  });
  const after = count(
    `SELECT COUNT(*) AS n FROM interview_cohorts WHERE created_by = ${lit(OP_SUPER.id)}`,
  );
  const refused = (r: HostResponse): boolean =>
    r.status === HTTP_BAD_REQUEST && error(r).type === "validation_error";
  const ok = refused(badGuide) && refused(badRegistrationGuide) && before === after;
  check("RA-701e", ok,
    `A9 POST ${badGuide.status}, registration_users/A4 POST ${badRegistrationGuide.status}, ` +
    `rows ${before}→${after}` +
    (ok ? "" : `; ${clip(badGuide.raw)} ${clip(badRegistrationGuide.raw)}`));
}

/** RA-701f: the same call on the Kereru Power host is a 404 (home-site-only route). */
async function legF(): Promise<void> {
  const res = await call(PATH, KERERU_HOST, { cookie: OP_SUPER.sessionId });
  check("RA-701f", res.status === HTTP_NOT_FOUND,
    `Host ${KERERU_HOST} GET ${res.status}` + (res.status === HTTP_NOT_FOUND ? "" : `; ${clip(res.raw)}`));
}

/** RA-701g: both migrations are applied under wrangler (eleven tables and the live index). */
function legG(): void {
  const tables = interviewTables();
  const index = hasInvitationsLiveIndex();
  check("RA-701g", tables.length === INTERVIEW_TABLES && index,
    `${tables.length} interview_* tables (${tables.join(", ")}), ` +
    `idx_interview_invitations_live=${index}`);
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    console.log(`EBATT-701 seeded OP_SUPER ${OP_SUPER.email} and NONOP_ADMIN ${NONOP_ADMIN.email}; BASE_URL=${BASE_URL}`);
    await legA();
    await legB();
    await legC();
    await legD();
    await legE();
    await legF();
    legG();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-701: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-701: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-701 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
