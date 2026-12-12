/**
 * EBATT-705 Sprint 3–4 §8.A Runtime Acceptance — GET|POST|DELETE
 * /api/v1/admin/interviews/cohorts/[id]/gate and GET|PATCH /api/v1/admin/interviews/cohorts/[id]
 * on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated through 0101: `npm run verify -- interview-gate`. Seeds three users, three
 * sessions and two `org_ebatt` owner memberships directly (OP_SUPER, OP_ADMIN; NONOP_ADMIN has
 * none), creates its cohort THROUGH the EBATT-701 POST /api/v1/admin/interviews/cohorts route and
 * deletes every fixture gate confirmation and cohort in `finally`. Kereru-host requests use
 * node:http (WHATWG fetch drops an explicit Host). Legs print `PASS  RA-705x` / `FAIL  RA-705x`;
 * exit 1 on any FAIL:
 *   RA-705a  OP_ADMIN GETs the gate: A4-gate@1 with contentStatus draft, four items, consent@2
 *            approved, gate unconfirmed (never_confirmed).
 *   RA-705b  OP_SUPER POST missing G-4 → 400 gate_items_missing naming G-4; 0 rows.
 *   RA-705c  OP_ADMIN POST → 403 super_admin; NONOP_ADMIN GET → 403 operator staff; 0 rows.
 *   RA-705d  OP_SUPER POST all four → 200 confirmed; GET agrees; the row holds who/when/items/versions.
 *   RA-705e  a second POST → 409 gate_already_confirmed; a stale version → 409 gate_version_changed; 1 row.
 *   RA-705f  OP_ADMIN DELETE → 403; DELETE without a reason → 400; OP_SUPER DELETE → 200; GET revoked;
 *            the row is kept with revoked_at/revoked_by/revoke_reason and unchanged items_json.
 *   RA-705g  no cookie → 401; Host: kereru.example → 404; unknown cohort → 404 cohort_not_found.
 *   RA-705h  the first row's revoked_at is pinned to a FIXED timestamp (A2: datetime('now') is
 *            second-resolution, so the clock cannot prove a revocation leaves an earlier row alone);
 *            OP_SUPER POST all four → 200; OP_ADMIN GET the cohort → 200 confirmed; OP_SUPER DELETE
 *            { reason: "RA-705h second revoke" } → 200 revokedCount 1; GET → 200 revoked; D1 holds
 *            2 rows, the first unchanged at the pinned timestamp, the second revoked by this DELETE.
 *   RA-705i  OP_ADMIN PATCH { aiEnabled: true } → 200; GET → 200 cohort.aiEnabled true; D1 ai_enabled = 1.
 *   RA-705j  OP_ADMIN PATCH { guideId: "A3" } → 400 with guide_id still A4; NONOP_ADMIN PATCH → 403;
 *            OP_ADMIN PATCH { status: "closed" } → 200 and D1 status closed.
 *
 * Does NOT prove: the API-key refusal (unit-tested), two concurrent super_admin confirmations (the
 * single INSERT … WHERE NOT EXISTS is the guarantee; unit-tested sequentially), un-confirmation by a
 * content version change (Sprint 1 case 12), or remote D1 state. No model is called.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const NAME = SESSION_CONFIG.COOKIE_NAME;
const PATH = "/api/v1/admin/interviews/cohorts";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-705-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const OPERATOR_ONLY = "This action is limited to platform operator staff.";
const SUPER_ADMIN_ONLY = "This action requires super_admin role. Your current role is admin.";
const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
  operatorStaff: boolean;
}

const OP_SUPER: Fixture = {
  id: "705e0000-0000-4000-8000-000000000001",
  email: "ra705-op-super@e2e.invalid",
  role: "super_admin",
  sessionId: "705e0000-0000-4000-8000-000000000001e2e705sup",
  operatorStaff: true,
};
const OP_ADMIN: Fixture = {
  id: "705e0000-0000-4000-8000-000000000002",
  email: "ra705-op-admin@e2e.invalid",
  role: "admin",
  sessionId: "705e0000-0000-4000-8000-000000000002e2e705adm",
  operatorStaff: true,
};
const NONOP_ADMIN: Fixture = {
  id: "705e0000-0000-4000-8000-000000000003",
  email: "ra705-nonop-admin@e2e.invalid",
  role: "admin",
  sessionId: "705e0000-0000-4000-8000-000000000003e2e705non",
  operatorStaff: false,
};
const FIXTURES = [OP_SUPER, OP_ADMIN, NONOP_ADMIN];
const FIXTURE_IDS = FIXTURES.map((f) => f.id);
const FIXTURE_SESSIONS = FIXTURES.map((f) => f.sessionId);
const COHORT_NAME = "RA-705 A4";
const ALL_ITEMS = ["G-1", "G-2", "G-3", "G-4"] as const;
const SECOND_REVOKE_REASON = "RA-705h second revoke";
const FIRST_REVOKE_REASON = "RA-705 revoke";
/** A2: a fixed timestamp, never datetime('now'), so a rewrite of the first row cannot pass. */
const FIXED_REVOKED_AT = "2000-01-01 00:00:00";

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idList = (values: readonly string[]): string => values.map(lit).join(", ");
const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);

/** FK-safe: the fixtures' gate rows and cohorts first, then membership, sessions, users. */
function cleanup(): void {
  runSqlite(`DELETE FROM interview_gate_confirmations
WHERE cohort_id IN (SELECT id FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)}));
DELETE FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)});
DELETE FROM memberships WHERE user_id IN (${idList(FIXTURE_IDS)});
DELETE FROM user_sessions WHERE id IN (${idList(FIXTURE_SESSIONS)});
DELETE FROM users WHERE id IN (${idList(FIXTURE_IDS)});`);
}

/** Seeds exactly what the probe needs: three users, their sessions, two org_ebatt owner rows. */
function seed(): void {
  cleanup();
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(f.id)}, ${lit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '705', 'active', 'ebatt', ${lit(f.role)});`).join("\n");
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

/** The probe's own gate rows (never another spec's). */
const gateRows = (cohortId: string): number =>
  count(`SELECT COUNT(*) AS n FROM interview_gate_confirmations WHERE cohort_id = ${lit(cohortId)}`);

interface GateRow {
  confirmed_by: string; confirmed_at: string | null; items_json: string | null;
  checklist_version: string; consent_text_version: string; revoked_at: string | null;
  revoked_by: string | null; revoke_reason: string | null;
}

const latestGateRow = (cohortId: string): GateRow | null => {
  const row = runSqlite(`SELECT confirmed_by, confirmed_at, items_json, checklist_version,
  consent_text_version, revoked_at, revoked_by, revoke_reason
FROM interview_gate_confirmations WHERE cohort_id = ${lit(cohortId)}
ORDER BY confirmed_at DESC, rowid DESC LIMIT 1`)[0];
  return row ? (row as unknown as GateRow) : null;
};

/** The cohort's first-written confirmation id (A2's "the first row"). */
const oldestGateRowId = (cohortId: string): string | null => {
  const row = runSqlite(`SELECT id FROM interview_gate_confirmations
WHERE cohort_id = ${lit(cohortId)} ORDER BY confirmed_at ASC, rowid ASC LIMIT 1`)[0];
  return typeof row?.id === "string" ? row.id : null;
};

interface GateHistoryRow {
  id: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

/** Every confirmation of the cohort in insertion order; index 0 is the first row (A2). */
const gateHistory = (cohortId: string): GateHistoryRow[] =>
  runSqlite(`SELECT id, revoked_at, revoked_by, revoke_reason FROM interview_gate_confirmations
WHERE cohort_id = ${lit(cohortId)} ORDER BY confirmed_at ASC, rowid ASC`) as unknown as GateHistoryRow[];

/**
 * A2: pins the first row's revoked_at to a fixed value. The timestamp is a SQL literal (lit() rejects
 * a space and a colon by design); only the probe-created id is interpolated.
 */
function pinRevokedAt(id: string): void {
  runSqlite(`UPDATE interview_gate_confirmations SET revoked_at = '${FIXED_REVOKED_AT}' WHERE id = ${lit(id)}`);
}

/** One cohort column; the names are literals at every call site. */
function cohortValue(cohortId: string, column: "ai_enabled" | "guide_id" | "status"): unknown {
  return runSqlite(`SELECT ${column} FROM interview_cohorts WHERE id = ${lit(cohortId)}`)[0]?.[column];
}

/** Named abort before any leg, rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  const tables = runSqlite(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'interview_gate_confirmations'",
  );
  if (tables.length !== 1) {
    throw new Error(
      `local D1 has no interview_gate_confirmations table — apply migrations through 0101 first ` +
      `(\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const res = await probeFetch(`${BASE_URL}${PATH}/icoh_ra705_missing/gate`, {}, {
    timeoutMs: TIMEOUT_MS, label: "EBATT-705 preview reachability (hostless)",
  });
  if (res.status === HTTP_NOT_FOUND) {
    throw new Error(
      `GET ${PATH}/icoh_ra705_missing/gate answered 404, expected 401 — the preview was built ` +
      `without the gate route (stale build?)`,
    );
  }
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${PATH}/icoh_ra705_missing/gate answered ${res.status}, expected 401 — ` +
      `is the preview running?`,
    );
  }
  const cohortRes = await probeFetch(`${BASE_URL}${PATH}/icoh_ra705_missing`, {}, {
    timeoutMs: TIMEOUT_MS, label: "EBATT-705 cohort route reachability (hostless)",
  });
  if (cohortRes.status === HTTP_NOT_FOUND) {
    throw new Error(
      `GET ${PATH}/icoh_ra705_missing answered 404, expected 401 — the preview was built without ` +
      `this sprint's single-cohort route (stale build?)`,
    );
  }
  if (cohortRes.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${PATH}/icoh_ra705_missing answered ${cohortRes.status}, expected 401 — ` +
      `is the preview running?`,
    );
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
      { timeoutMs: TIMEOUT_MS, label: `EBATT-705 ${method} ${path}` });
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
      req.destroy(new Error(`EBATT-705 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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

const gateOf = (r: HostResponse): Record<string, unknown> =>
  (result(r).gate ?? {}) as Record<string, unknown>;
const cohortOf = (r: HostResponse): Record<string, unknown> =>
  (result(r).cohort ?? {}) as Record<string, unknown>;
const gatePath = (cohortId: string): string => `${PATH}/${cohortId}/gate`;
const cohortPath = (cohortId: string): string => `${PATH}/${cohortId}`;

/** Creates the cohort under test through EBATT-701's POST /cohorts (no direct INSERT). */
async function createCohort(): Promise<string> {
  const created = await call(PATH, null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { kind: "invited", guideId: "A4", name: COHORT_NAME },
  });
  const cohort = (result(created).cohort ?? {}) as Record<string, unknown>;
  const id = typeof cohort.id === "string" && cohort.id.length > 0 ? cohort.id : null;
  if (created.status !== HTTP_CREATED || id === null) {
    throw new Error(
      `POST ${PATH} answered ${created.status}, expected a 201 with a cohort id: ${clip(created.raw)}`,
    );
  }
  return id;
}

/** RA-705a: operator staff read the derived gate, the A4 checklist and the consent draft. */
async function legA(cohortId: string): Promise<void> {
  const res = await call(gatePath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const checklist = (result(res).checklist ?? {}) as Record<string, unknown>;
  const items = (checklist.items as Record<string, unknown>[] | undefined) ?? [];
  const itemIds = items.map((item) => String(item.id));
  const reasonsGiven = items.every((item) => typeof item.reason === "string" && item.reason.length > 0);
  const consentText = (result(res).consentText ?? {}) as Record<string, unknown>;
  const gate = gateOf(res);
  const idsMatch = JSON.stringify(itemIds) === JSON.stringify(ALL_ITEMS);
  const ok = res.status === HTTP_OK && checklist.version === "A4-gate@1" &&
    checklist.contentStatus === "draft" && idsMatch && reasonsGiven &&
    consentText.version === INTERVIEW_ACTIVE_CONSENT_VERSION && consentText.legalStatus === "approved" &&
    gate.confirmed === false && gate.reason === "never_confirmed";
  check("RA-705a", ok,
    `GET ${res.status}, version=${String(checklist.version)}, contentStatus=${String(checklist.contentStatus)}, ` +
    `items=[${itemIds.join(",")}], reasons=${reasonsGiven}, consent=${String(consentText.version)}/` +
    `${String(consentText.legalStatus)}, confirmed=${String(gate.confirmed)}, reason=${String(gate.reason)}` +
    (ok ? "" : `; ${clip(res.raw)}`));
}

/** RA-705b: a confirmation that leaves G-4 unticked is refused with the item named; no row. */
async function legB(cohortId: string): Promise<void> {
  const res = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { tickedItemIds: ["G-1", "G-2", "G-3"], checklistVersion: "A4-gate@1", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const rows = gateRows(cohortId);
  const missing = (details(res).missingItemIds as string[] | undefined) ?? [];
  const ok = res.status === HTTP_BAD_REQUEST &&
    String(error(res).message ?? "").includes("G-4") &&
    details(res).code === "gate_items_missing" &&
    JSON.stringify(missing) === JSON.stringify(["G-4"]) && rows === 0;
  check("RA-705b", ok,
    `POST ${res.status} (${String(error(res).message)}), code=${String(details(res).code)}, ` +
    `missing=[${missing.join(",")}], rows=${rows}` + (ok ? "" : `; ${clip(res.raw)}`));
}

/** RA-705c: gate writes need super_admin and operator staff; neither refusal writes a row. */
async function legC(cohortId: string): Promise<void> {
  const adminPost = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_ADMIN.sessionId,
    body: { tickedItemIds: [...ALL_ITEMS], checklistVersion: "A4-gate@1", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const nonOpGet = await call(gatePath(cohortId), null, { cookie: NONOP_ADMIN.sessionId });
  const rows = gateRows(cohortId);
  const ok = adminPost.status === HTTP_FORBIDDEN && error(adminPost).message === SUPER_ADMIN_ONLY &&
    nonOpGet.status === HTTP_FORBIDDEN && error(nonOpGet).message === OPERATOR_ONLY && rows === 0;
  check("RA-705c", ok,
    `OP_ADMIN POST ${adminPost.status} (${String(error(adminPost).message)}), ` +
    `NONOP_ADMIN GET ${nonOpGet.status} (${String(error(nonOpGet).message)}), rows=${rows}` +
    (ok ? "" : `; ${clip(adminPost.raw)} ${clip(nonOpGet.raw)}`));
}

/** RA-705d: a super_admin confirms; GET agrees and the row records who, when, what and the versions. */
async function legD(cohortId: string): Promise<void> {
  const posted = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { tickedItemIds: [...ALL_ITEMS], checklistVersion: "A4-gate@1", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const fetched = await call(gatePath(cohortId), null, { cookie: OP_SUPER.sessionId });
  const row = latestGateRow(cohortId);
  const items = row?.items_json === null || row?.items_json === undefined ? [] : JSON.parse(row.items_json) as string[];
  const ok = posted.status === HTTP_OK && gateOf(posted).confirmed === true &&
    fetched.status === HTTP_OK && gateOf(fetched).confirmed === true &&
    row !== null && row.confirmed_by === OP_SUPER.id && row.confirmed_at !== null &&
    JSON.stringify(items) === JSON.stringify(ALL_ITEMS) &&
    row.checklist_version === "A4-gate@1" && row.consent_text_version === INTERVIEW_ACTIVE_CONSENT_VERSION &&
    row.revoked_at === null;
  check("RA-705d", ok,
    `POST ${posted.status}, GET ${fetched.status}, confirmed=${String(gateOf(fetched).confirmed)}, ` +
    `confirmed_by=${String(row?.confirmed_by)}, confirmed_at=${String(row?.confirmed_at)}, ` +
    `items=${row?.items_json ?? "null"}, versions=${String(row?.checklist_version)}/` +
    `${String(row?.consent_text_version)}, revoked_at=${String(row?.revoked_at)}` +
    (ok ? "" : `; ${clip(posted.raw)} ${clip(fetched.raw)}`));
}

/** RA-705e: a second confirmation and a stale version are both 409s; exactly one row stands. */
async function legE(cohortId: string): Promise<void> {
  const again = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { tickedItemIds: [...ALL_ITEMS], checklistVersion: "A4-gate@1", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const stale = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { tickedItemIds: [...ALL_ITEMS], checklistVersion: "A4-gate@0", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const rows = gateRows(cohortId);
  const versions = details(stale);
  const ok = again.status === HTTP_CONFLICT && details(again).code === "gate_already_confirmed" &&
    stale.status === HTTP_CONFLICT && versions.code === "gate_version_changed" &&
    versions.checklistVersion === "A4-gate@1" && versions.consentTextVersion === INTERVIEW_ACTIVE_CONSENT_VERSION &&
    rows === 1;
  check("RA-705e", ok,
    `repeat POST ${again.status} (${String(details(again).code)}), stale POST ${stale.status} ` +
    `(${String(versions.code)} → ${String(versions.checklistVersion)}/${String(versions.consentTextVersion)}), ` +
    `rows=${rows}` + (ok ? "" : `; ${clip(again.raw)} ${clip(stale.raw)}`));
}

/** RA-705f: revoking needs super_admin and a reason; the row is kept and gains the revoked_* fields. */
async function legF(cohortId: string): Promise<void> {
  const adminDelete = await call(gatePath(cohortId), null, {
    method: "DELETE", cookie: OP_ADMIN.sessionId, body: { reason: "RA-705 revoke" },
  });
  const noReason = await call(gatePath(cohortId), null, {
    method: "DELETE", cookie: OP_SUPER.sessionId, body: {},
  });
  const revoked = await call(gatePath(cohortId), null, {
    method: "DELETE", cookie: OP_SUPER.sessionId, body: { reason: "RA-705 revoke" },
  });
  const fetched = await call(gatePath(cohortId), null, { cookie: OP_SUPER.sessionId });
  const row = latestGateRow(cohortId);
  const gate = gateOf(fetched);
  const itemsBefore = JSON.stringify(ALL_ITEMS);
  const ok = adminDelete.status === HTTP_FORBIDDEN && noReason.status === HTTP_BAD_REQUEST &&
    revoked.status === HTTP_OK && result(revoked).revokedCount === 1 &&
    fetched.status === HTTP_OK && gate.confirmed === false && gate.reason === "revoked" &&
    gateRows(cohortId) === 1 && row !== null && row.revoked_at !== null &&
    row.revoked_by === OP_SUPER.id && row.revoke_reason === "RA-705 revoke" &&
    JSON.stringify(JSON.parse(row.items_json ?? "[]")) === itemsBefore;
  check("RA-705f", ok,
    `OP_ADMIN DELETE ${adminDelete.status}, no-reason DELETE ${noReason.status}, ` +
    `OP_SUPER DELETE ${revoked.status} revokedCount=${String(result(revoked).revokedCount)}, ` +
    `GET confirmed=${String(gate.confirmed)}/${String(gate.reason)}, rows=${gateRows(cohortId)}, ` +
    `revoked_by=${String(row?.revoked_by)}, reason=${String(row?.revoke_reason)}, ` +
    `items=${row?.items_json ?? "null"}` +
    (ok ? "" : `; ${clip(adminDelete.raw)} ${clip(noReason.raw)} ${clip(revoked.raw)}`));
}

/** RA-705g: anonymous, Kereru-host and unknown-cohort reads are refused. */
async function legG(cohortId: string): Promise<void> {
  const anonymous = await call(gatePath(cohortId), null);
  const kereru = await call(gatePath(cohortId), KERERU_HOST, { cookie: OP_SUPER.sessionId });
  const unknown = await call(gatePath("icoh_does_not_exist"), null, { cookie: OP_SUPER.sessionId });
  const ok = anonymous.status === HTTP_UNAUTHORIZED && kereru.status === HTTP_NOT_FOUND &&
    unknown.status === HTTP_NOT_FOUND && details(unknown).code === "cohort_not_found";
  check("RA-705g", ok,
    `anonymous GET ${anonymous.status}, Host ${KERERU_HOST} GET ${kereru.status}, ` +
    `unknown cohort GET ${unknown.status} (${String(details(unknown).code)})` +
    (ok ? "" : `; ${clip(anonymous.raw)} ${clip(kereru.raw)} ${clip(unknown.raw)}`));
}

/**
 * RA-705h (A2): confirm again, read the cohort route, revoke again, and prove the first row's pinned
 * timestamp, revoker and reason are untouched — a revocation must never rewrite an earlier row.
 */
async function legH(cohortId: string): Promise<void> {
  const firstId = oldestGateRowId(cohortId);
  if (firstId === null) {
    check("RA-705h", false, "no first gate row to pin — RA-705d/RA-705f did not leave one");
    return;
  }
  pinRevokedAt(firstId);
  const posted = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: { tickedItemIds: [...ALL_ITEMS], checklistVersion: "A4-gate@1", consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION },
  });
  const confirmed = await call(cohortPath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const revoked = await call(gatePath(cohortId), null, {
    method: "DELETE", cookie: OP_SUPER.sessionId, body: { reason: SECOND_REVOKE_REASON },
  });
  const after = await call(cohortPath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const history = gateHistory(cohortId);
  const first = history[0];
  const second = history[1];
  const ok = posted.status === HTTP_OK && gateOf(posted).confirmed === true &&
    confirmed.status === HTTP_OK && gateOf(confirmed).confirmed === true &&
    revoked.status === HTTP_OK && result(revoked).revokedCount === 1 &&
    after.status === HTTP_OK && gateOf(after).confirmed === false && gateOf(after).reason === "revoked" &&
    history.length === 2 && first?.id === firstId && first.revoked_at === FIXED_REVOKED_AT &&
    first.revoked_by === OP_SUPER.id && first.revoke_reason === FIRST_REVOKE_REASON &&
    second !== undefined && second.revoked_at !== null && second.revoked_by === OP_SUPER.id &&
    second.revoke_reason === SECOND_REVOKE_REASON;
  check("RA-705h", ok,
    `POST ${posted.status}, GET confirmed=${String(gateOf(confirmed).confirmed)}, ` +
    `DELETE ${revoked.status} revokedCount=${String(result(revoked).revokedCount)}, ` +
    `GET after confirmed=${String(gateOf(after).confirmed)}/${String(gateOf(after).reason)}, ` +
    `rows=${history.length}, first=${String(first?.revoked_at)}/${String(first?.revoked_by)}/` +
    `${String(first?.revoke_reason)}, second=${String(second?.revoked_at)}/${String(second?.revoked_by)}/` +
    `${String(second?.revoke_reason)}` +
    (ok ? "" : `; ${clip(posted.raw)} ${clip(confirmed.raw)} ${clip(revoked.raw)} ${clip(after.raw)}`));
}

/** RA-705i: an operator admin patches the AI flag; GET and D1 both report it on. */
async function legI(cohortId: string): Promise<void> {
  const patched = await call(cohortPath(cohortId), null, {
    method: "PATCH", cookie: OP_ADMIN.sessionId, body: { aiEnabled: true },
  });
  const fetched = await call(cohortPath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const aiEnabledInDb = Number(cohortValue(cohortId, "ai_enabled"));
  const ok = patched.status === HTTP_OK && cohortOf(patched).aiEnabled === true &&
    fetched.status === HTTP_OK && cohortOf(fetched).aiEnabled === true && aiEnabledInDb === 1;
  check("RA-705i", ok,
    `PATCH ${patched.status} aiEnabled=${String(cohortOf(patched).aiEnabled)}, ` +
    `GET ${fetched.status} aiEnabled=${String(cohortOf(fetched).aiEnabled)}, D1 ai_enabled=${aiEnabledInDb}` +
    (ok ? "" : `; ${clip(patched.raw)} ${clip(fetched.raw)}`));
}

/** RA-705j: guideId is immutable, the PATCH needs operator staff, and an operator admin can close the cohort. */
async function legJ(cohortId: string): Promise<void> {
  const guide = await call(cohortPath(cohortId), null, {
    method: "PATCH", cookie: OP_ADMIN.sessionId, body: { guideId: "A3" },
  });
  const guideInDb = String(cohortValue(cohortId, "guide_id"));
  const nonOp = await call(cohortPath(cohortId), null, {
    method: "PATCH", cookie: NONOP_ADMIN.sessionId, body: { name: "x" },
  });
  const closed = await call(cohortPath(cohortId), null, {
    method: "PATCH", cookie: OP_ADMIN.sessionId, body: { status: "closed" },
  });
  const statusInDb = String(cohortValue(cohortId, "status"));
  const ok = guide.status === HTTP_BAD_REQUEST && guideInDb === "A4" &&
    nonOp.status === HTTP_FORBIDDEN && error(nonOp).message === OPERATOR_ONLY &&
    closed.status === HTTP_OK && cohortOf(closed).status === "closed" && statusInDb === "closed";
  check("RA-705j", ok,
    `guideId PATCH ${guide.status} (guide_id=${guideInDb}), NONOP PATCH ${nonOp.status} ` +
    `(${String(error(nonOp).message)}), close PATCH ${closed.status} ` +
    `(status=${String(cohortOf(closed).status)}, D1 ${statusInDb})` +
    (ok ? "" : `; ${clip(guide.raw)} ${clip(nonOp.raw)} ${clip(closed.raw)}`));
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    const cohortId = await createCohort();
    console.log(`EBATT-705 seeded ${FIXTURES.map((f) => f.email).join(", ")}; cohort ${cohortId}; BASE_URL=${BASE_URL}`);
    await legA(cohortId);
    await legB(cohortId);
    await legC(cohortId);
    await legD(cohortId);
    await legE(cohortId);
    await legF(cohortId);
    await legG(cohortId);
    await legH(cohortId);
    await legI(cohortId);
    await legJ(cohortId);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-705: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-705: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-705 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
