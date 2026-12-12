/**
 * EBATT-730 Sprints 8-9 §8.A Runtime Acceptance — the interview console's evidence board, the verdict
 * form's server half and the export and file links on a real Workers preview (SPEC §8.A, amendments A3,
 * A5, A11). Browser-free, model-free, email-free. Legs RA-730a-k.
 *
 * Run against the routes-stripped preview whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare build && npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-console-evidence
 *
 * `PROBE_SEED_ONLY=1` runs cleanup → seed → cleanup and prints `EBATT-730 seed ok` (no preview needed).
 *
 * The probe imports no `src/components/**` (`@/` alias, `"use client"`): every request below is built
 * by the same exported functions the console uses, so it proves the server half of the board and the
 * verdict writes. The board's client states are jsdom-tested (evidence-board.test.tsx). A FAIL line
 * prints HTTP statuses, `details.code`, counts and booleans only — never a body, a name or an answer
 * text (A11). Every seeded value goes through `sqlLit`, and the exit status is computed after
 * `finally` (`probe.finish()`). Legs d, f and h compare against the baseline read in this run, because
 * the OD-35 counter is global over local D1 (pipeline-lessons.md).
 */
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import {
  OPERATOR_CONSOLE_PATH,
  artefactDownloadRequest,
  evidenceRequest,
  exportRequest,
  listResponsesRequest,
  od35Progress,
  orderedAnswerRows,
  responseRequest,
  reviewFormBody,
  reviewFormInput,
  reviewRequest,
  verdictFormBody,
  verdictFormInput,
  verdictRequest,
  type OperatorRequest,
  type ResponseDetailResult,
} from "../src/lib/interviews/operator-api";
import type { ReviewBody } from "../src/lib/interviews/review-writer";
import type { VerdictBody } from "../src/lib/interviews/verdict-queries";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

const COHORT_ID = "icoh_730ra";
const CONFIRMATION_ID = "igc_730ra";
const INVITATION_ID = "iinv_730ra";
const RESPONDENT_ID = "irp_730ra";
const CONSENT_ID = "ico_730ra";
const RESPONSE_ID = "irs_730ra";
const FIXTURE_EMAILS = "ra730-%@e2e.invalid";
const RESPONDENT_EMAIL = "ra730-respondent@e2e.invalid";
const ORGANISATION = "RA 730 Org";

/** The pinned A4@2 set: eleven A4 questions and the common closing question (12 answers). */
const A4_QUESTION_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];
/** The export's row count: one row per seeded answer (Sprint 9, leg i). */
const EXPORT_ANSWER_ROWS = A4_QUESTION_IDS.length;
/** A file id no run creates, so the download route's own 404 is reachable (Sprint 9, leg k). */
const MISSING_ARTEFACT_ID = "iart_730_missing";

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
}

const OPS: Fixture = {
  id: "730e0000-0000-4000-8000-000000000001",
  email: "ra730-ops@e2e.invalid",
  role: "super_admin",
  sessionId: "730e0000-0000-4000-8000-000000000001e2e730ops",
};
const OPA: Fixture = {
  id: "730e0000-0000-4000-8000-000000000002",
  email: "ra730-opa@e2e.invalid",
  role: "admin",
  sessionId: "730e0000-0000-4000-8000-000000000002e2e730opa",
};
const USERS = [OPS, OPA];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const probe = createProbe("EBATT-730");

let seeded = false;
/** RA-730d's counter baseline; RA-730f and RA-730h compare against it (the counter is global). */
let baseline: number | null = null;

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

const reviewRows = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_reviews WHERE response_id = ${sqlLit(RESPONSE_ID)}`);
const verdictRows = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id = ${sqlLit(RESPONSE_ID)}`);

/** One request exactly as a builder returns it, plus the fixture's cookie. */
function send(request: OperatorRequest, user: Fixture = OPA): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-730-probe",
    "x-forwarded-for": "127.0.0.1",
    cookie: `${COOKIE}=${user.sessionId}`,
  };
  const contentType = new Headers(request.init.headers as HeadersInit | undefined).get("content-type");
  if (contentType !== null) headers["content-type"] = contentType;
  const method = typeof request.init.method === "string" ? request.init.method : "GET";
  return probeFetch(`${BASE_URL}${request.path}`, {
    method,
    headers,
    body: typeof request.init.body === "string" ? request.init.body : undefined,
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-730 ${method} ${request.path}` });
}

/** A page request with `redirect: "manual"`, so a 307 is readable rather than followed. */
function callPage(path: string, user: Fixture = OPA): Promise<ProbeResponse> {
  return probeFetch(`${BASE_URL}${path}`, {
    method: "GET",
    redirect: "manual",
    headers: {
      "user-agent": "ebatt-ra-730-probe",
      "x-forwarded-for": "127.0.0.1",
      cookie: `${COOKIE}=${user.sessionId}`,
    },
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-730 GET ${path}` });
}

/** Every row this probe owns, FK-safe (children first), by fixture identity only. */
function cleanup(): void {
  const responses = `SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_ID)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_verdicts WHERE response_id IN (${responses});
DELETE FROM interview_reviews WHERE response_id IN (${responses});
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_consents WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)};
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM memberships WHERE user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions → cohort chain → respondent → response. */
function seed(): void {
  const userRows = USERS.map((user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid',
    'business', 'RA', ${sqlLit(user.role === "super_admin" ? "730ops" : "730opa")}, 'active', 'ebatt',
    ${sqlLit(user.role)})`).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const staffRows = USERS.map((user) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(user.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
  const answerRows = A4_QUESTION_IDS.map((questionId, index) => `(${sqlLit(`ians_730ra_${index + 1}`)},
    ${sqlLit(RESPONSE_ID)}, ${sqlLit(questionId)}, 1, 'answered',
    ${sqlLit(`ra730 synthetic answer ${String(index + 1).padStart(2, "0")}`)}, 'form')`).join(",\n  ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userRows};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionRows};
${staffRows}
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-730 RA cohort', 0, 'open', ${sqlLit(OPS.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(OPS.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(RESPONDENT_EMAIL)},
        'RA 730 Respondent', ${sqlLit(ORGANISATION)}, 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, 'invitation',
        NULL, ${sqlLit(RESPONDENT_EMAIL)}, 'RA 730 Respondent', ${sqlLit(ORGANISATION)},
        'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES (${sqlLit(CONSENT_ID)}, ${sqlLit(RESPONDENT_ID)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        '["form"]', 'self', NULL);
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, mode, status, completion_basis,
   started_at, completed_at)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(RESPONDENT_ID)}, 'A4', 'A4@2', 'form', 'complete',
        'respondent_submitted', datetime('now'), datetime('now'));
INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES
  ${answerRows};`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    {
      name: "invitations",
      sql: `SELECT id FROM interview_invitations
        WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "gate confirmations", sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}` },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'interview_cohorts', 'interview_respondents',
     'interview_consents', 'interview_responses', 'interview_answers', 'interview_reviews',
     'interview_verdicts', 'interview_messages', 'interview_artefacts', 'interview_invitations')`);
  if (tables.length !== 13) {
    throw new Error(`local D1 is missing an interview fixture table (found ${tables.length}/13) — `
      + `apply migrations first (\`${APPLY_MIGRATIONS}\`)`);
  }
  const anonymous = await probeFetch(`${BASE_URL}${evidenceRequest().path}`,
    { method: "GET", headers: { "user-agent": "ebatt-ra-730-probe", "x-forwarded-for": "127.0.0.1" } },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-730 anonymous evidence" });
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error("anonymous GET the evidence board answered 404 instead of 401 — the preview was "
      + "built without the routes this sprint calls (stale build?)");
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET the evidence board answered ${anonymous.status}, expected 401 — `
      + "is the preview running?");
  }
}

function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** The review form's body: a call yesterday (A7: never in the future), by phone. */
function reviewBodyOf(): ReviewBody {
  const outcome = reviewFormBody({
    ...reviewFormInput(null), callDate: utcDate(-1), callMedium: "phone",
  });
  if (!outcome.ok) throw new Error(`form body refused: ${outcome.message}`);
  return outcome.body;
}

/** One verdict row's body, built by the form helper the form uses. */
function verdictBodyOf(
  hypothesisId: string, verdict: "supports" | "contradicts" | "no_evidence",
  evidenceText: string, link: string,
): VerdictBody {
  const outcome = verdictFormBody({
    ...verdictFormInput(hypothesisId, null), verdict, evidenceText, link,
  });
  if (!outcome.ok) throw new Error(`form body refused: ${outcome.message}`);
  return outcome.body;
}

/** The counter object of one board read. */
const od35Of = (r: ProbeResponse): Json => obj(resultOf(r).od35);
const idsOf = (od35: Json): string[] =>
  Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];

/** RA-730a: the console page renders the shell that mounts the list and the board. */
async function legA(): Promise<string | null> {
  const r = await callPage(OPERATOR_CONSOLE_PATH, OPS);
  const heading = r.text.includes("Interview console");
  const responses = r.text.includes('id="interview-console-responses"');
  const evidence = r.text.includes('id="interview-console-evidence"');
  return r.status === HTTP_OK && heading && responses && evidence ? null
    : `GET ${OPERATOR_CONSOLE_PATH} ${r.status}, heading=${String(heading)}, `
      + `responses=${String(responses)}, evidence=${String(evidence)}`;
}

/** RA-730b: the response list shows the seeded response and no address. */
async function legB(): Promise<string | null> {
  const r = await send(listResponsesRequest({ cohortId: COHORT_ID }), OPA);
  const rows = Array.isArray(resultOf(r).responses) ? (resultOf(r).responses as unknown[]).map(obj) : [];
  const row = rows[0] ?? {};
  const listed = rows.length === 1 && String(row.id) === RESPONSE_ID;
  const callRecorded = row.callRecorded === false;
  const verdictCount = Number(row.verdictCount) === 0;
  const hasAddress = r.text.includes("@e2e.invalid");
  return r.status === HTTP_OK && listed && row.status === "complete" && callRecorded
    && verdictCount && !hasAddress ? null
    : `GET responses ${r.status}, rows=${rows.length}, listed=${String(listed)}, `
      + `callRecorded=${String(row.callRecorded)}, verdictCount=${String(row.verdictCount)}, `
      + `hasAddress=${String(hasAddress)}`;
}

/** RA-730c: the detail serves the pinned set, its order and the goals the form renders. */
async function legC(): Promise<string | null> {
  const r = await send(responseRequest(RESPONSE_ID), OPA);
  const result = resultOf(r) as unknown as ResponseDetailResult;
  const rows = orderedAnswerRows(result);
  const orderOk = rows.length === 12
    && rows.map((row) => row.questionId).join(",") === A4_QUESTION_IDS.join(",");
  const allForm = rows.every((row) =>
    row.answer?.disposition === "answered" && row.answer?.source === "form");
  const a408 = rows.find((row) => row.questionId === "A4.08");
  const tagCount = a408 === undefined ? -1 : a408.tags.length;
  const goals = Array.isArray(result.bank?.goalHypotheses) ? result.bank.goalHypotheses : [];
  return r.status === HTTP_OK && orderOk && allForm && tagCount === 1
    && a408?.tags[0] === "H15" && goals.join(",") === "H5,H9" ? null
    : `GET detail ${r.status}, rows=${rows.length}, orderOk=${String(orderOk)}, `
      + `allForm=${String(allForm)}, A4.08 tags=${tagCount}, goals=${goals.join("|") || "(none)"}`;
}

/** RA-730d: the board's baseline; the response does not count before a call is recorded. */
async function legD(): Promise<string | null> {
  const r = await send(evidenceRequest(), OPA);
  const od35 = od35Of(r);
  baseline = r.status === HTTP_OK ? Number(od35.counted) : null;
  const ids = idsOf(od35);
  const note = String(od35.note);
  const noteOk = note.includes("tally") && note.includes("owner's recorded decisions");
  return r.status === HTTP_OK && !ids.includes(RESPONSE_ID) && noteOk ? null
    : `GET evidence ${r.status}, counted=${String(od35.counted)}, `
      + `present=${String(ids.includes(RESPONSE_ID))}, noteOk=${String(noteOk)}`;
}

/** RA-730e: a plain admin writes neither a verdict nor a review, and nothing is stored. */
async function legE(): Promise<string | null> {
  const review = await send(reviewRequest(RESPONSE_ID, reviewBodyOf()), OPA);
  const verdict = await send(verdictRequest(RESPONSE_ID, verdictBodyOf(
    "H5", "supports", "ra730 synthetic evidence H5", "answer:ians_730ra_3")), OPA);
  const reviews = reviewRows();
  const verdicts = verdictRows();
  return review.status === HTTP_FORBIDDEN && verdict.status === HTTP_FORBIDDEN
    && reviews === 0 && verdicts === 0 ? null
    : `PUT review ${review.status}/${codeOf(review)}, PUT verdict ${verdict.status}/${codeOf(verdict)}, `
      + `review rows=${reviews}, verdict rows=${verdicts}`;
}

/** RA-730f: the super_admin writes both rows; verdicts alone do not count toward the tally. */
async function legF(): Promise<string | null> {
  if (baseline === null) return "prerequisite leg d failed";
  const h5 = await send(verdictRequest(RESPONSE_ID, verdictBodyOf(
    "H5", "supports", "ra730 synthetic evidence H5", "answer:ians_730ra_3")), OPS);
  const h9 = await send(verdictRequest(RESPONSE_ID, verdictBodyOf(
    "H9", "no_evidence", "ra730 synthetic evidence H9", "")), OPS);
  const verdicts = verdictRows();
  const linked = countOf(`SELECT COUNT(*) AS n FROM interview_verdicts
     WHERE response_id = ${sqlLit(RESPONSE_ID)} AND hypothesis_id = 'H5'
       AND evidence_answer_id = ${sqlLit("ians_730ra_3")}`);
  const board = await send(evidenceRequest(), OPA);
  const od35 = od35Of(board);
  const counted = Number(od35.counted);
  const ids = idsOf(od35);
  return h5.status === HTTP_OK && h9.status === HTTP_OK && verdicts === 2 && linked === 1
    && counted === baseline && !ids.includes(RESPONSE_ID) ? null
    : `PUT H5 ${h5.status}, PUT H9 ${h9.status}, verdict rows=${verdicts}, `
      + `h5Linked=${String(linked === 1)}, counted-baseline=${counted - baseline}, `
      + `present=${String(ids.includes(RESPONSE_ID))}`;
}

/** RA-730g: the super_admin records the call, attributed to that operator. */
async function legG(): Promise<string | null> {
  const r = await send(reviewRequest(RESPONSE_ID, reviewBodyOf()), OPS);
  const review = obj(resultOf(r).review);
  const dateOk = String(review.callHeldAt) === utcDate(-1);
  const byOk = String(review.callHeldBy) === OPS.id;
  return r.status === HTTP_OK && dateOk && byOk ? null
    : `PUT review ${r.status}, dateOk=${String(dateOk)}, byOk=${String(byOk)}`;
}

/** RA-730h: the recorded call and two verdicts move the counter by exactly one. */
async function legH(): Promise<string | null> {
  if (baseline === null) return "prerequisite leg d failed";
  const r = await send(evidenceRequest(), OPA);
  const od35 = od35Of(r);
  const counted = Number(od35.counted);
  const ids = idsOf(od35);
  const progressOk = od35Progress({ counted, target: Number(od35.target) }) === `${baseline + 1} of 2`;
  return r.status === HTTP_OK && counted === baseline + 1 && ids.includes(RESPONSE_ID) && progressOk ? null
    : `GET evidence ${r.status}, counted-baseline=${counted - baseline}, `
      + `present=${String(ids.includes(RESPONSE_ID))}, progressOk=${String(progressOk)}`;
}

/** RA-730i: the CSV export without identity is one header and the 12 answers, with no address. */
async function legI(): Promise<string | null> {
  const r = await send(exportRequest(COHORT_ID, "csv", false), OPS);
  const csv = (r.headers.get("content-type") ?? "").startsWith("text/csv");
  const lines = r.text.split("\r\n").filter((line) => line !== "");
  const headerOk = (lines[0] ?? "").startsWith("cohortId,");
  const hasAddress = r.text.includes("@e2e.invalid");
  return r.status === HTTP_OK && csv && headerOk && lines.length === EXPORT_ANSWER_ROWS + 1 && !hasAddress
    ? null
    : `GET export csv ${r.status}/${codeOf(r)}, csv=${String(csv)}, headerOk=${String(headerOk)}, `
      + `lines=${lines.length}, hasAddress=${String(hasAddress)}`;
}

/** RA-730j: with identity the JSON names the respondent (equality only); a plain admin is refused. */
async function legJ(): Promise<string | null> {
  const r = await send(exportRequest(COHORT_ID, "json", true), OPS);
  const result = resultOf(r);
  const rows = Array.isArray(result.rows) ? result.rows.map(obj) : [];
  const emailOk = rows.some((row) => row.email === RESPONDENT_EMAIL);
  const refused = await send(exportRequest(COHORT_ID, "csv", false), OPA);
  return r.status === HTTP_OK && Number(result.rowCount) === EXPORT_ANSWER_ROWS
    && rows.length === EXPORT_ANSWER_ROWS && emailOk && refused.status === HTTP_FORBIDDEN ? null
    : `GET export json ${r.status}/${codeOf(r)}, rowCount=${String(result.rowCount)}, `
      + `emailOk=${String(emailOk)}, admin csv ${refused.status}/${codeOf(refused)}`;
}

/** RA-730k: the file link's path reaches the download route (its own 404 code, not the framework's page). */
async function legK(): Promise<string | null> {
  const r = await send(artefactDownloadRequest(MISSING_ARTEFACT_ID), OPS);
  return r.status === HTTP_NOT_FOUND && codeOf(r) === "artefact_not_found" ? null
    : `GET download ${r.status}/${codeOf(r) || "(no code)"}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-730 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail("730-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`);
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-730 seeded ${OPA.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("730a", legA);
      await probe.leg("730b", legB);
      await probe.leg("730c", legC);
      await probe.leg("730d", legD);
      await probe.leg("730e", legE);
      await probe.leg("730f", legF);
      await probe.leg("730g", legG);
      await probe.leg("730h", legH);
      await probe.leg("730i", legI);
      await probe.leg("730j", legJ);
      await probe.leg("730k", legK);
    }
  } catch (error) {
    probe.fail("730-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-console-evidence.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-730 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
