/**
 * EBATT-479 §8.A runtime acceptance (Sprint 6, FINAL) — browser-free gate for
 * the three shipped assistant-feedback routes.
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. Every Sprint 4/5 test mocks
 * `@/lib/ai/feedback-store`, so the green vitest run proves nothing about
 * whether the SQL actually runs on real SQLite, whether `ON CONFLICT
 * (message_id, user_id)` really keeps ONE row across a vote flip, whether the
 * `vote IN (-1,1)` CHECK is enforced by the engine, or — the load-bearing one —
 * whether the manufacturer snapshot really reaches the assistant turn's SIBLING
 * `role:'tool'` rows.
 *
 * RA-3 IS THE POINT OF THIS FILE. Spec §2.3: an implementation that reads
 * `owned.tool_results_json` compiles, passes every mocked test, and silently
 * stores "[]" forever, because that column is ALWAYS NULL on an assistant row
 * (chat/route.ts writes tool results to separate sibling rows). The fixture
 * therefore seeds that column as NULL on the assistant row on purpose, and
 * RA-3 additionally asserts a THIRD manufacturer belonging to the NEXT
 * assistant turn is ABSENT — which is the only way to exercise
 * `listToolResultsForTurn`'s subquery upper bound (feedback-store.ts:115-118).
 *
 * TWO LEG CLASSES — a deliberate design constraint, not a shortcut.
 *   SQL legs  (RA-0, RA-11) need only the local D1 file (`node:sqlite`). Seconds,
 *             safe inside a bounded agent dispatch.
 *   HTTP legs (RA-1…RA-10) need a BOOTED preview, which costs a ~45-minute
 *             `opennextjs-cloudflare build` (#333). They are gated:
 *
 *   REQUIRE_HTTP_LEGS=1  RA-1…RA-10 MUST run and pass; an unreachable preview or
 *                        a missing E2E_SESSION_COOKIE is a FAILURE (exit 1). Set
 *                        in the CI step, where the preview is already up.
 *   unset (default)      Ping BASE_URL once; reachable → run them, unreachable →
 *                        note() EACH of the ten as NOT EXERCISED and judge on
 *                        the SQL legs. A skip is NOT a pass and is printed loudly.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0074
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # prints exports; eval them
 *   npm run verify:runtime:ai-feedback-api
 *   # HTTP legs additionally need a booted preview + E2E_SESSION_COOKIE.
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed. If
 * RA-3 or RA-11 fails, that is a FINDING against already-merged Sprint 1 code or
 * 0074 DDL — do NOT edit the assertion to make it green (spec §8.A, plan §11).
 * If RA-8/RA-10 show a genuine body divergence between "missing" and "foreign",
 * that is an existence leak: escalate, do not adjust the probe.
 */

import { runSqlite } from "./lib/local-d1-sqlite";
import { probeFetch } from "./lib/probe-fetch";
// `SESSION_CONFIG` IS imported from src/, the one permitted exception to §8.A's
// no-src-imports rule: it is request plumbing (a cookie name,
// src/lib/auth/types.ts = "ebatt_session"), never an asserted value. Same
// exception taken at verify-ebatt-471-feedback-schema-runtime.ts:53-57.
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE ?? "";

/**
 * Fixtures — UUID namespace 479e0000-…, distinct from 269e / 294e / 296e / 333e /
 * 339e / 471e (registry at scripts/seed-runtime-acceptance-e2e.ts).
 *
 * The probe seeds its OWN project_contexts row rather than reusing
 * E2E_PROJECT_ID. migrations/0050_ai-chat-history.sql:50-52 carries
 * `UNIQUE INDEX idx_ai_threads_active_per_project ON ai_threads(user_id,
 * project_context_id) WHERE status='active'`, and the local D1 is SHARED across
 * every probe in one CI job — seeding an active thread on the shared fixture
 * project would collide with a sibling probe's active thread, and deleting that
 * row to make room would corrupt its fixtures. A distinct project_context_id
 * makes the index pair unique BY CONSTRUCTION.
 *
 * Owner and non-owner identities are REUSED, never re-seeded, so
 * E2E_SESSION_COOKIE authenticates as the owner of the 479e project.
 */
const F = {
  tenantId: "ebatt",
  userId: "339e0000-0000-4000-8000-000000000001",
  nonOwnerUserId: "339e0000-0000-4000-8000-000000000011",
  projectId: "479e0000-0000-4000-8000-000000000001",
  projectCode: "E2E-479",
  threadId: "479e0000-0000-4000-8000-000000000002",
  /** turn_index 1 — the message under test. tool_results_json NULL by design. */
  assistantId: "479e0000-0000-4000-8000-000000000003",
  /** turn_index 2 — sibling tool row naming MFG_A. */
  toolAId: "479e0000-0000-4000-8000-000000000004",
  /** turn_index 3 — sibling tool row naming MFG_B. */
  toolBId: "479e0000-0000-4000-8000-000000000005",
  /** turn_index 4 — the NEXT assistant turn, i.e. the subquery's upper bound. */
  assistant2Id: "479e0000-0000-4000-8000-000000000006",
  /** turn_index 5 — belongs to the SECOND turn; MUST NOT be collected. */
  toolCId: "479e0000-0000-4000-8000-000000000007",
  /** Thread owned by the NON-owner — the cross-user 404 fixture. */
  foreignThreadId: "479e0000-0000-4000-8000-000000000008",
  foreignAssistantId: "479e0000-0000-4000-8000-000000000009",
  /** Never seeded — the "missing" half of the RA-8 collapse comparison. */
  randomMissingId: "479e0000-0000-4000-8000-0000000000ff",
  /** Literal — this probe makes NO model call (spec §8.A). */
  modelId: "claude-haiku-4-5-20251001",
} as const;

/** Atlas-shaped tool payload. */
const MFG_A = "EnerSys";
/** Battery-recommendation-shaped tool payload. */
const MFG_B = "Saft";
/** Belongs to the SECOND assistant turn — RA-3 asserts this is ABSENT. */
const MFG_C = "Exide";

const failures: string[] = [];
const notes: string[] = [];

/** The `RA-` prefix is load-bearing: scripts/ra-floor-guard.sh:44 counts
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
 *  `wrangler d1 execute --local` process per call) and return its rows. A
 *  failure carries SQLite's own message, e.g. `CHECK constraint failed: …`. */
function sql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/**
 * Run SQL EXPECTING failure. Returns the error text (plus any stdout/stderr it
 * carries), or null if the statement unexpectedly SUCCEEDED.
 *
 * The CALLER must match the returned text against the SPECIFIC expected
 * constraint. Accepting any failure as a pass would let a foreign-key error, a
 * syntax typo or a missing table masquerade as a satisfied CHECK assertion.
 */
function sqlExpectFailure(command: string): string | null {
  try {
    sql(command);
    return null;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message?: string };
    return `${err.stdout ?? ""}${err.stderr ?? ""}${err.message ?? ""}`;
  }
}

/** wrangler 4.x `d1 execute --local --json` serialises SQL NULL as the JS STRING
 *  "null" in some result shapes. Normalise both spellings to a real null. Safe:
 *  none of the asserted values is ever the literal string "null". */
function nz(v: unknown): unknown {
  return v === "null" ? null : v;
}

/** SQL string-literal quoting — doubles embedded single quotes so a JSON payload
 *  can be embedded safely. A malformed literal then fails loudly at seed time. */
function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const SEED_HINT = "run `npx tsx scripts/seed-runtime-acceptance-e2e.ts` first";

/** Delete this probe's own rows, children first. Only 479e ids are touched — the
 *  probe must NEVER delete or mutate a row it did not create. */
function cleanup(): void {
  sql(
    `DELETE FROM ai_message_feedback WHERE message_id IN ('${F.assistantId}', '${F.assistant2Id}', '${F.foreignAssistantId}');`,
  );
  sql(
    `DELETE FROM ai_messages WHERE id IN ('${F.assistantId}', '${F.toolAId}', '${F.toolBId}', '${F.assistant2Id}', '${F.toolCId}', '${F.foreignAssistantId}');`,
  );
  sql(`DELETE FROM ai_threads WHERE id IN ('${F.threadId}', '${F.foreignThreadId}');`);
  sql(`DELETE FROM project_contexts WHERE id = '${F.projectId}';`);
}

/** One `ai_messages` INSERT. Column list from migrations/0050:64-75 plus the
 *  `model_id` column added by migrations/0074:60. STRICT table → INTEGER
 *  unixepoch(), never datetime('now'). */
function insertMessage(
  id: string,
  threadId: string,
  turnIndex: number,
  role: "assistant" | "tool",
  contentJson: string,
  toolResultsJson: string | null,
  modelId: string | null,
): void {
  sql(
    `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_results_json, model_id, created_at)
     VALUES ('${id}', '${threadId}', ${turnIndex}, '${role}', ${q(contentJson)},
       ${toolResultsJson === null ? "NULL" : q(toolResultsJson)},
       ${modelId === null ? "NULL" : q(modelId)}, unixepoch());`,
  );
}

/**
 * Seed project → threads → messages (parents first). `project_contexts` is NOT
 * strict and uses TEXT datetime('now'); `ai_threads`/`ai_messages` ARE strict and
 * use INTEGER unixepoch(). Mixing those is the classic STRICT insert failure —
 * the column lists mirror verify-ebatt-471-feedback-schema-runtime.ts:176-192.
 *
 * Every message needs a DISTINCT turn_index: UNIQUE INDEX
 * idx_ai_messages_thread_turn (0050:77-78) is on (thread_id, turn_index), so
 * sibling tool rows cannot share the assistant's index.
 */
function seed(): void {
  sql(
    `INSERT INTO project_contexts
       (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
     VALUES ('${F.projectId}', '${F.tenantId}', '${F.userId}', 'E2E EBATT-479 Feedback API',
       'battery', NULL, '${F.projectCode}', datetime('now'), datetime('now'));`,
  );

  // Owner thread. The foreign thread below reuses the SAME project but a
  // different user, so idx_ai_threads_active_per_project(user_id,
  // project_context_id) stays unique by construction.
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.threadId}', '${F.tenantId}', '${F.userId}', '${F.projectId}', 'active', 3, unixepoch());`,
  );
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.foreignThreadId}', '${F.tenantId}', '${F.nonOwnerUserId}', '${F.projectId}', 'active', 1, unixepoch());`,
  );

  // turn 1 — the assistant row under test. tool_results_json is NULL ON PURPOSE:
  // that NULL is the entire §2.3 trap RA-3 guards (see the file header).
  insertMessage(
    F.assistantId,
    F.threadId,
    1,
    "assistant",
    '{"text":"EBATT-479 runtime acceptance fixture answer."}',
    null,
    F.modelId,
  );
  // turns 2 and 3 — the SIBLING tool rows the snapshot must actually come from.
  // Shapes are the real ones from spec §4.4 (Atlas / battery recommendation).
  insertMessage(
    F.toolAId,
    F.threadId,
    2,
    "tool",
    '{"text":"tool a"}',
    JSON.stringify({ recommendations: [{ manufacturerName: MFG_A }] }),
    null,
  );
  insertMessage(
    F.toolBId,
    F.threadId,
    3,
    "tool",
    '{"text":"tool b"}',
    JSON.stringify({ recommendation: { battery: { manufacturer: MFG_B } } }),
    null,
  );
  // turn 4 — the NEXT assistant turn. This row is the subquery upper bound in
  // listToolResultsForTurn (feedback-store.ts:115-118).
  insertMessage(
    F.assistant2Id,
    F.threadId,
    4,
    "assistant",
    '{"text":"EBATT-479 second turn."}',
    null,
    null,
  );
  // turn 5 — a tool row belonging to turn 4. RA-3 asserts MFG_C is ABSENT; if it
  // appears, the upper bound is not being honoured.
  insertMessage(
    F.toolCId,
    F.threadId,
    5,
    "tool",
    '{"text":"tool c"}',
    JSON.stringify({ recommendations: [{ manufacturerName: MFG_C }] }),
    null,
  );

  // The non-owner's assistant message — the "foreign" half of RA-8.
  insertMessage(
    F.foreignAssistantId,
    F.foreignThreadId,
    1,
    "assistant",
    '{"text":"EBATT-479 foreign-user answer."}',
    null,
    F.modelId,
  );
}

/** RA-0 — the reused seeded identities must exist before anything FKs to them.
 *  PRAGMA foreign_keys is ON in this context, so a missing seed would otherwise
 *  surface as an opaque FK error from the project INSERT. */
function runRA0(): void {
  const users = sql(
    `SELECT id FROM users WHERE id IN ('${F.userId}', '${F.nonOwnerUserId}');`,
  );
  check(
    "RA-0 the seeded runtime-acceptance owner (339e…001) and non-owner (339e…011) exist in local D1",
    users.length === 2,
    `got ${JSON.stringify(users)} — ${SEED_HINT}`,
  );
}

/** RA-11 — the `vote IN (-1,1)` CHECK is ENFORCED by real SQLite, not merely
 *  written down. SQL-only, so it runs regardless of preview reachability.
 *  If this fails it is a FINDING against merged 0074 DDL — do NOT weaken it. */
function runRA11(): void {
  const err = sqlExpectFailure(
    `INSERT INTO ai_message_feedback (id, tenant_id, user_id, thread_id, message_id, vote, qualifier)
     VALUES ('479e0000-0000-4000-8000-0000000000fe', '${F.tenantId}', '${F.userId}',
       '${F.threadId}', '${F.assistantId}', 0, NULL);`,
  );
  check(
    "RA-11 a direct INSERT with vote=0 is REJECTED by the vote CHECK constraint on real SQLite",
    err !== null && /CHECK constraint failed/i.test(err),
    err === null
      ? "the INSERT unexpectedly SUCCEEDED — the vote CHECK is not enforced"
      : `failed, but not with a CHECK violation: ${err.slice(0, 300)}`,
  );
  // Belt and braces: if it DID succeed, do not leave the row behind.
  sql(`DELETE FROM ai_message_feedback WHERE id = '479e0000-0000-4000-8000-0000000000fe';`);
}

interface ProbeResponse {
  status: number;
  text: string;
}

function ownerHeaders(): Record<string, string> {
  return { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}`, "content-type": "application/json" };
}

/** Mutating probes must NEVER retry (scripts/lib/probe-fetch.ts:70-73): a
 *  retried POST would double-count against the 30/h limiter and could make an
 *  upsert look idempotent for the wrong reason. */
async function postFeedback(
  messageId: string,
  body: Record<string, unknown>,
  authenticated = true,
): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/messages/${messageId}/feedback`,
    {
      method: "POST",
      headers: authenticated ? ownerHeaders() : { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: `EBATT-479 POST feedback ${messageId}` },
  );
}

async function deleteFeedback(messageId: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/messages/${messageId}/feedback`,
    { method: "DELETE", headers: ownerHeaders() },
    { retries: 0, label: `EBATT-479 DELETE feedback ${messageId}` },
  );
}

async function getThreadFeedback(threadId: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/threads/${threadId}/feedback`,
    { method: "GET", headers: ownerHeaders() },
    { retries: 0, label: `EBATT-479 GET thread feedback ${threadId}` },
  );
}

/** Normalised comparison key for RA-8/RA-10. Raw `res.text` CANNOT be compared:
 *  metadata.requestId and metadata.responseTimeMs differ per response, so a raw
 *  comparison would fail for the wrong reason. The collapse property is about
 *  the STATUS and the ERROR object; those are what get compared. */
function errorSignature(res: ProbeResponse): string {
  let error: unknown = null;
  try {
    error = (JSON.parse(res.text) as { error?: unknown }).error ?? null;
  } catch {
    error = { unparseable: res.text.slice(0, 200) };
  }
  return `${res.status} ${JSON.stringify(error)}`;
}

function feedbackRows(messageId: string): Array<Record<string, unknown>> {
  return sql(
    `SELECT vote, qualifier, comment, model_id, surfaced_manufacturers_json,
            created_at, updated_at
       FROM ai_message_feedback
      WHERE message_id = '${messageId}' AND user_id = '${F.userId}';`,
  );
}

/**
 * RA-1 … RA-10. STRICTLY ORDERED — later legs read state earlier legs created.
 * Do not parallelise and do not reorder.
 *
 * Rate limiter (spec §2.6): this sequence issues 6 owner-authenticated writes
 * against a 30/h/user in-memory per-isolate bucket. 6 << 30 for one run and CI
 * boots a fresh preview per job, so a 429 here means the limiter, not the route.
 */
async function runHttpLegs(): Promise<void> {
  // RA-1 — the blunt one: not 500, not 404.
  const post1 = await postFeedback(F.assistantId, {
    vote: -1,
    qualifier: "wrong_numbers",
    comment: "EBATT-479 runtime acceptance",
  });
  let post1Ok = false;
  try {
    post1Ok = post1.status === 200 && (JSON.parse(post1.text) as { success?: boolean }).success === true;
  } catch {
    post1Ok = false;
  }
  check(
    "RA-1 authenticated POST /api/v1/ai/messages/{id}/feedback on an owned assistant message → 200 success",
    post1Ok,
    `got ${post1.status} ${post1.text.slice(0, 400)}`,
  );

  // RA-2 — the write really reached D1 (the mocked suite cannot see this).
  const rows1 = feedbackRows(F.assistantId);
  const row1 = rows1[0] ?? {};
  check(
    "RA-2 exactly ONE ai_message_feedback row exists in D1 with vote=-1, qualifier='wrong_numbers'",
    rows1.length === 1 && Number(row1.vote) === -1 && nz(row1.qualifier) === "wrong_numbers",
    `got ${JSON.stringify(rows1)}`,
  );

  // RA-3 — THE §2.3 GUARD. The snapshot must come from the turn's SIBLING tool
  // rows (turns 2 and 3), not from the assistant row's always-NULL
  // tool_results_json; and it must STOP at the next non-tool row, so the third
  // manufacturer (turn 5, belonging to turn 4) must be ABSENT. If this fails,
  // it is a finding against shipped Sprint 1 code — do NOT weaken the assertion.
  let surfaced: unknown[] = [];
  try {
    const parsed = JSON.parse(String(nz(row1.surfaced_manufacturers_json) ?? "null"));
    surfaced = Array.isArray(parsed) ? parsed : [];
  } catch {
    surfaced = [];
  }
  check(
    `RA-3 surfaced_manufacturers_json contains BOTH sibling-tool manufacturers ('${MFG_A}', '${MFG_B}') and NOT the next turn's ('${MFG_C}')`,
    surfaced.includes(MFG_A) && surfaced.includes(MFG_B) && !surfaced.includes(MFG_C),
    `got ${JSON.stringify(nz(row1.surfaced_manufacturers_json) ?? null)}`,
  );

  // RA-4 — model_id is a SNAPSHOT taken from the assistant row, not a read-time join.
  check(
    `RA-4 the feedback row snapshots model_id === '${F.modelId}' from the assistant message`,
    nz(row1.model_id) === F.modelId,
    `got ${JSON.stringify(nz(row1.model_id) ?? null)}`,
  );

  // RA-9's first observation — one entry for the voted message, taken here
  // because RA-6 below retracts it. Held in a local; the leg is emitted once.
  const getAfterVote = await getThreadFeedback(F.threadId);
  let afterVoteOk = false;
  try {
    const list = (JSON.parse(getAfterVote.text) as { result?: { feedback?: Array<{ messageId?: string }> } })
      .result?.feedback ?? [];
    afterVoteOk =
      getAfterVote.status === 200 && list.length === 1 && list[0]?.messageId === F.assistantId;
  } catch {
    afterVoteOk = false;
  }

  // RA-5 — the ON CONFLICT fence: a vote flip UPDATES, it does not duplicate.
  //
  // The 1100 ms sleep is MANDATORY, not cosmetic. created_at and updated_at are
  // both second-granularity `unixepoch()`, so a re-POST landing in the same
  // wall-clock second makes a CORRECT implementation fail `updated_at >
  // created_at`. Sleeping past a second boundary makes the strict comparison
  // deterministic.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const post2 = await postFeedback(F.assistantId, { vote: 1 });
  const rows2 = feedbackRows(F.assistantId);
  const row2 = rows2[0] ?? {};
  check(
    "RA-5 a second POST flipping the vote UPSERTS: still ONE row, vote=1, updated_at > created_at",
    post2.status === 200 &&
      rows2.length === 1 &&
      Number(row2.vote) === 1 &&
      Number(row2.updated_at) > Number(row2.created_at),
    `POST ${post2.status} ${post2.text.slice(0, 200)}; row ${JSON.stringify(row2)}`,
  );

  // RA-6 — retraction really deletes, and retracting nothing is the same 404.
  const del1 = await deleteFeedback(F.assistantId);
  let del1Ok = false;
  try {
    del1Ok =
      del1.status === 200 &&
      (JSON.parse(del1.text) as { result?: { retracted?: boolean } }).result?.retracted === true;
  } catch {
    del1Ok = false;
  }
  const afterDelete = feedbackRows(F.assistantId);
  const del2 = await deleteFeedback(F.assistantId);
  check(
    "RA-6 DELETE → 200 {retracted:true}, D1 read-back 0 rows, and a SECOND DELETE → 404",
    del1Ok && afterDelete.length === 0 && del2.status === 404,
    `first ${del1.status} ${del1.text.slice(0, 200)}; rows ${JSON.stringify(afterDelete)}; second ${del2.status} ${del2.text.slice(0, 200)}`,
  );

  // RA-9 — the read route, both ends of the lifecycle, as ONE leg (the spec
  // fixes the leg numbering; two check() calls would inflate the RA census).
  const getAfterRetract = await getThreadFeedback(F.threadId);
  let afterRetractOk = false;
  try {
    const list = (JSON.parse(getAfterRetract.text) as { result?: { feedback?: unknown[] } })
      .result?.feedback ?? [];
    afterRetractOk = getAfterRetract.status === 200 && list.length === 0;
  } catch {
    afterRetractOk = false;
  }
  check(
    "RA-9 GET /api/v1/ai/threads/{id}/feedback returns the caller's ONE vote after RA-1 and an EMPTY list after RA-6",
    afterVoteOk && afterRetractOk,
    `after-vote: ${getAfterVote.status} ${getAfterVote.text.slice(0, 250)}; after-retract: ${getAfterRetract.status} ${getAfterRetract.text.slice(0, 250)}`,
  );

  // RA-7 — auth precedes the limiter (route.ts:102 before :114), so an
  // unauthenticated flood never burns quota and never writes.
  const unauth = await postFeedback(F.assistantId, { vote: 1 }, false);
  const unauthRows = feedbackRows(F.assistantId);
  check(
    "RA-7 POST with NO session cookie → 401 and writes nothing (D1 read-back still 0 rows)",
    unauth.status === 401 && unauthRows.length === 0,
    `got ${unauth.status} ${unauth.text.slice(0, 250)}; rows ${JSON.stringify(unauthRows)}`,
  );

  // RA-8 — the §2.5 collapse property against the live runtime. A foreign user's
  // message and a never-seeded id must be INDISTINGUISHABLE. A genuine
  // divergence here is an existence leak (a security finding), not a probe bug.
  const foreign = await postFeedback(F.foreignAssistantId, { vote: 1 });
  const missing = await postFeedback(F.randomMissingId, { vote: 1 });
  const foreignSig = errorSignature(foreign);
  const missingSig = errorSignature(missing);
  check(
    "RA-8 POST to another user's message and to a never-seeded id both → 404 'Message not found' with an IDENTICAL error body",
    foreign.status === 404 && missing.status === 404 && foreignSig === missingSig,
    `foreign: ${foreignSig}; missing: ${missingSig}`,
  );

  // RA-10 — the read route's own collapse: it NEVER 404s, and a foreign thread
  // is indistinguishable from an owned thread with no votes (which RA-9's
  // after-retract observation just established).
  const foreignGet = await getThreadFeedback(F.foreignThreadId);
  let foreignGetOk = false;
  try {
    const body = JSON.parse(foreignGet.text) as {
      success?: boolean;
      result?: { feedback?: unknown[] };
    };
    foreignGetOk =
      foreignGet.status === 200 && body.success === true && (body.result?.feedback ?? []).length === 0;
  } catch {
    foreignGetOk = false;
  }
  check(
    "RA-10 GET on ANOTHER user's thread → 200 {feedback: []} (never 404) — identical in status and shape to an owned empty thread",
    foreignGetOk && foreignGet.status === getAfterRetract.status,
    `foreign: ${foreignGet.status} ${foreignGet.text.slice(0, 250)}; owned-empty: ${getAfterRetract.status}`,
  );
}

/** Ten loud, individually-named skips. Ten QUIET skips would be exactly the
 *  silent-green failure this gate exists to prevent. */
function noteHttpLegsUnexercised(reason: string): void {
  const legs: Array<[string, string]> = [
    ["RA-1", "authenticated POST → 200 on an owned assistant message"],
    ["RA-2", "D1 read-back: exactly one row with the posted vote/qualifier"],
    ["RA-3", "surfaced_manufacturers_json comes from SIBLING tool rows and stops at the next turn (§2.3)"],
    ["RA-4", "model_id snapshot equals the assistant row's model_id"],
    ["RA-5", "vote flip upserts to ONE row with updated_at > created_at"],
    ["RA-6", "DELETE retracts, read-back 0 rows, second DELETE 404s"],
    ["RA-7", "unauthenticated POST → 401 and writes nothing"],
    ["RA-8", "foreign vs missing message ids produce an identical 404 body"],
    ["RA-9", "GET thread feedback reflects the vote and then the retraction"],
    ["RA-10", "GET on a foreign thread → 200 {feedback: []}, never 404"],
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
      { timeoutMs: 4000, retries: 0, label: "EBATT-479 preview ping" },
    );
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-479 assistant feedback API runtime acceptance (D1 local; HTTP against ${BASE_URL})`,
  );

  cleanup();
  runRA0();
  seed();

  try {
    runRA11();

    if (!SESSION_COOKIE) {
      const msg =
        "RA-1…RA-10 need E2E_SESSION_COOKIE (printed by scripts/seed-runtime-acceptance-e2e.ts); it is unset.";
      if (REQUIRE_HTTP_LEGS) {
        // Fail-closed: a REQUIRE_HTTP_LEGS run with no cookie is a
        // misconfiguration, and reporting it as a skip would be a false green.
        check("RA-1 the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, msg);
      } else {
        noteHttpLegsUnexercised(msg);
      }
    } else if (REQUIRE_HTTP_LEGS || (await previewReachable())) {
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
      ? "\nAll assertions passed (SQL legs + HTTP legs, fail-closed)."
      : "\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.",
  );
}

void main().catch((err) => {
  console.error(`EBATT-479 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
