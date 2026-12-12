/**
 * EBATT-536 §8.A runtime acceptance (legs RA-536a–i, plus the opt-in RA-536L) —
 * browser-free gate for "chat tool results survive reload" (#1123).
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. The route suite (g) mocks `ai`
 * and D1; the chat-store SQL-shape cases only pin query text. This probe runs:
 *   RA-536a  the REAL ai@6.0.69 `streamText` two-step tool turn, in process —
 *            `collectTurnParts(event.steps)` sees the step-1 call and result.
 *   RA-536b/c the REAL `persistAssistantTurn` writing into REAL local SQLite —
 *            non-NULL tool_calls_json on the assistant row, one role:'tool' row
 *            right after it.
 *   RA-536d–f the REAL routes behind a booted preview — the resume payload
 *            carries both rows, the window is the LATEST 20 (11…30, not 1…20),
 *            and the Resume excerpt skips the tool row.
 *   RA-536g/h the REAL resume builder (indexToolResults + assistantRowParts)
 *            over RA-536d's and RA-536e's payloads — the card's
 *            tool-interpretProjectDocument part comes back output-available
 *            (canStartWorkflow), with both steps' prose; in the window, row 29
 *            rebuilds its part from row 30.
 *   RA-536i  GET /ai-assistant → 200: the client module graph, now with a value
 *            import of chat-turn-parts, renders on the edge.
 *   RA-536L  (opt-in, billed) a live POST /api/v1/ai/chat that calls
 *            listManufacturers → non-NULL tool_calls_json, a tool row after it,
 *            and threads/active rebuilds tool-listManufacturers (output-available).
 *
 * WHAT IT DOES NOT PROVE. The route's own `onFinish` running on the edge is
 * proven ONLY by RA-536L, which is opt-in and billed and is NOT EXERCISED in CI
 * (CI binds no ANTHROPIC_API_KEY). Without it, the route closure that joins
 * RA-536a to RA-536b rests on unit test (g-1) plus RA-536a–c.
 * Cleanup deletes this probe's ai_messages / ai_threads / project_contexts rows
 * (RA-536L's live turn is on F.threadId, so its rows go too). Rows the chat
 * route writes to OTHER tables (usage / metrics, if any) are not cleaned; they
 * are keyed to the seeded owner and harmless on local D1.
 *
 * LEG CLASSES (modelled on verify-ebatt-481-message-id-runtime.ts):
 *   in-process + SQL (RA-536a–c) need only the local D1 file (node:sqlite).
 *   HTTP (RA-536d–i) need a booted preview:
 *     REQUIRE_HTTP_LEGS=1  they MUST run and pass; no preview / no cookie = FAIL.
 *     unset (default)      reachable preview → run them; otherwise NOTE each as
 *                          NOT EXERCISED. A note is NOT a pass.
 *   LLM (RA-536L) runs only with REQUIRE_LLM_LEGS=1 AND a bound ANTHROPIC_API_KEY
 *   (in the probe's env, and in .dev.vars before the preview starts); otherwise
 *   it is a loud NOTE.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # prints exports; eval them
 *   npm run verify -- ebatt-536-chat-tool-parts-runtime
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed.
 */

import { streamText, stepCountIs, tool, type StreamTextOnFinishCallback } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
// The unit under test (EBATT-518/530 precedent for importing it). Its imports
// from ./chat-store are `import type`, so chat-store's D1 graph is not loaded.
import {
  assistantRowParts,
  collectTurnParts,
  indexToolResults,
  persistAssistantTurn,
  type AppendTurn,
  type PersistableTurn,
} from "../src/lib/ai/chat-turn-parts";
import type { AiMessageRow, AiThreadRow } from "../src/lib/ai/chat-store";
// Request plumbing only (the cookie name), as in the 479/481 probes.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";
const REQUIRE_LLM_LEGS = process.env.REQUIRE_LLM_LEGS === "1";
const HAS_ANTHROPIC_KEY = Boolean(process.env.ANTHROPIC_API_KEY);
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE ?? "";

/** UUID namespace 536e0000-… (unused elsewhere). Owner is REUSED from
 *  scripts/seed-runtime-acceptance-e2e.ts so E2E_SESSION_COOKIE authenticates.
 *  Own project_contexts rows: idx_ai_threads_active_per_project cannot collide
 *  with a sibling probe's active thread on the shared local D1. */
const F = {
  tenantId: "ebatt",
  userId: "339e0000-0000-4000-8000-000000000001",
  projectId: "536e0000-0000-4000-8000-000000000001",
  threadId: "536e0000-0000-4000-8000-000000000002",
  assistantId: "536e0000-0000-4000-8000-000000000003",
  windowProjectId: "536e0000-0000-4000-8000-000000000011",
  windowThreadId: "536e0000-0000-4000-8000-000000000012",
  modelId: "probe-model",
} as const;

const WINDOW_ROWS = 30;
const RECENT_LIMIT = 50;
const RECENT_TURN_LIMIT = 20;
const TOOL_NAME = "interpretProjectDocument";
const PROSE_1 = "Reading the spec.";
const PROSE_2 = "Here is the analysis.";
/** Minimal interpretProjectDocument output the card keys off. */
const EXTRACTION = { status: "review", gapAnalysis: { canStartWorkflow: true } };
const SEED_HINT = "run `npx tsx scripts/seed-runtime-acceptance-e2e.ts` first";
const CHAT_PATH = "/api/v1/ai/chat";
const AI_ASSISTANT_PATH = "/ai-assistant";
const LLM_TOOL = "listManufacturers";
const LLM_TIMEOUT_MS = 90_000;
/** FAIL details print the rebuilt parts, truncated to this many chars. */
const DETAIL_CHARS = 600;

const failures: string[] = [];
const notes: string[] = [];

/** `PASS  RA-` / `FAIL  RA-` (TWO spaces) are counted by scripts/ra-floor-guard.sh. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

/** A note is NOT a pass — it records a leg deliberately not exercised. */
function note(message: string): void {
  console.log(`  NOTE  ${message}`);
  notes.push(message);
}

/** SQL → the LAST statement's rows, through `node:sqlite` on the local D1 file
 *  (scripts/lib/local-d1-sqlite.ts; EBATT-BUGFIX-1279 replaced a
 *  `wrangler d1 execute --local` process per call). A multi-statement string
 *  runs in one transaction, as wrangler's batch did. */
function sql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** wrangler `--json` can serialise SQL NULL as the STRING "null"; normalise. */
function nz(v: unknown): unknown {
  return v === "null" ? null : v;
}

/** SQL string literal — doubles embedded single quotes. Every value passed here
 *  is a probe constant or SDK output from the scripted model, never user input. */
function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function qOrNull(value: string | undefined): string {
  return value === undefined ? "NULL" : q(value);
}

function parseJson(v: unknown): unknown {
  try {
    return typeof v === "string" ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

/** Delete ONLY this probe's rows, children first. */
function cleanup(): void {
  const threads = `('${F.threadId}', '${F.windowThreadId}')`;
  sql(`DELETE FROM ai_messages WHERE thread_id IN ${threads};`);
  sql(`DELETE FROM ai_threads WHERE id IN ${threads};`);
  sql(`DELETE FROM project_contexts WHERE id IN ('${F.projectId}', '${F.windowProjectId}');`);
}

/* ── RA-536a: the real SDK two-step turn ─────────────────────────────────── */

function probeTools() {
  return {
    [TOOL_NAME]: tool({ inputSchema: z.object({ uploadId: z.string() }), execute: async () => EXTRACTION }),
  };
}
type FinishEvent = Parameters<StreamTextOnFinishCallback<ReturnType<typeof probeTools>>>[0];
type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** Step 1: prose + a tool call. Step 2: prose only — the audited tool-turn shape. */
const TOOL_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "a" },
  { type: "text-delta", id: "a", delta: PROSE_1 },
  { type: "text-end", id: "a" },
  { type: "tool-call", toolCallId: "call-1", toolName: TOOL_NAME, input: JSON.stringify({ uploadId: "up-1" }) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
];

const PROSE_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "b" },
  { type: "text-delta", id: "b", delta: PROSE_2 },
  { type: "text-end", id: "b" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
];

function scriptedModel(steps: StreamPart[][]): MockLanguageModelV3 {
  let call = 0;
  // Function form ON PURPOSE: the array form returns doStream[calls.length]
  // AFTER recording the call (ai/dist/test/index.mjs:82-90), so it starts at [1].
  return new MockLanguageModelV3({
    doStream: async () => ({ stream: convertArrayToReadableStream(steps[call++]) }),
  });
}

async function runTwoStepTurn(): Promise<FinishEvent> {
  let resolve!: (e: FinishEvent) => void;
  const finished = new Promise<FinishEvent>((r) => (resolve = r));
  const result = streamText({
    model: scriptedModel([TOOL_STEP, PROSE_STEP]),
    prompt: "Analyse the uploaded spec.",
    stopWhen: stepCountIs(10),
    tools: probeTools(),
    onFinish: (e) => resolve(e),
  });
  await result.consumeStream();
  return finished;
}

function textsOf(content: PersistableTurn["content"]): string[] {
  return Array.isArray(content)
    ? content.flatMap((p) => (p.type === "text" ? [p.text] : []))
    : [content];
}

async function runRA536a(): Promise<PersistableTurn | null> {
  const name = "RA-536a real streamText two-step turn → collectTurnParts keeps the step-1 call, its result and both steps' prose";
  let event: FinishEvent;
  try {
    event = await runTwoStepTurn();
  } catch (err) {
    check(name, false, `streamText threw: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
  note(`RA-536a premise: event.toolCalls.length=${event.toolCalls.length} (final step only), event.steps.length=${event.steps.length}`);
  const turn = collectTurnParts(event.steps, event.text);
  const results = turn.toolResults;
  const output = results[0]?.type === "tool-result" ? (results[0].output as typeof EXTRACTION) : undefined;
  const texts = textsOf(turn.content);
  const ok =
    turn.toolCalls.length === 1 && turn.toolCalls[0].toolName === TOOL_NAME &&
    results.length === 1 && output?.gapAnalysis?.canStartWorkflow === true &&
    Array.isArray(turn.content) && texts.includes(PROSE_1) && texts.includes(PROSE_2);
  check(name, ok, `got ${JSON.stringify(turn)}`);
  return turn;
}

/* ── Fixtures + the probe's append ───────────────────────────────────────── */

function insertProject(id: string, name: string, code: string): void {
  sql(
    `INSERT INTO project_contexts
       (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
     VALUES ('${id}', '${F.tenantId}', '${F.userId}', ${q(name)},
       'battery', NULL, '${code}', datetime('now'), datetime('now'));`,
  );
}

function insertThread(id: string, projectId: string, totalTurns: number): void {
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
     VALUES ('${id}', '${F.tenantId}', '${F.userId}', '${projectId}', 'active', ${totalTurns},
       ${totalTurns > 0 ? "unixepoch()" : "NULL"}, unixepoch());`,
  );
}

/** One VALUES tuple of the 30-row window seed. Rows 28–30 are a tool turn:
 *  28 user, 29 assistant with array content + tool_calls_json, 30 tool. */
function windowRow(i: number): string {
  const call = { type: "tool-call", toolCallId: "call-w", toolName: TOOL_NAME, input: { uploadId: "up-w" } };
  const result = { type: "tool-result", toolCallId: "call-w", toolName: TOOL_NAME, input: { uploadId: "up-w" }, output: EXTRACTION };
  let role = i % 2 === 1 ? "user" : "assistant";
  let content: unknown = `EBATT-536 window row ${i}`;
  let calls: string | undefined;
  let results: string | undefined;
  if (i === 28) role = "user";
  if (i === 29) {
    content = [{ type: "step-start" }, { type: "text", text: "Checking." }, call];
    calls = JSON.stringify([call]);
  }
  if (i === 30) {
    role = "tool";
    content = [result];
    results = JSON.stringify(result);
  }
  const id = `536e0000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`;
  return `('${id}', '${F.windowThreadId}', ${i}, '${role}', ${q(JSON.stringify(content))}, ${qOrNull(calls)}, ${qOrNull(results)}, NULL)`;
}

/** Returns false (after a FAIL) when the seeded owner identity is missing. */
function seed(): boolean {
  const users = sql(`SELECT id FROM users WHERE id = '${F.userId}';`);
  if (users.length !== 1) {
    check("RA-536b fixtures seed on local D1", false, `owner ${F.userId} absent — ${SEED_HINT}`);
    return false;
  }
  insertProject(F.projectId, "E2E EBATT-536 Tool Parts", "E2E-536");
  insertProject(F.windowProjectId, "E2E EBATT-536 Window", "E2E-536-W");
  insertThread(F.threadId, F.projectId, 0);
  insertThread(F.windowThreadId, F.windowProjectId, WINDOW_ROWS);
  const rows = Array.from({ length: WINDOW_ROWS }, (_, k) => windowRow(k + 1)).join(",\n");
  sql(
    `INSERT INTO ai_messages
       (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, model_id)
     VALUES ${rows};`,
  );
  return true;
}

/** Mirrors appendTurn (chat-store.ts): INSERT the row, bump total_turns and
 *  last_message_at. Does not depend on the CLI returning RETURNING rows — it
 *  synthesises the row from the values it wrote. */
const append: AppendTurn = async (thread, message, options) => {
  const id = options.id ?? crypto.randomUUID();
  const turnIndex = thread.total_turns + 1;
  const now = Math.floor(Date.now() / 1000);
  const contentJson = JSON.stringify(message.content);
  sql(
    `INSERT INTO ai_messages
       (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, model_id)
     VALUES (${q(id)}, ${q(thread.id)}, ${turnIndex}, ${q(options.role)}, ${q(contentJson)},
       ${qOrNull(options.toolCallsJson)}, ${qOrNull(options.toolResultsJson)}, ${qOrNull(options.modelId)});
     UPDATE ai_threads SET total_turns = total_turns + 1, last_message_at = ${now} WHERE id = ${q(thread.id)};`,
  );
  const row: AiMessageRow = {
    id, thread_id: thread.id, turn_index: turnIndex, role: options.role, content_json: contentJson,
    tool_calls_json: options.toolCallsJson ?? null, tool_results_json: options.toolResultsJson ?? null,
    model_id: options.modelId ?? null, created_at: now,
  };
  return row;
};

/* ── RA-536b/c: real persistAssistantTurn into real SQLite ───────────────── */

async function runRA536bc(turn: PersistableTurn): Promise<void> {
  const thread: AiThreadRow = {
    id: F.threadId, tenant_id: F.tenantId, user_id: F.userId, project_context_id: F.projectId,
    status: "active", total_turns: 0, last_compacted_at: null, last_message_at: null,
    created_at: Math.floor(Date.now() / 1000), archived_at: null, deleted_at: null,
  };
  await persistAssistantTurn(append, thread, turn, F.modelId, F.assistantId);

  const [a] = sql(`SELECT * FROM ai_messages WHERE id = '${F.assistantId}';`);
  const calls = parseJson(nz(a?.tool_calls_json));
  const content = String(nz(a?.content_json) ?? "");
  check(
    "RA-536b assistant row has non-NULL tool_calls_json naming interpretProjectDocument and both steps' prose",
    Array.isArray(calls) && calls.some((c) => (c as { toolName?: string }).toolName === TOOL_NAME) &&
      content.includes(PROSE_1) && content.includes(PROSE_2),
    `got ${JSON.stringify(a ?? null)}`,
  );

  const tools = sql(`SELECT * FROM ai_messages WHERE thread_id = '${F.threadId}' AND role = 'tool';`);
  const t = tools[0];
  const result = parseJson(nz(t?.tool_results_json)) as { output?: typeof EXTRACTION } | null;
  check(
    "RA-536c exactly one role:'tool' row at the assistant turn_index + 1 carrying gapAnalysis.canStartWorkflow",
    tools.length === 1 && Number(t.turn_index) === Number(a?.turn_index) + 1 &&
      t.id !== F.assistantId && result?.output?.gapAnalysis?.canStartWorkflow === true,
    `assistant turn_index=${String(a?.turn_index)}; tool rows ${JSON.stringify(tools)}`,
  );
}

/* ── RA-536d–i: HTTP against the preview ─────────────────────────────────── */

interface Envelope<T> { result?: T }
interface RecentThread { threadId?: string; latestExcerpt?: string | null }

async function getJson<T>(path: string): Promise<{ status: number; body: Envelope<T> | null }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}` } },
    { retries: 0, label: `EBATT-536 GET ${path}` },
  );
  return { status: res.status, body: parseJson(res.text) as Envelope<T> | null };
}

/** threads/active returns raw AiMessageRow[] (spec §1.4); rebuild one row's UI
 *  parts exactly as useActiveThread.toUIMessages does. [] when the row is absent. */
function toolPartsOf(rows: AiMessageRow[], assistantId: string): Array<Record<string, unknown>> {
  const row = rows.find((m) => m.id === assistantId);
  if (!row) return [];
  return assistantRowParts(row.content_json, indexToolResults(rows)) as unknown as Array<Record<string, unknown>>;
}

function fetchActive(
  projectId: string,
): Promise<{ status: number; body: Envelope<{ messages?: AiMessageRow[] }> | null }> {
  return getJson<{ messages?: AiMessageRow[] }>(`/api/v1/ai/threads/active?projectId=${projectId}`);
}

function runRA536g(rows: AiMessageRow[]): void {
  const parts = toolPartsOf(rows, F.assistantId);
  const tools = parts.filter((p) => p.type === `tool-${TOOL_NAME}`);
  const t = tools[0] as { state?: string; input?: { uploadId?: string }; output?: typeof EXTRACTION } | undefined;
  const texts = parts.flatMap((p) => (p.type === "text" ? [String(p.text)] : []));
  check(
    "RA-536g resume builder over the threads/active payload rebuilds the interpretProjectDocument part (output-available, canStartWorkflow) with both steps' prose",
    tools.length === 1 && t?.state === "output-available" && t.input?.uploadId === "up-1" &&
      t.output?.gapAnalysis?.canStartWorkflow === true &&
      parts.filter((p) => p.type === "step-start").length === 2 &&
      texts.includes(PROSE_1) && texts.includes(PROSE_2),
    `rebuilt parts ${JSON.stringify(parts).slice(0, DETAIL_CHARS)}`,
  );
}

function runRA536h(rows: AiMessageRow[]): void {
  const row29 = rows.find((m) => Number(m.turn_index) === 29);
  const parts = row29 ? toolPartsOf(rows, row29.id) : [];
  const t = parts.find((p) => p.type === `tool-${TOOL_NAME}`) as
    { state?: string; input?: { uploadId?: string } } | undefined;
  check(
    "RA-536h in the latest-20 window, row 29 rebuilds its tool part from row 30 (inside the window)",
    t?.state === "output-available" && t.input?.uploadId === "up-w",
    row29 ? `row 29 rebuilt parts ${JSON.stringify(parts).slice(0, DETAIL_CHARS)}` : "row 29 absent from the payload",
  );
}

async function runRA536i(): Promise<void> {
  // redirect:"manual" so an auth/middleware 3xx is SEEN (plan F4), not followed to a 200 elsewhere.
  const page = await probeFetch(
    `${BASE_URL}${AI_ASSISTANT_PATH}`,
    { method: "GET", redirect: "manual", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}` } },
    { retries: 0, label: `EBATT-536 GET ${AI_ASSISTANT_PATH}` },
  );
  const location = page.headers.get("location");
  check(
    "RA-536i GET /ai-assistant → 200 (the client module graph with the chat-turn-parts import renders on the edge)",
    page.status === 200,
    `got ${page.status}${location ? ` location=${location}` : ""} ${page.text.slice(0, 300)}`,
  );
}

async function runHttpLegs(): Promise<void> {
  const d = await fetchActive(F.projectId);
  const dMsgs = d.body?.result?.messages ?? [];
  const asst = dMsgs.find((m) => m.id === F.assistantId);
  check(
    "RA-536d GET threads/active carries the assistant row (non-NULL tool_calls_json) and its tool row",
    d.status === 200 && !!asst && nz(asst.tool_calls_json) != null && dMsgs.some((m) => m.role === "tool"),
    `status=${d.status}; messages=${JSON.stringify(dMsgs).slice(0, 600)}`,
  );
  runRA536g(dMsgs);

  const e = await fetchActive(F.windowProjectId);
  const eMsgs = e.body?.result?.messages ?? [];
  const idx = eMsgs.map((m) => Number(m.turn_index));
  const expected = Array.from({ length: RECENT_TURN_LIMIT }, (_, k) => WINDOW_ROWS - RECENT_TURN_LIMIT + 1 + k);
  check(
    "RA-536e GET threads/active on a 30-row thread returns the LATEST 20 rows (turn_index 11…30 ascending)",
    e.status === 200 && JSON.stringify(idx) === JSON.stringify(expected),
    `status=${e.status}; count=${idx.length}; first=${idx[0]}; last=${idx[idx.length - 1]}`,
  );
  runRA536h(eMsgs);

  const f = await getJson<{ threads?: RecentThread[] }>(`/api/v1/ai/threads/recent?limit=${RECENT_LIMIT}`);
  const entry = (f.body?.result?.threads ?? []).find((t) => t.threadId === F.threadId);
  const excerpt = entry?.latestExcerpt ?? "";
  check(
    "RA-536f GET threads/recent excerpt for the tool-turn thread is the assistant prose, not the tool row",
    f.status === 200 && !!entry && excerpt.includes(PROSE_2) && !excerpt.includes("tool-result"),
    entry ? `status=${f.status}; latestExcerpt=${excerpt.slice(0, 300)}`
      : `status=${f.status}; thread ${F.threadId} absent from the first ${RECENT_LIMIT} recent threads`,
  );

  await runRA536i();
}

/* ── RA-536L: a live chat turn (opt-in, billed) ──────────────────────────── */

/**
 * The ONLY leg that runs the route's own onFinish on the edge. Billed and
 * non-deterministic, hence double-gated. No new assistant row is a
 * route/persistence failure; a new row with NULL tool_calls_json means the
 * model made no tool call, which is reported as such — not a persistence verdict.
 */
async function runRA536L(): Promise<void> {
  const name =
    "RA-536L a live chat turn persists a non-NULL tool_calls_json naming listManufacturers, a tool row after it, and threads/active rebuilds tool-listManufacturers (output-available)";
  // Body is buffered to completion by probeFetch: onFinish runs in the stream flush.
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}`, "content-type": "application/json" },
      body: JSON.stringify({
        projectId: F.projectId,
        messages: [{
          id: "536e0000-0000-4000-8000-0000000000f1",
          role: "user",
          parts: [{ type: "text", text: `Use the ${LLM_TOOL} tool to list battery manufacturers, then answer in one sentence.` }],
        }],
      }),
    },
    { retries: 0, timeoutMs: LLM_TIMEOUT_MS, label: "EBATT-536 RA-536L live chat turn" },
  );
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    check(name, false, "ENVIRONMENT FAILURE (not a code failure): 503 'AI service not configured' — put a real ANTHROPIC_API_KEY in .dev.vars and restart the preview");
    return;
  }

  const [a] = sql(
    `SELECT * FROM ai_messages WHERE thread_id = '${F.threadId}' AND role = 'assistant' ORDER BY turn_index DESC LIMIT 1;`,
  );
  if (!a || a.id === F.assistantId) {
    check(
      name,
      false,
      `chat status=${res.status}; NO new assistant row on thread ${F.threadId} — the live turn did not persist ` +
        `(route error, onFinish persistence failure, or a different thread); this IS a persistence/route failure, ` +
        `not a model choice; body head: ${res.text.slice(0, 300)}`,
    );
    return;
  }
  const callsRaw = nz(a.tool_calls_json);
  if (callsRaw == null) {
    const head = String(nz(a.content_json) ?? "").slice(0, 300);
    check(name, false, `chat status=${res.status}; model made no tool call — not a persistence verdict; assistant content_json head: ${head}`);
    return;
  }
  const calls = parseJson(callsRaw);
  const named = Array.isArray(calls) && calls.some((c) => (c as { toolName?: string }).toolName === LLM_TOOL);
  const next = sql(
    `SELECT id FROM ai_messages WHERE thread_id = '${F.threadId}' AND role = 'tool' AND turn_index = ${Number(a.turn_index) + 1};`,
  );
  const active = await fetchActive(F.projectId);
  const parts = toolPartsOf(active.body?.result?.messages ?? [], String(a.id));
  const rebuilt = parts.some((p) => p.type === `tool-${LLM_TOOL}` && p.state === "output-available");
  check(
    name,
    named && next.length === 1 && rebuilt,
    `named=${named}; toolRowAfter=${next.length}; active status=${active.status}; rebuilt parts ${JSON.stringify(parts).slice(0, DETAIL_CHARS)}`,
  );
}

function noteRA536LUnexercised(reason: string): void {
  note(
    `RA-536L NOT EXERCISED (${reason}): a live chat turn through the route's own onFinish on the edge. ` +
      "\"A real chat turn persists non-NULL tool_calls_json\" therefore rests on unit test (g-1) plus RA-536a–c.",
  );
}

function noteHttpLegsUnexercised(reason: string): void {
  note(`RA-536d NOT EXERCISED (${reason}): resume payload carries the assistant call row and its tool row`);
  note(`RA-536e NOT EXERCISED (${reason}): latest-20 window returns turn_index 11…30`);
  note(`RA-536f NOT EXERCISED (${reason}): Resume excerpt skips role:'tool' rows`);
  note(`RA-536g NOT EXERCISED (${reason}): resume builder rebuilds the interpretProjectDocument part from the payload`);
  note(`RA-536h NOT EXERCISED (${reason}): window row 29 rebuilds its tool part from row 30`);
  note(`RA-536i NOT EXERCISED (${reason}): GET /ai-assistant → 200 with the chat-turn-parts client import`);
}

function failHttpLegsRequired(reason: string): void {
  check("RA-536d the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, reason);
}

/** Is a preview listening? Any HTTP status counts; only a transport error does not. */
async function previewReachable(): Promise<boolean> {
  try {
    await probeFetch(`${BASE_URL}/api/v1/health`, { method: "GET" }, { timeoutMs: 4000, retries: 0, label: "EBATT-536 preview ping" });
    return true;
  } catch {
    return false;
  }
}

async function runHttpGate(seeded: boolean): Promise<void> {
  const blocker = !seeded
    ? "the fixtures did not seed, so the HTTP legs have nothing to assert against"
    : !SESSION_COOKIE ? "E2E_SESSION_COOKIE is unset (printed by scripts/seed-runtime-acceptance-e2e.ts)" : null;
  if (blocker) {
    if (REQUIRE_HTTP_LEGS) failHttpLegsRequired(blocker);
    else noteHttpLegsUnexercised(blocker);
    noteRA536LUnexercised(blocker);
    return;
  }
  if (REQUIRE_HTTP_LEGS || (await previewReachable())) {
    await runHttpLegs();
    if (REQUIRE_LLM_LEGS && HAS_ANTHROPIC_KEY) await runRA536L();
    else noteRA536LUnexercised("needs REQUIRE_LLM_LEGS=1 AND a bound ANTHROPIC_API_KEY; CI binds none");
    return;
  }
  noteHttpLegsUnexercised(
    `no preview reachable at ${BASE_URL}; this is NOT a pass — CI runs them fail-closed under REQUIRE_HTTP_LEGS=1`,
  );
  noteRA536LUnexercised(`no preview reachable at ${BASE_URL}`);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-536 chat tool parts runtime acceptance (D1 local; HTTP against ${BASE_URL})`);
  cleanup();
  const turn = await runRA536a();
  let seeded = false;
  try {
    seeded = seed();
    if (seeded && turn) await runRA536bc(turn);
    else if (seeded) check("RA-536b persistAssistantTurn writes the RA-536a turn", false, "RA-536a produced no turn");
    await runHttpGate(seeded);
  } finally {
    cleanup();
  }

  if (notes.length > 0) {
    console.log(`\nNOTES (a note is NOT a pass): ${notes.length}`);
    for (const n of notes) console.log(`  - ${n}`);
  }
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.");
}

void main().catch((err) => {
  console.error(`EBATT-536 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
