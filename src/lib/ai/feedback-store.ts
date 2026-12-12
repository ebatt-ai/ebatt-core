/**
 * Assistant-response feedback storage (EBATT-471 / program
 * assistant-feedback-capture P01, PRD FR-1/FR-2).
 *
 * The P01 storage floor: row types and the four queries that read and write
 * `ai_message_feedback` (migration 0074). P02's feedback routes and P05's admin
 * list/aggregate/CSV import from here. This module ships no route and no UI.
 *
 * OFFLINE-ONLY (PRD §0 decision 1). Nothing here reads or writes any `atlas_*`
 * table, confidence component, or ranking input — the signal feeds admin review
 * and offline eval curation only.
 *
 * Row types live HERE rather than in `generated/types.ts` (spec §2.1): no D1
 * table is represented in `schema/definitions.json` or `generated/types.ts`,
 * and `generated/types.ts` has no generator (#646), so a copy there would be a
 * second hand-maintained shape with nothing keeping it in sync. The precedent
 * is `AiMessageRow` in `./chat-store.ts`, which declares its row types beside
 * the queries that produce them.
 *
 * Both imports are type-only on purpose: `./feedback-schemas` imports `zod` at
 * runtime, and a value import here would pull zod into every bundle that
 * touches the store for no benefit.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { FeedbackQualifier } from "./feedback-schemas";

export interface AiMessageFeedbackRow {
  id: string;
  tenant_id: string;
  user_id: string;
  thread_id: string;
  message_id: string;
  vote: -1 | 1;
  qualifier: FeedbackQualifier | null;
  comment: string | null;
  model_id: string | null;
  surfaced_manufacturers_json: string | null;
  created_at: number;
  updated_at: number;
}

/** Ownership-resolution projection. Deliberately NOT `SELECT *`: the P02 route
 *  needs only these fields, and `content_json` on a long answer is wasteful to
 *  ship through the FK check. */
export interface OwnedMessageRef {
  message_id: string;
  thread_id: string;
  /** EBATT-479 §2.3: the anchor for listToolResultsForTurn. The assistant row's
   *  own tool_results_json is always NULL (chat/route.ts:167-192 writes tool
   *  results to sibling role:'tool' rows), so the turn index is the only way to
   *  reach them. */
  turn_index: number;
  role: "user" | "assistant" | "tool" | "system";
  tool_results_json: string | null;
  model_id: string | null;
}

/**
 * Resolve a message id to its owning thread, scoped by BOTH tenant and user.
 * Returns null when the message does not exist OR is not the caller's — the
 * two cases are indistinguishable to the caller by design, so P02's 404 leaks
 * no existence information (PRD FR-2; the same null-collapse the active-thread
 * route applies).
 *
 * `ai_messages` has no tenant column (spec §7): tenant scoping reaches a
 * message ONLY through this join to `ai_threads`. It must stay in the SQL, not
 * in the caller.
 */
export async function findOwnedMessage(
  db: D1Database,
  tenantId: string,
  userId: string,
  messageId: string,
): Promise<OwnedMessageRef | null> {
  return db
    .prepare(
      `SELECT m.id AS message_id, m.thread_id AS thread_id,
              m.turn_index AS turn_index, m.role AS role,
              m.tool_results_json AS tool_results_json, m.model_id AS model_id
         FROM ai_messages m
         JOIN ai_threads t ON t.id = m.thread_id
        WHERE m.id = ? AND t.tenant_id = ? AND t.user_id = ?`,
    )
    .bind(messageId, tenantId, userId)
    .first<OwnedMessageRef>();
}

/**
 * The `tool_results_json` blobs belonging to ONE assistant turn (EBATT-479 §2.3).
 *
 * A turn's tool rows are the role:'tool' rows written immediately after the
 * assistant row, up to (not including) the next non-tool row — see
 * persistAssistantTurns, src/app/api/v1/ai/chat/route.ts:167-192. The upper
 * bound is a subquery rather than "all later tool rows" because a long thread
 * has many assistant turns and every one of them has tool rows after it.
 *
 * Index-served by idx_ai_messages_thread_turn (migrations/0050:77-78).
 * LIMIT 50 is a cost ceiling, not a correctness bound (§7): a turn that
 * surfaced more than 50 tool results is already pathological, and the
 * manufacturer snapshot is a best-effort denormalisation, not an audit record.
 *
 * Callers get raw strings and do their own parsing — this module stays free of
 * JSON-shape knowledge, which lives in ./surfaced-manufacturers.
 */
export async function listToolResultsForTurn(
  db: D1Database,
  threadId: string,
  assistantTurnIndex: number,
): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT tool_results_json AS tool_results_json
         FROM ai_messages
        WHERE thread_id = ? AND role = 'tool' AND turn_index > ?
          AND turn_index < (
            SELECT COALESCE(MIN(turn_index), 9223372036854775807)
              FROM ai_messages
             WHERE thread_id = ? AND turn_index > ? AND role <> 'tool')
        ORDER BY turn_index ASC
        LIMIT 50`,
    )
    .bind(threadId, assistantTurnIndex, threadId, assistantTurnIndex)
    .all<{ tool_results_json: string | null }>();
  return (rows.results ?? [])
    .map((r) => r.tool_results_json)
    .filter((s): s is string => typeof s === "string" && s.length > 0);
}

/**
 * Insert or replace the caller's vote on one message. One statement, no
 * check-then-write race: UNIQUE(message_id, user_id) is the conflict target.
 * `updated_at` is set explicitly — the column DEFAULT fires on INSERT only
 * (spec §2.3), so omitting it would make every re-vote look like it happened at
 * first-vote time and silently corrupt P05's week-bucketed aggregate.
 *
 * Callers pass the already-derived model id and manufacturer snapshot, and the
 * `threadId` already resolved by `findOwnedMessage`; this function does no
 * derivation and no re-join of its own (spec §4.3 contract).
 */
export async function upsertMessageFeedback(
  db: D1Database,
  input: {
    tenantId: string;
    userId: string;
    threadId: string;
    messageId: string;
    vote: -1 | 1;
    qualifier: FeedbackQualifier | null;
    comment: string | null;
    modelId: string | null;
    surfacedManufacturersJson: string | null;
  },
): Promise<AiMessageFeedbackRow> {
  const row = await db
    .prepare(
      `INSERT INTO ai_message_feedback
         (id, tenant_id, user_id, thread_id, message_id,
          vote, qualifier, comment, model_id, surfaced_manufacturers_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET
         vote = excluded.vote,
         qualifier = excluded.qualifier,
         comment = excluded.comment,
         model_id = excluded.model_id,
         surfaced_manufacturers_json = excluded.surfaced_manufacturers_json,
         updated_at = unixepoch()
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.tenantId,
      input.userId,
      input.threadId,
      input.messageId,
      input.vote,
      input.qualifier,
      input.comment,
      input.modelId,
      input.surfacedManufacturersJson,
    )
    .first<AiMessageFeedbackRow>();
  if (!row) {
    throw new Error(
      `ai_message_feedback upsert produced no row for ${input.messageId}`,
    );
  }
  return row;
}

/** Retract. Scoped by user_id so one caller can never delete another's vote.
 *  Returns false when there was nothing to retract (P02 maps that to 404). */
export async function deleteMessageFeedback(
  db: D1Database,
  userId: string,
  messageId: string,
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM ai_message_feedback WHERE message_id = ? AND user_id = ?`)
    .bind(messageId, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** The caller's own votes for one thread — the P03 rehydration feed.
 *  Joined to ai_threads so a foreign thread id returns [] rather than rows. */
export async function listThreadFeedbackForUser(
  db: D1Database,
  tenantId: string,
  userId: string,
  threadId: string,
): Promise<AiMessageFeedbackRow[]> {
  const rows = await db
    .prepare(
      `SELECT f.* FROM ai_message_feedback f
         JOIN ai_threads t ON t.id = f.thread_id
        WHERE f.thread_id = ? AND f.user_id = ?
          AND t.tenant_id = ? AND t.user_id = ?
        ORDER BY f.created_at ASC`,
    )
    .bind(threadId, userId, tenantId, userId)
    .all<AiMessageFeedbackRow>();
  return rows.results ?? [];
}
