/**
 * EBATT-707 Sprint 3 §8.A Runtime Acceptance — POST /api/v1/admin/interviews/invitations/[id]/send
 * and DELETE /api/v1/admin/interviews/invitations/[id] on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated through 0101: `npm run verify -- interview-gated-send`. Seeds three users,
 * three sessions and two `org_ebatt` owner memberships directly (OP_SUPER, OP_ADMIN; NONOP_ADMIN
 * has none), creates its cohorts THROUGH the EBATT-701 POST /api/v1/admin/interviews/cohorts route
 * and its invitations through EBATT-707's own POST, and deletes every fixture invitation, gate
 * confirmation and cohort in `finally`. Kereru-host requests use node:http (WHATWG fetch drops an
 * explicit Host). Legs print `PASS  RA-707x` / `FAIL  RA-707x`; exit 1 on any FAIL:
 *   RA-707a  OP_ADMIN POSTs two invitations (ra707-a@, ra707-b@, installer) to a new invited A4
 *            cohort → 201; GET → 200 listing both draft; D1 agrees.
 *   RA-707b  a second invited A4 cohort; POST ra707-a@ to it → 409 invitation_exists naming the
 *            address; D1 keeps exactly 1 row for it.
 *   RA-707c  OP_ADMIN sends invitation A while the gate is unconfirmed → 409 gate_unconfirmed;
 *            D1: draft, gate_confirmation_id NULL, send_attempts 0.
 *   RA-707d  OP_SUPER confirms the gate (versions read from GET gate) → 200; OP_ADMIN sends A → 200
 *            with emailSent a boolean; D1 status is `sent` iff emailSent is true (else
 *            `send_failed`), gate_confirmation_id is that confirmation, send_attempts 1.
 *            A5: if emailSent is true and RA_ALLOW_REAL_SEND is not "1" the leg FAILS — the preview
 *            must carry an unset or `test-dummy` RESEND_API_KEY.
 *   RA-707e  OP_SUPER DELETEs the gate → 200; sending B (still draft) → 409 gate_unconfirmed;
 *            D1: B draft with no confirmation and 0 attempts; A keeps RA-707d's status.
 *   RA-707f  OP_ADMIN DELETEs invitation B → 200 revoked; sending B → 409 invitation_not_sendable;
 *            POSTing ra707-b@ to the second cohort → 201 (the address is free); D1 says revoked.
 *   RA-707g  send A with no cookie → 401; NONOP_ADMIN → 403 operator staff; Host kereru.example → 404;
 *            unknown invitation id → 404 invitation_not_found; A's send_attempts unchanged.
 *
 * Does NOT prove: real delivery (the CI key is a dummy), the API-key refusal and the
 * registration-cohort refusal (unit-tested), the stale-`sending` reclaim and two concurrent claims
 * (SQLite-tested; the single guarded UPDATE is the guarantee), or remote D1 state. No model is
 * called.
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
const COHORTS_PATH = "/api/v1/admin/interviews/cohorts";
const INVITATIONS_PATH = "/api/v1/admin/interviews/invitations";
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-707-probe", "x-forwarded-for": "127.0.0.1",
};
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 300;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const OPERATOR_ONLY = "This action is limited to platform operator staff.";
const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const ADDRESS_A = "ra707-a@e2e.invalid";
const ADDRESS_B = "ra707-b@e2e.invalid";
const COHORT_NAME = "RA-707 A4";

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
  operatorStaff: boolean;
}

const OP_SUPER: Fixture = {
  id: "707e0000-0000-4000-8000-000000000001",
  email: "ra707-op-super@e2e.invalid",
  role: "super_admin",
  sessionId: "707e0000-0000-4000-8000-000000000001e2e707sup",
  operatorStaff: true,
};
const OP_ADMIN: Fixture = {
  id: "707e0000-0000-4000-8000-000000000002",
  email: "ra707-op-admin@e2e.invalid",
  role: "admin",
  sessionId: "707e0000-0000-4000-8000-000000000002e2e707adm",
  operatorStaff: true,
};
const NONOP_ADMIN: Fixture = {
  id: "707e0000-0000-4000-8000-000000000003",
  email: "ra707-nonop-admin@e2e.invalid",
  role: "admin",
  sessionId: "707e0000-0000-4000-8000-000000000003e2e707non",
  operatorStaff: false,
};
const FIXTURES = [OP_SUPER, OP_ADMIN, NONOP_ADMIN];
const FIXTURE_IDS = FIXTURES.map((f) => f.id);
const FIXTURE_SESSIONS = FIXTURES.map((f) => f.sessionId);

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

const idList = (values: readonly string[]): string => values.map(lit).join(", ");
const count = (sql: string): number => Number(runSqlite(sql)[0]?.n ?? -1);

/** FK-safe: fixture invitations (by cohort or fixture address), gate rows, cohorts, then users. */
function cleanup(): void {
  runSqlite(`DELETE FROM interview_invitations
WHERE cohort_id IN (SELECT id FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)}))
   OR email LIKE 'ra707-%@e2e.invalid';
DELETE FROM interview_gate_confirmations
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
   'RA', '707', 'active', 'ebatt', ${lit(f.role)});`).join("\n");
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

/** One invitation column; the names are literals at every call site. */
function invitationValue(
  id: string, column: "status" | "gate_confirmation_id" | "send_attempts" | "sent_at",
): unknown {
  return runSqlite(`SELECT ${column} FROM interview_invitations WHERE id = ${lit(id)}`)[0]?.[column];
}

const rowsForAddress = (email: string): number =>
  count(`SELECT COUNT(*) AS n FROM interview_invitations WHERE email = ${lit(email)}`);

/** Named abort before any leg, rather than every leg misreporting a missing preview/migration. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table'
    AND name IN ('interview_cohorts', 'interview_invitations', 'interview_gate_confirmations')`);
  if (tables.length !== 3) {
    throw new Error(
      `local D1 is missing an interview table — apply migrations through 0101 first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const res = await probeFetch(`${BASE_URL}${INVITATIONS_PATH}/iinv_ra707_missing/send`, {
    method: "POST", headers: CLIENT_HEADERS,
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-707 send route reachability (hostless)" });
  if (res.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous POST ${INVITATIONS_PATH}/iinv_ra707_missing/send answered 404, expected 401 — the ` +
      `preview was built without this sprint's send route (stale build?)`,
    );
  }
  if (res.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous POST ${INVITATIONS_PATH}/iinv_ra707_missing/send answered ${res.status}, expected ` +
      `401 — is the preview running?`,
    );
  }
}

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions {
  method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, ...opts.headers, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = `${NAME}=${opts.cookie}`;
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-707 ${method} ${path}` });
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
      req.destroy(new Error(`EBATT-707 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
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
const gateOf = (r: HostResponse): Record<string, unknown> => (result(r).gate ?? {}) as Record<string, unknown>;
const invitationOf = (r: HostResponse): Record<string, unknown> =>
  (result(r).invitation ?? {}) as Record<string, unknown>;
const sendPath = (id: string): string => `${INVITATIONS_PATH}/${id}/send`;
const invitationPath = (id: string): string => `${INVITATIONS_PATH}/${id}`;
const gatePath = (cohortId: string): string => `${COHORTS_PATH}/${cohortId}/gate`;
const invitationsPath = (cohortId: string): string => `${COHORTS_PATH}/${cohortId}/invitations`;

/** Creates a cohort under test through EBATT-701's POST /cohorts (no direct INSERT). */
async function createCohort(name: string): Promise<string> {
  const created = await call(COHORTS_PATH, null, {
    method: "POST", cookie: OP_ADMIN.sessionId, body: { kind: "invited", guideId: "A4", name },
  });
  const cohort = (result(created).cohort ?? {}) as Record<string, unknown>;
  const id = typeof cohort.id === "string" && cohort.id.length > 0 ? cohort.id : null;
  if (created.status !== HTTP_CREATED || id === null) {
    throw new Error(
      `POST ${COHORTS_PATH} answered ${created.status}, expected a 201 with a cohort id: ${clip(created.raw)}`,
    );
  }
  return id;
}

/** Posts one invitation through EBATT-707's own route and returns the created id. */
async function createInvitation(cohortId: string, email: string): Promise<string> {
  const created = await call(invitationsPath(cohortId), null, {
    method: "POST", cookie: OP_ADMIN.sessionId, body: { invitations: [{ email, channelRole: "installer" }] },
  });
  const rows = (result(created).invitations ?? []) as Record<string, unknown>[];
  const id = typeof rows[0]?.id === "string" ? rows[0].id : null;
  if (created.status !== HTTP_CREATED || id === null) {
    throw new Error(
      `POST ${invitationsPath(cohortId)} answered ${created.status}, expected 201 with an id: ${clip(created.raw)}`,
    );
  }
  return id;
}

/** RA-707a: two invitations are created as drafts and listed. */
async function legA(cohortId: string, invitationA: string, invitationB: string): Promise<void> {
  const listed = await call(invitationsPath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const rows = (result(listed).invitations ?? []) as Record<string, unknown>[];
  const statuses = rows.map((row) => String(row.status));
  const ok = listed.status === HTTP_OK && rows.length === 2 &&
    statuses.every((status) => status === "draft") &&
    invitationValue(invitationA, "status") === "draft" &&
    invitationValue(invitationB, "status") === "draft";
  check("RA-707a", ok,
    `GET ${listed.status}, rows=${rows.length}, statuses=[${statuses.join(",")}], ` +
    `D1 A=${String(invitationValue(invitationA, "status"))} B=${String(invitationValue(invitationB, "status"))}` +
    (ok ? "" : `; ${clip(listed.raw)}`));
}

/** RA-707b: an address live in the first cohort refuses the second batch and is not duplicated. */
async function legB(secondCohortId: string): Promise<void> {
  const posted = await call(invitationsPath(secondCohortId), null, {
    method: "POST", cookie: OP_ADMIN.sessionId, body: { invitations: [{ email: ADDRESS_A, channelRole: "installer" }] },
  });
  const emails = (details(posted).emails ?? []) as string[];
  const rows = rowsForAddress(ADDRESS_A);
  const ok = posted.status === HTTP_CONFLICT && details(posted).code === "invitation_exists" &&
    JSON.stringify(emails) === JSON.stringify([ADDRESS_A]) && rows === 1;
  check("RA-707b", ok,
    `POST ${posted.status} (${String(details(posted).code)}), emails=${JSON.stringify(emails)}, D1 rows=${rows}` +
    (ok ? "" : `; ${clip(posted.raw)}`));
}

/** RA-707c: an unconfirmed gate refuses the send and leaves the row untouched. */
async function legC(invitationA: string): Promise<void> {
  const sent = await call(sendPath(invitationA), null, { method: "POST", cookie: OP_ADMIN.sessionId });
  const status = invitationValue(invitationA, "status");
  const gateId = invitationValue(invitationA, "gate_confirmation_id");
  const attempts = Number(invitationValue(invitationA, "send_attempts"));
  const ok = sent.status === HTTP_CONFLICT && details(sent).code === "gate_unconfirmed" &&
    status === "draft" && gateId === null && attempts === 0;
  check("RA-707c", ok,
    `POST ${sent.status} (${String(details(sent).code)}, reason=${String(details(sent).gateReason)}), ` +
    `D1 status=${String(status)}, gate_confirmation_id=${String(gateId)}, send_attempts=${attempts}` +
    (ok ? "" : `; ${clip(sent.raw)}`));
}

/** RA-707d: a super_admin confirms; the send reports a boolean and D1's status matches it exactly. */
async function legD(cohortId: string, invitationA: string): Promise<void> {
  const gateView = await call(gatePath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const checklist = (result(gateView).checklist ?? {}) as Record<string, unknown>;
  const consent = (result(gateView).consentText ?? {}) as Record<string, unknown>;
  const items = ((checklist.items ?? []) as Record<string, unknown>[]).map((item) => String(item.id));
  const confirmed = await call(gatePath(cohortId), null, {
    method: "POST", cookie: OP_SUPER.sessionId,
    body: {
      tickedItemIds: items, checklistVersion: checklist.version, consentTextVersion: consent.version,
    },
  });
  const after = await call(gatePath(cohortId), null, { cookie: OP_ADMIN.sessionId });
  const confirmations = (result(after).confirmations ?? []) as Record<string, unknown>[];
  const confirmationId = typeof confirmations[0]?.id === "string" ? confirmations[0].id : null;
  const sent = await call(sendPath(invitationA), null, { method: "POST", cookie: OP_ADMIN.sessionId });
  const emailSent = result(sent).emailSent;
  const status = invitationValue(invitationA, "status");
  const gateId = invitationValue(invitationA, "gate_confirmation_id");
  const attempts = Number(invitationValue(invitationA, "send_attempts"));
  const sentAt = invitationValue(invitationA, "sent_at");
  const realSendUnallowed = emailSent === true && process.env.RA_ALLOW_REAL_SEND !== "1";
  const expectedStatus = emailSent === true ? "sent" : "send_failed";
  const ok = gateView.status === HTTP_OK && confirmed.status === HTTP_OK &&
    gateOf(after).confirmed === true && confirmationId !== null &&
    sent.status === HTTP_OK && typeof emailSent === "boolean" && !realSendUnallowed &&
    status === expectedStatus && gateId === confirmationId && attempts === 1 &&
    (status === "sent") === (sentAt !== null);
  check("RA-707d", ok,
    `gate POST ${confirmed.status} confirmed=${String(gateOf(after).confirmed)}, send POST ${sent.status}, ` +
    `emailSent=${String(emailSent)}, D1 status=${String(status)} (expected ${expectedStatus}), ` +
    `gate_confirmation_id=${String(gateId)}/${String(confirmationId)}, send_attempts=${attempts}, ` +
    `sent_at=${String(sentAt)}` +
    (realSendUnallowed ? `; emailSent true with RA_ALLOW_REAL_SEND unset — refusing a real send` : "") +
    (ok ? "" : `; ${clip(gateView.raw)} ${clip(confirmed.raw)} ${clip(sent.raw)}`));
}

/** RA-707e: a revoked gate refuses the still-draft invitation B and does not recall A. */
async function legE(cohortId: string, invitationA: string, invitationB: string): Promise<void> {
  const before = invitationValue(invitationA, "status");
  const revoked = await call(gatePath(cohortId), null, {
    method: "DELETE", cookie: OP_SUPER.sessionId, body: { reason: "RA-707e revoke" },
  });
  const sent = await call(sendPath(invitationB), null, { method: "POST", cookie: OP_ADMIN.sessionId });
  const status = invitationValue(invitationB, "status");
  const gateId = invitationValue(invitationB, "gate_confirmation_id");
  const attempts = Number(invitationValue(invitationB, "send_attempts"));
  const after = invitationValue(invitationA, "status");
  const ok = revoked.status === HTTP_OK && gateOf(revoked).confirmed === false &&
    sent.status === HTTP_CONFLICT && details(sent).code === "gate_unconfirmed" &&
    status === "draft" && gateId === null && attempts === 0 && after === before;
  check("RA-707e", ok,
    `DELETE gate ${revoked.status} confirmed=${String(gateOf(revoked).confirmed)}, ` +
    `send B ${sent.status} (${String(details(sent).code)}), D1 B status=${String(status)}, ` +
    `gate_confirmation_id=${String(gateId)}, send_attempts=${attempts}; A stays ${String(after)}` +
    (ok ? "" : `; ${clip(revoked.raw)} ${clip(sent.raw)}`));
}

/** RA-707f: revoking B frees its address; a revoked invitation cannot be sent. */
async function legF(secondCohortId: string, invitationB: string): Promise<void> {
  const revoked = await call(invitationPath(invitationB), null, {
    method: "DELETE", cookie: OP_ADMIN.sessionId,
  });
  const sent = await call(sendPath(invitationB), null, { method: "POST", cookie: OP_ADMIN.sessionId });
  const posted = await call(invitationsPath(secondCohortId), null, {
    method: "POST", cookie: OP_ADMIN.sessionId, body: { invitations: [{ email: ADDRESS_B, channelRole: "installer" }] },
  });
  const status = invitationValue(invitationB, "status");
  const ok = revoked.status === HTTP_OK && invitationOf(revoked).status === "revoked" &&
    sent.status === HTTP_CONFLICT && details(sent).code === "invitation_not_sendable" &&
    posted.status === HTTP_CREATED && status === "revoked";
  check("RA-707f", ok,
    `DELETE B ${revoked.status} status=${String(invitationOf(revoked).status)}, ` +
    `send B ${sent.status} (${String(details(sent).code)}), re-invite ${posted.status}, ` +
    `D1 B=${String(status)}` + (ok ? "" : `; ${clip(revoked.raw)} ${clip(sent.raw)} ${clip(posted.raw)}`));
}

/** RA-707g: anonymous, non-operator, Kereru-host and unknown-id calls are refused without a write. */
async function legG(invitationA: string): Promise<void> {
  const before = Number(invitationValue(invitationA, "send_attempts"));
  const anonymous = await call(sendPath(invitationA), null, { method: "POST" });
  const nonOperator = await call(sendPath(invitationA), null, {
    method: "POST", cookie: NONOP_ADMIN.sessionId,
  });
  const kereru = await call(sendPath(invitationA), KERERU_HOST, {
    method: "POST", cookie: OP_ADMIN.sessionId,
  });
  const unknown = await call(sendPath("iinv_ra707_missing"), null, {
    method: "POST", cookie: OP_ADMIN.sessionId,
  });
  const after = Number(invitationValue(invitationA, "send_attempts"));
  const ok = anonymous.status === HTTP_UNAUTHORIZED &&
    nonOperator.status === HTTP_FORBIDDEN && error(nonOperator).message === OPERATOR_ONLY &&
    kereru.status === HTTP_NOT_FOUND &&
    unknown.status === HTTP_NOT_FOUND && details(unknown).code === "invitation_not_found" &&
    after === before;
  check("RA-707g", ok,
    `anonymous ${anonymous.status}, NONOP ${nonOperator.status} (${String(error(nonOperator).message)}), ` +
    `Host ${KERERU_HOST} ${kereru.status}, unknown ${unknown.status} ` +
    `(${String(details(unknown).code)}), A send_attempts ${before}→${after}` +
    (ok ? "" : `; ${clip(anonymous.raw)} ${clip(nonOperator.raw)} ${clip(kereru.raw)} ${clip(unknown.raw)}`));
}

async function main(): Promise<void> {
  try {
    await preflight();
    seed();
    const cohortId = await createCohort(`${COHORT_NAME} first`);
    const secondCohortId = await createCohort(`${COHORT_NAME} second`);
    const invitationA = await createInvitation(cohortId, ADDRESS_A);
    const invitationB = await createInvitation(cohortId, ADDRESS_B);
    console.log(`EBATT-707 seeded ${FIXTURES.map((f) => f.email).join(", ")}; ` +
      `cohorts ${cohortId}, ${secondCohortId}; invitations ${invitationA}, ${invitationB}; BASE_URL=${BASE_URL}`);
    await legA(cohortId, invitationA, invitationB);
    await legB(secondCohortId);
    await legC(invitationA);
    await legD(cohortId, invitationA);
    await legE(cohortId, invitationA, invitationB);
    await legF(secondCohortId, invitationB);
    await legG(invitationA);
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-707: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-707: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-707 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
