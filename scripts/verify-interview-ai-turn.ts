/**
 * EBATT-722 Sprint 5 §8.A Runtime Acceptance — the interview chat route on a real Workers preview
 * (SPEC §8.A, PRD §7.8). Browser-free and MODEL-FREE: the CI preview binds no Anthropic key, so
 * the successful path this probe asserts is the 503 AFTER the message is stored. Nothing here calls
 * a model, and the preflight refuses to run if a key is configured for the preview.
 *
 * Run against the ROUTES-STRIPPED preview (the Host leg sends kereru.example):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-interview-ai-turn.ts
 *
 * Seeds two cohorts (`C_AI` with `ai_enabled` 1, `C_FORM` with 0), their gate confirmations, three
 * users with sessions and `sent` invitations, and one API key owned by R1 directly in local D1; the
 * builder can check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`, which prints
 * `EBATT-722 seed ok`. Every row it inserts is deleted in `finally`; nothing is seeded that a route
 * can create (`POST /me` makes the respondents, consents and responses — RA-722b proves it).
 *
 * A1: `INTERVIEW_AI_MODE_RELEASED` was released for owner testing on 2026-12-01 (EBATT-AI-RELEASE),
 * so RA-722a compares each cohort's offer to `interviewModesOnOffer(aiEnabled)` and RA-722b starts R1
 * with `["form","ai"]` exactly when that offer names `ai`. The same probe stays green with the flag
 * either way; the AI-off cohort's refusal and every later leg's assertion are unchanged.
 *
 * Legs (each prints `PASS  RA-722x` / `FAIL  RA-722x`; exit 1 on any FAIL):
 *   RA-722a  each cohort's `GET /me` offer equals `interviewModesOnOffer(aiEnabled)` (A3, A1).
 *   RA-722b  R1 starts with the modes on offer (201, A4@2); R3's `["form","ai"]` is 400 `mode_not_offered`.
 *   RA-722c  the keyless chat answers 503 `ai_unavailable` with `details.seq`, message stored first.
 *   RA-722d  a `messages` key (and a body of only `messages`) is 400 `messages_not_accepted`.
 *   RA-722e  a 4,001-character message is 400 `message_too_long` and stores nothing.
 *   RA-722f  a `form`-only consent is 403 `ai_not_consented` and stores nothing.
 *   RA-722g  an `ai` consent on a cohort with `ai_enabled` 0 is 403 `ai_not_enabled`.
 *   RA-722h  signed out 401; an API key 401 `session_required`; a tenant host 404; nothing stored.
 *   RA-722i  writeTurn writes the A4.03 ai answer from respondent seq 1 (source `ai`), labels seq 1
 *            and stores no model summary.
 *   RA-722k  complete is 409 `questions_remaining` with A4.03 gone and A4.04 still remaining.
 *   RA-722l  60 respondent turns is 429 `turn_budget_spent`, and nothing is appended.
 *   RA-722o  R2 with `["form","ai"]` consent: `POST {}` is 200 `ask`, question 1's bank text, one
 *            `ask` row and no respondent row.
 *   RA-722p  `POST { choice: "declined" }` advances to question 2 with a form `declined` answer;
 *            a second `POST {}` returns the same reply and writes no row.
 *   RA-722q  a keyless `POST { text }` is 503 with `details.seq`, the row is `unread` on question 2;
 *            `{ text, choice }` is 400 `invalid_body` and writes nothing.
 *
 * Does NOT prove: a typed turn with a live model (no key on the preview, by design — EBATT-859
 * Sprint 1's run-turn MockLanguageModelV3 tests cover it), a model-initiated `recordAnswer` for the
 * same reason (EBATT-722 Sprint 4's mock-model tests cover that), and
 * the per-minute limit across isolates. The `Host` leg uses node:http because WHATWG fetch drops an
 * explicit Host.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { openSqlite, resolveLocalD1File, runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { createSqliteD1 } from "../src/__tests__/interviews/helpers/sqlite-d1";
import { writeTurn } from "../src/lib/interviews/ai/turn-writer";
import type { TurnWrite } from "../src/lib/interviews/ai/turn-engine";
import { interviewModesOnOffer } from "../src/lib/interviews/ai/chat-access";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import { bankSet } from "../src/lib/interviews/content/question-bank";
import { INTERVIEW_COMPLETE_PATH, INTERVIEW_ME_PATH } from "../src/lib/interviews/interview-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const CHAT_PATH = "/api/v1/interviews/me/chat";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;

const COHORT_AI = "icoh_722ai";
const COHORT_FORM = "icoh_722form";
const CONFIRMATION_AI = "igc_722ai";
const CONFIRMATION_FORM = "igc_722form";
const INVITATION_R1 = "iinv_722r1";
const INVITATION_R2 = "iinv_722r2";
const INVITATION_R3 = "iinv_722r3";
const API_KEY_ID = "ikey_722r1";
const API_KEY_RAW = "ek_live_ra722probe0000000000000000000001";
const FIXTURE_EMAILS = "ra722-%@e2e.invalid";

/** A9: every address is `ra722-*@e2e.invalid`; every name, firm and message is synthetic. */
const R1 = { id: "722e0000-0000-4000-8000-000000000001", email: "ra722-r1@e2e.invalid", sessionId: "722e0000-0000-4000-8000-000000000001e2e722r1" };
const R2 = { id: "722e0000-0000-4000-8000-000000000002", email: "ra722-r2@e2e.invalid", sessionId: "722e0000-0000-4000-8000-000000000002e2e722r2" };
const R3 = { id: "722e0000-0000-4000-8000-000000000003", email: "ra722-r3@e2e.invalid", sessionId: "722e0000-0000-4000-8000-000000000003e2e722r3" };
const USERS = [R1, R2, R3];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);

/** RA-722c/d/e/h pin the stored message, so it is fixed text with a leading space and an apostrophe. */
const T1 = " I've fitted hybrid systems for 12 years.";
const T2 = "ra722 synthetic interviewer turn";
const T3 = "ra722 synthetic follow-up";
const START_FORM = {
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  modes: ["form"],
  sectors: ["solar_hybrid"],
};
const START_AI = { ...START_FORM, modes: ["form", "ai"] };

const probe = createProbe("EBATT-722");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

interface CallOptions {
  method?: string;
  cookie?: string;
  body?: unknown;
  apiKey?: string;
}

/** Parse a JSON body; a non-JSON body stays null. */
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
async function call(path: string, options: CallOptions = {}): Promise<ApiCall> {
  const method = options.method ?? "GET";
  const headers = new Headers();
  headers.set("user-agent", "ebatt-ra-722-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie !== undefined) headers.set("cookie", `${COOKIE}=${options.cookie}`);
  if (options.apiKey !== undefined) headers.set("authorization", `Bearer ${options.apiKey}`);
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-722 ${method} ${path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(path: string, cookie: string, host: string, body: unknown): Promise<ApiCall> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    host, connection: "close", "user-agent": "ebatt-ra-722-probe",
    "x-forwarded-for": "127.0.0.1", "content-type": "application/json",
    "content-length": Buffer.byteLength(payload), cookie: `${COOKIE}=${cookie}`,
  };
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path, method: "POST", headers,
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
      req.destroy(new Error(`EBATT-722 POST ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

/** Every element of a JSON array as an object; a missing or non-array value reads as []. */
function listOf(value: unknown): Json[] {
  return Array.isArray(value) ? value.map((entry) => obj(entry)) : [];
}

const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);
const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);

const idList = (ids: readonly string[]): string => ids.map((id) => sqlLit(id)).join(", ");

/** The first column of the first row as a string, or "". */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}

const countOf = (sql: string): number => Number(valueOf(sql) || "0");

/** The respondent a route created for the invitation (none is seeded). */
const respondentOf = (invitationId: string): string =>
  valueOf(`SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(invitationId)}`);

/** The invitation's single response id, or "". */
const responseOf = (invitationId: string): string => {
  const respondent = respondentOf(invitationId);
  if (respondent === "") return "";
  return valueOf(`SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(respondent)}`);
};

/** Every `interview_messages` row count of one response. */
const messagesOf = (responseId: string): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`,
);

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  const respondents = `SELECT id FROM interview_respondents
    WHERE invitation_id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])})`;
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondents})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_responses WHERE respondent_id IN (${respondents});
DELETE FROM interview_consents WHERE respondent_id IN (${respondents});
DELETE FROM interview_respondents
 WHERE invitation_id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])});
DELETE FROM interview_invitations
 WHERE id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])})
    OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations
 WHERE id IN (${idList([CONFIRMATION_AI, CONFIRMATION_FORM])});
DELETE FROM interview_cohorts WHERE id IN (${idList([COHORT_AI, COHORT_FORM])});
DELETE FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)} OR user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/key → cohorts/gates → invitations. */
function seed(): void {
  const userRows = USERS.map((user, index) => {
    const lastName = `722r${index + 1}`;
    return `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid', 'business', 'RA',
      ${sqlLit(lastName)}, 'active', 'ebatt', 'user')`;
  }).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
      '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const invitationRows = [INVITATION_R1, INVITATION_R2, INVITATION_R3].map((id, index) => {
    const user = USERS[index];
    const cohort = id === INVITATION_R3 ? COHORT_FORM : COHORT_AI;
    const confirmation = id === INVITATION_R3 ? CONFIRMATION_FORM : CONFIRMATION_AI;
    return `(${sqlLit(id)}, ${sqlLit(cohort)}, ${sqlLit(user.email)},
      ${sqlLit(`RA 722 Respondent ${index + 1}`)}, 'RA 722 Synthetic Firm', 'installer', 'sent',
      ${sqlLit(confirmation)}, datetime('now'), ${sqlLit(R1.id)})`;
  }).join(",\n  ");
  const keyHash = createHash("sha256").update(API_KEY_RAW).digest("hex");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userRows};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionRows};
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(API_KEY_ID)}, ${sqlLit(keyHash)}, ${sqlLit(API_KEY_RAW.slice(0, 16))},
        'ebatt', ${sqlLit(R1.id)}, 'EBATT-722 RA key');
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES
  (${sqlLit(COHORT_AI)}, 'invited', 'A4', 'EBATT-722 RA ai cohort', 1, 'open', ${sqlLit(R1.id)}),
  (${sqlLit(COHORT_FORM)}, 'invited', 'A4', 'EBATT-722 RA form cohort', 0, 'open', ${sqlLit(R1.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES
  (${sqlLit(CONFIRMATION_AI)}, ${sqlLit(COHORT_AI)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(R1.id)}),
  (${sqlLit(CONFIRMATION_FORM)}, ${sqlLit(COHORT_FORM)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(R1.id)});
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
        WHERE id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])})
           OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    {
      name: "respondents",
      sql: `SELECT id FROM interview_respondents
        WHERE invitation_id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])})`,
    },
    {
      name: "cohorts",
      sql: `SELECT id FROM interview_cohorts WHERE id IN (${idList([COHORT_AI, COHORT_FORM])})`,
    },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations
        WHERE id IN (${idList([CONFIRMATION_AI, CONFIRMATION_FORM])})`,
    },
    {
      name: "api keys",
      sql: `SELECT id FROM api_keys WHERE id = ${sqlLit(API_KEY_ID)}`,
    },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const KEY_PRESENT = "an Anthropic key is configured for this preview; this probe must not call a model";

/** A9: the probe must never reach a model, so a key in any preview env file aborts it by name. */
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
    ('users', 'user_sessions', 'api_keys', 'interview_cohorts', 'interview_gate_confirmations',
     'interview_invitations', 'interview_respondents', 'interview_consents', 'interview_responses',
     'interview_answers', 'interview_messages')`);
  if (tables.length !== 11) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/11) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(CHAT_PATH, { method: "POST", body: { text: "ra722 preflight" } });
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous POST ${CHAT_PATH} answered 404 instead of 401 — the preview was built without ` +
        "this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous POST ${CHAT_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-722a: each cohort's offer equals `interviewModesOnOffer` for its `ai_enabled` flag (A3, A1). */
async function legA(): Promise<string | null> {
  const r1 = await call(INTERVIEW_ME_PATH, { cookie: R1.sessionId });
  const r3 = await call(INTERVIEW_ME_PATH, { cookie: R3.sessionId });
  const modes1 = JSON.stringify(resultOf(r1).modesOnOffer);
  const modes3 = JSON.stringify(resultOf(r3).modesOnOffer);
  const aiCohort = JSON.stringify(interviewModesOnOffer(true));
  const formCohort = JSON.stringify(interviewModesOnOffer(false));
  const ok = r1.status === HTTP_OK && r3.status === HTTP_OK &&
    modes1 === aiCohort && modes3 === formCohort;
  return ok ? null
    : `GET R1 ${r1.status} modes=${modes1} expected=${aiCohort}, ` +
      `R3 ${r3.status} modes=${modes3} expected=${formCohort}`;
}

/** RA-722b: the start gate follows the offer (A3), and each accepted start pins A4@2. */
async function legB(): Promise<string | null> {
  const before = await call(INTERVIEW_ME_PATH, { cookie: R1.sessionId });
  const offeredModes = resultOf(before).modesOnOffer;
  const aiOffered = Array.isArray(offeredModes) && offeredModes.includes("ai");
  const started1 = await call(INTERVIEW_ME_PATH, {
    method: "POST", cookie: R1.sessionId, body: aiOffered ? START_AI : START_FORM,
  });
  const started2 = await call(INTERVIEW_ME_PATH, {
    method: "POST", cookie: R2.sessionId, body: START_FORM,
  });
  const refusedR3 = await call(INTERVIEW_ME_PATH, {
    method: "POST", cookie: R3.sessionId, body: START_AI,
  });
  const started3 = await call(INTERVIEW_ME_PATH, {
    method: "POST", cookie: R3.sessionId, body: START_FORM,
  });
  const guides = JSON.stringify(resultOf(started1).guides);
  const ok = before.status === HTTP_OK && started1.status === HTTP_CREATED &&
    started2.status === HTTP_CREATED &&
    refusedR3.status === HTTP_BAD_REQUEST && codeOf(refusedR3) === "mode_not_offered" &&
    started3.status === HTTP_CREATED &&
    guides === JSON.stringify([{ guideId: "A4", bankVersion: "A4@2" }]);
  if (ok) {
    const respondent = respondentOf(INVITATION_R1);
    // The AI cohort's accepted start already wrote `ai`; the update is idempotent and covers the
    // flag-off branch, where RA-722c's chat leg needs a current `ai` consent to reach the 503.
    runSqlite(`UPDATE interview_consents SET modes_json = '["form","ai"]'
       WHERE respondent_id = ${sqlLit(respondent)} AND superseded_at IS NULL`);
    return respondent === "" ? "R1 respondent id not found in D1 after a 201 start" : null;
  }
  return `R1 offer=${JSON.stringify(offeredModes)} start ${started1.status}, ` +
    `R2 form ${started2.status}, R3 ai-mode ${refusedR3.status}/${codeOf(refusedR3)}, ` +
    `R3 form ${started3.status}, guides=${guides}`;
}

/** RA-722c: the message is stored BEFORE the keyless 503, and the 503 names its seq. */
async function legC(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  if (responseId === "") return "R1 response not found in D1 after RA-722b";
  const r = await call(CHAT_PATH, { method: "POST", cookie: R1.sessionId, body: { text: T1 } });
  const seq = Number(detailsOf(r).seq);
  const rows = runSqlite(`SELECT seq, role, content FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)}`);
  const row = rows[0] ?? {};
  const exact = rows.length === 1 && Number(row.seq) === 1 && String(row.role) === "respondent" &&
    String(row.content) === T1;
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable" &&
    String(detailsOf(r).fallback) === "form" && seq === 1 && exact;
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)} fallback=${String(detailsOf(r).fallback)} seq=${seq}, ` +
      `rows=${rows.length}, exact=${exact}, maxSeq=${valueOf(
        `SELECT COALESCE(MAX(seq), 0) FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`,
      )}`;
}

/** RA-722d: a `messages` key is the PRD §7.8 security contract — 400 and nothing stored. */
async function legD(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  const withMessages = await call(CHAT_PATH, {
    method: "POST", cookie: R1.sessionId,
    body: { text: "x", messages: [{ role: "user", content: "y" }] },
  });
  const onlyMessages = await call(CHAT_PATH, {
    method: "POST", cookie: R1.sessionId, body: { messages: [] },
  });
  const rows = messagesOf(responseId);
  const ok = withMessages.status === HTTP_BAD_REQUEST &&
    codeOf(withMessages) === "messages_not_accepted" &&
    onlyMessages.status === HTTP_BAD_REQUEST &&
    codeOf(onlyMessages) === "messages_not_accepted" && rows === 1;
  return ok ? null
    : `POST ${withMessages.status}/${codeOf(withMessages)}, ` +
      `${onlyMessages.status}/${codeOf(onlyMessages)}, rows=${rows}`;
}

/** RA-722e: 4,001 characters is refused by length, with the cap named, and stores nothing. */
async function legE(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  const r = await call(CHAT_PATH, {
    method: "POST", cookie: R1.sessionId, body: { text: "x".repeat(4_001) },
  });
  const rows = messagesOf(responseId);
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "message_too_long" &&
    Number(detailsOf(r).maxChars) === 4_000 && rows === 1;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)} maxChars=${String(detailsOf(r).maxChars)}, rows=${rows}`;
}

/** RA-722f: an enabled cohort still needs the respondent's own `ai` consent. */
async function legF(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R2);
  if (responseId === "") return "R2 response not found in D1 after RA-722b";
  const r = await call(CHAT_PATH, { method: "POST", cookie: R2.sessionId, body: { text: "ra722 hi" } });
  const rows = messagesOf(responseId);
  const ok = r.status === HTTP_FORBIDDEN && codeOf(r) === "ai_not_consented" && rows === 0;
  return ok ? null : `POST ${r.status}/${codeOf(r)}, rows=${rows}`;
}

/** RA-722g: consent `ai` on a cohort with `ai_enabled` 0 is `ai_not_enabled` — cohort first. */
async function legG(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R3);
  if (responseId === "") return "R3 response not found in D1 after RA-722b";
  const respondent = respondentOf(INVITATION_R3);
  runSqlite(`UPDATE interview_consents SET modes_json = '["form","ai"]'
     WHERE respondent_id = ${sqlLit(respondent)} AND superseded_at IS NULL`);
  const r = await call(CHAT_PATH, { method: "POST", cookie: R3.sessionId, body: { text: "ra722 hi" } });
  const rows = messagesOf(responseId);
  const ok = r.status === HTTP_FORBIDDEN && codeOf(r) === "ai_not_enabled" && rows === 0;
  return ok ? null : `POST ${r.status}/${codeOf(r)}, rows=${rows}`;
}

/** RA-722h: the chain's three refusals, none of which may store a message. */
async function legH(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  const signedOut = await call(CHAT_PATH, { method: "POST", body: { text: "ra722 hi" } });
  const withKey = await call(CHAT_PATH, {
    method: "POST", cookie: R1.sessionId, apiKey: API_KEY_RAW, body: { text: "ra722 hi" },
  });
  const offSite = await hostCall(CHAT_PATH, R1.sessionId, KERERU_HOST, { text: "ra722 hi" });
  const rows = messagesOf(responseId);
  const ok = signedOut.status === HTTP_UNAUTHORIZED &&
    withKey.status === HTTP_UNAUTHORIZED && codeOf(withKey) === "session_required" &&
    offSite.status === HTTP_NOT_FOUND && rows === 1;
  return ok ? null
    : `signed out ${signedOut.status}, key ${withKey.status}/${codeOf(withKey)}, ` +
      `Host ${offSite.status}, rows=${rows}`;
}

/** One `node:sqlite` handle over the live local-D1 file, closed by the caller. */
async function withSqlite<T>(run: (database: ReturnType<typeof createSqliteD1>["db"]) => Promise<T>): Promise<T> {
  const handle = openSqlite(resolveLocalD1File());
  try {
    const { db } = createSqliteD1(handle);
    return await run(db);
  } finally {
    handle.close();
  }
}

/**
 * RA-722i: `writeTurn` writes the A4.03 ai answer from respondent seq 1 (source `ai`), labels seq 1
 * and stores no model summary. The interviewer row at seq 2 is present and is not cited.
 */
async function legI(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  if (responseId === "") return "R1 response not found in D1 after RA-722b";
  const set = bankSet("A4", "A4@2");
  if (!set) return "the bank has no A4@2 set";
  const question = set.questions.find((entry) => entry.id === "A4.03");
  if (!question) return "the bank has no A4.03 question";
  runSqlite(`INSERT INTO interview_messages (id, response_id, seq, role, content)
    VALUES ('imsg_722r1b', ${sqlLit(responseId)}, 2, 'interviewer', ${sqlLit(T2)}),
           ('imsg_722r1c', ${sqlLit(responseId)}, 3, 'respondent', ${sqlLit(T3)})`);
  const writes: TurnWrite[] = [
    { type: "respondent_label", seq: 1, label: "answer" },
    { type: "ai_answer", questionId: "A4.03", questionRev: question.rev, text: T1, messageSeq: 1 },
  ];
  const outcome = await withSqlite((db) => writeTurn(db, { responseId, afterSeq: 3, writes }));
  const me = await call(INTERVIEW_ME_PATH, { cookie: R1.sessionId });
  const answer = listOf(resultOf(me).answers).find((entry) => entry.questionId === "A4.03");
  const stored = runSqlite(`SELECT source, source_message_seqs_json, ai_summary, ai_summary_model
     FROM interview_answers
     WHERE response_id = ${sqlLit(responseId)} AND question_id = 'A4.03'`)[0] ?? {};
  const seq1Kind = valueOf(`SELECT kind FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND seq = 1 AND role = 'respondent'`);
  const seq2Interviewer = countOf(`SELECT COUNT(*) AS n FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND seq = 2 AND role = 'interviewer'`);
  const ok = outcome.kind === "written" && me.status === HTTP_OK && answer !== undefined &&
    String(answer.disposition) === "answered" && String(answer.answerText) === T1 &&
    !me.text.includes(T2) && !me.text.includes(T3) && String(stored.source) === "ai" &&
    String(stored.source_message_seqs_json) === "[1]" &&
    stored.ai_summary === null && stored.ai_summary_model === null &&
    seq1Kind === "answer" && seq2Interviewer === 1;
  return ok ? null
    : `written=${outcome.kind}, GET ${me.status}, answer=${answer === undefined ? "missing" : "present"}, ` +
      `textExact=${String(answer?.answerText) === T1}, ` +
      `source=${String(stored.source)}, seqs=${String(stored.source_message_seqs_json)}, ` +
      `summaryNull=${stored.ai_summary === null}, summaryModelNull=${stored.ai_summary_model === null}, ` +
      `seq1Kind=${seq1Kind}, seq2Interviewer=${seq2Interviewer}, ` +
      `interviewerTextLeaked=${me.text.includes(T2) || me.text.includes(T3)}`;
}

/** The A4@2 bank's core question ids in order; the first two drive the R2 legs. */
function coreQuestionIds(): { first: { id: string; text: string }; second: { id: string; text: string } } | null {
  const set = bankSet("A4", "A4@2");
  if (!set) return null;
  const core = set.questions.filter((question) => question.core);
  const first = core[0];
  const second = core[1];
  if (first === undefined || second === undefined) return null;
  return { first, second };
}

/**
 * RA-722o: R2's consent names `ai`, so an open asks question 1 with its bank text, writes one
 * `ask` row and no respondent row. R2 is untouched by legs i-m (they all use R1).
 */
async function legO(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R2);
  if (responseId === "") return "R2 response not found in D1 after RA-722b";
  const core = coreQuestionIds();
  if (core === null) return "the A4@2 bank has fewer than two core questions";
  const respondent = respondentOf(INVITATION_R2);
  runSqlite(`UPDATE interview_consents SET modes_json = '["form","ai"]'
     WHERE respondent_id = ${sqlLit(respondent)} AND superseded_at IS NULL`);
  const r = await call(CHAT_PATH, { method: "POST", cookie: R2.sessionId, body: {} });
  const reply = resultOf(r);
  const interviewerRows = countOf(`SELECT COUNT(*) AS n FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND role = 'interviewer'`);
  const askRows = countOf(`SELECT COUNT(*) AS n FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND role = 'interviewer'
       AND kind = 'ask' AND question_id = ${sqlLit(core.first.id)}`);
  const respondentRows = countOf(`SELECT COUNT(*) AS n FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND role = 'respondent'`);
  const ok = r.status === HTTP_OK && String(reply.kind) === "ask" &&
    String(reply.questionId) === core.first.id &&
    String(reply.reply).includes(core.first.text) &&
    interviewerRows === 1 && askRows === 1 && respondentRows === 0;
  return ok ? null
    : `POST ${r.status} kind=${String(reply.kind)} question=${String(reply.questionId)}, ` +
      `banks=${String(reply.reply).includes(core.first.text)}, interviewer=${interviewerRows}, ` +
      `asks=${askRows}, respondent=${respondentRows}`;
}

/** RA-722p: a declined tap writes the form answer and asks question 2; a second open writes nothing. */
async function legP(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R2);
  if (responseId === "") return "R2 response not found in D1 after RA-722b";
  const core = coreQuestionIds();
  if (core === null) return "the A4@2 bank has fewer than two core questions";
  const before = messagesOf(responseId);
  const r = await call(CHAT_PATH, {
    method: "POST", cookie: R2.sessionId, body: { choice: "declined" },
  });
  const reply = resultOf(r);
  const answerRows = countOf(`SELECT COUNT(*) AS n FROM interview_answers
     WHERE response_id = ${sqlLit(responseId)} AND question_id = ${sqlLit(core.first.id)}
       AND source = 'form' AND disposition = 'declined'`);
  const after = messagesOf(responseId);
  const again = await call(CHAT_PATH, { method: "POST", cookie: R2.sessionId, body: {} });
  const againReply = resultOf(again);
  const afterAgain = messagesOf(responseId);
  const ok = r.status === HTTP_OK && String(reply.kind) === "ask" &&
    String(reply.questionId) === core.second.id &&
    String(reply.reply).includes(core.second.text) && answerRows === 1 &&
    after === before + 1 && again.status === HTTP_OK &&
    String(againReply.reply) === String(reply.reply) &&
    String(againReply.questionId) === String(reply.questionId) && afterAgain === after;
  return ok ? null
    : `tap ${r.status} kind=${String(reply.kind)} question=${String(reply.questionId)}, ` +
      `banks=${String(reply.reply).includes(core.second.text)}, formAnswers=${answerRows}, ` +
      `messages ${before}->${after}->${afterAgain}, again ${again.status} ` +
      `${String(againReply.questionId)}`;
}

/** RA-722q: without a key the typed message is stored and marked unread; a mixed body writes nothing. */
async function legQ(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R2);
  if (responseId === "") return "R2 response not found in D1 after RA-722b";
  const core = coreQuestionIds();
  if (core === null) return "the A4@2 bank has fewer than two core questions";
  const typed = "ra722 sprint2 typed";
  const r = await call(CHAT_PATH, { method: "POST", cookie: R2.sessionId, body: { text: typed } });
  const seq = Number(detailsOf(r).seq);
  const maxSeq = Number(valueOf(
    `SELECT COALESCE(MAX(seq), 0) FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`,
  ));
  const row = runSqlite(`SELECT kind, question_id FROM interview_messages
     WHERE response_id = ${sqlLit(responseId)} AND seq = ${seq} AND role = 'respondent'`)[0] ?? {};
  const beforeMixed = messagesOf(responseId);
  const mixed = await call(CHAT_PATH, {
    method: "POST", cookie: R2.sessionId, body: { text: "x", choice: "declined" },
  });
  const afterMixed = messagesOf(responseId);
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable" &&
    String(detailsOf(r).fallback) === "form" && seq === maxSeq &&
    String(row.kind) === "unread" && String(row.question_id) === core.second.id &&
    mixed.status === HTTP_BAD_REQUEST && codeOf(mixed) === "invalid_body" &&
    afterMixed === beforeMixed;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)} fallback=${String(detailsOf(r).fallback)} seq=${seq}/${maxSeq}, ` +
      `kind=${String(row.kind)} question=${String(row.question_id)}, ` +
      `mixed ${mixed.status}/${codeOf(mixed)}, messages ${beforeMixed}->${afterMixed}`;
}

/** RA-722k: A4.03 is answered, so completion names the eleven remaining core ids. */
async function legK(): Promise<string | null> {
  const r = await call(INTERVIEW_COMPLETE_PATH, { method: "POST", cookie: R1.sessionId });
  const raw = detailsOf(r).remaining;
  const ids = Array.isArray(raw) ? raw.map((entry) => String(entry)) : [];
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "questions_remaining" &&
    ids.length === 11 && ids.includes("A4.04") && !ids.includes("A4.03");
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, remaining=${ids.length}, ` +
      `hasA4.04=${ids.includes("A4.04")}, hasA4.03=${ids.includes("A4.03")}`;
}

/** RA-722l: 60 respondent turns is the hard D1 bound; the request is refused before any append. */
async function legL(): Promise<string | null> {
  const responseId = responseOf(INVITATION_R1);
  if (responseId === "") return "R1 response not found in D1 after RA-722b";
  const extra = Array.from({ length: 58 }, (_, index) => {
    const seq = 4 + index;
    return `('imsg_722r1e${index}', ${sqlLit(responseId)}, ${seq}, 'respondent', ${sqlLit(`ra722 synthetic turn ${seq}`)})`;
  }).join(",\n           ");
  runSqlite(`INSERT INTO interview_messages (id, response_id, seq, role, content) VALUES
           ${extra}`);
  const before = {
    rows: messagesOf(responseId),
    maxSeq: valueOf(`SELECT COALESCE(MAX(seq), 0) FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`),
    respondent: countOf(`SELECT COUNT(*) AS n FROM interview_messages
       WHERE response_id = ${sqlLit(responseId)} AND role = 'respondent'`),
  };
  const r = await call(CHAT_PATH, {
    method: "POST", cookie: R1.sessionId, body: { text: "ra722 one more" },
  });
  const after = {
    rows: messagesOf(responseId),
    maxSeq: valueOf(`SELECT COALESCE(MAX(seq), 0) FROM interview_messages WHERE response_id = ${sqlLit(responseId)}`),
  };
  const ok = r.status === HTTP_TOO_MANY && codeOf(r) === "turn_budget_spent" &&
    before.respondent === 60 && before.rows === 61 && after.rows === before.rows &&
    after.maxSeq === before.maxSeq;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, respondentTurns=${before.respondent}, ` +
      `rows ${before.rows}->${after.rows}, maxSeq ${before.maxSeq}->${after.maxSeq}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-722 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "722-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-722 seeded ${R1.email} / ${R2.email} / ${R3.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("722a", legA);
      await probe.leg("722b", legB);
      await probe.leg("722c", legC);
      await probe.leg("722d", legD);
      await probe.leg("722e", legE);
      await probe.leg("722f", legF);
      await probe.leg("722g", legG);
      await probe.leg("722h", legH);
      await probe.leg("722i", legI);
      await probe.leg("722k", legK);
      await probe.leg("722l", legL);
      await probe.leg("722o", legO);
      await probe.leg("722p", legP);
      await probe.leg("722q", legQ);
    }
  } catch (error) {
    probe.fail("722-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-ai-turn.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-722 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
