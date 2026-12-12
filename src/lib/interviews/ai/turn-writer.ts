/**
 * EBATT-856 Sprint 3 — the one-batch turn writer (SPEC §4, §5 Sprint 3).
 *
 * `writeTurn` turns a `planTurn` result into exactly one `db.batch`: in write order the respondent
 * label (if any), the answer (if any) and the interviewer row. Every statement is guarded by the
 * existing writer SQL, so a refused statement reports `not_writable` and the caller (AIR_S6) shows
 * the form fallback rather than the composed reply. The interviewer insert also carries `afterSeq`
 * and, when the turn writes an answer, `requireAnswer`, so a refused answer leaves no reply row.
 *
 * `afterSeq` is the highest stored seq before this turn: the appended respondent message for a
 * typed turn, the message or skip row a tap follows, and 0 for the opening.
 *
 * Residual batch edge (SPEC §7): a 0-row statement is not an error inside `db.batch`, so on
 * `not_writable` the respondent-label UPDATE may already have run. On `label_missing` (no
 * respondent row at that seq) the answer and the interviewer row are NOT blocked: they still write,
 * because neither guard checks that the labelled message exists. The caller must treat
 * `not_writable` as a failed turn and show the form fallback, never the composed reply.
 *
 * The label UPDATE sets only `kind`; it does not set `question_id`. The route (AIR_S6) sets
 * `question_id` when it appends the respondent message, so this writer's contract carries no
 * question id for the label. The AI upsert binds `NULL` for `ai_summary`/`ai_summary_model` (owner
 * ruling 5). No model call, no Node builtin, no `console.log`.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { AppendMessageInput } from "./transcript-store";
import type { TurnWrite } from "./turn-engine";
import { appendMessageStatement } from "./transcript-store";
import { UPSERT_ANSWER_SQL } from "../answer-writer";
import { UPSERT_AI_ANSWER_SQL } from "./answer-from-transcript";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../content/consent-texts";

export interface TurnWriteInput {
  responseId: string;
  /** The highest stored `seq` before this turn; 0 when the transcript has no messages. */
  afterSeq: number;
  writes: readonly TurnWrite[];
}

export type TurnWriteOutcome =
  | { kind: "written"; interviewerSeq: number }
  | {
      kind: "not_writable";
      reason: "empty" | "guard_refused" | "label_missing" | "answer_not_written";
    };

/** The answer requirement the interviewer insert enforces, taken from this turn's answer write. */
function answerRequirement(writes: readonly TurnWrite[]): AppendMessageInput["requireAnswer"] {
  for (const write of writes) {
    if (write.type === "ai_answer") {
      return { questionId: write.questionId, source: "ai", messageSeq: write.messageSeq };
    }
    if (write.type === "form_answer") {
      return { questionId: write.questionId, source: "form", disposition: write.disposition };
    }
  }
  return undefined;
}

/**
 * The guarded respondent-label UPDATE. Binds ?1 response id, ?2 the new kind, ?3 the seq. The
 * `EXISTS` chain makes a complete response, a withdrawn respondent or an unsent invitation write 0.
 */
function labelStatement(
  db: D1Database,
  responseId: string,
  write: Extract<TurnWrite, { type: "respondent_label" }>,
): D1PreparedStatement {
  const sql = `UPDATE interview_messages
   SET kind = ?2
 WHERE response_id = ?1 AND seq = ?3 AND role = 'respondent'
   AND EXISTS (SELECT 1 FROM interview_responses r
                 JOIN interview_respondents p ON p.id = r.respondent_id
                 JOIN interview_invitations i ON i.id = p.invitation_id
                WHERE r.id = ?1 AND r.status = 'in_progress'
                  AND p.status = 'active' AND i.status = 'sent')
RETURNING seq`;
  return db.prepare(sql).bind(responseId, write.label, write.seq);
}

/** A fresh prepared statement for one planned write. */
function statementFor(
  db: D1Database,
  input: TurnWriteInput,
  write: TurnWrite,
  requireAnswer: AppendMessageInput["requireAnswer"],
): D1PreparedStatement {
  switch (write.type) {
    case "respondent_label":
      return labelStatement(db, input.responseId, write);
    case "ai_answer":
      return db.prepare(UPSERT_AI_ANSWER_SQL).bind(
        `ians_${crypto.randomUUID()}`,
        write.questionId,
        write.questionRev,
        "answered",
        write.text,
        JSON.stringify([write.messageSeq]),
        null,
        null,
        input.responseId,
        INTERVIEW_ACTIVE_CONSENT_VERSION,
      );
    case "form_answer":
      return db.prepare(UPSERT_ANSWER_SQL).bind(
        `ians_${crypto.randomUUID()}`,
        write.questionId,
        write.questionRev,
        write.disposition,
        null,
        null,
        input.responseId,
        INTERVIEW_ACTIVE_CONSENT_VERSION,
      );
    case "interviewer":
      return appendMessageStatement(db, {
        responseId: input.responseId,
        role: "interviewer",
        content: write.text,
        questionId: write.questionId,
        kind: write.kind,
        afterSeq: input.afterSeq,
        requireAnswer,
      });
  }
}

/** A batch statement wrote when its `RETURNING` clause produced a row. */
function wrote(result: { results?: unknown } | undefined): boolean {
  const results = result?.results;
  return Array.isArray(results) && results.length > 0;
}

/** The outcome reason for the first 0-row statement, in write order. */
function reasonFor(type: TurnWrite["type"]): "label_missing" | "answer_not_written" | "guard_refused" {
  if (type === "respondent_label") return "label_missing";
  if (type === "interviewer") return "guard_refused";
  return "answer_not_written";
}

/** Write a planned turn in exactly one `db.batch`, in write order. */
export async function writeTurn(
  db: D1Database,
  input: TurnWriteInput,
): Promise<TurnWriteOutcome> {
  if (input.writes.length === 0) return { kind: "not_writable", reason: "empty" };
  const requireAnswer = answerRequirement(input.writes);
  const statements = input.writes.map((write) => statementFor(db, input, write, requireAnswer));
  const results = await db.batch<Record<string, unknown>[]>(statements);
  for (let index = 0; index < input.writes.length; index += 1) {
    if (wrote(results[index])) continue;
    return { kind: "not_writable", reason: reasonFor(input.writes[index].type) };
  }
  const at = input.writes.map((write) => write.type).lastIndexOf("interviewer");
  const seq = Number((results[at]?.results?.[0] as { seq?: number } | undefined)?.seq ?? 0);
  return { kind: "written", interviewerSeq: seq };
}
