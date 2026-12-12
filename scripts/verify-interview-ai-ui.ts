/**
 * EBATT-732 Sprint 5 §8.A Runtime Acceptance — the AI interviewer screen's server half on a real
 * Workers preview (SPEC §8.A, amendment A4). Browser-free and MODEL-FREE: the preview binds no
 * Anthropic key, so the successful chat path this probe asserts is the 503 AFTER the message is
 * stored. Nothing here calls a model, and the preflight refuses to run if a key is configured.
 *
 * Run against the ROUTES-STRIPPED preview (leg 3010, port 8788):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-ai-ui
 *
 * Seeds one operator (`super_admin`, `org_ebatt` owner membership, session), two invited A4 cohorts
 * (`icoh_732ai` with `ai_enabled` 1, `icoh_732form` with 0) with current gate confirmations, and
 * three respondents with sessions and `sent` invitations — RA and RB on the AI cohort, RC on the
 * AI-off cohort — directly in local D1. The builder checks the seed alone (no preview needed) with
 * `PROBE_SEED_ONLY=1`, which prints `EBATT-732 seed ok`. Every row inserted is deleted in
 * `finally`; nothing a route can create is seeded (`POST /me` makes the respondents, consents and
 * responses).
 *
 * A1: `INTERVIEW_AI_MODE_RELEASED` was released for owner testing on 2026-12-01 (EBATT-AI-RELEASE),
 * so RA-732b's start now carries `["form","ai"]` for the AI-enabled cohort, while the AI-off cohort
 * and the form-only consent keep their behaviours. RA-732a asserts each offer equals
 * `interviewModesOnOffer(aiEnabled)` and RA-732b asserts `interviewerOffered(me) ===
 * INTERVIEW_AI_MODE_RELEASED`, so the same probe stays green with the flag either way. RA-732b
 * updates RA's consent row to `["form","ai"]` directly in D1 (A4, the EBATT-722 A3 pattern); the
 * update is idempotent whether the start path already wrote it or not.
 *
 * Legs (each prints `PASS  RA-732x` / `FAIL  RA-732x`; exit 1 on any FAIL). A FAIL line prints
 * statuses, `details.code`, counts and booleans only — never a message or an answer text (A4):
 *   RA-732a  RA and RC GET /me at stage `consent`; each `modesOnOffer` equals `interviewModesOnOffer`.
 *   RA-732b  RA starts (ai iff offered) 201, guides [{A4, A4@2}], `interviewerOffered` === the flag;
 *            RC's ai start 400 `mode_not_offered`, form start 201; then RA's consent row is set.
 *   RA-732c  RA answers A4.01 through `answerRequest` 200; `GET /me` snapshot of answers+progress.
 *   RA-732d  `chatRequest("ra732 hello")`: body keys exactly ["text"]; 503 `ai_unavailable` with
 *            `fallback: form`; `chatOutcome` fallback; exactly 1 stored row, seq 1, respondent.
 *   RA-732e  RA `GET /me` answers and progress JSON-equal the RA-732c snapshot; stage `answering`.
 *   RA-732f  RB starts `["form"]` 201; the offer equals the AI cohort's; `interviewerOffered` false; chat
 *            403 `ai_not_consented`, `chatOutcome` fallback, 0 stored rows.
 *   RA-732g  Operator `responseRequest(<RA's response>)` 200: one transcript row, seq 1, respondent;
 *            A4.01 source `form`, aiSummary null.
 *
 * Does NOT prove: a streamed interviewer turn or a model-recorded answer (no key on the preview, by
 * design — the hook's and EBATT-722's mock-model tests cover those), clicks and layout (the
 * non-gating e2e spec), or live production behaviour (the flag is released, but production
 * respondents see AI only on a cohort an admin has ticked).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_AI_MODE_RELEASED, interviewModesOnOffer } from "../src/lib/interviews/ai/chat-access";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import {
  answerBody, answerRequest, meRequest, startBody, startRequest,
  type InterviewRequest,
} from "../src/lib/interviews/interview-api";
import {
  chatOutcome, chatRequest, INTERVIEW_CHAT_PATH, interviewerOffered,
} from "../src/lib/interviews/interview-chat-request";
import { responseRequest, type ResponseDetailResult } from "../src/lib/interviews/operator-review-api";
import type { RespondentMeView } from "../src/lib/interviews/respondent-state";
import type { InterviewSector } from "../src/lib/interviews/vocab";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_UNAVAILABLE = 503;

const COHORT_AI = "icoh_732ai";
const COHORT_FORM = "icoh_732form";
const CONFIRMATION_AI = "igc_732ai";
const CONFIRMATION_FORM = "igc_732form";
const INVITATION_RA = "iinv_732ra";
const INVITATION_RB = "iinv_732rb";
const INVITATION_RC = "iinv_732rc";
const FIXTURE_EMAILS = "ra732-%@e2e.invalid";

/** A4: synthetic fixtures only, addresses `ra732-*@e2e.invalid`. */
const OPS = { id: "732e0000-0000-4000-8000-000000000001", email: "ra732-ops@e2e.invalid", sessionId: "732e0000-0000-4000-8000-000000000001e2e732ops" };
const RA = { id: "732e0000-0000-4000-8000-000000000002", email: "ra732-ra@e2e.invalid", sessionId: "732e0000-0000-4000-8000-000000000002e2e732ra" };
const RB = { id: "732e0000-0000-4000-8000-000000000003", email: "ra732-rb@e2e.invalid", sessionId: "732e0000-0000-4000-8000-000000000003e2e732rb" };
const RC = { id: "732e0000-0000-4000-8000-000000000004", email: "ra732-rc@e2e.invalid", sessionId: "732e0000-0000-4000-8000-000000000004e2e732rc" };
const USERS = [OPS, RA, RB, RC];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);

/** RA-732c/d/g pin the stored words, so the fixtures are fixed synthetic text. */
const ANSWER_TEXT = "ra732 typed answer";
const CHAT_TEXT = "ra732 hello";
const SECTORS: readonly InterviewSector[] = ["solar_hybrid"];
const GUIDE = [{ guideId: "A4", bankVersion: "A4@2" }];

const probe = createProbe("EBATT-732");

let seeded = false;
/** RA-732c's `GET /me` snapshot, compared JSON-equal by RA-732e (A4: no hard-coded count). */
let snapshot: { answers: string; progress: string } | null = null;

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
const resultOf = (r: ProbeResponse): Json => obj(obj(parseJson(r.text)).result);
const errorOf = (r: ProbeResponse): Json => obj(obj(parseJson(r.text)).error);
const detailsOf = (r: ProbeResponse): Json => obj(errorOf(r).details);
const codeOf = (r: ProbeResponse): string => String(detailsOf(r).code ?? "");

/** The first column of the first row as a string; every D1 read here is a scalar or a count. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}
const countOf = (sql: string): number => Number(valueOf(sql) || "0");
const idList = (ids: readonly string[]): string => ids.map((id) => sqlLit(id)).join(", ");

const respondentOf = (invitationId: string): string =>
  valueOf(`SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(invitationId)}`);
const responseOf = (invitationId: string): string => {
  const respondent = respondentOf(invitationId);
  if (respondent === "") return "";
  return valueOf(`SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(respondent)}`);
};
const messagesOf = (responseId: string): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`,
);

/** One request exactly as a screen sends it, plus the fixture's cookie (headers merged). */
function send(request: InterviewRequest, sessionId: string): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-732-probe",
    "x-forwarded-for": "127.0.0.1",
    cookie: `${COOKIE}=${sessionId}`,
  };
  const contentType = new Headers(request.init.headers as HeadersInit | undefined).get("content-type");
  if (contentType !== null) headers["content-type"] = contentType;
  const method = typeof request.init.method === "string" ? request.init.method : "GET";
  return probeFetch(`${BASE_URL}${request.path}`, {
    method,
    headers,
    body: typeof request.init.body === "string" ? request.init.body : undefined,
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-732 ${method} ${request.path}` });
}

const meOf = (sessionId: string): Promise<ProbeResponse> => send(meRequest(), sessionId);

/** Every row this probe owns, FK-safe (children first), by fixture identity only. */
function cleanup(): void {
  const respondents = `SELECT id FROM interview_respondents
    WHERE invitation_id IN (${idList([INVITATION_RA, INVITATION_RB, INVITATION_RC])})`;
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondents})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_responses WHERE respondent_id IN (${respondents});
DELETE FROM interview_consents WHERE respondent_id IN (${respondents});
DELETE FROM interview_respondents
 WHERE invitation_id IN (${idList([INVITATION_RA, INVITATION_RB, INVITATION_RC])});
DELETE FROM interview_invitations
 WHERE id IN (${idList([INVITATION_RA, INVITATION_RB, INVITATION_RC])})
    OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations
 WHERE id IN (${idList([CONFIRMATION_AI, CONFIRMATION_FORM])});
DELETE FROM interview_cohorts WHERE id IN (${idList([COHORT_AI, COHORT_FORM])});
DELETE FROM memberships WHERE user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/membership → cohorts/gates → invitations. */
function seed(): void {
  const userRows = USERS.map((user, index) => {
    const role = user === OPS ? "super_admin" : "user";
    return `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid', 'business', 'RA',
      ${sqlLit(`732r${index + 1}`)}, 'active', 'ebatt', ${sqlLit(role)})`;
  }).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
      '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const invitationRows = [INVITATION_RA, INVITATION_RB, INVITATION_RC].map((id, index) => {
    const user = [RA, RB, RC][index];
    const cohort = id === INVITATION_RC ? COHORT_FORM : COHORT_AI;
    const confirmation = id === INVITATION_RC ? CONFIRMATION_FORM : CONFIRMATION_AI;
    return `(${sqlLit(id)}, ${sqlLit(cohort)}, ${sqlLit(user.email)},
      ${sqlLit(`RA 732 Respondent ${index + 1}`)}, 'RA 732 Synthetic Firm', 'installer', 'sent',
      ${sqlLit(confirmation)}, datetime('now'), ${sqlLit(OPS.id)})`;
  }).join(",\n  ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userRows};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionRows};
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${sqlLit(OPS.id)}, 'org_ebatt', 'owner', 'operator');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES
  (${sqlLit(COHORT_AI)}, 'invited', 'A4', 'EBATT-732 RA ai cohort', 1, 'open', ${sqlLit(OPS.id)}),
  (${sqlLit(COHORT_FORM)}, 'invited', 'A4', 'EBATT-732 RA form cohort', 0, 'open', ${sqlLit(OPS.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES
  (${sqlLit(CONFIRMATION_AI)}, ${sqlLit(COHORT_AI)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(OPS.id)}),
  (${sqlLit(CONFIRMATION_FORM)}, ${sqlLit(COHORT_FORM)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(OPS.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES
  ${invitationRows};`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    {
      name: "invitations",
      sql: `SELECT id FROM interview_invitations
        WHERE id IN (${idList([INVITATION_RA, INVITATION_RB, INVITATION_RC])})
           OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    {
      name: "respondents",
      sql: `SELECT id FROM interview_respondents
        WHERE invitation_id IN (${idList([INVITATION_RA, INVITATION_RB, INVITATION_RC])})`,
    },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id IN (${idList([COHORT_AI, COHORT_FORM])})` },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations
        WHERE id IN (${idList([CONFIRMATION_AI, CONFIRMATION_FORM])})`,
    },
    { name: "users", sql: `SELECT id FROM users WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const KEY_PRESENT = "an Anthropic key is configured for this preview; this probe must not call a model";

/** A4: the probe must never reach a model, so a key in any preview env file aborts it by name. */
function assertNoAnthropicKey(): void {
  for (const name of [".dev.vars", ".env", ".env.local", ".env.production"]) {
    const path = join(process.cwd(), name);
    if (!existsSync(path)) continue;
    if (/^\s*ANTHROPIC_API_KEY\s*=/m.test(readFileSync(path, "utf-8"))) throw new Error(KEY_PRESENT);
  }
}

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  assertNoAnthropicKey();
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'interview_cohorts', 'interview_gate_confirmations',
     'interview_invitations', 'interview_respondents', 'interview_consents', 'interview_responses',
     'interview_answers', 'interview_messages')`);
  if (tables.length !== 11) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/11) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await probeFetch(`${BASE_URL}${INTERVIEW_CHAT_PATH}`, {
    method: "POST",
    headers: { "user-agent": "ebatt-ra-732-probe", "x-forwarded-for": "127.0.0.1", "content-type": "application/json" },
    body: JSON.stringify({ text: "ra732 preflight" }),
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-732 POST ${INTERVIEW_CHAT_PATH}` });
  if (anonymous.status === 404) {
    throw new Error(
      `anonymous POST ${INTERVIEW_CHAT_PATH} answered 404 instead of 401 — the preview was built ` +
        "without the chat route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous POST ${INTERVIEW_CHAT_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** The start body the sector step sends; `modes` is what RA-732a read on offer. */
function startOf(modes: readonly ("form" | "ai" | "upload")[]) {
  return startBody({
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    modes: [...modes],
    sectors: SECTORS,
    sectorOther: "",
  });
}

/** RA-732a: each respondent's offer equals `interviewModesOnOffer` for its cohort (A4, A1). */
async function legA(): Promise<string | null> {
  const ra = await meOf(RA.sessionId);
  const rc = await meOf(RC.sessionId);
  const raModes = JSON.stringify(resultOf(ra).modesOnOffer);
  const rcModes = JSON.stringify(resultOf(rc).modesOnOffer);
  const aiCohort = JSON.stringify(interviewModesOnOffer(true));
  const formCohort = JSON.stringify(interviewModesOnOffer(false));
  const ok = ra.status === HTTP_OK && rc.status === HTTP_OK &&
    String(resultOf(ra).stage) === "consent" && String(resultOf(rc).stage) === "consent" &&
    raModes === aiCohort && rcModes === formCohort;
  return ok ? null
    : `RA ${ra.status}/${String(resultOf(ra).stage)} offerMatches=${raModes === aiCohort}, ` +
      `RC ${rc.status}/${String(resultOf(rc).stage)} offerMatches=${rcModes === formCohort}`;
}

/** RA-732b: the start path follows the offer; the per-respondent answer equals the flag (A1). */
async function legB(): Promise<string | null> {
  const before = await meOf(RA.sessionId);
  const aiOffered = Array.isArray(resultOf(before).modesOnOffer) &&
    (resultOf(before).modesOnOffer as unknown[]).includes("ai");
  const raStart = await send(startRequest(startOf(aiOffered ? ["form", "ai"] : ["form"])), RA.sessionId);
  const raAfter = await meOf(RA.sessionId);
  const guides = JSON.stringify(resultOf(raStart).guides);
  const rcAi = await send(startRequest(startOf(["form", "ai"])), RC.sessionId);
  const rcForm = await send(startRequest(startOf(["form"])), RC.sessionId);
  const rcAfter = await meOf(RC.sessionId);
  const offered = interviewerOffered(resultOf(raAfter) as unknown as RespondentMeView);
  const ok = raStart.status === HTTP_CREATED && guides === JSON.stringify(GUIDE) &&
    offered === INTERVIEW_AI_MODE_RELEASED &&
    rcAi.status === HTTP_BAD_REQUEST && codeOf(rcAi) === "mode_not_offered" &&
    rcForm.status === HTTP_CREATED &&
    interviewerOffered(resultOf(rcAfter) as unknown as RespondentMeView) === false;
  if (!ok) {
    return `RA start ${raStart.status} guidesMatch=${guides === JSON.stringify(GUIDE)}, ` +
      `offered=${offered} flag=${INTERVIEW_AI_MODE_RELEASED}, RC ai ${rcAi.status}/${codeOf(rcAi)}, ` +
      `RC form ${rcForm.status}`;
  }
  const respondent = respondentOf(INVITATION_RA);
  if (respondent === "") return "RA respondent id not found in D1 after a 201 start";
  runSqlite(`UPDATE interview_consents SET modes_json = '["form","ai"]'
     WHERE respondent_id = ${sqlLit(respondent)} AND superseded_at IS NULL`);
  return null;
}

/** RA-732c: one answer through the screen's request, then the snapshot RA-732e re-reads. */
async function legC(): Promise<string | null> {
  const r = await send(answerRequest(answerBody("A4", "A4.01", ANSWER_TEXT)), RA.sessionId);
  const me = await meOf(RA.sessionId);
  const result = resultOf(me);
  snapshot = { answers: JSON.stringify(result.answers ?? null), progress: JSON.stringify(result.progress ?? null) };
  const ok = r.status === HTTP_OK && me.status === HTTP_OK && snapshot.answers !== "null" &&
    snapshot.progress !== "null";
  return ok ? null
    : `PUT ${r.status}/${codeOf(r)}, GET ${me.status}, snapshot=${snapshot.answers !== "null" && snapshot.progress !== "null"}`;
}

/** RA-732d: the body is `{ text }` only, the keyless turn is a stored 503, classified as fallback. */
async function legD(): Promise<string | null> {
  const responseId = responseOf(INVITATION_RA);
  if (responseId === "") return "RA response not found in D1 after RA-732b";
  const request = chatRequest(CHAT_TEXT);
  const body = JSON.parse(String(request.init.body)) as Json;
  const keys = JSON.stringify(Object.keys(body).sort());
  const r = await send(request, RA.sessionId);
  const envelope = parseJson(r.text);
  const outcome = chatOutcome(r.status, envelope);
  const rows = runSqlite(`SELECT seq, role, content FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)}`);
  const row = rows[0] ?? {};
  const exact = rows.length === 1 && Number(row.seq) === 1 && String(row.role) === "respondent" &&
    String(row.content) === CHAT_TEXT;
  const ok = keys === JSON.stringify(["text"]) && r.status === HTTP_UNAVAILABLE &&
    codeOf(r) === "ai_unavailable" && String(detailsOf(r).fallback) === "form" &&
    outcome.kind === "fallback" && outcome.code === "ai_unavailable" && exact;
  return ok ? null
    : `bodyKeysMatch=${keys === JSON.stringify(["text"])}, POST ${r.status}/${codeOf(r)} ` +
      `fallback=${String(detailsOf(r).fallback)}, outcome=${outcome.kind}` +
      `${outcome.kind === "fallback" ? `/${outcome.code}` : ""}, rows=${rows.length}, exact=${exact}`;
}

/** RA-732e: nothing recorded is lost — answers and progress equal the RA-732c snapshot. */
async function legE(): Promise<string | null> {
  const me = await meOf(RA.sessionId);
  const result = resultOf(me);
  const answers = JSON.stringify(result.answers ?? null);
  const progress = JSON.stringify(result.progress ?? null);
  const ok = me.status === HTTP_OK && snapshot !== null && answers === snapshot.answers &&
    progress === snapshot.progress && String(result.stage) === "answering";
  return ok ? null
    : `GET ${me.status} stage=${String(result.stage)}, answersEqual=${snapshot !== null && answers === snapshot.answers}, ` +
      `progressEqual=${snapshot !== null && progress === snapshot.progress}`;
}

/**
 * RA-732f: the offer is the AI cohort's (it names ai only once released) and this respondent's
 * consent is form-only, so chat is refused.
 */
async function legF(): Promise<string | null> {
  const start = await send(startRequest(startOf(["form"])), RB.sessionId);
  const me = await meOf(RB.sessionId);
  const result = resultOf(me);
  const offer = JSON.stringify(result.modesOnOffer);
  const offered = interviewerOffered(result as unknown as RespondentMeView);
  const r = await send(chatRequest(CHAT_TEXT), RB.sessionId);
  const outcome = chatOutcome(r.status, parseJson(r.text));
  const responseId = responseOf(INVITATION_RB);
  const rows = responseId === "" ? -1 : messagesOf(responseId);
  const ok = start.status === HTTP_CREATED && me.status === HTTP_OK &&
    offer === JSON.stringify(interviewModesOnOffer(true)) && offered === false &&
    r.status === HTTP_FORBIDDEN && codeOf(r) === "ai_not_consented" &&
    outcome.kind === "fallback" && rows === 0;
  return ok ? null
    : `RB start ${start.status}, offerMatches=${offer === JSON.stringify(interviewModesOnOffer(true))}, ` +
      `offered=${offered}, POST ${r.status}/${codeOf(r)}, outcome=${outcome.kind}, rows=${rows}`;
}

/** RA-732g: the operator sees the stored turn, and the form answer keeps its own source. */
async function legG(): Promise<string | null> {
  const responseId = responseOf(INVITATION_RA);
  if (responseId === "") return "RA response not found in D1 after RA-732b";
  const r = await send(responseRequest(responseId), OPS.sessionId);
  const detail = resultOf(r) as unknown as ResponseDetailResult;
  const transcript = Array.isArray(detail.transcript) ? detail.transcript : [];
  const first = transcript[0];
  const answer = (Array.isArray(detail.answers) ? detail.answers : [])
    .find((entry) => entry.questionId === "A4.01");
  const ok = r.status === HTTP_OK && transcript.length === 1 && first !== undefined &&
    first.seq === 1 && first.role === "respondent" && first.content === CHAT_TEXT &&
    answer !== undefined && answer.source === "form" && answer.aiSummary === null;
  return ok ? null
    : `GET ${r.status}/${codeOf(r)}, transcriptRows=${transcript.length}, ` +
      `seq1RoleMatches=${first !== undefined && first.seq === 1 && first.role === "respondent"}` +
      `contentMatches=${first !== undefined && first.content === CHAT_TEXT}, ` +
      `answerPresent=${answer !== undefined}, sourceForm=${answer !== undefined && answer.source === "form"}, ` +
      `summaryNull=${answer !== undefined && answer.aiSummary === null}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-732 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "732-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-732 seeded ${RA.email} / ${RB.email} / ${RC.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("732a", legA);
      await probe.leg("732b", legB);
      await probe.leg("732c", legC);
      await probe.leg("732d", legD);
      await probe.leg("732e", legE);
      await probe.leg("732f", legF);
      await probe.leg("732g", legG);
    }
  } catch (error) {
    probe.fail("732-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-ai-ui.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-732 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
