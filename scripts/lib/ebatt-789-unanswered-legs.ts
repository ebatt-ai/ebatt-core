/**
 * EBATT-789 §8.A seed, cleanup and counts for scripts/verify-ebatt-789-unanswered-turn.ts. Split
 * out only to keep that probe under the file-length cap; it is part of the same §8.A artefact and
 * has no other caller (precedent scripts/lib/ebatt-778-card-browser-leg.ts).
 *
 * SEED. Two projects owned by FIXTURE.userId under fixed ids, P (its thread T ends on an unanswered
 * user row U) and Q (its thread R ends on an assistant reply). Every `ai_messages` row goes through
 * the REAL `appendTurn` over local D1, and U's content is the REAL `convertToModelMessages` output
 * for the UI message the chat route receives, so the stored `content_json` is what the route
 * would store. Leftovers of these fixed ids are cleared first. `project_code` is unique per tenant,
 * so P and Q carry E2E-789-A and E2E-789-B.
 *
 * DUMMY-KEY PRECONDITION. RA-789c/d POST to the chat route, which must never reach a model. They
 * send nothing unless every `ANTHROPIC_API_KEY` assignment in the preview's env files is the
 * EBATT-544 dummy key, which the provider refuses with 401.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { convertToModelMessages, type UIMessage } from "ai";
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { localDb } from "./ebatt-542-local-d1";
import { INVALID_KEY } from "./ebatt-544-extraction-legs";
import { runSqlite } from "./local-d1-sqlite";
import { sqlLit } from "./probe-sql";
import type { AiMessageRow, AiThreadRow } from "../../src/lib/ai/chat-store";

export const P = "789e0000-0000-4000-8000-0000000000a1";
export const Q = "789e0000-0000-4000-8000-0000000000a2";
export const T = "789e0000-0000-4000-8000-0000000000b1";
export const R = "789e0000-0000-4000-8000-0000000000b2";
export const U_TEXT = "EBATT-789 RA: size a 48 V bank for 8 hours";
const R_USER_TEXT = "EBATT-789 RA: size a 24 V bank";
const R_REPLY_TEXT = "EBATT-789 RA reply";
const ENV_FILES = [".dev.vars", ".env", ".env.local", ".env.production"];
const KEY_LINE = /^\s*ANTHROPIC_API_KEY\s*=\s*(.*?)\s*$/gm;

/** The UI message the browser sends for `text` (useChat.sendMessage, one text part). */
export function uiUserMessage(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

/** The UI message whose stored row is U, so RA-789c resends exactly what T holds. */
export const U_MESSAGE = uiUserMessage("ra-789-u", U_TEXT);

/** SQL selecting T, R and every thread of P and Q owned by the fixture user. */
function threadScope(): string {
  return `SELECT id FROM ai_threads WHERE id IN (${sqlLit(T)}, ${sqlLit(R)})
  OR (project_context_id IN (${sqlLit(P)}, ${sqlLit(Q)}) AND user_id = ${sqlLit(FIXTURE.userId)})`;
}

/** Deletes the probe's threads (children first) and projects; returns how many of its rows remain. */
export function deleteOwnRows(): number {
  const scope = threadScope();
  const projects = `${sqlLit(P)}, ${sqlLit(Q)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE thread_id IN (${scope});
DELETE FROM ai_thread_checkpoints WHERE thread_id IN (${scope});
DELETE FROM ai_messages WHERE thread_id IN (${scope});
DELETE FROM ai_threads WHERE id IN (${scope});
DELETE FROM project_contexts WHERE id IN (${projects});`);
  const rows = runSqlite(`SELECT (SELECT COUNT(*) FROM ai_messages WHERE thread_id IN (${sqlLit(T)}, ${sqlLit(R)}))
  + (SELECT COUNT(*) FROM ai_threads WHERE id IN (${scope}))
  + (SELECT COUNT(*) FROM project_contexts WHERE id IN (${projects})) AS n`);
  return Number(rows[0]?.n ?? NaN);
}

/** One project row with the seedProjectSql column set (scripts/lib/ebatt-559-confirm-browser-leg.ts). */
function projectSql(id: string, name: string, code: string): string {
  return `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage,
  stage_statuses_json, system_voltage_v, backup_time_minutes, temperature_range_json,
  chemistry_preference, sizing_inputs_json)
VALUES (${sqlLit(id)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(name)}, 'battery',
  ${sqlLit(code)}, 1, '{}', 48, 480, ${sqlLit(JSON.stringify({ min: 15, max: 30 }))}, 'VRLA', NULL);`;
}

/** One active thread with no turns on `projectId`, the pattern of the EBATT-778 seedThread. */
function threadSql(id: string, projectId: string): string {
  return `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns,
  last_message_at, created_at)
VALUES (${sqlLit(id)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(projectId)}, 'active', 0, NULL, unixepoch());`;
}

/** Inserts P, Q, T and R; returns T and R as read back. */
export function seedRows(): { t: AiThreadRow; r: AiThreadRow } {
  const rows = runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${projectSql(P, "EBATT-789 RA unanswered", "E2E-789-A")}
${projectSql(Q, "EBATT-789 RA answered", "E2E-789-B")}
${threadSql(T, P)}
${threadSql(R, Q)}
SELECT * FROM ai_threads WHERE id IN (${sqlLit(T)}, ${sqlLit(R)}) ORDER BY id;`);
  if (rows.length !== 2) throw new Error(`thread seed read back ${rows.length} rows, expected 2`);
  const [t, r] = rows as unknown as AiThreadRow[];
  return { t, r };
}

/** T: the user row U only. R: a user row and an assistant reply. Returns U's row id. */
export async function seedTurns(t: AiThreadRow, r: AiThreadRow): Promise<string> {
  const { appendTurn } = await import("../../src/lib/ai/chat-store");
  const db = localDb();
  const [u] = await convertToModelMessages([U_MESSAGE]);
  const uRow: AiMessageRow = await appendTurn(db, t, u, { role: "user" });
  const [rUser] = await convertToModelMessages([uiUserMessage("ra-789-r", R_USER_TEXT)]);
  const rUserRow = await appendTurn(db, r, rUser, { role: "user" });
  await appendTurn(db, { ...r, total_turns: rUserRow.turn_index }, { role: "assistant", content: R_REPLY_TEXT });
  return uRow.id;
}

/** Per-role row counts, the stored total_turns and the user rows' turn indexes of one thread. */
export interface ThreadCounts {
  user: number;
  assistant: number;
  tool: number;
  rows: number;
  totalTurns: number;
  userTurnIndexes: number[];
}

export function threadCounts(threadId: string): ThreadCounts {
  const id = sqlLit(threadId);
  const roles = runSqlite(`SELECT role, turn_index FROM ai_messages WHERE thread_id = ${id} ORDER BY turn_index`);
  const thread = runSqlite(`SELECT total_turns FROM ai_threads WHERE id = ${id}`);
  const of = (role: string): number => roles.filter((row) => row.role === role).length;
  return {
    user: of("user"),
    assistant: of("assistant"),
    tool: of("tool"),
    rows: roles.length,
    totalTurns: Number(thread[0]?.total_turns ?? NaN),
    userTurnIndexes: roles.filter((row) => row.role === "user").map((row) => Number(row.turn_index)),
  };
}

/** The counts as one detail fragment: numbers only, never a row's content. */
export function countsText(c: ThreadCounts): string {
  return `user=${c.user} assistant=${c.assistant} tool=${c.tool} rows=${c.rows} total_turns=${c.totalTurns}`;
}

/**
 * Null when the preview's env files assign ANTHROPIC_API_KEY at least once and every value is the
 * EBATT-544 dummy key; otherwise the reason, and RA-789c/d send nothing.
 */
export function dummyKeyPrecondition(cwd: string = process.cwd()): string | null {
  const values: string[] = [];
  for (const name of ENV_FILES) {
    const path = join(cwd, name);
    if (!existsSync(path)) continue;
    for (const m of readFileSync(path, "utf-8").matchAll(KEY_LINE)) values.push(m[1].replace(/^["']|["']$/g, ""));
  }
  if (values.length === 0) return "dummy-key precondition not met: no ANTHROPIC_API_KEY in .dev.vars/.env*";
  const others = values.filter((v) => v !== INVALID_KEY).length;
  if (others > 0) return `dummy-key precondition not met: ${others} ANTHROPIC_API_KEY value(s) are not the dummy key`;
  return null;
}
