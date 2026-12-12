/**
 * EBATT-853 Sprint 2 §8.A Runtime Acceptance — the interview message flow columns on a real Workers
 * preview (SPEC §8.A). Browser-free and MODEL-FREE: the CI preview binds no Anthropic key, so the
 * chat leg asserts the 503 AFTER the message is stored. Nothing here calls a model, and the preflight
 * refuses to run if a key is configured for the preview.
 *
 * Run against the routes-stripped preview with local D1 migrated through 0113:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-interview-message-flow.ts
 *
 * The builder can check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`, which prints
 * `EBATT-853 seed ok`. Seeds one user and session, one AI-enabled cohort, its gate confirmation, one
 * `sent` invitation, the respondent, a current `consent@2` row with modes `["form","ai"]`, one A4@2
 * `in_progress` response and one message row inserted with only the pre-0113 columns. Every row it
 * inserts is deleted in `finally`, children first, by fixture identity only.
 *
 * Legs (each prints `PASS  RA-853x` / `FAIL  RA-853x`; exit 1 on any FAIL):
 *   RA-853a  the old-shaped row reads questionId/kind null through the real listMessages, and the
 *            derivation's cursor is the first unanswered core question with no non-advancing reply.
 *   RA-853b  the keyless chat answers 503 `ai_unavailable` / `fallback: "form"` and stores the
 *            respondent's message byte-exact at the next seq with the cursor's question id and the
 *            reader's `unread` label (EBATT-859 cut the route over); the pre-0113 row keeps NULL
 *            flow columns.
 *
 * Does NOT prove: a model-driven turn (no key on the preview, by design) and production D1 state
 * (the owner applies 0113 remotely at the deploy gate).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { openSqlite, resolveLocalD1File, runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { createSqliteD1 } from "../src/__tests__/interviews/helpers/sqlite-d1";
import { deriveFlowState } from "../src/lib/interviews/ai/flow-state";
import { listMessages } from "../src/lib/interviews/ai/transcript-store";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import { bankSet } from "../src/lib/interviews/content/question-bank";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const CHAT_PATH = "/api/v1/interviews/me/chat";

const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAVAILABLE = 503;

const USER_ID = "853e0000-0000-4000-8000-000000000001";
const USER_EMAIL = "ra853-flow@e2e.invalid";
const SESSION_ID = "853e0000-0000-4000-8000-000000000001e2e853fl";
const COHORT_ID = "icoh_853flow";
const CONFIRMATION_ID = "igc_853flow";
const INVITATION_ID = "iinv_853flow";
const RESPONDENT_ID = "irsp_853flow";
const CONSENT_ID = "icons_853flow";
const RESPONSE_ID = "ires_853flow";
const OLD_MESSAGE_ID = "imsg_853flow_old";
const FIXTURE_EMAILS = "ra853-%@e2e.invalid";
/** RA-853b pins the stored row, so it is fixed text with a leading space and an apostrophe. */
const NEW_TEXT = " I've kept the same battery bank since 2019.";
/** A pre-0113 row: inserted with only the old columns, so both flow columns are NULL. */
const OLD_TEXT = "Old row written before migration 0113.";

const probe = createProbe("EBATT-853");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);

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
async function call(path: string, options: { method?: string; cookie?: string; body?: unknown } = {}): Promise<ApiCall> {
  const method = options.method ?? "GET";
  const headers = new Headers();
  headers.set("user-agent", "ebatt-ra-853-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie !== undefined) headers.set("cookie", `${COOKIE}=${options.cookie}`);
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-853 ${method} ${path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The first column of the first row as a string, or "". */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}

const countOf = (sql: string): number => Number(valueOf(sql) || "0");

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN
    (SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
       OR invitation_id = ${sqlLit(INVITATION_ID)})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_responses WHERE respondent_id IN
  (SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
     OR invitation_id = ${sqlLit(INVITATION_ID)});
DELETE FROM interview_consents WHERE respondent_id IN
  (SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
     OR invitation_id = ${sqlLit(INVITATION_ID)});
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
   OR invitation_id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}
   OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} OR user_id = ${sqlLit(USER_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: user → session → cohort/gate → invitation → respondent → … */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 1, 'e2e.invalid', 'business', 'RA',
        '853flow', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt',
        '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-853 RA flow cohort', 1, 'open',
        ${sqlLit(USER_ID)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(USER_ID)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(USER_EMAIL)},
        'RA 853 Respondent', 'RA 853 Synthetic Firm', 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(USER_ID)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)},
        'invited', ${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 'RA 853 Respondent', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method)
VALUES (${sqlLit(CONSENT_ID)}, ${sqlLit(RESPONDENT_ID)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, ${sqlLit('["form","ai"]')}, 'self');
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, status)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(RESPONDENT_ID)}, 'A4', 'A4@2', 'in_progress');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES (${sqlLit(OLD_MESSAGE_ID)}, ${sqlLit(RESPONSE_ID)}, 1, 'respondent', ${sqlLit(OLD_TEXT)});`);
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
      sql: `SELECT id FROM interview_respondents
        WHERE id = ${sqlLit(RESPONDENT_ID)} OR invitation_id = ${sqlLit(INVITATION_ID)}`,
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
      name: "responses",
      sql: `SELECT id FROM interview_responses WHERE id = ${sqlLit(RESPONSE_ID)}
         OR respondent_id = ${sqlLit(RESPONDENT_ID)}`,
    },
    {
      name: "messages",
      sql: `SELECT id FROM interview_messages WHERE id = ${sqlLit(OLD_MESSAGE_ID)}
         OR response_id = ${sqlLit(RESPONSE_ID)}`,
    },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id = ${sqlLit(USER_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
const KEY_PRESENT = "an Anthropic key is configured for this preview; this probe must not call a model";

/** SPEC §8.A: the probe must never reach a model, so a key in any preview env file aborts it by name. */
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
  const columns = runSqlite("PRAGMA table_info(interview_messages)").map((row) => String(row.name));
  const missing = ["question_id", "kind"].filter((name) => !columns.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `interview_messages is missing the flow column(s) ${missing.join(", ")} — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'interview_cohorts', 'interview_gate_confirmations',
     'interview_invitations', 'interview_respondents', 'interview_consents', 'interview_responses',
     'interview_messages')`);
  if (tables.length !== 9) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/9) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(CHAT_PATH, { method: "POST", body: { text: "ra853 preflight" } });
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous POST ${CHAT_PATH} answered 404 instead of 401 — the preview was built without ` +
        "the interview chat route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous POST ${CHAT_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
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

/** RA-853a: the real store reads the old-shaped row with both flow columns NULL, cursor A4.01. */
async function legA(): Promise<string | null> {
  const rows = await withSqlite((db) => listMessages(db, RESPONSE_ID));
  if (rows.length !== 1) return `expected 1 old-shaped row, got ${rows.length}`;
  const old = rows[0];
  const flowNulls = old.questionId === null && old.kind === null;
  const set = bankSet("A4", "A4@2");
  if (!set) return "the bank has no A4@2 set";
  const state = deriveFlowState(set, [], rows);
  const ok = flowNulls && old.content === OLD_TEXT && state.cursorQuestionId === "A4.01"
    && state.openQuestionIds.length === 12 && state.nonAdvancingReplies === 0;
  return ok ? null
    : `questionId=${String(old.questionId)} kind=${String(old.kind)} contentExact=${old.content === OLD_TEXT} ` +
      `cursor=${String(state.cursorQuestionId)} open=${state.openQuestionIds.length} ` +
      `nonAdvancing=${state.nonAdvancingReplies}`;
}

/**
 * RA-853b: the keyless chat stores the typed message at seq 2 before answering 503 `ai_unavailable`.
 * EBATT-859 cut the route over, so the new row carries the cursor's question id and the reader's
 * `unread` label; only the seeded pre-0113 row still has NULL flow columns.
 */
async function legB(): Promise<string | null> {
  const r = await call(CHAT_PATH, { method: "POST", cookie: SESSION_ID, body: { text: NEW_TEXT } });
  const seq = Number(detailsOf(r).seq);
  const rows = runSqlite(`SELECT seq, role, content, question_id, kind FROM interview_messages
     WHERE response_id = ${sqlLit(RESPONSE_ID)} ORDER BY seq`);
  const stored = (want: number): Record<string, unknown> | undefined =>
    rows.find((row) => Number(row.seq) === want);
  const oldRow = stored(1);
  const newRow = stored(2);
  const exact = newRow !== undefined && String(newRow.role) === "respondent"
    && String(newRow.content) === NEW_TEXT;
  const newFlow = newRow !== undefined && String(newRow.question_id) === "A4.01"
    && String(newRow.kind) === "unread";
  const oldFlowNulls = oldRow !== undefined && oldRow.question_id === null && oldRow.kind === null;
  const ok = r.status === HTTP_UNAVAILABLE && codeOf(r) === "ai_unavailable"
    && String(detailsOf(r).fallback) === "form" && seq === 2 && rows.length === 2
    && exact && newFlow && oldFlowNulls;
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)} fallback=${String(detailsOf(r).fallback)} seq=${seq}, ` +
      `rows=${rows.length}, exact=${exact}, newFlow=${newFlow}, oldNulls=${oldFlowNulls}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    const seededRows = countOf(`SELECT COUNT(*) AS n FROM interview_messages
       WHERE response_id = ${sqlLit(RESPONSE_ID)}`);
    cleanup();
    const remaining = countOf(`SELECT COUNT(*) AS n FROM interview_messages
       WHERE response_id = ${sqlLit(RESPONSE_ID)}`);
    if (seededRows !== 1 || remaining !== 0) {
      throw new Error(`seed check failed: seeded=${seededRows}, remaining=${remaining}`);
    }
    console.log("EBATT-853 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "853-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-853 seeded ${USER_EMAIL}; BASE_URL=${BASE_URL}`);
      await probe.leg("853a", legA);
      await probe.leg("853b", legB);
    }
  } catch (error) {
    probe.fail("853-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-message-flow.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-853 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
