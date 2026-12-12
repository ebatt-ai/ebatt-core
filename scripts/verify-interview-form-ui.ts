/**
 * EBATT-716 Sprint 1 §8.A Runtime Acceptance — the interview form's request path on a real Workers
 * preview (SPEC §8.A, PRD §8 IC_S6). Browser-free, model-free and email-free.
 *
 * Run against `npm run preview -- --port 8788` (BASE_URL defaults to http://localhost:8788; a bare
 * `npm run preview` binds :8787) whose local D1 is migrated through 0102:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-interview-form-ui.ts
 *
 * Seeds two users, two sessions, one invited A4 cohort, its gate confirmation and one `sent`
 * invitation directly in local D1, then deletes every row it inserted in `finally`. The builder can
 * check the seed alone (no preview needed) with `PROBE_SEED_ONLY=1`; it prints `EBATT-716 seed ok`
 * and exits 0. Legs (each prints `PASS  RA-716x` / `FAIL  RA-716x`; exit 1 on any FAIL, on zero
 * legs, or on a leftover fixture it will not delete):
 *   RA-716a  GET /me, no cookie → 401.
 *   RA-716b  GET /me as the UNINVITED user → 404 invitation_not_found, signedInAs that address.
 *   RA-716c  GET /me as the invited user → stage consent, the active consent version, modes
 *            ["form","upload"], and no H-/K-/OD- token in the raw body (A8).
 *   RA-716d  POST /me via startRequest(startBody(…)) → the serialised body has no `sectorOther`
 *            key; 201 with guides [{ A4, A4@2 }].
 *   RA-716e  PUT /me/answers A4.01 answered with multi-line non-ASCII text → 200, total 12, 11
 *            remaining; GET /me and D1 both hold that text word for word, source `form`.
 *   RA-716f  PUT A4.02 declined → 200; GET /me shows declined with a null answerText.
 *   RA-716g  POST /me/complete with questions open → 409 questions_remaining, 10 ids.
 *   RA-716h  GET /interview, no cookie → 200, noindex meta, no question text of any current set.
 *   RA-716i  GET /interview as the invited user → 200, noindex, no question text, answer absent.
 *   RA-716j  GET /interview with Host kereru.example → 404 (home site only).
 *   RA-716k  GET /tools?welcome=true as the invited user → 200 with no question text in the HTML.
 *   RA-716l  PUT each of those 10 as declined, then POST /me/complete → 200 complete; GET /me
 *            stage complete with `answers` [].
 *
 * Every API leg sends the `{ path, init }` the builders in `src/lib/interviews/interview-api.ts`
 * return, unchanged except for the BASE_URL prefix and the cookie/user-agent headers a browser
 * adds. `sendInterviewRequest` is deliberately NOT imported: it fetches a relative path, which Node
 * cannot resolve. Does NOT prove: clicks, blur timing or the 375 px layout (the non-gating browser
 * spec in Sprint 7 covers those), remote D1 or the 100 ms SLO. The page legs RA-716h-k run here: h
 * reads the home site's own HTML, i repeats it with the invited session, j sends a partner tenant
 * host and expects 404, and k reads `/tools?welcome=true` with the invited session.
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
  INTERVIEW_ME_PATH, INTERVIEW_PAGE_PATH, answerBody, answerRequest, completeRequest, meRequest,
  startBody, startRequest, type InterviewRequest,
} from "../src/lib/interviews/interview-api";
import {
  INTERVIEW_BANK_GUIDE_IDS, bankSet,
} from "../src/lib/interviews/content/question-bank";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
/** The browser headers every page leg sends; the API legs set the same two through `send`. */
const PAGE_LEG_HEADERS = { "user-agent": "ebatt-ra-716-probe", "x-forwarded-for": "127.0.0.1" };
const COOKIE = SESSION_CONFIG.COOKIE_NAME;

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const DETAIL_MAX_CHARS = 400;

/** The page's own tag: a build without it is a stale build (SPEC §8.A, leg RA-716h). */
const NOINDEX = /<meta name="robots" content="[^"]*noindex/;
/** The magic-link landing page that shows the waiting prompt (SPEC §3 step 7, leg RA-716k). */
const TOOLS_WELCOME_PATH = "/tools?welcome=true";
/** Split points: HTML and RSC escaping cannot hide a leak across one of these characters. */
const HTML_UNSAFE = /["'&<>\\]/;
/** Shortest run worth searching for; the shortest real run in the bank is over 60 characters. */
const MIN_RUN = 20;
/** 44 unique texts exist across A1-A7; fewer scanned means the extractor broke, not the page. */
const MIN_CHECKED_TEXTS = 40;

const INVITED = {
  id: "716e0000-0000-4000-8000-000000000001",
  email: "ra716-invited@e2e.invalid",
  sessionId: "716e0000-0000-4000-8000-000000000001e2e716inv",
};
const UNINVITED = {
  id: "716e0000-0000-4000-8000-000000000002",
  email: "ra716-uninvited@e2e.invalid",
  sessionId: "716e0000-0000-4000-8000-000000000002e2e716unv",
};
const COHORT_ID = "icoh_716ra";
const CONFIRMATION_ID = "igc_716ra";
const INVITATION_ID = "iinv_716ra";
const FIXTURE_EMAILS = "ra716-%@e2e.invalid";
/** Multi-line, non-ASCII, and already trimmed: the answer writer trims on write (answer-writer.ts:201). */
const ANSWER_TEXT = "RA-716 synthetic answer 1\nsecond line — ünïcode ✓ 3 × 4";
const A4_TOTAL = 12;
const FIRST_ANSWER_ID = "A4.01";
const DECLINED_ANSWER_ID = "A4.02";

const probe = createProbe("EBATT-716");

let seeded = false;
/** The active consent version RA-716c observed; RA-716d must post the same one. */
let observedConsentVersion: string | null = null;
/** RA-716g's `details.remaining`; RA-716l answers exactly these and no others. */
let remainingAfterG: string[] | null = null;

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
  headers.set("user-agent", "ebatt-ra-716-probe");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (cookie !== undefined) headers.set("cookie", `${COOKIE}=${cookie}`);
  const method = request.init.method ?? "GET";
  const res = await probeFetch(`${BASE_URL}${request.path}`, { ...request.init, headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-716 ${method} ${request.path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** GET a page through the kit; WHATWG fetch cannot set Host, so leg j goes through node:http. */
async function pageGet(cookie?: string, path: string = INTERVIEW_PAGE_PATH): Promise<ApiCall> {
  const headers = new Headers(PAGE_LEG_HEADERS);
  if (cookie !== undefined) headers.set("cookie", `${COOKIE}=${cookie}`);
  const res = await probeFetch(`${BASE_URL}${path}`, { headers }, {
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-716 GET ${path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The Host leg: the production tenant lookup keys on the Host header (tenant.ts:167-215). */
function hostPageGet(host: string): Promise<ApiCall> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: BASE.hostname, port: BASE.port, path: INTERVIEW_PAGE_PATH, method: "GET",
      headers: { ...PAGE_LEG_HEADERS, host, connection: "close" },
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
        `EBATT-716 GET ${INTERVIEW_PAGE_PATH} Host ${host}: timeout after ${TIMEOUT_MS} ms`,
      )));
    req.on("error", reject);
    req.end();
  });
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

const resultOf = (r: ApiCall): Json => obj(obj(r.json).result);
const errorOf = (r: ApiCall): Json => obj(obj(r.json).error);
const detailsOf = (r: ApiCall): Json => obj(errorOf(r).details);
const codeOf = (r: ApiCall): string => String(detailsOf(r).code);
const guidesOf = (r: ApiCall): Json[] => (resultOf(r).guides as Json[] | undefined) ?? [];
const answersOf = (r: ApiCall): Json[] => (resultOf(r).answers as Json[] | undefined) ?? [];
const remainingOf = (r: ApiCall): string[] => (detailsOf(r).remaining as string[] | undefined) ?? [];

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > DETAIL_MAX_CHARS ? `${text.slice(0, DETAIL_MAX_CHARS)}…` : text;
};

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

const RESPONDENT_OF: string =
  `SELECT id FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)}`;
const RESPONSE_IDS_OF: string =
  `SELECT id FROM interview_responses WHERE respondent_id IN (${RESPONDENT_OF})`;

/** Every row this probe owns, FK-safe (children first). Deletion is by fixture identity only. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${RESPONSE_IDS_OF});
DELETE FROM interview_responses WHERE respondent_id IN (${RESPONDENT_OF});
DELETE FROM interview_consents WHERE respondent_id IN (${RESPONDENT_OF});
DELETE FROM interview_respondents WHERE invitation_id = ${sqlLit(INVITATION_ID)};
DELETE FROM interview_invitations
 WHERE id = ${sqlLit(INVITATION_ID)} OR email LIKE ${sqlLit(FIXTURE_EMAILS)};
DELETE FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)};
DELETE FROM user_sessions
 WHERE id IN (${idList([INVITED.sessionId, UNINVITED.sessionId])})
    OR user_id IN (${idList([INVITED.id, UNINVITED.id])});
DELETE FROM users
 WHERE id IN (${idList([INVITED.id, UNINVITED.id])}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)};`);
}

/** The seven fixture rows across five tables, in FK order (users → sessions → cohort chain). */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(INVITED.id)}, ${sqlLit(INVITED.email)}, 1, 'e2e.invalid', 'business', 'RA', '716',
   'active', 'ebatt', 'user'),
  (${sqlLit(UNINVITED.id)}, ${sqlLit(UNINVITED.email)}, 1, 'e2e.invalid', 'business', 'RA', '716',
   'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(INVITED.sessionId)}, ${sqlLit(INVITED.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
  (${sqlLit(UNINVITED.sessionId)}, ${sqlLit(UNINVITED.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(COHORT_ID)}, 'invited', 'A4', 'EBATT-716 RA cohort', 0, 'open',
        ${sqlLit(INVITED.id)});
INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(CONFIRMATION_ID)}, ${sqlLit(COHORT_ID)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit('["G-1","G-2","G-3","G-4"]')}, ${sqlLit(INVITED.id)});
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(INVITATION_ID)}, ${sqlLit(COHORT_ID)}, ${sqlLit(INVITED.email)},
        'Pat Example', 'Example Ltd', 'installer', 'sent',
        ${sqlLit(CONFIRMATION_ID)}, datetime('now'), ${sqlLit(INVITED.id)});`);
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
      name: "cohorts",
      sql: `SELECT id FROM interview_cohorts WHERE id = ${sqlLit(COHORT_ID)}`,
    },
    {
      name: "gate confirmations",
      sql: `SELECT id FROM interview_gate_confirmations WHERE id = ${sqlLit(CONFIRMATION_ID)}`,
    },
    {
      name: "users",
      sql: `SELECT id FROM users
        WHERE id IN (${idList([INVITED.id, UNINVITED.id])}) OR email LIKE ${sqlLit(FIXTURE_EMAILS)}`,
    },
  ];
  return checks.filter((check) => valueOf(check.sql) !== "").map((check) => check.name);
}

const APPLY_MIGRATIONS = "npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";

/** Named abort before any leg, rather than every leg misreporting a missing migration or build. */
async function preflight(): Promise<void> {
  const tables = runSqlite(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
    ('interview_answers', 'interview_responses', 'interview_consents', 'interview_respondents',
     'interview_invitations', 'interview_gate_confirmations', 'interview_cohorts', 'users',
     'user_sessions')`);
  if (tables.length !== 9) {
    throw new Error(
      `local D1 is missing an interview fixture table (found ${tables.length}/9) — apply migrations first (\`${APPLY_MIGRATIONS}\`)`,
    );
  }
  const anonymous = await send(meRequest());
  if (anonymous.status === HTTP_NOT_FOUND) {
    throw new Error(
      `anonymous GET ${INTERVIEW_ME_PATH} answered 404 instead of 401 — the preview was built ` +
        "without this sprint's routes (stale build?)",
    );
  }
  if (anonymous.status !== HTTP_UNAUTHORIZED) {
    throw new Error(
      `anonymous GET ${INTERVIEW_ME_PATH} answered ${anonymous.status}, expected 401 — is the preview running?`,
    );
  }
}

/** RA-716a: the respondent route chain requires a session. */
async function legA(): Promise<string | null> {
  const r = await send(meRequest());
  return r.status === HTTP_UNAUTHORIZED ? null : `GET ${r.status}, expected 401; ${clip(r.text)}`;
}

/** RA-716b: an address with no `sent` invitation is 404 invitation_not_found. */
async function legB(): Promise<string | null> {
  const r = await send(meRequest(), UNINVITED.sessionId);
  const signedInAs = detailsOf(r).signedInAs;
  return r.status === HTTP_NOT_FOUND && codeOf(r) === "invitation_not_found" &&
    signedInAs === UNINVITED.email
    ? null
    : `GET ${r.status} code=${codeOf(r)} signedInAs=${String(signedInAs)}, ` +
      `expected 404 invitation_not_found for ${UNINVITED.email}; ${clip(r.text)}`;
}

/** RA-716c: a fresh invite reads the active consent notice and the form mode, with no tag token. */
async function legC(): Promise<string | null> {
  const r = await send(meRequest(), INVITED.sessionId);
  const consent = obj(resultOf(r).consent);
  const text = obj(consent.text);
  const modes = JSON.stringify(resultOf(r).modesOnOffer);
  const leak = /\bH\d+\b/.test(r.text) || /\bK\d+\b/.test(r.text) || /\bOD-\d+\b/.test(r.text);
  const ok = r.status === HTTP_OK && resultOf(r).stage === "consent" &&
    text.version === INTERVIEW_ACTIVE_CONSENT_VERSION && modes === JSON.stringify(["form", "upload"]) && !leak;
  if (ok) observedConsentVersion = String(text.version);
  return ok ? null
    : `GET ${r.status}, stage=${String(resultOf(r).stage)}, version=${String(text.version)}, ` +
      `expected ${INTERVIEW_ACTIVE_CONSENT_VERSION}, modes=${modes}, tagLeak=${leak}; ${clip(r.text)}`;
}

/** RA-716d: the built start body drops an empty "other" and the first start pins A4@2. */
async function legD(): Promise<string | null> {
  if (observedConsentVersion === null) {
    return "RA-716c did not report the active consent version; leg c must pass first";
  }
  const request = startRequest(startBody({
    consentTextVersion: observedConsentVersion,
    modes: ["form"],
    sectors: ["solar_hybrid"],
    sectorOther: "",
  }));
  const sentBody = obj(parseJson(String(request.init.body)));
  const r = await send(request, INVITED.sessionId);
  const guides = guidesOf(r);
  const ok = !("sectorOther" in sentBody) && r.status === HTTP_CREATED &&
    JSON.stringify(guides) === JSON.stringify([{ guideId: "A4", bankVersion: "A4@2" }]);
  return ok ? null
    : `body=${clip(sentBody)}, POST ${r.status}, guides=${clip(guides)}; ${clip(r.text)}`;
}

/** RA-716e: the answer round-trips word for word through the API and D1; total stays 12. */
async function legE(): Promise<string | null> {
  const request = answerRequest(answerBody("A4", FIRST_ANSWER_ID, ANSWER_TEXT));
  const sentBody = obj(parseJson(String(request.init.body)));
  const r = await send(request, INVITED.sessionId);
  const remaining = (resultOf(r).remaining as string[] | undefined) ?? [];
  const read = await send(meRequest(), INVITED.sessionId);
  const recorded = answersOf(read).find((answer) => answer.questionId === FIRST_ANSWER_ID);
  const row = runSqlite(`SELECT answer_text, source FROM interview_answers
     WHERE question_id = ${sqlLit(FIRST_ANSWER_ID)} AND response_id IN (${RESPONSE_IDS_OF})`)[0];
  const ok = sentBody.answerText === ANSWER_TEXT && r.status === HTTP_OK &&
    resultOf(r).total === A4_TOTAL && remaining.length === A4_TOTAL - 1 &&
    !remaining.includes(FIRST_ANSWER_ID) && recorded?.disposition === "answered" &&
    recorded?.answerText === ANSWER_TEXT && row?.answer_text === ANSWER_TEXT &&
    row?.source === "form";
  return ok ? null
    : `sent=${clip(sentBody)}, PUT ${r.status}, total=${String(resultOf(r).total)}, ` +
      `remaining=${remaining.length}, A4.01=${clip(recorded)}, row=${clip(row)}; ${clip(r.text)}`;
}

/** RA-716f: "prefer not to say" is a declined row with no text. */
async function legF(): Promise<string | null> {
  const r = await send(
    answerRequest(answerBody("A4", DECLINED_ANSWER_ID, null)), INVITED.sessionId,
  );
  const read = await send(meRequest(), INVITED.sessionId);
  const recorded = answersOf(read).find((answer) => answer.questionId === DECLINED_ANSWER_ID);
  const ok = r.status === HTTP_OK && recorded?.disposition === "declined" &&
    recorded?.answerText === null;
  return ok ? null : `PUT ${r.status}, A4.02=${clip(recorded)}; ${clip(r.text)}`;
}

/** RA-716g: an incomplete interview is refused with the exact open ids. */
async function legG(): Promise<string | null> {
  const r = await send(completeRequest(), INVITED.sessionId);
  const remaining = remainingOf(r);
  const ok = r.status === HTTP_CONFLICT && codeOf(r) === "questions_remaining" &&
    remaining.length === A4_TOTAL - 2 && remaining.includes("A4.03") &&
    !remaining.includes(FIRST_ANSWER_ID) && !remaining.includes(DECLINED_ANSWER_ID);
  if (ok) remainingAfterG = remaining;
  return ok ? null
    : `POST ${r.status} code=${codeOf(r)}, remaining=${clip(remaining)}; ${clip(r.text)}`;
}

/** RA-716l: answering every open screen completes the interview and empties GET /me's answers. */
async function legL(): Promise<string | null> {
  if (remainingAfterG === null || remainingAfterG.length === 0) {
    return "RA-716g stored no remaining list; leg g must pass first";
  }
  for (const id of remainingAfterG) {
    const r = await send(answerRequest(answerBody("A4", id, null)), INVITED.sessionId);
    if (r.status !== HTTP_OK) return `PUT ${id} ${r.status}; ${clip(r.text)}`;
  }
  const complete = await send(completeRequest(), INVITED.sessionId);
  const read = await send(meRequest(), INVITED.sessionId);
  const ok = complete.status === HTTP_OK && resultOf(complete).stage === "complete" &&
    read.status === HTTP_OK && resultOf(read).stage === "complete" && answersOf(read).length === 0;
  return ok ? null
    : `complete=${complete.status}/${String(resultOf(complete).stage)}, ` +
      `GET ${read.status}/${String(resultOf(read).stage)} answers=${answersOf(read).length}; ` +
      clip(complete.text);
}

/** Every question text of every current set (A4@2 for A4, @1 for the rest). */
function questionTexts(): string[] {
  return INTERVIEW_BANK_GUIDE_IDS.flatMap(
    (guide) => bankSet(guide)?.questions.map((question) => question.text) ?? [],
  );
}

/** The longest run of `text` free of characters HTML or RSC escaping can touch. */
function longestRun(text: string): string {
  return text.split(HTML_UNSAFE).reduce((best, part) => (part.length > best.length ? part : best), "");
}

/** Texts whose longest safe run is searchable; a broken extractor fails the leg, not the page. */
function scannableTexts(): number {
  return questionTexts().filter((text) => longestRun(text).length >= MIN_RUN).length;
}

/** The first question text leaked into `html`, or null. */
function leakedQuestionText(html: string): string | null {
  for (const text of questionTexts()) {
    const run = longestRun(text);
    if (run.length >= MIN_RUN && html.includes(run)) return run;
  }
  return null;
}

/** RA-716h: the home site serves its own page, noindex, and no question text reaches the HTML. */
async function legH(): Promise<string | null> {
  const r = await pageGet();
  if (r.status === HTTP_NOT_FOUND) {
    return `GET ${INTERVIEW_PAGE_PATH} answered 404 — the preview was built without this ` +
      "sprint's page (stale build?)";
  }
  const scanned = scannableTexts();
  const leak = leakedQuestionText(r.text);
  const ok = r.status === HTTP_OK && NOINDEX.test(r.text) && leak === null &&
    scanned >= MIN_CHECKED_TEXTS;
  return ok ? null
    : `GET ${r.status}, noindex=${NOINDEX.test(r.text)}, scanned=${scanned}/${MIN_CHECKED_TEXTS}, ` +
      `leak=${String(leak)}; ${clip(r.text)}`;
}

/** RA-716i: an invited session at stage answering sees the same page, not its own answer. */
async function legI(): Promise<string | null> {
  const r = await pageGet(INVITED.sessionId);
  const scanned = scannableTexts();
  const leak = leakedQuestionText(r.text);
  const answerShown = r.text.includes(ANSWER_TEXT);
  const ok = r.status === HTTP_OK && NOINDEX.test(r.text) && leak === null &&
    scanned >= MIN_CHECKED_TEXTS && !answerShown;
  return ok ? null
    : `GET ${r.status}, noindex=${NOINDEX.test(r.text)}, scanned=${scanned}/${MIN_CHECKED_TEXTS}, ` +
      `leak=${String(leak)}, answerShown=${answerShown}; ${clip(r.text)}`;
}

/** RA-716j: a partner tenant host renders nothing — the page exists on the home site only. */
async function legJ(): Promise<string | null> {
  const r = await hostPageGet(KERERU_HOST);
  return r.status === HTTP_NOT_FOUND ? null
    : `GET ${INTERVIEW_PAGE_PATH} Host ${KERERU_HOST} answered ${r.status}, expected 404; ` +
      clip(r.text);
}

/** RA-716k: /tools?welcome=true renders for an invited session with no question text in the HTML. */
async function legK(): Promise<string | null> {
  const r = await pageGet(INVITED.sessionId, TOOLS_WELCOME_PATH);
  const scanned = scannableTexts();
  const leak = leakedQuestionText(r.text);
  const ok = r.status === HTTP_OK && leak === null && scanned >= MIN_CHECKED_TEXTS;
  return ok ? null
    : `GET ${TOOLS_WELCOME_PATH} ${r.status}, scanned=${scanned}/${MIN_CHECKED_TEXTS}, ` +
      `leak=${String(leak)}; ${clip(r.text)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    cleanup();
    console.log("EBATT-716 seed ok");
    return;
  }
  try {
    await preflight();
    const leftovers = leftoverFixtures();
    if (leftovers.length > 0) {
      probe.fail(
        "716-precondition",
        `leftover fixture rows in ${leftovers.join(", ")}; delete them and re-run (the probe does not)`,
      );
    } else {
      cleanup();
      seed();
      seeded = true;
      console.log(`EBATT-716 seeded ${INVITED.email} / ${UNINVITED.email}; BASE_URL=${BASE_URL}`);
      await probe.leg("716a", legA);
      await probe.leg("716b", legB);
      await probe.leg("716c", legC);
      await probe.leg("716d", legD);
      await probe.leg("716e", legE);
      await probe.leg("716f", legF);
      await probe.leg("716g", legG);
      await probe.leg("716h", legH);
      await probe.leg("716i", legI);
      await probe.leg("716j", legJ);
      await probe.leg("716k", legK);
      await probe.leg("716l", legL);
    }
  } catch (error) {
    probe.fail("716-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-form-ui.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-716 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
