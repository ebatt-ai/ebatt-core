/**
 * EBATT-481 §8.A runtime acceptance (Sprint 6, FINAL) — browser-free gate for
 * the persisted assistant message-id PLUMBING.
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. Every Sprint 1/3/5 test either
 * mocks the `ai` module or runs in jsdom. None of them proves that the id a
 * browser reads off `GET /api/v1/ai/threads/active` is byte-for-byte the id the
 * feedback route will accept — the two halves were built in different sprints
 * against different mocks and could drift (a trimmed prefix, a re-minted uuid, a
 * numeric turn index) while both suites stay green. RA-1 → RA-2 is that join,
 * proven on the wire.
 *
 * RA-2 IS THE POINT OF THIS FILE. Its message id MUST come out of RA-1's HTTP
 * response payload, never from the seeded constant. Reading the constant would
 * re-run EBATT-479's RA-1 under a new name and prove nothing about the join.
 *
 * THREE LEG CLASSES — a deliberate design constraint, not a shortcut.
 *   SQL leg   (RA-0) needs only the local D1 file (node:sqlite). Seconds, safe
 *             inside a bounded agent dispatch.
 *   HTTP legs (RA-1…RA-7) need a BOOTED preview, which costs a ~45-minute
 *             `opennextjs-cloudflare build` (#333). They are gated:
 *
 *   REQUIRE_HTTP_LEGS=1  RA-1…RA-7 MUST run and pass; an unreachable preview or
 *                        a missing E2E_SESSION_COOKIE is a FAILURE (exit 1). Set
 *                        in the CI step, where the preview is already up.
 *   unset (default)      Ping BASE_URL once; reachable → run them, unreachable →
 *                        note() EACH of the seven as NOT EXERCISED and judge on
 *                        the SQL leg. A skip is NOT a pass and is printed loudly.
 *
 *   LLM leg   (RA-8) additionally needs REQUIRE_LLM_LEGS=1 and a bound
 *             ANTHROPIC_API_KEY. It is the ONLY leg that proves the live-stream
 *             half (spec §2.5: whether `@ai-sdk/react` merges the
 *             `messageMetadata` the chat route emits onto `UIMessage.metadata`).
 *             CI binds no key, so it is NOT EXERCISED there — stated loudly, and
 *             never counted as a pass. Its failure mode is a MISSING thumb on the
 *             just-streamed turn, never a wrong vote.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0074
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # prints exports; eval them
 *   npm run verify:runtime:ai-feedback-ui
 *   # HTTP legs additionally need a booted preview + E2E_SESSION_COOKIE.
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed. If
 * RA-1 or RA-2 fails, the id contract shipped in Sprints 1–5 is broken — do NOT
 * adjust the assertion to make it green (spec §8.A, plan §10). If RA-8 is run and
 * fails, that is the spec §9.5 escalation, not a leg to delete.
 */

import { runSqlite } from "./lib/local-d1-sqlite";
import { probeFetch } from "./lib/probe-fetch";
// `SESSION_CONFIG` IS imported from src/, the one permitted exception to §8.A's
// no-src-imports rule: it is request plumbing (a cookie name,
// src/lib/auth/types.ts = "ebatt_session"), never an asserted value. Same
// exception taken at verify-ebatt-479-feedback-api-runtime.ts:50-54.
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";
const REQUIRE_LLM_LEGS = process.env.REQUIRE_LLM_LEGS === "1";
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE ?? "";
const HAS_ANTHROPIC_KEY = Boolean(process.env.ANTHROPIC_API_KEY);

/**
 * Fixtures — UUID namespace 481e0000-…, distinct from 269e / 294e / 296e / 333e /
 * 339e / 471e / 479e (registry at scripts/seed-runtime-acceptance-e2e.ts).
 *
 * The probe seeds its OWN project_contexts rows rather than reusing
 * E2E_PROJECT_ID. migrations/0050_ai-chat-history.sql:50-52 carries
 * `UNIQUE INDEX idx_ai_threads_active_per_project ON ai_threads(user_id,
 * project_context_id) WHERE status='active'`, and the local D1 is SHARED across
 * every probe in one CI job — seeding an active thread on the shared fixture
 * project would collide with a sibling probe's active thread. A distinct
 * project_context_id makes the index pair unique BY CONSTRUCTION.
 *
 * Owner and non-owner identities are REUSED, never re-seeded, so
 * E2E_SESSION_COOKIE authenticates as the owner of the 481e project.
 */
const F = {
  tenantId: "ebatt",
  userId: "339e0000-0000-4000-8000-000000000001",
  nonOwnerUserId: "339e0000-0000-4000-8000-000000000011",
  projectId: "481e0000-0000-4000-8000-000000000001",
  projectCode: "E2E-481",
  threadId: "481e0000-0000-4000-8000-000000000002",
  /** turn_index 0 — the user turn, so RA-1's payload is a realistic pair. */
  userMessageId: "481e0000-0000-4000-8000-000000000003",
  /** turn_index 1 — THE row under test. RA-1 must find this id on the wire. */
  assistantId: "481e0000-0000-4000-8000-000000000004",
  /** A project owned by the NON-owner — the RA-5 cross-user fixture. */
  foreignProjectId: "481e0000-0000-4000-8000-000000000005",
  foreignProjectCode: "E2E-481-F",
  foreignThreadId: "481e0000-0000-4000-8000-000000000006",
  foreignAssistantId: "481e0000-0000-4000-8000-000000000007",
  /** Literal — RA-0…RA-7 make NO model call (spec §8.A). */
  modelId: "claude-haiku-4-5-20251001",
} as const;

const AI_ASSISTANT_PATH = "/ai-assistant";
const CHAT_PATH = "/api/v1/ai/chat";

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
 *  (scripts/lib/local-d1-sqlite.ts; EBATT-BUGFIX-1279 replaced a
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

/**
 * Delete this probe's own rows, children first. Only 481e ids are touched — the
 * probe must NEVER delete or mutate a row it did not create.
 *
 * `ai_messages` and `ai_message_feedback` are scoped by THREAD, not by a fixed id
 * list, because RA-8 lets the live chat route append rows to the 481e thread whose
 * ids this file cannot know in advance. Both threads are the probe's own.
 */
function cleanup(): void {
  const threads = `('${F.threadId}', '${F.foreignThreadId}')`;
  sql(`DELETE FROM ai_message_feedback WHERE thread_id IN ${threads};`);
  sql(`DELETE FROM ai_messages WHERE thread_id IN ${threads};`);
  sql(`DELETE FROM ai_threads WHERE id IN ${threads};`);
  sql(`DELETE FROM project_contexts WHERE id IN ('${F.projectId}', '${F.foreignProjectId}');`);
}

/** One `ai_messages` INSERT. Column list from migrations/0050:64-75 plus the
 *  `model_id` column added by migrations/0074:60. STRICT table → INTEGER
 *  unixepoch(), never datetime('now'). */
function insertMessage(
  id: string,
  threadId: string,
  turnIndex: number,
  role: "user" | "assistant",
  contentJson: string,
  modelId: string | null,
): void {
  sql(
    `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, model_id, created_at)
     VALUES ('${id}', '${threadId}', ${turnIndex}, '${role}', ${q(contentJson)},
       ${modelId === null ? "NULL" : q(modelId)}, unixepoch());`,
  );
}

/** One `project_contexts` INSERT. That table is NOT strict and uses TEXT
 *  datetime('now'); ai_threads/ai_messages ARE strict and use INTEGER
 *  unixepoch(). Mixing those is the classic STRICT insert failure — the column
 *  list mirrors verify-ebatt-479-feedback-api-runtime.ts:223-228. */
function insertProject(id: string, userId: string, name: string, code: string): void {
  sql(
    `INSERT INTO project_contexts
       (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
     VALUES ('${id}', '${F.tenantId}', '${userId}', ${q(name)},
       'battery', NULL, '${code}', datetime('now'), datetime('now'));`,
  );
}

/**
 * Seed project → thread → messages (parents first), for the owner and for the
 * foreign user. Every message needs a DISTINCT turn_index: UNIQUE INDEX
 * idx_ai_messages_thread_turn (0050:77-78) is on (thread_id, turn_index).
 *
 * The thread MUST be `status='active'` — that is what `loadActiveThreadForUser`
 * selects. Seeding it 'archived' to dodge a UNIQUE collision would make RA-1
 * return `thread: null` and turn the whole rehydration chain into a false pass
 * (plan F4).
 */
function seed(): void {
  insertProject(F.projectId, F.userId, "E2E EBATT-481 Message Id", F.projectCode);
  insertProject(F.foreignProjectId, F.nonOwnerUserId, "E2E EBATT-481 Foreign", F.foreignProjectCode);

  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.threadId}', '${F.tenantId}', '${F.userId}', '${F.projectId}', 'active', 1, unixepoch());`,
  );
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
     VALUES ('${F.foreignThreadId}', '${F.tenantId}', '${F.nonOwnerUserId}', '${F.foreignProjectId}', 'active', 1, unixepoch());`,
  );

  insertMessage(F.userMessageId, F.threadId, 0, "user", '{"text":"EBATT-481 fixture question."}', null);
  insertMessage(
    F.assistantId,
    F.threadId,
    1,
    "assistant",
    '{"text":"EBATT-481 runtime acceptance fixture answer."}',
    F.modelId,
  );
  insertMessage(
    F.foreignAssistantId,
    F.foreignThreadId,
    1,
    "assistant",
    '{"text":"EBATT-481 foreign-user answer."}',
    F.modelId,
  );
}

/**
 * RA-0 — the identities the fixtures FK to exist, the seed lands, and the
 * assistant row reads back with the id this probe will hunt for on the wire.
 * PRAGMA foreign_keys is ON in this context, so a missing identity would
 * otherwise surface as an opaque FK error from the project INSERT.
 *
 * Returns false when the seed could not be attempted, so main() does not report
 * a downstream HTTP failure whose real cause is a missing runtime-acceptance seed.
 */
function runRA0(): boolean {
  const users = sql(`SELECT id FROM users WHERE id IN ('${F.userId}', '${F.nonOwnerUserId}');`);
  if (users.length !== 2) {
    check(
      "RA-0 seed the 481e project/thread/assistant fixture in local D1 and read the assistant id back",
      false,
      `the reused owner (339e…001) / non-owner (339e…011) identities are not present: got ${JSON.stringify(users)} — ${SEED_HINT}`,
    );
    return false;
  }

  seed();

  const rows = sql(
    `SELECT id, role, turn_index, model_id FROM ai_messages WHERE id = '${F.assistantId}';`,
  );
  const row = rows[0] ?? {};
  const ok =
    rows.length === 1 && nz(row.id) === F.assistantId && nz(row.role) === "assistant" && Number(row.turn_index) === 1;
  check(
    "RA-0 seed the 481e project/thread/assistant fixture in local D1 and read the assistant id back",
    ok,
    `got ${JSON.stringify(rows)}`,
  );
  return ok;
}

interface ProbeResponse {
  status: number;
  text: string;
}

function ownerHeaders(): Record<string, string> {
  return { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}`, "content-type": "application/json" };
}

async function getActiveThread(projectId: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/threads/active?projectId=${encodeURIComponent(projectId)}`,
    { method: "GET", headers: ownerHeaders() },
    { retries: 0, label: `EBATT-481 GET active thread ${projectId}` },
  );
}

/** Mutating probes must NEVER retry (scripts/lib/probe-fetch.ts:70-73): a
 *  retried POST would double-count against the 30/h limiter and could make an
 *  upsert look idempotent for the wrong reason. */
async function postFeedback(messageId: string, body: Record<string, unknown>): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/messages/${messageId}/feedback`,
    { method: "POST", headers: ownerHeaders(), body: JSON.stringify(body) },
    { retries: 0, label: `EBATT-481 POST feedback ${messageId}` },
  );
}

async function deleteFeedback(messageId: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/messages/${messageId}/feedback`,
    { method: "DELETE", headers: ownerHeaders() },
    { retries: 0, label: `EBATT-481 DELETE feedback ${messageId}` },
  );
}

async function getThreadFeedback(threadId: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}/api/v1/ai/threads/${threadId}/feedback`,
    { method: "GET", headers: ownerHeaders() },
    { retries: 0, label: `EBATT-481 GET thread feedback ${threadId}` },
  );
}

/** `result.feedback` entries, or [] when the body is not the expected envelope. */
function feedbackList(res: ProbeResponse): Array<{ messageId?: string }> {
  try {
    return (
      (JSON.parse(res.text) as { result?: { feedback?: Array<{ messageId?: string }> } }).result?.feedback ?? []
    );
  } catch {
    return [];
  }
}

/**
 * RA-1 … RA-7. STRICTLY ORDERED — later legs read state earlier legs created.
 * Do not parallelise and do not reorder.
 *
 * Rate limiter (EBATT-479 §2.6): this sequence issues 2 owner-authenticated
 * writes against a 30/h/user in-memory per-isolate bucket, so a 429 here means
 * the limiter, not the route.
 */
async function runHttpLegs(): Promise<void> {
  // RA-1 — the rehydration id SOURCE, on the wire. `result.messages` per
  // src/app/api/v1/ai/threads/active/route.ts:78.
  const active = await getActiveThread(F.projectId);
  let wireMessageId: string | null = null;
  try {
    const parsed = JSON.parse(active.text) as {
      result?: { messages?: Array<{ id?: unknown; role?: unknown }> };
    };
    const match = (parsed.result?.messages ?? []).find((m) => m.id === F.assistantId);
    wireMessageId = typeof match?.id === "string" ? match.id : null;
  } catch {
    wireMessageId = null;
  }
  check(
    "RA-1 GET /api/v1/ai/threads/active?projectId=481e… → 200 and result.messages carries the seeded assistant row's id byte-for-byte",
    active.status === 200 && wireMessageId === F.assistantId,
    `got ${active.status} ${active.text.slice(0, 500)}`,
  );

  // RA-2 — THE JOIN. The id comes out of RA-1's RESPONSE, never from F.assistantId.
  // Reading the constant here would re-run EBATT-479's RA-1 and prove nothing
  // about whether the rehydration payload and the feedback route agree.
  if (wireMessageId === null) {
    check(
      "RA-2 POST /api/v1/ai/messages/{id-read-from-RA-1's-response}/feedback {vote:1} → 200",
      false,
      "RA-1 yielded no id from the response payload, so the join cannot be exercised at all",
    );
  } else {
    const vote = await postFeedback(wireMessageId, { vote: 1 });
    let voteOk = false;
    try {
      voteOk = vote.status === 200 && (JSON.parse(vote.text) as { success?: boolean }).success === true;
    } catch {
      voteOk = false;
    }
    check(
      "RA-2 POST /api/v1/ai/messages/{id-read-from-RA-1's-response}/feedback {vote:1} → 200",
      voteOk,
      `got ${vote.status} ${vote.text.slice(0, 400)} for id ${wireMessageId}`,
    );
  }

  // RA-3 — the reload path ThumbFeedback rehydrates from: the vote RA-2 cast is
  // visible against the SAME id.
  const afterVote = await getThreadFeedback(F.threadId);
  const votedList = feedbackList(afterVote);
  check(
    "RA-3 GET /api/v1/ai/threads/{id}/feedback → 200 with exactly ONE entry whose messageId is RA-2's target",
    afterVote.status === 200 && votedList.length === 1 && votedList[0]?.messageId === wireMessageId,
    `got ${afterVote.status} ${afterVote.text.slice(0, 400)}`,
  );

  // RA-4 — retract-then-reload. One leg, two observations: two check() calls
  // would inflate the RA census the ra-floor guard reads.
  const retract = wireMessageId === null ? null : await deleteFeedback(wireMessageId);
  const afterRetract = await getThreadFeedback(F.threadId);
  check(
    "RA-4 DELETE the same feedback → 200, and the thread feedback GET then returns an EMPTY list",
    retract !== null && retract.status === 200 && afterRetract.status === 200 && feedbackList(afterRetract).length === 0,
    `delete: ${retract === null ? "not attempted" : `${retract.status} ${retract.text.slice(0, 200)}`}; ` +
      `after: ${afterRetract.status} ${afterRetract.text.slice(0, 300)}`,
  );

  // RA-5 — no existence leak in the id source: a project the caller does not own
  // collapses to the same null shape as "authed but no active thread"
  // (active/route.ts:63-75), so the client can never rehydrate a foreign id and
  // then vote on it.
  const foreign = await getActiveThread(F.foreignProjectId);
  let foreignNull = false;
  try {
    const parsed = JSON.parse(foreign.text) as { result?: { thread?: unknown; messages?: unknown[] } };
    foreignNull = parsed.result?.thread === null && (parsed.result?.messages ?? []).length === 0;
  } catch {
    foreignNull = false;
  }
  check(
    "RA-5 GET threads/active for ANOTHER user's project with the owner session → 200 {thread:null, messages:[]} (never 404, never their ids)",
    foreign.status === 200 && foreignNull,
    `got ${foreign.status} ${foreign.text.slice(0, 400)}`,
  );

  // RA-6 — containment on the Sprint 2/4/5 CLIENT edits. A broken client module
  // graph (ThumbFeedback, MessageFeedbackContext, either chat renderer, either
  // assistant shell) 500s this page on the real edge while jsdom stays green —
  // the drawings-500 discipline (#304).
  const page = await probeFetch(
    `${BASE_URL}${AI_ASSISTANT_PATH}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}` } },
    { retries: 0, label: `EBATT-481 GET ${AI_ASSISTANT_PATH}` },
  );
  check(
    `RA-6 GET ${AI_ASSISTANT_PATH} is not 5xx (the Sprint 2/4/5 client module graph resolves on the edge)`,
    page.status > 0 && page.status < 500,
    `got ${page.status} ${page.text.slice(0, 300)}`,
  );

  // RA-7 — containment on the Sprint 1 SERVER edit. `messageMetadata` sits in the
  // POST handler's response construction; a module-scope import failure there
  // 500s before the handler runs. A 400 is a PASS (the handler validated the
  // body), and so is the no-key 503 `AI service not configured` returned from
  // INSIDE the handler at chat/route.ts:213 — CI binds no ANTHROPIC_API_KEY.
  // Every OTHER 5xx fails, INCLUDING a 500 carrying the same phrase
  // (verify-ebatt-434-tool-payload-unit-runtime.ts:179-196).
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [
          { id: "481e0000-0000-4000-8000-0000000000f1", role: "user", parts: [{ type: "text", text: "ping" }] },
        ],
      }),
    },
    { retries: 0, label: `EBATT-481 POST ${CHAT_PATH} module-graph liveness` },
  );
  const chatUnconfigured = chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    `RA-7 POST ${CHAT_PATH} is not 5xx, or the no-key 503 (the Sprint 1 route edit still imports on the edge)`,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${chat.text.slice(0, 400)}. A 5xx other than the no-key 503 means the ` +
      "edited chat route failed to import or threw before the handler could answer",
  );
  if (chatUnconfigured) {
    console.log(
      "      RA-7 note: no ANTHROPIC_API_KEY in this environment. The 503 came from " +
        "inside the handler, so the module graph is proven imported.",
    );
  }
}

/**
 * RA-8 — the ONLY leg that proves the live-stream half (spec §2.5): that the
 * `messageMetadata` the chat route emits reaches the wire carrying the
 * PRE-MINTED assistant primary key, and that the very same value is votable.
 *
 * Billed and non-deterministic, hence double-gated on REQUIRE_LLM_LEGS=1 AND a
 * bound key. If this leg RUNS and FAILS that is the spec §9.5 escalation — an
 * operator product decision — not a leg to delete or relax.
 */
async function runRA8(): Promise<void> {
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: ownerHeaders(),
      body: JSON.stringify({
        projectId: F.projectId,
        messages: [
          {
            id: "481e0000-0000-4000-8000-0000000000f8",
            role: "user",
            parts: [{ type: "text", text: "Reply with the single word: ok." }],
          },
        ],
      }),
    },
    { retries: 0, timeoutMs: 60_000, label: "EBATT-481 RA-8 live chat stream" },
  );

  // The SSE body is a sequence of `data: {…}` frames (src/lib/ai/stream-metrics.ts).
  // Matching the KEY out of the raw body rather than parsing every frame keeps the
  // assertion honest about what it checks: that the id reached the client at all.
  const match = /"serverMessageId"\s*:\s*"([0-9a-fA-F-]{36})"/.exec(res.text);
  const streamedId = match?.[1] ?? null;

  let persisted = false;
  let votable = false;
  if (streamedId) {
    persisted =
      sql(`SELECT id FROM ai_messages WHERE id = '${streamedId}' AND role = 'assistant';`).length === 1;
    if (persisted) {
      const vote = await postFeedback(streamedId, { vote: 1 });
      votable = vote.status === 200;
    }
  }

  check(
    "RA-8 a live streamed turn carries serverMessageId on the wire, that id is a persisted assistant row, and a vote on it → 200",
    streamedId !== null && persisted && votable,
    `status ${res.status}; serverMessageId ${streamedId ?? "ABSENT from the stream body"}; ` +
      `persisted=${persisted}; votable=${votable}; body head ${res.text.slice(0, 300)}`,
  );
}

/** Loud, individually-named skips. Quiet skips would be exactly the silent-green
 *  failure this gate exists to prevent. */
function noteHttpLegsUnexercised(reason: string): void {
  const legs: Array<[string, string]> = [
    ["RA-1", "threads/active returns the seeded assistant row's id byte-for-byte"],
    ["RA-2", "the id read out of RA-1's RESPONSE is accepted by the feedback route (THE join)"],
    ["RA-3", "thread feedback GET shows exactly one entry for that same id"],
    ["RA-4", "DELETE retracts and the reload path then returns an empty list"],
    ["RA-5", "a foreign project collapses to {thread:null} — no id existence leak"],
    ["RA-6", "/ai-assistant is not 5xx (Sprint 2/4/5 client module graph)"],
    ["RA-7", "POST /api/v1/ai/chat is not 5xx (Sprint 1 route module graph)"],
  ];
  for (const [id, what] of legs) {
    note(`${id} NOT EXERCISED (${reason}): ${what}`);
  }
}

function noteRA8Unexercised(): void {
  note(
    "RA-8 NOT EXERCISED (needs REQUIRE_LLM_LEGS=1 AND a bound ANTHROPIC_API_KEY; CI binds none): " +
      "the live-stream half of spec §2.5 — whether @ai-sdk/react merges the emitted messageMetadata " +
      "onto UIMessage.metadata — therefore remains UNPROVEN by automation. Its failure mode is a " +
      "MISSING thumb on the just-streamed turn (never a wrong vote); the spec §9 manual browser " +
      "checklist step 2 is the other way to observe it.",
  );
}

/** Is a preview actually listening? Only consulted when REQUIRE_HTTP_LEGS is unset. */
async function previewReachable(): Promise<boolean> {
  try {
    await probeFetch(
      `${BASE_URL}/api/v1/health`,
      { method: "GET" },
      { timeoutMs: 4000, retries: 0, label: "EBATT-481 preview ping" },
    );
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-481 assistant message-id plumbing runtime acceptance (D1 local; HTTP against ${BASE_URL})`,
  );

  cleanup();
  const seeded = runRA0();

  try {
    if (!seeded) {
      const msg = "RA-0 did not seed, so the HTTP legs have no fixture to assert against.";
      if (REQUIRE_HTTP_LEGS) {
        check("RA-1 the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, msg);
      } else {
        noteHttpLegsUnexercised(msg);
      }
      noteRA8Unexercised();
    } else if (!SESSION_COOKIE) {
      const msg =
        "RA-1…RA-8 need E2E_SESSION_COOKIE (printed by scripts/seed-runtime-acceptance-e2e.ts); it is unset.";
      if (REQUIRE_HTTP_LEGS) {
        // Fail-closed: a REQUIRE_HTTP_LEGS run with no cookie is a
        // misconfiguration, and reporting it as a skip would be a false green.
        check("RA-1 the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, msg);
      } else {
        noteHttpLegsUnexercised(msg);
      }
      noteRA8Unexercised();
    } else if (REQUIRE_HTTP_LEGS || (await previewReachable())) {
      await runHttpLegs();
      if (REQUIRE_LLM_LEGS && HAS_ANTHROPIC_KEY) {
        await runRA8();
      } else {
        noteRA8Unexercised();
      }
    } else {
      noteHttpLegsUnexercised(
        `no preview reachable at ${BASE_URL}. This is the designed in-dispatch outcome ` +
          "(booting one pays a 45-min opennext build, #333) and is NOT a pass; CI runs " +
          "them fail-closed under REQUIRE_HTTP_LEGS=1",
      );
      noteRA8Unexercised();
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
      ? "\nAll assertions passed (SQL leg + HTTP legs, fail-closed). See the NOTE lines for RA-8."
      : "\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.",
  );
}

void main().catch((err) => {
  console.error(`EBATT-481 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
