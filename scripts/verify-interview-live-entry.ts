/**
 * EBATT-726 Sprints 4-5 §8.A Runtime Acceptance — live entry, the OD-35 operator-entry path and the cohort
 * export on a real Workers preview (SPEC §8.A, A9). Browser-free, model-free, email-free. RA-726k/l:
 * A4's contact guards (PROVISIONAL).
 *
 * Run against the routes-stripped preview (the Host leg sends kereru.example) whose local D1 is
 * migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788          # build + preview, -c wrangler.dev.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-live-entry
 *
 * `PROBE_SEED_ONLY=1` runs cleanup → seed → cleanup and prints `EBATT-726 seed ok` (no preview needed).
 *
 * A9: a FAIL line prints the HTTP status, `details.code` and row counts only — never a body or an identity
 * value. Every seeded value is synthetic and comma-free, so the CSV legs can split cells on `,` and still
 * assert that a row's cell count equals the header's.
 */
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_LIVE_ENTRY_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const COHORT_ID = "icoh_726ra";
const API_KEY_ID = "726e0000-0000-4000-8000-000000000005";
const API_KEY_RAW = `ek_live_${randomBytes(32).toString("base64url")}`;
const FIXTURE_EMAILS = "ra726-%@e2e.invalid";
const ORGANISATION = "RA 726 Synthetic Firm";
const RESPONDENT_EMAIL = "ra726-respondent@e2e.invalid";
const WITHDRAWN_EMAIL = "ra726-withdrawn@e2e.invalid";
const WITHDRAWN_INVITATION_ID = "iinv_726ra_withdrawn";
const DECLINED_QUESTION_ID = "A4.06";
const answerText = (index: number): string => `RA synthetic answer ${index}`;

const OPS = {
  id: "726e0000-0000-4000-8000-000000000001", email: "ra726-ops@e2e.invalid",
  role: "super_admin" as const, sessionId: "726e0000-0000-4000-8000-000000000001e2e726ops",
};
const OPA = {
  id: "726e0000-0000-4000-8000-000000000002", email: "ra726-opa@e2e.invalid",
  role: "admin" as const, sessionId: "726e0000-0000-4000-8000-000000000002e2e726opa",
};
const USERS = [OPS, OPA];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);
/** The pinned A4@2 set: eleven A4 questions and the common closing question (12 answers). */
const A4_QUESTION_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const ENTRY_PATH = "/api/v1/admin/interviews/responses";
const EVIDENCE_PATH = "/api/v1/admin/interviews/evidence";
const EXPORT_PATH = "/api/v1/admin/interviews/export";

const probe = createProbe("EBATT-726");
let seeded = false;
let baselineCounted = 0;
let baselineOperator = 0;
let responseId = "";

type Json = Record<string, unknown>;

interface ApiCall { status: number; json: Json | null; text: string; headers: Headers }
interface CallOptions {
  method?: "GET" | "POST" | "PUT"; body?: unknown; cookie?: string; authorization?: string;
}

/** Parse a JSON body; a non-JSON body stays null so a leg can report the status only (A9). */
function parseJson(raw: string): Json | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Json) : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** One request through the kit (never raw fetch: it has no body deadline, #557). */
async function call(path: string, opts: CallOptions = {}): Promise<ApiCall> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-726-probe", "x-forwarded-for": "127.0.0.1",
  };
  if (opts.cookie) headers.cookie = `${COOKIE}=${opts.cookie}`;
  if (opts.authorization) headers.authorization = opts.authorization;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const method = opts.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-726 ${method} ${path}` });
  return { status: res.status, json: parseJson(res.text), text: res.text, headers: res.headers };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(path: string, cookie: string, host: string): Promise<ApiCall> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path, method: "GET",
      headers: {
        host, connection: "close", "user-agent": "ebatt-ra-726-probe",
        "x-forwarded-for": "127.0.0.1", cookie: `${COOKIE}=${cookie}`,
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(text), text, headers: new Headers() });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(
      `EBATT-726 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}
const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);
const metadataOf = (r: ApiCall): Json => obj(obj(r.json).metadata);
const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);

const idList = (ids: readonly string[]): string => ids.map((id) => sqlLit(id)).join(", ");

/** The first column of the first row as a string, or "" — every D1 read here is a scalar or a count. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}
const countOf = (sql: string): number => Number(valueOf(sql) || "0");

/** Header and data cells of the CSV body. Every seeded value is comma-free (A9). */
function csvLines(body: string): string[][] {
  const lines = body.split("\r\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((line) => line.split(","));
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
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)};
DELETE FROM memberships WHERE user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/key → cohort. The routes create the rest. */
function seed(): void {
  const hash = createHash("sha256").update(API_KEY_RAW).digest("hex");
  const userRows = USERS.map((user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid',
    'business', 'RA', ${sqlLit(user.role === "super_admin" ? "726ops" : "726opa")}, 'active', 'ebatt',
    ${sqlLit(user.role)})`).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const staffRows = USERS.map((user) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(user.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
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
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(API_KEY_ID)}, ${sqlLit(hash)}, ${sqlLit(API_KEY_RAW.slice(0, 16))},
        'ebatt', ${sqlLit(OPS.id)}, 'EBATT-726 RA key');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-726 RA cohort', 0, 'open', ${sqlLit(OPS.id)});`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "api keys", sql: `SELECT id FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)}` },
    { name: "users", sql: `SELECT id FROM users
        WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'api_keys', 'interview_cohorts', 'interview_respondents',
     'interview_consents', 'interview_responses', 'interview_answers', 'interview_reviews',
     'interview_verdicts', 'interview_messages', 'interview_artefacts', 'interview_invitations')`);
  if (tables.length !== 14) {
    throw new Error(`local D1 is missing an interview fixture table (found ${tables.length}/14) — `
      + `apply migrations first (\`${APPLY_MIGRATIONS}\`)`);
  }
  const anonymous = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=json`);
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(`anonymous GET ${EXPORT_PATH} answered 404 instead of 401 — the preview was built `
      + "without this sprint's route (stale build?)");
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(`anonymous GET ${EXPORT_PATH} answered ${anonymous.status}, expected 401 — is the `
      + "preview running?");
  }
}

/** The full A4 body; one answer (`A4.06`) is declined and carries no text. */
function entryBody(includeA405 = true, email = RESPONDENT_EMAIL): Json {
  const date = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const kept = A4_QUESTION_IDS.filter((id) => includeA405 || id !== "A4.05");
  const answers = kept.map((questionId, index) => (questionId === DECLINED_QUESTION_ID
    ? { questionId, disposition: "declined" }
    : { questionId, disposition: "answered", answerText: answerText(index + 1) }));
  return {
    cohortId: COHORT_ID,
    guideId: "A4",
    consentTextVersion: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
    consentAttested: true,
    noticeGiven: { method: "read_aloud", date },
    respondent: {
      channelRole: "installer", sectors: ["solar_hybrid"], personName: "RA 726 Respondent",
      organisationName: ORGANISATION, email,
      roleTitle: "RA synthetic role", country: "NZ",
    },
    interview: { date, medium: "phone", presentNames: ["RA synthetic interviewer"] },
    answers,
  };
}

const respondentCount = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_respondents WHERE cohort_id = ${sqlLit(COHORT_ID)}`);

/** RA-726a: the operator POST records the whole interview, and D1 holds exactly those rows. */
async function legA(): Promise<string | null> {
  const r = await call(ENTRY_PATH, { method: "POST", cookie: OPA.sessionId, body: entryBody() });
  const result = resultOf(r);
  responseId = String(result.responseId ?? "");
  const respondents = countOf(`SELECT COUNT(*) AS n FROM interview_respondents
     WHERE cohort_id = ${sqlLit(COHORT_ID)} AND source = 'operator_entry'
       AND invitation_id IS NULL AND user_id IS NULL`);
  const consents = countOf(`SELECT COUNT(*) AS n FROM interview_consents c
     JOIN interview_respondents p ON p.id = c.respondent_id
    WHERE p.cohort_id = ${sqlLit(COHORT_ID)} AND c.method = 'operator_attested'
      AND c.recorded_by = ${sqlLit(OPA.id)} AND c.modes_json = '[]'
      AND c.consent_text_version = ${sqlLit(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION)}`);
  const responses = countOf(`SELECT COUNT(*) AS n FROM interview_responses
     WHERE id = ${sqlLit(responseId)} AND status = 'complete' AND completion_basis = 'operator_entry'
       AND mode = 'operator_entry' AND bank_version = 'A4@2' AND entered_by = ${sqlLit(OPA.id)}
       AND completed_at IS NOT NULL AND live_meta_json IS NOT NULL`);
  const answers = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id = ${sqlLit(responseId)} AND source = 'operator_entry'`);
  const ok = r.status === HTTP_CREATED && result.source === "operator_entry"
    && result.consentMethod === "operator_attested" && result.status === "complete"
    && result.bankVersion === "A4@2" && Number(result.answerCount) === 12
    && metadataOf(r).standard === "EBATT-726"
    && respondents === 1 && consents === 1 && responses === 1 && answers === 12;
  return ok ? null
    : `POST ${r.status}, respondents=${respondents}, consents=${consents}, responses=${responses}, `
      + `answers=${answers}, answerCount=${String(result.answerCount)}`;
}

/** RA-726b: a missing core question is a 400 naming it, and nothing is written. */
async function legB(): Promise<string | null> {
  const r = await call(ENTRY_PATH, { method: "POST", cookie: OPA.sessionId, body: entryBody(false) });
  const ids = Array.isArray(detailsOf(r).questionIds)
    ? (detailsOf(r).questionIds as unknown[]).map(String) : [];
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "core_question_missing"
    && ids.join(",") === "A4.05" && respondentCount() === 1;
  return ok ? null : `POST ${r.status}/${codeOf(r)}, questionIds=${ids.join("|") || "(none)"}, `
    + `respondents=${respondentCount()}`;
}

/** RA-726c: an API key is 403 session_required and no credential is 401; nothing is written. */
async function legC(): Promise<string | null> {
  const withKey = await call(ENTRY_PATH, {
    method: "POST", authorization: `Bearer ${API_KEY_RAW}`, body: entryBody(),
  });
  const anonymous = await call(ENTRY_PATH, { method: "POST", body: entryBody() });
  const ok = withKey.status === HTTP_FORBIDDEN && codeOf(withKey) === "session_required"
    && anonymous.status === HTTP_UNAUTHORIZED && respondentCount() === 1;
  return ok ? null
    : `key ${withKey.status}/${codeOf(withKey)}, no cookie ${anonymous.status}, `
      + `respondents=${respondentCount()}`;
}

/** RA-726d: the counter's baseline; the entry is not counted before a verdict for every goal. */
async function legD(): Promise<string | null> {
  const r = await call(EVIDENCE_PATH, { cookie: OPA.sessionId });
  const od35 = obj(resultOf(r).od35);
  baselineCounted = Number(od35.counted);
  baselineOperator = Number(od35.operatorEntry);
  const ids = Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];
  const ok = r.status === HTTP_OK && ids.includes(responseId) === false
    && Number(od35.inProduct) + baselineOperator === baselineCounted;
  return ok ? null
    : `GET ${r.status}, counted=${baselineCounted}, operatorEntry=${baselineOperator}, `
      + `RS counted=${String(ids.includes(responseId))}`;
}

/** RA-726e: verdicts for H5 and H9 count the entry, with no review row. */
async function legE(): Promise<string | null> {
  const body = (hypothesisId: string, verdict: string): Json =>
    ({ hypothesisId, verdict, evidenceText: "RA synthetic evidence text" });
  const h5 = await call(`${ENTRY_PATH}/${responseId}/verdicts`, {
    method: "PUT", cookie: OPS.sessionId, body: body("H5", "supports"),
  });
  const h9 = await call(`${ENTRY_PATH}/${responseId}/verdicts`, {
    method: "PUT", cookie: OPS.sessionId, body: body("H9", "no_evidence"),
  });
  const reviews = countOf(`SELECT COUNT(*) AS n FROM interview_reviews
     WHERE response_id = ${sqlLit(responseId)}`);
  const board = await call(EVIDENCE_PATH, { cookie: OPA.sessionId });
  const od35 = obj(resultOf(board).od35);
  const ids = Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];
  const ok = h5.status === HTTP_OK && h9.status === HTTP_OK && reviews === 0
    && Number(od35.counted) === baselineCounted + 1
    && Number(od35.operatorEntry) === baselineOperator + 1
    && ids.includes(responseId);
  return ok ? null
    : `PUT ${h5.status}/${h9.status}, review rows=${reviews}, `
      + `counted=${String(od35.counted)} (baseline ${baselineCounted}), `
      + `operatorEntry=${String(od35.operatorEntry)} (baseline ${baselineOperator}), `
      + `RS counted=${String(ids.includes(responseId))}`;
}

/** RA-726f: the CSV export has the summary in its own column, 12 rows and no identity. */
async function legF(): Promise<string | null> {
  runSqlite(`UPDATE interview_answers
      SET ai_summary = ${sqlLit("RA synthetic summary")},
          ai_summary_model = ${sqlLit("ra726-synthetic")}
    WHERE response_id = ${sqlLit(responseId)} AND question_id = 'A4.03'`);
  const r = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=csv`, { cookie: OPS.sessionId });
  const lines = csvLines(r.text);
  const header = lines[0] ?? [];
  const rows = lines.slice(1);
  const answerIndex = header.indexOf("answerText");
  const summaryIndex = header.indexOf("modelSummaryNotRespondentWords");
  const a403 = rows.find((cells) => cells[header.indexOf("questionId")] === "A4.03") ?? [];
  const ok = r.status === HTTP_OK
    && (r.headers.get("content-type") ?? "").includes("text/csv")
    && (r.headers.get("cache-control") ?? "").includes("no-store")
    && (r.headers.get("x-content-type-options") ?? "") === "nosniff"
    && answerIndex !== -1 && summaryIndex !== -1 && answerIndex !== summaryIndex
    && header.includes("email") === false
    && rows.length === 12 && rows.every((cells) => cells.length === header.length)
    && a403[answerIndex] === "RA synthetic answer 3"
    && a403[summaryIndex] === "RA synthetic summary"
    && r.text.includes(RESPONDENT_EMAIL) === false;
  return ok ? null
    : `GET ${r.status}, rows=${rows.length}, columns=${header.length}, `
      + `answerText=${answerIndex}, summary=${summaryIndex}, email column=${String(header.includes("email"))}`;
}

/** RA-726g: with includeIdentity the five identity columns are appended and the address appears. */
async function legG(): Promise<string | null> {
  const r = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=csv&includeIdentity=true`,
    { cookie: OPS.sessionId });
  const header = csvLines(r.text)[0] ?? [];
  const ok = r.status === HTTP_OK && header.includes("email") === true
    && r.text.includes(RESPONDENT_EMAIL) === true;
  return ok ? null
    : `GET ${r.status}, columns=${header.length}, email column=${String(header.includes("email"))}, `
      + `address present=${String(r.text.includes(RESPONDENT_EMAIL))}`;
}

/** RA-726h: the JSON export is one envelope row per answer, with no identity key and the note. */
async function legH(): Promise<string | null> {
  const r = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=json`, { cookie: OPS.sessionId });
  const result = resultOf(r);
  const rows = Array.isArray(result.rows) ? result.rows.map(obj) : [];
  const ok = r.status === HTTP_OK && Number(result.rowCount) === 12 && rows.length === 12
    && rows.every((row) => !("email" in row))
    && typeof result.modelSummaryNote === "string"
    && metadataOf(r).standard === "EBATT-726";
  return ok ? null
    : `GET ${r.status}, rowCount=${String(result.rowCount)}, rows=${rows.length}, `
      + `note=${String(typeof result.modelSummaryNote)}, standard=${String(metadataOf(r).standard)}`;
}

/** RA-726i: a plain admin may not export, and an API key proves no session. */
async function legI(): Promise<string | null> {
  const asAdmin = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=json`,
    { cookie: OPA.sessionId });
  const asKey = await call(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=json`,
    { authorization: `Bearer ${API_KEY_RAW}` });
  const ok = asAdmin.status === HTTP_FORBIDDEN && asKey.status === HTTP_FORBIDDEN
    && codeOf(asKey) === "session_required";
  return ok ? null
    : `admin ${asAdmin.status}, key ${asKey.status}/${codeOf(asKey)}, expected 403 then 403 session_required`;
}

/** RA-726j: a tenant host is 404 before authentication (node:http carries an explicit Host). */
async function legJ(): Promise<string | null> {
  const offSite = await hostCall(`${EXPORT_PATH}?cohortId=${COHORT_ID}&format=json`,
    OPS.sessionId, KERERU_HOST);
  return offSite.status === HTTP_NOT_FOUND ? null
    : `Host ${KERERU_HOST} ${offSite.status}, expected 404`;
}

/** RA-726k: a second entry for an active respondent is 409 and writes nothing (A4). */
async function legK(): Promise<string | null> {
  const r = await call(ENTRY_PATH, { method: "POST", cookie: OPA.sessionId, body: entryBody() });
  const respondents = respondentCount();
  const addressEchoed = r.text.includes(RESPONDENT_EMAIL);
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "respondent_exists"
    && respondents === 1 && addressEchoed === false;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, respondents=${respondents}, addressEchoed=${String(addressEchoed)}`;
}

/** RA-726l: a withdrawn invitation's address is 409, even in another case (A4). */
async function legL(): Promise<string | null> {
  runSqlite(`INSERT INTO interview_invitations
    (id, cohort_id, email, channel_role, status, created_by)
  VALUES (${sqlLit(WITHDRAWN_INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(WITHDRAWN_EMAIL)},
          'installer', 'withdrawn', ${sqlLit(OPS.id)})`);
  const r = await call(ENTRY_PATH, {
    method: "POST", cookie: OPA.sessionId, body: entryBody(true, "RA726-Withdrawn@E2E.Invalid"),
  });
  const respondents = respondentCount();
  const addressEchoed = r.text.toLowerCase().includes(WITHDRAWN_EMAIL);
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "contact_withdrawn"
    && respondents === 1 && addressEchoed === false;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, respondents=${respondents}, addressEchoed=${String(addressEchoed)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-726 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail("726-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`);
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-726 seeded ${RESPONDENT_EMAIL}; BASE_URL=${BASE_URL}`);
      await probe.leg("726a", legA);
      await probe.leg("726b", legB);
      await probe.leg("726c", legC);
      await probe.leg("726d", legD);
      await probe.leg("726e", legE);
      await probe.leg("726f", legF);
      await probe.leg("726g", legG);
      await probe.leg("726h", legH);
      await probe.leg("726i", legI);
      await probe.leg("726j", legJ);
      await probe.leg("726k", legK);
      await probe.leg("726l", legL);
    }
  } catch (error) {
    probe.fail("726-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-live-entry.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-726 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
