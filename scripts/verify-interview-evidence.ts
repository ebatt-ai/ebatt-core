/**
 * EBATT-721 Sprint 5 §8.A Runtime Acceptance — the operator interview evidence board and the OD-35
 * counter on a real Workers preview (SPEC §8.A, §4.10, §4.11). Browser-free, model-free, email-free.
 *
 * Run against `npm run preview:local -- --port 8788` (BASE_URL defaults to http://localhost:8788)
 * whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-evidence
 *
 * Seeds two operator users with sessions and org_ebatt memberships, an API key for the super_admin,
 * one invited A4 cohort with its gate confirmation and a `sent` invitation, one active respondent,
 * its consent and one `complete` A4 response with 12 answers directly in local D1, then deletes
 * every row it inserted in `finally`. The builder can check the seed alone (no preview needed) with
 * `PROBE_SEED_ONLY=1`; it prints `EBATT-721 seed ok` and exits 0.
 *
 * A1: a FAIL line prints the HTTP status, `details.code` and row counts only — never a body or a D1
 * column value. Addresses are `ra721-*@e2e.invalid` and every name and answer is synthetic.
 *
 * Legs (each prints `PASS  RA-721x` / `FAIL  RA-721x`; exit 1 on any FAIL or on zero legs). Order
 * matters: `d` writes the verdicts, `i` records the call, `j` re-reads the counter, `k` the API-key
 * refusals against rows that already exist.
 *   RA-721a  GET the response list for the seeded cohort as the admin operator → one row, 12
 *            answers, no call, no verdict, no address in the row, the spec standard.
 *   RA-721b  GET the detail as the admin operator → A4@2, 12 questions, A4.08 tagged H15, goals
 *            H5 and H9, 12 answers, no review, no verdict, no r2Key.
 *   RA-721c  GET the evidence board as the admin operator → baseline B, RS absent from the
 *            counter, target 2, the A3 sum identity and note. `d` and `j` compare against B.
 *   RA-721d  PUT H5 supports and H9 no_evidence as the super_admin, then re-read the board → two
 *            verdict rows, the counter unchanged and RS still absent, H5's tally naming the firm.
 *   RA-721e  PUT H15 as the super_admin → 400 hypothesis_not_in_guide with H5/H9; no H15 row.
 *   RA-721f  PUT H5 contradicts as the admin (not super_admin) → 403; the H5 row still supports.
 *   RA-721g  PUT H5 with a missing answer id as the super_admin → 400 evidence_not_found; unchanged.
 *   RA-721h  PUT the review as the admin → 403; no review row.
 *   RA-721i  PUT the review as the super_admin → 200; the call is recorded by that operator.
 *   RA-721j  GET the evidence board as the admin operator → B + 1, RS in the counter, sum identity.
 *   RA-721k  each of the five routes with the API key and no cookie → 403 session_required; the
 *            verdict and review row counts unchanged.
 *   RA-721l  the list with no credential → 401; the board as the admin with Host KERERU_HOST
 *            (node:http, because WHATWG fetch drops an explicit Host) → 404.
 *
 * Does NOT prove: the 100 ms SLO (SPEC §7), remote D1, the `operator_entry` path to the counter (no
 * route creates such a respondent before IC_S9; unit case 3 covers it), or any artefact row
 * (IC_S10). The counter is global over local D1, which other legs share, so every counter leg
 * compares against RA-721c's baseline instead of an absolute number.
 */
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

const COHORT_ID = "icoh_721ra";
const CONFIRMATION_ID = "igc_721ra";
const INVITATION_ID = "iinv_721ra";
const RESPONDENT_ID = "irp_721ra";
const RESPONSE_ID = "irs_721ra";
const API_KEY_ID = "721e0000-0000-4000-8000-000000000005";
const API_KEY_RAW = `ek_live_${randomBytes(32).toString("base64url")}`;
const FIXTURE_EMAILS = "ra721-%@e2e.invalid";
const ORGANISATION = "RA 721 Synthetic Firm";
const RESPONDENT_EMAIL = "ra721-respondent@e2e.invalid";

const OPS = {
  id: "721e0000-0000-4000-8000-000000000001",
  email: "ra721-ops@e2e.invalid",
  role: "super_admin" as const,
  sessionId: "721e0000-0000-4000-8000-000000000001e2e721ops",
};
const OPA = {
  id: "721e0000-0000-4000-8000-000000000002",
  email: "ra721-opa@e2e.invalid",
  role: "admin" as const,
  sessionId: "721e0000-0000-4000-8000-000000000002e2e721opa",
};
const USERS = [OPS, OPA];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);
/** The pinned A4@2 set: eleven A4 questions and the common closing question (12 answers). */
const A4_QUESTION_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const LIST_PATH = "/api/v1/admin/interviews/responses";
const DETAIL_PATH = `${LIST_PATH}/${RESPONSE_ID}`;
const EVIDENCE_PATH = "/api/v1/admin/interviews/evidence";
const REVIEW_PATH = `${DETAIL_PATH}/review`;
const VERDICTS_PATH = `${DETAIL_PATH}/verdicts`;

const probe = createProbe("EBATT-721");

let seeded = false;
/** RA-721c's counter baseline; RA-721d and RA-721j compare against it (the counter is global). */
let baselineCounted = 0;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

interface CallOptions {
  method?: "GET" | "PUT";
  body?: unknown;
  cookie?: string;
  authorization?: string;
}

/** Parse a JSON body; a non-JSON body stays null so a leg can report the status only (A1). */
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
    "user-agent": "ebatt-ra-721-probe", "x-forwarded-for": "127.0.0.1",
  };
  if (opts.cookie) headers.cookie = `${COOKIE}=${opts.cookie}`;
  if (opts.authorization) headers.authorization = opts.authorization;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const method = opts.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-721 ${method} ${path}` });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(path: string, cookie: string, host: string): Promise<ApiCall> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path, method: "GET",
      headers: {
        host, connection: "close", "user-agent": "ebatt-ra-721-probe",
        "x-forwarded-for": "127.0.0.1", cookie: `${COOKIE}=${cookie}`,
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(text), text });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(
        `EBATT-721 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
      )));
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

/** The first column of the first row as a string, or "" — every D1 read here is a scalar or count. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const firstKey = Object.keys(row)[0];
  const value = row[firstKey];
  return value === null || value === undefined ? "" : String(value);
}

const countOf = (sql: string): number => Number(valueOf(sql) || "0");

/** The verdict rows for RS (A1: a count, never a column value). */
const verdictRowsForResponse = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id = ${sqlLit(RESPONSE_ID)}`,
);
const reviewRowsForResponse = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_reviews WHERE response_id = ${sqlLit(RESPONSE_ID)}`,
);

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  const responses = `SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_ID)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_reviews WHERE response_id IN (${responses});
DELETE FROM interview_verdicts WHERE response_id IN (${responses});
DELETE FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_consents WHERE respondent_id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)};
DELETE FROM memberships WHERE user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/key → cohort chain → respondent → response. */
function seed(): void {
  const hash = createHash("sha256").update(API_KEY_RAW).digest("hex");
  const userRows = USERS.map((user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid',
    'business', 'RA', ${sqlLit(user.role === "super_admin" ? "721ops" : "721opa")}, 'active', 'ebatt',
    ${sqlLit(user.role)})`).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const staffRows = USERS.map((user) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(user.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
  const answerRows = A4_QUESTION_IDS.map((questionId, index) => `(${sqlLit(`ians_721ra_${index + 1}`)},
    ${sqlLit(RESPONSE_ID)}, ${sqlLit(questionId)}, 1, 'answered',
    ${sqlLit(`RA synthetic answer ${index + 1}`)}, 'form')`).join(",\n  ");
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
        'ebatt', ${sqlLit(OPS.id)}, 'EBATT-721 RA key');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-721 RA cohort', 0, 'open', ${sqlLit(OPS.id)});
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
        'RA 721 Respondent', ${sqlLit(ORGANISATION)}, 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, 'invitation',
        NULL, ${sqlLit(RESPONDENT_EMAIL)}, 'RA 721 Respondent', ${sqlLit(ORGANISATION)},
        'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES ('ico_721ra', ${sqlLit(RESPONDENT_ID)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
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
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "gate confirmations", sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}` },
    { name: "api keys", sql: `SELECT id FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)}` },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'api_keys', 'interview_cohorts',
     'interview_gate_confirmations', 'interview_invitations', 'interview_respondents',
     'interview_consents', 'interview_responses', 'interview_answers', 'interview_reviews',
     'interview_verdicts')`);
  if (tables.length !== 13) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/13) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(EVIDENCE_PATH);
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${EVIDENCE_PATH} answered 404 instead of 401 — the preview was built ` +
        "without this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${EVIDENCE_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** The counter object of one board read. */
const od35Of = (r: ApiCall): Json => obj(resultOf(r).od35);
/** The H5 tally row's supports organisations, as strings (A1: never printed as values). */
function h5SupportsOrganisations(r: ApiCall): string[] {
  const rows = resultOf(r).hypotheses;
  if (!Array.isArray(rows)) return [];
  const h5 = rows.map(obj).find((row) => row.hypothesisId === "H5");
  const organisations = obj(obj(h5).supports).organisations;
  return Array.isArray(organisations) ? organisations.map(String) : [];
}

/** RA-721a: the list reads the seeded response as one row, without the address. */
async function legA(): Promise<string | null> {
  const r = await call(`${LIST_PATH}?cohortId=${COHORT_ID}&guideId=A4&status=complete`, { cookie: OPA.sessionId });
  const rows = resultOf(r).responses;
  const list = Array.isArray(rows) ? rows.map(obj) : [];
  const row = list[0] ?? {};
  const ok = r.status === HTTP_OK && list.length === 1 && row.id === RESPONSE_ID &&
    Number(row.answerCount) === 12 && row.callRecorded === false && Number(row.verdictCount) === 0 &&
    !JSON.stringify(row).includes("email") && metadataOf(r).standard === "EBATT-721";
  return ok ? null
    : `GET ${r.status}, rows=${list.length}, answerCount=${String(row.answerCount)}, ` +
      `callRecorded=${String(row.callRecorded)}, verdictCount=${String(row.verdictCount)}`;
}

/** RA-721b: the detail serves the pinned set, the answers and no object key. */
async function legB(): Promise<string | null> {
  const r = await call(DETAIL_PATH, { cookie: OPA.sessionId });
  const result = resultOf(r);
  const bank = obj(result.bank);
  const questions = Array.isArray(bank.questions) ? bank.questions.map(obj) : [];
  const a408 = questions.find((question) => question.id === "A4.08");
  const tags = Array.isArray(a408?.tags) ? a408.tags.map(String) : [];
  const answers = Array.isArray(result.answers) ? result.answers : [];
  const goals = Array.isArray(bank.goalHypotheses) ? bank.goalHypotheses.map(String) : [];
  const ok = r.status === HTTP_OK && bank.version === "A4@2" && questions.length === 12 &&
    tags.includes("H15") && goals.join(",") === "H5,H9" && answers.length === 12 &&
    result.review === null && Array.isArray(result.verdicts) && result.verdicts.length === 0 &&
    !r.text.includes("r2Key");
  return ok ? null
    : `GET ${r.status}, version=${String(bank.version)}, questions=${questions.length}, ` +
      `answers=${answers.length}, goals=${goals.join("|") || "(none)"}`;
}

/** RA-721c: the board's baseline; RS is not counted before a call is recorded. */
async function legC(): Promise<string | null> {
  const r = await call(EVIDENCE_PATH, { cookie: OPA.sessionId });
  const od35 = od35Of(r);
  baselineCounted = Number(od35.counted);
  const ids = Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];
  const sumOk = Number(od35.inProduct) + Number(od35.operatorEntry) === Number(od35.counted);
  const ok = r.status === HTTP_OK && ids.includes(RESPONSE_ID) === false &&
    Number(od35.target) === 2 && sumOk && String(od35.note).includes("lifts no hold");
  return ok ? null
    : `GET ${r.status}, counted=${baselineCounted}, inProduct=${String(od35.inProduct)}, ` +
      `operatorEntry=${String(od35.operatorEntry)}, target=${String(od35.target)}, ` +
      `sum=${String(sumOk)}, RS counted=${String(ids.includes(RESPONSE_ID))}`;
}

/** RA-721d: verdicts alone do not count; the tally does name the firm and the hypotheses. */
async function legD(): Promise<string | null> {
  const supports = await call(VERDICTS_PATH, {
    method: "PUT", cookie: OPS.sessionId,
    body: { hypothesisId: "H5", verdict: "supports", evidenceText: "RA synthetic evidence text" },
  });
  const noEvidence = await call(VERDICTS_PATH, {
    method: "PUT", cookie: OPS.sessionId,
    body: { hypothesisId: "H9", verdict: "no_evidence", evidenceText: "RA synthetic evidence text" },
  });
  const verdicts = verdictRowsForResponse();
  const board = await call(EVIDENCE_PATH, { cookie: OPA.sessionId });
  const od35 = od35Of(board);
  const ids = Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];
  const named = h5SupportsOrganisations(board).includes(ORGANISATION);
  const ok = supports.status === HTTP_OK && noEvidence.status === HTTP_OK && verdicts === 2 &&
    Number(od35.counted) === baselineCounted && !ids.includes(RESPONSE_ID) && named;
  return ok ? null
    : `PUT ${supports.status}/${noEvidence.status}, verdict rows=${verdicts}, ` +
      `counted=${String(od35.counted)} (baseline ${baselineCounted}), RS counted=${String(ids.includes(RESPONSE_ID))}, ` +
      `H5 names firm=${String(named)}`;
}

/** RA-721e: a question tag that is not a goal is refused and writes no row. */
async function legE(): Promise<string | null> {
  const r = await call(VERDICTS_PATH, {
    method: "PUT", cookie: OPS.sessionId,
    body: { hypothesisId: "H15", verdict: "supports", evidenceText: "RA synthetic evidence text" },
  });
  const goals = Array.isArray(detailsOf(r).goalHypotheses)
    ? (detailsOf(r).goalHypotheses as unknown[]).map(String) : [];
  const rows = countOf(`SELECT COUNT(*) AS n FROM interview_verdicts
     WHERE response_id = ${sqlLit(RESPONSE_ID)} AND hypothesis_id = 'H15'`);
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "hypothesis_not_in_guide" &&
    goals.join(",") === "H5,H9" && rows === 0;
  return ok ? null
    : `PUT ${r.status}/${codeOf(r)}, goals=${goals.join("|") || "(none)"}, H15 rows=${rows}`;
}

/** RA-721f: a plain admin cannot write a verdict, and nothing changes. */
async function legF(): Promise<string | null> {
  const r = await call(VERDICTS_PATH, {
    method: "PUT", cookie: OPA.sessionId,
    body: { hypothesisId: "H5", verdict: "contradicts", evidenceText: "RA synthetic evidence text" },
  });
  const h5 = valueOf(`SELECT verdict FROM interview_verdicts
     WHERE response_id = ${sqlLit(RESPONSE_ID)} AND hypothesis_id = 'H5'`);
  const ok = r.status === HTTP_FORBIDDEN && h5 === "supports";
  return ok ? null : `PUT ${r.status}, H5 still supports=${String(h5 === "supports")}`;
}

/** RA-721g: evidence that is not an answer of this response is refused, and nothing changes. */
async function legG(): Promise<string | null> {
  const r = await call(VERDICTS_PATH, {
    method: "PUT", cookie: OPS.sessionId,
    body: {
      hypothesisId: "H5", verdict: "supports", evidenceText: "RA synthetic evidence text",
      evidenceAnswerId: "ians_missing",
    },
  });
  const h5 = valueOf(`SELECT verdict FROM interview_verdicts
     WHERE response_id = ${sqlLit(RESPONSE_ID)} AND hypothesis_id = 'H5'`);
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "evidence_not_found" && h5 === "supports";
  return ok ? null
    : `PUT ${r.status}/${codeOf(r)}, H5 still supports=${String(h5 === "supports")}`;
}

/** The review body RA-721h and RA-721i send: a call yesterday (A7: never in the future). */
function reviewBody(): Json {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return {
    call: { heldAt: yesterday, medium: "phone", notes: "RA synthetic call notes" },
    closingPaymentForm: "per_lead",
    closingNoNumber: "RA synthetic number",
    modelChangeOccurred: false,
  };
}

/** RA-721h: a plain admin cannot record the review, and no row appears. */
async function legH(): Promise<string | null> {
  const r = await call(REVIEW_PATH, { method: "PUT", cookie: OPA.sessionId, body: reviewBody() });
  const rows = reviewRowsForResponse();
  const ok = r.status === HTTP_FORBIDDEN && rows === 0;
  return ok ? null : `PUT ${r.status}, review rows=${rows}`;
}

/** RA-721i: the super_admin records the call, attributed to that operator. */
async function legI(): Promise<string | null> {
  const r = await call(REVIEW_PATH, { method: "PUT", cookie: OPS.sessionId, body: reviewBody() });
  const held = countOf(`SELECT COUNT(*) AS n FROM interview_reviews
     WHERE response_id = ${sqlLit(RESPONSE_ID)} AND call_held_at IS NOT NULL
       AND call_held_by = ${sqlLit(OPS.id)}`);
  const ok = r.status === HTTP_OK && held === 1 && metadataOf(r).standard === "EBATT-721";
  return ok ? null
    : `PUT ${r.status}, call rows by OPS=${held}, standard=${String(metadataOf(r).standard)}`;
}

/** RA-721j: the recorded call moves the counter by exactly one and names RS. */
async function legJ(): Promise<string | null> {
  const r = await call(EVIDENCE_PATH, { cookie: OPA.sessionId });
  const od35 = od35Of(r);
  const ids = Array.isArray(od35.responseIds) ? od35.responseIds.map(String) : [];
  const sumOk = Number(od35.inProduct) + Number(od35.operatorEntry) === Number(od35.counted);
  const ok = r.status === HTTP_OK && Number(od35.counted) === baselineCounted + 1 &&
    ids.includes(RESPONSE_ID) && sumOk;
  return ok ? null
    : `GET ${r.status}, counted=${String(od35.counted)} (baseline ${baselineCounted}), ` +
      `RS counted=${String(ids.includes(RESPONSE_ID))}, sum=${String(sumOk)}`;
}

/** RA-721k: an API key may not read or write any of the five routes (PRD §6). */
async function legK(): Promise<string | null> {
  const authorization = `Bearer ${API_KEY_RAW}`;
  const verdictsBefore = verdictRowsForResponse();
  const reviewsBefore = reviewRowsForResponse();
  const verdictBody = { hypothesisId: "H5", verdict: "contradicts", evidenceText: "RA synthetic evidence text" };
  const attempts = [
    await call(LIST_PATH, { authorization }),
    await call(DETAIL_PATH, { authorization }),
    await call(EVIDENCE_PATH, { authorization }),
    await call(REVIEW_PATH, { method: "PUT", authorization, body: reviewBody() }),
    await call(VERDICTS_PATH, { method: "PUT", authorization, body: verdictBody }),
  ];
  const refused = attempts.filter((attempt) =>
    attempt.status === HTTP_FORBIDDEN && codeOf(attempt) === "session_required").length;
  const unchanged = verdictRowsForResponse() === verdictsBefore && reviewRowsForResponse() === reviewsBefore;
  const ok = refused === 5 && unchanged;
  return ok ? null
    : `session_required refusals=${refused}/5, verdict rows=${verdictRowsForResponse()}, ` +
      `review rows=${reviewRowsForResponse()}`;
}

/** RA-721l: no credential is 401 and a tenant host is 404 before authentication. */
async function legL(): Promise<string | null> {
  const anonymous = await call(LIST_PATH);
  const offSite = await hostCall(EVIDENCE_PATH, OPA.sessionId, KERERU_HOST);
  const ok = anonymous.status === HTTP_UNAUTHORIZED && offSite.status === HTTP_NOT_FOUND;
  return ok ? null
    : `no cookie ${anonymous.status}, Host ${KERERU_HOST} ${offSite.status}, expected 401 then 404`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-721 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "721-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-721 seeded ${RESPONDENT_EMAIL}; BASE_URL=${BASE_URL}`);
      await probe.leg("721a", legA);
      await probe.leg("721b", legB);
      await probe.leg("721c", legC);
      await probe.leg("721d", legD);
      await probe.leg("721e", legE);
      await probe.leg("721f", legF);
      await probe.leg("721g", legG);
      await probe.leg("721h", legH);
      await probe.leg("721i", legI);
      await probe.leg("721j", legJ);
      await probe.leg("721k", legK);
      await probe.leg("721l", legL);
    }
  } catch (error) {
    probe.fail("721-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-evidence.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-721 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
