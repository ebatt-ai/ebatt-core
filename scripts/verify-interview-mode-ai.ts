/**
 * EBATT-844 (#2716) §8.A Runtime Acceptance — the first accepted interview-chat turn marks its
 * response `mode = 'ai'` on a real Workers preview. Browser-free and MODEL-FREE: the CI preview
 * binds no Anthropic key, so the chat answers `503 ai_unavailable` after the message is stored and
 * the new mark has already run. Nothing here calls a model; the preflight refuses a keyed preview.
 *
 * Run against the preview on :8788:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-interview-mode-ai.ts
 *
 * Seeds one user with a session, one AI-enabled cohort, its gate confirmation and one `sent`
 * invitation directly in local D1 (the pattern of `verify-interview-ai-turn.ts`); `POST /me` creates
 * the respondent, the live consent and the A4 response as `form`. `PROBE_SEED_ONLY=1` seeds, cleans
 * and prints `EBATT-844 seed ok`, so the builder can check the fixture without a preview. Every row
 * it inserts is deleted in `finally`; nothing it does not own is deleted.
 *
 * Legs (each prints `PASS  RA-844x` / `FAIL  RA-844x`; exit 1 on any FAIL):
 *   RA-844a  `GET /me` offers `ai` and `POST /me` answers 201; the response row is `mode = 'form'`.
 *   RA-844b  one keyless chat POST answers 503 `ai_unavailable` and the row is now `mode = 'ai'`.
 *   RA-844c  a second POST with `updated_at` sentinel set writes nothing (`ai` + sentinel stand).
 *   RA-844d  an `operator_entry` row is never overwritten by a further POST.
 *
 * Does NOT prove: a model-driven turn (no key on the preview, by design; EBATT-722's
 * MockLanguageModelV3 tests cover it) or the operator console's rendered label (its exhaustive
 * `ANSWER_SOURCE_LABELS` map is unit-pinned and unchanged).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import { INTERVIEW_ME_PATH } from "../src/lib/interviews/interview-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const CHAT_PATH = "/api/v1/interviews/me/chat";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_UNAVAILABLE = 503;

const COHORT_ID = "icoh_844ra";
const CONFIRMATION_ID = "igc_844ra";
const INVITATION_ID = "iinv_844ra";
const USER_ID = "844e0000-0000-4000-8000-000000000001";
const SESSION_ID = "844e0000-0000-4000-8000-000000000001e2e844r1";
const EMAIL = "ra844-r1@e2e.invalid";
const FIXTURE_EMAILS = "ra844-%@e2e.invalid";
const USER_IDS = [USER_ID];
const SESSION_IDS = [SESSION_ID];

/** Fixed message; RA-844b/c/d pin the stored row, never the text. */
const T1 = " I've fitted hybrid systems for 12 years.";
const SENTINEL = "2000-01-01 00:00:00";
const START = {
  consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
  modes: ["form", "ai"],
  sectors: ["solar_hybrid"],
};

const probe = createProbe("EBATT-844");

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
  headers.set("user-agent", "ebatt-ra-844-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie !== undefined) headers.set("cookie", `${COOKIE}=${options.cookie}`);
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-844 ${method} ${path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);
const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);

/** The first column of the first row as a string, or "". */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}

/** The respondent a route created for the invitation (none is seeded). */
const respondentOf = (): string =>
  valueOf(`SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)}`);

/** The invitation's single response id, or "". */
const responseOf = (): string => {
  const respondent = respondentOf();
  if (respondent === "") return "";
  return valueOf(`SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(respondent)}`);
};

/** The row's mode and `updated_at` — the two columns RA-844b/c/d assert. */
function stateOf(responseId: string): { mode: string; updatedAt: string } {
  const row = runSqlite(
    `SELECT mode, updated_at FROM interview_responses WHERE id = ${sqlLit(responseId)}`,
  )[0] ?? {};
  return { mode: String(row.mode ?? ""), updatedAt: String(row.updated_at ?? "") };
}

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  const respondents = `SELECT id FROM interview_respondents
    WHERE invitation_id = ${sqlLit(INVITATION_ID)}`;
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondents})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_responses WHERE respondent_id IN (${respondents});
DELETE FROM interview_consents WHERE respondent_id IN (${respondents});
DELETE FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM user_sessions
 WHERE id IN (${SESSION_IDS.map((id) => sqlLit(id)).join(", ")})
    OR user_id IN (${USER_IDS.map((id) => sqlLit(id)).join(", ")});
DELETE FROM users
 WHERE id IN (${USER_IDS.map((id) => sqlLit(id)).join(", ")}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: user → session → cohort → gate confirmation → invitation. */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 1, 'e2e.invalid', 'business', 'RA', '844r1',
        'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-844 RA cohort', 1, 'open', ${sqlLit(USER_ID)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(USER_ID)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(EMAIL)}, 'RA 844 Respondent',
        'RA 844 Synthetic Firm', 'installer', 'sent', ${sqlLit(CONFIRMATION_ID)},
        datetime('now'), ${sqlLit(USER_ID)});`);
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
      name: "respondents",
      sql: `SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)}`,
    },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}`,
    },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${USER_IDS.map((id) => sqlLit(id)).join(", ")})
           OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const KEY_PRESENT = "an Anthropic key is configured for this preview; this probe must not call a model";

/** The probe must never reach a model, so a key in any preview env file aborts it by name. */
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
    ('users', 'user_sessions', 'interview_cohorts', 'interview_gate_confirmations',
     'interview_invitations', 'interview_respondents', 'interview_consents', 'interview_responses',
     'interview_answers', 'interview_messages')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(CHAT_PATH, { method: "POST", body: { text: "ra844 preflight" } });
  if (anonymous.status === 404) {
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

/** True when `GET /me`'s `modesOnOffer` is an array that includes `ai` (RA-844a's precondition). */
function offersAi(value: unknown): boolean {
  return Array.isArray(value) && value.includes("ai");
}

/** RA-844a: the offer includes `ai`, `POST /me` answers 201 and the new row starts as `form`. */
async function legA(): Promise<string | null> {
  const before = await call(INTERVIEW_ME_PATH, { cookie: SESSION_ID });
  const offered = offersAi(resultOf(before).modesOnOffer);
  if (!offered) {
    return `GET /me ${before.status} modesOnOffer=${JSON.stringify(resultOf(before).modesOnOffer)} ` +
      "does not include ai — INTERVIEW_AI_MODE_RELEASED must offer ai for an ai_enabled cohort";
  }
  const started = await call(INTERVIEW_ME_PATH, {
    method: "POST", cookie: SESSION_ID, body: START,
  });
  if (started.status !== HTTP_CREATED) {
    return `POST /me ${started.status}/${codeOf(started)}`;
  }
  const responseId = responseOf();
  if (responseId === "") return "response row not found in D1 after a 201 start";
  const state = stateOf(responseId);
  return before.status === HTTP_OK && state.mode === "form" ? null
    : `GET ${before.status}, POST ${started.status}, mode=${state.mode}`;
}

/** RA-844b: one accepted chat turn stores the message, answers 503, and marks the row `ai`. */
async function legB(): Promise<string | null> {
  const responseId = responseOf();
  if (responseId === "") return "response row not found in D1 after RA-844a";
  const r = await call(CHAT_PATH, { method: "POST", cookie: SESSION_ID, body: { text: T1 } });
  const state = stateOf(responseId);
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable" &&
    String(detailsOf(r).fallback) === "form" && state.mode === "ai";
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)} fallback=${String(detailsOf(r).fallback)} ` +
      `mode=${state.mode}`;
}

/** RA-844c: the guard makes a second turn a no-op, `updated_at` included. */
async function legC(): Promise<string | null> {
  const responseId = responseOf();
  if (responseId === "") return "response row not found in D1 after RA-844a";
  runSqlite(
    `UPDATE interview_responses SET updated_at = ${sqlLit(SENTINEL)} WHERE id = ${sqlLit(responseId)}`,
  );
  const r = await call(CHAT_PATH, { method: "POST", cookie: SESSION_ID, body: { text: T1 } });
  const state = stateOf(responseId);
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable" &&
    state.mode === "ai" && state.updatedAt === SENTINEL;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, mode=${state.mode}, updated_at=${state.updatedAt}`;
}

/** RA-844d: an `operator_entry` row is never overwritten by a chat turn. */
async function legD(): Promise<string | null> {
  const responseId = responseOf();
  if (responseId === "") return "response row not found in D1 after RA-844a";
  runSqlite(
    `UPDATE interview_responses SET mode = 'operator_entry', updated_at = ${sqlLit(SENTINEL)}
      WHERE id = ${sqlLit(responseId)}`,
  );
  const r = await call(CHAT_PATH, { method: "POST", cookie: SESSION_ID, body: { text: T1 } });
  const state = stateOf(responseId);
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable" &&
    state.mode === "operator_entry" && state.updatedAt === SENTINEL;
  return ok ? null
    : `POST ${r.status}/${codeOf(r)}, mode=${state.mode}, updated_at=${state.updatedAt}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-844 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "844-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-844 seeded ${EMAIL}; BASE_URL=${BASE_URL}`);
      await probe.leg("844a", legA);
      await probe.leg("844b", legB);
      await probe.leg("844c", legC);
      await probe.leg("844d", legD);
    }
  } catch (error) {
    probe.fail("844-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-mode-ai.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-844 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
