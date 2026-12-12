/**
 * EBATT-720 Sprint 3 §8.A Runtime Acceptance — interview withdrawal on a real Workers preview
 * (SPEC §8.A, PRD §7.7), plus EBATT-742 Sprint 1's withdrawn-details legs RA-742a/b.
 * Browser-free, model-free and email-free.
 *
 * Run against `npm run preview:local -- --port 8788` (BASE_URL defaults to http://localhost:8788)
 * whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-withdrawal
 *
 * Seeds four users with sessions (two invited respondents, a super_admin operator and an admin
 * operator), one invited A4 cohort and its gate confirmation, two `sent` invitations and both
 * respondents' rows directly in local D1, then deletes every row it inserted in `finally`. The
 * builder can check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`; it prints
 * `EBATT-720 seed ok` and exits 0.
 *
 * Legs (each prints `PASS  RA-720x` / `FAIL  RA-720x`; exit 1 on any FAIL, on zero legs, or on a
 * leftover fixture it will not delete). RA-720k runs FIRST: it needs R2 before RA-720j withdraws it.
 *   RA-720k  POST /me as R2 with a valid start body → 409 already_started; R2 still one response.
 *   RA-720a  POST /me/withdraw as R1 with body {} → 400 invalid_body; R1 still has 3 answers.
 *   RA-720b  the withdrawRequest() request with Host KERERU_HOST → 404; D1 unchanged.
 *   RA-720c  withdrawRequest() as R1 → 200 with the exact deleted counts and invitationWithdrawn.
 *   RA-720d  D1: 0 rows for R1 in answers, messages, reviews, verdicts, responses and consents.
 *   RA-720e  D1: R1's tombstone (7 profile columns and user_id NULL, status withdrawn), stamp
 *            equal to RA-720c's, cohort/source kept, the users row still present.
 *   RA-720f  D1: R1's invitation is withdrawn and keeps its address.
 *   RA-720g  withdrawRequest() again, then meRequest(), as R1 → both 404 invitation_not_found.
 *   RA-742a  meRequest() as R1 → 404 with withdrawn true, the tombstone stamp, 0 pending files and
 *            the caller's own address (EBATT-742 Sprint 1).
 *   RA-720h  the operator route for R1 without a cookie → 401; as an admin → 403; email unchanged.
 *   RA-720i  the same request as the super_admin → 200 withdrawal null, contactErased true; the
 *            invitation's email, person_name and organisation_name are NULL.
 *   RA-742b  meRequest() as R1 after the contact erase → the plain 404, no `withdrawn` key
 *            (EBATT-742 Sprint 1).
 *   RA-720j  the operator route for R2 as the super_admin → 200 with answers 1; R2 tombstoned, its
 *            invitation withdrawn with its address kept; a second call is 409 already_withdrawn.
 *
 * Does NOT prove: the 100 ms SLO (SPEC §7), remote D1, the panel's rendering (component cases 1-11),
 * any R2 object deletion (none exists before IC_S10) or A6's mid-request 404 race (not
 * deterministic). The `Host` leg uses node:http because WHATWG fetch drops an explicit Host header.
 */
import { request as httpRequest } from "node:http";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import {
  meRequest, startRequest, withdrawRequest, type InterviewRequest,
} from "../src/lib/interviews/interview-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const COHORT_ID = "icoh_720ra";
const CONFIRMATION_ID = "igc_720ra";
const INVITATION_R1 = "iinv_720r1";
const INVITATION_R2 = "iinv_720r2";
const RESPONDENT_R1 = "irp_720r1";
const RESPONDENT_R2 = "irp_720r2";
const RESPONSE_R1 = "irs_720r1";
const RESPONSE_R2 = "irs_720r2";
const FIXTURE_EMAILS = "ra720-%@e2e.invalid";
/** A5: every fixture address is `ra720-*@e2e.invalid`; every name, firm and answer is synthetic. */
const R1 = {
  id: "720e0000-0000-4000-8000-000000000001",
  email: "ra720-r1@e2e.invalid",
  sessionId: "720e0000-0000-4000-8000-000000000001e2e720r1",
};
const R2 = {
  id: "720e0000-0000-4000-8000-000000000002",
  email: "ra720-r2@e2e.invalid",
  sessionId: "720e0000-0000-4000-8000-000000000002e2e720r2",
};
const OPS = {
  id: "720e0000-0000-4000-8000-000000000003",
  email: "ra720-ops@e2e.invalid",
  role: "super_admin" as const,
  sessionId: "720e0000-0000-4000-8000-000000000003e2e720ops",
};
const OPA = {
  id: "720e0000-0000-4000-8000-000000000004",
  email: "ra720-opa@e2e.invalid",
  role: "admin" as const,
  sessionId: "720e0000-0000-4000-8000-000000000004e2e720opa",
};
const USERS = [R1, R2, OPS, OPA];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);
/** RA-720c pins the batch's own RETURNING counts, so a no-op or a widened batch fails here. */
const EXPECTED_DELETED = {
  answers: 3, messages: 2, reviews: 1, verdicts: 1, artefactRows: 0, responses: 1, consents: 2,
};

const probe = createProbe("EBATT-720");

let seeded = false;
/** RA-720c's stamp; RA-720e must read the same value out of the tombstone. */
let withdrawalStamp = "";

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
async function send(request: InterviewRequest, cookie?: string): Promise<ApiCall> {
  const headers = new Headers(request.init.headers);
  headers.set("user-agent", "ebatt-ra-720-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (cookie !== undefined) headers.set("cookie", `${COOKIE}=${cookie}`);
  const method = request.init.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${request.path}`, { ...request.init, headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-720 ${method} ${request.path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: WHATWG fetch drops an explicit Host, so this one goes through node:http. */
function hostCall(request: InterviewRequest, cookie: string, host: string): Promise<ApiCall> {
  const method = request.init.method ?? "GET";
  const body = typeof request.init.body === "string" ? request.init.body : undefined;
  const headers: Record<string, string | number> = {
    host, connection: "close", "user-agent": "ebatt-ra-720-probe",
    "x-forwarded-for": "127.0.0.1", cookie: `${COOKIE}=${cookie}`,
  };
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
        `EBATT-720 ${method} ${request.path} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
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

/** R1's responses, the parent of the four per-response child tables. */
const RESPONSES_OF_R1 = `SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_R1)}`;
/** A per-response child table's row count for R1 (table names are literals at every call site). */
const childrenOfR1 = (table: string): number => countOf(
  `SELECT COUNT(*) AS n FROM ${table} WHERE response_id IN (${RESPONSES_OF_R1})`,
);
/** A per-respondent table's row count for R1 (`interview_responses`, `interview_consents`). */
const rowsForR1 = (table: string): number => countOf(
  `SELECT COUNT(*) AS n FROM ${table} WHERE respondent_id = ${sqlLit(RESPONDENT_R1)}`,
);
/** The R1 respondent id, read from D1 so the probe never hard-codes what it did not seed. */
const respondentId = (invitationId: string): string =>
  valueOf(`SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(invitationId)}`);

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  const responses = `SELECT id FROM interview_responses
    WHERE respondent_id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_reviews WHERE response_id IN (${responses});
DELETE FROM interview_verdicts WHERE response_id IN (${responses});
DELETE FROM interview_artefacts
 WHERE respondent_id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])});
DELETE FROM interview_responses WHERE respondent_id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])});
DELETE FROM interview_consents WHERE respondent_id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])});
DELETE FROM interview_respondents
 WHERE invitation_id IN (${idList([INVITATION_R1, INVITATION_R2])});
DELETE FROM interview_invitations
 WHERE id IN (${idList([INVITATION_R1, INVITATION_R2])}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM memberships WHERE user_id IN (${idList(USER_IDS)});
DELETE FROM user_sessions
 WHERE id IN (${idList(SESSION_IDS)}) OR user_id IN (${idList(USER_IDS)});
DELETE FROM users
 WHERE id IN (${idList(USER_IDS)}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The fixture rows, in FK order: users → sessions/memberships → cohort chain → both respondents. */
function seed(): void {
  const userRows = USERS.map((user) => {
    const role: string = "role" in user ? String(user.role) : "user";
    const lastName = user === R1 ? "720r1" : user === R2 ? "720r2" : user === OPS ? "720ops" : "720opa";
    return `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid', 'business', 'RA', ${sqlLit(lastName)},
      'active', 'ebatt', ${sqlLit(role)})`;
  }).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
      '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const staffRows = [OPS, OPA].map((operator) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source) VALUES (${sqlLit(operator.id)}, 'org_ebatt', 'owner', 'operator');`)
    .join("\n");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userRows};
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionRows};
${staffRows}
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-720 RA cohort', 0, 'open', ${sqlLit(OPS.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(OPS.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES
  (${sqlLit(INVITATION_R1)}, ${sqlLit(COHORT_ID)}, ${sqlLit(R1.email)},
   'RA 720 Respondent One', 'RA 720 Synthetic Firm', 'installer', 'sent',
   ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)}),
  (${sqlLit(INVITATION_R2)}, ${sqlLit(COHORT_ID)}, ${sqlLit(R2.email)},
   'RA 720 Respondent Two', 'RA 720 Synthetic Firm', 'installer', 'sent',
   ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, sector_other, status)
VALUES
  (${sqlLit(RESPONDENT_R1)}, ${sqlLit(INVITATION_R1)}, ${sqlLit(COHORT_ID)}, 'invitation',
   ${sqlLit(R1.id)}, ${sqlLit(R1.email)}, 'RA 720 Respondent One', 'RA 720 Synthetic Firm',
   'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'RA synthetic sector', 'active'),
  (${sqlLit(RESPONDENT_R2)}, ${sqlLit(INVITATION_R2)}, ${sqlLit(COHORT_ID)}, 'invitation',
   ${sqlLit(R2.id)}, ${sqlLit(R2.email)}, 'RA 720 Respondent Two', 'RA 720 Synthetic Firm',
   'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'RA synthetic sector', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES
  ('ico_720r1a', ${sqlLit(RESPONDENT_R1)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   '["form"]', 'self', datetime('now')),
  ('ico_720r1b', ${sqlLit(RESPONDENT_R1)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   '["form"]', 'self', NULL),
  ('ico_720r2a', ${sqlLit(RESPONDENT_R2)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   '["form"]', 'self', NULL);
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, mode, status)
VALUES
  (${sqlLit(RESPONSE_R1)}, ${sqlLit(RESPONDENT_R1)}, 'A4', 'A4@2', 'form', 'in_progress'),
  (${sqlLit(RESPONSE_R2)}, ${sqlLit(RESPONDENT_R2)}, 'A4', 'A4@2', 'form', 'in_progress');
INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES
  ('ians_720r1a', ${sqlLit(RESPONSE_R1)}, 'A4.01', 1, 'answered', 'RA synthetic answer 1', 'form'),
  ('ians_720r1b', ${sqlLit(RESPONSE_R1)}, 'A4.02', 1, 'answered', 'RA synthetic answer 2', 'form'),
  ('ians_720r1c', ${sqlLit(RESPONSE_R1)}, 'A4.03', 1, 'answered', 'RA synthetic answer 3', 'form'),
  ('ians_720r2a', ${sqlLit(RESPONSE_R2)}, 'A4.01', 1, 'answered', 'RA synthetic answer 1', 'form');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES
  ('imsg_720r1a', ${sqlLit(RESPONSE_R1)}, 1, 'respondent', 'RA synthetic message 1'),
  ('imsg_720r1b', ${sqlLit(RESPONSE_R1)}, 2, 'interviewer', 'RA synthetic message 2');
INSERT INTO interview_reviews (id, response_id, call_notes, recorded_by)
VALUES ('irev_720r1', ${sqlLit(RESPONSE_R1)}, 'RA synthetic note', ${sqlLit(OPS.id)});
INSERT INTO interview_verdicts
  (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
VALUES ('iver_720r1', ${sqlLit(RESPONSE_R1)}, 'H1', 'supports', 'RA synthetic evidence',
        ${sqlLit(OPS.id)});`);
}

/** Rows a previous run left behind. The probe fails rather than deleting what it may not own. */
function leftoverFixtures(): string[] {
  const checks: { name: string; sql: string }[] = [
    {
      name: "invitations",
      sql: `SELECT id FROM interview_invitations
        WHERE id IN (${idList([INVITATION_R1, INVITATION_R2])})
           OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
    {
      name: "respondents",
      sql: `SELECT id FROM interview_respondents
        WHERE id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])})`,
    },
    { name: "cohorts", sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}` },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}`,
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

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('users', 'user_sessions', 'memberships', 'interview_cohorts',
     'interview_gate_confirmations', 'interview_invitations', 'interview_respondents',
     'interview_consents', 'interview_responses', 'interview_answers')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await send(withdrawRequest());
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous POST ${withdrawRequest().path} answered 404 instead of 401 — the preview was ` +
        "built without this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous POST ${withdrawRequest().path} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-720k (A6): a response in progress refuses a second start with 409 already_started. */
async function legK(): Promise<string | null> {
  const r = await send(startRequest({
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    modes: ["form"],
    sectors: ["solar_hybrid"],
  }), R2.sessionId);
  const responses = countOf(
    `SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_R2)}`,
  );
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "already_started" && responses === 1;
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)}, R2 responses=${responses}`;
}

/** RA-720a: a body without the confirmation is 400 and writes nothing. */
async function legA(): Promise<string | null> {
  const invalid: InterviewRequest = {
    path: withdrawRequest().path,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    },
  };
  const r = await send(invalid, R1.sessionId);
  const answers = childrenOfR1("interview_answers");
  const ok = r.status === HTTP_BAD_REQUEST && codeOf(r) === "invalid_body" && answers === 3;
  return ok ? null : `POST ${r.status} code=${codeOf(r)}, R1 answers=${answers}`;
}

/** RA-720b: a tenant host is 404 before authentication (node:http owns the explicit Host). */
async function legB(): Promise<string | null> {
  const r = await hostCall(withdrawRequest(), R1.sessionId, KERERU_HOST);
  const answers = childrenOfR1("interview_answers");
  const ok = r.status === HTTP_NOT_FOUND && answers === 3;
  return ok ? null
    : `Host ${KERERU_HOST} ${r.status}, R1 answers=${answers}`;
}

/** RA-720c: the withdrawal answers 200 with the batch's exact counts, read from its RETURNING rows. */
async function legC(): Promise<string | null> {
  const r = await send(withdrawRequest(), R1.sessionId);
  const deleted = obj(resultOf(r).deleted);
  const observed = {
    answers: Number(deleted.answers),
    messages: Number(deleted.messages),
    reviews: Number(deleted.reviews),
    verdicts: Number(deleted.verdicts),
    artefactRows: Number(deleted.artefactRows),
    responses: Number(deleted.responses),
    consents: Number(deleted.consents),
  };
  const countsMatch = (Object.keys(EXPECTED_DELETED) as (keyof typeof EXPECTED_DELETED)[])
    .every((key) => observed[key] === EXPECTED_DELETED[key]);
  const stamp = resultOf(r).withdrawnAt;
  if (typeof stamp === "string" && stamp !== "") withdrawalStamp = stamp;
  const ok = r.status === HTTP_OK && countsMatch &&
    Number(resultOf(r).artefactsPendingDeletion) === 0 &&
    resultOf(r).invitationWithdrawn === true &&
    typeof stamp === "string" && stamp !== "" &&
    metadataOf(r).standard === "EBATT-720";
  return ok ? null
    : `POST ${r.status}, deleted=${JSON.stringify(observed)}, ` +
      `pending=${String(resultOf(r).artefactsPendingDeletion)}, ` +
      `invitationWithdrawn=${String(resultOf(r).invitationWithdrawn)}, ` +
      `stamp=${typeof stamp === "string" && stamp !== "" ? "set" : "missing"}, ` +
      `standard=${String(metadataOf(r).standard)}`;
}

/** RA-720d: every row the withdrawal names is gone from D1. */
async function legD(): Promise<string | null> {
  const counts = {
    answers: childrenOfR1("interview_answers"),
    messages: childrenOfR1("interview_messages"),
    reviews: childrenOfR1("interview_reviews"),
    verdicts: childrenOfR1("interview_verdicts"),
    responses: rowsForR1("interview_responses"),
    consents: rowsForR1("interview_consents"),
  };
  const ok = Object.values(counts).every((n) => n === 0);
  return ok ? null : `R1 rows left ${JSON.stringify(counts)}`;
}

/** RA-720e: the respondent row is a tombstone, with the stamp RA-720c reported. */
async function legE(): Promise<string | null> {
  const row = runSqlite(`SELECT withdrawn_at FROM interview_respondents
     WHERE id = ${sqlLit(RESPONDENT_R1)}`)[0];
  const stamp = row === undefined || row.withdrawn_at === null ? "" : String(row.withdrawn_at);
  const tombstone = countOf(`SELECT COUNT(*) AS n FROM interview_respondents
     WHERE id = ${sqlLit(RESPONDENT_R1)} AND status = 'withdrawn'
       AND email IS NULL AND person_name IS NULL AND organisation_name IS NULL
       AND role_title IS NULL AND country IS NULL AND sectors_json IS NULL
       AND sector_other IS NULL AND user_id IS NULL
       AND cohort_id = ${sqlLit(COHORT_ID)} AND source = 'invitation'
       AND withdrawn_at IS NOT NULL`);
  const account = countOf(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(R1.id)}`);
  const ok = tombstone === 1 && account === 1 && withdrawalStamp !== "" && stamp === withdrawalStamp;
  return ok ? null
    : `tombstone=${tombstone}, users row=${account}, ` +
      `stamp=${stamp === "" ? "missing" : "set"}/${withdrawalStamp === "" ? "missing" : "set"}, ` +
      `stamps equal=${stamp === withdrawalStamp}`;
}

/** RA-720f: the invitation is withdrawn and keeps the address as the do-not-recontact marker. */
async function legF(): Promise<string | null> {
  const kept = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE id = ${sqlLit(INVITATION_R1)} AND status = 'withdrawn'
       AND email = ${sqlLit(R1.email)}`);
  return kept === 1 ? null : `invitation status/address rows=${kept}, expected 1`;
}

/** RA-720g: after withdrawal the respondent chain answers 404 for both the write and the read. */
async function legG(): Promise<string | null> {
  const second = await send(withdrawRequest(), R1.sessionId);
  const read = await send(meRequest(), R1.sessionId);
  const ok = second.status === HTTP_NOT_FOUND && codeOf(second) === "invitation_not_found" &&
    read.status === HTTP_NOT_FOUND && codeOf(read) === "invitation_not_found";
  return ok ? null
    : `POST ${second.status}/${codeOf(second)}, GET ${read.status}/${codeOf(read)}, ` +
      `expected 404 invitation_not_found twice`;
}

/**
 * RA-742a (EBATT-742 Sprint 1): the later 404 carries the withdrawal date and the pending count for
 * the address's own session. Fails before Sprint 1: `withdrawn` is absent.
 */
async function leg742A(): Promise<string | null> {
  const r = await send(meRequest(), R1.sessionId);
  const details = detailsOf(r);
  const ok = r.status === HTTP_NOT_FOUND && codeOf(r) === "invitation_not_found" &&
    details.withdrawn === true && withdrawalStamp !== "" && details.withdrawnAt === withdrawalStamp &&
    details.artefactsPendingDeletion === 0 && details.signedInAs === R1.email;
  return ok ? null
    : `GET ${r.status}/${codeOf(r)}, withdrawn=${String(details.withdrawn)}, ` +
      `withdrawnAt=${String(details.withdrawnAt)}/${withdrawalStamp}, ` +
      `pending=${String(details.artefactsPendingDeletion)}, signedInAs matches=${details.signedInAs === R1.email}`;
}

/**
 * RA-742b (EBATT-742 Sprint 1): once the operator erased the contact, the address matches no row,
 * so the 404 keeps the plain details. Fails if the lookup matched on anything but the address.
 */
async function leg742B(): Promise<string | null> {
  const r = await send(meRequest(), R1.sessionId);
  const details = detailsOf(r);
  const ok = r.status === HTTP_NOT_FOUND && codeOf(r) === "invitation_not_found" &&
    !("withdrawn" in details);
  return ok ? null
    : `GET ${r.status}/${codeOf(r)}, has withdrawn key=${"withdrawn" in details}, ` +
      `details keys=${Object.keys(details).join(",") || "(none)"}`;
}

/** The operator route's request; no builder exists because the console is IC_S11/IC_S12. */
function operatorRequest(id: string, erase: boolean): InterviewRequest {
  return {
    path: `/api/v1/admin/interviews/respondents/${id}/withdraw`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(erase ? { confirm: true, eraseContact: true } : { confirm: true }),
    },
  };
}

/** RA-720h: the operator route is a cookie session at super_admin, and nothing weaker. */
async function legH(): Promise<string | null> {
  const id = respondentId(INVITATION_R1);
  if (id === "") return "R1 respondent id not found in D1";
  const anonymous = await send(operatorRequest(id, true));
  const admin = await send(operatorRequest(id, true), OPA.sessionId);
  const kept = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE id = ${sqlLit(INVITATION_R1)} AND email = ${sqlLit(R1.email)}`);
  const ok = anonymous.status === HTTP_UNAUTHORIZED && admin.status === HTTP_FORBIDDEN && kept === 1;
  return ok ? null
    : `no cookie ${anonymous.status}, admin ${admin.status}, address rows=${kept}, ` +
      `expected 401 then 403 and 1`;
}

/** RA-720i: erase-contact on an already withdrawn respondent reports no withdrawal and erases. */
async function legI(): Promise<string | null> {
  const id = respondentId(INVITATION_R1);
  if (id === "") return "R1 respondent id not found in D1";
  const r = await send(operatorRequest(id, true), OPS.sessionId);
  const erased = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE id = ${sqlLit(INVITATION_R1)} AND status = 'withdrawn'
       AND email IS NULL AND person_name IS NULL AND organisation_name IS NULL`);
  const ok = r.status === HTTP_OK && resultOf(r).withdrawal === null &&
    resultOf(r).contactErased === true && erased === 1 &&
    resultOf(r).respondentId === id;
  return ok ? null
    : `POST ${r.status}, withdrawal=${String(resultOf(r).withdrawal)}, ` +
      `contactErased=${String(resultOf(r).contactErased)}, erased rows=${erased}`;
}

/** RA-720j: the operator withdraws R2 (one answer), keeps its address, and a repeat is 409. */
async function legJ(): Promise<string | null> {
  const id = respondentId(INVITATION_R2);
  if (id === "") return "R2 respondent id not found in D1";
  const first = await send(operatorRequest(id, false), OPS.sessionId);
  const withdrawal = obj(resultOf(first).withdrawal);
  const answers = Number(obj(withdrawal.deleted).answers);
  const tombstone = countOf(`SELECT COUNT(*) AS n FROM interview_respondents
     WHERE id = ${sqlLit(RESPONDENT_R2)} AND status = 'withdrawn'
       AND email IS NULL AND person_name IS NULL AND organisation_name IS NULL
       AND user_id IS NULL`);
  const invitation = countOf(`SELECT COUNT(*) AS n FROM interview_invitations
     WHERE id = ${sqlLit(INVITATION_R2)} AND status = 'withdrawn'
       AND email = ${sqlLit(R2.email)}`);
  const second = await send(operatorRequest(id, false), OPS.sessionId);
  const ok = first.status === HTTP_OK && answers === 1 && tombstone === 1 && invitation === 1 &&
    second.status === HTTP_CONFLICT && codeOf(second) === "already_withdrawn";
  return ok ? null
    : `POST ${first.status} answers=${answers}, tombstone=${tombstone}, invitation=${invitation}, ` +
      `second=${second.status}/${codeOf(second)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-720 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "720-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-720 seeded ${R1.email} / ${R2.email}; BASE_URL=${BASE_URL}`);
      // RA-720k first: RA-720j withdraws R2, after which the start refusal would change kind.
      await probe.leg("720k", legK);
      await probe.leg("720a", legA);
      await probe.leg("720b", legB);
      await probe.leg("720c", legC);
      await probe.leg("720d", legD);
      await probe.leg("720e", legE);
      await probe.leg("720f", legF);
      await probe.leg("720g", legG);
      await probe.leg("742a", leg742A);
      await probe.leg("720h", legH);
      await probe.leg("720i", legI);
      await probe.leg("742b", leg742B);
      await probe.leg("720j", legJ);
    }
  } catch (error) {
    probe.fail("720-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-withdrawal.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-720 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
