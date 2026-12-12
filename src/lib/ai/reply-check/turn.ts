/**
 * EBATT-924 Sprint 3 — stored-turn loader for the operator reply check. Server-side only; do not
 * re-export from ./index.ts (the pure barrel). The stored read is not user-scoped: the platform-role
 * route gates it. The record read uses the thread owner's creator scope.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { listToolResultsForTurn } from "@/lib/ai/feedback-store";
import { buildProjectRecord } from "@/lib/ai/project-record";
import { getProjectContext } from "@/lib/project-context/queries";
import { recordQuantities } from "./normalise";
import type { ReplyCheckRecord, ReplyCheckToolResult } from "./types";

export interface StoredTurnForCheck {
  messageId: string; threadId: string; turnIndex: number; text: string; toolResults: ReplyCheckToolResult[];
  modelId: string | null; projectContextId: string; userId: string; userText: string;
}

interface StoredTurnRow {
  message_id: string; thread_id: string; turn_index: number; role: string;
  content_json: string; model_id: string | null; project_context_id: string; user_id: string;
}

/** Text parts only; a stored tool-call marker must never enter the check. */
function storedText(contentJson: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(contentJson); } catch { return contentJson; }
  if (typeof parsed === "string") return parsed;
  if (!Array.isArray(parsed)) return "";
  return parsed.flatMap((part) => {
    if (typeof part !== "object" || part === null) return [];
    const p = part as Record<string, unknown>;
    return p.type === "text" && typeof p.text === "string" ? [p.text] : [];
  }).join("\n");
}

/** One sibling `tool_results_json` object; null for a tool-error or malformed blob. */
function parseToolResult(raw: string): ReplyCheckToolResult | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const p = parsed as Record<string, unknown>;
  if (p.type !== "tool-result" || typeof p.toolName !== "string") return null;
  return { toolName: p.toolName, input: p.input, output: p.output };
}

/** Null when the id is absent or is not an assistant row. Not user-scoped: the caller gates it. */
export async function loadStoredTurnForCheck(db: D1Database, messageId: string): Promise<StoredTurnForCheck | null> {
  const row = await db
    .prepare(
      `SELECT m.id AS message_id, m.thread_id AS thread_id, m.turn_index AS turn_index,
              m.role AS role, m.content_json AS content_json, m.model_id AS model_id,
              t.project_context_id AS project_context_id, t.user_id AS user_id
         FROM ai_messages m
         JOIN ai_threads t ON t.id = m.thread_id
        WHERE m.id = ?`,
    )
    .bind(messageId)
    .first<StoredTurnRow>();
  if (!row || row.role !== "assistant") return null;
  const userRow = await db
    .prepare(
      `SELECT content_json FROM ai_messages
        WHERE thread_id = ? AND role = 'user' AND turn_index < ?
        ORDER BY turn_index DESC LIMIT 1`,
    )
    .bind(row.thread_id, row.turn_index)
    .first<{ content_json: string }>();
  const rawResults = await listToolResultsForTurn(db, row.thread_id, row.turn_index);
  const toolResults = rawResults.map(parseToolResult).filter((r): r is ReplyCheckToolResult => r !== null);
  return {
    messageId: row.message_id, threadId: row.thread_id, turnIndex: row.turn_index,
    text: storedText(row.content_json), toolResults, modelId: row.model_id,
    projectContextId: row.project_context_id, userId: row.user_id,
    userText: userRow ? storedText(userRow.content_json) : "",
  };
}

/** The record through the creator scope of the thread owner; null when it cannot be read. */
export async function loadRecordForStoredTurn(
  db: D1Database,
  turn: StoredTurnForCheck,
): Promise<ReplyCheckRecord | null> {
  try {
    const project = await getProjectContext(db, turn.projectContextId, {
      kind: "creator",
      userId: turn.userId,
    });
    return project ? recordQuantities(buildProjectRecord(project)) : null;
  } catch {
    return null; // A deleted project or a D1 error: recordAvailable:false, never a 500.
  }
}
