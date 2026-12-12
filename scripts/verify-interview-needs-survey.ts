/**
 * EBATT-723 Sprint 4 §8.A Runtime Acceptance — the registration survey's offer AND write paths on a
 * real Workers preview (SPEC §8.A; PRD §7.11, §9.4). Browser-free, model-free and email-free.
 *
 * Run against `npm run preview:local -- --port 8788` (BASE_URL defaults to http://localhost:8788)
 * whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-needs-survey
 *
 * Seeds two users with sessions, an API key, one manufacturer with a portal user and an active
 * session, the two open NS registration cohorts (no gate confirmation), one open invited A4 cohort
 * and one `sent` invitation, then deletes every row it inserted in `finally`. The builder can check
 * the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`; it prints `EBATT-723 seed ok`.
 *
 * Legs (each prints `PASS  RA-723x` / `FAIL  RA-723x`; exit 1 on any FAIL, on zero legs, or on a
 * leftover fixture it will not delete). The write legs are stateful: d before e, g→h→i→j→k, and
 * l's POST before o (which flips U2's invitation).
 *   RA-723a  offer, user, no cookie → 401 signed_out.
 *   RA-723b  offer, user, `Authorization: Bearer <api key>` → 401 session_required.
 *   RA-723c  offer, user, U1, open user cohort and NO confirmation → 200 offer false gate_unconfirmed.
 *   RA-723d  POST as U1 before any confirmation → 409 gate_unconfirmed, 0 respondents.
 *   RA-723e  seed the user cohort's NS-gate@1 confirmation; offer as U1 → 200 offer true, NS@1, the
 *            five questions in order (texts written literally here), 8 roles, 7 sectors, consent@2 approved.
 *   RA-723f  offer as U1 with `Host KERERU_HOST` through node:http → 200 offer false off_home_site
 *            (GET's one exception to the 404 rule); POST the same way → 404, 0 respondents.
 *   RA-723g  POST as U1 → 201 NS@1 with the five recorded ids; D1: one user_registration respondent
 *            (account id kept, A4's three profile columns NULL), one consent, one complete response,
 *            five answered rows with NS.03's text.
 *   RA-723h  the same POST again as U1 → 409 already_answered; counts unchanged.
 *   RA-723i  offer as U1 → 200 offer false already_answered, answered true.
 *   RA-723j  DELETE as U1 → 200, 5 answers/1 response/1 consent deleted; D1 tombstone: status
 *            withdrawn, email NULL, account id kept, every other column NULL (A4).
 *   RA-723k  offer, then POST, then DELETE as U1 → withdrawn / 409 withdrawn / 404.
 *   RA-723l  offer as U2, who holds a `sent` invitation → 200 offer false invited; POST as U2 → 409
 *            invited; 0 respondents (U2's POST precedes o, which flips the invitation).
 *   RA-723m  offer as V1 on `audience=vendor` → gate_unconfirmed, then after its confirmation →
 *            offer true; POST as V1 → 201 vendor_registration respondent, user_id NULL (A4).
 *   RA-723n  the other pool's cookie each way (user session on vendor, vendor session on user) → 401.
 *   RA-723o  flip U2's invitation to `withdrawn`, offer as U2 → 200 offer false do_not_recontact.
 *
 * Every request is built by needs-survey-api.ts, so the probe sends exactly what NeedsSurveyCard
 * will. A FAIL line prints the HTTP status, `details.code` and row counts only (amendment A6).
 *
 * Does NOT prove: the card's rendering (Sprint 6), the 100 ms SLO (SPEC §7), remote D1, or A2/A9's
 * carried consequence that an invitation holder reads no_open_cohort while no registration cohort is
 * open. The `Host` leg uses node:http because WHATWG fetch drops an explicit Host header. The texts
 * of RA-723e are literals on purpose: a probe that imported bank-ns.ts would assert the module
 * against itself.
 */
import { request as httpRequest } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import {
  EMPTY_NEEDS_SURVEY_DRAFT, needsSurveyOfferRequest, needsSurveySubmitBody, needsSurveySubmitRequest,
  needsSurveyWithdrawRequest, type NeedsSurveyDraft,
} from "../src/lib/interviews/needs-survey-api";
import type { InterviewRequest } from "../src/lib/interviews/interview-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);

const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;

const U1 = {
  id: "723e0000-0000-4000-8000-000000000001",
  email: "ra723-u1@e2e.invalid",
  sessionId: "723e0000-0000-4000-8000-000000000001e2e723u1",
};
const U2 = {
  id: "723e0000-0000-4000-8000-000000000002",
  email: "ra723-u2@e2e.invalid",
  sessionId: "723e0000-0000-4000-8000-000000000002e2e723u2",
};
const MFR = { id: 723001, name: "RA 723 Synthetic Manufacturer" };
const V1 = {
  id: "723e0000-0000-4000-8000-000000000011",
  email: "ra723-v1@e2e.invalid",
  sessionId: "723e0000-0000-4000-8000-000000000012",
};
const API_KEY_ID = "key_723ra";
const API_KEY_RAW = `ek_live_${randomBytes(32).toString("base64url")}`;
const COHORT_USERS = "icoh_723ru";
const COHORT_VENDORS = "icoh_723rv";
const COHORT_A4 = "icoh_723a4";
const CONFIRMATION_USERS = "igc_723ru";
const CONFIRMATION_VENDORS = "igc_723rv";
const INVITATION_U2 = "iinv_723u2";
/** A6: every fixture address is `ra723-*@e2e.invalid`; every name and text is synthetic. */
const FIXTURE_EMAILS = "ra723-%@e2e.invalid";
const USER_IDS = [U1.id, U2.id];
const SESSION_IDS = [U1.sessionId, U2.sessionId];

/** The five PRD §9.4 texts, written literally: never imported from bank-ns.ts (a probe must fail
 * loudly if the wording moves without a new rev). */
const NS_EXPECTED_QUESTIONS = [
  { id: "NS.01", order: 1, rev: 1, text: "What does your firm do?", answerKind: "role" },
  { id: "NS.02", order: 2, rev: 1, text: "Which sectors do you serve?", answerKind: "sectors" },
  { id: "NS.03", order: 3, rev: 1, text: "What brought you to eBatt today?", answerKind: "text" },
  { id: "NS.04", order: 4, rev: 1, text: "What do you use today for sizing or quoting?", answerKind: "text" },
  { id: "NS.05", order: 5, rev: 1, text: "What would this have to do for you to pay for it?", answerKind: "text" },
];

const probe = createProbe("EBATT-723");

/** A6: every answer is synthetic; both "other" fields stay blank. */
const NS03_TEXT = "RA synthetic answer 3";

function draft(): NeedsSurveyDraft {
  return {
    ...EMPTY_NEEDS_SURVEY_DRAFT,
    role: "installer",
    sectors: ["solar_hybrid"],
    texts: {
      "NS.03": NS03_TEXT,
      "NS.04": "RA synthetic answer 4",
      "NS.05": "RA synthetic answer 5",
    },
  };
}

/** Computed once: a const cannot be mutated between legs. */
const BODY = needsSurveySubmitBody(INTERVIEW_ACTIVE_CONSENT_VERSION, draft());

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

interface SendOptions {
  cookie?: string;
  headers?: Record<string, string>;
}

/** Parse a JSON body; a non-JSON body stays null so a leg can report the status alone. */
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
async function send(request: InterviewRequest, options: SendOptions = {}): Promise<ApiCall> {
  const headers = new Headers(request.init.headers);
  headers.set("user-agent", "ebatt-ra-723-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie !== undefined) headers.set("cookie", options.cookie);
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  const method = request.init.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${request.path}`, { ...request.init, headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-723 ${method} ${request.path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(request: InterviewRequest, cookie: string | undefined, host: string): Promise<ApiCall> {
  const method = request.init.method ?? "GET";
  const body = typeof request.init.body === "string" ? request.init.body : undefined;
  const headers: Record<string, string | number> = {
    host, connection: "close", "user-agent": "ebatt-ra-723-probe", "x-forwarded-for": "127.0.0.1",
  };
  if (cookie !== undefined) headers.cookie = cookie;
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path: request.path, method, headers,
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
        `EBATT-723 ${method} ${request.path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
      )));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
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
const reasonOf = (r: ApiCall): string => String(resultOf(r).reason);

const userCookie = (sessionId: string): string => `${SESSION_CONFIG.COOKIE_NAME}=${sessionId}`;
const mfrCookie = (sessionId: string): string => `${MFR_SESSION_CONFIG.COOKIE_NAME}=${sessionId}`;

/** A FAIL detail: the status, the code and (when a leg reads D1) the row counts. A6's rule. */
function detail(r: ApiCall, what: string, counts?: Record<string, number>, method = "GET"): string {
  const rows = counts === undefined
    ? ""
    : ` rows=${Object.entries(counts).map(([key, value]) => `${key}:${value}`).join(",")}`;
  return `${what} ${method} ${r.status} code=${codeOf(r)}${rows}`;
}

/** The first row of a fixture read, or null. */
function firstRow(sql: string): Record<string, unknown> | null {
  return runSqlite(sql)[0] ?? null;
}

/** The one survey respondent row this probe's account owns, whatever its status. */
function respondentRow(
  accountColumn: "user_id" | "manufacturer_user_id", id: string,
): Record<string, unknown> | null {
  return firstRow(`SELECT * FROM interview_respondents WHERE ${accountColumn} = ${sqlLit(id)}`);
}

const respondentsForU1 = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_respondents WHERE user_id = ${sqlLit(U1.id)}`,
);

/** Rows still attached to U1's survey respondent: answers, responses, consents. */
const remainingForU1 = (): Record<string, number> => ({
  answers: countOf(`SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN
    (SELECT id FROM interview_responses WHERE respondent_id IN
      (SELECT id FROM interview_respondents WHERE user_id = ${sqlLit(U1.id)}))`),
  responses: countOf(`SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id IN
    (SELECT id FROM interview_respondents WHERE user_id = ${sqlLit(U1.id)})`),
  consents: countOf(`SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id IN
    (SELECT id FROM interview_respondents WHERE user_id = ${sqlLit(U1.id)})`),
});

function idList(ids: readonly string[]): string {
  return ids.map((id) => sqlLit(id)).join(", ");
}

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

/** The survey respondents this probe's two accounts could own (Sprint 4 writes them). */
const OUR_RESPONDENTS = `SELECT id FROM interview_respondents WHERE source IN
  ('user_registration', 'vendor_registration')
  AND (user_id IN (${idList(USER_IDS)}) OR manufacturer_user_id = ${sqlLit(V1.id)}
       OR invitation_id = ${sqlLit(INVITATION_U2)})`;

const respondentsForU2 = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_respondents WHERE user_id = ${sqlLit(U2.id)}`,
);
const respondentsForVendor = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_respondents WHERE manufacturer_user_id = ${sqlLit(V1.id)}`,
);

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN
  (SELECT id FROM interview_responses WHERE respondent_id IN (${OUR_RESPONDENTS}));
DELETE FROM interview_messages WHERE response_id IN
  (SELECT id FROM interview_responses WHERE respondent_id IN (${OUR_RESPONDENTS}));
DELETE FROM interview_responses WHERE respondent_id IN (${OUR_RESPONDENTS});
DELETE FROM interview_consents WHERE respondent_id IN (${OUR_RESPONDENTS});
DELETE FROM interview_respondents WHERE id IN (${OUR_RESPONDENTS});
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_U2)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations
 WHERE id IN (${idList([CONFIRMATION_USERS, CONFIRMATION_VENDORS])});
DELETE FROM interview_cohorts
 WHERE id IN (${idList([COHORT_USERS, COHORT_VENDORS, COHORT_A4])});
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)};
DELETE FROM manufacturer_sessions
 WHERE id = ${sqlLit(V1.sessionId)} OR manufacturer_user_id = ${sqlLit(V1.id)};
DELETE FROM manufacturer_users
 WHERE id = ${sqlLit(V1.id)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM manufacturers WHERE id = ${MFR.id};
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/key → manufacturer chain → cohorts → invite. */
function seed(): void {
  const hash = createHash("sha256").update(API_KEY_RAW).digest("hex");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(U1.id)}, ${sqlLit(U1.email)}, 1, 'e2e.invalid', 'business', 'RA', '723u1',
   'active', 'ebatt', 'user'),
  (${sqlLit(U2.id)}, ${sqlLit(U2.email)}, 1, 'e2e.invalid', 'business', 'RA', '723u2',
   'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(U1.sessionId)}, ${sqlLit(U1.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
  (${sqlLit(U2.sessionId)}, ${sqlLit(U2.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(API_KEY_ID)}, ${sqlLit(hash)}, ${sqlLit(API_KEY_RAW.slice(0, 16))},
        'ebatt', ${sqlLit(U1.id)}, 'EBATT-723 RA key');
INSERT INTO manufacturers (id, name) VALUES (${MFR.id}, ${sqlLit(MFR.name)});
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, role, email_verified, account_status)
VALUES (${sqlLit(V1.id)}, ${MFR.id}, ${sqlLit(V1.email)}, 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active)
VALUES (${sqlLit(V1.sessionId)}, ${sqlLit(V1.id)}, 4102444800, 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES
  (${sqlLit(COHORT_USERS)}, 'registration_users', 'NS', 'EBATT-723 RA user cohort', 0, 'open',
   ${sqlLit(U1.id)}),
  (${sqlLit(COHORT_VENDORS)}, 'registration_vendors', 'NS', 'EBATT-723 RA vendor cohort', 0, 'open',
   ${sqlLit(U1.id)}),
  (${sqlLit(COHORT_A4)}, 'invited', 'A4', 'EBATT-723 RA invited cohort', 0, 'open',
   ${sqlLit(U1.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_U2)}, ${sqlLit(COHORT_A4)}, ${sqlLit(U2.email)},
        'RA 723 Respondent Two', 'RA 723 Synthetic Firm', 'installer', 'sent',
        NULL, datetime('now'), ${sqlLit(U1.id)});`);
}

/** The two NS gate confirmations, seeded by the legs that need them (e and m). */
function seedConfirmation(id: string, cohortId: string): void {
  runSqlite(`INSERT INTO interview_gate_confirmations
    (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
  VALUES (${sqlLit(id)}, ${sqlLit(cohortId)},
          ${sqlLit(INTERVIEW_GATE_CHECKLISTS.NS.version)},
          ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
          ${sqlLit('["G-1","G-2"]')}, ${sqlLit(U1.id)});`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    {
      name: "invitations",
      sql: `SELECT id FROM interview_invitations
        WHERE id = ${sqlLit(INVITATION_U2)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE id IN (${OUR_RESPONDENTS})` },
    {
      name: "cohorts",
      sql: `SELECT id FROM interview_cohorts
        WHERE id IN (${idList([COHORT_USERS, COHORT_VENDORS, COHORT_A4])})`,
    },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations
        WHERE id IN (${idList([CONFIRMATION_USERS, CONFIRMATION_VENDORS])})`,
    },
    { name: "api keys", sql: `SELECT id FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)}` },
    {
      name: "manufacturer users",
      sql: `SELECT id FROM manufacturer_users
        WHERE id = ${sqlLit(V1.id)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    { name: "manufacturers", sql: `SELECT id FROM manufacturers WHERE id = ${MFR.id}` },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

/** Registration cohorts this probe did not open would make the open-cohort lookup ambiguous. */
const foreignOpenCohorts = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_cohorts
   WHERE kind IN ('registration_users', 'registration_vendors') AND status = 'open'`,
);

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'api_keys', 'interview_cohorts',
     'interview_gate_confirmations', 'interview_invitations', 'interview_respondents',
     'interview_consents', 'interview_responses', 'interview_answers')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await send(needsSurveyOfferRequest("user"));
  if (anonymous.status === 404) {
    throw new Error(
      `anonymous GET ${needsSurveyOfferRequest("user").path} answered 404 instead of 401 — the ` +
        "preview was built without this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${needsSurveyOfferRequest("user").path} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** The offered view's questions, reduced to the fields the contract names (never `core`). */
function questionFacts(r: ApiCall): string {
  const questions = resultOf(r).questions;
  if (!Array.isArray(questions)) return "[]";
  return JSON.stringify(questions.map((question) => {
    const q = obj(question);
    return { id: q.id, order: q.order, rev: q.rev, text: q.text, answerKind: q.answerKind };
  }));
}

/** RA-723a: the offer requires a session. */
async function legA(): Promise<string | null> {
  const r = await send(needsSurveyOfferRequest("user"));
  const ok = r.status === HTTP_UNAUTHORIZED && codeOf(r) === "signed_out";
  return ok ? null : detail(r, "signed_out expected");
}

/** RA-723b: an API key proves no verified address, so the survey refuses it. */
async function legB(): Promise<string | null> {
  const r = await send(needsSurveyOfferRequest("user"), {
    headers: { authorization: `Bearer ${API_KEY_RAW}` },
  });
  const ok = r.status === HTTP_UNAUTHORIZED && codeOf(r) === "session_required";
  return ok ? null : detail(r, "session_required expected");
}

/** RA-723c: an open cohort with no NS confirmation offers nothing. */
async function legC(): Promise<string | null> {
  const r = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U1.sessionId) });
  const result = resultOf(r);
  const ok = r.status === HTTP_OK && result.offer === false && reasonOf(r) === "gate_unconfirmed" &&
    Array.isArray(result.questions) && result.questions.length === 0 &&
    result.choices === null && result.consentText === null && result.answered === false;
  return ok ? null : detail(r, "gate_unconfirmed/empty view expected");
}

/** RA-723d: the judge is in the write — an unconfirmed gate writes nothing and answers 409. */
async function legD(): Promise<string | null> {
  const r = await send(needsSurveySubmitRequest("user", BODY), { cookie: userCookie(U1.sessionId) });
  const counts = { respondents: respondentsForU1() };
  const ok = r.status === 409 && codeOf(r) === "gate_unconfirmed" && counts.respondents === 0;
  return ok ? null : detail(r, "gate_unconfirmed expected on POST", counts, "POST");
}

/** RA-723e: with the NS confirmation the five questions, the choices and the notice are offered. */
async function legE(): Promise<string | null> {
  seedConfirmation(CONFIRMATION_USERS, COHORT_USERS);
  const r = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U1.sessionId) });
  const result = resultOf(r);
  const roles = Array.isArray(obj(result.choices).roles) ? obj(result.choices).roles as unknown[] : [];
  const sectors = Array.isArray(obj(result.choices).sectors) ? obj(result.choices).sectors as unknown[] : [];
  const consent = obj(result.consentText);
  const ok = r.status === HTTP_OK && result.offer === true && result.reason === null &&
    result.setVersion === "NS@1" &&
    questionFacts(r) === JSON.stringify(NS_EXPECTED_QUESTIONS) &&
    result.answered === false &&
    roles.length === 8 && roles[roles.length - 1] === "other" && sectors.length === 7 &&
    consent.version === INTERVIEW_ACTIVE_CONSENT_VERSION && consent.legalStatus === "approved" &&
    metadataOf(r).standard === "EBATT-723";
  return ok ? null : detail(r, "offer view mismatch (questions/choices/consent)");
}

/** RA-723f: on a tenant host GET answers 200 off_home_site; POST stays 404 and writes nothing. */
async function legF(): Promise<string | null> {
  const r = await hostCall(
    needsSurveyOfferRequest("user"), userCookie(U1.sessionId), KERERU_HOST,
  );
  const result = resultOf(r);
  const ok = r.status === HTTP_OK && result.offer === false && reasonOf(r) === "off_home_site" &&
    Array.isArray(result.questions) && result.questions.length === 0;
  if (!ok) return detail(r, "off_home_site 200 expected");
  const post = await hostCall(
    needsSurveySubmitRequest("user", BODY), userCookie(U1.sessionId), KERERU_HOST,
  );
  const counts = { respondents: respondentsForU1() };
  const postOk = post.status === 404 && counts.respondents === 0;
  return postOk ? null : detail(post, "off_home_site 404 expected on POST", counts, "POST");
}

/** RA-723g: the guarded batch writes the respondent, consent, response and five answers. */
async function legG(): Promise<string | null> {
  const r = await send(needsSurveySubmitRequest("user", BODY), { cookie: userCookie(U1.sessionId) });
  const result = resultOf(r);
  const ids = Array.isArray(result.recordedQuestionIds) ? result.recordedQuestionIds.map(String) : [];
  const respondent = respondentRow("user_id", U1.id) ?? {};
  const consent = firstRow(`SELECT c.consent_text_version, c.modes_json, c.method
    FROM interview_consents c JOIN interview_respondents r ON r.id = c.respondent_id
    WHERE r.user_id = ${sqlLit(U1.id)}`) ?? {};
  const response = firstRow(`SELECT resp.kind, resp.guide_id, resp.bank_version, resp.mode, resp.status,
      resp.completion_basis, resp.completed_at
    FROM interview_responses resp JOIN interview_respondents r ON r.id = resp.respondent_id
    WHERE r.user_id = ${sqlLit(U1.id)}`) ?? {};
  const answers = runSqlite(`SELECT a.question_id, a.question_rev, a.disposition, a.answer_text, a.source
    FROM interview_answers a
    JOIN interview_responses resp ON resp.id = a.response_id
    JOIN interview_respondents r ON r.id = resp.respondent_id
    WHERE r.user_id = ${sqlLit(U1.id)} ORDER BY a.question_id`);
  const counts = {
    respondents: respondentsForU1(),
    consents: countOf(`SELECT COUNT(*) AS n FROM interview_consents c
      JOIN interview_respondents r ON r.id = c.respondent_id WHERE r.user_id = ${sqlLit(U1.id)}`),
    responses: countOf(`SELECT COUNT(*) AS n FROM interview_responses resp
      JOIN interview_respondents r ON r.id = resp.respondent_id WHERE r.user_id = ${sqlLit(U1.id)}`),
    answers: answers.length,
  };
  const answerOk = answers.length === 5 && answers.every((answer) =>
    Number(answer.question_rev) === 1 && answer.disposition === "answered" && answer.source === "form");
  const ns03 = answers.find((answer) => answer.question_id === "NS.03");
  const ok = r.status === 201 && result.setVersion === "NS@1" &&
    ids.join(",") === "NS.01,NS.02,NS.03,NS.04,NS.05" &&
    respondent.source === "user_registration" && respondent.user_id === U1.id &&
    respondent.manufacturer_user_id === null && respondent.invitation_id === null &&
    respondent.email === U1.email && respondent.channel_role === null &&
    respondent.sectors_json === null && respondent.sector_other === null &&
    consent.consent_text_version === INTERVIEW_ACTIVE_CONSENT_VERSION && consent.modes_json === '["form"]' &&
    consent.method === "self" &&
    response.kind === "needs_survey" && response.guide_id === "NS" &&
    response.bank_version === "NS@1" && response.mode === "form" && response.status === "complete" &&
    response.completion_basis === "respondent_submitted" && response.completed_at !== null &&
    answerOk && ns03?.answer_text === NS03_TEXT;
  return ok ? null : detail(r, "201 recorded NS@1 expected", counts, "POST");
}

/** RA-723h: the same account cannot answer twice; the guarded write refuses in SQL. */
async function legH(): Promise<string | null> {
  const r = await send(needsSurveySubmitRequest("user", BODY), { cookie: userCookie(U1.sessionId) });
  const counts: Record<string, number> = { respondents: respondentsForU1(), ...remainingForU1() };
  const ok = r.status === 409 && codeOf(r) === "already_answered" &&
    counts.respondents === 1 && counts.answers === 5;
  return ok ? null : detail(r, "already_answered expected on the second POST", counts, "POST");
}

/** RA-723i: the offer reports the answer and makes the withdrawal reachable. */
async function legI(): Promise<string | null> {
  const r = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U1.sessionId) });
  const result = resultOf(r);
  const ok = r.status === HTTP_OK && result.offer === false &&
    reasonOf(r) === "already_answered" && result.answered === true;
  return ok ? null : detail(r, "already_answered and answered true expected");
}

/** RA-723j: the withdrawal removes the answers and leaves A4's all-NULL tombstone. */
async function legJ(): Promise<string | null> {
  const r = await send(needsSurveyWithdrawRequest("user"), { cookie: userCookie(U1.sessionId) });
  const deleted = obj(resultOf(r).deleted);
  const respondent = respondentRow("user_id", U1.id) ?? {};
  const kept = new Set([
    "id", "cohort_id", "source", "status", "withdrawn_at", "created_at", "updated_at", "user_id",
  ]);
  const leftover = Object.entries(respondent)
    .filter(([column, value]) => value !== null && !kept.has(column))
    .map(([column]) => column);
  const counts: Record<string, number> = { ...remainingForU1(), leftover: leftover.length };
  const ok = r.status === HTTP_OK &&
    Number(deleted.answers) === 5 && Number(deleted.responses) === 1 && Number(deleted.consents) === 1 &&
    respondent.status === "withdrawn" && respondent.email === null && respondent.user_id === U1.id &&
    leftover.length === 0 &&
    counts.answers === 0 && counts.responses === 0 && counts.consents === 0;
  return ok ? null : detail(r, "withdrawn tombstone expected", counts, "DELETE");
}

/** RA-723k: after a withdrawal the offer is withdrawn, POST refuses and DELETE is not_found. */
async function legK(): Promise<string | null> {
  const offer = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U1.sessionId) });
  const offerResult = resultOf(offer);
  const post = await send(needsSurveySubmitRequest("user", BODY), { cookie: userCookie(U1.sessionId) });
  const remove = await send(needsSurveyWithdrawRequest("user"), { cookie: userCookie(U1.sessionId) });
  const ok = offer.status === HTTP_OK && offerResult.offer === false &&
    reasonOf(offer) === "withdrawn" && offerResult.answered === false &&
    post.status === 409 && codeOf(post) === "withdrawn" &&
    remove.status === 404 && codeOf(remove) === "survey_response_not_found";
  return ok ? null
    : `${detail(offer, "withdrawn offer expected")}; ${detail(post, "withdrawn POST expected", undefined, "POST")}; ${detail(remove, "404 DELETE expected", undefined, "DELETE")}`;
}

/** RA-723l: a `sent` invitation is `invited`; a read writes nothing and the POST refuses. */
async function legL(): Promise<string | null> {
  const r = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U2.sessionId) });
  const counts = { respondents: respondentsForU2() };
  const ok = r.status === HTTP_OK && resultOf(r).offer === false &&
    reasonOf(r) === "invited" && counts.respondents === 0;
  if (!ok) return detail(r, "invited expected", counts);
  const post = await send(needsSurveySubmitRequest("user", BODY), { cookie: userCookie(U2.sessionId) });
  const postCounts = { respondents: respondentsForU2() };
  const postOk = post.status === 409 && codeOf(post) === "invited" && postCounts.respondents === 0;
  return postOk ? null : detail(post, "invited 409 expected on POST", postCounts, "POST");
}

/** RA-723m: the vendor pool reads its own cohort; its confirmation turns offer and write on. */
async function legM(): Promise<string | null> {
  const before = await send(needsSurveyOfferRequest("vendor"), { cookie: mfrCookie(V1.sessionId) });
  const beforeOk = before.status === HTTP_OK && resultOf(before).offer === false &&
    reasonOf(before) === "gate_unconfirmed";
  if (!beforeOk) return detail(before, "vendor gate_unconfirmed expected", { respondents: respondentsForVendor() });
  seedConfirmation(CONFIRMATION_VENDORS, COHORT_VENDORS);
  const after = await send(needsSurveyOfferRequest("vendor"), { cookie: mfrCookie(V1.sessionId) });
  const questions = resultOf(after).questions;
  const ids = Array.isArray(questions) ? questions.map((question) => String(obj(question).id)) : [];
  const beforeCounts = { respondents: respondentsForVendor() };
  const ok = after.status === HTTP_OK && resultOf(after).offer === true &&
    resultOf(after).setVersion === "NS@1" &&
    ids.join(",") === "NS.01,NS.02,NS.03,NS.04,NS.05" && beforeCounts.respondents === 0;
  if (!ok) return detail(after, "vendor offer NS@1 expected", beforeCounts);
  const post = await send(needsSurveySubmitRequest("vendor", BODY), { cookie: mfrCookie(V1.sessionId) });
  const respondent = respondentRow("manufacturer_user_id", V1.id) ?? {};
  const counts = { respondents: respondentsForVendor() };
  const postOk = post.status === 201 && counts.respondents === 1 &&
    respondent.source === "vendor_registration" && respondent.manufacturer_user_id === V1.id &&
    respondent.user_id === null && respondent.channel_role === null &&
    respondent.sectors_json === null && respondent.sector_other === null;
  return postOk ? null : detail(post, "201 vendor_registration expected on POST", counts, "POST");
}

/** RA-723n: one identity pool per call — each pool's cookie is refused on the other audience. */
async function legN(): Promise<string | null> {
  const vendorWithUserSession = await send(needsSurveyOfferRequest("vendor"), {
    cookie: userCookie(U1.sessionId),
  });
  const userWithVendorSession = await send(needsSurveyOfferRequest("user"), {
    cookie: mfrCookie(V1.sessionId),
  });
  const ok = vendorWithUserSession.status === HTTP_UNAUTHORIZED &&
    userWithVendorSession.status === HTTP_UNAUTHORIZED;
  return ok ? null
    : `${detail(vendorWithUserSession, "vendor+user cookie")}; ${detail(userWithVendorSession, "user+vendor cookie")}`;
}

/** RA-723o (A2): a `withdrawn` invitation is the do-not-recontact marker. */
async function legO(): Promise<string | null> {
  runSqlite(`UPDATE interview_invitations SET status = 'withdrawn'
    WHERE id = ${sqlLit(INVITATION_U2)}`);
  const r = await send(needsSurveyOfferRequest("user"), { cookie: userCookie(U2.sessionId) });
  const ok = r.status === HTTP_OK && resultOf(r).offer === false &&
    reasonOf(r) === "do_not_recontact";
  return ok ? null : detail(r, "do_not_recontact expected");
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-723 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "723-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      const foreign = foreignOpenCohorts();
      if (foreign !== 0) {
        probe.fail(
          "723-precondition",
          `rows open registration cohorts=${foreign}; expected 0 before seeding (another spec's? close or remove them)`,
        );
      } else {
        seed();
        seeded = true;
        console.log(`EBATT-723 seeded ${U1.email} / ${U2.email} / ${V1.email}; BASE_URL=${BASE_URL}`);
        await probe.leg("723a", legA);
        await probe.leg("723b", legB);
        await probe.leg("723c", legC);
        await probe.leg("723d", legD);
        await probe.leg("723e", legE);
        await probe.leg("723f", legF);
        await probe.leg("723g", legG);
        await probe.leg("723h", legH);
        await probe.leg("723i", legI);
        await probe.leg("723j", legJ);
        await probe.leg("723k", legK);
        await probe.leg("723l", legL);
        await probe.leg("723m", legM);
        await probe.leg("723n", legN);
        await probe.leg("723o", legO);
      }
    }
  } catch (error) {
    probe.fail("723-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-needs-survey.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-723 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
