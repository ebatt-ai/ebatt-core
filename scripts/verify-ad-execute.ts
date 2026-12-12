/**
 * EBATT-898 §8.A Runtime Acceptance — executing a previewed account deletion.
 * Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ad-execute
 *   npx tsx scripts/verify-ad-execute.ts --seed-only   # preflight/seed/cleanup, no preview
 *
 * The probe seeds only `adprobe898` rows through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally. It refuses a non-local BASE_URL before any SQL. RA-898b and RA-898c
 * prove the refusal paths write nothing; RA-898d…h prove the batch, the bounded R2 sweep
 * (EBATT-900), the tombstone, the kept revision chain, the controls and the repeat call.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { computeEventHash } from "../src/lib/doc-register/event-ledger";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const EXECUTE_TIMEOUT_MS = 120_000; // execute now includes the bounded R2 sweep
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";

const OP = "adprobe898-op";
const OP_EMAIL = "adprobe898-op@example.test";
const OP_SESSION = "adprobe898-opsess";
const USER = "adprobe898-user";
const USER_EMAIL = "adprobe898-user@example.test";
const USER_SESSION = "adprobe898-usersess";
const TARGET = "adprobe898-target";
const TARGET_EMAIL = "adprobe898-target@example.test";
const TARGET_SESSION = "adprobe898-targetsess";
const OTHER = "adprobe898-other";
const OTHER_EMAIL = "adprobe898-other@example.test";
const STALE = "adprobe898-stale";
const STALE_EMAIL = "adprobe898-stale@example.test";
const STALE_SESSION = "adprobe898-stalesess";

const P = `org_u_${TARGET}`;
const O_PERSONAL = `org_u_${OTHER}`;
const STALE_ORG = `org_u_${STALE}`;
const B = "org_adprobe898-business";
const VENDOR = "org_adprobe898-vendor";

const SEALED_PROJECT = "pc_adprobe898-sealed";
const EXPOSED_PROJECT = "pc_adprobe898-exposed";
const BUSINESS_PROJECT = "pc_adprobe898-business";
const O_PROJECT = "pc_adprobe898-o";
const LEGACY_PROJECT = "proj_adprobe898";
const PROJECT_WORKFLOW = "pw_adprobe898";
const WORKFLOW = "wf_adprobe898";
const COHORT = "coh_adprobe898";
const RESPONDENT = "resp_adprobe898";
const RESPONSE = "ir_adprobe898";

const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;
const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const AUTH_CHECK_PATH = "/api/auth/check";

const CHARGE_STATUS = "accepted";
const DEFAULT_LOCATION =
  '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}';

interface PreviewResult {
  deletionId: string;
  token: string | null;
  counts: { delete: number; scrub: number; keep: number };
  tables: Array<{ table: string; outcome: string; rows: number }>;
}
interface ExecuteResult {
  deletionId: string;
  status: string;
  counts: { delete: number; scrub: number; keep: number };
  r2Pending: number;
  alreadyExecuted: boolean;
}
interface Envelope<T> {
  success?: boolean;
  result?: T;
  authenticated?: boolean;
  error?: { type?: string; message?: string; details?: Record<string, unknown> };
}
interface Resp {
  status: number;
  text: string;
  json: Envelope<unknown> | null;
}

const probe = createProbe("EBATT-898");
let targetPreview: PreviewResult | null = null;
let postExecuteSnapshot = new Map<string, number>();
let targetRowAfter = "";
let controlsBefore: Array<{ table: string; where: string; rows: unknown[] }> = [];

const TARGET_EMAIL_LITERAL = sqlLit(TARGET_EMAIL);
const TARGET_LITERAL = sqlLit(TARGET);

function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}

async function request(
  path: string, init: RequestInit = {}, timeoutMs: number = TIMEOUT_MS,
): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    retries: 0,
    timeoutMs,
    label: `EBATT-898 ${init.method ?? "GET"} ${path}`,
  });
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function cookie(session: string): string {
  return `${SESSION_COOKIE}=${session}`;
}

function postJson(
  path: string, session: string, body: unknown, timeoutMs?: number,
): Promise<Resp> {
  return request(path, {
    method: "POST",
    headers: { cookie: cookie(session), "content-type": "application/json" },
    body: JSON.stringify(body),
  }, timeoutMs);
}

function errorReason(res: Resp): string {
  const details = res.json?.error?.details;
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
      "account_deletions", "account_deletion_r2_pending", "users", "user_sessions",
      "organisations", "memberships", "engineering_charges", "statement_line_verdict_history",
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

/** Deletes only the rows this probe seeds, children before parents (engineering charge → RFQ). */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending WHERE deletion_id IN (
  SELECT id FROM account_deletions WHERE subject_id IN (${TARGET_LITERAL}, ${sqlLit(STALE)}));
DELETE FROM account_deletions WHERE subject_id IN (${TARGET_LITERAL}, ${sqlLit(STALE)});
DELETE FROM engineering_charge_events WHERE id = 'ece_adprobe898';
DELETE FROM engineering_charges WHERE id = 'ec_adprobe898';
DELETE FROM ai_message_feedback WHERE id = 'fb_adprobe898';
DELETE FROM ai_messages WHERE id = 'msg_adprobe898';
DELETE FROM ai_thread_checkpoints WHERE id = 'ckpt_adprobe898';
DELETE FROM ai_threads WHERE id = 'thread_adprobe898';
DELETE FROM design_package_items WHERE id = 'dpi_adprobe898';
DELETE FROM design_packages WHERE id = 'dp_adprobe898';
DELETE FROM project_knowledge WHERE id = 'pk_adprobe898';
DELETE FROM revision_events WHERE project_id IN (
  ${sqlLit(SEALED_PROJECT)}, ${sqlLit(EXPOSED_PROJECT)}, ${sqlLit(BUSINESS_PROJECT)}, ${sqlLit(O_PROJECT)});
DELETE FROM doc_versions WHERE id IN ('dv_adprobe898_sealed', 'dv_adprobe898_business');
DELETE FROM doc_register WHERE id IN ('dr_adprobe898_sealed', 'dr_adprobe898_business');
DELETE FROM project_document_uploads WHERE id IN ('pdu_adprobe898_sealed', 'pdu_adprobe898_kept');
DELETE FROM hybrid_simulations WHERE id IN ('hs_adprobe898_sealed', 'hs_adprobe898_business');
DELETE FROM quote_requests WHERE id IN ('qr_adprobe898_sealed', 'qr_adprobe898_business');
DELETE FROM package_purchases WHERE id = 8989101;
DELETE FROM user_batteries WHERE id = 'ub_adprobe898';
DELETE FROM interview_consents WHERE id = 'con_adprobe898';
DELETE FROM interview_artefacts WHERE id = 'art_adprobe898';
DELETE FROM interview_verdicts WHERE id = 'iv_adprobe898';
DELETE FROM interview_reviews WHERE id = 'irv_adprobe898';
DELETE FROM interview_messages WHERE id = 'im_adprobe898';
DELETE FROM interview_answers WHERE id = 'ans_adprobe898';
DELETE FROM interview_responses WHERE id = ${sqlLit(RESPONSE)};
DELETE FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT)};
DELETE FROM approvals WHERE id = 'apr_adprobe898';
DELETE FROM phase_history WHERE workflow_id = ${sqlLit(WORKFLOW)};
DELETE FROM design_results WHERE workflow_id = ${sqlLit(WORKFLOW)};
DELETE FROM package_jobs WHERE id = 'pj_adprobe898';
DELETE FROM threads WHERE id = 'th_adprobe898_exposed';
DELETE FROM projects WHERE id = ${sqlLit(LEGACY_PROJECT)};
DELETE FROM project_workflows WHERE id = ${sqlLit(PROJECT_WORKFLOW)};
DELETE FROM workflows WHERE id = ${sqlLit(WORKFLOW)};
DELETE FROM api_keys WHERE id IN ('key_adprobe898', 'key_adprobe898_stale'); -- gitleaks:allow
DELETE FROM api_usage_logs WHERE id = 'aul_adprobe898'; -- gitleaks:allow
DELETE FROM user_datasheet_extractions WHERE id = 'ude_adprobe898';
DELETE FROM org_invitations WHERE id = 'oi_adprobe898';
DELETE FROM pdf_downloads WHERE id = 98989801;
DELETE FROM usage_events WHERE id = 'ue_adprobe898_p';
DELETE FROM project_contexts WHERE id IN (
  ${sqlLit(SEALED_PROJECT)}, ${sqlLit(EXPOSED_PROJECT)}, ${sqlLit(BUSINESS_PROJECT)}, ${sqlLit(O_PROJECT)});
DELETE FROM memberships WHERE user_id IN (
  ${sqlLit(OP)}, ${sqlLit(USER)}, ${TARGET_LITERAL}, ${sqlLit(OTHER)}, ${sqlLit(STALE)});
DELETE FROM organisations WHERE id IN (
  ${sqlLit(P)}, ${sqlLit(O_PERSONAL)}, ${sqlLit(B)}, ${sqlLit(VENDOR)}, ${sqlLit(STALE_ORG)});
DELETE FROM user_sessions WHERE user_id IN (
  ${sqlLit(OP)}, ${sqlLit(USER)}, ${TARGET_LITERAL}, ${sqlLit(STALE)});
DELETE FROM users WHERE id IN (
  ${sqlLit(OP)}, ${sqlLit(USER)}, ${TARGET_LITERAL}, ${sqlLit(OTHER)}, ${sqlLit(STALE)});`);
}

async function seed(): Promise<void> {
  cleanup();
  const event1 = '{"adprobe898":1}';
  const event2 = '{"adprobe898":2}';
  const hash1 = await computeEventHash(null, event1);
  const hash2 = await computeEventHash(hash1, event2);

  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '898', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER)}, ${sqlLit(USER_EMAIL)}, 'example.test', 'personal', 'RA', '898', 'active', 'ebatt', 'user'),
  (${TARGET_LITERAL}, ${TARGET_EMAIL_LITERAL}, 'example.test', 'personal', 'Target', 'Person', 'active', 'ebatt', 'user'),
  (${sqlLit(OTHER)}, ${sqlLit(OTHER_EMAIL)}, 'example.test', 'personal', 'Other', 'Person', 'active', 'ebatt', 'user'),
  (${sqlLit(STALE)}, ${sqlLit(STALE_EMAIL)}, 'example.test', 'personal', 'Stale', 'Person', 'active', 'ebatt', 'user');

INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(P)}, ${sqlLit(`u-${TARGET}`)}, 'personal', 'P Personal', ${TARGET_LITERAL}),
  (${sqlLit(O_PERSONAL)}, ${sqlLit(`u-${OTHER}`)}, 'personal', 'O Personal', ${sqlLit(OTHER)}),
  (${sqlLit(STALE_ORG)}, ${sqlLit(`u-${STALE}`)}, 'personal', 'Stale Personal', ${sqlLit(STALE)}),
  (${sqlLit(B)}, 'adprobe898-business', 'business', 'B Business', NULL),
  (${sqlLit(VENDOR)}, 'adprobe898-vendor', 'business', 'Vendor Business', NULL);

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${TARGET_LITERAL}, ${sqlLit(P)}, 'owner', 'all', 1, 'signup'),
  (${TARGET_LITERAL}, ${sqlLit(B)}, 'member', 'all', 0, 'invitation'),
  (${sqlLit(OTHER)}, ${sqlLit(B)}, 'owner', 'all', 1, 'signup'),
  (${sqlLit(OTHER)}, ${sqlLit(O_PERSONAL)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(TARGET_SESSION)}, ${TARGET_LITERAL}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(USER_SESSION)}, ${sqlLit(USER)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(STALE_SESSION)}, ${sqlLit(STALE)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO projects (id, user_id, name) VALUES (${sqlLit(LEGACY_PROJECT)}, ${TARGET_LITERAL}, 'RA 898 legacy');
INSERT INTO project_workflows (id, user_id) VALUES (${sqlLit(PROJECT_WORKFLOW)}, ${TARGET_LITERAL});
INSERT INTO workflows (id, project_id, tenant_id, user_id)
VALUES (${sqlLit(WORKFLOW)}, ${sqlLit(LEGACY_PROJECT)}, 'ebatt', ${TARGET_LITERAL});
INSERT INTO approvals (id, workflow_id, phase, requested_by)
VALUES ('apr_adprobe898', ${sqlLit(WORKFLOW)}, 'load-profile', ${TARGET_LITERAL});
INSERT INTO design_results (workflow_id, phase, result_json)
VALUES (${sqlLit(WORKFLOW)}, 'load-profile', '{}');
INSERT INTO phase_history (workflow_id, phase, from_status, to_status, actor)
VALUES (${sqlLit(WORKFLOW)}, 'load-profile', 'a', 'b', ${TARGET_LITERAL});
INSERT INTO package_jobs (id, project_id, package_type, created_by)
VALUES ('pj_adprobe898', ${sqlLit(PROJECT_WORKFLOW)}, 'SINGLE_DOC', ${TARGET_LITERAL});

INSERT INTO project_contexts (id, user_id, name, org_id) VALUES
  (${sqlLit(SEALED_PROJECT)}, ${TARGET_LITERAL}, 'Sealed project', ${sqlLit(P)}),
  (${sqlLit(EXPOSED_PROJECT)}, ${TARGET_LITERAL}, 'Exposed project', ${sqlLit(P)}),
  (${sqlLit(BUSINESS_PROJECT)}, ${TARGET_LITERAL}, 'Business project', ${sqlLit(B)}),
  (${sqlLit(O_PROJECT)}, ${sqlLit(OTHER)}, 'O project', ${sqlLit(O_PERSONAL)});

INSERT INTO project_document_uploads
  (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
VALUES ('pdu_adprobe898_sealed', ${TARGET_LITERAL}, 'sealed.pdf', 'pdf', 'project-docs/${TARGET}/sealed.pdf', 10, ${sqlLit(SEALED_PROJECT)}, ${sqlLit(P)});
INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES ('dr_adprobe898_sealed', ${sqlLit(SEALED_PROJECT)}, 'AD-898-001', 'Sealed doc', 'TECHNICAL_DOCS', ${TARGET_LITERAL}, ${sqlLit(P)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES ('dv_adprobe898_sealed', 'dr_adprobe898_sealed', 1, 'sha_sealed', 'r2/ad/dv', 10, 'sealed.pdf', 'pdf', ${TARGET_LITERAL});
INSERT INTO design_packages (id, project_id, package_type, created_by)
VALUES ('dp_adprobe898', ${sqlLit(SEALED_PROJECT)}, 'WORKFLOW_OUTPUT', ${TARGET_LITERAL});
INSERT INTO design_package_items (id, package_id, doc_id, doc_type, idempotency_key)
VALUES ('dpi_adprobe898', 'dp_adprobe898', 'dr_adprobe898_sealed', 'TECHNICAL_DOCS', 'idem_adprobe898');
INSERT INTO project_knowledge (id, project_id, key, value_text, source)
VALUES ('pk_adprobe898', ${sqlLit(SEALED_PROJECT)}, 'ad.key', 'value', 'manual');
INSERT INTO revision_events (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
VALUES ('re_adprobe898_sealed', ${sqlLit(SEALED_PROJECT)}, 'DOC_CREATED', '{"sealed":1}', ${TARGET_LITERAL}, ${sqlLit(hash1)}, NULL, 1000);
INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id, topology, latitude, seed, input_json)
VALUES ('hs_adprobe898_sealed', ${TARGET_LITERAL}, ${sqlLit(SEALED_PROJECT)}, ${sqlLit(P)}, 1, 0, 1, '{}');
INSERT INTO quote_requests (id, user_id, title, source_type, project_id, org_id, status)
VALUES ('qr_adprobe898_sealed', ${TARGET_LITERAL}, 'Sealed RFQ', 'manual', ${sqlLit(SEALED_PROJECT)}, ${sqlLit(P)}, 'draft');
INSERT INTO package_purchases (id, user_id, workflow_id, project_id)
VALUES (8989101, ${TARGET_LITERAL}, 'wf_adprobe898_opaque', ${sqlLit(SEALED_PROJECT)});
INSERT INTO user_batteries (id, user_id, org_id, model_name, chemistry, nominal_voltage, nominal_capacity_ah)
VALUES ('ub_adprobe898', ${TARGET_LITERAL}, ${sqlLit(P)}, 'AD Battery', 'VRLA', 12, 100);

INSERT INTO threads (id, project_id, thread_type, subject, created_by)
VALUES ('th_adprobe898_exposed', ${sqlLit(EXPOSED_PROJECT)}, 'GENERAL', 'Exposed', ${sqlLit(OTHER)});

INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id, org_id)
VALUES ('dr_adprobe898_business', ${sqlLit(BUSINESS_PROJECT)}, 'AD-898-B01', 'Business doc', 'TECHNICAL_DOCS', ${TARGET_LITERAL}, ${sqlLit(B)});
INSERT INTO doc_versions (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
VALUES ('dv_adprobe898_business', 'dr_adprobe898_business', 1, 'sha_business', 'r2/ad/dvb', 10, 'business.pdf', 'pdf', ${TARGET_LITERAL});
INSERT INTO project_document_uploads
  (id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
VALUES ('pdu_adprobe898_kept', ${TARGET_LITERAL}, ${sqlLit(PROJECT_WORKFLOW)}, 'kept.pdf', 'pdf', 'r2/ad/kept', 10, ${sqlLit(BUSINESS_PROJECT)}, ${sqlLit(B)});
INSERT INTO revision_events (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
VALUES ('re_adprobe898_business_1', ${sqlLit(BUSINESS_PROJECT)}, 'DOC_CREATED', ${sqlLit(event1)}, ${TARGET_LITERAL}, ${sqlLit(hash1)}, NULL, 1000);
INSERT INTO revision_events (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
VALUES ('re_adprobe898_business_2', ${sqlLit(BUSINESS_PROJECT)}, 'VERSION_CREATED', ${sqlLit(event2)}, ${TARGET_EMAIL_LITERAL}, ${sqlLit(hash2)}, ${sqlLit(hash1)}, 2000);
INSERT INTO hybrid_simulations
  (id, user_id, project_context_id, project_workflow_id, org_id, topology, latitude, seed, input_json,
   contact_email, contact_name, contact_company, contact_phone)
VALUES ('hs_adprobe898_business', ${TARGET_LITERAL}, ${sqlLit(BUSINESS_PROJECT)}, ${sqlLit(PROJECT_WORKFLOW)}, ${sqlLit(B)}, 1, 0, 1, '{}',
        ${TARGET_EMAIL_LITERAL}, 'Target Person', 'Company', '+100');
INSERT INTO quote_requests (id, user_id, title, source_type, project_id, org_id, status, buyer_name, buyer_company)
VALUES ('qr_adprobe898_business', ${TARGET_LITERAL}, 'Business RFQ', 'manual', ${sqlLit(BUSINESS_PROJECT)}, ${sqlLit(B)}, 'submitted', 'Target Person', 'Company');
INSERT INTO engineering_charges
  (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status, buyer_note,
   amount_minor, currency, buyer_contact_email)
VALUES ('ec_adprobe898', 'qr_adprobe898_business', 'ebatt', ${sqlLit(VENDOR)}, ${sqlLit(B)}, ${TARGET_LITERAL}, ${sqlLit(CHARGE_STATUS)},
        'Target note', 1000, 'USD', ${TARGET_EMAIL_LITERAL});
INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, at)
VALUES ('ece_adprobe898', 'ec_adprobe898', 'accept', 'buyer', ${TARGET_LITERAL}, 1000, 'USD', '2026-01-01T00:00:00Z');
INSERT INTO pdf_downloads (id, user_id, calculator_type, pdf_tier, calculation_hash, user_agent, download_ip)
VALUES (98989801, ${TARGET_LITERAL}, 'ieee485', 'submission', 'hash_adprobe898', 'UA-adprobe898', '203.0.113.30');
INSERT INTO usage_events (id, kind, tenant_id, org_id, user_id, segment)
VALUES ('ue_adprobe898_p', 'test', 'ebatt', ${sqlLit(P)}, ${TARGET_LITERAL}, 'test');

INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
VALUES ('thread_adprobe898', 'ebatt', ${TARGET_LITERAL}, ${sqlLit(BUSINESS_PROJECT)});
INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json)
VALUES ('msg_adprobe898', 'thread_adprobe898', 0, 'user', '{}');
INSERT INTO ai_thread_checkpoints (id, thread_id, through_turn_index, summary_text, source_turn_count)
VALUES ('ckpt_adprobe898', 'thread_adprobe898', 0, 's', 1);
INSERT INTO ai_message_feedback (id, tenant_id, user_id, thread_id, message_id, vote)
VALUES ('fb_adprobe898', 'ebatt', ${TARGET_LITERAL}, 'thread_adprobe898', 'msg_adprobe898', 1);
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES ('key_adprobe898', 'x', 'ra', 'ebatt', ${TARGET_LITERAL}, 'RA 898');
INSERT INTO api_usage_logs (id, user_id, endpoint, status_code, response_time_ms)
VALUES ('aul_adprobe898', ${TARGET_LITERAL}, '/api/v1/x', 200, 1);
INSERT INTO user_datasheet_extractions (id, user_id, filename)
VALUES ('ude_adprobe898', ${TARGET_LITERAL}, 'f.xlsx');
INSERT INTO org_invitations (id, org_id, email, expires_at)
VALUES ('oi_adprobe898', ${sqlLit(B)}, ${TARGET_EMAIL_LITERAL}, ${sqlLit(FUTURE)});

INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
VALUES (${sqlLit(COHORT)}, 'interview', 'g898', 'RA 898', ${TARGET_LITERAL});
INSERT INTO interview_respondents (id, cohort_id, source, user_id)
VALUES (${sqlLit(RESPONDENT)}, ${sqlLit(COHORT)}, 'operator', ${TARGET_LITERAL});
INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
VALUES (${sqlLit(RESPONSE)}, ${sqlLit(RESPONDENT)}, 'g898', 'v1');
INSERT INTO interview_answers (id, response_id, question_id, question_rev, disposition, source)
VALUES ('ans_adprobe898', ${sqlLit(RESPONSE)}, 'q1', 1, 'answered', 'respondent');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES ('im_adprobe898', ${sqlLit(RESPONSE)}, 1, 'user', 'x');
INSERT INTO interview_reviews (id, response_id, recorded_by)
VALUES ('irv_adprobe898', ${sqlLit(RESPONSE)}, ${TARGET_LITERAL});
INSERT INTO interview_verdicts (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
VALUES ('iv_adprobe898', ${sqlLit(RESPONSE)}, 'h1', 'supported', 'e', ${TARGET_LITERAL});
INSERT INTO interview_artefacts (id, respondent_id, r2_key, file_name, content_type, size_bytes, sha256)
VALUES ('art_adprobe898', ${sqlLit(RESPONDENT)}, 'interview-artefacts/adprobe898-resp/art_adprobe898', 'f.txt', 'text/plain', 1, 'x');
INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
VALUES ('con_adprobe898', ${sqlLit(RESPONDENT)}, 'v1', '[]', 'form');`);
}

const CONTROL_QUERIES: ReadonlyArray<{ table: string; where: string }> = [
  { table: "users", where: `id = ${sqlLit(OTHER)}` },
  { table: "memberships", where: `user_id = ${sqlLit(OTHER)}` },
  { table: "organisations", where: `id IN (${sqlLit(O_PERSONAL)}, ${sqlLit(B)})` },
  { table: "project_contexts", where: `id = ${sqlLit(O_PROJECT)}` },
];

function captureControls(): Array<{ table: string; where: string; rows: unknown[] }> {
  return CONTROL_QUERIES.map(({ table, where }) => ({
    table,
    where,
    rows: rows(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`),
  }));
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
  for (const [table, count] of before) {
    const now = after.get(table);
    if (now !== count) changed.push(`${table} ${count}->${String(now)}`);
  }
  for (const [table, count] of after) {
    if (!before.has(table)) changed.push(`${table} new table with ${count} rows`);
  }
  return changed;
}

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host) return host;
  const missing = preflight();
  if (missing) return missing;
  await seed();
  controlsBefore = captureControls();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const res = await postJson(EXECUTE_PATH("ad_adprobe898_missing"), USER_SESSION, {
    token: "adprobe898-token", emailTyped: USER_EMAIL,
  });
  if (res.status !== 403) return `plain user status ${res.status}, expected 403`;
  if (res.json?.error?.type !== "authorization_error") {
    return `plain user error.type=${String(res.json?.error?.type)}`;
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  const preview = await postJson(PREVIEW_PATH, OP_SESSION, { email: TARGET_EMAIL });
  if (preview.status !== 200) return `preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const result = preview.json?.result as PreviewResult | undefined;
  if (!result?.token) return `preview token=${String(result?.token)}`;
  targetPreview = result;

  const before = snapshotCounts();
  const res = await postJson(EXECUTE_PATH(result.deletionId), OP_SESSION, {
    token: result.token, emailTyped: OTHER_EMAIL,
  }, EXECUTE_TIMEOUT_MS);
  if (res.status !== 422) return `wrong-email status ${res.status}, expected 422`;
  if (errorReason(res) !== "email_mismatch") return `wrong-email reason=${JSON.stringify(errorReason(res))}`;
  if (res.text.includes(TARGET_EMAIL)) return "response echoes the target email";
  if (res.text.includes(TARGET)) return "response echoes the target account id";
  const state = rows(`SELECT account_status AS s FROM users WHERE id = ${TARGET_LITERAL}`);
  if (String(state[0]?.s) !== "active") return `target status=${String(state[0]?.s)} after refusal`;
  const changed = changedTables(before, snapshotCounts());
  return changed.length === 0 ? null : `refusal wrote rows: ${changed.join(", ")}`;
}

async function legC(): Promise<LegVerdict> {
  const preview = await postJson(PREVIEW_PATH, OP_SESSION, { email: STALE_EMAIL });
  if (preview.status !== 200) return `STALE preview status ${preview.status}: ${preview.text.slice(0, 200)}`;
  const result = preview.json?.result as PreviewResult | undefined;
  if (!result?.token) return `STALE preview token=${String(result?.token)}`;

  runSqlite(`INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
    VALUES ('key_adprobe898_stale', 'y', 'ra', 'ebatt', ${sqlLit(STALE)}, 'RA 898 stale')`);

  const res = await postJson(EXECUTE_PATH(result.deletionId), OP_SESSION, {
    token: result.token, emailTyped: STALE_EMAIL,
  }, EXECUTE_TIMEOUT_MS);
  if (res.status !== 409) return `stale execute status ${res.status}, expected 409`;
  if (errorReason(res) !== "preview_stale") return `stale reason=${JSON.stringify(errorReason(res))}`;
  const state = rows(`SELECT account_status AS s FROM users WHERE id = ${sqlLit(STALE)}`);
  if (String(state[0]?.s) !== "active") return `STALE status=${String(state[0]?.s)}`;
  const deletion = rows(`SELECT status FROM account_deletions WHERE id = ${sqlLit(result.deletionId)}`);
  return String(deletion[0]?.status) === "previewed" ? null : `deletion status=${String(deletion[0]?.status)}`;
}

const GONE_ROWS: ReadonlyArray<{ table: string; where: string }> = [
  { table: "ai_threads", where: "id = 'thread_adprobe898'" },
  { table: "ai_messages", where: "id = 'msg_adprobe898'" },
  { table: "ai_thread_checkpoints", where: "id = 'ckpt_adprobe898'" },
  { table: "ai_message_feedback", where: "id = 'fb_adprobe898'" },
  { table: "api_keys", where: "id = 'key_adprobe898'" },
  { table: "api_usage_logs", where: "id = 'aul_adprobe898'" },
  { table: "user_datasheet_extractions", where: "id = 'ude_adprobe898'" },
  { table: "org_invitations", where: "id = 'oi_adprobe898'" },
  { table: "approvals", where: "id = 'apr_adprobe898'" },
  { table: "package_jobs", where: "id = 'pj_adprobe898'" },
  { table: "phase_history", where: `workflow_id = ${sqlLit(WORKFLOW)}` },
  { table: "design_results", where: `workflow_id = ${sqlLit(WORKFLOW)}` },
  { table: "projects", where: `id = ${sqlLit(LEGACY_PROJECT)}` },
  { table: "workflows", where: `id = ${sqlLit(WORKFLOW)}` },
  { table: "project_workflows", where: `id = ${sqlLit(PROJECT_WORKFLOW)}` },
  { table: "memberships", where: `user_id = ${TARGET_LITERAL}` },
  { table: "user_sessions", where: `user_id = ${TARGET_LITERAL}` },
  { table: "interview_answers", where: "id = 'ans_adprobe898'" },
  { table: "interview_messages", where: "id = 'im_adprobe898'" },
  { table: "interview_reviews", where: "id = 'irv_adprobe898'" },
  { table: "interview_verdicts", where: "id = 'iv_adprobe898'" },
  { table: "interview_artefacts", where: "id = 'art_adprobe898'" },
  { table: "interview_consents", where: "id = 'con_adprobe898'" },
  { table: "interview_responses", where: `id = ${sqlLit(RESPONSE)}` },
  { table: "project_contexts", where: `id = ${sqlLit(SEALED_PROJECT)}` },
  { table: "project_document_uploads", where: "id = 'pdu_adprobe898_sealed'" },
  { table: "doc_register", where: "id = 'dr_adprobe898_sealed'" },
  { table: "doc_versions", where: "id = 'dv_adprobe898_sealed'" },
  { table: "design_packages", where: "id = 'dp_adprobe898'" },
  { table: "design_package_items", where: "id = 'dpi_adprobe898'" },
  { table: "project_knowledge", where: "id = 'pk_adprobe898'" },
  { table: "revision_events", where: `project_id = ${sqlLit(SEALED_PROJECT)}` },
  { table: "hybrid_simulations", where: "id = 'hs_adprobe898_sealed'" },
  { table: "quote_requests", where: "id = 'qr_adprobe898_sealed'" },
];

async function legD(): Promise<LegVerdict> {
  const preview = targetPreview;
  if (!preview?.token) return "no 898b preview to execute";
  const res = await postJson(EXECUTE_PATH(preview.deletionId), OP_SESSION, {
    token: preview.token, emailTyped: TARGET_EMAIL,
  }, EXECUTE_TIMEOUT_MS);
  if (res.status !== 200) return `execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as ExecuteResult | undefined;
  if (!result) return "execute response has no result";
  if (result.status !== "complete") return `result.status=${result.status}`;
  if (result.r2Pending !== 0) return `result.r2Pending=${String(result.r2Pending)}`;
  if (result.alreadyExecuted !== false) return `alreadyExecuted=${String(result.alreadyExecuted)}`;
  if (JSON.stringify(result.counts) !== JSON.stringify(preview.counts)) {
    return `counts ${JSON.stringify(result.counts)} != preview ${JSON.stringify(preview.counts)}`;
  }

  const expectedMail = `deleted-${preview.deletionId}@deleted.invalid`;
  const user = rows(`SELECT email, first_name, account_status FROM users WHERE id = ${TARGET_LITERAL}`)[0];
  if (String(user?.email) !== expectedMail) return `tombstone email=${String(user?.email)}`;
  if (user?.first_name !== null) return `first_name=${String(user?.first_name)}`;
  if (String(user?.account_status) !== "deleted") return `account_status=${String(user?.account_status)}`;

  for (const check of GONE_ROWS) {
    const n = Number(scalar(`SELECT COUNT(*) AS n FROM ${check.table} WHERE ${check.where}`) ?? 0);
    if (n !== 0) return `${check.table} still has ${n} row(s) at ${check.where}`;
  }

  // A non-registration respondent is withdrawn and detached from the account, not deleted.
  const respondent = rows(`SELECT status, user_id FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT)}`)[0];
  if (String(respondent?.status) !== "withdrawn") return `respondent status=${String(respondent?.status)}`;
  if (respondent?.user_id !== null) return `respondent user_id=${String(respondent?.user_id)}`;

  const hs = rows("SELECT contact_email FROM hybrid_simulations WHERE id = 'hs_adprobe898_business'")[0];
  if (hs?.contact_email !== null) return `hybrid contact_email=${String(hs?.contact_email)}`;
  const qr = rows("SELECT buyer_name FROM quote_requests WHERE id = 'qr_adprobe898_business'")[0];
  if (String(qr?.buyer_name) !== "Deleted account") return `quote buyer_name=${String(qr?.buyer_name)}`;
  const pdf = rows("SELECT user_agent FROM pdf_downloads WHERE id = 98989801")[0];
  if (pdf?.user_agent !== null) return `pdf user_agent=${String(pdf?.user_agent)}`;
  const usage = rows("SELECT user_id, org_id FROM usage_events WHERE id = 'ue_adprobe898_p'")[0];
  if (usage?.user_id !== null || usage?.org_id !== null) {
    return `usage user_id=${String(usage?.user_id)} org_id=${String(usage?.org_id)}`;
  }
  const charge = rows("SELECT buyer_contact_email, buyer_note, status FROM engineering_charges WHERE id = 'ec_adprobe898'")[0];
  if (charge?.buyer_contact_email !== null || charge?.buyer_note !== null) return "charge buyer columns not scrubbed";
  if (String(charge?.status) !== CHARGE_STATUS) return `charge status=${String(charge?.status)}`;
  const org = rows(`SELECT status FROM organisations WHERE id = ${sqlLit(P)}`)[0];
  if (String(org?.status) !== "suspended") return `P status=${String(org?.status)}`;
  const exposed = rows(`SELECT name, location_json FROM project_contexts WHERE id = ${sqlLit(EXPOSED_PROJECT)}`)[0];
  if (String(exposed?.name) !== "Deleted project") return `exposed name=${String(exposed?.name)}`;
  if (String(exposed?.location_json) !== DEFAULT_LOCATION) return "exposed location was not reset";
  const deletion = rows(`SELECT status FROM account_deletions WHERE id = ${sqlLit(preview.deletionId)}`)[0];
  if (String(deletion?.status) !== "complete") return `deletion status=${String(deletion?.status)}`;
  const pendingRows = Number(scalar(
    `SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ${sqlLit(preview.deletionId)}`,
  ) ?? 0);
  if (pendingRows !== 0) return `deletion still has ${pendingRows} pending row(s)`;

  postExecuteSnapshot = snapshotCounts();
  targetRowAfter = JSON.stringify(rows(`SELECT * FROM users WHERE id = ${TARGET_LITERAL}`));
  return null;
}

async function legE(): Promise<LegVerdict> {
  const preview = targetPreview;
  if (!preview) return "no preview";
  const events = rows(`SELECT id, payload, actor_id, event_hash, prev_event_hash, created_at
    FROM revision_events WHERE project_id = ${sqlLit(BUSINESS_PROJECT)} ORDER BY created_at ASC`);
  if (events.length !== 2) return `business events=${events.length}, expected 2`;
  const [first, second] = events;
  const mail = `deleted-${preview.deletionId}@deleted.invalid`;
  if (String(first.actor_id) !== TARGET) return `event1 actor=${String(first.actor_id)}`;
  if (String(second.actor_id) !== mail) return `event2 actor=${String(second.actor_id)}`;
  const hash1 = await computeEventHash(null, String(first.payload));
  if (hash1 !== String(first.event_hash)) return "event1 hash does not recompute";
  if (first.prev_event_hash !== null) return "event1 prev hash is not NULL";
  const hash2 = await computeEventHash(hash1, String(second.payload));
  if (hash2 !== String(second.event_hash)) return "event2 hash does not recompute";
  if (String(second.prev_event_hash) !== hash1) return "event2 prev hash is not event1's hash";
  return null;
}

async function legF(): Promise<LegVerdict> {
  const after = captureControls();
  if (JSON.stringify(after) !== JSON.stringify(controlsBefore)) {
    return "the second account's control rows changed";
  }
  return null;
}

async function legG(): Promise<LegVerdict> {
  const preview = targetPreview;
  if (!preview?.token) return "no 898b preview to repeat";
  const res = await postJson(EXECUTE_PATH(preview.deletionId), OP_SESSION, {
    token: preview.token, emailTyped: TARGET_EMAIL,
  }, EXECUTE_TIMEOUT_MS);
  if (res.status !== 200) return `repeat status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as ExecuteResult | undefined;
  if (!result) return "repeat response has no result";
  if (result.status !== "complete") return `repeat status=${result.status}`;
  if (result.r2Pending !== 0) return `repeat r2Pending=${String(result.r2Pending)}`;
  if (result.alreadyExecuted !== true) return `alreadyExecuted=${String(result.alreadyExecuted)}`;
  if (JSON.stringify(result.counts) !== JSON.stringify(preview.counts)) return "repeat counts differ";
  const changed = changedTables(postExecuteSnapshot, snapshotCounts());
  if (changed.length > 0) return `repeat wrote rows: ${changed.join(", ")}`;
  const rowAfter = JSON.stringify(rows(`SELECT * FROM users WHERE id = ${TARGET_LITERAL}`));
  return rowAfter === targetRowAfter ? null : "the target users row changed on repeat";
}

async function legH(): Promise<LegVerdict> {
  const res = await request(AUTH_CHECK_PATH, { headers: { cookie: cookie(TARGET_SESSION) } });
  if (res.status !== 200) return `auth check status ${res.status}`;
  const authenticated = res.json?.authenticated;
  return authenticated === false ? null : `authenticated=${String(authenticated)}`;
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-execute.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-898 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      await seed();
      cleanup();
      console.log("EBATT-898 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-898 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }

  try {
    await probe.leg("898setup", setupLeg);
    await probe.leg("898a", legA);
    await probe.leg("898b", legB);
    await probe.leg("898c", legC);
    await probe.leg("898d", legD);
    await probe.leg("898e", legE);
    await probe.leg("898f", legF);
    await probe.leg("898g", legG);
    await probe.leg("898h", legH);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-898 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-898 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
