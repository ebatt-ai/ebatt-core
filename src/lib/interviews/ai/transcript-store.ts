/**
 * The interview transcript store (EBATT-722 Sprint 1, SPEC §4, A7). One row per message in
 * `interview_messages` (migration 0101: `response_id`, `seq`, `role`, `content`, `model_id`,
 * `tool_calls_json`, unique `(response_id, seq)`).
 *
 * The seq is computed inside the INSERT (`MAX(seq) + 1` for the response), never from a counter, so
 * two concurrent appends cannot take the same number: one hits the unique index, writes nothing
 * (`DO NOTHING`) and the caller retries. The guard mirrors `answer-writer.ts`'s joins — response
 * `in_progress`, respondent `active`, invitation `sent` — and so inherits its consequence: a
 * respondent with a NULL `invitation_id` cannot be written from this path.
 *
 * `content` is stored exactly as given: never trimmed, never rewritten. This module logs nothing
 * (a message is the respondent's own words) and imports no Node builtin.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { InterviewMessage } from "../response-types";
import type { InterviewMessageKind, InterviewMessageRole } from "../vocab";

export interface AppendMessageInput {
  responseId: string;
  role: InterviewMessageRole;
  /** Stored exactly as given: never trimmed, never rewritten. */
  content: string;
  modelId?: string | null;
  toolCalls?: readonly { toolName: string; input: unknown }[] | null;
  /** Migration 0113: on an interviewer row the question it asks; on a respondent row the open question. */
  questionId?: string | null;
  /** Migration 0113: INTERVIEW_MESSAGE_KINDS; absent from the pre-cutover route, so NULL. */
  kind?: InterviewMessageKind | null;
  /** EBATT-856: refuse when a new-style interviewer row already exists after this seq. */
  afterSeq?: number;
  /** EBATT-856: refuse unless this turn's answer row exists; makes the reply conditional on the answer. */
  requireAnswer?:
    | { questionId: string; source: "ai"; messageSeq: number }
    | { questionId: string; source: "form"; disposition: string };
}

/**
 * An `interview_messages` row plus the flow columns of migration 0113. The operator transcript
 * (`response-detail.ts`) reads this record too since AIR_S8 (EBATT-868).
 */
export interface InterviewMessageFlow extends InterviewMessage {
  questionId: string | null;
  kind: InterviewMessageKind | null;
}

/** Explicit column list — never `SELECT *`, so a future column cannot change a row's shape. */
const MESSAGE_COLUMNS =
  "id, response_id, seq, role, content, model_id, tool_calls_json, created_at, question_id, kind";

/** An `interview_messages` row as these statements return it. */
interface MessageRow {
  id: string;
  response_id: string;
  seq: number;
  role: string;
  content: string;
  model_id: string | null;
  tool_calls_json: string | null;
  created_at: string;
  question_id: string | null;
  kind: string | null;
}

/**
 * ?1 id, ?2 role, ?3 content, ?4 model id, ?5 tool calls JSON, ?6 question id, ?7 kind, ?8 response
 * id. The seq is computed inside the statement; the guard mirrors answer-writer.ts:78-88 (response
 * in_progress, respondent active, invitation sent). A concurrent append that takes the same seq hits
 * the unique index and writes nothing (DO NOTHING), so the caller retries.
 */
const APPEND_SQL_BASE = `INSERT INTO interview_messages
  (id, response_id, seq, role, content, model_id, tool_calls_json, question_id, kind)
SELECT ?1, r.id,
       COALESCE((SELECT MAX(m.seq) FROM interview_messages m WHERE m.response_id = r.id), 0) + 1,
       ?2, ?3, ?4, ?5, ?6, ?7
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
  JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE r.id = ?8 AND r.status = 'in_progress' AND p.status = 'active' AND i.status = 'sent'`;

/** The conflict/return tail; split out so the EBATT-856 guards can sit between the base and it. */
const APPEND_SQL_TAIL = `
ON CONFLICT(response_id, seq) DO NOTHING
RETURNING seq`;

/** The guarded append with neither EBATT-856 guard: byte-identical to the pre-EBATT-856 statement. */
const APPEND_SQL = `${APPEND_SQL_BASE}${APPEND_SQL_TAIL}`;

/** Attempts per append: a lost seq race is retried, a failed guard returns null after the last. */
const APPEND_ATTEMPTS = 3;

/**
 * A `tool_calls_json` that is not a JSON array reads as "none", never a 500 — the `parseSeqs`
 * stance (answer-writer.ts:120-132).
 */
function parseToolCalls(json: string | null): unknown[] | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** Row → record: vocab columns cast, the `toAnswer` shape (answer-writer.ts:143-160). */
function toMessage(row: MessageRow): InterviewMessageFlow {
  return {
    id: row.id,
    responseId: row.response_id,
    seq: row.seq,
    role: row.role as InterviewMessageRole,
    content: row.content,
    modelId: row.model_id,
    toolCalls: parseToolCalls(row.tool_calls_json),
    createdAt: row.created_at,
    questionId: row.question_id,
    kind: row.kind as InterviewMessageKind | null,
  };
}

/**
 * The guarded append as a prepared statement, for a caller that batches it in one turn
 * (EBATT-856 `writeTurn`).
 *
 * `afterSeq` appends a "no new-style interviewer row yet" guard (a row with `kind` set, i.e. one
 * written after the AIR_S6 cutover; a legacy NULL-kind row does not block). `requireAnswer` appends
 * an "this turn's answer exists" guard, so a refused answer leaves no reply row behind. Both guards
 * number their placeholders from `binds.length + 1`, and with neither passed the SQL text and bind
 * order are byte-identical to `APPEND_SQL`. A fresh prepare per call: `bind` mutates its receiver.
 */
export function appendMessageStatement(
  db: D1Database,
  input: AppendMessageInput,
): D1PreparedStatement {
  const toolCalls = input.toolCalls && input.toolCalls.length > 0 ? JSON.stringify(input.toolCalls) : null;
  const binds: unknown[] = [
    `imsg_${crypto.randomUUID()}`,
    input.role,
    input.content,
    input.modelId ?? null,
    toolCalls,
    input.questionId ?? null,
    input.kind ?? null,
    input.responseId,
  ];
  let guards = "";
  if (input.afterSeq !== undefined) {
    guards += `\n   AND NOT EXISTS (SELECT 1 FROM interview_messages m
                    WHERE m.response_id = r.id AND m.seq > ?${binds.length + 1}
                      AND m.role = 'interviewer' AND m.kind IS NOT NULL)`;
    binds.push(input.afterSeq);
  }
  const required = input.requireAnswer;
  if (required?.source === "ai") {
    guards += `\n   AND EXISTS (SELECT 1 FROM interview_answers a
                    WHERE a.response_id = r.id AND a.question_id = ?${binds.length + 1}
                      AND a.source = 'ai'
                      AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(a.source_message_seqs_json)
                                 THEN a.source_message_seqs_json ELSE '[]' END) j
                                  WHERE j.value = ?${binds.length + 2}))`;
    binds.push(required.questionId, required.messageSeq);
  } else if (required?.source === "form") {
    guards += `\n   AND EXISTS (SELECT 1 FROM interview_answers a
                    WHERE a.response_id = r.id AND a.question_id = ?${binds.length + 1}
                      AND a.source = 'form' AND a.disposition = ?${binds.length + 2})`;
    binds.push(required.questionId, required.disposition);
  }
  const sql = guards === "" ? APPEND_SQL : `${APPEND_SQL_BASE}${guards}${APPEND_SQL_TAIL}`;
  return db.prepare(sql).bind(...binds);
}

/** The new seq, or null when the guard wrote nothing (response not in_progress, respondent withdrawn, invitation not sent). */
export async function appendMessage(db: D1Database, input: AppendMessageInput): Promise<number | null> {
  for (let attempt = 0; attempt < APPEND_ATTEMPTS; attempt += 1) {
    // A fresh statement per attempt: `bind` mutates its receiver, so a retry must not reuse it.
    const row = await appendMessageStatement(db, input).first<{ seq: number }>();
    if (row) return row.seq;
  }
  return null;
}

/** Every message of the response, seq ascending. */
export async function listMessages(db: D1Database, responseId: string): Promise<InterviewMessageFlow[]> {
  const { results } = await db
    .prepare(`SELECT ${MESSAGE_COLUMNS} FROM interview_messages WHERE response_id = ?1 ORDER BY seq`)
    .bind(responseId)
    .all<MessageRow>();
  return (results ?? []).map(toMessage);
}

/** COUNT of role 'respondent' rows of the response. */
export async function countRespondentTurns(db: D1Database, responseId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM interview_messages WHERE response_id = ?1 AND role = 'respondent'`)
    .bind(responseId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * The rows of these seqs (any role) of this response, seq ascending. The caller may pass unsorted or
 * duplicated seqs: `IN` and `ORDER BY` make the result seq-ascending and unique. An empty list runs
 * no SQL.
 */
export async function messagesBySeq(
  db: D1Database,
  responseId: string,
  seqs: readonly number[],
): Promise<InterviewMessageFlow[]> {
  if (seqs.length === 0) return [];
  const placeholders = seqs.map((_, index) => `?${index + 2}`).join(", ");
  const { results } = await db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM interview_messages
        WHERE response_id = ?1 AND seq IN (${placeholders})
        ORDER BY seq`,
    )
    .bind(responseId, ...seqs)
    .all<MessageRow>();
  return (results ?? []).map(toMessage);
}

/**
 * The response's whole-transcript size in characters, every role (A7: the 60,000 cap). `LENGTH` is
 * SQLite's character count for TEXT, which is what the cap names.
 */
export async function transcriptChars(db: D1Database, responseId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(LENGTH(content)), 0) AS n FROM interview_messages WHERE response_id = ?1`,
    )
    .bind(responseId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}
