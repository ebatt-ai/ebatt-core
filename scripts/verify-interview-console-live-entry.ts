/**
 * EBATT-731 Sprint 5 §8.A Runtime Acceptance — the interview console's live-entry form on a real
 * Workers preview (SPEC §8.A, amendment A11). Browser-free, model-free, email-free. Legs RA-731a-i.
 *
 * Run against the routes-stripped preview whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare build && npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-console-live-entry
 *
 * `PROBE_SEED_ONLY=1` runs cleanup → seed → cleanup and prints `EBATT-731 seed ok` (no preview needed).
 *
 * The probe imports no `src/components/**` (`@/` alias, `"use client"`): every request below is built
 * by the same exported functions the form uses, so it proves the server half of the form. The click
 * path is jsdom-tested (live-entry-form.test.tsx) and listed as a manual browser checklist. A FAIL
 * line prints HTTP statuses, `details.code`, counts and booleans only — never a body, a name or an
 * answer text (A11). Every seeded value goes through `sqlLit`, and the exit status is computed after
 * `finally` (`probe.finish()`).
 */
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  activeConsentText,
  INTERVIEW_ACTIVE_CONSENT_VERSION,
  INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
} from "../src/lib/interviews/content/consent-texts";
import {
  OPERATOR_CONSOLE_PATH,
  emptyLiveEntryRespondent,
  gateRequest,
  listResponsesRequest,
  liveEntryBankRequest,
  liveEntryBody,
  liveEntryConsentNoticeText,
  liveEntryRecordedText,
  liveEntryRefusalText,
  liveEntryRequest,
  type GateViewConsentText,
  type LiveEntryAnswerDraft,
  type LiveEntryBody,
  type LiveEntryBodyInput,
  type LiveEntryResult,
  type OperatorRequest,
} from "../src/lib/interviews/operator-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const COHORT_ID = "icoh_731ra";
const FIXTURE_EMAILS = "ra731-%@e2e.invalid";
const DECLINED_QUESTION_ID = "A4.06";
const MISSING_QUESTION_ID = "A4.05";
const STALE_CONSENT_VERSION = "consent@0";

interface Fixture {
  id: string;
  email: string;
  role: "super_admin" | "admin";
  sessionId: string;
}

const OPA: Fixture = {
  id: "731e0000-0000-4000-8000-000000000001",
  email: "ra731-opa@e2e.invalid",
  role: "admin",
  sessionId: "731e0000-0000-4000-8000-000000000001e2e731opa",
};

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const probe = createProbe("EBATT-731");
let seeded = false;
let questionIds: string[] = [];
let consentVersion = "";
let responseId = "";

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

/** One request exactly as a builder returns it, plus the fixture's cookie. */
function send(request: OperatorRequest, user: Fixture = OPA): Promise<ProbeResponse> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-731-probe",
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
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-731 ${method} ${request.path}` });
}

/** A page request with `redirect: "manual"`, so a 307 is readable rather than followed. */
function callPage(path: string, user: Fixture = OPA): Promise<ProbeResponse> {
  return probeFetch(`${BASE_URL}${path}`, {
    method: "GET",
    redirect: "manual",
    headers: {
      "user-agent": "ebatt-ra-731-probe",
      "x-forwarded-for": "127.0.0.1",
      cookie: `${COOKIE}=${user.sessionId}`,
    },
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-731 GET ${path}` });
}

/** Every row this probe owns, FK-safe (children first), by fixture identity only. */
function cleanup(): void {
  const respondentIds = `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}`;
  const responseIds = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responseIds});
DELETE FROM interview_messages WHERE response_id IN (${responseIds});
DELETE FROM interview_reviews WHERE response_id IN (${responseIds});
DELETE FROM interview_verdicts WHERE response_id IN (${responseIds});
DELETE FROM interview_artefacts WHERE respondent_id IN (${respondentIds});
DELETE FROM interview_responses WHERE respondent_id IN (${respondentIds});
DELETE FROM interview_consents WHERE respondent_id IN (${respondentIds});
DELETE FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)};
DELETE FROM interview_invitations
 WHERE cohort_id = ${sqlLit(COHORT_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(OPA.id)};
DELETE FROM user_sessions
 WHERE id = ${sqlLit(OPA.sessionId)} OR user_id = ${sqlLit(OPA.id)};
DELETE FROM users
 WHERE id = ${sqlLit(OPA.id)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: user → session/membership → cohort. The route creates the rest. */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(OPA.id)}, ${sqlLit(OPA.email)}, 1, 'e2e.invalid', 'business', 'RA', '731opa',
        'active', 'ebatt', ${sqlLit(OPA.role)});
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(OPA.sessionId)}, ${sqlLit(OPA.id)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1);
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${sqlLit(OPA.id)}, 'org_ebatt', 'owner', 'operator');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-731 RA cohort', 0, 'open',
        ${sqlLit(OPA.id)});`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "users", sql: `SELECT id FROM users
        WHERE id = ${sqlLit(OPA.id)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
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
  const anonymous = await probeFetch(`${BASE_URL}${listResponsesRequest({ cohortId: COHORT_ID }).path}`,
    { method: "GET", headers: { "user-agent": "ebatt-ra-731-probe", "x-forwarded-for": "127.0.0.1" } },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-731 anonymous responses" });
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error("anonymous GET the responses list answered 404 instead of 401 — the preview was "
      + "built without the routes this sprint calls (stale build?)");
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET the responses list answered ${anonymous.status}, expected 401 — `
      + "is the preview running?");
  }
}

function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** The form's drafts for a full A4@2 interview; `missing` leaves one question unrecorded (D5). */
function drafts(
  ids: readonly string[],
  version: string,
  missing: string | null,
  attested: boolean,
): LiveEntryBodyInput {
  const answers: Record<string, LiveEntryAnswerDraft> = {};
  ids.forEach((id, index) => {
    if (id === missing) answers[id] = { disposition: null, text: "" };
    else if (id === DECLINED_QUESTION_ID) answers[id] = { disposition: "declined", text: "" };
    else answers[id] = { disposition: "answered", text: `RA synthetic answer ${index + 1}` };
  });
  return {
    cohortId: COHORT_ID,
    guideId: "A4",
    consentTextVersion: version,
    today: utcDate(0),
    questionIds: ids,
    answers,
    respondent: {
      ...emptyLiveEntryRespondent(),
      personName: "RA 731 Respondent",
      organisationName: "RA 731 Synthetic Firm",
      channelRole: "installer",
      sectors: ["solar_hybrid"],
      date: utcDate(-1),
      medium: "in_person",
      presentNames: "RA synthetic interviewer",
      noticeGivenMethod: "read_aloud",
      noticeGivenDate: utcDate(-1),
      attested,
    },
  };
}

/** The body the form would send; a refusal here is this leg's failure. */
function bodyOf(input: LiveEntryBodyInput): LiveEntryBody {
  const outcome = liveEntryBody(input);
  if (!outcome.ok) throw new Error(`liveEntryBody refused: ${outcome.message}`);
  return outcome.body;
}

const respondentCount = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}`);

/** RA-731a: the console page renders the shell that mounts the form (A11 page preflight). */
async function legA(): Promise<string | null> {
  const r = await callPage(OPERATOR_CONSOLE_PATH);
  const heading = r.text.includes("Interview console");
  const cohorts = r.text.includes(">Cohorts<");
  return r.status === HTTP_OK && heading && cohorts ? null
    : `GET ${OPERATOR_CONSOLE_PATH} ${r.status}, heading=${String(heading)}, cohorts=${String(cohorts)}`;
}

/** RA-731b: the tag-free A4 set the form renders (D2). */
async function legB(): Promise<string | null> {
  const r = await send(liveEntryBankRequest("A4"));
  const result = resultOf(r);
  const questions = Array.isArray(result.questions) ? result.questions.map(obj) : [];
  questionIds = questions.map((question) => String(question.id));
  const last = questionIds.at(-1) ?? "";
  const withTags = questions.filter((question) => "tags" in question).length;
  const ok = r.status === HTTP_OK && result.version === "A4@2" && questions.length === 12
    && last === "CC.01" && withTags === 0;
  return ok ? null
    : `GET bank ${r.status}, version=${String(result.version)}, questions=${questions.length}, `
      + `last=${last}, withTags=${withTags}`;
}

/** RA-731c: the cohort gate reports the active consent notice and its legal status (A2). */
async function legC(): Promise<string | null> {
  const r = await send(gateRequest(COHORT_ID));
  const consent = obj(resultOf(r).consentText);
  consentVersion = String(consent.version ?? "");
  const legalStatus = String(consent.legalStatus ?? "");
  const notice = liveEntryConsentNoticeText(consent as unknown as GateViewConsentText);
  const expectedStatus = activeConsentText().legalStatus;
  const ok = r.status === HTTP_OK && consentVersion === INTERVIEW_ACTIVE_CONSENT_VERSION
    && legalStatus === expectedStatus && (notice !== null) === (legalStatus !== "approved");
  return ok ? null
    : `GET gate ${r.status}, version=${consentVersion}, legalStatus=${legalStatus}, `
      + `notice=${String(notice !== null)}, expected=${expectedStatus}`;
}

/** RA-731d: the request the form builds records a complete operator-attested interview. */
async function legD(): Promise<string | null> {
  if (questionIds.length === 0 || consentVersion === "") return "prerequisite leg b/c failed";
  const r = await send(liveEntryRequest(bodyOf(drafts(questionIds, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, null, true))));
  const result = resultOf(r);
  responseId = String(result.responseId ?? "");
  const recorded = liveEntryRecordedText(result as unknown as LiveEntryResult);
  const respondents = countOf(`SELECT COUNT(*) AS n FROM interview_respondents
     WHERE cohort_id = ${sqlLit(COHORT_ID)} AND source = 'operator_entry'`);
  const consents = countOf(`SELECT COUNT(*) AS n FROM interview_consents c
     JOIN interview_respondents p ON p.id = c.respondent_id
    WHERE p.cohort_id = ${sqlLit(COHORT_ID)} AND c.method = 'operator_attested'
      AND c.recorded_by = ${sqlLit(OPA.id)}
      AND c.consent_text_version = ${sqlLit(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION)}`);
  const responses = countOf(`SELECT COUNT(*) AS n FROM interview_responses
     WHERE id = ${sqlLit(responseId)} AND status = 'complete'
       AND completion_basis = 'operator_entry' AND bank_version = 'A4@2'`);
  const answers = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id = ${sqlLit(responseId)} AND source = 'operator_entry'`);
  const declined = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id = ${sqlLit(responseId)} AND question_id = ${sqlLit(DECLINED_QUESTION_ID)}
       AND disposition = 'declined' AND answer_text IS NULL`);
  const ok = r.status === HTTP_CREATED && result.source === "operator_entry"
    && result.consentMethod === "operator_attested" && result.status === "complete"
    && result.bankVersion === "A4@2" && Number(result.answerCount) === 12
    && recorded.startsWith("Recorded: 12 answers to guide A4 (A4@2).")
    && respondents === 1 && consents === 1 && responses === 1 && answers === 12 && declined === 1;
  return ok ? null
    : `POST ${r.status}, source=${String(result.source)}, answerCount=${String(result.answerCount)}, `
      + `respondents=${respondents}, consents=${consents}, responses=${responses}, `
      + `answers=${answers}, declinedNoText=${declined}`;
}

/** RA-731e: the response list the console shows names the entry and its source. */
async function legE(): Promise<string | null> {
  const r = await send(listResponsesRequest({ cohortId: COHORT_ID }));
  const rows = Array.isArray(resultOf(r).responses) ? (resultOf(r).responses as unknown[]).map(obj) : [];
  const row = rows.find((entry) => String(entry.id) === responseId);
  const ok = r.status === HTTP_OK && row !== undefined
    && row.respondentSource === "operator_entry" && row.completionBasis === "operator_entry";
  return ok ? null
    : `GET responses ${r.status}, rows=${rows.length}, `
      + `listed=${String(row !== undefined)}, source=${String(row?.respondentSource)}, `
      + `basis=${String(row?.completionBasis)}`;
}

/** RA-731f: a missing core question is refused 400 naming it, and nothing is written. */
async function legF(): Promise<string | null> {
  if (questionIds.length === 0 || consentVersion === "") return "prerequisite leg b/c failed";
  const outcome = liveEntryBody(drafts(questionIds, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, MISSING_QUESTION_ID, true));
  if (!outcome.ok) return `liveEntryBody refused: ${outcome.message}`;
  const r = await send(liveEntryRequest(outcome.body));
  const ids = Array.isArray(detailsOf(r).questionIds)
    ? (detailsOf(r).questionIds as unknown[]).map(String) : [];
  const text = liveEntryRefusalText(String(errorOf(r).message ?? ""), detailsOf(r));
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "core_question_missing"
    && ids.join(",") === MISSING_QUESTION_ID && text.endsWith(`: ${MISSING_QUESTION_ID}`)
    && respondentCount() === 1;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, questionIds=${ids.join("|") || "(none)"}, `
      + `named=${String(text.endsWith(`: ${MISSING_QUESTION_ID}`))}, respondents=${respondentCount()}`;
}

/** RA-731g: an unticked attestation is refused by the form helper, and nothing is sent (A11). */
async function legG(): Promise<string | null> {
  if (questionIds.length === 0 || consentVersion === "") return "prerequisite leg b/c failed";
  const outcome = liveEntryBody(drafts(questionIds, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, null, false));
  const ok = !outcome.ok && outcome.message === "Tick the attestation before recording."
    && respondentCount() === 1;
  return ok ? null
    : `form-body refused=${String(!outcome.ok)}, respondents=${respondentCount()}`;
}

/** RA-731h: a forged attestation is refused by the server as invalid_body (A11). */
async function legH(): Promise<string | null> {
  if (questionIds.length === 0 || consentVersion === "") return "prerequisite leg b/c failed";
  const body = { ...bodyOf(drafts(questionIds, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, null, true)), consentAttested: false };
  const r = await send(liveEntryRequest(body as unknown as LiveEntryBody));
  const fields = Array.isArray(detailsOf(r).fields)
    ? (detailsOf(r).fields as unknown[]).map(String) : [];
  const text = liveEntryRefusalText(String(errorOf(r).message ?? ""), detailsOf(r));
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "invalid_body"
    && fields.includes("consentAttested") && text.includes("Tick the consent attestation.")
    && respondentCount() === 1;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, fields=${fields.join("|") || "(none)"}, `
      + `attestation=${String(text.includes("Tick the consent attestation."))}, respondents=${respondentCount()}`;
}

/** RA-731i: a stale consent notice version is refused 409 and writes nothing (A7). */
async function legI(): Promise<string | null> {
  if (questionIds.length === 0 || consentVersion === "") return "prerequisite leg b/c failed";
  const r = await send(liveEntryRequest(bodyOf(
    drafts(questionIds, STALE_CONSENT_VERSION, null, true))));
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "consent_text_changed"
    && respondentCount() === 1;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, respondents=${respondentCount()}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-731 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail("731-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`);
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-731 seeded ${OPA.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("731a", legA);
      await probe.leg("731b", legB);
      await probe.leg("731c", legC);
      await probe.leg("731d", legD);
      await probe.leg("731e", legE);
      await probe.leg("731f", legF);
      await probe.leg("731g", legG);
      await probe.leg("731h", legH);
      await probe.leg("731i", legI);
    }
  } catch (error) {
    probe.fail("731-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-console-live-entry.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-731 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
