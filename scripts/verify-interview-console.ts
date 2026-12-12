/**
 * EBATT-728 Sprints 1 to 6 §8.A Runtime Acceptance — the interview operator console's page gate and every
 * console request on a real Workers preview (SPEC §8.A, A9, plan §10). Browser-free, model-free,
 * email-free. Legs RA-728a to RA-728o.
 *
 * Run against the routes-stripped preview (the Host leg sends kereru.example) whose local D1 is
 * migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare build && npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-console
 *
 * `PROBE_SEED_ONLY=1` runs cleanup → seed → cleanup and prints `EBATT-728 seed ok` (no preview needed).
 *
 * A9: a FAIL line prints statuses, codes and counts only — never an address or a response body. The
 * preview's RESEND_API_KEY must be unset or `test-dummy`; RA-728j fails on a real send unless
 * RA_ALLOW_REAL_SEND=1 is set in the probe's own environment. Every seeded value goes through
 * `sqlLit`. The exit status is computed after `finally` (`probe.finish()`).
 */
import { request as httpRequest } from "node:http";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  GATE_REASON_TEXT, OPERATOR_CONSOLE_PATH, OPERATOR_GATE_ROLE_NOTE, cohortCreateBody, cohortRequest,
  createCohortRequest, createInvitationsRequest, confirmGateRequest, gateConfirmBody, gateRequest,
  invitationBatchBody, invitationStatusLabel, invitationsRequest, listCohortsRequest, patchCohortRequest,
  revokeGateRequest, revokeInvitationRequest, sendInvitationRequest,
} from "../src/lib/interviews/operator-api";
import type {
  CohortDetailResult, CohortListResult, GateConfirmBody, GateView, OperatorRequest,
} from "../src/lib/interviews/operator-api";
import { INTERVIEW_INVITATION_STATUSES } from "../src/lib/interviews/vocab";
import type { InterviewInvitationStatus } from "../src/lib/interviews/vocab";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import type { InterviewGateContentStatus } from "../src/lib/interviews/content/gate-checklists";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_CONSENT_LEGAL_STATUSES,
} from "../src/lib/interviews/content/consent-texts";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FIXTURE_EMAILS = "ra728-%@e2e.invalid";
const COHORTS_PATH = "/api/v1/admin/interviews/cohorts";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_REDIRECT = 307;

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
/** The checklist wording statuses the panel's draft banner reads (gate-checklists.ts:23). */
const CONTENT_STATUSES: readonly InterviewGateContentStatus[] = ["draft", "owner_approved"];
/** RA-728k's revoke reason; RA-728n reads it back from the record the panel shows. */
const REVOKE_REASON = "RA-728 revoke";
/** RA-728o: a checklist version the screen was never shown; always differs from the current one. */
const STALE_CHECKLIST_VERSION = `${INTERVIEW_GATE_CHECKLISTS.A4.version}-stale`;

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
}

const OP_SUPER: Fixture = {
  id: "728e0000-0000-4000-8000-000000000001",
  email: "ra728-ops@e2e.invalid",
  role: "super_admin",
  sessionId: "728e0000-0000-4000-8000-000000000001e2e728ops",
};
const OP_ADMIN: Fixture = {
  id: "728e0000-0000-4000-8000-000000000002",
  email: "ra728-opa@e2e.invalid",
  role: "admin",
  sessionId: "728e0000-0000-4000-8000-000000000002e2e728opa",
};
const NONOP_ADMIN: Fixture = {
  id: "728e0000-0000-4000-8000-000000000003",
  email: "ra728-nonop@e2e.invalid",
  role: "admin",
  sessionId: "728e0000-0000-4000-8000-000000000003e2e728non",
};
const FIXTURES = [OP_SUPER, OP_ADMIN, NONOP_ADMIN];
const FIXTURE_IDS = FIXTURES.map((fixture) => fixture.id);
const FIXTURE_SESSIONS = FIXTURES.map((fixture) => fixture.sessionId);

const probe = createProbe("EBATT-728");
let seeded = false;
let cohortId = "";
let invitationId = "";
let confirmationId = "";
let confirm: GateConfirmBody = { tickedItemIds: [], checklistVersion: "", consentTextVersion: "" };

type Json = Record<string, unknown>;

function parseJson(raw: string): Json | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
  } catch (error) {
    void error;
    return null;
  }
}

const obj = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const envelopeOf = (r: ProbeResponse): Json => obj(parseJson(r.text));
const resultOf = (r: ProbeResponse): Json => obj(envelopeOf(r).result);
const errorOf = (r: ProbeResponse): Json => obj(envelopeOf(r).error);
const detailsOf = (r: ProbeResponse): Json => obj(errorOf(r).details);
const codeOf = (r: ProbeResponse): string => String(detailsOf(r).code ?? "");
function nonEmpty(value: unknown): boolean {
  return typeof value === "string" && value.length > 0;
}

const idList = (ids: readonly string[]): string => ids.map((id) => sqlLit(id)).join(", ");

/** One request exactly as a builder returns it, plus the probe's cookie and headers. */
function send(
  request: OperatorRequest, user?: Fixture, extraHeaders: Record<string, string> = {},
): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-728-probe",
    "x-forwarded-for": "127.0.0.1",
    ...extraHeaders,
  };
  const requested = new Headers(request.init.headers as HeadersInit | undefined);
  const contentType = requested.get("content-type");
  if (contentType !== null) headers["content-type"] = contentType;
  if (user !== undefined) headers.cookie = `${COOKIE}=${user.sessionId}`;
  const method = typeof request.init.method === "string" ? request.init.method : "GET";
  return probeFetch(`${BASE_URL}${request.path}`, {
    method,
    headers,
    body: typeof request.init.body === "string" ? request.init.body : undefined,
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-728 ${method} ${request.path}` });
}

/** A page request with `redirect: "manual"`, so a 307 is readable rather than followed. */
function callPage(
  path: string, user?: Fixture, extraHeaders: Record<string, string> = {},
): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-728-probe",
    "x-forwarded-for": "127.0.0.1",
    ...extraHeaders,
  };
  if (user !== undefined) headers.cookie = `${COOKIE}=${user.sessionId}`;
  return probeFetch(`${BASE_URL}${path}`, { method: "GET", headers, redirect: "manual" },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-728 GET ${path}` });
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostPageCall(path: string, user?: Fixture): Promise<ProbeResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      host: KERERU_HOST,
      connection: "close",
      "user-agent": "ebatt-ra-728-probe",
      "x-forwarded-for": "127.0.0.1",
    };
    if (user !== undefined) headers.cookie = `${COOKIE}=${user.sessionId}`;
    const request = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path, method: "GET", headers,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({
          status: response.statusCode ?? 0,
          headers: new Headers(),
          text: raw.toString("utf8"),
          bytes: raw.byteLength,
          rawBody: new Uint8Array(raw),
        });
      });
      response.on("error", reject);
    });
    request.setTimeout(TIMEOUT_MS, () => request.destroy(new Error(
      `EBATT-728 GET ${path} Host ${KERERU_HOST}: timeout after ${TIMEOUT_MS} ms`)));
    request.on("error", reject);
    request.end();
  });
}

/** The first column of the first row as a string, or "" — every D1 read here is a scalar or a count. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}
const countOf = (sql: string): number => Number(valueOf(sql) || "0");
const invitationValue = (id: string, column: string): string =>
  valueOf(`SELECT ${column} FROM interview_invitations WHERE id = ${sqlLit(id)}`);

/** Every row this probe owns, FK-safe (children first), by fixture identity only. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_invitations
 WHERE cohort_id IN (SELECT id FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)}))
    OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations
 WHERE cohort_id IN (SELECT id FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)}));
DELETE FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)});
DELETE FROM memberships WHERE user_id IN (${idList(FIXTURE_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(FIXTURE_SESSIONS)}) OR user_id IN (${idList(FIXTURE_IDS)});
DELETE FROM users
 WHERE id IN (${idList(FIXTURE_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** Three users, their sessions and the two org_ebatt owner memberships (NONOP_ADMIN has none). */
function seed(): void {
  const users = FIXTURES.map((fixture) => `INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(fixture.id)}, ${sqlLit(fixture.email)}, 1, 'e2e.invalid', 'business',
   'RA', '728', 'active', 'ebatt', ${sqlLit(fixture.role)});`).join("\n");
  const sessions = FIXTURES.map((fixture) => `INSERT OR REPLACE INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(fixture.sessionId)}, ${sqlLit(fixture.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  const staff = [OP_SUPER, OP_ADMIN].map((fixture) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(fixture.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${users}
${sessions}
${staff}`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    { name: "users", sql: `SELECT id FROM users WHERE email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
    { name: "invitations", sql: `SELECT id FROM interview_invitations WHERE email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE created_by IN (${idList(FIXTURE_IDS)})` },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('interview_cohorts', 'interview_gate_confirmations', 'interview_invitations')`);
  if (tables.length !== 3) {
    throw new Error(`local D1 is missing an interview console table (found ${tables.length}/3) — `
      + `apply migrations first (\`${APPLY_MIGRATIONS}\`)`);
  }
  const anonymousApi = await send(listCohortsRequest());
  if (anonymousApi.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET ${COHORTS_PATH} answered ${anonymousApi.status}, expected 401 — `
      + "is the preview running?");
  }
  const anonymousPage = await callPage(OPERATOR_CONSOLE_PATH);
  if (anonymousPage.status === HTTP_NOT_FOUND) {
    throw new Error(`anonymous GET ${OPERATOR_CONSOLE_PATH} answered 404 — the preview was built `
      + "without /admin-interviews (stale build?)");
  }
}

/** RA-728a: no cookie gets the login redirect with the console's returnTo. */
async function legA(): Promise<string | null> {
  const r = await callPage(OPERATOR_CONSOLE_PATH);
  const location = r.headers.get("location") ?? "";
  const ok = r.status === HTTP_REDIRECT && location.includes("/auth/login?returnTo=%2Fadmin-interviews");
  return ok ? null : `GET ${r.status}, location has returnTo=${String(location.includes("returnTo="))}`;
}

/** RA-728b: a non-operator admin gets 404, not the console. */
async function legB(): Promise<string | null> {
  const r = await callPage(OPERATOR_CONSOLE_PATH, NONOP_ADMIN);
  return r.status === HTTP_NOT_FOUND ? null : `GET ${r.status}, expected 404`;
}

/** RA-728c: the Kereru Power host is 404 before authentication, with and without a session. */
async function legC(): Promise<string | null> {
  const anonymous = await hostPageCall(OPERATOR_CONSOLE_PATH);
  const operator = await hostPageCall(OPERATOR_CONSOLE_PATH, OP_SUPER);
  const ok = anonymous.status === HTTP_NOT_FOUND && operator.status === HTTP_NOT_FOUND;
  return ok ? null : `Host ${KERERU_HOST} anonymous ${anonymous.status}, operator ${operator.status}, expected 404/404`;
}

/**
 * RA-728d: the operator console renders its heading and the mounted shell for both operator roles,
 * and only the operator admin sees the super_admin role note (A1/D2, immediate).
 */
async function legD(): Promise<string | null> {
  const superAdmin = await callPage(OPERATOR_CONSOLE_PATH, OP_SUPER);
  const admin = await callPage(OPERATOR_CONSOLE_PATH, OP_ADMIN);
  const heading = superAdmin.text.includes("Interview console");
  const shell = superAdmin.text.includes(">Cohorts<") && admin.text.includes(">Cohorts<");
  const noteAdmin = admin.text.includes(OPERATOR_GATE_ROLE_NOTE);
  const noteSuper = superAdmin.text.includes(OPERATOR_GATE_ROLE_NOTE);
  const ok = superAdmin.status === HTTP_OK && heading && admin.status === HTTP_OK
    && shell && noteAdmin && !noteSuper;
  return ok ? null
    : `OP_SUPER ${superAdmin.status} (heading=${String(heading)}, note(super)=${String(noteSuper)}), `
      + `OP_ADMIN ${admin.status} (note(admin)=${String(noteAdmin)}), shell=${String(shell)}`;
}

/**
 * RA-728e: an operator admin creates an invited A4 cohort; the list and the detail read (the
 * detail screen's first call) both return it with its unconfirmed, never-confirmed gate.
 */
async function legE(): Promise<string | null> {
  const created = await send(createCohortRequest(cohortCreateBody({
    kind: "invited", guideId: "A4", name: "RA-728 A4", aiEnabled: false,
  })), OP_ADMIN);
  const cohort = obj(resultOf(created).cohort);
  cohortId = String(cohort.id ?? "");
  const listed = await send(listCohortsRequest(), OP_ADMIN);
  const result = resultOf(listed) as Partial<CohortListResult>;
  const cohorts = Array.isArray(result.cohorts) ? result.cohorts : [];
  const ids = cohorts.map((entry) => String(entry.id));
  const detailResponse = await send(cohortRequest(cohortId), OP_ADMIN);
  const detail = resultOf(detailResponse) as Partial<CohortDetailResult>;
  const detailCohort = obj(detail.cohort);
  const detailGate = obj(detail.gate);
  const ok = created.status === HTTP_CREATED && cohort.status === "open" && cohortId !== ""
    && listed.status === HTTP_OK && ids.includes(cohortId)
    && detailResponse.status === HTTP_OK && detailCohort.id === cohortId
    && detailGate.confirmed === false && detailGate.reason === "never_confirmed";
  return ok ? null
    : `POST ${created.status}, status=${String(cohort.status)}, id=${String(cohortId !== "")}, `
      + `GET ${listed.status}, listed=${String(ids.includes(cohortId))}, `
      + `detail ${detailResponse.status} confirmed=${String(detailGate.confirmed)}, `
      + `reason=${String(detailGate.reason)}`;
}

/**
 * RA-728f: the A4 gate view holds G-1 to G-4 with precondition and reason, the two statuses the
 * panel's draft banners read, and no confirmation; unconfirmed and never confirmed. RA-728g and
 * RA-728i send gateConfirmBody of this view with every shown item ticked, as the screen will.
 */
async function legF(): Promise<string | null> {
  const r = await send(gateRequest(cohortId), OP_ADMIN);
  const result = resultOf(r);
  const checklist = obj(result.checklist);
  const items = Array.isArray(checklist.items) ? checklist.items.map(obj) : [];
  const ids = items.map((item) => String(item.id));
  const expected = [...INTERVIEW_GATE_CHECKLISTS.A4.itemIds];
  const textOk = items.every((item) => nonEmpty(item.reason) && nonEmpty(item.precondition));
  const statusesOk = CONTENT_STATUSES.some((status) => status === checklist.contentStatus)
    && INTERVIEW_CONSENT_LEGAL_STATUSES.some((status) => status === obj(result.consentText).legalStatus);
  const gate = obj(result.gate);
  const noRecord = gate.confirmation === null
    && Array.isArray(result.confirmations) && result.confirmations.length === 0;
  if (r.status === HTTP_OK && items.length > 0) {
    const view = result as unknown as GateView; // the panel's type; the checks here hold it to the wire
    confirm = gateConfirmBody(view, new Set(view.checklist.items.map((item) => item.id)));
  }
  const ok = r.status === HTTP_OK && ids.join(",") === expected.join(",") && textOk && statusesOk
    && noRecord && gate.confirmed === false && gate.reason === "never_confirmed";
  return ok ? null
    : `GET ${r.status}, items=${ids.length}/${expected.length}, text=${String(textOk)}, `
      + `statuses=${String(statusesOk)}, noRecord=${String(noRecord)}, `
      + `confirmed=${String(gate.confirmed)}, reason=${String(gate.reason)}`;
}

/** RA-728g: an operator admin may not confirm the gate, and nothing is written. */
async function legG(): Promise<string | null> {
  const r = await send(confirmGateRequest(cohortId, confirm), OP_ADMIN);
  const confirmations = countOf(`SELECT COUNT(*) AS n FROM interview_gate_confirmations
     WHERE cohort_id = ${sqlLit(cohortId)}`);
  const ok = r.status === HTTP_FORBIDDEN && confirmations === 0;
  return ok ? null : `POST ${r.status}/${codeOf(r)}, D1 confirmations=${confirmations}`;
}

/**
 * RA-728h: the add form's parser body is accepted by the real route, and the invitation is created as
 * draft and cannot be sent while the gate is unconfirmed.
 */
async function legH(): Promise<string | null> {
  const batch = invitationBatchBody("ra728-a@e2e.invalid, RA 728, RA Org", "installer");
  if (!batch.ok) return "batch=refused";
  const created = await send(createInvitationsRequest(cohortId, batch.body), OP_ADMIN);
  const rows = Array.isArray(resultOf(created).invitations)
    ? (resultOf(created).invitations as unknown[]).map(obj) : [];
  const invitation = rows[0] ?? {};
  invitationId = String(invitation.id ?? "");
  const sent = await send(sendInvitationRequest(invitationId), OP_ADMIN);
  const status = invitationValue(invitationId, "status");
  const gateConfirmationId = invitationValue(invitationId, "gate_confirmation_id");
  const attempts = Number(invitationValue(invitationId, "send_attempts") || "0");
  const ok = created.status === HTTP_CREATED && rows.length === 1 && invitation.status === "draft"
    && sent.status === HTTP_CONFLICT && codeOf(sent) === "gate_unconfirmed"
    && status === "draft" && gateConfirmationId === "" && attempts === 0;
  return ok ? null
    : `batch=ok, POST ${created.status}, rows=${rows.length}, status=${String(invitation.status)}, `
      + `send ${sent.status}/${codeOf(sent)}, D1 status=${status}, `
      + `gate_confirmation_id=${gateConfirmationId === "" ? "NULL" : "set"}, send_attempts=${attempts}`;
}

/** RA-728i: the operator super_admin confirms the gate, citing both current versions. */
async function legI(): Promise<string | null> {
  const r = await send(confirmGateRequest(cohortId, confirm), OP_SUPER);
  const gate = obj(resultOf(r).gate);
  const confirmation = obj(gate.confirmation);
  confirmationId = String(confirmation.id ?? "");
  const checklistVersion = String(gate.checklistVersion ?? "");
  const consentTextVersion = String(gate.consentTextVersion ?? "");
  const ok = r.status === HTTP_OK && gate.confirmed === true
    && String(confirmation.confirmedBy) === OP_SUPER.id
    && checklistVersion === INTERVIEW_GATE_CHECKLISTS.A4.version
    && consentTextVersion === INTERVIEW_ACTIVE_CONSENT_VERSION;
  return ok ? null
    : `POST ${r.status}, confirmed=${String(gate.confirmed)}, `
      + `confirmedBy=${String(String(confirmation.confirmedBy) === OP_SUPER.id)}, `
      + `checklistVersion=${checklistVersion}, consentTextVersion=${consentTextVersion}`;
}

/**
 * RA-728j: the send reports a boolean, D1's stored status matches it exactly, and the console's own
 * label map reads that stored status as "sent" only for a stored sent.
 */
async function legJ(): Promise<string | null> {
  const sent = await send(sendInvitationRequest(invitationId), OP_ADMIN);
  const emailSent = resultOf(sent).emailSent;
  const status = invitationValue(invitationId, "status");
  const gateConfirmationId = invitationValue(invitationId, "gate_confirmation_id");
  const expectedStatus = emailSent === true ? "sent" : "send_failed";
  const realSendUnallowed = emailSent === true && process.env.RA_ALLOW_REAL_SEND !== "1";
  const listed = await send(invitationsRequest(cohortId), OP_ADMIN);
  const rows = Array.isArray(resultOf(listed).invitations)
    ? (resultOf(listed).invitations as unknown[]).map(obj) : [];
  const row = rows.find((entry) => String(entry.id) === invitationId);
  const listedStatus = row === undefined ? "" : String(row.status);
  const statusIsKnown = (INTERVIEW_INVITATION_STATUSES as readonly string[]).includes(status);
  const label = statusIsKnown ? invitationStatusLabel(status as InterviewInvitationStatus) : "";
  const labelExpected = status === "sent" ? "sent" : "not sent";
  const labelOk = statusIsKnown && label === labelExpected;
  const ok = sent.status === HTTP_OK && typeof emailSent === "boolean" && !realSendUnallowed
    && status === expectedStatus && gateConfirmationId === confirmationId
    && listed.status === HTTP_OK && listedStatus === status && labelOk;
  return ok ? null
    : `POST ${sent.status}, emailSent=${String(emailSent)} (expected status ${expectedStatus}), `
      + `D1 status=${status}, gate_confirmation_id=${gateConfirmationId === confirmationId ? "match" : "mismatch"}, `
      + `GET ${listed.status}, listed status=${listedStatus}, `
      + `label=${statusIsKnown ? label : "unknown-status"}`
      + (realSendUnallowed ? "; emailSent true with RA_ALLOW_REAL_SEND unset — refusing a real send" : "");
}

/**
 * RA-728k: patch the cohort, refuse a gate revoke to admin, then revoke, revoke invitation, close.
 * Both PATCH responses carry the derived gate the detail renders; after the revoke the close
 * response's reason is "revoked", a key of GATE_REASON_TEXT (the sentence the detail shows).
 */
async function legK(): Promise<string | null> {
  const patched = await send(patchCohortRequest(cohortId, { aiEnabled: true }), OP_ADMIN);
  const aiEnabled = obj(resultOf(patched).cohort).aiEnabled;
  const patchedGate = obj(resultOf(patched).gate);
  const refused = await send(revokeGateRequest(cohortId, REVOKE_REASON), OP_ADMIN);
  const still = await send(gateRequest(cohortId), OP_ADMIN);
  const stillConfirmed = obj(resultOf(still).gate).confirmed;
  const revoked = await send(revokeGateRequest(cohortId, REVOKE_REASON), OP_SUPER);
  const gate = obj(resultOf(revoked).gate);
  const invitationRevoked = await send(revokeInvitationRequest(invitationId), OP_ADMIN);
  const invitationStatus = obj(resultOf(invitationRevoked).invitation).status;
  const closed = await send(patchCohortRequest(cohortId, { status: "closed" }), OP_ADMIN);
  const closedStatus = obj(resultOf(closed).cohort).status;
  const closeGate = obj(resultOf(closed).gate);
  const closeReason = typeof closeGate.reason === "string" ? closeGate.reason : "";
  const closeReasonText = closeReason in GATE_REASON_TEXT
    && typeof (GATE_REASON_TEXT as Readonly<Record<string, string>>)[closeReason] === "string";
  const ok = patched.status === HTTP_OK && aiEnabled === true
    && refused.status === HTTP_FORBIDDEN && stillConfirmed === true
    && revoked.status === HTTP_OK && gate.confirmed === false && gate.reason === "revoked"
    && typeof patchedGate.confirmed === "boolean"
    && invitationRevoked.status === HTTP_OK && invitationStatus === "revoked"
    && closed.status === HTTP_OK && closedStatus === "closed"
    && closeReason === "revoked" && closeReasonText;
  return ok ? null
    : `PATCH ${patched.status} aiEnabled=${String(aiEnabled)}, admin revoke ${refused.status} `
      + `(still confirmed=${String(stillConfirmed)}), super revoke ${revoked.status} `
      + `confirmed=${String(gate.confirmed)}/${String(gate.reason)}, `
      + `patch gate confirmed=${String(patchedGate.confirmed)}, `
      + `revoke invitation ${invitationRevoked.status} status=${String(invitationStatus)}, `
      + `close ${closed.status} status=${String(closedStatus)} `
      + `close gate=${closeReason} text=${String(closeReasonText)}`;
}

/** RA-728l: 51 rows straight through the builder are a 400 and write nothing. */
async function legL(): Promise<string | null> {
  const before = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE cohort_id = ${sqlLit(cohortId)}`);
  const invitations = Array.from({ length: 51 }, (_, index) => ({
    email: `ra728-l${String(index).padStart(2, "0")}@e2e.invalid`,
    channelRole: "installer" as const,
  }));
  const r = await send(createInvitationsRequest(cohortId, { invitations }), OP_ADMIN);
  const after = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE cohort_id = ${sqlLit(cohortId)}`);
  const ok = r.status === HTTP_BAD_REQUEST && after === before;
  return ok ? null : `POST ${r.status}/${codeOf(r)}, D1 invitations ${before} -> ${after}`;
}

/** RA-728m: a foreign Origin is refused and writes no cohort; the BASE_URL origin succeeds. */
async function legM(): Promise<string | null> {
  const body = cohortCreateBody({
    kind: "invited", guideId: "A5", name: "RA-728 origin", aiEnabled: false,
  });
  const evil = await send(createCohortRequest(body), OP_ADMIN, { origin: "https://evil.example" });
  const evilCount = countOf(`SELECT COUNT(*) AS n FROM interview_cohorts
     WHERE name = 'RA-728 origin' AND created_by IN (${idList(FIXTURE_IDS)})`);
  const allowed = await send(createCohortRequest(body), OP_ADMIN, { origin: BASE.origin });
  const allowedCount = countOf(`SELECT COUNT(*) AS n FROM interview_cohorts
     WHERE name = 'RA-728 origin' AND created_by IN (${idList(FIXTURE_IDS)})`);
  const ok = evil.status === HTTP_FORBIDDEN && evilCount === 0
    && allowed.status === HTTP_CREATED && allowedCount === 1;
  return ok ? null
    : `evil origin POST ${evil.status}, D1 cohorts=${evilCount}; `
      + `BASE origin POST ${allowed.status}, D1 cohorts=${allowedCount}`;
}

/**
 * RA-728n: after RA-728k's revoke, the gate view the read-only panel renders holds the record: one
 * confirmation, by the super_admin, revoked by the super_admin with the stored reason.
 */
async function legN(): Promise<string | null> {
  const r = await send(gateRequest(cohortId), OP_ADMIN);
  const result = resultOf(r);
  const gate = obj(result.gate);
  const row = obj(gate.confirmation);
  const rows = Array.isArray(result.confirmations) ? result.confirmations.length : -1;
  const sameRow = String(row.id) === confirmationId;
  const byOp = String(row.confirmedBy) === OP_SUPER.id && String(row.revokedBy) === OP_SUPER.id;
  const reasonOk = row.revokeReason === REVOKE_REASON && nonEmpty(row.revokedAt);
  const ok = r.status === HTTP_OK && gate.confirmed === false && gate.reason === "revoked"
    && rows === 1 && sameRow && byOp && reasonOk;
  return ok ? null
    : `GET ${r.status}, confirmed=${String(gate.confirmed)}, reason=${String(gate.reason)}, rows=${rows}, `
      + `sameRow=${String(sameRow)}, byOperator=${String(byOp)}, revokeRecord=${String(reasonOk)}`;
}

/**
 * RA-728o: the refusals the gate panel re-reads on are 409s on the real route. After RA-728k's revoke,
 * a second revoke is 409 gate_not_confirmed, and a confirm citing a checklist version the screen was
 * not shown is 409 gate_version_changed. Neither writes a row, and the re-read the panel then sends
 * still reads the revoked gate.
 */
async function legO(): Promise<string | null> {
  const revoke = await send(revokeGateRequest(cohortId, REVOKE_REASON), OP_SUPER);
  const stale = await send(
    confirmGateRequest(cohortId, { ...confirm, checklistVersion: STALE_CHECKLIST_VERSION }), OP_SUPER,
  );
  const reread = await send(gateRequest(cohortId), OP_ADMIN);
  const gate = obj(resultOf(reread).gate);
  const confirmations = countOf(`SELECT COUNT(*) AS n FROM interview_gate_confirmations
     WHERE cohort_id = ${sqlLit(cohortId)}`);
  const ok = revoke.status === HTTP_CONFLICT && codeOf(revoke) === "gate_not_confirmed"
    && stale.status === HTTP_CONFLICT && codeOf(stale) === "gate_version_changed"
    && reread.status === HTTP_OK && gate.confirmed === false && gate.reason === "revoked"
    && confirmations === 1;
  return ok ? null
    : `DELETE ${revoke.status}/${codeOf(revoke)}, POST ${stale.status}/${codeOf(stale)}, `
      + `GET ${reread.status}, confirmed=${String(gate.confirmed)}, reason=${String(gate.reason)}, `
      + `D1 confirmations=${confirmations}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-728 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail("728-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`);
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-728 seeded fixtures; BASE_URL=${BASE_URL}`);
      await probe.leg("728a", legA);
      await probe.leg("728b", legB);
      await probe.leg("728c", legC);
      await probe.leg("728d", legD);
      await probe.leg("728e", legE);
      await probe.leg("728f", legF);
      await probe.leg("728g", legG);
      await probe.leg("728h", legH);
      await probe.leg("728i", legI);
      await probe.leg("728j", legJ);
      await probe.leg("728k", legK);
      await probe.leg("728l", legL);
      await probe.leg("728m", legM);
      await probe.leg("728n", legN);
      await probe.leg("728o", legO);
    }
  } catch (error) {
    probe.fail("728-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-console.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-728 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
