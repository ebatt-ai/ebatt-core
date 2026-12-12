/**
 * EBATT-889 §8.A Runtime Acceptance — the account-deletion preview API.
 * Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ad-preview
 *   npx tsx scripts/verify-ad-preview.ts --seed-only   # seed/preflight/cleanup, no preview
 *
 * The probe seeds only `adprobe889` rows through scripts/lib/local-d1-sqlite.ts and
 * deletes them in a finally. It refuses a non-local BASE_URL before any SQL. The
 * preview is read-only apart from one `account_deletions` row: RA-889f compares every
 * other table's row count before and after the HTTP legs.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";

const OP = "adprobe889-op";
const OP_EMAIL = "adprobe889-op@example.test";
const OP_SESSION = "adprobe889-opsess";
const TARGET = "adprobe889-target";
const TARGET_EMAIL = "adprobe889-target@example.test";
const TARGET_SESSION = "adprobe889-targetsess";
const STAFF = "adprobe889-staff";
const STAFF_EMAIL = "adprobe889-staff@example.test";
const USER = "adprobe889-user";
const USER_EMAIL = "adprobe889-user@example.test";
const USER_SESSION = "adprobe889-usersess";
const ADMIN = "adprobe889-admin";
const ADMIN_EMAIL = "adprobe889-admin@example.test";
const ADMIN_SESSION = "adprobe889-adminsess";

const ORG_TARGET = `org_u_${TARGET}`;
const WORKFLOW = "wf_adprobe889";
const PROJECT_WORKFLOW = "pw_adprobe889";
const PROJECT = "proj_adprobe889";
const PROJECT_CONTEXT = "pc_adprobe889";
const COHORT = "coh_adprobe889";
const RESPONDENT = "resp_adprobe889";
const RESPONSE = "ir_adprobe889";

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const LOG_PATH = "/api/v1/admin/account-deletions";
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";

/** Every delete table RA-889b seeds one target-owned row in (spec §8.A; plan §16.5). */
const SEEDED_DELETE_TABLES = [
  "ai_message_feedback", "ai_messages", "ai_thread_checkpoints", "ai_threads",
  "api_keys", "api_usage_logs", "approvals", "interview_answers", "interview_artefacts",
  "interview_consents", "interview_messages", "interview_responses", "interview_reviews",
  "interview_verdicts", "memberships", "org_invitations", "package_jobs", "phase_history",
  "project_workflows", "projects", "user_datasheet_extractions", "user_sessions",
  "workflows", "design_results",
] as const;

/** The six refusal codes (src/lib/account-deletion/types.ts); checked without importing it. */
const REFUSAL_CODES = new Set([
  "staff", "already_deleted", "last_owner",
  "personal_org_in_trade", "open_paid_order", "unspent_credits",
]);

interface CountRow { table: string; outcome: string; rows: number; detail?: string }
interface Refusal { code: string; overridable: boolean; detail: string }
interface DeletionLogRow { id: string; status: string; operatorUserId: string }
interface PreviewResult {
  deletionId: string;
  token: string | null;
  expiresAt: string | null;
  refusals: Refusal[];
  counts: { delete: number; scrub: number; keep: number };
  tables: CountRow[];
  r2: PreviewR2 | null;
  checklist: unknown[];
}
interface PreviewR2 {
  files: number;
  bytes: number;
  sharedKept: number;
  refused: number;
  complete: boolean;
  buckets: Array<{ bucket: string; files: number; bytes: number; complete: boolean }>;
}

/** null is the pre-EBATT-908 shape; a present summary must be well formed. */
function r2Problem(r2: PreviewR2 | null): string | null {
  if (r2 === null) return null;
  if (!Number.isInteger(r2.files) || r2.files < 0) return `r2.files=${String(r2.files)}`;
  if (!Number.isInteger(r2.bytes) || r2.bytes < 0) return `r2.bytes=${String(r2.bytes)}`;
  if (!Number.isInteger(r2.sharedKept) || !Number.isInteger(r2.refused)) {
    return "r2 counts are not integers";
  }
  if (typeof r2.complete !== "boolean") return `r2.complete=${String(r2.complete)}`;
  if (!Array.isArray(r2.buckets)) return "r2.buckets is not an array";
  return null;
}
interface LogResult { deletions: DeletionLogRow[] }
interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string } | string;
}
interface Resp {
  status: number;
  text: string;
  json: Envelope<unknown> | null;
}

const probe = createProbe("EBATT-889");
let previewId = "";
let snapshotBefore = new Map<string, number>();

function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-889 ${init.method ?? "GET"} ${path}`,
  });
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function cookie(session: string): string {
  return `${SESSION_COOKIE}=${session}`;
}

function postPreview(session: string, email: string): Promise<Resp> {
  return request(PREVIEW_PATH, {
    method: "POST",
    headers: { cookie: cookie(session), "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

function getLog(session: string): Promise<Resp> {
  return request(LOG_PATH, { headers: { cookie: cookie(session) } });
}

function errorMessage(json: Envelope<unknown> | null): string {
  const error = json?.error;
  if (typeof error === "string") return error;
  return error?.message ?? "";
}

function tableExists(name: string): boolean {
  return (
    Number(
      runSqlite(
        `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`,
      )[0]?.n ?? 0,
    ) === 1
  );
}

function preflight(): string | null {
  try {
    const required = ["account_deletions", "account_deletion_r2_pending", "users", "user_sessions", "organisations", "memberships"];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    const tenant = runSqlite("SELECT name FROM tenants WHERE id = 'ebatt'");
    if (tenant.length === 0) return "local D1 lacks the ebatt tenant";
    const operator = runSqlite(
      "SELECT kind FROM organisations WHERE id = 'org_ebatt'",
    );
    if (String(operator[0]?.kind ?? "") !== "operator") {
      return "local D1 lacks the org_ebatt operator organisation";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending WHERE deletion_id IN (
  SELECT id FROM account_deletions WHERE subject_id IN (${sqlLit(TARGET)}, ${sqlLit(STAFF)}));
DELETE FROM account_deletions WHERE subject_id IN (${sqlLit(TARGET)}, ${sqlLit(STAFF)});
DELETE FROM user_datasheet_extractions WHERE user_id = ${sqlLit(TARGET)};
DELETE FROM org_invitations WHERE id = 'oi_adprobe889';
DELETE FROM interview_verdicts WHERE id = 'iv_adprobe889';
DELETE FROM interview_reviews WHERE id = 'irv_adprobe889';
DELETE FROM interview_messages WHERE id = 'im_adprobe889';
DELETE FROM interview_answers WHERE id = 'ans_adprobe889';
DELETE FROM interview_consents WHERE id = 'con_adprobe889';
DELETE FROM interview_artefacts WHERE id = 'art_adprobe889';
DELETE FROM interview_responses WHERE id = ${sqlLit(RESPONSE)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT)};
DELETE FROM package_jobs WHERE id = 'pj_adprobe889';
DELETE FROM phase_history WHERE workflow_id = ${sqlLit(WORKFLOW)};
DELETE FROM design_results WHERE workflow_id = ${sqlLit(WORKFLOW)};
DELETE FROM approvals WHERE id = 'apr_adprobe889';
DELETE FROM ai_message_feedback WHERE id = 'fb_adprobe889';
DELETE FROM ai_thread_checkpoints WHERE id = 'ckpt_adprobe889';
DELETE FROM ai_messages WHERE id = 'msg_adprobe889';
DELETE FROM ai_threads WHERE id = 'thread_adprobe889';
DELETE FROM api_usage_logs WHERE id = 'aul_adprobe889'; -- gitleaks:allow
DELETE FROM api_keys WHERE id = 'key_adprobe889'; -- gitleaks:allow
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(TARGET)}, ${sqlLit(USER)}, ${sqlLit(ADMIN)});
DELETE FROM projects WHERE id = ${sqlLit(PROJECT)};
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_CONTEXT)};
DELETE FROM workflows WHERE id = ${sqlLit(WORKFLOW)};
DELETE FROM project_workflows WHERE id = ${sqlLit(PROJECT_WORKFLOW)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(TARGET)}, ${sqlLit(USER)}, ${sqlLit(ADMIN)}, ${sqlLit(STAFF)});
DELETE FROM organisations WHERE id = ${sqlLit(ORG_TARGET)};
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${sqlLit(TARGET)}, ${sqlLit(USER)}, ${sqlLit(ADMIN)}, ${sqlLit(STAFF)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '889', 'active', 'ebatt', 'admin'),
  (${sqlLit(TARGET)}, ${sqlLit(TARGET_EMAIL)}, 'example.test', 'personal', 'RA', '889', 'active', 'ebatt', 'user'),
  (${sqlLit(STAFF)}, ${sqlLit(STAFF_EMAIL)}, 'example.test', 'personal', 'RA', '889', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER)}, ${sqlLit(USER_EMAIL)}, 'example.test', 'personal', 'RA', '889', 'active', 'ebatt', 'user'),
  (${sqlLit(ADMIN)}, ${sqlLit(ADMIN_EMAIL)}, 'example.test', 'personal', 'RA', '889', 'active', 'ebatt', 'admin');

INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_TARGET)}, ${sqlLit(`u-${TARGET}`)}, 'personal', 'Personal workspace', ${sqlLit(TARGET)});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${sqlLit(TARGET)}, ${sqlLit(ORG_TARGET)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(TARGET_SESSION)}, ${sqlLit(TARGET)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(USER_SESSION)}, ${sqlLit(USER)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(ADMIN_SESSION)}, ${sqlLit(ADMIN)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO project_workflows (id, user_id)
VALUES (${sqlLit(PROJECT_WORKFLOW)}, ${sqlLit(TARGET)});
INSERT INTO workflows (id, project_id, tenant_id, user_id)
VALUES (${sqlLit(WORKFLOW)}, ${sqlLit(PROJECT_WORKFLOW)}, 'ebatt', ${sqlLit(TARGET)});
INSERT INTO projects (id, user_id, name)
VALUES (${sqlLit(PROJECT)}, ${sqlLit(TARGET)}, 'RA 889');
INSERT INTO project_contexts (id, user_id, name, org_id)
VALUES (${sqlLit(PROJECT_CONTEXT)}, ${sqlLit(TARGET)}, 'RA 889', ${sqlLit(ORG_TARGET)});

INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES ('key_adprobe889', 'x', 'ra', 'ebatt', ${sqlLit(TARGET)}, 'RA 889');
INSERT INTO api_usage_logs (id, user_id, endpoint, status_code, response_time_ms)
VALUES ('aul_adprobe889', ${sqlLit(TARGET)}, '/api/v1/x', 200, 1);

INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
VALUES ('thread_adprobe889', 'ebatt', ${sqlLit(TARGET)}, ${sqlLit(PROJECT_CONTEXT)});
INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json)
VALUES ('msg_adprobe889', 'thread_adprobe889', 0, 'user', '{}');
INSERT INTO ai_thread_checkpoints (id, thread_id, through_turn_index, summary_text, source_turn_count)
VALUES ('ckpt_adprobe889', 'thread_adprobe889', 0, 's', 1);
INSERT INTO ai_message_feedback (id, tenant_id, user_id, thread_id, message_id, vote)
VALUES ('fb_adprobe889', 'ebatt', ${sqlLit(TARGET)}, 'thread_adprobe889', 'msg_adprobe889', 1);

INSERT INTO approvals (id, workflow_id, phase, requested_by)
VALUES ('apr_adprobe889', ${sqlLit(WORKFLOW)}, 'load-profile', ${sqlLit(TARGET)});
INSERT INTO design_results (workflow_id, phase, result_json)
VALUES (${sqlLit(WORKFLOW)}, 'load-profile', '{}');
INSERT INTO phase_history (workflow_id, phase, from_status, to_status, actor)
VALUES (${sqlLit(WORKFLOW)}, 'load-profile', 'a', 'b', ${sqlLit(TARGET)});
INSERT INTO package_jobs (id, project_id, package_type, created_by)
VALUES ('pj_adprobe889', ${sqlLit(PROJECT_WORKFLOW)}, 'SINGLE_DOC', ${sqlLit(TARGET)});

INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
VALUES (${sqlLit(COHORT)}, 'interview', 'g889', 'RA 889', ${sqlLit(TARGET)});
INSERT INTO interview_respondents (id, cohort_id, source, user_id)
VALUES (${sqlLit(RESPONDENT)}, ${sqlLit(COHORT)}, 'operator', ${sqlLit(TARGET)});
INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
VALUES (${sqlLit(RESPONSE)}, ${sqlLit(RESPONDENT)}, 'g889', 'v1');
INSERT INTO interview_answers (id, response_id, question_id, question_rev, disposition, source)
VALUES ('ans_adprobe889', ${sqlLit(RESPONSE)}, 'q1', 1, 'answered', 'respondent');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES ('im_adprobe889', ${sqlLit(RESPONSE)}, 1, 'user', 'x');
INSERT INTO interview_reviews (id, response_id, recorded_by)
VALUES ('irv_adprobe889', ${sqlLit(RESPONSE)}, ${sqlLit(TARGET)});
INSERT INTO interview_verdicts (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
VALUES ('iv_adprobe889', ${sqlLit(RESPONSE)}, 'h1', 'supported', 'e', ${sqlLit(TARGET)});
INSERT INTO interview_artefacts (id, respondent_id, r2_key, file_name, content_type, size_bytes, sha256)
VALUES ('art_adprobe889', ${sqlLit(RESPONDENT)}, ${sqlLit(`interview-artefacts/${RESPONDENT}/art_adprobe889`)}, 'f.txt', 'text/plain', 1, 'x');
INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
VALUES ('con_adprobe889', ${sqlLit(RESPONDENT)}, 'v1', '[]', 'form');

INSERT INTO org_invitations (id, org_id, email, expires_at)
VALUES ('oi_adprobe889', ${sqlLit(ORG_TARGET)}, ${sqlLit(TARGET_EMAIL)}, ${sqlLit(FUTURE)});
INSERT INTO user_datasheet_extractions (id, user_id, filename)
VALUES ('ude_adprobe889', ${sqlLit(TARGET)}, 'f.xlsx');`);
}

function snapshotCounts(): Map<string, number> {
  const names = runSqlite(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((row) => String(row.name));
  const counts = new Map<string, number>();
  for (const name of names) {
    if (name === "account_deletions" || name === "account_deletion_r2_pending") continue;
    const quoted = `"${name.replace(/"/g, '""')}"`;
    counts.set(name, Number(runSqlite(`SELECT COUNT(*) AS n FROM ${quoted}`)[0]?.n ?? 0));
  }
  return counts;
}

async function setupLeg(): Promise<LegVerdict> {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  if (!LOCAL_HOSTS.has(hostname)) {
    return `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
  }
  const missing = preflight();
  if (missing) return missing;
  seed();
  snapshotBefore = snapshotCounts();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const started = Date.now();
  const res = await postPreview(OP_SESSION, TARGET_EMAIL);
  if (res.status !== 200) return `POST ${PREVIEW_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "response has no result";
  if (!/^ad_/.test(result.deletionId)) return `deletionId=${result.deletionId}`;
  if (result.counts.delete < 24) return `counts.delete=${result.counts.delete}, expected >= 24`;
  if (!/^[A-Za-z0-9_-]{43}$/.test(result.token ?? "")) return `token=${String(result.token)}`;
  const ttl = new Date(result.expiresAt ?? 0).getTime() - started;
  if (ttl < 25 * 60 * 1000 || ttl > 35 * 60 * 1000) return `expiry ${Math.round(ttl / 60000)} minutes ahead`;
  const problem = r2Problem(result.r2);
  if (problem) return problem;
  if (result.r2 !== null) {
    if (!result.r2.complete) return `r2.complete=${String(result.r2.complete)}`;
    if (result.r2.files !== 0) return `r2.files=${String(result.r2.files)}`;
    if (result.r2.refused !== 0) return `r2.refused=${String(result.r2.refused)}`;
  }
  if (result.checklist.length !== 11) return `checklist.length=${result.checklist.length}, expected 11`;
  previewId = result.deletionId;
  return null;
}

async function legB(): Promise<LegVerdict> {
  const res = await postPreview(OP_SESSION, TARGET_EMAIL);
  if (res.status !== 200) return `POST ${PREVIEW_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "response has no result";
  const missing = SEEDED_DELETE_TABLES.filter(
    (table) => !result.tables.some((row) => row.table === table && row.outcome === "delete" && row.rows >= 1),
  );
  return missing.length === 0 ? null : `delete rows missing for: ${missing.join(", ")}`;
}

async function legC(): Promise<LegVerdict> {
  const res = await postPreview(OP_SESSION, STAFF_EMAIL);
  if (res.status !== 200) return `POST ${PREVIEW_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "response has no result";
  if (!result.refusals.some((refusal) => refusal.code === "staff")) {
    return `refusals=${result.refusals.map((refusal) => refusal.code).join(",")}`;
  }
  if (result.token !== null) return `token=${String(result.token)}, expected null`;
  const rows = runSqlite(
    `SELECT status AS status, refusal_codes AS refusal_codes FROM account_deletions WHERE id = ${sqlLit(result.deletionId)}`,
  );
  if (rows.length !== 1) return `stored row for ${result.deletionId} not found`;
  if (String(rows[0]?.status) !== "refused") return `stored status=${String(rows[0]?.status)}`;
  const codes = JSON.parse(String(rows[0]?.refusal_codes ?? "null")) as unknown;
  if (!Array.isArray(codes) || codes.some((code) => !REFUSAL_CODES.has(String(code)))) {
    return `refusal_codes=${String(rows[0]?.refusal_codes)}`;
  }
  return null;
}

async function legD(): Promise<LegVerdict> {
  const postUser = await postPreview(USER_SESSION, TARGET_EMAIL);
  if (postUser.status !== 403) return `role=user POST status ${postUser.status}, expected 403`;
  const getUser = await getLog(USER_SESSION);
  if (getUser.status !== 403) return `role=user GET status ${getUser.status}, expected 403`;

  const postAdmin = await postPreview(ADMIN_SESSION, TARGET_EMAIL);
  if (postAdmin.status !== 403) return `non-operator admin POST status ${postAdmin.status}, expected 403`;
  const message = errorMessage(postAdmin.json);
  return message === OPERATOR_ONLY_MESSAGE ? null : `non-operator admin message=${JSON.stringify(message)}`;
}

async function legE(): Promise<LegVerdict> {
  const res = await getLog(OP_SESSION);
  if (res.status !== 200) return `GET ${LOG_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as LogResult | undefined;
  if (!result) return "response has no result";
  if (!result.deletions.some((row) => row.id === previewId)) {
    return `log does not contain ${previewId}`;
  }
  if (res.text.includes("@")) return "log response contains an email address";
  if (res.text.includes(TARGET)) return `log response contains subject id ${TARGET}`;
  return null;
}

async function legF(): Promise<LegVerdict> {
  const after = snapshotCounts();
  const changed: string[] = [];
  for (const [table, before] of snapshotBefore) {
    const now = after.get(table);
    if (now !== before) changed.push(`${table} ${before}->${String(now)}`);
  }
  for (const [table, now] of after) {
    if (!snapshotBefore.has(table)) changed.push(`${table} new table with ${now} rows`);
  }
  return changed.length === 0 ? null : `row counts changed: ${changed.join(", ")}`;
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-889 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      cleanup();
      console.log("EBATT-889 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-889 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("889setup", setupLeg);
    await probe.leg("889a", legA);
    await probe.leg("889b", legB);
    await probe.leg("889c", legC);
    await probe.leg("889d", legD);
    await probe.leg("889e", legE);
    await probe.leg("889f", legF);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-889 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-889 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
