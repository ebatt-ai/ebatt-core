/**
 * EBATT-727 Sprint 4 §8.A Runtime Acceptance — interview artefact upload, list, delete and the
 * operator download on a real Workers preview (SPEC §8.A, PRD §7.9, §7.10). Browser-free,
 * model-free and email-free.
 *
 * Run against `npm run preview:local -- --port 8788` (BASE_URL defaults to http://localhost:8788)
 * whose local D1 is migrated through the newest migration:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- interview-artefacts
 *
 * Seeds five users with sessions (three invited respondents, one `admin` operator-org member and one
 * `admin` outside it), one open invited A4 cohort with its gate confirmation, three `sent`
 * invitations, R1's and R2's respondent rows, their consents (R1 `["form","upload"]`, R2 `["form"]`)
 * and one in-progress A4@2 response each, directly in local D1; R3 has only the sent invitation.
 * Deletes every row and local R2 object it owns in `finally`. `PROBE_SEED_ONLY=1` seeds, prints
 * `EBATT-727 seed ok` and exits 0.
 *
 * Every request body is built by `artefactUploadRequest`, `artefactsRequest`, `artefactDeleteRequest`
 * or `withdrawRequest` from interview-api.ts. R4-1 (plan S4.7): an upload's `FormData` is serialised
 * once through `new Request(...)` + `arrayBuffer()` and sent with its own content-type and an
 * explicit content-length — the plan's fallback, applied unconditionally so a Node `fetch` that
 * frames multipart as chunked cannot turn every upload into a 411.
 *
 * Legs (each prints `PASS  RA-727x` / `FAIL  RA-727x`; exit 1 on any FAIL or zero legs):
 *   RA-727a  R1 uploads a 2 KB PDF at A4.03 → 201 stored; the D1 row's key, response, sha256, type.
 *   RA-727b  R1 uploads 20 MiB + 1 byte → 413 file_too_large; R1 still has one row.
 *   RA-727c  `page.html`/text/html → 415, and the same bytes as fake.pdf → 415; still one row.
 *   RA-727d  R2 (form only) uploads → 403 upload_not_consented; its GET → 403; zero rows.
 *   RA-727e  R1's GET → 200, one file, no `r2Key`, `asked` holding A4's line.
 *   RA-727f  OPS downloads RA-727a's id → 200, the uploaded bytes, no-store, attachment.
 *   RA-727g  no cookie → 401; R1 → 403; NOP → 403; a Kereru Power Host → 404 (download and R1's GET).
 *   RA-727h  the same bytes are readable from local R2 through `wrangler r2 object get --local`.
 *   RA-727i  a CSV upload → 201, DELETE → 200 deleted, and its row, download and object are gone.
 *   RA-727j  R1's withdrawal → 200 with artefactRows 1 and none pending; the download, the row and
 *            the object are gone.
 *   RA-727k  R3 is offered upload, starts with it (the consent stores it) and lists no files.
 *
 * Does NOT prove: remote R2, the 100 ms SLO (SPEC §7), the panel's rendering (component tests only),
 * A9's retry against a real R2 refusal (local R2 accepts every delete), or a browser's own
 * multipart framing (A11(h)).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../src/lib/interviews/content/gate-checklists";
import {
  artefactDeleteRequest, artefactUploadRequest, artefactsRequest, meRequest, startBody,
  startRequest, withdrawRequest,
  type InterviewRequest,
} from "../src/lib/interviews/interview-api";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
/** A 20 MiB upload and each `wrangler r2` subprocess get more room than a JSON call. */
const UPLOAD_TIMEOUT_MS = 120_000;
const R2_TIMEOUT_MS = 120_000;
const BASE = new URL(BASE_URL);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const R2_BUCKET = "ebatt-project-docs";
const R2_CONFIG = "wrangler.jsonc";
const INTERVIEW_ARTEFACTS_PREFIX = "interview-artefacts/";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_LARGE = 413;
const HTTP_UNSUPPORTED = 415;

const COHORT_ID = "icoh_727ra";
const CONFIRMATION_ID = "igc_727ra";
const INVITATION_R1 = "iinv_727r1";
const INVITATION_R2 = "iinv_727r2";
const INVITATION_R3 = "iinv_727r3";
const RESPONDENT_R1 = "irp_727r1";
const RESPONDENT_R2 = "irp_727r2";
const RESPONSE_R1 = "irs_727r1";
const RESPONSE_R2 = "irs_727r2";
const FIXTURE_EMAILS = "ra727-%@e2e.invalid";
/** A8: every fixture address is `ra727-*@e2e.invalid`; every file, name and text is synthetic. */
const R1 = {
  id: "727e0000-0000-4000-8000-000000000001",
  email: "ra727-r1@e2e.invalid",
  role: "user" as const,
  sessionId: "727e0000-0000-4000-8000-000000000001e2e727r1",
};
const R2 = {
  id: "727e0000-0000-4000-8000-000000000002",
  email: "ra727-r2@e2e.invalid",
  role: "user" as const,
  sessionId: "727e0000-0000-4000-8000-000000000002e2e727r2",
};
const OPS = {
  id: "727e0000-0000-4000-8000-000000000003",
  email: "ra727-ops@e2e.invalid",
  role: "admin" as const,
  sessionId: "727e0000-0000-4000-8000-000000000003e2e727ops",
};
/** An `admin` with no operator-org membership: the guard's negative half (RA-727g). */
const NOP = {
  id: "727e0000-0000-4000-8000-000000000004",
  email: "ra727-nop@e2e.invalid",
  role: "admin" as const,
  sessionId: "727e0000-0000-4000-8000-000000000004e2e727nop",
};
/** A third invited respondent (RA-727k): no respondent, consent or response row is seeded. */
const R3 = {
  id: "727e0000-0000-4000-8000-000000000005",
  email: "ra727-r3@e2e.invalid",
  role: "user" as const,
  sessionId: "727e0000-0000-4000-8000-000000000005e2e727r3",
};
const USERS = [R1, R2, R3, OPS, NOP];
const USER_IDS = USERS.map((user) => user.id);
const SESSION_IDS = USERS.map((user) => user.sessionId);
/** The one operator-org member; NOP deliberately has no row. */
const STAFF = [OPS];
const MAX_BYTES = 20 * 1024 * 1024;

const probe = createProbe("EBATT-727");

let seeded = false;
/** Keys whose local object cleanup must delete, read from D1 before the withdrawal leg (A8). */
const r2Keys = new Set<string>();
let pdfArtefactId = "";
let pdfKey = "";

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
  headers: Headers;
  rawBody: Uint8Array;
}

/** Parse a JSON body; a non-JSON body stays null so a leg can report the raw outcome only. */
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
async function send(
  request: InterviewRequest, cookie?: string, timeoutMs: number = TIMEOUT_MS,
): Promise<ApiCall> {
  const headers = new Headers(request.init.headers);
  headers.set("user-agent", "ebatt-ra-727-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (cookie !== undefined) headers.set("cookie", `${COOKIE}=${cookie}`);
  let body = request.init.body as BodyInit | undefined;
  if (body instanceof FormData) {
    // R4-1: serialise the builder's own FormData and declare its exact length.
    const serialised = new Request(`${BASE_URL}${request.path}`, { method: "POST", body });
    headers.set("content-type", serialised.headers.get("content-type") ?? "");
    body = new Uint8Array(await serialised.arrayBuffer());
    headers.set("content-length", String((body as Uint8Array).byteLength));
  }
  const method = request.init.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${request.path}`, { ...request.init, headers, body }, {
    timeoutMs, label: `EBATT-727 ${method} ${request.path}`,
  });
  return {
    status: res.status, json: parseJson(res.text), text: res.text,
    headers: res.headers, rawBody: res.rawBody,
  };
}

/** The Host legs: WHATWG fetch drops an explicit Host, so these go through node:http. */
function hostGet(path: string, cookie: string | undefined, host: string): Promise<ApiCall> {
  const headers: Record<string, string> = {
    host, connection: "close", "user-agent": "ebatt-ra-727-probe", "x-forwarded-for": "127.0.0.1",
  };
  if (cookie !== undefined) headers.cookie = `${COOKIE}=${cookie}`;
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path, method: "GET", headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString("utf8");
        resolve({
          status: res.statusCode ?? 0, json: parseJson(text), text,
          headers: new Headers(), rawBody: new Uint8Array(raw),
        });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-727 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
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

const artefactRowsOfR1 = (): number => countOf(
  `SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT_R1)}`,
);

/** `ArrayBuffer`-backed bytes, the shape `Blob`, `Request` and `crypto.subtle.digest` accept. */
type Bytes = Uint8Array<ArrayBuffer>;

const downloadPath = (id: string): string =>
  `/api/v1/admin/interviews/artefacts/${id}/download`;

const downloadRequest = (id: string): InterviewRequest => ({
  path: downloadPath(id), init: { method: "GET" },
});

/** Deterministic bytes: `%PDF-` header, then ASCII padding to `size`. */
function pdfBytes(size = 2048): Bytes {
  const head = new TextEncoder().encode("%PDF-1.7\n");
  const bytes = new Uint8Array(size);
  bytes.set(head);
  for (let index = head.byteLength; index < size; index += 1) bytes[index] = 0x41 + (index % 26);
  return bytes;
}

const CSV: Bytes = new TextEncoder().encode("line,one\nline,two\nline,three\n");
const HTML: Bytes = new TextEncoder().encode("<!doctype html><html><body>ra727 synthetic</body></html>");

/** One upload, built by the panel's builder and sent with an explicit length. */
function upload(
  bytes: Bytes, fileName: string, type: string, questionId: string | null, cookie: string,
): Promise<ApiCall> {
  return send(artefactUploadRequest({
    file: new Blob([bytes], { type }), fileName, questionId, description: "RA synthetic description",
  }), cookie, UPLOAD_TIMEOUT_MS);
}

async function sha256Hex(bytes: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Runs one `wrangler r2 object … --local` subprocess. On failure it throws an error naming only the
 * subcommand and its exit status: Node's own message is `Command failed: … <args>`, the R2 key
 * included, and `probe.leg` prints a thrown error's message on its FAIL line (A8). The subprocess
 * stderr rides along as a property (read only by `r2Missing`), never in the message.
 */
function r2Command(args: readonly string[]): void {
  try {
    execFileSync("npx", ["wrangler", "r2", "object", ...args, "--local", "--config", R2_CONFIG], {
      stdio: ["ignore", "ignore", "pipe"], timeout: R2_TIMEOUT_MS,
    });
  } catch (error) {
    const failure = (error ?? {}) as { status?: unknown; stderr?: unknown };
    throw Object.assign(
      new Error(`wrangler r2 object ${args[0]} failed (exit ${String(failure.status ?? "unknown")})`),
      { stderr: String(failure.stderr ?? "") },
    );
  }
}

const r2Target = (key: string): string => `${R2_BUCKET}/${key}`;

/** The object's bytes, or a throw naming no key content (the key stays out of every line). */
function r2Read(key: string): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-727-r2-"));
  const file = join(dir, "object.bin");
  try {
    r2Command(["get", r2Target(key), "--file", file]);
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** True only when wrangler reports the object missing; any other failure is rethrown, not hidden. */
function r2Missing(key: string): boolean {
  try {
    r2Read(key);
    return false;
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error
      ? String((error as { stderr: unknown }).stderr ?? "")
      : "";
    if (/not found|no such key|nosuchkey|404|does not exist/i.test(stderr)) return true;
    throw error;
  }
}

function r2Delete(key: string): boolean {
  try {
    r2Command(["delete", r2Target(key)]);
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

/** Read every key R1 still owns out of D1, before a leg that removes the rows (A8). */
function rememberKeys(): void {
  const rows = runSqlite(`SELECT r2_key FROM interview_artefacts
    WHERE respondent_id = ${sqlLit(RESPONDENT_R1)}`);
  for (const row of rows) {
    const key = row.r2_key;
    if (typeof key === "string" && key !== "") r2Keys.add(key);
  }
}

/** Every row this probe owns, FK-safe (children first), by fixture identity only. */
function cleanup(): void {
  const invitationIds = idList([INVITATION_R1, INVITATION_R2, INVITATION_R3]);
  const respondents = `SELECT id FROM interview_respondents
    WHERE id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])}) OR invitation_id IN (${invitationIds})`;
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondents})`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_reviews WHERE response_id IN (${responses});
DELETE FROM interview_verdicts WHERE response_id IN (${responses});
DELETE FROM interview_artefacts WHERE respondent_id IN (${respondents});
DELETE FROM interview_responses WHERE respondent_id IN (${respondents});
DELETE FROM interview_consents WHERE respondent_id IN (${respondents});
DELETE FROM interview_respondents WHERE id IN (${respondents});
DELETE FROM interview_invitations
 WHERE id IN (${invitationIds}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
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
  const userRows = USERS.map((user) => `(${sqlLit(user.id)}, ${sqlLit(user.email)}, 1, 'e2e.invalid',
    'business', 'RA', ${sqlLit(user === R1 ? "727r1" : user === R2 ? "727r2" : user === R3 ? "727r3" : user === OPS ? "727ops" : "727nop")},
    'active', 'ebatt', ${sqlLit(user.role)})`).join(",\n  ");
  const sessionRows = USERS.map((user) => `(${sqlLit(user.sessionId)}, ${sqlLit(user.id)}, 'ebatt',
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`).join(",\n  ");
  const staffRows = STAFF.map((operator) => `INSERT OR REPLACE INTO memberships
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
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-727 RA cohort', 0, 'open', ${sqlLit(OPS.id)});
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
   'RA 727 Respondent One', 'RA 727 Synthetic Firm', 'installer', 'sent',
   ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)}),
  (${sqlLit(INVITATION_R2)}, ${sqlLit(COHORT_ID)}, ${sqlLit(R2.email)},
   'RA 727 Respondent Two', 'RA 727 Synthetic Firm', 'installer', 'sent',
   ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)}),
  (${sqlLit(INVITATION_R3)}, ${sqlLit(COHORT_ID)}, ${sqlLit(R3.email)},
   'RA 727 Respondent Three', 'RA 727 Synthetic Firm', 'installer', 'sent',
   ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(OPS.id)});
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, sector_other, status)
VALUES
  (${sqlLit(RESPONDENT_R1)}, ${sqlLit(INVITATION_R1)}, ${sqlLit(COHORT_ID)}, 'invitation',
   ${sqlLit(R1.id)}, ${sqlLit(R1.email)}, 'RA 727 Respondent One', 'RA 727 Synthetic Firm',
   'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'RA synthetic sector', 'active'),
  (${sqlLit(RESPONDENT_R2)}, ${sqlLit(INVITATION_R2)}, ${sqlLit(COHORT_ID)}, 'invitation',
   ${sqlLit(R2.id)}, ${sqlLit(R2.email)}, 'RA 727 Respondent Two', 'RA 727 Synthetic Firm',
   'RA synthetic role', 'installer', 'NZ', '["solar_hybrid"]', 'RA synthetic sector', 'active');
INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
VALUES
  ('ico_727r1', ${sqlLit(RESPONDENT_R1)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   '["form","upload"]', 'self', NULL),
  ('ico_727r2', ${sqlLit(RESPONDENT_R2)}, ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   '["form"]', 'self', NULL);
INSERT INTO interview_responses
  (id, respondent_id, guide_id, bank_version, mode, status)
VALUES
  (${sqlLit(RESPONSE_R1)}, ${sqlLit(RESPONDENT_R1)}, 'A4', 'A4@2', 'form', 'in_progress'),
  (${sqlLit(RESPONSE_R2)}, ${sqlLit(RESPONDENT_R2)}, 'A4', 'A4@2', 'form', 'in_progress');`);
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
        WHERE id IN (${idList([RESPONDENT_R1, RESPONDENT_R2])})
           OR invitation_id IN (${idList([INVITATION_R1, INVITATION_R2, INVITATION_R3])})`,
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
     'interview_consents', 'interview_responses', 'interview_artefacts')`);
  if (tables.length !== 10) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/10) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await send(artefactsRequest());
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${artefactsRequest().path} answered 404 instead of 401 — the preview was ` +
        "built without this sprint's route (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${artefactsRequest().path} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-727a: a 2 KB PDF at A4.03 is 201 and the row names this respondent's response and hash. */
async function legA(): Promise<string | null> {
  const bytes = pdfBytes();
  const r = await upload(bytes, "ra727-synthetic.pdf", "application/pdf", "A4.03", R1.sessionId);
  const artefact = resultOf(r);
  pdfArtefactId = typeof artefact.id === "string" ? artefact.id : "";
  const row = runSqlite(`SELECT r2_key, response_id, sha256, content_type FROM interview_artefacts
    WHERE id = ${sqlLit(pdfArtefactId)}`)[0];
  pdfKey = row === undefined || row.r2_key === null ? "" : String(row.r2_key);
  if (pdfKey !== "") r2Keys.add(pdfKey);
  const expectedKey = `${INTERVIEW_ARTEFACTS_PREFIX}${RESPONDENT_R1}/${pdfArtefactId}`;
  const sha256 = await sha256Hex(bytes);
  const view = artefact;
  const ok = r.status === HTTP_CREATED && view.status === "stored" &&
    !("r2Key" in view) && metadataOf(r).standard === "EBATT-727" &&
    pdfKey === expectedKey && row?.response_id === RESPONSE_R1 &&
    row?.sha256 === sha256 && row?.content_type === "application/pdf" &&
    artefactRowsOfR1() === 1;
  return ok ? null
    : `POST ${r.status}, status=${String(view.status)}, key=${pdfKey === expectedKey ? "shaped" : "wrong"}, ` +
      `response=${row?.response_id === RESPONSE_R1}, sha256=${row?.sha256 === sha256}, ` +
      `type=${String(row?.content_type)}, rows=${artefactRowsOfR1()}`;
}

/** RA-727b: one byte over the file cap is 413 file_too_large and stores nothing. */
async function legB(): Promise<string | null> {
  const huge = new Uint8Array(MAX_BYTES + 1);
  huge.set(new TextEncoder().encode("%PDF-"));
  const r = await upload(huge, "ra727-huge.pdf", "application/pdf", null, R1.sessionId);
  const rows = artefactRowsOfR1();
  const ok = r.status === HTTP_TOO_LARGE && codeOf(r) === "file_too_large" && rows === 1;
  return ok ? null : `POST ${r.status} code=${codeOf(r)}, R1 rows=${rows}`;
}

/** RA-727c: an HTML file is refused by its type, and by its bytes behind a PDF name. */
async function legC(): Promise<string | null> {
  const html = await upload(HTML, "page.html", "text/html", null, R1.sessionId);
  const disguised = await upload(HTML, "fake.pdf", "application/pdf", null, R1.sessionId);
  const rows = artefactRowsOfR1();
  const ok = html.status === HTTP_UNSUPPORTED && codeOf(html) === "file_type_not_accepted" &&
    disguised.status === HTTP_UNSUPPORTED && codeOf(disguised) === "file_type_not_accepted" &&
    rows === 1;
  return ok ? null
    : `html ${html.status}/${codeOf(html)}, disguised ${disguised.status}/${codeOf(disguised)}, R1 rows=${rows}`;
}

/** RA-727d: form-only consent refuses both the upload and the list, and stores nothing. */
async function legD(): Promise<string | null> {
  const sent = await upload(pdfBytes(), "ra727-synthetic.pdf", "application/pdf", null, R2.sessionId);
  const listed = await send(artefactsRequest(), R2.sessionId);
  const rows = countOf(
    `SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT_R2)}`,
  );
  const ok = sent.status === HTTP_FORBIDDEN && codeOf(sent) === "upload_not_consented" &&
    listed.status === HTTP_FORBIDDEN && codeOf(listed) === "upload_not_consented" && rows === 0;
  return ok ? null
    : `POST ${sent.status}/${codeOf(sent)}, GET ${listed.status}/${codeOf(listed)}, R2 rows=${rows}`;
}

/** RA-727e: R1's list holds the one file, no key, and A4's asked line. */
async function legE(): Promise<string | null> {
  const r = await send(artefactsRequest(), R1.sessionId);
  const result = resultOf(r);
  const artefacts = Array.isArray(result.artefacts) ? (result.artefacts as Json[]) : [];
  const asked = Array.isArray(result.asked) ? (result.asked as Json[]) : [];
  const first = obj(artefacts[0]);
  const askedLine = obj(asked[0]);
  const ok = r.status === HTTP_OK && artefacts.length === 1 && !("r2Key" in first) &&
    first.id === pdfArtefactId && asked.length === 1 && askedLine.guideId === "A4" &&
    typeof askedLine.artefacts === "string" && askedLine.artefacts.includes("proposal");
  return ok ? null
    : `GET ${r.status}, files=${artefacts.length}, has r2Key=${"r2Key" in first}, ` +
      `asked=${asked.length}, asked guide=${String(askedLine.guideId)}`;
}

/** RA-727f: an operator downloads the exact bytes, uncached and as an attachment. */
async function legF(): Promise<string | null> {
  if (pdfArtefactId === "") return "RA-727a recorded no artefact id";
  const bytes = pdfBytes();
  const r = await send(downloadRequest(pdfArtefactId), OPS.sessionId, UPLOAD_TIMEOUT_MS);
  const sameBytes = r.rawBody.length === bytes.length &&
    r.rawBody.every((byte, index) => byte === bytes[index]);
  const disposition = r.headers.get("content-disposition") ?? "";
  const ok = r.status === HTTP_OK && sameBytes &&
    r.headers.get("content-type") === "application/pdf" &&
    r.headers.get("cache-control") === "private, no-store" &&
    r.headers.get("x-content-type-options") === "nosniff" &&
    r.headers.get("content-security-policy") === "sandbox" &&
    disposition.startsWith("attachment") && disposition.includes(pdfArtefactId);
  return ok ? null
    : `GET ${r.status}, bytes equal=${sameBytes}, cache=${String(r.headers.get("cache-control"))}, ` +
      `disposition=${disposition.startsWith("attachment") ? "attachment" : "other"}, ` +
      `nosniff=${r.headers.get("x-content-type-options") === "nosniff"}, ` +
      `csp=${r.headers.get("content-security-policy") === "sandbox"}`;
}

/** RA-727g: the download is a cookie session at an operator admin, never a tenant-host route. */
async function legG(): Promise<string | null> {
  if (pdfArtefactId === "") return "RA-727a recorded no artefact id";
  const anonymous = await send(downloadRequest(pdfArtefactId));
  const respondent = await send(downloadRequest(pdfArtefactId), R1.sessionId);
  const nonOperator = await send(downloadRequest(pdfArtefactId), NOP.sessionId);
  const hostDownload = await hostGet(downloadPath(pdfArtefactId), OPS.sessionId, KERERU_HOST);
  const hostList = await hostGet(artefactsRequest().path, R1.sessionId, KERERU_HOST);
  const ok = anonymous.status === HTTP_UNAUTHORIZED && respondent.status === HTTP_FORBIDDEN &&
    nonOperator.status === HTTP_FORBIDDEN && hostDownload.status === HTTP_NOT_FOUND &&
    hostList.status === HTTP_NOT_FOUND;
  return ok ? null
    : `no cookie ${anonymous.status}, respondent ${respondent.status}, ` +
      `non-operator admin ${nonOperator.status}, Host download ${hostDownload.status}, ` +
      `Host list ${hostList.status}`;
}

/** RA-727h: the probe and the preview share one local R2 store (SPEC §8.A: fail loudly if not). */
async function legH(): Promise<string | null> {
  if (pdfKey === "") return "RA-727a recorded no key";
  const bytes = pdfBytes();
  const stored = r2Read(pdfKey);
  const sameBytes = stored.length === bytes.length &&
    stored.every((byte, index) => byte === bytes[index]);
  return sameBytes ? null
    : `local R2 bytes=${stored.length}, uploaded bytes=${bytes.length}, equal=${sameBytes}`;
}

/** RA-727i: a deleted CSV leaves no row, no download and no local object. */
async function legI(): Promise<string | null> {
  const created = await upload(CSV, "ra727-synthetic.csv", "text/csv", null, R1.sessionId);
  const artefact = resultOf(created);
  const id = typeof artefact.id === "string" ? artefact.id : "";
  rememberKeys();
  const row = runSqlite(`SELECT r2_key FROM interview_artefacts WHERE id = ${sqlLit(id)}`)[0];
  const key = row === undefined || row.r2_key === null ? "" : String(row.r2_key);
  if (key !== "") r2Keys.add(key);
  const deleted = await send(artefactDeleteRequest(id), R1.sessionId);
  const result = resultOf(deleted);
  const rows = countOf(
    `SELECT COUNT(*) AS n FROM interview_artefacts WHERE id = ${sqlLit(id)}`,
  );
  const download = await send(downloadRequest(id), OPS.sessionId);
  const gone = key !== "" && r2Missing(key);
  if (gone) r2Keys.delete(key);
  const ok = created.status === HTTP_CREATED && id !== "" &&
    deleted.status === HTTP_OK && result.deleted === true &&
    result.pendingDeletion === false && rows === 0 &&
    download.status === HTTP_NOT_FOUND && codeOf(download) === "artefact_not_found" && gone;
  return ok ? null
    : `POST ${created.status}, DELETE ${deleted.status} deleted=${String(result.deleted)} ` +
      `pending=${String(result.pendingDeletion)}, rows=${rows}, download ${download.status}, object gone=${gone}`;
}

/** RA-727j: the withdrawal removes the last row and its object. */
async function legJ(): Promise<string | null> {
  if (pdfArtefactId === "") return "RA-727a recorded no artefact id";
  rememberKeys();
  const withdrawn = await send(withdrawRequest(), R1.sessionId);
  const deleted = obj(resultOf(withdrawn).deleted);
  const artefactRows = Number(deleted.artefactRows);
  const pending = Number(resultOf(withdrawn).artefactsPendingDeletion);
  const rows = artefactRowsOfR1();
  const download = await send(downloadRequest(pdfArtefactId), OPS.sessionId);
  const gone = pdfKey !== "" && r2Missing(pdfKey);
  if (gone) r2Keys.delete(pdfKey);
  const ok = withdrawn.status === HTTP_OK && artefactRows === 1 && pending === 0 &&
    rows === 0 && download.status === HTTP_NOT_FOUND &&
    codeOf(download) === "artefact_not_found" && gone;
  return ok ? null
    : `POST ${withdrawn.status}, artefactRows=${artefactRows}, pending=${pending}, ` +
      `rows left=${rows}, download ${download.status}, object gone=${gone}`;
}

/** RA-727k: an invited respondent is offered upload, starts with it and lists no files. */
async function legK(): Promise<string | null> {
  const me = await send(meRequest(), R3.sessionId);
  const offered = JSON.stringify(resultOf(me).modesOnOffer);
  const started = await send(startRequest(startBody({
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    modes: ["form", "upload"],
    sectors: ["solar_hybrid"],
    sectorOther: "",
  })), R3.sessionId);
  const stored = valueOf(`SELECT c.modes_json FROM interview_consents c
    JOIN interview_respondents r ON r.id = c.respondent_id
    WHERE r.invitation_id = ${sqlLit(INVITATION_R3)} AND c.superseded_at IS NULL`);
  const list = await send(artefactsRequest(), R3.sessionId);
  const result = resultOf(list);
  const artefacts = Array.isArray(result.artefacts) ? (result.artefacts as Json[]) : [];
  const asked = Array.isArray(result.asked) ? (result.asked as Json[]) : [];
  const askedLine = obj(asked[0]);
  const askedText = typeof askedLine.artefacts === "string" ? askedLine.artefacts : "";
  const ok = me.status === HTTP_OK && offered === JSON.stringify(["form", "upload"]) &&
    started.status === HTTP_CREATED && stored === JSON.stringify(["form", "upload"]) &&
    list.status === HTTP_OK && artefacts.length === 0 && asked.length === 1 &&
    askedLine.guideId === "A4" && askedText.includes("proposal");
  return ok ? null
    : `GET ${me.status} modes=${offered}, POST ${started.status}/${codeOf(started)}, ` +
      `consent=${stored === "" ? "none" : stored}, files=${artefacts.length}, ` +
      `asked=${asked.length}/${String(askedLine.guideId)}, asked text=${askedText.includes("proposal")}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-727 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "727-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-727 seeded ${R1.email} / ${R2.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("727a", legA);
      await probe.leg("727b", legB);
      await probe.leg("727c", legC);
      await probe.leg("727d", legD);
      await probe.leg("727e", legE);
      await probe.leg("727f", legF);
      await probe.leg("727g", legG);
      await probe.leg("727h", legH);
      await probe.leg("727i", legI);
      // Keys are read from D1 before the withdrawal removes the rows (A8).
      await probe.leg("727j", legJ);
      await probe.leg("727k", legK);
    }
  } catch (error) {
    probe.fail("727-setup", errorText(error));
  } finally {
    if (seeded) {
      rememberKeys();
      const failures = [...r2Keys].filter((key) => !r2Delete(key)).length;
      if (failures > 0) {
        console.error(`FAIL  RA-727 — ${failures} local R2 object(s) could not be deleted (no key printed)`);
      }
      cleanup();
    }
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-artefacts.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-727 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
