/**
 * EBATT-480 §8.A runtime acceptance (Sprint 6, FINAL) — browser-free gate for
 * the three shipped admin AI-feedback routes and the /admin-13 tab that reaches
 * them.
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. Every Sprint 1–5 test mocks the
 * D1 binding, so a green vitest run proves the SQL was *written*, never that
 * SQLite parses it. Three statements only real SQLite can judge:
 *   - the two-level join in `listSql` (`admin-feedback-queries.ts:189-205`) —
 *     `ai_message_feedback` → `ai_messages` → the `turn_index - 1`,
 *     `role='user'` LEFT JOIN that produces `questionText`;
 *   - `strftime('%Y-%W', f.created_at, 'unixepoch')` in `GROUP_COLS`, which is
 *     an aggregate-wide silent-empty if the modifier list is wrong;
 *   - the `text/csv` attachment response, whose quoting must survive a real
 *     `comment` containing both a comma and a double quote.
 * Plus the authz boundary at the edge (401/403 from a real Worker, JSON-bodied
 * even on the CSV route).
 *
 * TWO LEG CLASSES — the shape both sibling feedback probes already use
 * (`verify-ebatt-471-feedback-schema-runtime.ts`,
 * `verify-ebatt-479-feedback-api-runtime.ts:603-648`):
 *   SQL work   (cleanup + seed) needs only the local D1 file (`node:sqlite`).
 *              Seconds, safe inside a bounded agent dispatch.
 *   HTTP legs  (RA-1…RA-12 — every leg here) need a BOOTED preview, which costs
 *              a ~45-minute `opennextjs-cloudflare build` (#333). They are gated:
 *
 *   REQUIRE_HTTP_LEGS=1  RA-1…RA-12 MUST run and pass; an unreachable preview or
 *                        an unseeded fixture is a FAILURE (exit 1). Set in the CI
 *                        step, where the preview is already up.
 *   unset (default)      Ping BASE_URL once; reachable → run them, unreachable →
 *                        note() EACH of the twelve as NOT EXERCISED and exit 0.
 *                        A skip is NOT a pass and is printed loudly.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0074
 *   npx tsx scripts/seed-admin-expert-requests-e2e.ts   # admin + plain-user sessions
 *   npm run verify:runtime:ai-feedback-admin
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed. A
 * failing leg is a finding against already-merged Sprint 1–5 code — do NOT edit
 * the assertion to make it green.
 */

import { runSqlite } from "./lib/local-d1-sqlite";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-admin-expert-requests-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";

/** Cookie form copied from `verify-admin-expert-requests-runtime.ts:26-27`. The
 *  two sessions are forged rows written by `seed-admin-expert-requests-e2e.ts`. */
const ADMIN_COOKIE = `ebatt_session=${FIXTURE.adminSessionId}`;
const USER_COOKIE = `ebatt_session=${FIXTURE.userSessionId}`;

/**
 * Fixtures — UUID namespace 480e0000-…, distinct from the 269e/286e/294e/296e/
 * 333e/471e/479e namespaces already in use.
 *
 * The thread reuses `FIXTURE.adminId` and `FIXTURE.projectContextId` rather than
 * inventing 480e identities for them: `ai_threads` FKs to `users` and
 * `project_contexts` (migrations/0050:43-45), and those two rows are already
 * seeded by the admin-session seed this probe depends on anyway. Only the
 * thread, its messages and the feedback rows carry 480e ids, so `cleanup()`
 * stays surgical and never deletes a row it did not create.
 *
 * `status = 'archived'`, NOT 'active': `idx_ai_threads_active_per_project`
 * (0050:50-52) is UNIQUE on (user_id, project_context_id) WHERE status='active',
 * and the local D1 is SHARED across every probe in one CI job. Archived keeps
 * the pair collision-proof by construction, and nothing in the admin read path
 * filters on thread status.
 */
const F = {
  tenantId: FIXTURE.tenantId,
  userId: FIXTURE.adminId,
  projectContextId: FIXTURE.projectContextId,
  threadId: "480e0000-0000-4000-8000-000000000001",
  q1Id: "480e0000-0000-4000-8000-000000000010",
  a1Id: "480e0000-0000-4000-8000-000000000011",
  q2Id: "480e0000-0000-4000-8000-000000000020",
  a2Id: "480e0000-0000-4000-8000-000000000021",
  q3Id: "480e0000-0000-4000-8000-000000000030",
  a3Id: "480e0000-0000-4000-8000-000000000031",
  fb1Id: "480e0000-0000-4000-8000-0000000000a1",
  fb2Id: "480e0000-0000-4000-8000-0000000000a2",
  fb3Id: "480e0000-0000-4000-8000-0000000000a3",
  modelId: "claude-haiku-4-5-20251001",
} as const;

/**
 * A FIXED created_at (2026-03-02T12:00:00Z) plus a ±1 h `from`/`to` window on
 * every request. This is load-bearing, not tidiness: the aggregate is scoped by
 * TENANT, and tenant 'ebatt' is shared with every other probe writing to the
 * same local D1. Without the window, `totals.rows === 3` would be an assertion
 * about the whole tenant and would flake or silently pass for the wrong reason.
 * All three rows land in one `strftime('%Y-%W')` bucket by construction.
 */
const SEED_AT = 1772452800;
const WINDOW = `from=${SEED_AT - 3600}&to=${SEED_AT + 3600}`;

const MANUFACTURER = "Shoto";
const Q1_TEXT = "EBATT-480 fixture question one: what vent rate applies?";
const A1_TEXT = "EBATT-480 fixture answer one: 0.05 m3/h per cell at boost.";
const A2_TEXT = "EBATT-480 fixture answer two: derate 0.6 percent per K.";
const A3_TEXT = "EBATT-480 fixture answer three: hold 25 percent EOL margin.";
/** Carries BOTH a comma and a double quote so RA-10 has something to prove. */
const FB2_COMMENT = 'He said "40 A, not 45 A" - check the datasheet';

/** The CSV header, spelled literally rather than imported: an import would
 *  compare `export/route.ts:33-44` with itself and pin nothing (the contract is
 *  the column ORDER, spec §4.3). */
const EXPECTED_CSV_HEADER =
  "created_at_iso,vote,qualifier,model_id,manufacturers,thread_id,message_id,question,answer,comment";

const failures: string[] = [];
const notes: string[] = [];

/** The `RA-` prefix is load-bearing: scripts/ra-floor-guard.sh counts
 *  `PASS  RA-` lines (literal, TWO spaces) as §8.A legs and fails on `FAIL  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

/** A note is NOT a pass — it records a leg deliberately not exercised. */
function note(message: string): void {
  console.log(`  NOTE  ${message}`);
  notes.push(message);
}

/** Run ONE SQL statement against the local D1 file through `node:sqlite`
 *  (scripts/lib/local-d1-sqlite.ts; EBATT-BUGFIX-1247 replaced a
 *  `wrangler d1 execute --local` process per call) and return its rows. */
function sql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** SQL string-literal quoting — doubles embedded single quotes so a JSON payload
 *  can be embedded safely. A malformed literal then fails loudly at seed time. */
function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** `content_json` must be the ARRAY-of-parts shape `extractTextFromContent`
 *  (`chat-store.ts:315-331`) consumes. An object blob such as `{"text":"…"}` is
 *  not an array and renders to the empty string, which would make RA-4 assert
 *  nothing. */
function contentJson(text: string): string {
  return JSON.stringify([{ type: "text", text }]);
}

const SEED_HINT = "run `npx tsx scripts/seed-admin-expert-requests-e2e.ts` first";

/** Delete this probe's own rows, children first. Only 480e ids are touched. */
function cleanup(): void {
  sql(
    `DELETE FROM ai_message_feedback WHERE id IN ('${F.fb1Id}', '${F.fb2Id}', '${F.fb3Id}');`,
  );
  sql(
    `DELETE FROM ai_messages WHERE id IN ('${F.q1Id}', '${F.a1Id}', '${F.q2Id}', '${F.a2Id}', '${F.q3Id}', '${F.a3Id}');`,
  );
  sql(`DELETE FROM ai_threads WHERE id = '${F.threadId}';`);
}

/** One `ai_messages` INSERT. Column list from migrations/0050:64-75 plus the
 *  `model_id` column added by migrations/0074:60. STRICT table → INTEGER
 *  unixepoch()-style seconds, never datetime('now'). */
function insertMessage(
  id: string,
  turnIndex: number,
  role: "user" | "assistant",
  text: string,
  modelId: string | null,
): void {
  sql(
    `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, model_id, created_at)
     VALUES ('${id}', '${F.threadId}', ${turnIndex}, '${role}', ${q(contentJson(text))}, NULL, NULL,
       ${modelId === null ? "NULL" : q(modelId)}, ${SEED_AT});`,
  );
}

/** One `ai_message_feedback` INSERT. 0074 is STRICT with `CHECK (vote IN (-1,1))`,
 *  a qualifier enum CHECK and `UNIQUE (message_id, user_id)` — every column is
 *  bound explicitly rather than left to a default. */
function insertFeedback(
  id: string,
  messageId: string,
  vote: -1 | 1,
  qualifier: string | null,
  comment: string | null,
  manufacturersJson: string | null,
  createdAt: number,
): void {
  sql(
    `INSERT INTO ai_message_feedback
       (id, tenant_id, user_id, thread_id, message_id, vote, qualifier, comment,
        model_id, surfaced_manufacturers_json, created_at, updated_at)
     VALUES ('${id}', '${F.tenantId}', '${F.userId}', '${F.threadId}', '${messageId}',
       ${vote}, ${qualifier === null ? "NULL" : q(qualifier)},
       ${comment === null ? "NULL" : q(comment)}, ${q(F.modelId)},
       ${manufacturersJson === null ? "NULL" : q(manufacturersJson)},
       ${createdAt}, ${createdAt});`,
  );
}

/**
 * Three exchanges, six messages, three feedback rows — parents first.
 *
 * The user turn always sits at `turn_index N-1` of its assistant turn, which is
 * exactly what the list query's LEFT JOIN reads; RA-4 is what proves that join
 * runs on real SQLite. The qualifier mix is deliberate: RA-8 filters on
 * `wrong_numbers` and asserts a STRICTLY smaller count, which is vacuous if
 * every seeded row carries the same qualifier.
 *
 * Vote split: 1 up (great) + 2 down (wrong_numbers, unhelpful). Two rows carry
 * the manufacturer snapshot, one up and one down, so RA-7 asserts a split
 * rather than a presence.
 */
function seed(): void {
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.threadId}', '${F.tenantId}', '${F.userId}', '${F.projectContextId}',
       'archived', 6, ${SEED_AT});`,
  );

  insertMessage(F.q1Id, 0, "user", Q1_TEXT, null);
  insertMessage(F.a1Id, 1, "assistant", A1_TEXT, F.modelId);
  insertMessage(F.q2Id, 2, "user", "EBATT-480 fixture question two.", null);
  insertMessage(F.a2Id, 3, "assistant", A2_TEXT, F.modelId);
  insertMessage(F.q3Id, 4, "user", "EBATT-480 fixture question three.", null);
  insertMessage(F.a3Id, 5, "assistant", A3_TEXT, F.modelId);

  insertFeedback(F.fb1Id, F.a1Id, 1, "great", "EBATT-480 plain comment", `["${MANUFACTURER}"]`, SEED_AT);
  insertFeedback(F.fb2Id, F.a2Id, -1, "wrong_numbers", FB2_COMMENT, `["${MANUFACTURER}"]`, SEED_AT + 60);
  insertFeedback(F.fb3Id, F.a3Id, -1, "unhelpful", null, null, SEED_AT + 120);
}

/** The forged sessions and their FK parents must exist before anything is
 *  seeded or requested. Returns a reason string when they do not. */
function fixtureMissingReason(): string | null {
  const users = sql(`SELECT id FROM users WHERE id IN ('${FIXTURE.adminId}', '${FIXTURE.askerId}');`);
  const sessions = sql(
    `SELECT id FROM user_sessions WHERE id IN ('${FIXTURE.adminSessionId}', '${FIXTURE.userSessionId}');`,
  );
  const projects = sql(`SELECT id FROM project_contexts WHERE id = '${FIXTURE.projectContextId}';`);
  if (users.length === 2 && sessions.length === 2 && projects.length === 1) return null;
  return `EBATT-286 fixture rows are missing from local D1 (users=${users.length}/2, sessions=${sessions.length}/2, project=${projects.length}/1) — ${SEED_HINT}`;
}

interface Res {
  status: number;
  headers: Headers;
  text: string;
}

/** Read-only GET. `retries: 0` on purpose — a silent retry would mask the very
 *  preview stall this gate exists to surface (#557). No Origin header → the
 *  realistic same-origin server path. */
async function get(pathWithQuery: string, cookie?: string): Promise<Res> {
  return probeFetch(
    `${BASE_URL}${pathWithQuery}`,
    { method: "GET", headers: cookie ? { cookie } : undefined },
    { retries: 0, label: `EBATT-480 GET ${pathWithQuery}` },
  );
}

function json(res: Res): Record<string, unknown> {
  try {
    return JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function errorType(res: Res): unknown {
  return (json(res).error as { type?: unknown } | undefined)?.type;
}

interface FeedbackRowView {
  messageId?: string;
  answerText?: string;
  questionText?: string | null;
}

interface AggregateView {
  byWeek?: Array<{ week: string; up: number; down: number }>;
  byManufacturer?: Array<{ manufacturer: string; up: number; down: number }>;
  totals?: { up: number; down: number; rows: number };
}

const LIST_PATH = `/api/v1/admin/ai-feedback?page=1&pageSize=20&${WINDOW}`;
const AGGREGATE_PATH = `/api/v1/admin/ai-feedback/aggregate?${WINDOW}`;
const EXPORT_PATH = `/api/v1/admin/ai-feedback/export?${WINDOW}`;

/** RA-1 … RA-12. Ordered, but each leg is independent — none mutates state. */
async function runHttpLegs(): Promise<void> {
  // RA-1 / RA-2 — the authz boundary at the edge, asserting the error TYPE and
  // not merely the status: a 401 with the wrong envelope would still break the
  // Sprint 5 tab's error handling.
  const unauth = await get(LIST_PATH);
  check(
    "RA-1 cookie-free GET /api/v1/admin/ai-feedback → 401 with error.type 'authentication_error'",
    unauth.status === 401 && errorType(unauth) === "authentication_error",
    `got ${unauth.status} ${unauth.text.slice(0, 300)}`,
  );

  const forbidden = await get(LIST_PATH, USER_COOKIE);
  check(
    "RA-2 plain-user session GET /api/v1/admin/ai-feedback → 403 with error.type 'authorization_error'",
    forbidden.status === 403 && errorType(forbidden) === "authorization_error",
    `got ${forbidden.status} ${forbidden.text.slice(0, 300)}`,
  );

  // RA-3 — the two-level LEFT JOIN parsed and executed by real SQLite. A 500
  // here is the live-Worker-500 class this gate exists to catch.
  const list = await get(LIST_PATH, ADMIN_COOKIE);
  const listResult = (json(list).result ?? {}) as { rows?: FeedbackRowView[] };
  const rows = listResult.rows;
  check(
    "RA-3 admin session GET /api/v1/admin/ai-feedback → 200 and result.rows is an array (the two-level LEFT JOIN runs on real SQLite)",
    list.status === 200 && Array.isArray(rows),
    `got ${list.status} ${list.text.slice(0, 400)}`,
  );

  // RA-4 — the join's OUTPUT, not just its shape: `answerText` proves
  // extractTextFromContent ran over real content_json, and `questionText`
  // proves the `turn_index - 1` / role='user' half of the join matched.
  const seededRow = (rows ?? []).find((r) => r.messageId === F.a1Id);
  check(
    "RA-4 the seeded a1 row is present with a non-empty answerText and the questionText joined from turn_index-1",
    seededRow !== undefined &&
      (seededRow.answerText ?? "").length > 0 &&
      seededRow.questionText === Q1_TEXT,
    `got ${JSON.stringify(seededRow ?? (rows ?? []).map((r) => r.messageId))}`,
  );

  // RA-5 — strftime('%Y-%W', …, 'unixepoch') is valid SQLite. A wrong modifier
  // list does not error, it buckets everything into one wrong (or null) key.
  const agg = await get(AGGREGATE_PATH, ADMIN_COOKIE);
  const aggregate = (json(agg).result ?? {}) as AggregateView;
  check(
    "RA-5 admin session GET /api/v1/admin/ai-feedback/aggregate → 200 (the strftime('%Y-%W', …, 'unixepoch') GROUP BY executes)",
    agg.status === 200,
    `got ${agg.status} ${agg.text.slice(0, 400)}`,
  );

  // RA-6 — arithmetic over the seeded window, not shape. The from/to window is
  // what makes `rows === 3` an assertion about THIS probe's rows.
  check(
    "RA-6 aggregate over the seeded window reports totals.rows=3 (up 1 / down 2) in exactly ONE byWeek bucket",
    aggregate.totals?.rows === 3 &&
      aggregate.totals?.up === 1 &&
      aggregate.totals?.down === 2 &&
      (aggregate.byWeek ?? []).length === 1,
    `totals=${JSON.stringify(aggregate.totals)} byWeek=${JSON.stringify(aggregate.byWeek)}`,
  );

  // RA-7 — the §2.4 manufacturer contract, live. Two of the three rows carry
  // the snapshot, one up and one down, so this is a split and not a presence.
  const mfg = (aggregate.byManufacturer ?? []).find((m) => m.manufacturer === MANUFACTURER);
  check(
    `RA-7 byManufacturer carries '${MANUFACTURER}' with the seeded 1 up / 1 down split`,
    mfg !== undefined && mfg.up === 1 && mfg.down === 1,
    `byManufacturer=${JSON.stringify(aggregate.byManufacturer)}`,
  );

  // RA-8 — the qualifier filter reaches the SQL. Strictly less than RA-6's
  // count, which the mixed-qualifier seed above is what makes meaningful.
  const filtered = await get(`${AGGREGATE_PATH}&qualifier=wrong_numbers`, ADMIN_COOKIE);
  const filteredAgg = (json(filtered).result ?? {}) as AggregateView;
  check(
    "RA-8 aggregate?qualifier=wrong_numbers → 200 and totals.rows is STRICTLY less than the unfiltered 3",
    filtered.status === 200 &&
      typeof filteredAgg.totals?.rows === "number" &&
      filteredAgg.totals.rows > 0 &&
      filteredAgg.totals.rows < 3,
    `got ${filtered.status} totals=${JSON.stringify(filteredAgg.totals)}`,
  );

  // RA-9 — the export really answers as a CSV attachment on the wire. Headers
  // are read from the response, not inferred from the route source.
  const csv = await get(EXPORT_PATH, ADMIN_COOKIE);
  const contentType = csv.headers.get("content-type") ?? "";
  const disposition = csv.headers.get("content-disposition") ?? "";
  check(
    "RA-9 admin GET /api/v1/admin/ai-feedback/export → 200, content-type starts 'text/csv', content-disposition contains 'attachment;'",
    csv.status === 200 &&
      contentType.startsWith("text/csv") &&
      disposition.includes("attachment;"),
    `got ${csv.status} content-type='${contentType}' content-disposition='${disposition}'`,
  );

  // RA-10 — the column ORDER contract plus RFC 4180 quoting of a comment that
  // really contains a comma and a double quote. This is the leg that would have
  // caught a corrupted curation feed.
  const csvLines = csv.text.split("\n");
  const expectedQuotedComment = `"${FB2_COMMENT.replace(/"/g, '""')}"`;
  check(
    "RA-10 CSV line 1 is the exact ten-column header and the seeded comment's ',' and '\"' come back quoted with doubled quotes",
    csvLines[0] === EXPECTED_CSV_HEADER && csv.text.includes(expectedQuotedComment),
    `header='${csvLines[0]}'; expected quoted comment ${expectedQuotedComment} ${csv.text.includes(expectedQuotedComment) ? "present" : "ABSENT"}`,
  );

  // RA-11 — an unauthenticated export must NOT download as a spreadsheet. The
  // body is parsed as JSON, so a CSV-bodied 401 fails this leg.
  const csvUnauth = await get(EXPORT_PATH);
  check(
    "RA-11 cookie-free GET …/export → 401 with a JSON body (error.type 'authentication_error'), never a CSV",
    csvUnauth.status === 401 && errorType(csvUnauth) === "authentication_error",
    `got ${csvUnauth.status} content-type='${csvUnauth.headers.get("content-type") ?? ""}' ${csvUnauth.text.slice(0, 300)}`,
  );

  // RA-12 — WHAT THIS PROVES AND WHAT IT DOES NOT (Claim ↔ Effect Parity,
  // .claude/rules/quality-gates.md). It proves the /admin-13 route module graph
  // RESOLVES AND RENDERS on workerd after the Sprint 6 admin-tabs.tsx edit — an
  // unresolvable `AiFeedbackTab` import would throw during the RSC render and
  // there would be no clean 200 carrying the page metadata. It does NOT prove
  // the tab is visible: AdminDashboardClient is client-rendered and
  // authState-gated, so its <h1> (AdminDashboardClient.tsx:191) is absent from
  // the initial HTML. The string matched below is the metadata.title from
  // src/app/admin-13/page.tsx:10.
  const page = await get("/admin-13", ADMIN_COOKIE);
  check(
    "RA-12 GET /admin-13 → 200 and the SSR HTML carries the 'Admin Dashboard' page metadata — the route's module graph resolves and renders on workerd after the registry edit (NOT proof the tab is displayed)",
    page.status === 200 && page.text.includes("Admin Dashboard"),
    `got ${page.status} ${page.text.slice(0, 300)}`,
  );
}

/** Twelve loud, individually-named skips. Twelve QUIET skips would be exactly
 *  the silent-green failure this gate exists to prevent. */
function noteHttpLegsUnexercised(reason: string): void {
  const legs: Array<[string, string]> = [
    ["RA-1", "cookie-free list GET → 401 authentication_error"],
    ["RA-2", "plain-user list GET → 403 authorization_error"],
    ["RA-3", "admin list GET → 200 with result.rows (two-level LEFT JOIN on real SQLite)"],
    ["RA-4", "the seeded row carries answerText and the joined questionText"],
    ["RA-5", "admin aggregate GET → 200 (strftime('%Y-%W', …, 'unixepoch') executes)"],
    ["RA-6", "totals.rows=3 (1 up / 2 down) in exactly one byWeek bucket"],
    ["RA-7", `byManufacturer carries '${MANUFACTURER}' with the seeded 1 up / 1 down split`],
    ["RA-8", "qualifier=wrong_numbers → totals.rows strictly less than 3"],
    ["RA-9", "export GET → 200 text/csv attachment"],
    ["RA-10", "CSV header column order and comma/quote escaping of a real comment"],
    ["RA-11", "cookie-free export GET → 401 with a JSON body, never a CSV"],
    ["RA-12", "GET /admin-13 → 200 (the route's module graph resolves after the registry edit)"],
  ];
  for (const [id, what] of legs) {
    note(`${id} NOT EXERCISED (${reason}): ${what}`);
  }
}

/** Is a preview actually listening? Only consulted when REQUIRE_HTTP_LEGS is unset. */
async function previewReachable(): Promise<boolean> {
  try {
    await probeFetch(
      `${BASE_URL}/api/v1/health`,
      { method: "GET" },
      { timeoutMs: 4000, retries: 0, label: "EBATT-480 preview ping" },
    );
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-480 admin AI-feedback runtime acceptance (D1 local seed; HTTP against ${BASE_URL})`,
  );

  const missing = fixtureMissingReason();
  if (missing !== null) {
    // Fail-closed under REQUIRE_HTTP_LEGS: an unseeded CI run is a
    // misconfiguration, and reporting it as a skip would be a false green.
    if (REQUIRE_HTTP_LEGS) {
      check("RA-1 the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, missing);
      console.error(`\nFAILED 1 assertion(s):\n  - ${missing}`);
      process.exit(1);
    }
    noteHttpLegsUnexercised(missing);
    console.log(`\nNOTES (legs not exercised — a note is NOT a pass): ${notes.length}`);
    for (const n of notes) console.log(`  - ${n}`);
    return;
  }

  cleanup();
  seed();

  try {
    if (REQUIRE_HTTP_LEGS || (await previewReachable())) {
      await runHttpLegs();
    } else {
      noteHttpLegsUnexercised(
        `no preview reachable at ${BASE_URL}. This is the designed in-dispatch outcome ` +
          "(booting one pays a 45-min opennext build, #333) and is NOT a pass; CI runs " +
          "them fail-closed under REQUIRE_HTTP_LEGS=1",
      );
    }
  } finally {
    cleanup();
  }

  if (notes.length > 0) {
    console.log(`\nNOTES (legs not exercised — a note is NOT a pass): ${notes.length}`);
    for (const n of notes) console.log(`  - ${n}`);
  }

  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(
    REQUIRE_HTTP_LEGS
      ? "\nAll assertions passed (RA-1…RA-12, fail-closed)."
      : "\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.",
  );
}

void main().catch((err) => {
  console.error(`EBATT-480 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
