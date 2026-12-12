/**
 * EBATT-868 Sprint 1 §8.A Runtime Acceptance — the operator response detail carries the migration
 * 0113 flow columns on a real Workers preview (SPEC §8.A). Browser-free and MODEL-FREE: it seeds its
 * own operator users, cohort and transcript rows, then reads the detail route; nothing here calls a
 * model or sends email.
 *
 * Run against the routes-stripped preview with local D1 migrated through 0113:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-interview-transcript-console.ts
 *
 * The builder can check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`, which prints
 * `EBATT-868 seed ok`. Seeds two operator users (`admin` and `super_admin`) with sessions and
 * `org_ebatt` owner memberships, one A4 invited cohort, its gate confirmation, one `sent` invitation,
 * an active respondent, a current consent row, one `complete` A4@2 response and four message rows
 * (three with flow columns, one inserted with only the pre-0113 columns). Every row it inserts is
 * deleted in `finally`, children first, by fixture identity only.
 *
 * Legs (each prints `PASS  RA-868x` / `FAIL  RA-868x`; exit 1 on any FAIL):
 *   RA-868a  GET the response detail as the seeded admin: 200, four rows in seq order, and rows
 *            1-3 carry their stored questionId and kind (`ask`, `answer`, `re_ask`).
 *   RA-868b  the fourth, pre-0113 row is still returned and reads questionId/kind null.
 *   RA-868c  the CSV export as the seeded super_admin: 200 text/csv, the seven-column header, the
 *            ask row with its flow cells and the pre-0113 row with both empty.
 *   RA-868d  the JSON export as super_admin: the seven columns and both flow values; 400
 *            invalid_query, 404 response_not_found, the admin 403 pair and the anonymous 401 pair.
 *   RA-868e  the JSON export as super_admin is a 200 attachment: `interview-transcript.json`,
 *            `private, no-store`, `nosniff`, four seeded rows and rowCount 4; an admin is still 403
 *            authorization_error (EBATT-875).
 *
 * Every failure detail prints statuses, codes, counts and booleans only — never a message body, a
 * name or an email.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

interface Operator {
  id: string;
  email: string;
  role: "admin" | "super_admin";
  sessionId: string;
}

const ADMIN: Operator = {
  id: "868e0000-0000-4000-8000-000000000001",
  email: "ra868-admin@e2e.invalid",
  role: "admin",
  sessionId: "868e0000-0000-4000-8000-000000000001e2e868adm",
};
const SUPER_ADMIN: Operator = {
  id: "868e0000-0000-4000-8000-000000000002",
  email: "ra868-super@e2e.invalid",
  role: "super_admin",
  sessionId: "868e0000-0000-4000-8000-000000000002e2e868sup",
};

const COHORT_ID = "icoh_868flow";
const CONFIRMATION_ID = "igc_868flow";
const INVITATION_ID = "iinv_868flow";
const RESPONDENT_ID = "irsp_868flow";
const CONSENT_ID = "icons_868flow";
const RESPONSE_ID = "ires_868flow";
const MESSAGE_IDS = ["imsg_868flow_1", "imsg_868flow_2", "imsg_868flow_3", "imsg_868flow_4"] as const;
const FIXTURE_EMAILS = "ra868-%@e2e.invalid";
const RESPONSE_PATH = `/api/v1/admin/interviews/responses/${RESPONSE_ID}`;

const probe = createProbe("EBATT-868");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  contentType: string;
  contentDisposition: string;
  cacheControl: string;
  contentTypeOptions: string;
  json: Json | null;
  text: string;
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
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
async function call(path: string, options: { cookie?: string } = {}): Promise<ApiCall> {
  const headers = new Headers();
  headers.set("user-agent", "ebatt-ra-868-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie !== undefined) headers.set("cookie", `${COOKIE}=${options.cookie}`);
  const res = await probeFetch(`${BASE_URL}${path}`, { method: "GET", headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-868 GET ${path}`,
  });
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    contentDisposition: res.headers.get("content-disposition") ?? "",
    cacheControl: res.headers.get("cache-control") ?? "",
    contentTypeOptions: res.headers.get("x-content-type-options") ?? "",
    json: parseJson(res.text),
    text: res.text,
  };
}

/** The transcript rows of a detail response, or [] when the body is not the detail envelope. */
function transcriptOf(r: ApiCall): Json[] {
  const result = obj(obj(r.json).result);
  return Array.isArray(result.transcript) ? (result.transcript as Json[]) : [];
}

/** The export envelope's result columns, or [] when the body is not the export envelope. */
function columnsOf(r: ApiCall): unknown[] {
  const result = obj(obj(r.json).result);
  return Array.isArray(result.columns) ? result.columns : [];
}

/** The export envelope's result rows, or [] when the body is not the export envelope. */
function rowsOf(r: ApiCall): Json[] {
  const result = obj(obj(r.json).result);
  return Array.isArray(result.rows) ? (result.rows as Json[]) : [];
}

/** error.details.code of an error envelope, or undefined. */
function errorCodeOf(r: ApiCall): unknown {
  return obj(obj(obj(r.json).error).details).code;
}

/** error.type of an error envelope, or undefined. */
function errorTypeOf(r: ApiCall): unknown {
  return obj(obj(r.json).error).type;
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
DELETE FROM interview_messages WHERE id IN
  (${MESSAGE_IDS.map((id) => sqlLit(id)).join(", ")}) OR response_id IN (${responses});
DELETE FROM interview_responses WHERE id = ${sqlLit(RESPONSE_ID)}
   OR respondent_id IN (SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
        OR invitation_id = ${sqlLit(INVITATION_ID)});
DELETE FROM interview_consents WHERE id = ${sqlLit(CONSENT_ID)}
   OR respondent_id IN (SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
        OR invitation_id = ${sqlLit(INVITATION_ID)});
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}
   OR invitation_id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(INVITATION_ID)}
   OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(ADMIN.id)}, ${sqlLit(SUPER_ADMIN.id)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(ADMIN.sessionId)}, ${sqlLit(SUPER_ADMIN.sessionId)})
   OR user_id IN (${sqlLit(ADMIN.id)}, ${sqlLit(SUPER_ADMIN.id)});
DELETE FROM users WHERE id IN (${sqlLit(ADMIN.id)}, ${sqlLit(SUPER_ADMIN.id)})
   OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/memberships → cohort/gate → … → messages. */
function seed(): void {
  const users = [ADMIN, SUPER_ADMIN].map((operator) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(operator.id)}, ${sqlLit(operator.email)}, 1, 'e2e.invalid', 'business', 'RA',
   '868', 'active', 'ebatt', ${sqlLit(operator.role)});`).join("\n");
  const sessions = [ADMIN, SUPER_ADMIN].map((operator) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(operator.sessionId)}, ${sqlLit(operator.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`).join("\n");
  const staff = [ADMIN, SUPER_ADMIN].map((operator) => `INSERT INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(operator.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${users}
${sessions}
${staff}
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-868 RA cohort', 0, 'open', ${sqlLit(ADMIN.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(ADMIN.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(ADMIN.email)},
        'RA 868 Respondent', 'RA 868 Synthetic Firm', 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(ADMIN.id)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, status)
VALUES (${sqlLit(RESPONDENT_ID)}, ${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)},
        'invitation', ${sqlLit(ADMIN.id)}, ${sqlLit(ADMIN.email)}, 'RA 868 Respondent', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method)
VALUES (${sqlLit(CONSENT_ID)}, ${sqlLit(RESPONDENT_ID)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, ${sqlLit('["form"]')}, 'self');
INSERT INTO interview_responses
  (id, respondent_id, kind, guide_id, bank_version, mode, status, completion_basis, started_at, completed_at)
VALUES (${sqlLit(RESPONSE_ID)}, ${sqlLit(RESPONDENT_ID)}, 'interview', 'A4', 'A4@2', 'form',
        'complete', 'respondent_submitted', '2026-11-10 09:00:00', '2026-11-10 09:10:00');
INSERT INTO interview_messages (id, response_id, seq, role, content, question_id, kind)
VALUES
  (${sqlLit(MESSAGE_IDS[0])}, ${sqlLit(RESPONSE_ID)}, ${sqlInt(1)}, 'interviewer',
   'RA 868 question A4.03', 'A4.03', 'ask'),
  (${sqlLit(MESSAGE_IDS[1])}, ${sqlLit(RESPONSE_ID)}, ${sqlInt(2)}, 'respondent',
   'RA 868 answer A4.03', 'A4.03', 'answer'),
  (${sqlLit(MESSAGE_IDS[2])}, ${sqlLit(RESPONSE_ID)}, ${sqlInt(3)}, 'interviewer',
   'RA 868 re-ask A4.04', 'A4.04', 're_ask');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES (${sqlLit(MESSAGE_IDS[3])}, ${sqlLit(RESPONSE_ID)}, ${sqlInt(4)}, 'respondent',
        'RA 868 pre-0113 row');`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    { name: "users", sql: `SELECT id FROM users WHERE email LIKE ${sqlLit(FIXTURE_EMAILS)}` },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    { name: "respondents", sql: `SELECT id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_ID)}` },
    { name: "responses", sql: `SELECT id FROM interview_responses WHERE id = ${sqlLit(RESPONSE_ID)}` },
    {
      name: "messages",
      sql: `SELECT id FROM interview_messages WHERE id IN
        (${MESSAGE_IDS.map((id) => sqlLit(id)).join(", ")})`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const columns = runSqlite("PRAGMA table_info(interview_messages)").map((row) => String(row.name));
  const missing = ["question_id", "kind"].filter((name) => !columns.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `interview_messages is missing the flow column(s) ${missing.join(", ")} — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'interview_cohorts', 'interview_gate_confirmations',
     'interview_invitations', 'interview_respondents', 'interview_consents', 'interview_responses',
     'interview_messages')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await call(RESPONSE_PATH);
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${RESPONSE_PATH} answered 404 instead of 401 — the preview was built without ` +
        "the response detail route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${RESPONSE_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-868a: the detail carries each post-0113 row's stored question and kind, in seq order. */
async function legA(): Promise<string | null> {
  const r = await call(RESPONSE_PATH, { cookie: ADMIN.sessionId });
  const transcript = transcriptOf(r);
  const seqs = transcript.map((message) => Number(message.seq));
  const ok = r.status === HTTP_OK && transcript.length === 4
    && seqs.join(",") === "1,2,3,4"
    && transcript[0]?.questionId === "A4.03" && transcript[0]?.kind === "ask"
    && transcript[1]?.questionId === "A4.03" && transcript[1]?.kind === "answer"
    && transcript[2]?.questionId === "A4.04" && transcript[2]?.kind === "re_ask";
  return ok ? null
    : `GET ${r.status} rows=${transcript.length} seqs=${seqs.join(",")} ` +
      `row1=${String(transcript[0]?.questionId)}/${String(transcript[0]?.kind)} ` +
      `row2=${String(transcript[1]?.questionId)}/${String(transcript[1]?.kind)} ` +
      `row3=${String(transcript[2]?.questionId)}/${String(transcript[2]?.kind)}`;
}

/** RA-868b: a pre-0113 row is still returned and reads questionId/kind null. */
async function legB(): Promise<string | null> {
  const r = await call(RESPONSE_PATH, { cookie: ADMIN.sessionId });
  const transcript = transcriptOf(r);
  const fourth = transcript[3];
  const ok = r.status === HTTP_OK && transcript.length === 4 && fourth !== undefined
    && Number(fourth.seq) === 4 && fourth.questionId === null && fourth.kind === null;
  return ok ? null
    : `GET ${r.status} rows=${transcript.length} seq4=${String(fourth?.seq)} ` +
      `questionIdNull=${fourth?.questionId === null} kindNull=${fourth?.kind === null}`;
}

/** RA-868c: the CSV export carries the seven-column header and both flow columns. */
async function legC(): Promise<string | null> {
  const r = await call(`${RESPONSE_PATH}?format=csv`, { cookie: SUPER_ADMIN.sessionId });
  const lines = r.text.split("\r\n");
  const headerOk = lines[0] === "seq,role,questionId,kind,content,modelId,createdAt";
  const askOk = lines.some((line) => line.startsWith("1,interviewer,A4.03,ask,"));
  const oldOk = lines.some((line) => line.startsWith("4,respondent,,,"));
  const ok = r.status === HTTP_OK && r.contentType.startsWith("text/csv") && headerOk && askOk && oldOk;
  return ok ? null
    : `GET ${r.status} csv=${r.contentType.startsWith("text/csv")} header=${headerOk} ` +
      `askRow=${askOk} oldRow=${oldOk} lines=${lines.length}`;
}

/** RA-868d: JSON export, unknown format, missing id, the admin 403 pair and the anonymous 401 pair. */
async function legD(): Promise<string | null> {
  const json = await call(`${RESPONSE_PATH}?format=json`, { cookie: SUPER_ADMIN.sessionId });
  const rows = rowsOf(json);
  const columns = columnsOf(json);
  const columnsOk = columns.join(",") === "seq,role,questionId,kind,content,modelId,createdAt";
  const firstOk = rows[0]?.questionId === "A4.03" && rows[0]?.kind === "ask";
  const fourthOk = rows[3]?.questionId === null && rows[3]?.kind === null;
  const unknown = await call(`${RESPONSE_PATH}?format=xml`, { cookie: SUPER_ADMIN.sessionId });
  const missing = await call(`${RESPONSE_PATH.replace(RESPONSE_ID, "ires_868missing")}?format=json`,
    { cookie: SUPER_ADMIN.sessionId });
  const adminCsv = await call(`${RESPONSE_PATH}?format=csv`, { cookie: ADMIN.sessionId });
  const adminJson = await call(`${RESPONSE_PATH}?format=json`, { cookie: ADMIN.sessionId });
  const anonymousCsv = await call(`${RESPONSE_PATH}?format=csv`);
  const anonymousJson = await call(`${RESPONSE_PATH}?format=json`);
  const ok = json.status === HTTP_OK && columnsOk && firstOk && fourthOk
    && unknown.status === HTTP_BAD_REQUEST && errorCodeOf(unknown) === "invalid_query"
    && missing.status === HTTP_NOT_FOUND && errorCodeOf(missing) === "response_not_found"
    && adminCsv.status === HTTP_FORBIDDEN && errorTypeOf(adminCsv) === "authorization_error"
    && adminJson.status === HTTP_FORBIDDEN && errorTypeOf(adminJson) === "authorization_error"
    && anonymousCsv.status === HTTP_UNAUTHORIZED && anonymousJson.status === HTTP_UNAUTHORIZED;
  return ok ? null
    : `json=${json.status} columns=${columnsOk} first=${firstOk} fourth=${fourthOk} ` +
      `xml=${unknown.status}/${String(errorCodeOf(unknown))} missing=${missing.status}/${String(errorCodeOf(missing))} ` +
      `admin=${adminCsv.status}/${adminJson.status} anonymous=${anonymousCsv.status}/${anonymousJson.status}`;
}

/** RA-868e: the JSON export is an attachment with private/no-store + nosniff and the seeded count. */
async function legE(): Promise<string | null> {
  const json = await call(`${RESPONSE_PATH}?format=json`, { cookie: SUPER_ADMIN.sessionId });
  const result = obj(obj(json.json).result);
  const rows = rowsOf(json);
  const admin = await call(`${RESPONSE_PATH}?format=json`, { cookie: ADMIN.sessionId });
  const dispositionOk = json.contentDisposition === 'attachment; filename="interview-transcript.json"';
  const ok = json.status === HTTP_OK && dispositionOk
    && json.cacheControl === "private, no-store"
    && json.contentTypeOptions === "nosniff"
    && rows.length === 4 && Number(result.rowCount) === 4
    && admin.status === HTTP_FORBIDDEN && errorTypeOf(admin) === "authorization_error";
  return ok ? null
    : `json=${json.status} disposition=${String(dispositionOk)} ` +
      `cache=${JSON.stringify(json.cacheControl)} nosniff=${json.contentTypeOptions === "nosniff"} ` +
      `rows=${rows.length} rowCount=${String(result.rowCount)} admin=${admin.status}/${String(errorTypeOf(admin))}`;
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
    if (seededRows !== 4 || remaining !== 0) {
      throw new Error(`seed check failed: seeded=${seededRows}, remaining=${remaining}`);
    }
    console.log("EBATT-868 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "868-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-868 seeded 2 operators and 4 message rows; BASE_URL=${BASE_URL}`);
      await probe.leg("868a", legA);
      await probe.leg("868b", legB);
      await probe.leg("868c", legC);
      await probe.leg("868d", legD);
      await probe.leg("868e", legE);
    }
  } catch (error) {
    probe.fail("868-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-transcript-console.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-868 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
