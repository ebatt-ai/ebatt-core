/**
 * EBATT-904 §8.A Runtime Acceptance — deleting a vendor-portal (`manufacturer_users`) account.
 * Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ad-vendor-user
 *   npx tsx scripts/verify-ad-vendor-user.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only `adprobe4480*` rows through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally. It refuses a non-local BASE_URL before any SQL. Legs a–g prove the vendor
 * preview, both refusals, execute with the email typed back, the tombstone, sign-in refusal,
 * the log and the user-path regression.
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
const EXECUTE_TIMEOUT_MS = 120_000;
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const MFR_COOKIE = "ebatt_mfr_session";
const FUTURE = "2099-01-01T00:00:00.000Z";

const OP = "adprobe4480-op";
const OP_EMAIL = "adprobe4480-op@example.test";
const OP_SESSION = "adprobe4480-opsess";
const ENG = "adprobe4480-eng";
const ENG_EMAIL = "adprobe4480-eng@example.test";
const ENG_SESSION = "adprobe4480-engsess";
const NONOP = "adprobe4480-nonop";
const NONOP_EMAIL = "adprobe4480-nonop@example.test";
const NONOP_SESSION = "adprobe4480-nonopsess";
const ENG_ORG = `org_u_${ENG}`;

const M1 = 9048001;
const M2 = 9048002;
const M1_NAME = "AD Probe 4480 One";
const M2_NAME = "AD Probe 4480 Two";
const TARGET = "adprobe4480-target";
const TARGET_EMAIL = "adprobe4480-target@example.test";
const PEER = "adprobe4480-peer";
const PEER_EMAIL = "adprobe4480-peer@example.test";
const SOLE = "adprobe4480-sole";
const SOLE_EMAIL = "adprobe4480-sole@example.test";
const TARGET_MFR_SESSION = "adprobe4480-mfr-sess";
const SEEDED_VERIFY_TOKEN = "adprobe4480-verify-token"; // gitleaks:allow
const WRONG_EMAIL = "adprobe4480-wrong@example.test";

const COHORT = "adprobe4480-cohort";
const INVITATION = "adprobe4480-invitation";
const RESPONDENT = "adprobe4480-respondent";
const RESPONSE = "adprobe4480-response";
const ANSWER = "adprobe4480-answer";
const MESSAGE = "adprobe4480-message";
const REVIEW = "adprobe4480-review";
const VERDICT = "adprobe4480-verdict";
const ARTEFACT = "adprobe4480-artefact";
const ARTEFACT_KEY = `interview-artefacts/${RESPONDENT}/${ARTEFACT}`;
const CONSENT = "adprobe4480-consent";

const QUOTE_REQUEST = "adprobe4480-quote";
const QRES_TARGET = "adprobe4480-qres-target";
const QRES_SOLE = "adprobe4480-qres-sole";

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const LOG_PATH = "/api/v1/admin/account-deletions";
const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;
const MFR_LOGIN_PATH = "/api/v1/manufacturer/auth/login";
const MFR_VERIFY_PATH = "/api/v1/manufacturer/auth/verify";

interface CountRow { table: string; outcome: string; rows: number }
interface Refusal { code: string; overridable: boolean; detail: string }
interface ChecklistItem { key: string; label: string; action: string }
interface PreviewResult {
  deletionId: string;
  token: string | null;
  expiresAt: string | null;
  refusals: Refusal[];
  counts: { delete: number; scrub: number; keep: number };
  tables: CountRow[];
  r2: PreviewR2 | null;
  checklist: ChecklistItem[];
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
interface ExecuteResult {
  deletionId: string;
  status: string;
  counts: { delete: number; scrub: number; keep: number };
  r2Pending: number;
  alreadyExecuted: boolean;
}
interface DeletionLogRow { id: string; subjectKind: string; status: string }
interface LogResult { deletions: DeletionLogRow[] }
interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string; details?: Record<string, unknown> } | string;
}
interface Resp { status: number; text: string; json: Envelope<unknown> | null; headers: Headers }

const probe = createProbe("EBATT-904");
let previewId = "";
let previewToken = "";
let snapshotBefore = new Map<string, number>();

function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}

async function request(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = TIMEOUT_MS,
): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    retries: 0,
    timeoutMs,
    label: `EBATT-904 ${init.method ?? "GET"} ${path}`,
  });
  return { status: res.status, text: res.text, json: parse(res.text), headers: res.headers };
}

function cookie(session: string): string {
  return `${SESSION_COOKIE}=${session}`;
}

function postJson(path: string, session: string, body: unknown, timeoutMs?: number): Promise<Resp> {
  return request(
    path,
    {
      method: "POST",
      headers: { cookie: cookie(session), "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}

function previewVendor(session: string, email: string): Promise<Resp> {
  return postJson(PREVIEW_PATH, session, { email, subjectKind: "manufacturer_user" });
}

function errorReason(res: Resp): string {
  const error = res.json?.error;
  if (typeof error === "string" || error === undefined) return "";
  const details = error.details;
  return typeof details?.reason === "string" ? details.reason : "";
}

function rows(sql: string): Array<Record<string, unknown>> {
  return runSqlite(sql);
}

function scalar(sql: string): unknown {
  return rows(sql)[0]?.n;
}

function tableExists(name: string): boolean {
  return Number(
    scalar(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`),
  ) === 1;
}

function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

function preflight(): string | null {
  try {
    const required = [
      "account_deletions", "users", "user_sessions", "organisations", "memberships",
      "manufacturers", "manufacturer_users", "manufacturer_sessions", "manufacturer_profiles",
      "quote_requests", "quote_responses", "credits", "interview_cohorts",
      "interview_invitations", "interview_respondents", "interview_responses",
      "interview_answers", "interview_messages", "interview_reviews", "interview_verdicts",
      "interview_artefacts", "interview_consents",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (rows("SELECT name FROM tenants WHERE id = 'ebatt'").length === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = rows("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
    if (String(operator[0]?.kind ?? "") !== "operator") {
      return "local D1 lacks the org_ebatt operator organisation";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletions WHERE subject_id IN (
  ${sqlLit(TARGET)}, ${sqlLit(SOLE)}, ${sqlLit(ENG)});
DELETE FROM interview_answers WHERE response_id = ${sqlLit(RESPONSE)};
DELETE FROM interview_messages WHERE response_id = ${sqlLit(RESPONSE)};
DELETE FROM interview_reviews WHERE response_id = ${sqlLit(RESPONSE)};
DELETE FROM interview_verdicts WHERE response_id = ${sqlLit(RESPONSE)};
DELETE FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_consents WHERE respondent_id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_invitations WHERE id = ${sqlLit(INVITATION)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT)};
DELETE FROM manufacturer_sessions WHERE manufacturer_user_id IN (
  ${sqlLit(TARGET)}, ${sqlLit(PEER)}, ${sqlLit(SOLE)});
DELETE FROM quote_responses WHERE id IN (${sqlLit(QRES_TARGET)}, ${sqlLit(QRES_SOLE)});
DELETE FROM quote_requests WHERE id = ${sqlLit(QUOTE_REQUEST)};
DELETE FROM credits WHERE user_id = ${sqlLit(String(M1))};
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (${M1}, ${M2});
DELETE FROM manufacturer_users WHERE id IN (${sqlLit(TARGET)}, ${sqlLit(PEER)}, ${sqlLit(SOLE)});
DELETE FROM manufacturers WHERE id IN (${M1}, ${M2});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(ENG)}, ${sqlLit(NONOP)});
DELETE FROM organisations WHERE id = ${sqlLit(ENG_ORG)};
DELETE FROM user_sessions WHERE user_id IN (${sqlLit(OP)}, ${sqlLit(ENG)}, ${sqlLit(NONOP)});
DELETE FROM users WHERE id IN (${sqlLit(OP)}, ${sqlLit(ENG)}, ${sqlLit(NONOP)});`);
}

function seed(): void {
  cleanup();
  const verifyExpires = Math.floor(Date.now() / 1000) + 3600;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '904', 'active', 'ebatt', 'admin'),
  (${sqlLit(ENG)}, ${sqlLit(ENG_EMAIL)}, 'example.test', 'personal', 'RA', '904', 'active', 'ebatt', 'user'),
  (${sqlLit(NONOP)}, ${sqlLit(NONOP_EMAIL)}, 'example.test', 'personal', 'RA', '904', 'active', 'ebatt', 'admin');

INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ENG_ORG)}, ${sqlLit(`u-${ENG}`)}, 'personal', 'RA 904 personal', ${sqlLit(ENG)});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${sqlLit(ENG)}, ${sqlLit(ENG_ORG)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(ENG_SESSION)}, ${sqlLit(ENG)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(NONOP_SESSION)}, ${sqlLit(NONOP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO manufacturers (id, name) VALUES (${M1}, ${sqlLit(M1_NAME)}), (${M2}, ${sqlLit(M2_NAME)});
INSERT INTO manufacturer_profiles (manufacturer_id) VALUES (${M1}), (${M2});

INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, last_name, role, account_status, created_at,
   verification_token, verification_expires)
VALUES
  (${sqlLit(TARGET)}, ${M1}, ${sqlLit(TARGET_EMAIL)}, 'Target', 'Vendor', 'admin', 'active', 1767225600,
   ${sqlLit(SEEDED_VERIFY_TOKEN)}, ${verifyExpires}),
  (${sqlLit(PEER)}, ${M1}, ${sqlLit(PEER_EMAIL)}, 'Peer', 'Vendor', 'admin', 'active', 1767225600, NULL, NULL),
  (${sqlLit(SOLE)}, ${M2}, ${sqlLit(SOLE_EMAIL)}, 'Sole', 'Vendor', 'admin', 'active', 1767225600, NULL, NULL);

INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at)
VALUES (${sqlLit(TARGET_MFR_SESSION)}, ${sqlLit(TARGET)}, 1893456000);

INSERT INTO quote_requests (id, user_id, title, source_type, status)
VALUES (${sqlLit(QUOTE_REQUEST)}, 'adprobe4480-buyer', 'Probe RFQ', 'manual', 'sent');
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_snapshot_json,
   offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage,
   unit_price_amount, quantity_offered, lead_time_days, status)
VALUES
  (${sqlLit(QRES_TARGET)}, ${sqlLit(QUOTE_REQUEST)}, ${M1}, ${sqlLit(TARGET)}, '{}',
   'Probe Model', 'VRLA', 100, 12, 1000, 1, 14, 'submitted'),
  (${sqlLit(QRES_SOLE)}, ${sqlLit(QUOTE_REQUEST)}, ${M2}, ${sqlLit(SOLE)}, '{}',
   'Probe Model', 'VRLA', 100, 12, 1000, 1, 14, 'submitted');

INSERT INTO credits (user_id, credit_type, credits_granted, credits_remaining)
VALUES (${sqlLit(String(M1))}, 'purchased', 5, 5);

INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
VALUES (${sqlLit(COHORT)}, 'buyer', 'NS', 'Probe cohort', ${sqlLit(OP)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
VALUES (${sqlLit(INVITATION)}, ${sqlLit(COHORT)}, ${sqlLit(TARGET_EMAIL)}, 'Target Vendor',
        'Probe One', 'buyer', 'sent', ${sqlLit(OP)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, manufacturer_user_id, email, person_name,
   organisation_name, channel_role)
VALUES (${sqlLit(RESPONDENT)}, ${sqlLit(INVITATION)}, ${sqlLit(COHORT)}, 'vendor_registration',
        ${sqlLit(TARGET)}, ${sqlLit(TARGET_EMAIL)}, 'Target Vendor', 'Probe One', 'buyer');
INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
VALUES (${sqlLit(RESPONSE)}, ${sqlLit(RESPONDENT)}, 'NS', 'NS@1');
INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, source)
VALUES (${sqlLit(ANSWER)}, ${sqlLit(RESPONSE)}, 'NS.01', 1, 'answered', 'form');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES (${sqlLit(MESSAGE)}, ${sqlLit(RESPONSE)}, 1, 'respondent', 'probe answer');
INSERT INTO interview_reviews (id, response_id, recorded_by)
VALUES (${sqlLit(REVIEW)}, ${sqlLit(RESPONSE)}, ${sqlLit(OP)});
INSERT INTO interview_verdicts
  (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
VALUES (${sqlLit(VERDICT)}, ${sqlLit(RESPONSE)}, 'H1', 'supported', 'probe evidence', ${sqlLit(OP)});
INSERT INTO interview_artefacts
  (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256)
VALUES (${sqlLit(ARTEFACT)}, ${sqlLit(RESPONDENT)}, ${sqlLit(RESPONSE)}, ${sqlLit(ARTEFACT_KEY)},
        'probe.pdf', 'application/pdf', 1024, 'probe-sha256');
INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
VALUES (${sqlLit(CONSENT)}, ${sqlLit(RESPONDENT)}, 'v1', '[]', 'verbal');`);
}

function snapshotCounts(): Map<string, number> {
  const names = rows(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((row) => String(row.name));
  const counts = new Map<string, number>();
  for (const name of names) {
    if (name === "account_deletions" || name === "account_deletion_r2_pending") continue;
    const quoted = `"${name.replace(/"/g, '""')}"`;
    counts.set(name, Number(scalar(`SELECT COUNT(*) AS n FROM ${quoted}`) ?? 0));
  }
  return counts;
}

function changedTables(before: Map<string, number>, after: Map<string, number>): string[] {
  const changed: string[] = [];
  for (const [table, total] of before) {
    const now = after.get(table);
    if (now !== total) changed.push(`${table} ${total}->${String(now)}`);
  }
  for (const [table, total] of after) {
    if (!before.has(table)) changed.push(`${table} new table with ${total} rows`);
  }
  return changed;
}

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host) return host;
  const missing = preflight();
  if (missing) return missing;
  seed();
  snapshotBefore = snapshotCounts();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const res = await previewVendor(OP_SESSION, TARGET_EMAIL);
  if (res.status !== 200) return `vendor preview status ${res.status}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "preview response has no result";
  const problem = r2Problem(result.r2);
  if (problem) return problem;
  if (result.r2 !== null) {
    if (!result.r2.complete) return `r2.complete=${String(result.r2.complete)}`;
    if (result.r2.files !== 0) return `r2.files=${String(result.r2.files)}`;
  }
  if (typeof result.token !== "string" || result.token.length !== 43) {
    return `token length ${String(result.token?.length)}`;
  }
  if (!(result.counts.delete > 0)) return `counts.delete=${String(result.counts.delete)}`;
  if (!(result.counts.scrub >= 2)) return `counts.scrub=${String(result.counts.scrub)}`;
  if (!(result.counts.keep >= 1)) return `counts.keep=${String(result.counts.keep)}`;
  if (result.checklist.length !== 10) return `checklist.length=${result.checklist.length}`;
  if (result.checklist.some((item) => item.key === "stripe")) return "checklist has a stripe row";
  if (res.text.includes(TARGET_EMAIL)) return "the preview response contains the vendor email";
  const stored = rows(`SELECT * FROM account_deletions WHERE id = ${sqlLit(result.deletionId)}`);
  if (stored.length !== 1) return `stored deletion rows=${stored.length}`;
  if (String(stored[0]?.subject_kind) !== "manufacturer_user") {
    return `subject_kind=${String(stored[0]?.subject_kind)}`;
  }
  if (JSON.stringify(stored).includes(TARGET_EMAIL)) return "the stored row contains the vendor email";
  const changed = changedTables(snapshotBefore, snapshotCounts());
  if (changed.length > 0) return `preview wrote rows: ${changed.join(", ")}`;
  previewId = result.deletionId;
  previewToken = result.token;
  return null;
}

async function legB(): Promise<LegVerdict> {
  const res = await previewVendor(OP_SESSION, SOLE_EMAIL);
  if (res.status !== 200) return `sole-admin preview status ${res.status}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "sole-admin response has no result";
  if (result.token !== null) return `sole-admin token=${String(result.token)}`;
  if (!result.refusals.some((refusal) => refusal.code === "last_vendor_admin")) {
    return `sole-admin refusals=${result.refusals.map((r) => r.code).join(",")}`;
  }
  const stored = rows(`SELECT status FROM account_deletions WHERE id = ${sqlLit(result.deletionId)}`);
  return String(stored[0]?.status) === "refused"
    ? null
    : `sole-admin stored status=${String(stored[0]?.status)}`;
}

async function legC(): Promise<LegVerdict> {
  if (previewId === "" || previewToken === "") return "no 4480a preview to execute";
  const res = await postJson(
    EXECUTE_PATH(previewId),
    OP_SESSION,
    { token: previewToken, emailTyped: WRONG_EMAIL, override: { openOrder: false, unspentCredits: false } },
    EXECUTE_TIMEOUT_MS,
  );
  if (res.status !== 422) return `wrong-email status ${res.status}, expected 422`;
  if (errorReason(res) !== "email_mismatch") {
    return `wrong-email reason=${JSON.stringify(errorReason(res))}`;
  }
  const state = rows(`SELECT account_status FROM manufacturer_users WHERE id = ${sqlLit(TARGET)}`);
  if (String(state[0]?.account_status) !== "active") {
    return `target status=${String(state[0]?.account_status)}`;
  }
  const deletion = rows(`SELECT status FROM account_deletions WHERE id = ${sqlLit(previewId)}`);
  return String(deletion[0]?.status) === "previewed"
    ? null
    : `deletion status=${String(deletion[0]?.status)}`;
}

async function legD(): Promise<LegVerdict> {
  if (previewId === "" || previewToken === "") return "no 4480a preview to execute";
  const res = await postJson(
    EXECUTE_PATH(previewId),
    OP_SESSION,
    { token: previewToken, emailTyped: TARGET_EMAIL, override: { openOrder: false, unspentCredits: false } },
    EXECUTE_TIMEOUT_MS,
  );
  if (res.status !== 200) return `execute status ${res.status}`;
  const result = res.json?.result as ExecuteResult | undefined;
  if (!result) return "execute response has no result";
  if (result.status !== "complete") return `result.status=${result.status}`;
  if (result.r2Pending !== 0) return `result.r2Pending=${String(result.r2Pending)}`;
  if (res.text.includes(TARGET_EMAIL)) return "the execute response contains the vendor email";

  const user = rows(
    `SELECT email, first_name, last_name, verification_token, verification_expires, account_status
     FROM manufacturer_users WHERE id = ${sqlLit(TARGET)}`,
  )[0];
  if (String(user?.email) !== `deleted-${previewId}@deleted.invalid`) {
    return `tombstone email=${String(user?.email)}`;
  }
  if (user?.first_name !== null || user?.last_name !== null) return "names were not cleared";
  if (user?.verification_token !== null || user?.verification_expires !== null) {
    return "verification columns were not cleared";
  }
  if (String(user?.account_status) !== "deleted") {
    return `account_status=${String(user?.account_status)}`;
  }
  const sessions = Number(scalar(
    `SELECT COUNT(*) AS n FROM manufacturer_sessions WHERE manufacturer_user_id = ${sqlLit(TARGET)}`,
  ));
  if (sessions !== 0) return `manufacturer_sessions still has ${sessions} row(s)`;

  const quote = rows(
    `SELECT manufacturer_user_id FROM quote_responses WHERE id = ${sqlLit(QRES_TARGET)}`,
  )[0];
  if (String(quote?.manufacturer_user_id) !== TARGET) return "the quote response was changed";

  const respondent = rows(
    `SELECT status, email, person_name, organisation_name, manufacturer_user_id
     FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT)}`,
  )[0];
  if (String(respondent?.status) !== "withdrawn") return `respondent status=${String(respondent?.status)}`;
  if (respondent?.email !== null || respondent?.person_name !== null
    || respondent?.organisation_name !== null) {
    return "respondent contact fields were not erased";
  }
  if (String(respondent?.manufacturer_user_id) !== TARGET) return "respondent lost the vendor id";
  const responses = Number(scalar(
    `SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT)}`,
  ));
  if (responses !== 0) return `respondent still has ${responses} response row(s)`;

  const invitation = rows(
    `SELECT status, email, person_name, organisation_name FROM interview_invitations
     WHERE id = ${sqlLit(INVITATION)}`,
  )[0];
  if (String(invitation?.status) !== "withdrawn") return `invitation status=${String(invitation?.status)}`;
  if (invitation?.email !== null || invitation?.person_name !== null
    || invitation?.organisation_name !== null) {
    return "invitation contact fields were not erased";
  }
  return null;
}

async function legE(): Promise<LegVerdict> {
  const login = await postJson(MFR_LOGIN_PATH, "", { email: TARGET_EMAIL });
  // The login route takes no session cookie; postJson's cookie header is harmless.
  if (login.status !== 200) return `login status ${login.status}, expected 200`;
  const afterLogin = rows(
    `SELECT verification_token FROM manufacturer_users WHERE id = ${sqlLit(TARGET)}`,
  )[0];
  if (afterLogin?.verification_token !== null) return "login re-issued a verification token";

  const verify = await request(
    `${MFR_VERIFY_PATH}?token=${encodeURIComponent(SEEDED_VERIFY_TOKEN)}`,
    { redirect: "manual" },
  );
  const location = verify.headers.get("location") ?? "";
  if (!location.includes("/manufacturer/login?error=invalid_token")) {
    return `verify redirect=${JSON.stringify(location)}`;
  }
  const setCookie = verify.headers.get("set-cookie") ?? "";
  return setCookie.includes(MFR_COOKIE) ? "verify set a manufacturer session cookie" : null;
}

async function legF(): Promise<LegVerdict> {
  if (previewId === "") return "no 4480a preview deletion id";
  const res = await request(LOG_PATH, { headers: { cookie: cookie(OP_SESSION) } });
  if (res.status !== 200) return `GET ${LOG_PATH} status ${res.status}`;
  const result = res.json?.result as LogResult | undefined;
  if (!result) return "log response has no result";
  const row = result.deletions.find((entry) => entry.id === previewId);
  if (!row) return `log does not contain ${previewId}`;
  if (row.subjectKind !== "manufacturer_user") return `log subjectKind=${row.subjectKind}`;
  if (row.status !== "complete") return `log status=${row.status}`;
  if (res.text.includes(TARGET_EMAIL)) return "the log response contains the vendor email";
  const dump = rows(`SELECT * FROM account_deletions WHERE id = ${sqlLit(previewId)}`);
  return JSON.stringify(dump).includes(TARGET_EMAIL)
    ? "the stored deletion row contains the vendor email"
    : null;
}

async function legG(): Promise<LegVerdict> {
  // The operator previews an engineer (users pool) target; the user path must stay 200.
  const engineer = await postJson(
    PREVIEW_PATH, OP_SESSION, { email: ENG_EMAIL, subjectKind: "user" },
  );
  if (engineer.status !== 200) return `engineer preview status ${engineer.status}, expected 200`;
  const nonOperator = await previewVendor(NONOP_SESSION, TARGET_EMAIL);
  return nonOperator.status === 403
    ? null
    : `non-operator vendor preview status ${nonOperator.status}, expected 403`;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-vendor-user.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const host = localHostProblem();
    if (host) {
      console.error(`EBATT-904 seed check failed: ${host}`);
      process.exit(1);
    }
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-904 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      cleanup();
      console.log("EBATT-904 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-904 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }

  try {
    await probe.leg("4480setup", setupLeg);
    await probe.leg("4480a", legA);
    await probe.leg("4480b", legB);
    await probe.leg("4480c", legC);
    await probe.leg("4480d", legD);
    await probe.leg("4480e", legE);
    await probe.leg("4480f", legF);
    await probe.leg("4480g", legG);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-904 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-904 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
