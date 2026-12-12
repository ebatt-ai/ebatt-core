/**
 * EBATT-713 Sprint 5 §8.A Runtime Acceptance — the respondent capture form path on a real
 * Workers preview (SPEC §8.A, PRD §7.5). Browser-free, model-free and email-free.
 *
 * Run against `npm run preview` (BASE_URL defaults to http://localhost:8788) whose local D1 is
 * migrated through 0102:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-capture
 *
 * Seeds two users, two sessions, one API key, one invited A4 cohort, its gate confirmation and one
 * `sent` invitation directly in local D1, then deletes every row it inserted in `finally`. The
 * builder can check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`; it prints
 * `EBATT-713 seed ok` and exits 0. Legs (each prints `PASS  RA-713x` / `FAIL  RA-713x`; exit 1 on
 * any FAIL, on zero legs, or on a leftover fixture it will not delete):
 *   RA-713a  GET /me, no cookie → 401.
 *   RA-713b  GET /me with an API key → 401 session_required; `first_opened_at` still NULL.
 *   RA-713c  GET /me as the UNINVITED user → 404 invitation_not_found.
 *   RA-713d  GET /me as the invited user with Host KERERU_HOST → 404.
 *   RA-713e  GET /me twice as the invited user → stage consent, consent@2 approved, modes
 *            ["form","upload"], guides [], and the two D1 `first_opened_at` reads equal and non-NULL.
 *   RA-713f  POST /me offering ["form","ai"] → 400 mode_not_offered; 0 respondent rows.
 *   RA-713g  POST /me twice → first 201 with A4@2, D1 one respondent / one live consent / one
 *            in_progress response; second 409 already_started.
 *   RA-713h  PUT /me/answers A4.01 answered → 200 with 11 remaining ids; D1 question_rev 1, form.
 *   RA-713n  PUT A4.01 declined then answered again → both 200; D1 exactly one row, answered, form.
 *   RA-713i  PUT A1.01 → 400 question_not_in_set; D1 still one answer row.
 *   RA-713j  GET /me → stage answering, 12 questions, the A4.01 text, no H-/K-/OD- token.
 *   RA-713k  POST /me/complete with questions open → 409 questions_remaining, D1 still in_progress.
 *   RA-713l  PUT the 11 remaining, then POST /me/complete → 200 complete; D1 row complete with
 *            completion_basis respondent_submitted and 12 answer rows.
 *   RA-713m  GET /me after completion → answers [], no answer text in the raw body; PUT → 409.
 *
 * Does NOT prove: the 100 ms SLO (§7 says the probe does not), remote D1 state, or any browser
 * surface. The `Host` leg uses node:http because WHATWG fetch drops an explicit Host header.
 */
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";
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
const ME_PATH = "/api/v1/interviews/me";
const ANSWERS_PATH = "/api/v1/interviews/me/answers";
const COMPLETE_PATH = "/api/v1/interviews/me/complete";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 400;

const INVITED = {
  id: "713e0000-0000-4000-8000-000000000001",
  email: "ra713-invited@e2e.invalid",
  sessionId: "713e0000-0000-4000-8000-000000000001e2e713inv",
};
const UNINVITED = {
  id: "713e0000-0000-4000-8000-000000000002",
  email: "ra713-uninvited@e2e.invalid",
  sessionId: "713e0000-0000-4000-8000-000000000002e2e713unv",
};
const API_KEY_ID = "713e0000-0000-4000-8000-000000000003";
const COHORT_ID = "icoh_713ra";
const CONFIRMATION_ID = "igc_713ra";
const INVITATION_ID = "iinv_713ra";
const FIXTURE_EMAILS = "ra713-%@e2e.invalid";
const API_KEY_RAW = `ek_live_${randomBytes(32).toString("base64url")}`;
const ANSWER_TEXT = "RA-713 answer 01";
const A4_TOTAL = 12;
const A4_FIRST = "A4.01";
/** The expected `details.remaining` after A4.01 is recorded: 11 ids in bank order. */
const QUESTION_IDS_AFTER_A401 = [
  "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];
/** The 11 remaining ids and how each is recorded in RA-713l. */
const CLOSING_ANSWERS: readonly { id: string; disposition: "answered" | "declined" }[] = [
  { id: "A4.02", disposition: "answered" },
  { id: "A4.03", disposition: "declined" },
  { id: "A4.04", disposition: "answered" },
  { id: "A4.05", disposition: "declined" },
  { id: "A4.06", disposition: "answered" },
  { id: "A4.07", disposition: "declined" },
  { id: "A4.08", disposition: "answered" },
  { id: "A4.09", disposition: "declined" },
  { id: "A4.10", disposition: "answered" },
  { id: "A4.11", disposition: "declined" },
  { id: "CC.01", disposition: "answered" },
];

const probe = createProbe("EBATT-713");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

interface CallOptions {
  method?: "GET" | "POST" | "PUT";
  body?: unknown;
  cookie?: string;
}

/** Parse a JSON body; a non-JSON body stays null so a leg can report the raw text. */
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
    "user-agent": "ebatt-ra-713-probe", "x-forwarded-for": "127.0.0.1",
  };
  if (opts.cookie) headers.cookie = `${COOKIE}=${opts.cookie}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const method = opts.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-713 ${method} ${path}` });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(path: string, cookie: string, host: string): Promise<ApiCall> {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: BASE.hostname, port: BASE.port, path, method: "GET",
      headers: {
        host, connection: "close", "user-agent": "ebatt-ra-713-probe",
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
      req.destroy(new Error(`EBATT-713 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);
const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);
const guidesOf = (r: ApiCall): Json[] => (resultOf(r).guides as Json[] | undefined) ?? [];
const answersOf = (r: ApiCall): Json[] => (resultOf(r).answers as Json[] | undefined) ?? [];

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};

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

const RESPONDENT_OF: string =
  `SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)}`;
const RESPONSE_IDS_OF: string =
  `SELECT id FROM interview_responses WHERE respondent_id IN (${RESPONDENT_OF})`;

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${RESPONSE_IDS_OF});
DELETE FROM interview_responses WHERE respondent_id IN (${RESPONDENT_OF});
DELETE FROM interview_consents WHERE respondent_id IN (${RESPONDENT_OF});
DELETE FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)};
DELETE FROM user_sessions
 WHERE id IN (${idList([INVITED.sessionId, UNINVITED.sessionId])})
    OR user_id IN (${idList([INVITED.id, UNINVITED.id])});
DELETE FROM users
 WHERE id IN (${idList([INVITED.id, UNINVITED.id])}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The eight fixture rows across six tables, in FK order (users → sessions/key → cohort chain). */
function seed(): void {
  const hash = createHash("sha256").update(API_KEY_RAW).digest("hex");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(INVITED.id)}, ${sqlLit(INVITED.email)}, 1, 'e2e.invalid', 'business', 'RA', '713',
   'active', 'ebatt', 'user'),
  (${sqlLit(UNINVITED.id)}, ${sqlLit(UNINVITED.email)}, 1, 'e2e.invalid', 'business', 'RA', '713',
   'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(INVITED.sessionId)}, ${sqlLit(INVITED.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
  (${sqlLit(UNINVITED.sessionId)}, ${sqlLit(UNINVITED.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(API_KEY_ID)}, ${sqlLit(hash)}, ${sqlLit(API_KEY_RAW.slice(0, 16))},
        'ebatt', ${sqlLit(INVITED.id)}, 'EBATT-713 RA key');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-713 RA cohort', 0, 'open',
        ${sqlLit(INVITED.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(INVITED.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(INVITED.email)},
        'Pat Example', 'Example Ltd', 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(INVITED.id)});`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    {
      name: "invitations",
      sql: `SELECT id FROM interview_invitations
        WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    {
      name: "cohorts",
      sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}`,
    },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}`,
    },
    {
      name: "api keys",
      sql: `SELECT id FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)}`,
    },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList([INVITED.id, UNINVITED.id])}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('interview_answers', 'interview_responses', 'interview_consents', 'interview_respondents',
     'interview_invitations', 'interview_gate_confirmations', 'interview_cohorts', 'users',
     'user_sessions', 'api_keys')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(ME_PATH);
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${ME_PATH} answered 404 instead of 401 — the preview was built without this ` +
        "sprint's routes (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${ME_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-713a: the respondent route chain requires a session. */
async function legA(): Promise<string | null> {
  const r = await call(ME_PATH);
  return r.status === HTTP_UNAUTHORIZED ? null : `GET ${r.status}, expected 401; ${clip(r.text)}`;
}

/** RA-713b: an API key proves no verified address, and the refusal must not stamp the invite. */
async function legB(): Promise<string | null> {
  const r = await probeFetch(`${BASE_URL}${ME_PATH}`, {
    method: "GET",
    headers: {
      "user-agent": "ebatt-ra-713-probe",
      "x-forwarded-for": "127.0.0.1",
      authorization: `Bearer ${API_KEY_RAW}`,
    },
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-713 GET /me with an API key" });
  const body = parseJson(r.text);
  const callBody: ApiCall = { status: r.status, json: body, text: r.text };
  const opened = valueOf(
    `SELECT first_opened_at FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}`,
  );
  if (r.status !== HTTP_UNAUTHORIZED || codeOf(callBody) !== "session_required") {
    return `GET ${r.status} code=${codeOf(callBody)}, expected 401 session_required; ${clip(r.text)}`;
  }
  return opened === "" ? null : `first_opened_at=${opened}, expected NULL after a refused API-key GET`;
}

/** RA-713c: an address with no `sent` invitation is 404 invitation_not_found. */
async function legC(): Promise<string | null> {
  const r = await call(ME_PATH, { cookie: UNINVITED.sessionId });
  return r.status === HTTP_NOT_FOUND && codeOf(r) === "invitation_not_found"
    ? null
    : `GET ${r.status} code=${codeOf(r)}, expected 404 invitation_not_found; ${clip(r.text)}`;
}

/** RA-713d: a tenant host is 404 before authentication (node:http owns the explicit Host). */
async function legD(): Promise<string | null> {
  const r = await hostCall(ME_PATH, INVITED.sessionId, KERERU_HOST);
  return r.status === HTTP_NOT_FOUND
    ? null
    : `Host ${KERERU_HOST} answered ${r.status}, expected 404; ${clip(r.text)}`;
}

/** RA-713e: a fresh invite reads the consent notice, the form mode and no guides; the stamp sticks. */
async function legE(): Promise<string | null> {
  const first = await call(ME_PATH, { cookie: INVITED.sessionId });
  const openedAfterFirst = valueOf(
    `SELECT first_opened_at FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}`,
  );
  const second = await call(ME_PATH, { cookie: INVITED.sessionId });
  const openedAfterSecond = valueOf(
    `SELECT first_opened_at FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}`,
  );
  const consent = obj(resultOf(first).consent);
  const text = obj(consent.text);
  const modes = JSON.stringify(resultOf(first).modesOnOffer);
  const guides = JSON.stringify(resultOf(first).guides);
  const ok = first.status === HTTP_OK && second.status === HTTP_OK &&
    resultOf(first).stage === "consent" && text.version === INTERVIEW_ACTIVE_CONSENT_VERSION &&
    text.legalStatus === "approved" && modes === JSON.stringify(["form", "upload"]) && guides === "[]" &&
    openedAfterFirst !== "" && openedAfterFirst === openedAfterSecond;
  return ok ? null
    : `GET ${first.status}/${second.status}, stage=${String(resultOf(first).stage)}, ` +
      `version=${String(text.version)}, legalStatus=${String(text.legalStatus)}, modes=${modes}, ` +
      `guides=${guides}, first_opened_at=${openedAfterFirst}/${openedAfterSecond}`;
}

/** RA-713f: an unoffered mode is refused before any respondent row exists. */
async function legF(): Promise<string | null> {
  const r = await call(ME_PATH, {
    method: "POST",
    cookie: INVITED.sessionId,
    body: { consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION, modes: ["form", "ai"], sectors: ["solar_hybrid"] },
  });
  const respondents = countOf(
    `SELECT COUNT(*) AS n FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)}`,
  );
  return r.status === HTTP_BAD_REQUEST && codeOf(r) === "mode_not_offered" && respondents === 0
    ? null
    : `POST ${r.status} code=${codeOf(r)}, respondents=${respondents}; ${clip(r.text)}`;
}

/** RA-713g: the first start pins A4@2 and writes respondent, consent and response; a second is 409. */
async function legG(): Promise<string | null> {
  const body = { consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION, modes: ["form"], sectors: ["solar_hybrid"] };
  const first = await call(ME_PATH, { method: "POST", cookie: INVITED.sessionId, body });
  const guides = guidesOf(first);
  const respondent = countOf(
    `SELECT COUNT(*) AS n FROM interview_respondents
      WHERE invitation_id = ${sqlLit(INVITATION_ID)} AND source = 'invitation'
        AND user_id = ${sqlLit(INVITED.id)}`,
  );
  const consents = countOf(
    `SELECT COUNT(*) AS n FROM interview_consents
      WHERE respondent_id IN (${RESPONDENT_OF}) AND superseded_at IS NULL
        AND consent_text_version = ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)} AND method = 'self'`,
  );
  const responses = countOf(
    `SELECT COUNT(*) AS n FROM interview_responses
      WHERE respondent_id IN (${RESPONDENT_OF}) AND guide_id = 'A4'
        AND bank_version = 'A4@2' AND status = 'in_progress'`,
  );
  const second = await call(ME_PATH, { method: "POST", cookie: INVITED.sessionId, body });
  const ok = first.status === HTTP_CREATED && guides.length === 1 &&
    guides[0].guideId === "A4" && guides[0].bankVersion === "A4@2" &&
    respondent === 1 && consents === 1 && responses === 1 &&
    second.status === HTTP_CONFLICT && codeOf(second) === "already_started";
  return ok ? null
    : `POST ${first.status} guides=${clip(guides)}, respondent=${respondent}, consent=${consents}, ` +
      `response=${responses}, second=${second.status}/${codeOf(second)}`;
}

/** RA-713h: a recorded answer reports the 11 remaining ids and writes the pinned question rev. */
async function legH(): Promise<string | null> {
  const r = await call(ANSWERS_PATH, {
    method: "PUT",
    cookie: INVITED.sessionId,
    body: { questionId: A4_FIRST, disposition: "answered", answerText: ANSWER_TEXT },
  });
  const remaining = (resultOf(r).remaining as string[] | undefined) ?? [];
  const answer = runSqlite(`SELECT question_rev, source, disposition FROM interview_answers
     WHERE question_id = ${sqlLit(A4_FIRST)} AND response_id IN (${RESPONSE_IDS_OF})`)[0];
  const ok = r.status === HTTP_OK && remaining.length === 11 && !remaining.includes(A4_FIRST) &&
    resultOf(r).total === A4_TOTAL && Number(answer?.question_rev) === 1 &&
    answer?.source === "form";
  return ok ? null
    : `PUT ${r.status}, remaining=${remaining.length}, total=${String(resultOf(r).total)}, ` +
      `row=${clip(answer)}; ${clip(r.text)}`;
}

/** RA-713n (A6): a rewrite replaces the one row in place; it never adds a second. */
async function legN(): Promise<string | null> {
  const declined = await call(ANSWERS_PATH, {
    method: "PUT",
    cookie: INVITED.sessionId,
    body: { questionId: A4_FIRST, disposition: "declined" },
  });
  const rewritten = "RA-713 answer 01 again";
  const answered = await call(ANSWERS_PATH, {
    method: "PUT",
    cookie: INVITED.sessionId,
    body: { questionId: A4_FIRST, disposition: "answered", answerText: rewritten },
  });
  const rows = runSqlite(`SELECT disposition, source FROM interview_answers
     WHERE question_id = ${sqlLit(A4_FIRST)} AND response_id IN (${RESPONSE_IDS_OF})`);
  const ok = declined.status === HTTP_OK && answered.status === HTTP_OK && rows.length === 1 &&
    rows[0].disposition === "answered" && rows[0].source === "form";
  return ok ? null
    : `PUT ${declined.status}/${answered.status}, rows=${rows.length} ${clip(rows)}`;
}

/** RA-713i: a question outside the pinned set is 400 and writes nothing. */
async function legI(): Promise<string | null> {
  const r = await call(ANSWERS_PATH, {
    method: "PUT",
    cookie: INVITED.sessionId,
    body: { questionId: "A1.01", disposition: "declined" },
  });
  const answers = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id IN (${RESPONSE_IDS_OF})`);
  return r.status === HTTP_BAD_REQUEST && codeOf(r) === "question_not_in_set" && answers === 1
    ? null
    : `PUT ${r.status} code=${codeOf(r)}, answers=${answers}; ${clip(r.text)}`;
}

/** RA-713j: the respondent view is 12 questions with the recorded text and no tag token. */
async function legJ(): Promise<string | null> {
  const r = await call(ME_PATH, { cookie: INVITED.sessionId });
  const guides = guidesOf(r);
  const questions = (guides[0]?.questions as Json[] | undefined) ?? [];
  const recorded = answersOf(r).find((answer) => answer.questionId === A4_FIRST);
  const serialised = JSON.stringify(guides);
  const leak = /\bH\d+\b/.test(serialised) || /\bK\d+\b/.test(serialised) || /OD-\d+/.test(serialised);
  const ok = r.status === HTTP_OK && resultOf(r).stage === "answering" &&
    questions.length === A4_TOTAL && recorded?.answerText === "RA-713 answer 01 again" && !leak;
  return ok ? null
    : `GET ${r.status}, stage=${String(resultOf(r).stage)}, questions=${questions.length}, ` +
      `A4.01=${clip(recorded)}, tagLeak=${leak}`;
}

/** RA-713k: an incomplete interview is refused with the exact remaining ids and stays in_progress. */
async function legK(): Promise<string | null> {
  const r = await call(COMPLETE_PATH, { method: "POST", cookie: INVITED.sessionId });
  const remaining = (detailsOf(r).remaining as string[] | undefined) ?? [];
  const status = valueOf(`SELECT status FROM interview_responses
     WHERE respondent_id IN (${RESPONDENT_OF}) AND guide_id = 'A4'`);
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "questions_remaining" &&
    JSON.stringify(remaining) === JSON.stringify(QUESTION_IDS_AFTER_A401) && status === "in_progress";
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)}, remaining=${clip(remaining)}, response=${status}; ${clip(r.text)}`;
}

/** RA-713l: the last answer empties remaining, and a complete POST closes the response in D1. */
async function legL(): Promise<string | null> {
  const observations: string[] = [];
  let lastRemaining: string[] = [];
  for (const entry of CLOSING_ANSWERS) {
    const body: Record<string, unknown> = { questionId: entry.id, disposition: entry.disposition };
    if (entry.disposition === "answered") body.answerText = `RA-713 answer ${entry.id.slice(3)}`;
    const r = await call(ANSWERS_PATH, { method: "PUT", cookie: INVITED.sessionId, body });
    lastRemaining = (resultOf(r).remaining as string[] | undefined) ?? [];
    if (r.status !== HTTP_OK) {
      return `PUT ${entry.id} ${r.status}; ${clip(r.text)}`;
    }
    observations.push(String(lastRemaining.length));
  }
  const complete = await call(COMPLETE_PATH, { method: "POST", cookie: INVITED.sessionId });
  const completed = complete.status === HTTP_OK && resultOf(complete).stage === "complete";
  const response = runSqlite(`SELECT status, completion_basis FROM interview_responses
     WHERE respondent_id IN (${RESPONDENT_OF}) AND guide_id = 'A4'`)[0];
  const answers = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id IN (${RESPONSE_IDS_OF})`);
  const ok = lastRemaining.length === 0 && completed &&
    response?.status === "complete" && response?.completion_basis === "respondent_submitted" &&
    answers === A4_TOTAL;
  return ok ? null
    : `remaining path ${observations.join("→")}, complete=${complete.status}/${String(resultOf(complete).stage)}, ` +
      `row=${clip(response)}, answers=${answers}; ${clip(complete.text)}`;
}

/** RA-713m: after completion the API serves no answer text and refuses every write. */
async function legM(): Promise<string | null> {
  const read = await call(ME_PATH, { cookie: INVITED.sessionId });
  const answers = answersOf(read).length;
  const leaked = read.text.includes("RA-713 answer");
  const write = await call(ANSWERS_PATH, {
    method: "PUT",
    cookie: INVITED.sessionId,
    body: { questionId: A4_FIRST, disposition: "answered", answerText: ANSWER_TEXT },
  });
  const ok = read.status === HTTP_OK && resultOf(read).stage === "complete" && answers === 0 &&
    !leaked && write.status === HTTP_CONFLICT && codeOf(write) === "response_complete";
  return ok ? null
    : `GET ${read.status} stage=${String(resultOf(read).stage)} answers=${answers} leaked=${leaked}, ` +
      `PUT ${write.status}/${codeOf(write)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-713 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "713-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-713 seeded ${INVITED.email} / ${UNINVITED.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("713a", legA);
      await probe.leg("713b", legB);
      await probe.leg("713c", legC);
      await probe.leg("713d", legD);
      await probe.leg("713e", legE);
      await probe.leg("713f", legF);
      await probe.leg("713g", legG);
      await probe.leg("713h", legH);
      await probe.leg("713n", legN);
      await probe.leg("713i", legI);
      await probe.leg("713j", legJ);
      await probe.leg("713k", legK);
      await probe.leg("713l", legL);
      await probe.leg("713m", legM);
    }
  } catch (error) {
    probe.fail("713-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-capture.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-713 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
