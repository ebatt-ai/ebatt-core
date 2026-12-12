/**
 * EBATT-221 Sprint 1: per-(user_id, project_context_id) chat persistence.
 * Reads + writes against migration 0050 tables. Cross-tenant queries return
 * null thread (FR-mem-7). The function signatures require a non-null userId
 * — anonymous chat skips persistence at the route boundary (FR-mem-1, §2.9).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ModelMessage } from 'ai';
import { generateText } from 'ai';
import { orgScope, type ProjectScopeInput } from '@/lib/data/project-scope';
import { createProvider, FAST_MODEL } from './provider';
import { buildAnthropicOptions } from './provider-options';

export interface AiThreadRow {
  id: string;
  tenant_id: string;
  user_id: string;
  project_context_id: string;
  status: 'active' | 'archived' | 'deleted';
  total_turns: number;
  /**
   * EBATT-792 (OD-2): replies started and not yet stored. Optional: a pre-0109 row and every
   * fixture that passes only `total_turns` read as 0 through `getThreadCapStatus`'s `?? 0`.
   */
  pending_turns?: number;
  last_compacted_at: number | null;
  last_message_at: number | null;
  created_at: number;
  archived_at: number | null;
  deleted_at: number | null;
}

export interface AiMessageRow {
  id: string;
  thread_id: string;
  turn_index: number;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content_json: string;
  tool_calls_json: string | null;
  tool_results_json: string | null;
  // NEW — migration 0074. Null for every pre-0074 row.
  model_id: string | null;
  created_at: number;
}

export interface AiThreadCheckpointRow {
  id: string;
  thread_id: string;
  through_turn_index: number;
  summary_text: string;
  decisions_json: string | null;
  source_turn_count: number;
  created_at: number;
}

export interface ActiveThreadResponse {
  thread: AiThreadRow | null;
  messages: AiMessageRow[];
  checkpoint: AiThreadCheckpointRow | null;
}

/** EBATT-972: page selector for the active-thread read path. */
export interface ActiveThreadPageOptions {
  /** Return only raw rows with turn_index < before (strict). Omit for the newest page. */
  before?: number;
}

/** EBATT-972: one page plus the facts a reader needs to page further and to count turns. */
export interface ActiveThreadPageResponse extends ActiveThreadResponse {
  /** A raw row after the checkpoint is older than the oldest row in `messages`. */
  hasOlder: boolean;
  /** user+assistant rows after the checkpoint — the turns a reader can reach. */
  conversationTurns: number;
}

export interface ThreadCapStatus {
  totalTurns: number;
  cap: number;
  warning: boolean;
  exceeded: boolean;
}

const RECENT_TURN_LIMIT = 20;

async function selectActiveThread(
  db: D1Database, tenantId: string, userId: string, projectContextId: string,
): Promise<AiThreadRow | null> {
  return db.prepare(
    `SELECT * FROM ai_threads
      WHERE tenant_id = ? AND user_id = ? AND project_context_id = ? AND status = 'active'`,
  ).bind(tenantId, userId, projectContextId).first<AiThreadRow>();
}

export async function getOrCreateActiveThread(
  db: D1Database, tenantId: string, userId: string, projectContextId: string,
): Promise<AiThreadRow> {
  const existing = await selectActiveThread(db, tenantId, userId, projectContextId);
  if (existing) return existing;

  try {
    const created = await db.prepare(
      `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
       VALUES (?, ?, ?, ?) RETURNING *`,
    ).bind(crypto.randomUUID(), tenantId, userId, projectContextId).first<AiThreadRow>();
    if (!created) throw new Error('ai_threads INSERT RETURNING produced no row');
    return created;
  } catch (err) {
    // Partial unique index `idx_ai_threads_active_per_project` rejected the
    // insert — a concurrent caller created the active thread first. Re-select.
    const raced = await selectActiveThread(db, tenantId, userId, projectContextId);
    if (raced) return raced;
    throw err;
  }
}

export async function appendTurn(
  db: D1Database, thread: AiThreadRow, message: ModelMessage,
  options: {
    role?: AiMessageRow['role']; toolCallsJson?: string; toolResultsJson?: string;
    modelId?: string;
    /** EBATT-481 §2.4: caller-supplied PRIMARY KEY. Lets `chat/route.ts` mint the
     *  assistant row's id before the stream so the same value can be emitted to
     *  the browser. Optional and additive — omitting it keeps the mint here. */
    id?: string;
  } = {},
): Promise<AiMessageRow> {
  const id = options.id ?? crypto.randomUUID();
  const turnIndex = thread.total_turns + 1;
  const now = Math.floor(Date.now() / 1000);
  const [insertResult] = await db.batch<AiMessageRow>([
    db.prepare(
      `INSERT INTO ai_messages
        (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, model_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    ).bind(
      id, thread.id, turnIndex, options.role ?? message.role,
      JSON.stringify(message.content),
      options.toolCallsJson ?? null, options.toolResultsJson ?? null,
      options.modelId ?? null,
    ),
    db.prepare(
      `UPDATE ai_threads SET total_turns = total_turns + 1, last_message_at = ? WHERE id = ?`,
    ).bind(now, thread.id),
  ]);
  const row = (insertResult.results as AiMessageRow[] | undefined)?.[0];
  if (!row) throw new Error(`ai_messages INSERT RETURNING produced no row for ${id}`);
  return row;
}

/**
 * EBATT-536: the LATEST ≤`limit` rows after `afterTurnIndex`, oldest first.
 * `ORDER BY turn_index ASC LIMIT ?` returned the OLDEST 20, so a thread past 20
 * rows rehydrated — and recalled into the prompt — its oldest turns. EBATT-972
 * adds an optional strict `turn_index <` ceiling for client paging; the number
 * is always a bound parameter, never interpolated.
 */
async function selectMessageWindow(
  db: D1Database,
  threadId: string,
  afterTurnIndex: number,
  limit: number,
  beforeTurnIndex?: number,
): Promise<AiMessageRow[]> {
  const ceiling = beforeTurnIndex === undefined ? "" : " AND turn_index < ?";
  const binds: unknown[] =
    beforeTurnIndex === undefined
      ? [threadId, afterTurnIndex, limit]
      : [threadId, afterTurnIndex, beforeTurnIndex, limit];
  const result = await db.prepare(
    `SELECT * FROM (
       SELECT * FROM ai_messages
        WHERE thread_id = ? AND turn_index > ?${ceiling}
        ORDER BY turn_index DESC LIMIT ?)
      ORDER BY turn_index ASC`,
  ).bind(...binds).all<AiMessageRow>();
  return result.results ?? [];
}

export async function loadActiveThreadForUser(
  db: D1Database, tenantId: string, userId: string, projectContextId: string,
): Promise<ActiveThreadResponse> {
  const thread = await selectActiveThread(db, tenantId, userId, projectContextId);
  if (!thread) return { thread: null, messages: [], checkpoint: null };

  const checkpoint = await db.prepare(
    `SELECT * FROM ai_thread_checkpoints
      WHERE thread_id = ? ORDER BY through_turn_index DESC LIMIT 1`,
  ).bind(thread.id).first<AiThreadCheckpointRow>();

  // EBATT-972: same SQL, binds and cost as before — the chat route's
  // prompt-memory read. Delegated only so the paging loader can share the query.
  const messages = await selectMessageWindow(
    db, thread.id, checkpoint?.through_turn_index ?? 0, RECENT_TURN_LIMIT,
  );

  return { thread, messages, checkpoint: checkpoint ?? null };
}

/**
 * EBATT-972: one page of the active thread, newest-first window returned
 * oldest-first, plus `hasOlder` and the user+assistant turn count after the
 * checkpoint. `before` is bound, never interpolated.
 */
export async function loadActiveThreadPage(
  db: D1Database,
  tenantId: string,
  userId: string,
  projectContextId: string,
  options: ActiveThreadPageOptions = {},
): Promise<ActiveThreadPageResponse> {
  const thread = await selectActiveThread(db, tenantId, userId, projectContextId);
  if (!thread) {
    return { thread: null, messages: [], checkpoint: null, hasOlder: false, conversationTurns: 0 };
  }

  const checkpoint = await db.prepare(
    `SELECT * FROM ai_thread_checkpoints
      WHERE thread_id = ? ORDER BY through_turn_index DESC LIMIT 1`,
  ).bind(thread.id).first<AiThreadCheckpointRow>();
  const through = checkpoint?.through_turn_index ?? 0;

  const messages = await selectMessageWindow(
    db, thread.id, through, RECENT_TURN_LIMIT, options.before,
  );

  const oldest = messages[0]?.turn_index;
  const older = oldest === undefined ? null : await db.prepare(
    `SELECT 1 AS older FROM ai_messages
      WHERE thread_id = ? AND turn_index > ? AND turn_index < ? LIMIT 1`,
  ).bind(thread.id, through, oldest).first<{ older: number }>();

  const turns = await db.prepare(
    `SELECT COUNT(*) AS total FROM ai_messages
      WHERE thread_id = ? AND turn_index > ? AND role IN ('user', 'assistant')`,
  ).bind(thread.id, through).first<{ total: number }>();

  return {
    thread,
    messages,
    checkpoint: checkpoint ?? null,
    hasOlder: older != null,
    conversationTurns: turns?.total ?? 0,
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * EBATT-222 Sprint 3 (FR-wiz-5): Resume Surface — recent active threads.
 * ──────────────────────────────────────────────────────────────────────── */

/** §4.3 — one card on the Resume Surface. Project metadata joined from
 * `project_contexts`; `latestExcerpt` sourced from the most-recent checkpoint
 * summary or, failing that, the most-recent message body (plan R2/F2). */
export interface RecentThreadSummary {
  threadId: string;
  projectContextId: string;
  projectName: string | null;
  projectCode: string | null;
  stage: number | null;
  status: AiThreadRow['status'];
  totalTurns: number;
  lastMessageAt: number | null;
  createdAt: number;
  latestExcerpt: string | null;
}

export interface RecentThreadsResult {
  threads: RecentThreadSummary[];
  total: number;
}

/** §2.4 default page size; the route clamps the caller-supplied value. */
export const RECENT_THREADS_DEFAULT_LIMIT = 20;
export const RECENT_THREADS_MAX_LIMIT = 50;

interface RecentThreadJoinRow {
  thread_id: string;
  project_context_id: string;
  project_name: string | null;
  project_code: string | null;
  stage: number | null;
  status: AiThreadRow['status'];
  total_turns: number;
  last_message_at: number | null;
  created_at: number;
  latest_excerpt: string | null;
}

/**
 * List the caller's active project chat-threads, most-recent activity first.
 *
 * Scoped by BOTH `tenant_id` AND `user_id` (plan deviation vs spec §2.4 — the
 * cross-tenant-excluded test depends on the tenant bind, and it matches repo
 * convention). `last_message_at` is nullable, so ordering falls back to
 * `created_at` via COALESCE (plan R4). `latestExcerpt` is a single correlated
 * subquery: latest checkpoint summary, else latest message body (plan R2; one
 * extra subquery to hold p95 ≤300ms). Returns `{ threads, total }` where
 * `total` is the unpaginated active-thread count for the same scope.
 *
 * EBATT-926 (#3089): `who` is the caller's acting-org scope (a bare user id keeps the
 * creator rule). Both the page and the count carry `orgScope("p", who)`, so `items` and
 * `total` describe the same set — a thread is listed only when its project is readable in
 * the acting organisation, matching `GET /api/v1/projects/{id}`.
 */
export async function listRecentThreadsForUser(
  db: D1Database, tenantId: string, userId: string, who: ProjectScopeInput,
  limit: number, offset: number,
): Promise<RecentThreadsResult> {
  const read = orgScope('p', who);
  const rows = await db.prepare(
    `SELECT
        t.id                  AS thread_id,
        t.project_context_id  AS project_context_id,
        p.name                AS project_name,
        p.project_code        AS project_code,
        p.stage               AS stage,
        t.status              AS status,
        t.total_turns         AS total_turns,
        t.last_message_at     AS last_message_at,
        t.created_at          AS created_at,
        COALESCE(
          (SELECT c.summary_text FROM ai_thread_checkpoints c
             WHERE c.thread_id = t.id
             ORDER BY c.through_turn_index DESC LIMIT 1),
          -- EBATT-536: a tool turn ends in role:'tool' rows; their content has no text.
          (SELECT m.content_json FROM ai_messages m
             WHERE m.thread_id = t.id AND m.role <> 'tool'
             ORDER BY m.turn_index DESC LIMIT 1)
        )                     AS latest_excerpt
      FROM ai_threads t
      JOIN project_contexts p ON p.id = t.project_context_id
      WHERE t.tenant_id = ? AND t.user_id = ? AND t.status = 'active'
        AND ${read.orgSql}
      ORDER BY COALESCE(t.last_message_at, t.created_at) DESC
      LIMIT ? OFFSET ?`,
  ).bind(tenantId, userId, ...read.orgParams, limit, offset).all<RecentThreadJoinRow>();

  const totalRow = await db.prepare(
    `SELECT COUNT(*) AS total
       FROM ai_threads t
       JOIN project_contexts p ON p.id = t.project_context_id
      WHERE t.tenant_id = ? AND t.user_id = ? AND t.status = 'active'
        AND ${read.orgSql}`,
  ).bind(tenantId, userId, ...read.orgParams).first<{ total: number }>();

  const threads: RecentThreadSummary[] = (rows.results ?? []).map((r) => ({
    threadId: r.thread_id,
    projectContextId: r.project_context_id,
    projectName: r.project_name,
    projectCode: r.project_code,
    stage: r.stage,
    status: r.status,
    totalTurns: r.total_turns,
    lastMessageAt: r.last_message_at,
    createdAt: r.created_at,
    latestExcerpt: r.latest_excerpt,
  }));

  return { threads, total: totalRow?.total ?? 0 };
}

export async function archiveThread(
  db: D1Database, tenantId: string, userId: string, threadId: string,
): Promise<AiThreadRow> {
  const target = await db.prepare(
    `SELECT * FROM ai_threads
      WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'active'`,
  ).bind(threadId, tenantId, userId).first<AiThreadRow>();
  if (!target) throw new Error(`ai_threads ${threadId} not active or not owned by ${userId}`);

  const now = Math.floor(Date.now() / 1000);
  const [updateResult] = await db.batch<AiThreadRow>([
    db.prepare(
      `UPDATE ai_threads SET status = 'archived', archived_at = ? WHERE id = ? RETURNING *`,
    ).bind(now, threadId),
    db.prepare(
      `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
       VALUES (?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), target.tenant_id, target.user_id, target.project_context_id),
  ]);
  const archived = (updateResult.results as AiThreadRow[] | undefined)?.[0];
  if (!archived) throw new Error(`ai_threads ${threadId} UPDATE RETURNING produced no row`);
  return archived;
}

export async function softDeleteThread(
  db: D1Database, tenantId: string, userId: string, threadId: string,
): Promise<{ deleted: true; deletedAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const result = await db.prepare(
    `UPDATE ai_threads SET status = 'deleted', deleted_at = ?
      WHERE id = ? AND tenant_id = ? AND user_id = ?`,
  ).bind(now, threadId, tenantId, userId).run();
  if (!result.meta?.changes) {
    throw new Error(`ai_threads ${threadId} not found or not owned by ${userId}`);
  }
  return { deleted: true, deletedAt: now };
}

/* ────────────────────────────────────────────────────────────────────────
 * EBATT-221 Sprint 2: compaction + free-tier cap (FR-mem-3/4, FR-mem-8).
 * ──────────────────────────────────────────────────────────────────────── */

/** §2.3 — compact once a thread crosses 50 turns. */
export const COMPACTION_TRIGGER_TURNS = 50;
/** §2.3 — only compact when ≥30 uncompacted turns have accrued. */
export const COMPACTION_BATCH_SIZE = 30;
/** §2.3 — always keep the most-recent 20 turns raw. */
export const KEEP_RAW_TAIL = 20;

/** §2.6 — free-tier hard cap inputs. */
export const FREE_TURN_CAP = 200;
const CAP_WARNING_THRESHOLD = 180; // 0.9 * cap
const CAP_GRACE = 50;              // 402 at cap + grace = 250

/** §2.3 deterministic summariser prompt — keep stable for reproducibility. */
const SUMMARISE_SYSTEM_PROMPT =
  'Summarise this chat segment in ≤500 tokens. Capture key decisions, ' +
  'requirements gathered, design constraints, and open questions. Do not ' +
  'speculate beyond what is in the transcript.';

/**
 * Pull a plain-text rendering out of a stored `ModelMessage.content` value
 * (string, or the Vercel AI SDK discriminated content-part array). Tolerant of
 * malformed JSON — returns the raw string as a last resort. Exported so the
 * prompt-context formatter (project-context.ts) can reuse the same rendering.
 */
export function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const p = part as Record<string, unknown>;
        if (p.type === 'text' && typeof p.text === 'string') return p.text;
        if (p.type === 'tool-call') return `[tool-call ${String(p.toolName ?? '')}]`;
        if (p.type === 'tool-result') return '[tool-result]';
      }
      return '';
    })
    .filter(Boolean)
    .join(' ');
}

/** Render a contiguous message range as a `role: text` transcript snippet. */
function formatTranscriptForSummary(messages: AiMessageRow[]): string {
  return messages
    .map((m) => {
      let body: string;
      try {
        body = extractTextFromContent(JSON.parse(m.content_json));
      } catch {
        body = m.content_json;
      }
      return `${m.role}: ${body}`;
    })
    .join('\n');
}

/**
 * The summaries lane refused, was truncated, or returned no usable text.
 *
 * `maybeCompactThread` already catches a summariser throw, logs
 * `ai_thread_compaction_error` and returns `compacted: false`, so the next chat
 * turn retries. Throwing here is what keeps an unusable result from being stored
 * as an empty checkpoint.
 */
export class FastLaneCompletionError extends Error {
  constructor(
    readonly operation: "summarise" | "decisions",
    readonly finishReason: string,
    readonly emptyText: boolean,
  ) {
    super(
      `assistant-fast ${operation} call unusable: finishReason=${finishReason}` +
        (emptyText ? ", empty text" : ""),
    );
    this.name = "FastLaneCompletionError";
  }
}

/** Return the fast-lane text, or throw when the call was truncated/refused/empty. */
function fastLaneText(
  operation: "summarise" | "decisions",
  result: { text: string; finishReason: string },
): string {
  const text = result.text ?? "";
  const emptyText = text.trim().length === 0;
  if (result.finishReason !== "stop" || emptyText) {
    throw new FastLaneCompletionError(operation, result.finishReason, emptyText);
  }
  return text;
}

/**
 * Internal AI summariser (§2.3). Single FAST_MODEL call via the shared
 * Anthropic provider — reuses ANTHROPIC_API_KEY, no new secret. Kept as a thin
 * wrapper so compaction is mockable in tests.
 */
export async function summariseThread(apiKey: string, transcript: string): Promise<string> {
  const provider = createProvider(apiKey);
  const result = await generateText({
    model: provider(FAST_MODEL),
    system: SUMMARISE_SYSTEM_PROMPT,
    prompt: transcript,
    maxOutputTokens: 8000,
    providerOptions: buildAnthropicOptions(FAST_MODEL),
  });
  return fastLaneText("summarise", result);
}

/** §3.5 deterministic decisions-extraction prompt — sibling to SUMMARISE (plan F1b). */
const DECISIONS_SYSTEM_PROMPT =
  'Extract the concrete decisions reached in this chat transcript as a JSON ' +
  'array of short strings (one decision per element). Include only decisions ' +
  'actually made — chemistry/sizing/compliance/vendor choices, agreed ' +
  'constraints, and committed next steps. Exclude open questions and ' +
  'speculation. Respond with ONLY the JSON array, e.g. ' +
  '["Switched rear bank to lithium", "Capped rack at 48V"]. ' +
  'If no decisions were made, respond with [].';

/**
 * Parse the model's decisions response into a clean string[]. Primary path is a
 * JSON array; tolerant fallback splits bullet/numbered lines. Exported so the
 * export route + tests can exercise the shape deterministically without a model
 * call. Never throws — returns [] when nothing parses.
 */
export function parseDecisions(text: string): string[] {
  const trimmed = (text ?? '').trim();
  const start = trimmed.indexOf('[');
  const end = trimmed.lastIndexOf(']');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      if (Array.isArray(parsed)) {
        return parsed.map((d) => String(d).trim()).filter(Boolean);
      }
    } catch {
      // fall through to line parsing
    }
  }
  return trimmed
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Extract a structured decisions list from a transcript (§3.5, FR-chat-4).
 * Sibling to {@link summariseThread} — kept separate so the compaction caller's
 * summarisation prompt stays untouched (plan F1b). Single FAST_MODEL call.
 */
export async function extractDecisions(apiKey: string, transcript: string): Promise<string[]> {
  const provider = createProvider(apiKey);
  const result = await generateText({
    model: provider(FAST_MODEL),
    system: DECISIONS_SYSTEM_PROMPT,
    prompt: transcript,
    maxOutputTokens: 4000,
    providerOptions: buildAnthropicOptions(FAST_MODEL),
  });
  return parseDecisions(fastLaneText("decisions", result));
}

/**
 * Conditionally compact a thread (§2.3). Triggers when total_turns >= 50 AND
 * (total_turns - lastCheckpoint.through_turn_index) >= 30. Summarises the range
 * (lastThrough+1 .. total_turns - 20) into a new ai_thread_checkpoints row and
 * stamps last_compacted_at. Idempotent: a no-op when the trigger guards fail or
 * the range is already covered by an existing checkpoint. Source turns are never
 * deleted — checkpoints are additive.
 */
export async function maybeCompactThread(
  env: { DB: D1Database; ANTHROPIC_API_KEY: string },
  threadId: string,
): Promise<{ compacted: boolean; checkpointId?: string }> {
  const db = env.DB;
  const thread = await db.prepare(`SELECT * FROM ai_threads WHERE id = ?`)
    .bind(threadId).first<AiThreadRow>();
  if (!thread) return { compacted: false };

  const lastCheckpoint = await db.prepare(
    `SELECT * FROM ai_thread_checkpoints
      WHERE thread_id = ? ORDER BY through_turn_index DESC LIMIT 1`,
  ).bind(threadId).first<AiThreadCheckpointRow>();
  const lastThrough = lastCheckpoint?.through_turn_index ?? 0;

  // Trigger guards (§2.3).
  if (thread.total_turns < COMPACTION_TRIGGER_TURNS) return { compacted: false };
  if (thread.total_turns - lastThrough < COMPACTION_BATCH_SIZE) return { compacted: false };

  const rangeStart = lastThrough + 1;
  const rangeEnd = thread.total_turns - KEEP_RAW_TAIL;
  // Idempotency: nothing new to compact (already covered or empty range).
  if (rangeEnd < rangeStart) return { compacted: false };

  const rows = await db.prepare(
    `SELECT * FROM ai_messages
      WHERE thread_id = ? AND turn_index >= ? AND turn_index <= ?
      ORDER BY turn_index ASC`,
  ).bind(threadId, rangeStart, rangeEnd).all<AiMessageRow>();
  const messages = rows.results ?? [];
  if (messages.length === 0) return { compacted: false };

  // §2.3: summariser/insert failures are logged but never retried or thrown —
  // the next chat turn re-checks the compaction condition, and the prompt
  // assembler degrades gracefully when a checkpoint is missing.
  try {
    const summary = await summariseThread(
      env.ANTHROPIC_API_KEY, formatTranscriptForSummary(messages),
    );

    const throughTurnIndex = messages[messages.length - 1].turn_index;
    const checkpointId = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    await db.batch([
      db.prepare(
        `INSERT INTO ai_thread_checkpoints
          (id, thread_id, through_turn_index, summary_text, decisions_json, source_turn_count)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(checkpointId, threadId, throughTurnIndex, summary, null, messages.length),
      db.prepare(`UPDATE ai_threads SET last_compacted_at = ? WHERE id = ?`).bind(now, threadId),
    ]);

    return { compacted: true, checkpointId };
  } catch (err) {
    console.error(JSON.stringify({
      event: 'ai_thread_compaction_error',
      threadId,
      error: err instanceof Error ? err.message : String(err),
    }));
    return { compacted: false };
  }
}

/**
 * Free-tier turn cap (§2.6). Free cap = 200; warning at 180; 402 at 250 (cap +
 * 50 grace). Counts the effective total: stored turns plus replies started and
 * not yet stored (EBATT-792/OD-2), so a cancelled reply still counts. Pro users
 * — anyone with a historical `purchased` credit row OR a non-zero
 * `credits_remaining` balance — bypass both (cap = Infinity).
 * Confirmed live against the `credits` table (credit_type / credits_remaining).
 */
export async function getThreadCapStatus(
  db: D1Database, userId: string, thread: AiThreadRow,
): Promise<ThreadCapStatus> {
  // EBATT-792 (OD-2): stored turns plus replies started and not yet stored. An absent column
  // (a pre-0109 row, an old fixture) reads as 0, so today's behaviour is unchanged.
  const totalTurns = thread.total_turns + (thread.pending_turns ?? 0);

  const pro = await db.prepare(
    `SELECT 1 AS pro FROM credits
      WHERE user_id = ? AND (credit_type = 'purchased' OR credits_remaining > 0)
      LIMIT 1`,
  ).bind(userId).first<{ pro: number }>();

  if (pro) {
    return { totalTurns, cap: Infinity, warning: false, exceeded: false };
  }
  return {
    totalTurns,
    cap: FREE_TURN_CAP,
    warning: totalTurns >= CAP_WARNING_THRESHOLD,
    exceeded: totalTurns >= FREE_TURN_CAP + CAP_GRACE,
  };
}
