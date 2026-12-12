/**
 * EBATT-BUGFIX-2781 §8.A Runtime Acceptance — the interview completion reward is retried on a
 * later completed visit (SPEC §8.A). Browser-free, model-free and email-free.
 *
 * Run against `npm run preview -- --port 8788` (BASE_URL defaults to http://localhost:8788) whose
 * local D1 is migrated:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- bugfix-2781-reward-retry
 *
 * Seeds one user, its session, one open cohort, one `sent` invitation, its `active` respondent,
 * one current consent and one `complete` response directly in local D1, and NO `credits` row: the
 * absent row is the state after a failed grant. It then GETs /api/v1/interviews/me twice and reads
 * `credits` back, deleting every row it seeded in `finally`. The builder can check the seed alone
 * (no preview needed) with `PROBE_SEED_ONLY=1`; it prints `EBATT-BUGFIX-2781 seed ok` and exits 0.
 *
 * Legs (each prints `PASS  RA-2781x` / `FAIL  RA-2781x`; exit 1 on any FAIL, on zero legs, or on a
 * leftover fixture it will not delete):
 *   RA-2781a  a completed respondent with no reward row → 200, stage complete,
 *             completionRewardCredits 3, and exactly one correct `interview-reward:` credits row.
 *   RA-2781b  a second GET → 200 with 3 and the credits count still 1 (no second grant).
 *
 * Does NOT prove: the client render of the credits line or remote D1 state.
 */
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const ME_PATH = "/api/v1/interviews/me";
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const DETAIL_MAX_CHARS = 400;

const USER_ID = "2781e0000-0000-4000-8000-000000000001";
const SESSION_ID = "2781e0000-0000-4000-8000-000000000001e2e2781";
const EMAIL = "ra2781@e2e.invalid";
const COHORT_ID = "icoh_2781ra";
const INVITATION_ID = "iinv_2781ra";
const RESPONDENT_ID = "irsp_2781ra";
const CONSENT_ID = "icons_2781ra";
const RESPONSE_ID = "ires_2781ra";
const REWARD_REFERENCE = `interview-reward:${RESPONDENT_ID}`;

const probe = createProbe("EBATT-BUGFIX-2781");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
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
async function call(path: string): Promise<ApiCall> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "GET",
    headers: {
      "user-agent": "ebatt-ra-2781-probe",
      "x-forwarded-for": "127.0.0.1",
      cookie: `${COOKIE}=${SESSION_ID}`,
    },
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-BUGFIX-2781 GET ${path}` });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

const obj = (value: unknown): Json =>
  typeof value === "object" && value !== null ? (value as Json) : {};

const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};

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

const rewardCount = (): number =>
  countOf(`SELECT COUNT(*) AS n FROM credits WHERE stripe_session_id = ${sqlLit(REWARD_REFERENCE)}`);

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM credits WHERE stripe_session_id = ${sqlLit(REWARD_REFERENCE)};
DELETE FROM interview_answers WHERE response_id = ${sqlLit(RESPONSE_ID)};
DELETE FROM interview_responses WHERE id = ${sqlLit(RESPONSE_ID)};
DELETE FROM interview_consents WHERE id = ${sqlLit(CONSENT_ID)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} OR user_id = ${sqlLit(USER_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)} OR email = ${sqlLit(EMAIL)};`);
}

/** The fixture rows in FK order. No credits row: the reward is what the GET under test must add. */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 1, 'e2e.invalid', 'business', 'RA', '2781',
   'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt',
        '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-BUGFIX-2781 RA cohort', 0, 'open',
        ${sqlLit(USER_ID)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(EMAIL)},
        'Pat Example', 'Example Ltd', 'installer', 'sent', NULL, datetime('now'),
        ${sqlLit(USER_ID)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, sector_other, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, 'invitation',
        ${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 'Pat Example', 'Example Ltd',
        'Field engineer', 'installer', 'PT', '["solar_hybrid"]', NULL, 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, accepted_at, superseded_at)
VALUES (${sqlLit(CONSENT_ID)}, ${sqlLit(RESPONDENT_ID)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        '["form"]', 'self', datetime('now'), NULL);
INSERT INTO interview_responses
  (id, respondent_id, kind, guide_id, bank_version, mode, status, completion_basis,
   started_at, completed_at, updated_at)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(RESPONDENT_ID)}, 'interview', 'A4', 'A4@2', 'form',
        'complete', 'respondent_submitted', datetime('now'), datetime('now'), datetime('now'));`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    { name: "users", sql: `SELECT id FROM users WHERE id = ${sqlLit(USER_ID)} OR email = ${sqlLit(EMAIL)}` },
    { name: "user sessions", sql: `SELECT id FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "invitations", sql: `SELECT id FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}` },
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}` },
    { name: "consents", sql: `SELECT id FROM interview_consents WHERE id = ${sqlLit(CONSENT_ID)}` },
    { name: "responses", sql: `SELECT id FROM interview_responses WHERE id = ${sqlLit(RESPONSE_ID)}` },
    { name: "credits", sql: `SELECT id FROM credits WHERE stripe_session_id = ${sqlLit(REWARD_REFERENCE)}` },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'interview_cohorts', 'interview_invitations',
     'interview_respondents', 'interview_consents', 'interview_responses', 'credits')`);
  if (tables.length !== 8) {
    throw new Error(
      `local D1 is missing a fixture table (found ${tables.length}/8) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await probeFetch(`${BASE_URL}${ME_PATH}`, {
    method: "GET",
    headers: { "user-agent": "ebatt-ra-2781-probe", "x-forwarded-for": "127.0.0.1" },
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-BUGFIX-2781 anonymous GET /me" });
  if (anonymous.status === 404) {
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

/** RA-2781a: an absent reward row is granted on the completed GET, exactly once. */
async function legA(): Promise<string | null> {
  const before = rewardCount();
  const r = await call(ME_PATH);
  const credits = resultOf(r).completionRewardCredits;
  const after = rewardCount();
  const row = runSqlite(`SELECT user_id, credit_type, credits_granted, credits_remaining,
       stripe_price_id
  FROM credits WHERE stripe_session_id = ${sqlLit(REWARD_REFERENCE)}`)[0];
  const ok = before === 0 && r.status === HTTP_OK && resultOf(r).stage === "complete" &&
    credits === 3 && after === 1 && row !== undefined &&
    row.user_id === USER_ID && row.credit_type === "promotional" &&
    Number(row.credits_granted) === 3 && Number(row.credits_remaining) === 3 &&
    row.stripe_price_id === "interview_reward";
  return ok ? null
    : `before=${before} GET ${r.status} stage=${String(resultOf(r).stage)} credits=${String(credits)} ` +
      `after=${after} row=${clip(row)}; ${clip(r.text)}`;
}

/** RA-2781b: a second GET reports the same reward and adds no second row. */
async function legB(): Promise<string | null> {
  const r = await call(ME_PATH);
  const credits = resultOf(r).completionRewardCredits;
  const count = rewardCount();
  return r.status === HTTP_OK && resultOf(r).stage === "complete" && credits === 3 && count === 1
    ? null
    : `GET ${r.status} stage=${String(resultOf(r).stage)} credits=${String(credits)} count=${count}; ${clip(r.text)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-BUGFIX-2781 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "2781-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-BUGFIX-2781 seeded ${EMAIL}; BASE_URL=${BASE_URL}`);
      await probe.leg("2781a", legA);
      await probe.leg("2781b", legB);
    }
  } catch (error) {
    probe.fail("2781-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-bugfix-2781-reward-retry.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-2781 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
